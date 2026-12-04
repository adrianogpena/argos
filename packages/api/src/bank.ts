import { type BankMonth, isMonth, monthReport } from '@argos/core/money';
import type { Hono } from 'hono';
import type { D1 } from './d1.js';
import { err } from './errors.js';
import { BANK_COLS, type BankLineRow, EXPENSE_COLS, type ExpenseRow, toBankLine, toExpense } from './rows.js';
import type { AppEnv } from './types.js';

type MonthRow = { month: string; status: string; validated_at: string | null; note: string | null; rev: number };

export const listBankMonths = async (db: D1) => {
  const { results: meta } = await db
    .prepare('SELECT month, status, validated_at, note, rev FROM bank_months')
    .all<MonthRow>();
  const { results: counts } = await db
    .prepare('SELECT stmt, count(*) AS lines FROM bank_lines GROUP BY stmt')
    .all<{ stmt: string; lines: number }>();
  const by = new Map(meta.map((m) => [m.month, m]));
  const months = [...new Set([...by.keys(), ...counts.map((r) => r.stmt)])].sort().reverse();
  return months.map((m) => {
    const r = by.get(m);
    return {
      month: m,
      status: r?.status ?? 'pendente',
      validatedAt: r?.validated_at ?? null,
      note: r?.note ?? null,
      rev: r?.rev ?? 0,
      lines: counts.find((x) => x.stmt === m)?.lines ?? 0,
    };
  });
};

export const loadBankMonth = async (db: D1, stmt: string) => {
  const { results: lineRows } = await db
    .prepare(`SELECT ${BANK_COLS} FROM bank_lines WHERE stmt = ? ORDER BY account, seq`)
    .bind(stmt)
    .all<BankLineRow>();
  if (!lineRows.length) return null;
  const lines = lineRows.map(toBankLine);
  const dates = lines.map((l) => l.date).sort();
  const { results: expRows } = await db
    .prepare(`SELECT ${EXPENSE_COLS} FROM expenses WHERE month = ? OR (date >= ? AND date <= ?)`)
    .bind(stmt, dates[0], dates[dates.length - 1])
    .all<ExpenseRow>();
  const meta = await db
    .prepare('SELECT status, validated_at, note, snapshot, rev FROM bank_months WHERE month = ?')
    .bind(stmt)
    .first<{
      status: string;
      validated_at: string | null;
      note: string | null;
      snapshot: string | null;
      rev: number;
    }>();
  return {
    report: monthReport(stmt, lines, expRows.map(toExpense)),
    state: {
      status: (meta?.status ?? 'pendente') as BankMonth['status'],
      validatedAt: meta?.validated_at ?? null,
      note: meta?.note ?? null,
      snapshot: meta?.snapshot ? JSON.parse(meta.snapshot) : null,
      rev: meta?.rev ?? 0,
    },
  };
};

export const bankRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/bank/months', async (c) => c.json({ ok: true, items: await listBankMonths(c.env.DB) }));

  app.get('/api/bank/months/:m', async (c) => {
    const stmt = c.req.param('m');
    if (!isMonth(stmt)) return c.json(err('validation', 'invalid month'), 400);
    const r = await loadBankMonth(c.env.DB, stmt);
    return r ? c.json({ ok: true, ...r }) : c.json(err('not_found', 'month not found'), 404);
  });
};
