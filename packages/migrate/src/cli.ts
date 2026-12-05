import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { MirrorEntry, Row, V1Record } from './engine.js';
import { fieldsMarkdown, runFields } from './fields.js';
import { LEGACY_TABLES, planLegacy, type Tables } from './legacy.js';
import { parityMarkdown, runParity, runSync, type V2Client } from './run.js';
import { runSums, sumsMarkdown, type V2Reader } from './sums.js';
import type { Batch } from './sync.js';

const readEnv = (file: string): Record<string, string> => {
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1] as string] = (m[2] as string).replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
};

const baseUrl = (raw: string | undefined, name: string): string => {
  const u = (raw ?? '').replace(/\/$/, '');
  if (!/^https:\/\//.test(u) && !/^http:\/\/localhost(:\d+)?$/.test(u))
    throw new Error(`${name} ausente ou sem https://`);
  return u;
};

const call = async (url: string, token: string, method: string, path: string, body?: unknown): Promise<unknown> => {
  let res: Response | null = null;
  for (let t = 1; t <= 4; t++) {
    try {
      res = await fetch(url + path, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      res = null;
    }
    if (res && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 1000 * t));
  }
  if (!res?.ok) throw new Error(`${method} ${path}: ${res ? res.status : 'sem rede'}`);
  return res.json();
};

const main = async (): Promise<void> => {
  const [cmd, ...flags] = process.argv.slice(2);
  if (
    cmd !== 'sync' &&
    cmd !== 'parity' &&
    cmd !== 'sums' &&
    cmd !== 'fields' &&
    cmd !== 'backup-v1' &&
    cmd !== 'export-legacy'
  ) {
    console.error(
      'uso: argos-migrate sync [--apply] [--only=colecao,colecao] | parity | sums | fields | backup-v1 | export-legacy [--apply]',
    );
    process.exit(2);
  }
  const v1env = { ...readEnv(join(homedir(), '.argos-vault.env')), ...process.env };
  if (cmd === 'backup-v1') {
    const v1Url = baseUrl(v1env.VAULT_URL, 'VAULT_URL');
    if (!v1env.VAULT_TOKEN) throw new Error('VAULT_TOKEN ausente');
    const text = JSON.stringify(await call(v1Url, v1env.VAULT_TOKEN, 'GET', '/v1/export'));
    const sha = createHash('sha256').update(text).digest('hex');
    const dir = join(homedir(), '.argos', 'v2', 'backups');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `v1-${new Date().toISOString().slice(0, 10)}.json`);
    writeFileSync(file, text);
    writeFileSync(
      `${file}.sha256`,
      `${sha}  ${file.split(/[/]/).pop()}
`,
    );
    const back = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (back !== sha) throw new Error('SHA-256 do arquivo gravado não confere');
    console.log(`backup ${(text.length / 1048576).toFixed(1)} MB, sha256 conferido: ${file}`);
    return;
  }
  const v2env = { ...readEnv(join(homedir(), '.argos', 'v2', 'cli.env')), ...process.env };
  const v1Url = baseUrl(v1env.VAULT_URL, 'VAULT_URL');
  const v2Url = baseUrl(v2env.V2_URL, 'V2_URL');
  const v1Token = v1env.VAULT_TOKEN;
  const v2Token = v2env.V2_TOKEN;
  if (!v1Token || !v2Token) throw new Error('VAULT_TOKEN ou V2_TOKEN ausente');

  const exp = (await call(v1Url, v1Token, 'GET', '/v1/export')) as { collections: Record<string, V1Record[]> };
  const data = exp.collections;
  const v2: V2Client = {
    hashes: async (c) =>
      (
        (await call(v2Url, v2Token, 'GET', `/api/mirror/hashes?collection=${encodeURIComponent(c)}`)) as {
          items: MirrorEntry[];
        }
      ).items,
    batch: async (b: Batch) => {
      await call(v2Url, v2Token, 'POST', '/api/mirror/batch', b);
    },
  };

  if (cmd === 'sync') {
    const apply = flags.includes('--apply');
    const onlyFlag = flags.find((f) => f.startsWith('--only='));
    const only = onlyFlag ? onlyFlag.slice(7).split(',').filter(Boolean) : undefined;
    const rep = await runSync(data, v2, {
      apply,
      only,
      onBatch: (b, i, n) => console.error(`lote ${i}/${n}: ${b.collection} (+${b.upsert.length} -${b.remove.length})`),
    });
    console.log(JSON.stringify({ ...rep, mode: apply ? 'aplicado' : 'dry-run (use --apply para enviar)' }, null, 2));
    return;
  }
  const readTable = async (name: string): Promise<Record<string, unknown>[]> => {
    const rows: Record<string, unknown>[] = [];
    let after = 0;
    for (;;) {
      const r = (await call(v2Url, v2Token, 'GET', `/api/export?table=${name}&limit=1000&after=${after}`)) as {
        items: Record<string, unknown>[];
        next: number | null;
      };
      rows.push(...r.items);
      if (r.next === null) return rows;
      after = r.next;
    }
  };
  if (cmd === 'export-legacy') {
    const apply = flags.includes('--apply');
    const tables: Tables = {};
    for (const name of LEGACY_TABLES) tables[name] = (await readTable(name)) as Row[];
    const plan = planLegacy(data, tables, Date.now());
    console.log(JSON.stringify({ summary: plan.summary, mode: apply ? 'aplicado' : 'dry-run (use --apply)' }, null, 2));
    if (!apply) return;
    for (const b of plan.batches) {
      for (let i = 0; i < b.upsert.length; i += 500) {
        const items = b.upsert.slice(i, i + 500);
        await call(v1Url, v1Token, 'POST', `/v1/c/${encodeURIComponent(b.collection)}`, { items });
        console.error(`${b.collection}: +${items.length}`);
      }
      for (const id of b.remove) {
        await call(v1Url, v1Token, 'DELETE', `/v1/c/${encodeURIComponent(b.collection)}/${encodeURIComponent(id)}`);
      }
      if (b.remove.length) console.error(`${b.collection}: -${b.remove.length}`);
    }
    return;
  }
  if (cmd === 'sums' || cmd === 'fields') {
    const reader: V2Reader = {
      table: readTable,
      monthly: async () =>
        (
          (await call(v2Url, v2Token, 'GET', '/api/reports/expenses')) as {
            monthly: { month: string; total: number }[];
          }
        ).monthly,
    };
    const date = new Date().toISOString().slice(0, 10);
    const dir = join(homedir(), '.argos', 'v2', 'parity');
    mkdirSync(dir, { recursive: true });
    if (cmd === 'fields') {
      const f = await runFields(data, reader);
      const out = join(dir, `fields-${date}.md`);
      writeFileSync(out, fieldsMarkdown(f, date));
      console.log(`${f.green ? 'VERDE' : 'NÃO VERDE'} (${f.mismatches.length} divergentes): ${out}`);
      process.exitCode = f.green ? 0 : 1;
      return;
    }
    const rep = await runSums(data, reader);
    const file = join(dir, `sums-${date}.md`);
    writeFileSync(file, sumsMarkdown(rep, date));
    console.log(
      `${rep.green ? 'VERDE' : 'NÃO VERDE'} (${rep.rows.length} comparações, ${rep.mismatches.length} divergentes): ${file}`,
    );
    process.exitCode = rep.green ? 0 : 1;
    return;
  }
  const rep = await runParity(data, v2);
  const date = new Date().toISOString().slice(0, 10);
  const dir = join(homedir(), '.argos', 'v2', 'parity');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${date}.md`);
  writeFileSync(file, parityMarkdown(rep, date));
  console.log(`${rep.green ? 'VERDE' : 'NÃO VERDE'}: relatório em ${file}`);
  process.exitCode = rep.green ? 0 : 1;
};

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : 'erro');
  process.exit(1);
});
