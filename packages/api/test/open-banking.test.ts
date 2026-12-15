import { describe, expect, it } from 'vitest';
import { completeCallback, signJwt, startConnect, syncAll } from '../src/open-banking.js';
import { harness, T0 } from './helpers.js';

const pem = async (): Promise<string> => {
  const k = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', k.privateKey));
  return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
};

type Call = { url: string; method: string; body?: unknown; auth: string | null };

/** Enable Banking de mentira: contas e transações fictícias. */
const fakeBank = (calls: Call[], txs: unknown[]): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? 'GET',
      auth: new Headers(init?.headers).get('authorization'),
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    });
    const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
    if (url.includes('/aspsps'))
      return json({ aspsps: [{ name: 'Banco Exemplo' }, { name: 'Activo Bank (Portugal)' }] });
    if (url.endsWith('/auth')) return json({ url: 'https://banco.exemplo/autorizar' });
    if (url.endsWith('/sessions'))
      return json({
        session_id: 'sess-1',
        access: { valid_until: '2027-06-01T00:00:00Z' },
        accounts: [
          { uid: 'acc-1', account_id: { iban: 'PT50000000000000000001234' }, cash_account_type: 'CACC' },
          { uid: 'acc-2', account_id: { iban: 'PT50000000000000000009999' }, cash_account_type: 'SVGS' },
        ],
      });
    if (url.includes('/accounts/acc-1/transactions')) return json({ transactions: txs });
    if (url.includes('/accounts/acc-2/transactions')) return json({ transactions: [] });
    return new Response('nope', { status: 404 });
  }) as typeof fetch;

const tx = (date: string, amount: string, who: string, dbit = true, status = 'BOOK') => ({
  status,
  booking_date: date,
  transaction_amount: { amount, currency: 'EUR' },
  credit_debit_indicator: dbit ? 'DBIT' : 'CRDT',
  [dbit ? 'creditor' : 'debtor']: { name: who },
  remittance_information: ['REF'],
});

const setup = async () => {
  const h = harness();
  const env = {
    ...h.env,
    ENABLE_BANKING_APP_ID: 'app-ficticio',
    ENABLE_BANKING_PRIVATE_KEY: await pem(),
    SITE_URL: 'https://site.exemplo',
  };
  return { h, env };
};

const count = (h: ReturnType<typeof harness>, t: string) =>
  (h.d.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;

describe('JWT', () => {
  it('assina RS256 com kid e validade curta', async () => {
    const jwt = await signJwt('app-x', await pem(), T0);
    const [h, p] = jwt
      .split('.')
      .slice(0, 2)
      .map((s) => JSON.parse(atob(s.replace(/-/g, '+').replace(/_/g, '/')))) as [
      Record<string, string>,
      Record<string, number | string>,
    ];
    expect(h).toMatchObject({ alg: 'RS256', kid: 'app-x' });
    expect(p).toMatchObject({ iss: 'enablebanking.com', aud: 'api.enablebanking.com' });
    expect((p.exp as number) - (p.iat as number)).toBe(3600);
  });
  it('recusa chave PKCS#1', async () => {
    await expect(
      signJwt('a', '-----BEGIN RSA PRIVATE KEY-----\nAA\n-----END RSA PRIVATE KEY-----', T0),
    ).rejects.toThrow(/PKCS#8/);
  });
});

describe('conexão e sincronização', () => {
  it('conecta, grava linhas e gastos, e repetir não duplica', async () => {
    const { h, env } = await setup();
    const calls: Call[] = [];
    const txs = [
      tx('2026-12-01', '12.50', 'Loja Exemplo'),
      tx('2026-12-02', '3.00', 'Café Exemplo'),
      tx('2026-12-03', '1500.00', 'Empresa Exemplo', false),
      tx('2026-12-03', '9.99', 'Pendente Exemplo', true, 'PDNG'),
    ];
    const f = fakeBank(calls, txs);

    const { url } = await startConnect(env, f, T0, 'https://x.exemplo/api/bank/connect', { since: '2026-11-20' });
    expect(url).toBe('https://banco.exemplo/autorizar');
    const authCall = calls.find((c) => c.url.endsWith('/auth'));
    expect(authCall?.auth).toMatch(/^Bearer /);
    const body = authCall?.body as { aspsp: { name: string }; redirect_url: string; state: string };
    expect(body.aspsp.name).toBe('Activo Bank (Portugal)');
    expect(body.redirect_url).toBe('https://site.exemplo/api/bank/callback');

    const done = await completeCallback(env, f, T0, { code: 'c1', state: body.state });
    expect(done).toEqual({ ok: true, accounts: 2 });
    const stored = h.d.prepare('SELECT accounts FROM bank_links').get() as { accounts: string };
    expect(stored.accounts).not.toContain('PT50');
    expect(stored.accounts).toContain('••1234');
    expect(await completeCallback(env, f, T0, { code: 'c1', state: body.state })).toEqual({ ok: true, accounts: 2 });
    expect(count(h, 'bank_links')).toBe(1);
    expect(await completeCallback(env, f, T0 + 3_600_000, { code: 'c1', state: body.state })).toMatchObject({
      ok: false,
    });

    const note = await syncAll(env, f, T0 + 86_400_000);
    expect(note).toBe('3 linhas, 2 gastos');
    expect(count(h, 'bank_lines')).toBe(3);
    expect(count(h, 'expenses')).toBe(2);
    const dateFrom = calls
      .filter((c) => c.url.includes('/transactions'))
      .map((c) => new URL(c.url).searchParams.get('date_from'));
    expect(dateFrom[0]).toBe('2026-11-20');

    await syncAll(env, f, T0 + 2 * 86_400_000);
    expect(count(h, 'bank_lines')).toBe(3);
    expect(count(h, 'expenses')).toBe(2);
    const second = calls
      .filter((c) => c.url.includes('/transactions'))
      .map((c) => new URL(c.url).searchParams.get('date_from'));
    expect(second.at(-1)).toBe('2026-12-02'); // dia da última sincronização menos 3 dias
  });

  it('regra skip descarta o gasto mas a linha bruta fica', async () => {
    const { h, env } = await setup();
    const f = fakeBank([], [tx('2026-12-01', '50.00', 'Poupança Exemplo')]);
    h.d.exec("INSERT INTO categories (name, sort) VALUES ('X', 1)");
    const { url: _u } = await startConnect(env, f, T0, 'https://x.exemplo/', { since: '2026-12-01' });
    const state = (h.d.prepare('SELECT state FROM bank_auth').get() as { state: string }).state;
    await completeCallback(env, f, T0, { code: 'c', state });
    const { descKey } = await import('@argos/core/money');
    h.d
      .prepare("INSERT INTO expense_rules (key, skip, rev, updated_at) VALUES (?, 1, 1, 'x')")
      .run(descKey('Poupança Exemplo REF'));
    expect(await syncAll(env, f, T0)).toBe('1 linhas, 0 gastos');
    expect(count(h, 'expenses')).toBe(0);
  });

  it('sessão vencida pede nova autorização e falha o job', async () => {
    const { h, env } = await setup();
    const f = fakeBank([], []);
    await startConnect(env, f, T0, 'https://x.exemplo/', { since: '2026-12-01' });
    const state = (h.d.prepare('SELECT state FROM bank_auth').get() as { state: string }).state;
    await completeCallback(env, f, T0, { code: 'c', state });
    await expect(syncAll(env, f, Date.parse('2027-07-01'))).rejects.toThrow(/autorize o banco/);
    expect((h.d.prepare('SELECT last_error FROM bank_links').get() as { last_error: string }).last_error).toMatch(
      /expirada/,
    );
  });

  it('sem secrets fica desligado', async () => {
    const h = harness();
    expect(await syncAll(h.env, fakeBank([], []), T0)).toMatch(/não configurado/);
  });

  it('rotas: callback é aberto, connect exige admin', async () => {
    const h = harness();
    const app = await h.addDevice('app');
    expect((await h.req('/api/bank/connect', { method: 'POST', token: app.token, body: {} })).status).toBe(403);
    const r = await h.req('/api/bank/callback?code=x&state=inexistente');
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('Não foi possível conectar');
    expect((await h.req('/api/bank/link', { token: app.token })).status).toBe(200);
  });
});
