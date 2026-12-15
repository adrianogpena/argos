// Resumo do mês em aberto: lógica pura (sem DOM, sem rede). Responde "como está indo o mês".
import { addMonths, type Cents } from '../base/index.js';
import { displayName } from './classify.js';
import {
  daysIn,
  forecast,
  mkey,
  nowKey,
  projection,
  receivedIncome,
  recurring,
  type SalaryPlan,
} from './expenses-report.js';
import type { Expense } from './types.js';

type Item = Pick<Expense, 'date' | 'amountCents' | 'category'> &
  Partial<Pick<Expense, 'key' | 'label' | 'note' | 'need'>>;

const sum = (a: number[]): number => a.reduce((s, x) => s + x, 0);
const dayOf = (date: string): number => Number(date.slice(8, 10));

/** Dados que não saem dos gastos: o cartão, a sincronização e o saldo do banco. Montados pela API. */
export type OpenMonthExtra = {
  /** Compras do cartão que a API viu no mês e que ainda não estão em Gastos (aproximado). */
  cardPurchasesCents?: Cents | null;
  /** Parcela do cartão que vence no mês, e quanto dela já saiu da conta. */
  cardDue?: { dueCents: Cents; date: string | null; paidCents: Cents } | null;
  sync?: {
    lastSyncAt: string | null;
    balance: { matches: boolean | null; diffCents: number | null } | null;
  } | null;
};

/** Gasto acumulado dia a dia (1..n) de um mês. */
export const cumulativeByDay = (items: readonly Item[], month: string, n: number): Cents[] => {
  const perDay = Array.from({ length: n }, () => 0);
  for (const x of items) {
    if (!x.date.startsWith(month)) continue;
    const d = dayOf(x.date);
    if (d >= 1 && d <= n) perDay[d - 1] = (perDay[d - 1] ?? 0) + x.amountCents;
  }
  let acc = 0;
  return perDay.map((v) => {
    acc += v;
    return acc;
  });
};

/**
 * Resumo do mês corrente: orçamento restante, fixos pagos e a pagar, variável contra o típico, curva acumulada
 * (mês atual, anterior e média de 3 meses), maiores gastos e média por dia. `extra` traz cartão e sincronização.
 */
export function openMonth(items: readonly Item[], plan: SalaryPlan | null, now: Date, extra: OpenMonthExtra = {}) {
  const month = nowKey(now);
  const dim = daysIn(month);
  const day = Math.min(now.getDate(), dim);
  const daysLeft = Math.max(1, dim - day + 1);
  const list = [...items];
  const fixed = recurring(list, now);
  const fk = new Set(fixed.map((f) => f.key));
  const cur = list.filter((x) => x.date.startsWith(month));
  const spent = sum(cur.map((x) => x.amountCents));
  const fc = forecast(list, plan, month, now);

  const paidRows = fc.rows.filter((r) => r.done);
  const pendingRows = fc.rows.filter((r) => !r.done);
  const fixedPending = sum(pendingRows.map((r) => r.amountCents));

  const income = fc.income ? Math.max(fc.income.amountCents, receivedIncome(plan, month)) : null;
  const remaining = income === null ? null : income - spent - fixedPending;

  const prevMonths = [1, 2, 3].map((i) => addMonths(month, -i));
  const nonFixed = (x: Item): boolean => !fk.has(mkey(x));
  const varSoFar = sum(cur.filter(nonFixed).map((x) => x.amountCents));
  const typicalSameDay = Math.round(
    sum(
      list
        .filter((x) => prevMonths.includes(x.date.slice(0, 7)) && dayOf(x.date) <= day && nonFixed(x))
        .map((x) => x.amountCents),
    ) / prevMonths.length,
  );

  const prev = addMonths(month, -1);
  const prevItems = list.filter((x) => x.date.startsWith(prev));
  const prevSameDay = sum(prevItems.filter((x) => dayOf(x.date) <= day).map((x) => x.amountCents));
  const spendDays = new Set(cur.map((x) => dayOf(x.date)));

  const proj = projection(list, now);
  const prevCum = cumulativeByDay(list, prev, daysIn(prev));
  const prevCums = prevMonths.map((m) => cumulativeByDay(list, m, daysIn(m)));
  const avgCum = Array.from({ length: dim }, (_, i) =>
    Math.round(sum(prevCums.map((c) => c[Math.min(i, c.length - 1)] ?? 0)) / prevCums.length),
  );

  const top = cur
    .filter(nonFixed)
    .sort((a, b) => b.amountCents - a.amountCents || b.date.localeCompare(a.date))
    .slice(0, 5)
    .map((x) => ({
      date: x.date,
      name: displayName(x.note ?? '') || x.label || x.category,
      category: x.category,
      amountCents: x.amountCents,
    }));

  return {
    month,
    day,
    dim,
    daysLeft,
    budget:
      income === null || remaining === null
        ? null
        : {
            incomeCents: income,
            spentCents: spent,
            fixedPendingCents: fixedPending,
            remainingCents: remaining,
            perDayCents: Math.round(remaining / daysLeft),
          },
    fixed: {
      paid: paidRows.map((r) => ({ key: r.key, name: r.name, date: r.date, amountCents: r.amountCents })),
      pending: pendingRows.map((r) => ({ key: r.key, name: r.name, date: r.date, amountCents: r.amountCents })),
      paidCents: sum(paidRows.map((r) => r.amountCents)),
      pendingCents: fixedPending,
    },
    variable: {
      soFarCents: varSoFar,
      typicalSameDayCents: typicalSameDay,
      diffCents: varSoFar - typicalSameDay,
    },
    curve: {
      current: cumulativeByDay(list, month, day),
      previous: prevCum,
      average: avgCum,
      projectedCents: proj ? proj.projectedCents : spent,
    },
    top,
    perDay: {
      currentCents: Math.round(spent / Math.max(day, 1)),
      previousCents: Math.round(prevSameDay / Math.max(day, 1)),
      daysWithoutSpend: day - [...spendDays].filter((d) => d <= day).length,
    },
    card: {
      purchasesCents: extra.cardPurchasesCents ?? null,
      due: extra.cardDue ?? null,
    },
    sync: extra.sync ?? null,
  };
}

export type OpenMonth = ReturnType<typeof openMonth>;
