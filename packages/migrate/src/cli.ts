import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { MirrorEntry, V1Record } from './engine.js';
import { parityMarkdown, runParity, runSync, type V2Client } from './run.js';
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
  if (cmd !== 'sync' && cmd !== 'parity') {
    console.error('uso: argos-migrate sync [--apply] [--only=colecao,colecao] | parity');
    process.exit(2);
  }
  const v1env = { ...readEnv(join(homedir(), '.argos-vault.env')), ...process.env };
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
