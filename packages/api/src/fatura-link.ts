import type { Expense } from '@argos/core/money';
import type { D1, Stmt } from './d1.js';
import { all } from './modules.js';
import { EXPENSE_COLS, type ExpenseRow, toExpense } from './rows.js';

const LINK_SQL =
  'INSERT OR IGNORE INTO links (kind, doc_table, doc_id, target_table, target_id, rule, confidence, confirmed, created_at, created_by) VALUES (?,?,?,?,?,?,?,0,?,?)';

/** Gastos (valor positivo) numa janela ao redor das datas dos documentos. */
export const expensesAround = async (
  db: D1,
  min: string,
  max: string,
  before: number,
  after: number,
): Promise<Expense[]> =>
  (
    await all<ExpenseRow>(
      db,
      `SELECT ${EXPENSE_COLS} FROM expenses WHERE date >= date(?, ?) AND date <= date(?, ?) AND amount_cents > 0 ORDER BY date`,
      min,
      `-${before} days`,
      max,
      `+${after} days`,
    )
  ).map(toExpense);

/** Gastos já ligados a um documento da mesma família (`kind`): cada gasto serve a um só. */
export const takenTargets = async (db: D1, kind: string): Promise<Set<string>> =>
  new Set(
    (
      await all<{ target_id: string }>(
        db,
        "SELECT target_id FROM links WHERE kind = ? AND target_table = 'expenses'",
        kind,
      )
    ).map((r) => r.target_id),
  );

export const linkStmt = (
  db: D1,
  kind: string,
  docTable: string,
  docId: string,
  targetId: string,
  rule: string,
  confidence: number,
  at: string,
  deviceId: string | null,
): Stmt => db.prepare(LINK_SQL).bind(kind, docTable, docId, 'expenses', targetId, rule, confidence, at, deviceId);

export type LinkedDoc = { nif: string; name: string | null; docId: string };

/** Fatura (QR/e-fatura) ligada a cada gasto, para o `expenses_review` mostrar o NIF do emitente. */
export const linkedDocs = async (db: D1, expenseIds: string[]): Promise<Map<string, LinkedDoc>> => {
  const out = new Map<string, LinkedDoc>();
  for (let i = 0; i < expenseIds.length; i += 80) {
    const chunk = expenseIds.slice(i, i + 80);
    const rows = await all<{ target_id: string; nif: string; name: string | null; doc_id: string }>(
      db,
      `SELECT k.target_id, d.nif, COALESCE(m.name, d.issuer_name) AS name, d.id AS doc_id FROM links k JOIN fiscal_docs d ON d.id = k.doc_id LEFT JOIN merchants m ON m.nif = d.nif WHERE k.doc_table = 'fiscal_docs' AND k.target_table = 'expenses' AND k.target_id IN (${chunk.map(() => '?').join(',')})`,
      ...chunk,
    );
    for (const r of rows) out.set(r.target_id, { nif: r.nif, name: r.name, docId: r.doc_id });
  }
  return out;
};
