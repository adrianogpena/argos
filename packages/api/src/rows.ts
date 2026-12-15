import type { BankLine, Expense, Income } from '@argos/core/money';

export type ExpenseRow = {
  id: string;
  date: string;
  amount_cents: number;
  category: string | null;
  label: string | null;
  need: string;
  note: string | null;
  source: string;
  auto: number;
  motivo: string | null;
  merchant_key: string | null;
  charge_kind: 'interest' | 'stamp' | 'fee' | null;
  inst_of: number | null;
  inst_n: number | null;
  inst_left: number | null;
  inst_last: number | null;
};

export const EXPENSE_COLS =
  'id, date, amount_cents, category, label, need, note, source, auto, motivo, merchant_key, charge_kind, inst_of, inst_n, inst_left, inst_last';

export const toExpense = (r: ExpenseRow): Expense => ({
  id: r.id,
  date: r.date,
  amountCents: r.amount_cents,
  category: r.category ?? '',
  note: r.note ?? '',
  need: r.need === 'essential' || r.need === 'flexible' ? r.need : '',
  source: r.source,
  auto: r.auto === 1,
  ...(r.merchant_key ? { key: r.merchant_key } : {}),
  ...(r.motivo ? { motivo: r.motivo } : {}),
  ...(r.label ? { label: r.label } : {}),
  ...(r.source === 'card' ? { card: true as const } : {}),
  ...(r.source === 'coverflex' ? { coverflex: true as const } : {}),
  ...(r.charge_kind ? { ck: r.charge_kind } : {}),
  ...(r.inst_of != null && r.inst_n != null
    ? {
        inst: {
          of: r.inst_of,
          n: r.inst_n,
          ...(r.inst_left != null ? { leftCents: r.inst_left } : {}),
          ...(r.inst_last ? { last: true as const } : {}),
        },
      }
    : {}),
});

export type IncomeRow = {
  id: string;
  date: string;
  amount_cents: number;
  kind: string;
  merchant_key: string | null;
  ref: string | null;
  note: string | null;
  source: string | null;
  skip: number;
};

export const INCOME_COLS = 'id, date, amount_cents, kind, merchant_key, ref, note, source, skip';

export const toIncome = (r: IncomeRow): Income => ({
  id: r.id,
  date: r.date,
  amountCents: r.amount_cents,
  kind: r.kind,
  key: r.merchant_key ?? '',
  ...(r.ref ? { ref: r.ref } : {}),
  note: r.note ?? '',
  source: r.source ?? '',
  ...(r.skip ? { skip: true } : {}),
});

export type BankLineRow = {
  id: string;
  account: string;
  stmt: string;
  file: string | null;
  seq: number | null;
  date: string;
  description: string;
  amount_cents: number;
  balance_cents: number | null;
};

export const BANK_COLS = 'id, account, stmt, file, seq, date, description, amount_cents, balance_cents';

export const toBankLine = (r: BankLineRow): BankLine => ({
  id: r.id,
  account: r.account,
  stmt: r.stmt,
  file: r.file ?? '',
  seq: r.seq ?? 0,
  date: r.date,
  desc: r.description,
  amountCents: r.amount_cents,
  balanceCents: r.balance_cents ?? null,
});
