import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { listDevices, pairDevice, revokeDevice, type Send } from './device.js';

const DIR = join(homedir(), '.argos', 'v2');
const SCOPES = ['app', 'mcp', 'cli', 'admin'];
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

const main = async (): Promise<void> => {
  const [group, cmd, ...rest] = process.argv.slice(2);
  if (group !== 'device' || !['pair', 'list', 'revoke'].includes(cmd ?? '')) {
    console.error(
      'uso: argos device pair --scope=mcp|cli|app|admin --name=Nome [--target=prod|ensaio]\n     argos device list|revoke <id> [--target=...]',
    );
    process.exit(2);
  }
  const target = flag(rest, 'target') ?? 'prod';
  const file = TARGETS[target];
  if (!file) throw new Error('--target deve ser prod ou ensaio');
  const env = { ...readEnv(join(DIR, file)), ...process.env };
  const url = (env.V2_URL ?? '').replace(/\/$/, '');
  if (!/^https:\/\//.test(url) && !/^http:\/\/localhost(:\d+)?$/.test(url))
    throw new Error('V2_URL ausente ou sem https://');
  const admin = env.V2_TOKEN;
  if (!admin) throw new Error(`V2_TOKEN ausente (${file})`);
  const send: Send = (method, path, init) =>
    fetch(url + path, {
      method,
      headers: {
        ...(init?.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });

  if (cmd === 'pair') {
    const scope = flag(rest, 'scope') ?? '';
    const name = flag(rest, 'name') ?? '';
    if (!SCOPES.includes(scope) || !name) throw new Error('informe --scope=app|mcp|cli|admin e --name=Nome');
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
