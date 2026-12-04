import { describe, expect, test } from 'vitest';
import {
  addMonths,
  categoryVsAverage,
  expectedIncome,
  forecast,
  needByMonth,
  projection,
  recurring,
  salaryPlan,
  topMerchants,
} from '../../src/money/expenses-report.js';
import type { Expense } from '../../src/money/types.js';

const NOW = new Date(2026, 10, 21);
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
const LINES = [
  pay('2026-05-26', 1000),
  pay('2026-06-30', 2000),
  pay('2026-07-29', 1000),
  pay('2026-08-28', 1000),
  pay('2026-09-29', 1000),
  pay('2026-10-28', 1000),
  { date: '2026-10-01', desc: 'TRF DE AMIGO', amountCents: 50000 },
];

const HIST: Expense[] = [];
for (let i = 1; i <= 6; i++) {
  const m = addMonths('2026-11', -i);
  HIST.push(X(`${m}-07`, 700, 'aluguel', 'Moradia'), X(`${m}-13`, 40 + (i % 2), 'internet', 'Contas'));
  HIST.push(
    X(`${m}-03`, 30 + i * 9, 'mercado', 'Mercado'),
    X(`${m}-10`, 80 - i * 7, 'mercado', 'Mercado'),
    X(`${m}-20`, 20 + i * 5, 'mercado', 'Mercado'),
  );
}
HIST.push(X('2026-09-15', 10, 'streaming', 'Assinaturas'), X('2026-10-15', 10, 'streaming', 'Assinaturas'));

describe('expenses-report', () => {
  test('salaryPlan: base ignores doubled payments and other credits; day is the median', () => {
    const p = salaryPlan(LINES);
    expect(p?.baseCents).toBe(100000);
    expect(p?.day).toBe(29);
    expect(salaryPlan([{ date: '2026-01-01', desc: 'TRF', amountCents: 500 }])).toBeNull();
  });

  test('expectedIncome: previous month salary, doubled when paid in June/November, day capped at month end', () => {
    const p = salaryPlan(LINES);
    expect(expectedIncome(p, '2026-12')).toEqual({ date: '2026-11-29', amountCents: 200000, double: true });
    expect(expectedIncome(p, '2026-11')).toEqual({ date: '2026-10-29', amountCents: 100000, double: false });
    expect(expectedIncome(p, '2027-07')?.double).toBe(true);
    expect(expectedIncome(p && { ...p, day: 31 }, '2027-03')?.date).toBe('2027-02-28');
    expect(salaryPlan([...LINES, pay('2026-11-02', 900)])?.day).toBe(29);
  });

  test('recurring keeps stable monthly items only', () => {
    const r = recurring(HIST, NOW);
    expect(r.map((x) => x.key)).toEqual(['aluguel', 'internet']);
    expect(r[0]?.amountCents).toBe(70000);
    expect(r[0]?.day).toBe(7);
    expect(r[0]?.months).toBe(6);
  });

  test('forecast of the next month: income minus fixed, then minus typical variable', () => {
    const f = forecast(HIST, salaryPlan(LINES), '2026-12', NOW);
    expect(f.income?.amountCents).toBe(200000);
    expect(f.fixedTotalCents > 74000 && f.fixedTotalCents < 74200).toBe(true);
    expect(f.fixedTotalCents).toBe(f.rows.reduce((s, r) => s + r.amountCents, 0));
    expect(f.freeCents).toBe(200000 - f.fixedTotalCents);
    expect(f.variableCents > 0 && f.afterVariableCents === f.freeCents - f.variableCents).toBe(true);
  });

  test('forecast of the current month only counts what is still missing', () => {
    const items = [...HIST, X('2026-11-07', 700, 'aluguel', 'Moradia')];
    const f = forecast(items, salaryPlan(LINES), '2026-11', NOW);
    expect(f.rows.find((r) => r.key === 'aluguel')?.done).toBe(true);
    expect(f.rows.find((r) => r.key === 'internet')?.done).toBe(false);
    expect(f.income?.amountCents).toBe(100000);
    expect(f.receivedCents).toBe(100000);
    expect(f.incomePendingCents).toBe(0);
    expect(f.fixedTotalCents > 3900 && f.fixedTotalCents < 4200).toBe(true);
    const early = forecast(
      items,
      salaryPlan([...LINES.filter((l) => l.date !== '2026-10-28'), pay('2026-11-03', 1000)]),
      '2026-11',
      NOW,
    );
    expect(early.receivedCents).toBe(100000);
  });

  test('projection is null until the month has expenses, then extrapolates the variable part', () => {
    expect(projection(HIST, NOW)).toBeNull();
    const items = [...HIST, X('2026-11-07', 700, 'aluguel', 'Moradia'), X('2026-11-10', 150, 'mercado', 'Mercado')];
    const p = projection(items, NOW);
    expect(p?.day).toBe(10);
    expect(p?.spentCents).toBe(85000);
    expect(p?.varSoFarCents).toBe(15000);
    expect(p?.projectedCents).toBe(Math.round((p?.fixedTotalCents ?? 0) + (15000 / 10) * 30));
  });

  test('topMerchants ranks by amount inside the period and reports shares', () => {
    const r = topMerchants(HIST, '2026-10', '2026-10', 2);
    expect(r.rows[0]?.key).toBe('aluguel');
    expect(r.rows.length).toBe(2);
    expect((r.rows[0]?.share ?? 0) > (r.rows[1]?.share ?? 1) && r.totalCents > 70000).toBe(true);
    expect(r.rows[0]?.name).toBe('ALUGUEL');
  });

  test('categoryVsAverage compares to the previous months and cuts the current month at the same day', () => {
    const items = [
      X('2026-08-05', 90, 'a', 'Lazer'),
      X('2026-09-05', 90, 'a', 'Lazer'),
      X('2026-10-05', 90, 'a', 'Lazer'),
      X('2026-10-25', 900, 'a', 'Lazer'),
      X('2026-11-05', 150, 'a', 'Lazer'),
    ];
    const c = categoryVsAverage(items, '2026-11', NOW)[0];
    expect([c?.category, c?.amountCents, c?.avgCents, c?.diffCents]).toEqual(['Lazer', 15000, 9000, 6000]);
    expect(categoryVsAverage(items, '2026-10', NOW)[0]?.avgCents).toBe(6000);
  });

  test('needByMonth fills empty months and splits by type', () => {
    const r = needByMonth(
      [
        X('2026-10-01', 5, 'a', 'x', { need: 'essential' }),
        X('2026-10-02', 7, 'b', 'x', { need: 'flexible' }),
        X('2026-10-03', 1, 'c', 'x'),
      ],
      3,
      '2026-11',
    );
    expect(r.map((x) => x.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(r[1]).toEqual({ month: '2026-10', essential: 500, flexible: 700, none: 100 });
    expect((r[0]?.essential ?? 1) + (r[2]?.flexible ?? 1)).toBe(0);
  });

  test('forecast com future:true trata o mês como futuro mesmo ancorado nele (extrato ainda não chegou)', () => {
    const p = salaryPlan(LINES);
    const items = [X('2026-10-05', 500, 'aluguel', 'Moradia')];
    const a = forecast(items, p, '2026-11', NOW);
    const b = forecast(items, p, '2026-11', NOW, { future: true });
    expect(a.isCurrent).toBe(true);
    expect(b.isCurrent).toBe(false);
    expect(b.receivedCents).toBe(0);
    expect(b.incomePendingCents).toBe(100000);
    expect(b.rows.every((r) => !r.done)).toBe(true);
  });
});
