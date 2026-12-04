// Previsão do cartão de crédito: sem nenhuma compra nova, quais seriam as parcelas e quando a dívida acaba.
// Centavos inteiros; TAN e opção de pagamento em pontos-base (15% = 1500); as contas internas usam fração.
//   parcela "percentual" = opção % do saldo do extrato (já inclui juros e selo), mínimo FLOOR
//   parcela "mínimo"     = 20% da parcela percentual, mínimo FLOOR
//   juros                = (saldo anterior - pagamento) x TAN / 12
//   selo                 = STAMP_RATIO x juros
import { addMonths, type Cents } from '../base/index.js';
import type { Row5 } from './card-month.js';

export const FLOOR: Cents = 1000;
export const STAMP_RATIO = 0.1373;
export const MODES = { percent: 'Parcela do banco', min: 'Só o mínimo' } as const;
export type Mode = keyof typeof MODES;

const sum = (a: readonly number[]): number => a.reduce((s, x) => s + x, 0);
const idx = (k: string): number => Number(k.slice(0, 4)) * 12 + Number(k.slice(5, 7));
/** Diferença em meses entre duas chaves AAAA-MM. */
export const monthsBetween = (a: string, b: string): number => idx(b) - idx(a);

/** Extrato como a previsão o lê (subconjunto de `card-statements`). */
export type ForecastStatement = {
  stmt: string;
  balanceCents: Cents;
  prevBalanceCents?: Cents | null;
  debitsCents?: Cents | null;
  creditsCents?: Cents | null;
  optionPctBp?: number | null;
  tanBp?: number | null;
  payDate?: string | null;
  minDueCents?: Cents | null;
  next?: { total?: Row5 | null } | null;
  paid?: Pick<Row5, 'totalCents'> | null;
  paidFractioned?: Pick<Row5, 'totalCents'> | null;
};

/** Parcela de um saldo. `pctBp` = opção de pagamento (1500). Nunca passa do saldo. */
export function installment(balanceCents: Cents, pctBp: number, mode: Mode = 'percent'): Cents {
  const full = Math.max(FLOOR, (balanceCents * pctBp) / 10000);
  const p = mode === 'min' ? Math.max(FLOOR, full * 0.2) : full;
  return Math.round(Math.min(balanceCents, p));
}

/** Proporção selo ÷ juros nos últimos extratos com juros ({ interestCents, stampCents }). */
export function stampRatio(charges: readonly { interestCents: Cents; stampCents: Cents }[], n = 6): number {
  const rows = charges.filter((c) => c.interestCents > 0).slice(-n);
  const i = sum(rows.map((c) => c.interestCents));
  return i > 0 ? sum(rows.map((c) => c.stampCents)) / i : STAMP_RATIO;
}

export type SimOptions = {
  mode?: Mode;
  stamp?: number;
  maxMonths?: number;
  extraCents?: Cents;
  specialCents?: Cents;
  specialMonths?: readonly number[];
  purchasesCents?: Cents;
};

export type SimRow = {
  k: number;
  month: string;
  paymentCents: Cents;
  autoCents: Cents;
  extraCents: Cents;
  capitalCents: Cents;
  chargesCents: Cents;
  balanceAfterCents: Cents;
};

export type Simulation = {
  rows: SimRow[];
  months: number;
  end: string | null;
  totalPaidCents: Cents;
  futureChargesCents: Cents;
  boughtCents: Cents;
  capped: boolean;
  mode: Mode;
};

/**
 * Simula as parcelas a partir de um extrato, sem compras novas. Null se o extrato não tem dívida.
 * `extraCents` = pagamento manual todo mês; `specialCents` = a mais nos meses `specialMonths` (13º/14º: 6 e 11);
 * `purchasesCents` = compras novas por mês (entram no saldo do extrato seguinte, sem juros no mês).
 */
export function simulate(st: ForecastStatement | null | undefined, opts: SimOptions = {}): Simulation | null {
  const {
    mode = 'percent',
    stamp = STAMP_RATIO,
    maxMonths = 480,
    extraCents = 0,
    specialCents = 0,
    specialMonths = [6, 11],
    purchasesCents = 0,
  } = opts;
  if (!st || !(st.balanceCents > 0)) return null;
  const pctBp = st.optionPctBp || 1500;
  const r = (st.tanBp || 0) / 120000;
  const nx = st.next?.total;
  const start = (st.payDate || '').slice(0, 7) || addMonths(st.stmt, 1);
  let bal = st.balanceCents;
  let charges = nx ? nx.interestCents + nx.stampCents + nx.feesCents : 0;
  const rows: SimRow[] = [];
  let bought = 0;
  for (let k = 1; k <= maxMonths && bal > 0; k++) {
    const given = k === 1 ? (mode === 'min' ? st.minDueCents : nx?.totalCents) : null;
    const month = addMonths(start, k - 1);
    const manual = extraCents + (specialCents && specialMonths.includes(Number(month.slice(5))) ? specialCents : 0);
    const auto = given && given > 0 ? given : installment(bal, pctBp, mode);
    const payment = Math.min(bal, auto + manual);
    const after = bal - payment;
    const interest = after * r;
    const stampAmt = interest * stamp;
    rows.push({
      k,
      month,
      paymentCents: payment,
      autoCents: Math.min(auto, payment),
      extraCents: payment - Math.min(auto, payment),
      capitalCents: Math.max(0, payment - charges),
      chargesCents: Math.min(charges, payment),
      balanceAfterCents: after,
    });
    charges = Math.round(interest + stampAmt);
    if (after > 0) bought += purchasesCents;
    bal = after > 0 ? Math.round(after + charges + purchasesCents) : 0;
  }
  const done = bal <= 0;
  const totalPaid = sum(rows.map((x) => x.paymentCents));
  return {
    rows,
    months: rows.length,
    end: done ? (rows[rows.length - 1] as SimRow).month : null,
    totalPaidCents: totalPaid,
    futureChargesCents: totalPaid - st.balanceCents - bought,
    boughtCents: bought,
    capped: !done,
    mode,
  };
}

/** Qual parcela o dono pagou no último extrato: 'min', 'percent' ou null. Compara com o que o extrato anterior pedia. */
export function paidMode(statements: readonly ForecastStatement[]): Mode | null {
  const s = [...statements].sort((a, b) => a.stmt.localeCompare(b.stmt));
  const last = s[s.length - 1];
  const prev = s[s.length - 2];
  if (!last || !prev || !last.paid) return null;
  const paid = last.paid.totalCents + (last.paidFractioned ? last.paidFractioned.totalCents : 0);
  const near = (a: number, b: number | null | undefined) => b != null && Math.abs(a - b) <= 2;
  const asked = prev.next?.total?.totalCents;
  if (near(paid, prev.minDueCents) && !near(paid, asked)) return 'min';
  if (near(paid, asked)) return 'percent';
  return null;
}

export type CompareRow = {
  stmt: string;
  prevBalanceCents: Cents | null | undefined;
  balanceCents: Cents;
  debitsCents: Cents | null | undefined;
  creditsCents: Cents | null | undefined;
  netCents: Cents;
  grew: boolean;
  purchasesCents: Cents | null;
  chargesCents: Cents | null;
  parcelaCents: Cents | null;
  parcelaDeltaCents: Cents | null;
  end: string | null;
  endDelta: number | null;
};

/**
 * Por extrato: o que entrou na dívida (acréscimo) contra o que saiu (baixa), e o efeito na parcela e na data de quitação.
 * `detail` = { 'AAAA-MM': { purchasesCents, chargesCents } } vindo de card-lines (opcional).
 */
export function compare(
  statements: readonly ForecastStatement[],
  {
    mode = 'percent',
    detail = {},
    stamp = STAMP_RATIO,
  }: {
    mode?: Mode;
    detail?: Record<string, { purchasesCents: Cents; chargesCents: Cents }>;
    stamp?: number;
  } = {},
): CompareRow[] {
  const s = [...statements].sort((a, b) => a.stmt.localeCompare(b.stmt));
  const sims = s.map((x) => simulate(x, { mode, stamp }));
  return s.map((x, i) => {
    const sim = sims[i] ?? null;
    const prev = i ? (sims[i - 1] ?? null) : null;
    const d = detail[x.stmt] || null;
    const net = x.balanceCents - (x.prevBalanceCents ?? 0);
    const first = sim?.rows[0];
    const prevFirst = prev?.rows[0];
    return {
      stmt: x.stmt,
      prevBalanceCents: x.prevBalanceCents,
      balanceCents: x.balanceCents,
      debitsCents: x.debitsCents,
      creditsCents: x.creditsCents,
      netCents: net,
      grew: net > 0,
      purchasesCents: d ? d.purchasesCents : null,
      chargesCents: d ? d.chargesCents : null,
      parcelaCents: first ? first.paymentCents : null,
      parcelaDeltaCents: first && prevFirst ? first.paymentCents - prevFirst.paymentCents : null,
      end: sim ? sim.end : null,
      endDelta: sim?.end && prev?.end ? monthsBetween(prev.end, sim.end) : null,
    };
  });
}
