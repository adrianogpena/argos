import { addMonths } from '@argos/core/base';
import {
  type BankMonth,
  effectiveMonthStatus,
  isMonth,
  MONTH_STATUS,
  monthReport,
  pickBalanceCents,
  shiftDay,
} from '@argos/core/money';
import type { Hono } from 'hono';
import { z } from 'zod';
import { requireScope } from './auth.js';
import type { D1 } from './d1.js';
import { err } from './errors.js';
import { BANK_COLS, type BankLineRow, EXPENSE_COLS, type ExpenseRow, toBankLine, toExpense } from './rows.js';
import type { AppEnv, Clock } from './types.js';
import { audit } from './write.js';

type MonthRow = { month: string; status: string; validated_at: string | null; note: string | null; rev: number };

export const listBankMonths = async (db: D1, nowMs: number) => {
  const { results: meta } = await db
    .prepare('SELECT month, status, validated_at, note, rev FROM bank_months')
    .all<MonthRow>();
  const { results: counts } = await db
    .prepare(
      "SELECT stmt, count(*) AS lines, sum(COALESCE(file, '') <> 'open-banking') AS statement FROM bank_lines GROUP BY stmt",
    )
    .all<{ stmt: string; lines: number; statement: number }>();
  const by = new Map(meta.map((m) => [m.month, m]));
  const months = [...new Set([...by.keys(), ...counts.map((r) => r.stmt)])].sort().reverse();
  return months.map((m) => {
    const r = by.get(m);
    return {
      month: m,
      status: effectiveMonthStatus(
        m,
        r?.status,
        new Date(nowMs).toISOString().slice(0, 7),
        (counts.find((x) => x.stmt === m)?.statement ?? 1) > 0,
      ),
      validatedAt: r?.validated_at ?? null,
      note: r?.note ?? null,
      rev: r?.rev ?? 0,
      lines: counts.find((x) => x.stmt === m)?.lines ?? 0,
    };
  });
};

export const loadBankMonth = async (db: D1, stmt: string, nowMs: number) => {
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
  const current = new Date(nowMs).toISOString().slice(0, 7);
  // Saldo esperado do mês só com a API: fechamento do extrato do mês anterior + linhas; o saldo atual vem do banco.
  const prev = await db
    .prepare(
      "SELECT balance_cents FROM bank_lines_active WHERE stmt = ? AND account = 'SIMPLES' AND COALESCE(file, '') <> 'open-banking' AND balance_cents IS NOT NULL ORDER BY seq DESC LIMIT 1",
    )
    .bind(addMonths(stmt, -1))
    .first<{ balance_cents: number }>();
  const snap =
    stmt === current
      ? await db
          .prepare(
            "SELECT payload FROM bank_api_snapshots WHERE account = 'SIMPLES' AND kind = 'balances' ORDER BY id DESC LIMIT 1",
          )
          .first<{ payload: string }>()
      : null;
  const { results: cardRows } = await db
    .prepare(
      'SELECT stmt, pay_date, total_due_cents FROM card_statements WHERE pay_date >= ? AND pay_date <= ? AND total_due_cents IS NOT NULL',
    )
    .bind(shiftDay(dates[0] as string, -7), shiftDay(dates[dates.length - 1] as string, 7))
    .all<{ stmt: string; pay_date: string | null; total_due_cents: number }>();
  const report = monthReport(stmt, lines, expRows.map(toExpense), {
    cardStatements: cardRows.map((r) => ({ stmt: r.stmt, payDate: r.pay_date, totalDueCents: r.total_due_cents })),
    prevClosingCents: prev?.balance_cents ?? null,
    liveBalanceCents: snap ? pickBalanceCents(JSON.parse(snap.payload), 'CLBD') : null,
  });
  return {
    report,
    state: {
      status: effectiveMonthStatus(stmt, meta?.status, current, report.hasStatement) as BankMonth['status'],
      validatedAt: meta?.validated_at ?? null,
      note: meta?.note ?? null,
      snapshot: meta?.snapshot ? JSON.parse(meta.snapshot) : null,
      rev: meta?.rev ?? 0,
    },
  };
};

export type ValidateResult =
  | { ok: true; status: string; rev: number; snapshot: unknown }
  | { ok: false; code: 'not_found' | 'rev' | 'validation'; message: string; current?: number };

/** Marca o mês como validado (guarda o relatório de conferência) ou, com `undo`, volta a pendente. */
export const validateMonth = async (
  db: D1,
  at: string,
  deviceId: string | null,
  month: string,
  o: { note?: string | undefined; undo?: boolean | undefined; rev?: number | undefined },
): Promise<ValidateResult> => {
  const r = await loadBankMonth(db, month, Date.parse(at));
  if (!r) return { ok: false, code: 'not_found', message: 'month not found' };
  if (!o.undo && month >= at.slice(0, 7))
    return { ok: false, code: 'validation', message: 'month is still open; validate after it ends' };
  if (o.rev !== undefined && o.rev !== r.state.rev)
    return { ok: false, code: 'rev', message: 'month changed; reload', current: r.state.rev };
  if (!o.undo && !r.report.hasStatement)
    return { ok: false, code: 'validation', message: 'no statement yet; import the PDF statement first' };
  // contas só com linhas da API (cartão, poupança) não têm saldo para conferir; as do extrato têm de fechar
  if (!o.undo && r.report.accounts.some((a) => a.balanced === false))
    return { ok: false, code: 'validation', message: 'an account does not balance; fix the statement first' };
  if (!o.undo && r.report.recon && !r.report.recon.ok)
    return {
      ok: false,
      code: 'validation',
      message: 'API and statement lines differ; review the reconciliation first',
    };
  if (!o.undo && r.report.cardPayments.some((p) => p.status === 'diverge'))
    return {
      ok: false,
      code: 'validation',
      message: 'a card payment differs from the card statement; review it first',
    };
  const { debitLines: _d, ...snapshot } = r.report;
  const status = o.undo ? MONTH_STATUS.pending : MONTH_STATUS.validated;
  await db.batch([
    db
      .prepare(
        `INSERT INTO bank_months (month, status, validated_at, note, snapshot, rev, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(month) DO UPDATE SET status = excluded.status, validated_at = excluded.validated_at,
           note = excluded.note, snapshot = excluded.snapshot, rev = rev + 1, updated_at = excluded.updated_at`,
      )
      .bind(month, status, o.undo ? null : at, o.note ?? null, o.undo ? null : JSON.stringify(snapshot), at),
    audit(
      db,
      at,
      deviceId,
      'validate',
      'bank_month',
      month,
      { status: r.state.status },
      { status, note: o.note ?? null },
    ),
  ]);
  return { ok: true, status, rev: r.state.rev + 1, snapshot: o.undo ? null : snapshot };
};

export const bankRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  app.post('/api/bank/months/:m/validate', requireScope('app', 'admin'), async (c) => {
    const stmt = c.req.param('m');
    const p = z
      .object({
        note: z.string().max(300).optional(),
        undo: z.boolean().optional(),
        rev: z.number().int().min(0).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!isMonth(stmt) || !p.success) return c.json(err('validation', 'invalid request'), 400);
    const r = await validateMonth(c.env.DB, new Date(now()).toISOString(), c.get('deviceId'), stmt, p.data);
    if (r.ok) return c.json(r);
    const status = r.code === 'not_found' ? 404 : r.code === 'rev' ? 409 : 400;
    return c.json({ ...err(r.code, r.message), ...(r.current === undefined ? {} : { current: r.current }) }, status);
  });

  app.get('/api/bank/months', async (c) => c.json({ ok: true, items: await listBankMonths(c.env.DB, now()) }));

  app.get('/api/bank/months/:m', async (c) => {
    const stmt = c.req.param('m');
    if (!isMonth(stmt)) return c.json(err('validation', 'invalid month'), 400);
    const r = await loadBankMonth(c.env.DB, stmt, now());
    return r ? c.json({ ok: true, ...r }) : c.json(err('not_found', 'month not found'), 404);
  });
};
