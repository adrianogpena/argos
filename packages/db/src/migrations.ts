import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', 'migrations');

/** Migrações em ordem de nome (`NNNN_*.sql`), como o `wrangler d1 migrations` aplica. */
export const migrations = (): { name: string; sql: string }[] =>
  readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));
