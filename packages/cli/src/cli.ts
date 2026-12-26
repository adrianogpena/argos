import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { updateReading } from './anilist.js';
import { listDevices, makeCode, pairDevice, revokeDevice, type Send } from './device.js';
import { planLinks } from './link-receipts.js';
import { exportAll, push, ROUTES, type Route } from './transfer.js';
import { parseScan, pushNet, scan, serializeScan, toRecords } from './unir.js';

const DIR = join(homedir(), '.argos', 'v2');
const SCOPES = ['app', 'mcp', 'cli', 'admin', 'reading'];
const TARGETS: Record<string, string> = { ensaio: 'cli.env', prod: 'cli.prod.env' };

const readEnv = (file: string): Record<string, string> => {
  const out: Record<string, string> = {};
  try {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m) out[m[1] as string] = m[2] as string;
    }
  } catch {}
  return out;
};

const flag = (flags: string[], name: string): string | undefined =>
  flags.find((f) => f.startsWith(`--${name}=`))?.slice(name.length + 3);

const USAGE = `uso: argos device pair --scope=mcp|reading|cli|app|admin --name=Nome [--target=prod|ensaio]
     argos device code --scope=... --name=Nome   (só imprime o código de pareamento, para digitar no aparelho)
     argos device list|revoke <id> [--target=...]
     argos push ${ROUTES.join('|')} <arquivo> [--apply] [--target=...]   (simula sem --apply; tolls = CSV da Via Verde em latin1; reading = {entries} e reading-activity = {activities} do AniList; reading-profiles = {profiles, tags}, troca todos)
     argos reading update [--apply] [--user=Nome] [--since=AAAA-MM-DD]   (busca no AniList só o que mudou desde o último registro salvo; o nome fica em ~/.argos/v2/anilist.env; simula sem --apply)
     argos link-receipts   [--apply]   (preenche fiscal_doc_id dos talões; simula sem --apply)
     argos unir scan [AAAA-MM-DD] [--out=arquivo] [--max=2600] [--parallel=8] [--min=0]   (lê os horários da UNIR, uns 2 000 pedidos, sem token; padrão ~/.argos/unir/stops.json; a Action usa --out=data/public/unir/net.json)
     argos unir push [--apply] [--from=arquivo] [--target=...]   (monta a rede a partir do scan e envia para unir_net; simula sem --apply)
     argos export [--out=arquivo.json] [--target=...]`;

const connect = (rest: string[], scopeFile: 'admin' | 'cli') => {
  const target = flag(rest, 'target') ?? 'prod';
  const file = TARGETS[target];
  if (!file) throw new Error('--target deve ser prod ou ensaio');
  const own = join(DIR, `${target}.${scopeFile}.env`);
  const env = { ...readEnv(scopeFile === 'cli' ? own : join(DIR, file)), ...process.env };
  const fileEnv = scopeFile === 'cli' ? readEnv(own) : {};
  const url = (fileEnv.V2_URL ?? env.V2_URL ?? '').replace(/\/$/, '');
  if (!/^https:\/\//.test(url) && !/^http:\/\/localhost(:\d+)?$/.test(url))
    throw new Error('V2_URL ausente ou sem https://');
  const token = fileEnv.V2_TOKEN ?? env.V2_TOKEN;
  if (!token)
    throw new Error(
      `V2_TOKEN ausente (${scopeFile === 'cli' ? own : file}); rode: argos device pair --scope=cli --name=...`,
    );
  const send: Send = (method, path, init) =>
    fetch(url + path, {
      method,
      headers: {
        ...(init?.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  return { target, url, token, send };
};

const transfer = async (cmd: 'push' | 'export', rest: string[]): Promise<void> => {
  const { token, send } = connect(rest, 'cli');
  const pos = rest.filter((a) => !a.startsWith('--'));
  if (cmd === 'export') {
    const out = flag(rest, 'out') ?? `argos-export-${new Date().toISOString().slice(0, 10)}.json`;
    const all = await exportAll(send, token);
    writeFileSync(out, JSON.stringify(all));
    console.log(
      `exportado para ${out}: ${Object.entries(all)
        .map(([t, r]) => `${t}=${r.length}`)
        .join(' ')}`,
    );
    return;
  }
  const route = pos[0] as Route;
  const path = pos[1];
  if (!ROUTES.includes(route) || !path) throw new Error(`informe a rota (${ROUTES.join('|')}) e o arquivo`);
  const text = readFileSync(path, route === 'tolls' ? 'latin1' : 'utf8');
  const apply = rest.includes('--apply');
  const r = await push(send, token, route, text, apply, (i, n) =>
    process.stderr.write(
      `lote ${i}/${n}
`,
    ),
  );
  console.log(`${apply ? 'GRAVADO' : 'Simulação (nada gravado; use --apply)'}: ${r.batches} lote(s)`);
  for (const [k, v] of Object.entries(r.counts)) console.log(`  ${k}: ${v}`);
  for (const e of r.errors.slice(0, 20)) console.log(`  aviso: ${e}`);
};

const readingUpdate = async (rest: string[]): Promise<void> => {
  const file = join(DIR, 'anilist.env');
  const env = readEnv(file);
  const user = flag(rest, 'user') ?? env.ANILIST_USER;
  if (!user) throw new Error('informe --user=Nome do AniList na primeira vez (fica guardado neste computador)');
  const since = flag(rest, 'since');
  if (since && !(/^\d{4}-\d{2}-\d{2}$/.test(since) && Date.parse(since)))
    throw new Error('--since deve ser AAAA-MM-DD');
  const { token, send } = connect(rest, 'cli');
  const apply = rest.includes('--apply');
  const r = await updateReading(send, token, {
    user,
    token: env.ANILIST_TOKEN,
    fetch,
    apply,
    ...(since ? { since } : {}),
  });
  if (user !== env.ANILIST_USER) {
    const lines = Object.entries({ ...env, ANILIST_USER: user }).map(([k, v]) => `${k}=${v}`);
    writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
  }
  console.log(
    `${apply ? 'GRAVADO' : 'Simulação (nada gravado; use --apply)'}: desde ${r.cursor.activityAt ?? 'o início'}, ${r.requests} pedidos ao AniList`,
  );
  const line = (label: string, c: Record<string, number> | undefined): void =>
    console.log(`  ${label}: ${c?.new ?? 0} novas, ${c?.updated ?? 0} atualizadas, ${c?.unchanged ?? 0} iguais`);
  line('obras', r.entries?.counts);
  line('histórico', r.activities?.counts);
  if (!env.ANILIST_TOKEN) console.log('  aviso: sem login no AniList, as entradas privadas não são vistas');
};

const linkReceipts = async (rest: string[]): Promise<void> => {
  const { token, send } = connect(rest, 'cli');
  const all = (await exportAll(send, token)) as Record<string, never[]>;
  const plan = planLinks(all.receipts ?? [], all.fiscal_docs ?? [], all.links ?? []);
  const via = (v: string) => plan.matches.filter((m) => m.via === v).length;
  const apply = rest.includes('--apply');
  console.log(`${apply ? 'GRAVANDO' : 'Simulação (nada gravado; use --apply)'}: ${plan.matches.length} talões ligados`);
  console.log(`  pelo gasto em comum: ${via('gasto')}; por data+total: ${via('data+total')}`);
  console.log(
    `  ambíguos: ${plan.ambiguous.length}; sem nota: ${plan.unmatched.length}; já ligados: ${plan.alreadyLinked}`,
  );
  if (!apply) return;
  let linked = 0;
  const skipped: string[] = [];
  for (let i = 0; i < plan.matches.length; i += 100) {
    const links = plan.matches.slice(i, i + 100).map((m) => ({ receiptId: m.receiptId, docId: m.docId }));
    const r = await send('POST', '/api/receipts/fiscal-links', { token, body: { links } });
    if (!r.ok) throw new Error(`a API respondeu ${r.status} no lote ${i / 100 + 1}`);
    const j = (await r.json()) as { linked: number; skipped: { receiptId: string; reason: string }[] };
    linked += j.linked;
    skipped.push(...j.skipped.map((x) => `${x.receiptId}: ${x.reason}`));
  }
  console.log(`GRAVADO: ${linked} ligados, ${skipped.length} ignorados`);
  for (const x of skipped.slice(0, 20)) console.log(`  aviso: ${x}`);
};

const unirCmd = async (rest: string[]): Promise<void> => {
  const file = flag(rest, 'out') ?? flag(rest, 'from') ?? join(homedir(), '.argos', 'unir', 'stops.json');
  const pos = rest.filter((a) => !a.startsWith('--'));
  if (pos[0] === 'scan') {
    const date = pos[1] ?? new Date().toISOString().slice(0, 10);
    const max = Number(flag(rest, 'max') ?? 2600);
    const parallel = Number(flag(rest, 'parallel') ?? 8);
    const min = Number(flag(rest, 'min') ?? 0);
    if (![max, parallel, min].every((n) => Number.isInteger(n) && n >= 0) || max < 1 || parallel < 1)
      throw new Error('--max, --parallel e --min devem ser inteiros (max e parallel >= 1)');
    const stops = await scan(date, {
      max,
      parallel,
      onProgress: (d, n) =>
        d % 400 === 0 &&
        process.stderr.write(`… ${d}/${n}
`),
    });
    const found = Object.keys(stops).length;
    if (found === 0 || found < min)
      throw new Error(`scan suspeito: ${found} paradas (mínimo ${Math.max(min, 1)}); nada gravado`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, serializeScan(stops, date));
    console.log(`${found} paradas guardadas em ${file}`);
  } else if (pos[0] === 'push') {
    const { built, stops } = parseScan(readFileSync(file, 'utf8'));
    const records = toRecords(stops, built);
    const apply = rest.includes('--apply');
    const { token, send } = connect(rest, 'cli');
    const r = await pushNet(send, token, records, apply);
    console.log(
      `${apply ? 'GRAVADO' : 'Simulação (nada gravado; use --apply)'}: ${records.length} registros em ${r.batches} lote(s)`,
    );
    console.log(`  novos: ${r.new}; substituídos: ${r.replaced}`);
  } else throw new Error('uso: argos unir scan [data] [--out=] | push [--apply] [--from=]');
};

const main = async (): Promise<void> => {
  const [group, cmd, ...rest] = process.argv.slice(2);
  if (group === 'unir') return unirCmd([cmd, ...rest].filter((x): x is string => !!x));
  if (group === 'reading') {
    if (cmd !== 'update') throw new Error('uso: argos reading update [--apply] [--user=Nome] [--since=AAAA-MM-DD]');
    return readingUpdate(rest);
  }
  if (group === 'link-receipts') return linkReceipts([cmd, ...rest].filter((x): x is string => !!x));
  if (group === 'push' || group === 'export')
    return transfer(
      group,
      [cmd, ...rest].filter((x): x is string => !!x),
    );
  if (group !== 'device' || !['pair', 'code', 'list', 'revoke'].includes(cmd ?? '')) {
    console.error(USAGE);
    process.exit(2);
  }
  const { target, url, token: admin, send } = connect(rest, 'admin');

  if (cmd === 'code') {
    const scope = flag(rest, 'scope') ?? '';
    const name = flag(rest, 'name') ?? '';
    if (!SCOPES.includes(scope) || !name) throw new Error('informe --scope=app|mcp|reading|cli|admin e --name=Nome');
    console.log(await makeCode(send, admin, name, scope));
  } else if (cmd === 'pair') {
    const scope = flag(rest, 'scope') ?? '';
    const name = flag(rest, 'name') ?? '';
    if (!SCOPES.includes(scope) || !name) throw new Error('informe --scope=app|mcp|reading|cli|admin e --name=Nome');
    const p = await pairDevice(send, admin, name, scope);
    mkdirSync(DIR, { recursive: true });
    const out = join(DIR, `${target}.${scope}.env`);
    writeFileSync(out, `V2_URL=${url}\nV2_TOKEN=${p.token}\n`);
    try {
      chmodSync(out, 0o600);
    } catch {}
    console.log(`aparelho ${p.deviceId} (${p.scope}) pareado; token gravado em ${out} (não exibido)`);
  } else if (cmd === 'list') {
    for (const d of await listDevices(send, admin))
      console.log(`${d.id}\t${d.scope}\t${d.name}\t${d.revokedAt ? 'revogado' : (d.lastSeenAt ?? 'nunca visto')}`);
  } else {
    const id = rest.find((a) => !a.startsWith('--'));
    if (!id) throw new Error('informe o id do aparelho');
    await revokeDevice(send, admin, id);
    console.log('revogado');
  }
};

main().catch((e: unknown) => {
  console.error(`erro: ${e instanceof Error ? e.message : 'falhou'}`);
  process.exit(1);
});
