import { summary as carSummary, consumption } from '@argos/core/car';
import { chartPoints, dailyTotals, daysShown, homeSummary, lastTank } from '@argos/core/home';
import {
  addMonths,
  balanceByMonth,
  balanceSummary,
  byCategory,
  byLabel,
  categoryVsAverage,
  forecast,
  monthly,
  monthTotal,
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
import { all, FUEL_SQL, SERVICE_SQL, STATUS_SQL, toFuel, toService, toStatus } from './modules.js';
import { loadOpenMonth } from './open-month.js';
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
        "SELECT date, description AS desc, amount_cents AS amountCents FROM bank_lines_active WHERE amount_cents > 0 AND description LIKE '%VENCIMENTO%' ORDER BY date",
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
      merchantsByRange: {
        month: topMerchants(items, month, month),
        '12m': topMerchants(items, addMonths(month, -11), month),
        year: topMerchants(items, `${month.slice(0, 4)}-01`, month),
      },
      labels: byLabel(items, month),
      forecast: plan ? forecast(items, plan, month, at, { future: month > nowKey(at) }) : null,
      pace: projection(items, at),
      openMonth: month === nowKey(at) ? await loadOpenMonth(db, items, plan, at) : null,
      balance: { rows: balance, summary: balanceSummary(balance) },
    });
  });

  app.get('/api/reports/home', async (c) => {
    const at = new Date(now());
    const today = at.toISOString().slice(0, 10);
    const db = c.env.DB;
    const from = `${addMonths(today.slice(0, 7), -14)}-01`;
    const { results: expRows } = await db
      .prepare(`SELECT ${EXPENSE_COLS} FROM expenses WHERE date >= ? ORDER BY date, id`)
      .bind(from)
      .all<ExpenseRow>();
    const items = expRows.map(toExpense);
    const fuels = (await all<Parameters<typeof toFuel>[0]>(db, FUEL_SQL)).map(toFuel);
    const services = (await all<Parameters<typeof toService>[0]>(db, SERVICE_SQL)).map(toService);
    const statuses = (await all<Parameters<typeof toStatus>[0]>(db, STATUS_SQL)).map(toStatus);
    const summary = homeSummary({ expenses: items, fuels, services, statuses }, today);
    const days = daysShown(summary.month, today);
    const daily = dailyTotals(items, summary.month, days);
    const pending = await db.prepare('SELECT count(*) AS n FROM expenses WHERE auto = 1').first<{ n: number }>();
    const spent = daily.filter((v) => v > 0);
    const cons = consumption(fuels);
    return c.json({
      ok: true,
      ...summary,
      prevTotalCents: monthTotal(items, addMonths(summary.month, -1)),
      pendingReview: pending?.n ?? 0,
      daily: {
        days,
        totals: daily,
        chart: chartPoints(daily),
        avgCents: days ? Math.round(daily.reduce((a, b) => a + b, 0) / days) : 0,
        maxCents: Math.max(0, ...daily),
        daysWithSpend: spent.length,
      },
      tank: lastTank(fuels, statuses),
      car: {
        lastOdo: carSummary(fuels, services, statuses).lastOdo,
        avgLPer100: carSummary(fuels, services, statuses).avgLPer100,
        lastConsumption: cons.length ? cons[cons.length - 1] : null,
      },
    });
  });
};
