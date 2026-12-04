import { z } from 'zod';
import type { D1, Stmt } from './d1.js';

/** Tabelas que o espelho grava, com a chave primária (nunca monta SQL com nome vindo de fora sem passar por aqui). */
export const MIRROR_TABLES: Record<string, readonly string[]> = {
  bank_lines: ['id'],
  bank_months: ['month'],
  card_statements: ['stmt'],
  card_lines: ['id'],
  categories: ['name'],
  expense_rules: ['key'],
  expenses: ['id'],
  income: ['id'],
  car_fuel: ['id'],
  car_service: ['id'],
  car_status: ['id'],
  car_prices: ['station_id', 'date'],
  car_tolls: ['id'],
  health_members: ['id'],
  health_measures: ['id'],
  health_exams: ['id'],
  health_results: ['id'],
  merchants: ['nif'],
  people: ['nif'],
  fiscal_docs: ['id'],
  receipts: ['id'],
  receipt_lines: ['id'],
  prefs: ['key'],
  links: [],
};

/** Tabelas com trigger `BEFORE UPDATE ... RAISE(ABORT)`: o espelho apaga e reinsere em vez de atualizar. */
const IMMUTABLE = new Set(['bank_lines', 'card_lines']);
const IDENT = /^[a-z][a-z0-9_]*$/;

export const MAX_ITEMS = 500;

const cell = z.union([z.string(), z.number(), z.null()]);
const rowOut = z.object({ table: z.string(), row: z.record(z.string(), cell) });
export const batchSchema = z.object({
  collection: z.string().min(1).max(40),
  upsert: z
    .array(
      z.object({
        legacyId: z.string().min(1).max(200),
        srcHash: z.string().length(64),
        srcUpdatedAt: z.string().nullable().optional(),
        rows: z.array(rowOut).min(1),
      }),
    )
    .max(MAX_ITEMS),
  remove: z.array(z.string().min(1).max(200)).max(MAX_ITEMS),
});
export type Batch = z.infer<typeof batchSchema>;

export class MirrorError extends Error {
  constructor(
    readonly code: 'validation' | 'limit',
    message: string,
  ) {
    super(message);
  }
}

export const owner = (collection: string, legacyId: string) => `migrate:${collection}:${legacyId}`;
const rowId = (pk: readonly string[], row: Record<string, unknown>) => pk.map((c) => String(row[c])).join('|');

const insertSql = (table: string, cols: string[], pk: readonly string[]): string => {
  const ph = cols.map(() => '?').join(',');
  const base = `INSERT INTO ${table} (${cols.join(',')}) VALUES (${ph})`;
  if (!pk.length || IMMUTABLE.has(table)) return base;
  const sets = cols.filter((c) => !pk.includes(c)).map((c) => `${c}=excluded.${c}`);
  return sets.length
    ? `${base} ON CONFLICT(${pk.join(',')}) DO UPDATE SET ${sets.join(',')}`
    : `${base} ON CONFLICT(${pk.join(',')}) DO NOTHING`;
};

/** Aplica um lote do espelho num único `db.batch()` (atômico). Devolve contagens. */
export const applyBatch = async (db: D1, b: Batch, nowIso: string): Promise<{ upserted: number; removed: number }> => {
  if (b.upsert.length + b.remove.length > MAX_ITEMS) throw new MirrorError('limit', `max ${MAX_ITEMS} items`);
  const stmts: Stmt[] = [];
  const p = (sql: string, ...v: unknown[]) => db.prepare(sql).bind(...v);

  const mirrored = new Map<string, { tbl: string; row_id: string }>();
  for (let i = 0; i < b.remove.length; i += 90) {
    const ids = b.remove.slice(i, i + 90);
    const { results } = await db
      .prepare(
        `SELECT legacy_id, tbl, row_id FROM legacy_mirror WHERE collection = ? AND legacy_id IN (${ids.map(() => '?').join(',')})`,
      )
      .bind(b.collection, ...ids)
      .all<{ legacy_id: string; tbl: string; row_id: string }>();
    for (const r of results) mirrored.set(r.legacy_id, r);
  }

  for (const id of b.remove) {
    const m = mirrored.get(id);
    stmts.push(p('DELETE FROM links WHERE created_by = ?', owner(b.collection, id)));
    if (m) {
      const pk = MIRROR_TABLES[m.tbl];
      if (!pk?.length) throw new MirrorError('validation', `mirror table not allowed: ${m.tbl}`);
      const parts = m.row_id.split('|');
      stmts.push(
        p(
          `DELETE FROM ${m.tbl} WHERE ${pk.map((c) => `${c} = ?`).join(' AND ')} AND NOT EXISTS (SELECT 1 FROM legacy_mirror WHERE tbl = ? AND row_id = ? AND NOT (collection = ? AND legacy_id = ?))`,
          ...parts,
          m.tbl,
          m.row_id,
          b.collection,
          id,
        ),
      );
    }
    stmts.push(p('DELETE FROM legacy_mirror WHERE collection = ? AND legacy_id = ?', b.collection, id));
  }

  for (const it of b.upsert) {
    const own = owner(b.collection, it.legacyId);
    stmts.push(p('DELETE FROM links WHERE created_by = ?', own));
    let primary: { table: string; id: string } | null = null;
    for (const { table, row } of it.rows) {
      const pk = MIRROR_TABLES[table];
      if (!pk) throw new MirrorError('validation', `table not allowed: ${table}`);
      const cols = Object.keys(row);
      if (!cols.length || cols.some((c) => !IDENT.test(c)))
        throw new MirrorError('validation', `bad columns in ${table}`);
      if (table === 'links') {
        if (row.created_by !== own) throw new MirrorError('validation', 'link owner mismatch');
      } else if (!primary) primary = { table, id: rowId(pk, row) };
      if (IMMUTABLE.has(table))
        stmts.push(
          p(`DELETE FROM ${table} WHERE ${pk.map((c) => `${c} = ?`).join(' AND ')}`, ...pk.map((c) => row[c])),
        );
      stmts.push(p(insertSql(table, cols, pk), ...cols.map((c) => row[c])));
    }
    if (!primary) throw new MirrorError('validation', 'item without a primary row');
    stmts.push(
      p(
        'INSERT OR REPLACE INTO legacy_mirror (collection, legacy_id, tbl, row_id, src_hash, src_updated_at, synced_at) VALUES (?,?,?,?,?,?,?)',
        b.collection,
        it.legacyId,
        primary.table,
        primary.id,
        it.srcHash,
        it.srcUpdatedAt ?? null,
        nowIso,
      ),
    );
  }

  if (stmts.length) await db.batch(stmts);
  return { upserted: b.upsert.length, removed: b.remove.length };
};
