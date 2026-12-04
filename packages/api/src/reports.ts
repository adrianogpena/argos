import {
  addMonths,
  balanceByMonth,
  balanceSummary,
  byCategory,
  byLabel,
  categoryVsAverage,
  forecast,
  monthly,
  needByMonth,
  needSplit,
  nowKey,
  projection,
  recurring,
  salaryPlan,
  topMerchants,
} from '@argos/core/money';
import type { Hono } from 'hono';
import { err } from './errors.js';
import { monthParam } from './page.js';
import { EXPENSE_COLS, type ExpenseRow, INCOME_COLS, type IncomeRow, toExpense, toIncome } from './rows.js';
import type { AppEnv, Clock } from './types.js';

export const reportRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  app.get('/api/reports/expenses', async (c) => {
    const at = new Date(now());
    const asked = monthParam(c);
    if (asked === null) return c.json(err('validation', 'invalid month'), 400);
    const month = asked ?? nowKey(at);
    const db = c.env.DB;
    const from = `${addMonths(month, -14)}-01`;
    const to = `${addMonths(month, 1)}-01`;
    const { results: expRows } = await db
      .prepare(`SELECT ${EXPENSE_COLS} FROM expenses WHERE date >= ? AND date < ? ORDER BY date, id`)
      .bind(from, to)
      .all<ExpenseRow>();
    const { results: incRows } = await db
      .prepare(`SELECT ${INCOME_COLS} FROM income WHERE date >= ? AND date < ? ORDER BY date, id`)
      .bind(from, to)
      .all<IncomeRow>();
    const { results: pays } = await db
      .prepare(
        "SELECT date, description AS desc, amount_cents AS amountCents FROM bank_lines WHERE amount_cents > 0 AND description LIKE '%VENCIMENTO%' ORDER BY date",
      )
      .all<{ date: string; desc: string; amountCents: number }>();
    const items = expRows.map(toExpense);
    const income = incRows.map(toIncome);
    const plan = salaryPlan(pays);
    const balance = balanceByMonth(income, items, month, 12);
    return c.json({
      ok: true,
      month,
      monthly: monthly(items, 12, at),
      byCategory: byCategory(items, month),
      need: needSplit(items, month),
      needByMonth: needByMonth(items, 12, month),
      vsAverage: categoryVsAverage(items, month, at),
      fixed: recurring(items, at),
      merchants: topMerchants(items, addMonths(month, -2), month),
      labels: byLabel(items, month),
      forecast: plan ? forecast(items, plan, month, at, { future: month > nowKey(at) }) : null,
      pace: projection(items, at),
      balance: { rows: balance, summary: balanceSummary(balance) },
    });
  });
};
