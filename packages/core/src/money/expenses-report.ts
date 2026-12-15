// Relatórios da aba Gastos: lógica pura (sem DOM, sem rede).
// Entradas: `items` = gastos (coleção expenses), `lines` = linhas do extrato (bank-lines, só para achar o salário).
import { addMonths, type Cents } from '../base/index.js';
import { displayName } from './classify.js';
import { fundingMonth, PAY_SLIP_DAYS } from './income.js';
import type { Expense } from './types.js';

export { addMonths };

/** Meses em que entra o 13º/14º salário (pago junto ao salário normal): junho e novembro. */
export const DOUBLE_MONTHS: readonly number[] = [6, 11];

export const monthKey = (y: number, m: number): string => `${y}-${String(m).padStart(2, '0')}`;
export const nowKey = (now: Date): string => monthKey(now.getFullYear(), now.getMonth() + 1);
export const daysIn = (k: string): number => new Date(Number(k.slice(0, 4)), Number(k.slice(5)), 0).getDate();

const median = (a: number[]): number => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? (s[h] as number) : ((s[h - 1] as number) + (s[h] as number)) / 2;
};
const sum = (a: number[]): number => a.reduce((s, x) => s + x, 0);
const dayOf = (date: string): number => Number(date.slice(8, 10));

type Item = Pick<Expense, 'date' | 'amountCents' | 'category'> &
  Partial<Pick<Expense, 'key' | 'label' | 'note' | 'need'>>;

/** Chave de agrupamento do comerciante; sem chave (lançamento manual) usa categoria + rótulo. */
export const mkey = (x: Item): string => x.key || (x.label ? `m:${x.category}|${x.label}` : '');

// ───────────────────────── Salário ─────────────────────────

export type SalaryLine = { date: string; desc?: string; amountCents: Cents };
export type SalaryPlan = { baseCents: Cents; day: number; doubleMonths: readonly number[]; pays: SalaryLine[] };

/** Acha o salário nas entradas do extrato ("... VENCIMENTO"). Base = mediana dos últimos 6 pagamentos, sem os dobrados. */
export function salaryPlan(lines: SalaryLine[], doubleMonths: readonly number[] = DOUBLE_MONTHS): SalaryPlan | null {
  const pays = lines
    .filter((l) => l.amountCents > 0 && /VENCIMENTO/i.test(l.desc || ''))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!pays.length) return null;
  const last = pays.slice(-6);
  const med = median(last.map((p) => p.amountCents));
  const singles = last.filter((p) => p.amountCents <= med * 1.5);
  const base = median(singles.map((p) => p.amountCents));
  const day = Math.round(median(last.map((p) => dayOf(p.date)).filter((d) => d > PAY_SLIP_DAYS)));
  return { baseCents: Math.round(base), day, doubleMonths, pays };
}

export type ExpectedIncome = { date: string; amountCents: Cents; double: boolean };

/**
 * Salário que paga os gastos de `month`: o do mês anterior, recebido no fim dele (com o 13º/14º se o mês de pagamento
 * for junho ou novembro). `date` = dia esperado do pagamento (no mês anterior).
 */
export function expectedIncome(plan: SalaryPlan | null, month: string): ExpectedIncome | null {
  if (!plan) return null;
  const pm = addMonths(month, -1);
  const double = plan.doubleMonths.includes(Number(pm.slice(5)));
  const d = Math.min(plan.day, daysIn(pm));
  return {
    date: `${pm}-${String(d).padStart(2, '0')}`,
    amountCents: Math.round(plan.baseCents * (double ? 2 : 1)),
    double,
  };
}

/** Quanto do salário que paga `month` já caiu na conta (pagamentos do fim do mês anterior ou até o dia 5 deste mês). */
export const receivedIncome = (plan: SalaryPlan | null, month: string): Cents =>
  plan ? sum(plan.pays.filter((p) => fundingMonth(p.date) === month).map((p) => p.amountCents)) : 0;

// ───────────────────────── Gastos fixos ─────────────────────────

export type Recurring = {
  key: string;
  name: string;
  category: string;
  label: string;
  need: string;
  amountCents: Cents;
  months: number;
  day: number;
};

/**
 * Gastos que se repetem todo mês: comerciantes presentes em pelo menos `minMonths` dos `window` meses completos antes
 * de `now`. Valor estimado = mediana dos últimos 3 meses em que apareceu; dia = mediana do dia do mês.
 */
export function recurring(items: Item[], now: Date, { window = 6, minMonths = 4 } = {}): Recurring[] {
  const cur = nowKey(now);
  const months = Array.from({ length: window }, (_, i) => addMonths(cur, -(i + 1)));
  type Acc = { key: string; byMonth: Map<string, Cents>; days: number[]; last: Item };
  const g = new Map<string, Acc>();
  for (const x of items) {
    const k = mkey(x);
    const m = x.date.slice(0, 7);
    if (!k || !months.includes(m)) continue;
    let r = g.get(k);
    if (!r) {
      r = { key: k, byMonth: new Map(), days: [], last: x };
      g.set(k, r);
    }
    r.byMonth.set(m, (r.byMonth.get(m) || 0) + x.amountCents);
    r.days.push(dayOf(x.date));
    if (x.date > r.last.date) r.last = x;
  }
  const out: Recurring[] = [];
  for (const r of g.values()) {
    if (r.byMonth.size < minMonths) continue;
    // Fixo = valor estável: pelo menos 70% dos meses dentro de ±25% da mediana, e no máximo ~2 lançamentos por mês.
    const vals = [...r.byMonth.values()];
    const med = median(vals);
    if (
      r.days.length / r.byMonth.size > 2.5 ||
      vals.filter((v) => Math.abs(v - med) <= med * 0.25).length < Math.ceil(r.byMonth.size * 0.7)
    )
      continue;
    const ms = [...r.byMonth.keys()].sort().slice(-3);
    out.push({
      key: r.key,
      name: displayName(r.last.note) || r.last.label || r.key,
      category: r.last.category,
      label: r.last.label || '',
      need: r.last.need || '',
      amountCents: Math.round(median(ms.map((m) => r.byMonth.get(m) as number))),
      months: r.byMonth.size,
      day: Math.round(median(r.days)),
    });
  }
  return out.sort((a, b) => b.amountCents - a.amountCents);
}

/** Média mensal do que NÃO é fixo, nos últimos `n` meses completos. */
export function variableAverage(items: Item[], fixed: { key: string }[], now: Date, n = 3): Cents {
  const fk = new Set(fixed.map((f) => f.key));
  const cur = nowKey(now);
  const months = Array.from({ length: n }, (_, i) => addMonths(cur, -(i + 1)));
  const tot = sum(
    items.filter((x) => months.includes(x.date.slice(0, 7)) && !fk.has(mkey(x))).map((x) => x.amountCents),
  );
  return Math.round(tot / n);
}

// ───────────────────────── Previsão ─────────────────────────

/**
 * Previsão de um mês. Para o mês corrente só conta o que falta (salário ainda não recebido, fixos ainda não pagos);
 * para um mês futuro conta tudo (`future: true` força isso). `free` = receita - fixos; `afterVariable` = free - gasto
 * variável típico.
 */
export function forecast(items: Item[], plan: SalaryPlan | null, month: string, now: Date, { future = false } = {}) {
  const cur = nowKey(now);
  const isCurrent = !future && month === cur;
  const fixed = recurring(items, now);
  const inc = expectedIncome(plan, month);
  const paid = new Map<string, Cents>();
  for (const x of items) {
    if (x.date.startsWith(month)) {
      const k = mkey(x);
      paid.set(k, (paid.get(k) || 0) + x.amountCents);
    }
  }
  const rows = fixed
    .map((f) => {
      const done = isCurrent && (paid.get(f.key) || 0) >= f.amountCents * 0.5;
      return { ...f, date: `${month}-${String(Math.min(f.day, daysIn(month))).padStart(2, '0')}`, done };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || b.amountCents - a.amountCents);
  const got = isCurrent ? receivedIncome(plan, month) : 0;
  const incomePending = inc ? (isCurrent ? Math.max(0, inc.amountCents - got) : inc.amountCents) : 0;
  const incomeDone = Boolean(inc && isCurrent && incomePending < inc.amountCents * 0.1);
  const fixedTotal = sum(rows.filter((r) => !r.done).map((r) => r.amountCents));
  const variable = variableAverage(items, fixed, now);
  const free = incomePending - fixedTotal;
  return {
    month,
    isCurrent,
    income: inc,
    receivedCents: got,
    incomePendingCents: incomeDone ? 0 : incomePending,
    rows,
    fixedTotalCents: fixedTotal,
    freeCents: free,
    variableCents: variable,
    afterVariableCents: free - variable,
  };
}

// ───────────────────────── Projeção do mês corrente ─────────────────────────

/**
 * Ritmo do mês em andamento: gasto até o último lançamento, previsão de fechamento (fixos esperados + variável no
 * ritmo atual) e o mesmo dia do mês anterior. Sem lançamento no mês, devolve null.
 */
export function projection(items: Item[], now: Date) {
  const cur = nowKey(now);
  const last = items.reduce((m, x) => (x.date.startsWith(cur) && x.date > m ? x.date : m), '');
  if (!last) return null;
  const day = Math.min(dayOf(last), now.getDate());
  const dim = daysIn(cur);
  const prev = addMonths(cur, -1);
  const fixed = recurring(items, now);
  const fk = new Set(fixed.map((f) => f.key));
  const inCur = items.filter((x) => x.date.startsWith(cur) && dayOf(x.date) <= day);
  const spent = sum(inCur.map((x) => x.amountCents));
  const varSoFar = sum(inCur.filter((x) => !fk.has(mkey(x))).map((x) => x.amountCents));
  const paidFixed = new Map<string, Cents>();
  for (const x of inCur) if (fk.has(mkey(x))) paidFixed.set(mkey(x), (paidFixed.get(mkey(x)) || 0) + x.amountCents);
  const fixedTotal = sum(fixed.map((f) => Math.max(f.amountCents, paidFixed.get(f.key) || 0)));
  const projected = Math.round(fixedTotal + (varSoFar / Math.max(day, 1)) * dim);
  const prevItems = items.filter((x) => x.date.startsWith(prev));
  return {
    month: cur,
    day,
    dim,
    spentCents: spent,
    projectedCents: projected,
    fixedTotalCents: fixedTotal,
    varSoFarCents: varSoFar,
    prevSameDayCents: sum(prevItems.filter((x) => dayOf(x.date) <= day).map((x) => x.amountCents)),
    prevTotalCents: sum(prevItems.map((x) => x.amountCents)),
  };
}

// ───────────────────────── Comerciantes, médias, essencial x flexível ─────────────────────────

/** Maiores comerciantes entre dois meses (inclusive), com total, número de compras e participação. */
export function topMerchants(items: Item[], from: string, to: string, n = 10) {
  type Row = { key: string; name: string; category: string; amountCents: Cents; count: number; latest: string };
  const g = new Map<string, Row>();
  let total = 0;
  for (const x of items) {
    const m = x.date.slice(0, 7);
    if (m < from || m > to) continue;
    total += x.amountCents;
    const k = mkey(x) || `c:${x.category}`;
    let r = g.get(k);
    if (!r) {
      r = { key: k, name: '', category: x.category, amountCents: 0, count: 0, latest: '' };
      g.set(k, r);
    }
    r.amountCents += x.amountCents;
    r.count++;
    if (x.date >= r.latest) {
      r.latest = x.date;
      r.name = displayName(x.note) || x.label || x.category;
      r.category = x.category;
    }
  }
  return {
    totalCents: total,
    rows: [...g.values()]
      .sort((a, b) => b.amountCents - a.amountCents)
      .slice(0, n)
      .map((r) => ({ ...r, share: total ? r.amountCents / total : 0 })),
  };
}

/** Cada categoria do mês contra a média dos `n` meses anteriores. Mês em andamento: compara só até o mesmo dia. */
export function categoryVsAverage(items: Item[], month: string, now: Date, n = 3) {
  const upto = month === nowKey(now) ? now.getDate() : 31;
  const prevs = Array.from({ length: n }, (_, i) => addMonths(month, -(i + 1)));
  const cur = new Map<string, number>();
  const avg = new Map<string, number>();
  for (const x of items) {
    const m = x.date.slice(0, 7);
    if (m === month) cur.set(x.category, (cur.get(x.category) || 0) + x.amountCents);
    else if (prevs.includes(m) && dayOf(x.date) <= upto)
      avg.set(x.category, (avg.get(x.category) || 0) + x.amountCents / n);
  }
  return [...new Set([...cur.keys(), ...avg.keys()])]
    .map((category) => {
      const c = cur.get(category) || 0;
      const a = Math.round(avg.get(category) || 0);
      return { category, amountCents: c, avgCents: a, diffCents: c - a };
    })
    .sort((a, b) => Math.abs(b.diffCents) - Math.abs(a.diffCents));
}

/** Essencial, flexível e sem tipo por mês (em centavos), do mais antigo ao mais novo, com meses vazios preenchidos. */
export function needByMonth(items: Item[], months: number, endMonth: string) {
  const ks = Array.from({ length: months }, (_, i) => addMonths(endMonth, i - months + 1));
  const m = new Map(ks.map((k) => [k, { month: k, essential: 0, flexible: 0, none: 0 }]));
  for (const x of items) {
    const r = m.get(x.date.slice(0, 7));
    if (r) r[x.need === 'essential' || x.need === 'flexible' ? x.need : 'none'] += x.amountCents;
  }
  return ks.map((k) => ({ ...(m.get(k) as { month: string; essential: number; flexible: number; none: number }) }));
}
