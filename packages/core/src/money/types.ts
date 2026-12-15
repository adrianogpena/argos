import type { Cents } from '../base/index.js';

export type Need = 'essential' | 'flexible';

export type Installment = { of: number; n: number; leftCents?: Cents; last?: true };

export type Expense = {
  id: string;
  date: string;
  amountCents: Cents;
  category: string;
  note: string;
  need: Need | '';
  source?: string;
  auto?: boolean;
  key?: string;
  motivo?: string;
  label?: string;
  card?: true;
  coverflex?: true;
  ck?: 'interest' | 'stamp' | 'fee';
  inst?: Installment;
};

export type ExpenseRule = {
  id: string;
  category?: string;
  need?: Need | '';
  label?: string;
  tag?: string;
  skip?: boolean;
};

export type Income = {
  id: string;
  date: string;
  amountCents: Cents;
  kind: string;
  key: string;
  ref?: string;
  note: string;
  source: string;
  skip?: boolean;
};

export type BankLine = {
  id?: string;
  account: string;
  stmt: string;
  file: string;
  seq: number;
  date: string;
  desc: string;
  amountCents: Cents;
  /** Saldo depois da linha; null quando a fonte não informa (sincronização com o banco). */
  balanceCents: Cents | null;
};

export type BankMonthStatus = 'arquivado' | 'aberto' | 'aguardando' | 'pendente' | 'validado';

export type BankMonth = {
  id: string;
  status: BankMonthStatus;
  validatedAt?: string;
  snapshot?: Record<string, unknown>;
};
