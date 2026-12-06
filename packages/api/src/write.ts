import type { Expense, ExpenseRule } from '@argos/core/money';
import type { D1, Stmt } from './d1.js';

export const audit = (
  db: D1,
  at: string,
  deviceId: string | null,
  action: 'insert' | 'update' | 'delete' | 'import' | 'validate',
  entity: string,
  entityId: string,
  before: unknown,
  after: unknown,
): Stmt =>
  db
    .prepare(
      'INSERT INTO audit_log (at, device_id, action, entity, entity_id, before, after) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      at,
      deviceId,
      action,
      entity,
      entityId,
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
    );

export const ensureCategory = (db: D1, name: string): Stmt =>
  db
    .prepare(
      'INSERT OR IGNORE INTO categories (name, sort, builtin) VALUES (?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories), 0)',
    )
    .bind(name);

export const classification = (e: Pick<Expense, 'category' | 'need' | 'label' | 'auto' | 'motivo'>) => ({
  category: e.category,
  need: e.need,
  label: e.label ?? null,
  auto: !!e.auto,
  motivo: e.motivo ?? null,
});

export const updateClassification = (db: D1, at: string, e: Expense): Stmt =>
  db
    .prepare(
      'UPDATE expenses SET category = ?, need = ?, label = ?, auto = ?, motivo = ?, rev = rev + 1, updated_at = ? WHERE id = ?',
    )
    .bind(e.category, e.need, e.label ?? null, e.auto ? 1 : 0, e.auto ? (e.motivo ?? null) : null, at, e.id);

export const upsertRule = (db: D1, at: string, r: ExpenseRule): Stmt =>
  db
    .prepare(
      `INSERT INTO expense_rules (key, category, need, note, tag, skip, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET category = excluded.category, need = excluded.need, note = excluded.note,
         tag = excluded.tag, skip = excluded.skip, rev = rev + 1, updated_at = excluded.updated_at`,
    )
    .bind(r.id, r.category ?? null, r.need ?? '', r.label ?? null, r.tag ?? null, r.skip ? 1 : 0, at);
