import { simulate } from '@argos/core/card';
import { type Expense, nowKey, type OpenMonthExtra, openMonth, type SalaryPlan } from '@argos/core/money';
import { loadBankMonth } from './bank.js';
import type { D1 } from './d1.js';
import { all, forecastInput, STMT_COLS, type StmtRow } from './modules.js';

const num = async (db: D1, sql: string, ...args: unknown[]): Promise<number> =>
  (
    await db
      .prepare(sql)
      .bind(...args)
      .first<{ n: number | null }>()
  )?.n ?? 0;

/** Cartão, sincronização e saldo do banco para o resumo do mês corrente. Falha aqui nunca derruba o relatório. */
const extras = async (db: D1, items: readonly Expense[], month: string, nowMs: number): Promise<OpenMonthExtra> => {
  const extra: OpenMonthExtra = {};
  try {
    const link = await db
      .prepare(
        'SELECT accounts, last_sync_at FROM bank_links WHERE revoked_at IS NULL ORDER BY created_at DESC LIMIT 1',
      )
      .first<{ accounts: string; last_sync_at: string | null }>();
    const bank = await loadBankMonth(db, month, nowMs);
    const check = bank?.report.balanceCheck ?? null;
    if (link || check)
      extra.sync = {
        lastSyncAt: link?.last_sync_at ?? null,
        balance: check
          ? {
              matches: check.matches,
              diffCents: check.liveCents === null ? null : check.liveCents - check.expectedCents,
            }
          : null,
      };
    const labels = link
      ? (JSON.parse(link.accounts) as { label: string; kind: string }[])
          .filter((a) => a.kind === 'card')
          .map((a) => a.label)
      : [];
    if (labels.length) {
      const api = await num(
        db,
        `SELECT SUM(-amount_cents) AS n FROM bank_lines WHERE file = 'open-banking' AND month = ? AND amount_cents < 0 AND account IN (${labels.map(() => '?').join(',')})`,
        month,
        ...labels,
      );
      const inGastos = items.filter((x) => x.card && x.date.startsWith(month)).reduce((s, x) => s + x.amountCents, 0);
      extra.cardPurchasesCents = Math.max(0, api - inGastos);
    }
    const [latest] = await all<StmtRow>(db, `SELECT ${STMT_COLS} FROM card_statements ORDER BY stmt DESC LIMIT 1`);
    const due = latest ? simulate(forecastInput(latest))?.rows.find((r) => r.month === month) : undefined;
    if (latest && due)
      extra.cardDue = {
        dueCents: due.paymentCents,
        date: latest.pay_date?.startsWith(month) ? latest.pay_date : null,
        paidCents: await num(
          db,
          "SELECT SUM(-amount_cents) AS n FROM bank_lines_active WHERE account = 'SIMPLES' AND month = ? AND amount_cents < 0 AND description LIKE '%CARTAO%CREDITO%'",
          month,
        ),
      };
  } catch {
    // o resumo continua sem as partes que falharam
  }
  return extra;
};

export const loadOpenMonth = async (
  db: D1,
  items: readonly Expense[],
  plan: SalaryPlan | null,
  at: Date,
): Promise<ReturnType<typeof openMonth>> =>
  openMonth(items, plan, at, await extras(db, items, nowKey(at), at.getTime()));
