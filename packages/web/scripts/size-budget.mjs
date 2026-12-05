import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dist = new URL('../dist/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const KB = 1024;
const LIMITS = { shellAndHome: 60 * KB, route: 40 * KB, css: 15 * KB, fonts: 120 * KB };

const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8'));
const gz = (file) => gzipSync(readFileSync(join(dist, file))).length;
const entry = Object.values(manifest).find((c) => c.isEntry && c.file.endsWith('.js'));
if (!entry) throw new Error('entrada JS não encontrada no manifest');

const staticSet = new Set();
const collect = (key) => {
  const c = manifest[key];
  if (!c || staticSet.has(key)) return;
  staticSet.add(key);
  for (const i of c.imports ?? []) collect(i);
};
collect(Object.keys(manifest).find((k) => manifest[k] === entry));

const shell = [...staticSet].reduce((s, k) => s + gz(manifest[k].file), 0);
const rows = [];
let failed = false;
const check = (name, size, limit) => {
  const ok = size <= limit;
  failed ||= !ok;
  rows.push(`${ok ? 'ok  ' : 'FALHA'} ${name.padEnd(34)} ${(size / KB).toFixed(1).padStart(6)} KB / ${limit / KB} KB`);
};

const routeKeys = Object.keys(manifest).filter((k) => manifest[k].isDynamicEntry && k.includes('routes/'));
const home = routeKeys.find((k) => k.endsWith('Home.svelte'));
const own = (k) =>
  [k, ...(manifest[k].imports ?? []).filter((i) => !staticSet.has(i))].reduce((s, x) => s + gz(manifest[x].file), 0);
check('shell + Início (JS, gzip)', shell + (home ? own(home) : 0), LIMITS.shellAndHome);
for (const k of routeKeys) check(`rota ${k.replace(/^.*routes\//, '').replace('.svelte', '')}`, own(k), LIMITS.route);

const cssFiles = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.css'));
check(
  'CSS total (gzip)',
  cssFiles.reduce((s, f) => s + gz(join('assets', f)), 0),
  LIMITS.css,
);
const fonts = readdirSync(join(dist, 'fonts')).reduce((s, f) => s + statSync(join(dist, 'fonts', f)).size, 0);
check('fontes (bytes)', fonts, LIMITS.fonts);

console.log(rows.join('\n'));
if (failed) process.exit(1);
