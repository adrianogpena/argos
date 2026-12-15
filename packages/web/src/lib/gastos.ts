export interface Recurring {
  key: string;
  name: string;
  category: string;
  label: string;
  need: string;
  amountCents: number;
  months: number;
  day: number;
}

export interface ForecastRow extends Recurring {
  date: string;
  done: boolean;
}

export interface Forecast {
  month: string;
  isCurrent: boolean;
  income: { date: string; amountCents: number; double: boolean } | null;
  receivedCents: number;
  incomePendingCents: number;
  rows: ForecastRow[];
  fixedTotalCents: number;
  freeCents: number;
  variableCents: number;
  afterVariableCents: number;
}

export interface MonthBalance {
  month: string;
  earnedCents: number;
  spentCents: number;
  balanceCents: number;
  saved: number | null;
  kinds: { kind: string; amountCents: number }[];
}

export interface OpenMonthReport {
  month: string;
  day: number;
  dim: number;
  daysLeft: number;
  budget: {
    incomeCents: number;
    spentCents: number;
    fixedPendingCents: number;
    remainingCents: number;
    perDayCents: number;
  } | null;
  fixed: {
    paid: { key: string; name: string; date: string; amountCents: number }[];
    pending: { key: string; name: string; date: string; amountCents: number }[];
    paidCents: number;
    pendingCents: number;
  };
  variable: { soFarCents: number; typicalSameDayCents: number; diffCents: number };
  curve: { current: number[]; previous: number[]; average: number[]; projectedCents: number };
  top: { date: string; name: string; category: string; amountCents: number }[];
  perDay: { currentCents: number; previousCents: number; daysWithoutSpend: number };
  card: {
    purchasesCents: number | null;
    due: { dueCents: number; date: string | null; paidCents: number } | null;
  };
  sync: {
    lastSyncAt: string | null;
    balance: { matches: boolean | null; diffCents: number | null } | null;
  } | null;
}

export interface ExpensesReport {
  ok: true;
  month: string;
  monthly: { month: string; total: number }[];
  byCategory: { category: string; amountCents: number; share: number }[];
  need: { essential: number; flexible: number; none: number };
  needByMonth: { month: string; essential: number; flexible: number; none: number }[];
  vsAverage: { category: string; amountCents: number; avgCents: number; diffCents: number }[];
  fixed: Recurring[];
  merchants: {
    totalCents: number;
    rows: { key: string; name: string; category: string; amountCents: number; count: number; share: number }[];
  };
  merchantsByRange?: Record<'month' | '12m' | 'year', ExpensesReport['merchants']>;
  labels: { category: string; amountCents: number; labels: { label: string; amountCents: number }[] }[];
  forecast: Forecast | null;
  pace: {
    month: string;
    day: number;
    dim: number;
    spentCents: number;
    projectedCents: number;
    fixedTotalCents: number;
    varSoFarCents: number;
    prevSameDayCents: number;
    prevTotalCents: number;
  } | null;
  openMonth?: OpenMonthReport | null;
  balance: {
    rows: MonthBalance[];
    summary: { earnedCents: number; spentCents: number; balanceCents: number; saved: number; over: number };
  };
}

export const INCOME_KIND_LABEL: Record<string, string> = {
  salary: 'Salário',
  coverflex: 'Vale refeição',
  transfer: 'Transferência',
  refund: 'Devolução',
  tax: 'Reembolso de impostos',
  interest: 'Juros',
  other: 'Outros',
};

export const currentMonth = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export interface ExpenseItem {
  id: string;
  date: string;
  amountCents: number;
  category: string;
  note: string;
  need: 'essential' | 'flexible' | '';
  source?: string;
  auto?: boolean;
  key?: string;
  motivo?: string;
  label?: string;
  card?: true;
  coverflex?: true;
  ck?: 'interest' | 'stamp' | 'fee';
  inst?: { of: number; n: number; leftCents?: number; last?: true };
  rev: number;
}

export interface IncomeItem {
  id: string;
  date: string;
  amountCents: number;
  kind: string;
  note: string;
  skip?: boolean;
  rev: number;
}

export interface RuleItem {
  key: string;
  category: string | null;
  need: string | null;
  note: string | null;
  tag: string | null;
  skip: boolean;
  rev: number;
}

export type ExpenseFilter = 'all' | 'review' | 'essential' | 'flexible';

export const NEED_LABEL: Record<string, string> = { essential: 'Essencial', flexible: 'Flexível' };
export const UNCATEGORIZED = 'Sem categoria';

export const filterExpenses = (items: ExpenseItem[], filter: ExpenseFilter): ExpenseItem[] =>
  items
    .filter((x) => filter === 'all' || (filter === 'review' ? x.auto === true : x.need === filter))
    .sort((a, b) => b.date.localeCompare(a.date) || b.amountCents - a.amountCents);

export const reviewCount = (items: ExpenseItem[]): number => items.filter((x) => x.auto === true).length;

/** Outros lançamentos do mesmo comerciante ainda não confirmados. */
export const similarCount = (items: ExpenseItem[], x: Pick<ExpenseItem, 'id' | 'key'>): number =>
  x.key ? items.filter((y) => y.key === x.key && y.id !== x.id && y.auto === true).length : 0;

export const instLabel = (i: NonNullable<ExpenseItem['inst']>): string => `parcela ${i.n}/${i.of}`;
