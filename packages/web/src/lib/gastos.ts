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
