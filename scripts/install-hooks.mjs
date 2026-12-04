import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MARK = '# argos-check-public';
const common = resolve(execFileSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim());
const dir = resolve(common, 'hooks');
mkdirSync(dir, { recursive: true });
const file = resolve(dir, 'pre-commit');

const block = `${MARK}
root="$(git rev-parse --show-toplevel)"
if [ -f "$root/scripts/check-public.mjs" ]; then
  node "$root/scripts/check-public.mjs" || exit 1
fi
`;

let current = existsSync(file) ? readFileSync(file, 'utf8') : '';
if (current.includes(MARK)) {
  console.log(`hook já instalado: ${file}`);
} else {
  if (!current) current = '#!/bin/sh\n';
  writeFileSync(file, `${current.replace(/\n?$/, '\n')}${block}`);
  chmodSync(file, 0o755);
  console.log(`hook instalado: ${file}`);
}
