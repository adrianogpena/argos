import type { Expense } from '@argos/core/money';
import type { Hono } from 'hono';
import type { D1 } from './d1.js';
import { err } from './errors.js';
import { monthParam, pageParams } from './page.js';
import { EXPENSE_COLS, type ExpenseRow, INCOME_COLS, type IncomeRow, toExpense, toIncome } from './rows.js';
import type { AppEnv } from './types.js';

export const queryExpenses = async (
  db: D1,
  o: { month: string | null; pending: boolean; after: number; limit: number },
): Promise<{ items: (Expense & { rev: number })[]; next: number | null }> => {
  const where = ['rowid > ?'];
  const args: unknown[] = [o.after];
  if (o.month) {
    where.push('month = ?');
    args.push(o.month);
  }
  if (o.pending) where.push('auto = 1');
  const { results } = await db
    .prepare(
      `SELECT rowid AS _rowid, ${EXPENSE_COLS}, rev FROM expenses WHERE ${where.join(' AND ')} ORDER BY rowid LIMIT ?`,
    )
    .bind(...args, o.limit)
    .all<ExpenseRow & { _rowid: number; rev: number }>();
  const next = results.length === o.limit ? (results[results.length - 1] as { _rowid: number })._rowid : null;
  return { items: results.map((r) => ({ ...toExpense(r), rev: r.rev })), next };
};

export const loadExpenses = async (db: D1, pending: boolean, month: string | null = null): Promise<Expense[]> => {
  const out: Expense[] = [];
  let after = 0;
  for (let i = 0; i < 100; i++) {
    const r = await queryExpenses(db, { month, pending, after, limit: 200 });
    out.push(...r.items);
    if (r.next === null) break;
    after = r.next;
  }
  return out;
};

export const listCategories = async (db: D1) => {
  const { results } = await db
    .prepare('SELECT name, sort, builtin FROM categories ORDER BY sort, name')
    .all<{ name: string; sort: number; builtin: number }>();
  return results.map((r) => ({ name: r.name, sort: r.sort, builtin: r.builtin === 1 }));
};

export const listRules = async (db: D1) => {
  const { results } = await db
    .prepare('SELECT key, category, need, note, tag, skip, rev FROM expense_rules ORDER BY key')
    .all<{
      key: string;
      category: string | null;
      need: string | null;
      note: string | null;
      tag: string | null;
      skip: number;
      rev: number;
    }>();
  return results.map((r) => ({ ...r, skip: r.skip === 1 }));
};

export const expenseRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/expenses', async (c) => {
    const month = monthParam(c);
    const page = pageParams(c);
    const filter = c.req.query('filter');
    if (month === null || !page || (filter !== undefined && filter !== 'pending'))
      return c.json(err('validation', 'invalid query'), 400);
    const r = await queryExpenses(c.env.DB, { month: month ?? null, pending: filter === 'pending', ...page });
    return c.json({ ok: true, ...r });
  });

  app.get('/api/categories', async (c) => c.json({ ok: true, items: await listCategories(c.env.DB) }));

  app.get('/api/rules', async (c) => c.json({ ok: true, items: await listRules(c.env.DB) }));

  app.get('/api/income', async (c) => {
    const month = monthParam(c);
    if (month === null) return c.json(err('validation', 'invalid month'), 400);
    const { results } = await c.env.DB.prepare(
      `SELECT ${INCOME_COLS}, rev FROM income ${month ? "WHERE COALESCE(NULLIF(ref, ''), month) = ?" : ''} ORDER BY date, id`,
    )
      .bind(...(month ? [month] : []))
      .all<IncomeRow & { rev: number }>();
    return c.json({ ok: true, items: results.map((r) => ({ ...toIncome(r), rev: r.rev })) });
  });
};
