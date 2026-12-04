import type { Hono } from 'hono';
import { err } from './errors.js';
import { monthParam, pageParams } from './page.js';
import { EXPENSE_COLS, type ExpenseRow, INCOME_COLS, type IncomeRow, toExpense, toIncome } from './rows.js';
import type { AppEnv } from './types.js';

export const expenseRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/expenses', async (c) => {
    const month = monthParam(c);
    const page = pageParams(c);
    const filter = c.req.query('filter');
    if (month === null || !page || (filter !== undefined && filter !== 'pending'))
      return c.json(err('validation', 'invalid query'), 400);
    const where = ['rowid > ?'];
    const args: unknown[] = [page.after];
    if (month) {
      where.push('month = ?');
      args.push(month);
    }
    if (filter === 'pending') where.push('auto = 1');
    const { results } = await c.env.DB.prepare(
      `SELECT rowid AS _rowid, ${EXPENSE_COLS} FROM expenses WHERE ${where.join(' AND ')} ORDER BY rowid LIMIT ?`,
    )
      .bind(...args, page.limit)
      .all<ExpenseRow & { _rowid: number }>();
    const next = results.length === page.limit ? (results[results.length - 1] as { _rowid: number })._rowid : null;
    return c.json({ ok: true, items: results.map(toExpense), next });
  });

  app.get('/api/categories', async (c) => {
    const { results } = await c.env.DB.prepare('SELECT name, sort, builtin FROM categories ORDER BY sort, name').all<{
      name: string;
      sort: number;
      builtin: number;
    }>();
    return c.json({ ok: true, items: results.map((r) => ({ name: r.name, sort: r.sort, builtin: r.builtin === 1 })) });
  });

  app.get('/api/rules', async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT key, category, need, note, tag, skip, rev FROM expense_rules ORDER BY key',
    ).all<{
      key: string;
      category: string | null;
      need: string | null;
      note: string | null;
      tag: string | null;
      skip: number;
      rev: number;
    }>();
    return c.json({ ok: true, items: results.map((r) => ({ ...r, skip: r.skip === 1 })) });
  });

  app.get('/api/income', async (c) => {
    const month = monthParam(c);
    if (month === null) return c.json(err('validation', 'invalid month'), 400);
    const { results } = await c.env.DB.prepare(
      `SELECT ${INCOME_COLS} FROM income ${month ? "WHERE COALESCE(NULLIF(ref, ''), month) = ?" : ''} ORDER BY date, id`,
    )
      .bind(...(month ? [month] : []))
      .all<IncomeRow>();
    return c.json({ ok: true, items: results.map(toIncome) });
  });
};
