import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const WATCHED = ['packages/', 'scripts/', 'data/public/', '.github/'];
const FAKE_NIF = new Set([
  '123456789',
  '999999990',
  '500000000',
  '500000001',
  '500000002',
  '500000009',
  '111111111',
  '987654321',
  '000000001',
  '025600000',
  '273840846',
]);
// IBANs fictícios usados nos testes; só estes valores exatos passam.
const FAKE_IBAN = new Set(['PT50000000000000000001234', 'PT50000000000000000005678', 'PT50000000000000000009999']);
// Código de terceiros minificado (OCR) e o próprio verificador (os casos do self-test são de propósito).
const SKIPPED = ['packages/web/public/ocr/', 'packages/web/dist/', 'scripts/check-public.mjs'];
const FAKE_MAIL = /@example\.(com|org)$/i;

const RULES = [
  {
    name: 'IBAN',
    test: (l) =>
      [...l.matchAll(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g)].some(
        (m) => !FAKE_IBAN.has(m[0]) && (m[0].match(/\d/g) ?? []).length >= 12,
      ),
  },
  {
    name: 'e-mail',
    test: (l) => [...l.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)].some((m) => !FAKE_MAIL.test(m[0])),
  },
  { name: 'token ag2_', test: (l) => [...l.matchAll(/ag2_[A-Za-z0-9_-]{20,}/g)].some((m) => !/ficticio/i.test(m[0])) },
  { name: 'Bearer', test: (l) => /Bearer [A-Za-z0-9]{20,}/.test(l) },
  { name: 'hex de 64', test: (l) => /\b[0-9a-fA-F]{64}\b/.test(l) },
  {
    name: 'NIF',
    test: (l) => [...l.matchAll(/(?<!\d)\d{9}(?!\d)/g)].some((m) => !FAKE_NIF.has(m[0])),
  },
];

export function loadPrivateTerms(file = join(homedir(), '.argos', 'private-terms.txt')) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.toLowerCase());
}

export function scanText(text, terms = []) {
  const hits = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const r of RULES) if (r.test(line)) hits.push({ line: i + 1, rule: r.name });
    const low = line.toLowerCase();
    if (terms.some((t) => low.includes(t))) hits.push({ line: i + 1, rule: 'termo privado' });
  });
  return hits;
}

export function isWatched(path) {
  const p = path.replaceAll('\\', '/');
  return WATCHED.some((w) => p.startsWith(w)) && !SKIPPED.some((s) => p.startsWith(s));
}

function selfTest() {
  const cases = [
    [`PT50${'0'.repeat(21)}`, true],
    ['PT50000000000000000001234', false],
    ['PT50000000000000000001235', true],
    ['alguem@gmail.com', true],
    ['alguem@example.com', false],
    [`ag2_${'a'.repeat(24)}`, true],
    [`Bearer ${'A'.repeat(24)}`, true],
    ['a'.repeat(64), true],
    ['NIF 234567890', true],
    ['NIF 123456789', false],
    ['texto comum 2026-12-04', false],
    ['segredo-fictício', true, ['segredo-fictício']],
  ];
  let bad = 0;
  for (const [text, expected, terms] of cases) {
    const got = scanText(text, terms ?? []).length > 0;
    if (got !== expected) {
      bad++;
      console.error(`self-test falhou: caso ${JSON.stringify(text.slice(0, 12))}`);
    }
  }
  if (bad) process.exit(1);
  console.log(`self-test ok (${cases.length} casos)`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) return selfTest();
  const paths = args.length
    ? args
    : execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM'], { encoding: 'utf8' })
        .split(/\r?\n/)
        .filter(Boolean);
  const terms = loadPrivateTerms();
  let failed = false;
  for (const path of paths.filter(isWatched)) {
    if (!existsSync(path)) continue;
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\0')) continue;
    for (const h of scanText(text, terms)) {
      failed = true;
      console.error(`${path}:${h.line}: possível dado pessoal (${h.rule})`);
    }
  }
  if (failed) process.exit(1);
}

if (process.argv[1]?.endsWith('check-public.mjs')) main();
