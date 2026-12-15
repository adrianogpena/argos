import { describe, expect, test } from 'vitest';
import { addMonths, salaryPlan } from '../../src/money/expenses-report.js';
import { cumulativeByDay, openMonth } from '../../src/money/open-month.js';
import type { Expense } from '../../src/money/types.js';

const NOW = new Date(2026, 11, 10);
const X = (date: string, euros: number, key: string, category = 'Outros', extra: Partial<Expense> = {}): Expense => ({
  id: date + key + euros,
  date,
  amountCents: Math.round(euros * 100),
  category,
  key,
  note: `COMPRA ${key.toUpperCase()}`,
  need: '',
  ...extra,
});
const pay = (date: string, euros: number) => ({ date, desc: 'TRANSFERENCIA - VENCIMENTO', amountCents: euros * 100 });
const PLAN = salaryPlan([
  pay('2026-06-29', 1000),
  pay('2026-07-29', 1000),
  pay('2026-08-28', 1000),
  pay('2026-09-29', 1000),
  pay('2026-10-28', 1000),
  pay('2026-11-27', 1000),
]);

const items = (): Expense[] => {
  const out: Expense[] = [];
  for (let i = 1; i <= 6; i++) {
    const m = addMonths('2026-12', -i);
    out.push(
      X(`${m}-07`, 300, 'aluguel', 'Moradia'),
      X(`${m}-05`, 30, `x${i}`, 'Mercado'),
      X(`${m}-20`, 50, `y${i}`, 'Lazer'),
    );
  }
  out.push(X('2026-12-05', 30, 'x0', 'Mercado'), X('2026-12-08', 120, 'loja', 'Lazer'));
  return out;
};

describe('open-month', () => {
  test('cumulativeByDay acumula por dia do mês', () => {
    expect(
      cumulativeByDay([X('2026-12-02', 1, 'a'), X('2026-12-04', 2, 'b'), X('2026-11-03', 9, 'c')], '2026-12', 5),
    ).toEqual([0, 100, 100, 300, 300]);
  });

  test('orçamento: receita menos gasto e fixos que faltam, dividido pelos dias que restam', () => {
    const r = openMonth(items(), PLAN, NOW);
    expect(r.day).toBe(10);
    expect(r.daysLeft).toBe(22);
    expect(r.budget).toEqual({
      incomeCents: 200000,
      spentCents: 15000,
      fixedPendingCents: 30000,
      remainingCents: 155000,
      perDayCents: 7045,
    });
  });

  test('sem plano de salário não há orçamento', () => {
    expect(openMonth(items(), null, NOW).budget).toBeNull();
  });

  test('fixos: aluguel a pagar passa a pago quando lançado', () => {
    const base = openMonth(items(), PLAN, NOW);
    expect(base.fixed.pending.map((f) => f.name)).toContain('ALUGUEL');
    const paid = openMonth([...items(), X('2026-12-07', 300, 'aluguel', 'Moradia')], PLAN, NOW);
    expect(paid.fixed.paid.map((f) => f.key)).toContain('aluguel');
    expect(paid.fixed.pendingCents).toBe(0);
  });

  test('variável contra o típico no mesmo dia, sem os fixos', () => {
    const r = openMonth(items(), PLAN, NOW);
    expect(r.variable).toEqual({ soFarCents: 15000, typicalSameDayCents: 3000, diffCents: 12000 });
  });

  test('curva: mês atual até hoje, anterior e média do mês inteiro', () => {
    const r = openMonth(items(), PLAN, NOW);
    expect(r.curve.current).toHaveLength(10);
    expect(r.curve.current[9]).toBe(15000);
    expect(r.curve.previous).toHaveLength(30);
    expect(r.curve.average).toHaveLength(31);
    expect(r.curve.average[30]).toBe(38000);
  });

  test('maiores gastos ignoram fixos e vêm do maior para o menor', () => {
    const r = openMonth(items(), PLAN, NOW);
    expect(r.top.map((t) => t.amountCents)).toEqual([12000, 3000]);
  });

  test('média por dia e dias sem gasto', () => {
    const r = openMonth(items(), PLAN, NOW);
    expect(r.perDay).toEqual({ currentCents: 1500, previousCents: 3300, daysWithoutSpend: 8 });
  });

  test('cartão e sincronização passam adiante', () => {
    const extra = {
      cardPurchasesCents: 5000,
      cardDue: { dueCents: 8000, date: '2026-12-15', paidCents: 0 },
      sync: { lastSyncAt: '2026-12-10T06:30:00.000Z', balance: { matches: true, diffCents: 0 } },
    };
    const r = openMonth(items(), PLAN, NOW, extra);
    expect(r.card).toEqual({ purchasesCents: 5000, due: extra.cardDue });
    expect(r.sync).toEqual(extra.sync);
  });
});
