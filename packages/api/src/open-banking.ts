import {
  apiLineKey,
  apiSeq,
  byMonth,
  type EbTransaction,
  maskBankPayload,
  OPEN_BANKING_FILE,
  type OpenLine,
  openLine,
  shiftDay,
} from '@argos/core/money';
import type { Hono } from 'hono';
import { requireScope } from './auth.js';
import type { D1, Env } from './d1.js';
import { err } from './errors.js';
import { bankLinesSchema, expensesSchema, planBankLines, planExpenses, runPlan } from './import.js';
import { applyIncome, planIncome } from './income-rebuild.js';
import type { AppEnv, Clock } from './types.js';

const API = 'https://api.enablebanking.com';
const MAX_VALID_DAYS = 179;
const AUTH_TTL_MS = 15 * 60_000;
const OVERLAP_DAYS = 3;
const PAGE_CAP = 40;
const CHUNK = 100;
/** Aviso de expiração: quantos dias antes do fim da sessão o status passa a pedir nova autorização. */
export const RENEW_WARN_DAYS = 14;

export type Fetch = typeof fetch;

const b64url = (b: ArrayBuffer | string): string => {
  const bytes = typeof b === 'string' ? new TextEncoder().encode(b) : new Uint8Array(b);
  let s = '';
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** PEM PKCS#8 ("BEGIN PRIVATE KEY") -> bytes. Aceita quebras de linha de qualquer tipo. */
export const pemToDer = (pem: string): Uint8Array<ArrayBuffer> => {
  if (/BEGIN RSA PRIVATE KEY/.test(pem)) throw new Error('chave em formato PKCS#1; use a PKCS#8 (BEGIN PRIVATE KEY)');
  const body = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** JWT RS256 que o Enable Banking exige em cada chamada (`kid` = ID da aplicação, validade curta). */
export const signJwt = async (appId: string, pem: string, nowMs: number): Promise<string> => {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(pem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const iat = Math.floor(nowMs / 1000);
  const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: appId }));
  const payload = b64url(
    JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 }),
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${payload}`));
  return `${head}.${payload}.${b64url(sig)}`;
};

export class BankError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

export const configured = (env: Env): boolean => !!env.ENABLE_BANKING_APP_ID && !!env.ENABLE_BANKING_PRIVATE_KEY;

type Call = { method?: string; query?: Record<string, string>; body?: unknown };

const call = async (env: Env, f: Fetch, now: number, path: string, o: Call = {}): Promise<Record<string, unknown>> => {
  if (!configured(env)) throw new BankError('Open Banking não configurado (faltam os secrets do Worker)');
  const jwt = await signJwt(env.ENABLE_BANKING_APP_ID as string, env.ENABLE_BANKING_PRIVATE_KEY as string, now);
  const qs = o.query ? `?${new URLSearchParams(o.query)}` : '';
  const res = await f(`${API}${path}${qs}`, {
    method: o.method ?? 'GET',
    headers: { authorization: `Bearer ${jwt}`, ...(o.body ? { 'content-type': 'application/json' } : {}) },
    ...(o.body ? { body: JSON.stringify(o.body) } : {}),
  });
  if (!res.ok) {
    // o corpo do erro não leva dado pessoal, mas pode ser longo: só o início
    const text = (await res.text().catch(() => '')).slice(0, 160);
    throw new BankError(`Enable Banking: HTTP ${res.status} ${text}`.trim(), res.status);
  }
  return (await res.json()) as Record<string, unknown>;
};

const siteOf = (env: Env, requestUrl: string): string => env.SITE_URL ?? new URL(requestUrl).origin;
export const redirectUrl = (env: Env, requestUrl: string): string => `${siteOf(env, requestUrl)}/api/bank/callback`;

/** Primeiro dia a buscar numa conexão nova: o dia seguinte à última linha de extrato (evita duplicar o que veio do PDF). */
export const initialSince = async (db: D1, now: number): Promise<string> => {
  const r = await db
    .prepare("SELECT max(date) AS d FROM bank_lines WHERE COALESCE(file, '') <> 'open-banking'")
    .first<{ d: string | null }>();
  return r?.d ? shiftDay(r.d, 1) : shiftDay(new Date(now).toISOString().slice(0, 10), -90);
};

const hex = (n: number): string =>
  [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Inicia a autorização: devolve o link do banco. O `state` (uso único, 15 min) é validado no retorno. */
export const startConnect = async (
  env: Env,
  f: Fetch,
  now: number,
  requestUrl: string,
  o: { bank?: string | undefined; since?: string | undefined } = {},
): Promise<{ url: string }> => {
  const list = (await call(env, f, now, '/aspsps', { query: { country: 'PT' } })) as {
    aspsps?: { name: string }[];
  };
  const norm = (n: string): string => n.toLowerCase().replace(/[^a-z0-9]/g, '');
  const want = norm(o.bank ?? 'activobank');
  const names = (list.aspsps ?? []).map((a) => a.name);
  const bank = names.find((n) => norm(n) === want) ?? names.find((n) => norm(n).includes(want));
  if (!bank) {
    const near = names.filter((n) => norm(n).includes(want.slice(0, 5))).slice(0, 5);
    throw new BankError(
      `banco não encontrado na lista de Portugal do Enable Banking${near.length ? ` (parecidos: ${near.join(', ')})` : ''}`,
    );
  }
  const state = hex(24);
  const since = o.since ?? (await initialSince(env.DB, now));
  await env.DB.prepare('DELETE FROM bank_auth WHERE expires_at < ?').bind(new Date(now).toISOString()).run();
  await env.DB.prepare('INSERT INTO bank_auth (state, bank, since, expires_at) VALUES (?, ?, ?, ?)')
    .bind(state, bank, since, new Date(now + AUTH_TTL_MS).toISOString())
    .run();
  const until = new Date(now + MAX_VALID_DAYS * 86_400_000 - 600_000).toISOString().replace(/\.\d+Z$/, 'Z');
  const r = await call(env, f, now, '/auth', {
    method: 'POST',
    body: {
      access: { valid_until: until },
      aspsp: { name: bank, country: 'PT' },
      state,
      redirect_url: redirectUrl(env, requestUrl),
      psu_type: 'personal',
    },
  });
  if (typeof r.url !== 'string') throw new BankError('Enable Banking não devolveu o link de autorização');
  return { url: r.url };
};

type RawAccount = { uid?: string; account_id?: { iban?: string }; name?: string; cash_account_type?: string };
type Account = { uid: string; label: string; kind: 'cash' | 'savings' | 'card' };

const kindOf = (t: string | undefined): Account['kind'] => (t === 'SVGS' ? 'savings' : t === 'CARD' ? 'card' : 'cash');

/** Rótulo sem IBAN completo: só os 4 últimos dígitos. */
const labelOf = (a: RawAccount, bank: string, i: number): string => {
  const iban = a.account_id?.iban?.replace(/\s+/g, '') ?? '';
  return iban ? `${bank} ••${iban.slice(-4)}` : `${bank} ${i + 1}`;
};

/** Retorno do banco: troca o `code` pela sessão e guarda a conexão. Devolve o resultado para a tela. */
export const completeCallback = async (
  env: Env,
  f: Fetch,
  now: number,
  q: { code?: string | undefined; state?: string | undefined },
): Promise<{ ok: true; accounts: number } | { ok: false; reason: string }> => {
  if (!q.code || !q.state) return { ok: false, reason: 'retorno incompleto' };
  const auth = await env.DB.prepare('SELECT bank, since, expires_at FROM bank_auth WHERE state = ?')
    .bind(q.state)
    .first<{ bank: string; since: string | null; expires_at: string }>();
  if (!auth) {
    const recent = await env.DB.prepare(
      'SELECT accounts FROM bank_links WHERE revoked_at IS NULL AND created_at >= ? ORDER BY created_at DESC LIMIT 1',
    )
      .bind(new Date(now - AUTH_TTL_MS).toISOString())
      .first<{ accounts: string }>();
    if (recent) return { ok: true, accounts: (JSON.parse(recent.accounts) as unknown[]).length };
    return { ok: false, reason: 'autorização expirada; comece de novo' };
  }
  if (Date.parse(auth.expires_at) < now) {
    await env.DB.prepare('DELETE FROM bank_auth WHERE state = ?').bind(q.state).run();
    return { ok: false, reason: 'autorização expirada; comece de novo' };
  }
  const s = (await call(env, f, now, '/sessions', { method: 'POST', body: { code: q.code } })) as {
    session_id?: string;
    accounts?: (RawAccount | string)[];
    access?: { valid_until?: string };
  };
  const raw = (s.accounts ?? []).filter((a): a is RawAccount => typeof a !== 'string' && !!a.uid);
  if (!s.session_id || !raw.length) return { ok: false, reason: 'nenhuma conta vinculada' };
  const accounts: Account[] = raw.map((a, i) => ({
    uid: a.uid as string,
    label: labelOf(a, auth.bank, i),
    kind: kindOf(a.cash_account_type),
  }));
  const at = new Date(now).toISOString();
  const until = s.access?.valid_until ?? new Date(now + MAX_VALID_DAYS * 86_400_000).toISOString();
  await env.DB.batch([
    env.DB.prepare('UPDATE bank_links SET revoked_at = ? WHERE bank = ? AND revoked_at IS NULL').bind(at, auth.bank),
    env.DB.prepare(
      'INSERT INTO bank_links (id, session_id, bank, accounts, valid_until, cursor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(crypto.randomUUID(), s.session_id, auth.bank, JSON.stringify(accounts), until, auth.since, at),
    env.DB.prepare('DELETE FROM bank_auth WHERE state = ?').bind(q.state),
  ]);
  return { ok: true, accounts: accounts.length };
};

type Link = { id: string; bank: string; accounts: string; valid_until: string; cursor: string | null };

const fetchAccount = async (env: Env, f: Fetch, now: number, uid: string, from: string): Promise<EbTransaction[]> => {
  const out: EbTransaction[] = [];
  let key: string | undefined;
  const seen = new Set<string>();
  for (let i = 0; i < PAGE_CAP; i++) {
    const page = (await call(env, f, now, `/accounts/${uid}/transactions`, {
      query: { date_from: from, ...(key ? { continuation_key: key } : {}) },
    })) as { transactions?: EbTransaction[]; continuation_key?: string | null };
    out.push(...(page.transactions ?? []));
    key = page.continuation_key ?? undefined;
    if (!key || seen.has(key)) break;
    seen.add(key);
  }
  return out;
};

export type SyncCounts = { fetched: number; lines: number; expenses: number };

const sha1 = async (text: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 20);

/** Nome da conta nas linhas: a conta à ordem é a mesma "SIMPLES" do extrato em PDF; as outras ficam com o rótulo. */
const lineAccount = (a: Account): string => (a.kind === 'cash' ? 'SIMPLES' : a.label);

/**
 * Ids antigos (prefixo "b", hash com uid da sessão e saldo) duplicariam as linhas relidas: apaga as linhas da API
 * dessa época e manda ler de novo desde o último extrato. Os gastos já criados têm ids próprios e não duplicam.
 */
const dropLegacyLines = async (db: D1): Promise<boolean> => {
  const n = await db
    .prepare("SELECT count(*) AS n FROM bank_lines WHERE file = 'open-banking' AND id LIKE 'b%'")
    .first<{ n: number }>();
  if (!n?.n) return false;
  await db.prepare("DELETE FROM bank_lines WHERE file = 'open-banking' AND id LIKE 'b%'").run();
  return true;
};

/** Guarda o que o banco manda sobre a conta (dados uma vez, saldos a cada sincronização). Falha aqui não derruba a sincronização. */
const snapshotAccount = async (env: Env, f: Fetch, now: number, link: Link, acc: Account): Promise<void> => {
  const account = lineAccount(acc);
  const at = new Date(now).toISOString();
  const save = (kind: 'details' | 'balances', payload: unknown) =>
    env.DB.prepare(
      'INSERT INTO bank_api_snapshots (link_id, account, kind, fetched_at, payload) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(link.id, account, kind, at, JSON.stringify(maskBankPayload(payload)))
      .run();
  try {
    const have = await env.DB.prepare('SELECT 1 AS x FROM bank_api_snapshots WHERE account = ? AND kind = ? LIMIT 1')
      .bind(account, 'details')
      .first();
    if (!have) await save('details', await call(env, f, now, `/accounts/${acc.uid}/details`));
    await save('balances', await call(env, f, now, `/accounts/${acc.uid}/balances`));
  } catch {
    // saldos e dados da conta são extras; sem eles o mês só fica sem saldo conferido
  }
};

/** Grava no mesmo caminho da importação por extrato: `bank_lines` (bruto) e `expenses` (regras, skip, deduplicação). */
export const syncLink = async (env: Env, f: Fetch, now: number, link: Link): Promise<SyncCounts> => {
  const today = new Date(now).toISOString().slice(0, 10);
  const legacy = await dropLegacyLines(env.DB);
  // nunca antes do último extrato em PDF: o extrato manda no que ele cobre
  const lastPdf = (
    await env.DB.prepare("SELECT max(date) AS d FROM bank_lines WHERE COALESCE(file, '') <> 'open-banking'").first<{
      d: string | null;
    }>()
  )?.d;
  let from = (legacy ? null : link.cursor) ?? shiftDay(today, -90);
  if (lastPdf && from <= lastPdf) from = shiftDay(lastPdf, 1);
  const accounts = JSON.parse(link.accounts) as Account[];
  const at = new Date(now).toISOString();
  const total: SyncCounts = { fetched: 0, lines: 0, expenses: 0 };
  for (const acc of accounts) {
    const txs = await fetchAccount(env, f, now, acc.uid, from);
    total.fetched += txs.length;
    const seen = new Map<string, number>();
    const perDay = new Map<string, number>();
    const items: { id: string; date: string; line: OpenLine; tx: EbTransaction; seq: number }[] = [];
    const rawOnly: EbTransaction[] = []; // pendentes, canceladas e ilegíveis: guardadas só no bruto
    for (const tx of txs) {
      const line = openLine(tx, acc.kind);
      if (!line) {
        rawOnly.push(tx);
        continue;
      }
      const idx = perDay.get(line.date) ?? 0;
      perDay.set(line.date, idx + 1);
      items.push({
        id: `a${await sha1(apiLineKey(acc.kind, acc.label, line, seen))}`,
        date: line.date,
        line,
        tx,
        seq: apiSeq(line.date, idx),
      });
    }
    // O banco manda o dia do mais novo para o mais antigo (provado pelo carimbo de hora do entry_reference): inverte para ordem cronológica.
    for (const it of items) it.seq = apiSeq(it.date, (perDay.get(it.date) ?? 1) - 1 - (it.seq % 1000));
    const raw = [
      ...items.map((i) => ({ id: i.id, tx: i.tx })),
      ...(await Promise.all(rawOnly.map(async (tx) => ({ id: `x${await sha1(JSON.stringify(tx))}`, tx })))),
    ];
    for (let i = 0; i < raw.length; i += CHUNK)
      await env.DB.batch(
        raw
          .slice(i, i + CHUNK)
          .map((r) =>
            env.DB.prepare('INSERT OR IGNORE INTO bank_line_raw (line_id, fetched_at, payload) VALUES (?, ?, ?)').bind(
              r.id,
              at,
              JSON.stringify(maskBankPayload(r.tx)),
            ),
          ),
      );
    for (const [stmt, ls] of byMonth(items)) {
      for (let i = 0; i < ls.length; i += CHUNK) {
        const batch = bankLinesSchema.parse({
          stmt,
          file: OPEN_BANKING_FILE,
          lines: ls.slice(i, i + CHUNK).map((it) => ({
            id: it.id,
            account: lineAccount(acc),
            accountNo: acc.label,
            date: it.line.date,
            ...(it.line.valueDate ? { valueDate: it.line.valueDate } : {}),
            desc: it.line.desc,
            amountCents: it.line.amountCents,
            seq: it.seq,
          })),
        });
        const r = await runPlan(env.DB, await planBankLines(env.DB, batch, at, null), true);
        total.lines += r.counts.new ?? 0;
      }
    }
    if (acc.kind === 'cash') {
      // poupança e cartão não viram gasto aqui (o cartão tem o próprio extrato)
      const debits = items.filter((i) => i.line.amountCents < 0);
      for (let i = 0; i < debits.length; i += CHUNK) {
        const batch = expensesSchema.parse({
          entries: debits
            .slice(i, i + CHUNK)
            .map(({ line: l }) => ({ date: l.date, amountCents: -l.amountCents, desc: l.desc })),
        });
        const r = await runPlan(env.DB, await planExpenses(env.DB, batch, at, null, 'api'), true);
        total.expenses += r.counts.new ?? 0;
      }
    }
    await snapshotAccount(env, f, now, link, acc);
  }
  await env.DB.prepare('UPDATE bank_links SET cursor = ?, last_sync_at = ?, last_error = NULL WHERE id = ?')
    .bind(shiftDay(today, -OVERLAP_DAYS), at, link.id)
    .run();
  // entradas (salário, devoluções...) a partir das linhas da conta à ordem; preserva o que o dono marcou
  await applyIncome(env.DB, at, null, await planIncome(env.DB, []));
  return total;
};

/** Sincroniza todas as conexões ativas. Erro de uma conexão fica em `last_error` e é relançado ao final. */
export const syncAll = async (env: Env, f: Fetch, now: number): Promise<string> => {
  if (!configured(env)) return 'Open Banking não configurado';
  const { results } = await env.DB.prepare(
    'SELECT id, bank, accounts, valid_until, cursor FROM bank_links WHERE revoked_at IS NULL',
  ).all<Link>();
  if (!results.length) return 'sem conexão';
  const notes: string[] = [];
  const errors: string[] = [];
  for (const link of results) {
    if (Date.parse(link.valid_until) < now) {
      const msg = 'sessão expirada: autorize o banco de novo';
      await env.DB.prepare('UPDATE bank_links SET last_error = ? WHERE id = ?').bind(msg, link.id).run();
      errors.push(`${link.bank}: ${msg}`);
      continue;
    }
    try {
      const c = await syncLink(env, f, now, link);
      notes.push(`${c.lines} linhas, ${c.expenses} gastos`);
      const days = Math.floor((Date.parse(link.valid_until) - now) / 86_400_000);
      if (days <= RENEW_WARN_DAYS) notes.push(`autorização vence em ${days} dias`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await env.DB.prepare('UPDATE bank_links SET last_error = ? WHERE id = ?').bind(msg.slice(0, 200), link.id).run();
      errors.push(`${link.bank}: ${msg}`);
    }
  }
  if (errors.length) throw new Error(errors.join('; '));
  return notes.join('; ');
};

const page = (title: string, msg: string, site: string): Response =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem"><h1>${title}</h1><p>${msg}</p><p><a href="${site}/">Voltar ao Argos</a></p>`,
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      },
    },
  );

export const openBankingRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  app.post('/api/bank/connect', requireScope('admin'), async (c) => {
    let body: { bank?: string; since?: string } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      // corpo opcional
    }
    if (body.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(body.since))
      return c.json(err('validation', 'since deve ser AAAA-MM-DD'), 400);
    try {
      return c.json({ ok: true, ...(await startConnect(c.env, fetch, now(), c.req.url, body)) });
    } catch (e) {
      return c.json(
        err('bank', e instanceof Error ? e.message : 'erro'),
        e instanceof BankError && !e.status ? 400 : 502,
      );
    }
  });

  // Aberta (o navegador volta do banco sem token); protegida pelo `state` de uso único.
  app.get('/api/bank/callback', async (c) => {
    const site = siteOf(c.env, c.req.url);
    if (c.req.query('error')) return page('Conexão cancelada', 'O banco não autorizou a conexão.', site);
    try {
      const r = await completeCallback(c.env, fetch, now(), { code: c.req.query('code'), state: c.req.query('state') });
      return r.ok
        ? page('Banco conectado', `${r.accounts} conta(s) vinculada(s). Os Gastos serão atualizados todo dia.`, site)
        : page('Não foi possível conectar', r.reason, site);
    } catch (e) {
      return page(
        'Não foi possível conectar',
        e instanceof BankError ? 'falha ao falar com o Enable Banking' : 'erro inesperado',
        site,
      );
    }
  });

  app.get('/api/bank/link', async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT bank, accounts, valid_until, last_sync_at, last_error FROM bank_links WHERE revoked_at IS NULL',
    ).all<{
      bank: string;
      accounts: string;
      valid_until: string;
      last_sync_at: string | null;
      last_error: string | null;
    }>();
    const t = now();
    return c.json({
      ok: true,
      configured: configured(c.env),
      items: results.map((r) => ({
        bank: r.bank,
        accounts: (JSON.parse(r.accounts) as Account[]).map((a) => a.label),
        validUntil: r.valid_until,
        daysLeft: Math.floor((Date.parse(r.valid_until) - t) / 86_400_000),
        lastSyncAt: r.last_sync_at,
        lastError: r.last_error,
      })),
    });
  });
};
