import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { migrations } from '../../db/src/migrations.js';
import type { D1, Stmt } from '../src/d1.js';

export const sqlite = (): DatabaseSync => {
  const d = new DatabaseSync(':memory:');
  d.exec('PRAGMA foreign_keys = ON');
  for (const m of migrations()) d.exec(m.sql);
  return d;
};

/** D1 de mentira sobre node:sqlite: `batch` é uma transação, como no D1. */
export const d1 = (d: DatabaseSync): D1 => {
  const mk = (sql: string, vals: unknown[] = []): Stmt => ({
    bind: (...v) => mk(sql, v),
    all: async <T>() => ({ results: d.prepare(sql).all(...(vals as SQLInputValue[])) as T[] }),
    first: async <T>() => (d.prepare(sql).get(...(vals as SQLInputValue[])) as T | undefined) ?? null,
    run: async () => d.prepare(sql).run(...(vals as SQLInputValue[])),
  });
  return {
    prepare: (sql) => mk(sql),
    batch: async (stmts) => {
      d.exec('BEGIN');
      try {
        const out: unknown[] = [];
        for (const s of stmts) out.push(await s.run());
        d.exec('COMMIT');
        return out;
      } catch (e) {
        d.exec('ROLLBACK');
        throw e;
      }
    },
  };
};
