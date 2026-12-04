import { describe, expect, test } from 'vitest';
import {
  compare,
  FLOOR,
  type ForecastStatement,
  installment,
  monthsBetween,
  paidMode,
  simulate,
  stampRatio,
} from '../../src/card/card-forecast.js';

const near = (a: number, b: number, e = 1.1) => expect(Math.abs(a - b)).toBeLessThanOrEqual(e);
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const last = <T>(a: T[]): T => a[a.length - 1] as T;

const ST = (o: Partial<ForecastStatement> = {}): ForecastStatement => ({
  stmt: '2030-01',
  balanceCents: 100000,
  prevBalanceCents: 90000,
  debitsCents: 15000,
  creditsCents: 5000,
  optionPctBp: 1500,
  tanBp: 1200,
  payDate: '2030-02-11',
  minDueCents: 3000,
  next: { total: { capitalCents: 13500, interestCents: 1200, stampCents: 300, feesCents: 0, totalCents: 15000 } },
  ...o,
});

describe('card-forecast', () => {
  test('installment: 15% do saldo, mínimo 20% disso, piso de 10 e nunca acima do saldo', () => {
    expect(installment(100000, 1500)).toBe(15000);
    expect(installment(100000, 1500, 'min')).toBe(3000);
    expect(installment(4000, 1500)).toBe(FLOOR);
    expect(installment(4000, 1500, 'min')).toBe(FLOOR);
    expect(installment(600, 1500)).toBe(600);
  });

  test('simulate percent: 1ª parcela é a do extrato; juros = (saldo - parcela) x TAN/12; fecha em zero', () => {
    const s = simulate(ST()) as NonNullable<ReturnType<typeof simulate>>;
    const r0 = s.rows[0]!;
    expect(r0.paymentCents).toBe(15000);
    expect(r0.month).toBe('2030-02');
    expect(r0.balanceAfterCents).toBe(85000);
    expect(r0.chargesCents).toBe(1500);
    expect(r0.capitalCents).toBe(13500);
    const b2 = 85000 + 850 * 1.1373;
    near(s.rows[1]?.paymentCents ?? 0, b2 * 0.15);
    near(s.rows[1]?.chargesCents ?? 0, 850 * 1.1373);
    expect(s.capped).toBe(false);
    expect(s.end).toBe(last(s.rows).month);
    expect(s.months).toBe(s.rows.length);
    near(last(s.rows).balanceAfterCents, 0, 0.1);
  });

  test('simulate: o total pago é o saldo mais os juros e selo que ainda serão cobrados', () => {
    const s = simulate(ST())!;
    const future = sum(s.rows.slice(1).map((r) => r.chargesCents));
    near(s.totalPaidCents, 100000 + future, 5);
    near(s.futureChargesCents, future, 5);
    expect(s.futureChargesCents).toBeGreaterThan(0);
  });

  test('simulate min: 1ª parcela é o mínimo do extrato, prazo bem maior e mais juros', () => {
    const p = simulate(ST())!;
    const m = simulate(ST(), { mode: 'min' })!;
    expect(m.rows[0]?.paymentCents).toBe(3000);
    expect(m.months).toBeGreaterThan(p.months * 3);
    expect(m.futureChargesCents).toBeGreaterThan(p.futureChargesCents * 2);
  });

  test('simulate: sem dívida devolve null; limite de meses marca capped', () => {
    expect(simulate(ST({ balanceCents: 0 }))).toBeNull();
    const c = simulate(ST({ tanBp: 20000 }), { mode: 'min', maxMonths: 24 })!;
    expect(c.capped).toBe(true);
    expect(c.end).toBeNull();
    expect(c.months).toBe(24);
  });

  test('simulate: sem "próximo pagamento" no extrato calcula pela opção; sem payDate usa o mês seguinte', () => {
    const s = simulate(ST({ next: null, payDate: null }))!;
    expect(s.rows[0]?.paymentCents).toBe(15000);
    expect(s.rows[0]?.month).toBe('2030-02');
    expect(s.rows[0]?.chargesCents).toBe(0);
  });

  test('paidMode: reconhece se pagou o mínimo ou a parcela do banco do extrato anterior', () => {
    const prev = ST({ stmt: '2029-12' });
    const cur = (o: number) => ST({ paid: { totalCents: o }, paidFractioned: null });
    expect(paidMode([prev, cur(3000)])).toBe('min');
    expect(paidMode([prev, cur(15000)])).toBe('percent');
    expect(paidMode([prev, cur(7700)])).toBeNull();
    expect(paidMode([prev])).toBeNull();
  });

  test('compare: acréscimo x baixa, parcela e prazo mudam quando a dívida cresce', () => {
    const a = ST({
      stmt: '2029-12',
      balanceCents: 80000,
      prevBalanceCents: 80000,
      payDate: '2030-01-11',
      next: { total: { capitalCents: 12000, interestCents: 0, stampCents: 0, feesCents: 0, totalCents: 12000 } },
      minDueCents: 2400,
    });
    const rows = compare([ST(), a], { detail: { '2030-01': { purchasesCents: 13500, chargesCents: 1500 } } });
    expect(rows.map((r) => r.stmt)).toEqual(['2029-12', '2030-01']);
    const r = rows[1]!;
    expect(r.netCents).toBe(10000);
    expect(r.grew).toBe(true);
    expect(r.purchasesCents).toBe(13500);
    expect(r.chargesCents).toBe(1500);
    expect(r.parcelaCents).toBe(15000);
    expect(r.parcelaDeltaCents).toBe(3000);
    expect(r.endDelta).toBeGreaterThanOrEqual(1);
    expect(rows[0]?.parcelaDeltaCents).toBeNull();
    expect(rows[0]?.purchasesCents).toBeNull();
  });

  test('stampRatio e monthsBetween', () => {
    near(
      stampRatio([
        { interestCents: 1000, stampCents: 140 },
        { interestCents: 0, stampCents: 0 },
        { interestCents: 2000, stampCents: 260 },
      ]),
      4 / 30,
      0.001,
    );
    expect(stampRatio([])).toBe(0.1373);
    expect(monthsBetween('2029-11', '2030-02')).toBe(3);
  });

  test('plano: extra mensal e extra em jun/nov encurtam o prazo e cortam juros; auto + extra = parcela', () => {
    const base = simulate(ST(), { mode: 'min' })!;
    const mo = simulate(ST(), { mode: 'min', extraCents: 10000 })!;
    const sp = simulate(ST(), { mode: 'min', specialCents: 50000 })!;
    expect(mo.rows[0]?.paymentCents).toBe(13000);
    expect(mo.rows[0]?.autoCents).toBe(3000);
    expect(mo.rows[0]?.extraCents).toBe(10000);
    expect(mo.months).toBeLessThan(base.months);
    expect(mo.futureChargesCents).toBeLessThan(base.futureChargesCents);
    expect(sp.rows[0]?.extraCents).toBe(0);
    expect(sp.rows.find((r) => r.month.endsWith('-06'))?.extraCents).toBe(50000);
    expect(
      sp.rows.filter((r) => r.month.endsWith('-11')).every((r) => r.extraCents === 50000 || r.balanceAfterCents === 0),
    ).toBe(true);
    for (const r of mo.rows) near(r.paymentCents, r.autoCents + r.extraCents);
  });

  test('plano: compras novas aumentam saldo e prazo; se superam o pagamento a dívida nunca fecha', () => {
    const a = simulate(ST(), { mode: 'min', extraCents: 10000 })!;
    const b = simulate(ST(), { mode: 'min', extraCents: 10000, purchasesCents: 5000 })!;
    expect(b.months).toBeGreaterThan(a.months);
    near(b.futureChargesCents, b.totalPaidCents - 100000 - b.boughtCents);
    expect(simulate(ST(), { mode: 'min', purchasesCents: 40000, maxMonths: 60 })?.capped).toBe(true);
  });
});
