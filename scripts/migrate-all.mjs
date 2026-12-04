#!/usr/bin/env node
// Migração completa v1 -> v2 de um alvo, retomável. Uso:
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/migrate-all.mjs <ensaio|prod> [--wait] [--dry]
// Passos (cada um pula o que já está feito): esquema D1, deploy, bootstrap do admin (token só em arquivo),
// sync em grupos que cabem na cota diária do D1, parity. Nenhum token é impresso.
// --wait: ao esgotar a cota diária, dorme até 00:05 UTC e continua. --dry: só mostra os passos.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = join(ROOT, 'packages', 'worker');
const V2DIR = join(homedir(), '.argos', 'v2');
const TARGETS = {
  ensaio: { wrangler: ['--env', 'ensaio'], db: 'argos-ensaio', envFile: join(V2DIR, 'cli.env') },
  prod: { wrangler: [], db: 'argos', envFile: join(V2DIR, 'cli.prod.env') },
};
const BIG = ['bank-lines', 'expenses', 'efatura'];
const SMALL = [
  '$categories',
  'health-members',
  'health-measures',
  'health-exams',
  'health-results',
  'bank-months',
  'expense-rules',
  'income',
  'card-statements',
  'card-lines',
  'car-fuel',
  'car-service',
  'car-status',
  'car-prices',
  'car-tolls',
  'car-prefs',
  'bus-setup',
  'qr-merchants',
  'qr-people',
  'receipt-qr',
  'receipts',
  'receipt-lines',
];
const GROUPS = [SMALL, BIG];

const [targetName, ...flags] = process.argv.slice(2);
const target = TARGETS[targetName];
const WAIT = flags.includes('--wait');
const DRY = flags.includes('--dry');
if (!target) {
  console.error('uso: node scripts/migrate-all.mjs <ensaio|prod> [--wait] [--dry]');
  process.exit(2);
}
const log = (m) => console.log(`\n== ${m}`);
const fail = (m, code = 1) => {
  console.error(`\nERRO: ${m}`);
  process.exit(code);
};

const run = (cmd, args, { cwd = ROOT, input, env = process.env, show = true } = {}) =>
  new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env, shell: process.platform === 'win32' && cmd === 'npx' });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => {
      out += d;
      if (show) process.stdout.write(d);
    });
    p.stderr.on('data', (d) => {
      err += d;
      if (show) process.stderr.write(d);
    });
    p.on('close', (code) => resolve({ code, out, err }));
    if (input !== undefined) p.stdin.end(input);
    else p.stdin.end();
  });

const readEnvFile = (file) => {
  const o = {};
  if (!existsSync(file)) return o;
  for (const l of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
    if (m) o[m[1]] = m[2];
  }
  return o;
};

const wrangler = (args, opts) => run('npx', ['wrangler', ...args, ...target.wrangler], { cwd: WORKER, ...opts });

const sleepUntilQuotaReset = async () => {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5);
  log(`cota diária esgotada; aguardando até ${new Date(next).toISOString()} (UTC)`);
  await new Promise((r) => setTimeout(r, next - now.getTime()));
};

const main = async () => {
  if (DRY) {
    console.log(
      `alvo ${targetName}: migrations -> deploy -> bootstrap (se faltar token) -> sync ${GROUPS.length} grupos -> parity`,
    );
    return;
  }
  if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID)
    fail('defina CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID no ambiente');
  if (!existsSync(join(homedir(), '.argos-vault.env'))) fail('falta ~/.argos-vault.env (cofre v1)');
  mkdirSync(V2DIR, { recursive: true });

  log(`1/6 esquema D1 (${target.db})`);
  if ((await wrangler(['d1', 'migrations', 'apply', target.db, '--remote'])).code !== 0) fail('migrations falharam');

  log('2/6 deploy do Worker');
  const dep = await wrangler(['deploy']);
  if (dep.code !== 0) fail('deploy falhou');
  const url = /https:\/\/[^\s]+\.workers\.dev/.exec(dep.out + dep.err)?.[0];

  log('3/6 aparelho admin');
  let cfg = readEnvFile(target.envFile);
  if (cfg.V2_TOKEN) console.log('já existe token do admin; pulando bootstrap');
  else {
    if (!url) fail('URL do Worker não encontrada na saída do deploy');
    const bt = randomBytes(32).toString('hex');
    if ((await wrangler(['secret', 'put', 'BOOTSTRAP_TOKEN'], { input: bt })).code !== 0) fail('secret put falhou');
    let res;
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 6000));
      res = await fetch(`${url}/api/bootstrap`, { method: 'POST', headers: { authorization: `Bearer ${bt}` } });
      if (res.status !== 401) break;
    }
    if (!res.ok) fail(`bootstrap respondeu ${res.status}`);
    const { token } = await res.json();
    writeFileSync(target.envFile, `V2_URL=${url}\nV2_TOKEN=${token}\n`);
    try {
      chmodSync(target.envFile, 0o600);
    } catch {}
    console.log(`token gravado em ${target.envFile} (não exibido)`);
    await wrangler(['secret', 'delete', 'BOOTSTRAP_TOKEN']);
    cfg = readEnvFile(target.envFile);
  }
  const env = { ...process.env, V2_URL: cfg.V2_URL, V2_TOKEN: cfg.V2_TOKEN };
  const cli = (args, show = true) =>
    run(process.execPath, [join(ROOT, '.build', 'argos-migrate.mjs'), ...args], { env, show });

  log('4/6 compilar a CLI e simular');
  const build = await run('npx', [
    'esbuild',
    'packages/migrate/src/cli.ts',
    '--bundle',
    '--platform=node',
    '--format=esm',
    '--log-level=warning',
    '--outfile=.build/argos-migrate.mjs',
  ]);
  if (build.code !== 0) fail('build da CLI falhou');
  const dry = await cli(['sync'], false);
  if (dry.code !== 0) fail(`simulação falhou: ${dry.err.trim().split('\n').pop()}`);
  const rep = JSON.parse(dry.out);
  console.log(`lotes ${rep.batches}, escritas estimadas ${rep.estimatedWrites}`);
  if (Object.keys(rep.issues).length) fail(`campos não mapeados: ${JSON.stringify(rep.unmappedFields)}`);

  log('5/6 sync em grupos (retomável)');
  for (const [i, group] of GROUPS.entries()) {
    for (;;) {
      console.log(`grupo ${i + 1}/${GROUPS.length}`);
      const r = await cli(['sync', '--apply', `--only=${group.join(',')}`], false);
      const lines = r.err.split('\n').filter((l) => l.startsWith('lote '));
      if (r.code === 0) {
        console.log(`ok: ${lines.length} lotes enviados`);
        break;
      }
      const msg = r.err.trim().split('\n').pop();
      if (/: 500\b/.test(msg)) {
        console.error(`enviados ${lines.length - 1} lotes antes da falha: ${msg}`);
        if (!WAIT)
          fail('cota diária de escritas do KV/D1 esgotada; rode de novo depois das 00:00 UTC (ou use --wait)', 3);
        await sleepUntilQuotaReset();
        continue;
      }
      fail(msg.includes('limite') ? `${msg}. Divida o grupo em scripts/migrate-all.mjs` : msg);
    }
  }

  log('6/6 parity');
  const par = await cli(['parity'], false);
  console.log((par.out + par.err).trim().split('\n').pop());
  process.exitCode = par.code ?? 1;
};

main().catch((e) => fail(e instanceof Error ? e.message : 'erro inesperado'));
