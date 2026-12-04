import { describe, expect, it } from 'vitest';
import { runSums, sumsMarkdown, type V2Reader } from '../src/sums.js';

const v1 = {
  expenses: [
    { id: 'e1', date: '2026-11-05', amount: 10.5 },
    { id: 'e2', date: '2026-11-20', amount: 4.25 },
    { id: 'e3', date: '2026-12-02', amount: 40 },
  ],
  'bank-lines': [
    { id: 'b1', stmt: '2026-12', amount: -7 },
    { id: 'b2', stmt: '2026-12', amount: 1000 },
  ],
  income: [{ id: 'i1', date: '2026-12-01', amount: 1500 }],
};

const reader = (
  over: Record<string, Record<string, unknown>[]> = {},
  monthly?: { month: string; total: number }[],
): V2Reader => ({
  table: async (name) =>
    ({
      expenses: [
        { month: '2026-11', amount_cents: 1050 },
        { month: '2026-11', amount_cents: 425 },
        { month: '2026-12', amount_cents: 4000 },
      ],
      bank_lines: [
        { stmt: '2026-12', amount_cents: -700 },
        { stmt: '2026-12', amount_cents: 100000 },
      ],
      income: [{ month: '2026-12', amount_cents: 150000 }],
      ...over,
    })[name as 'expenses'] ?? [],
  monthly: async () =>
    monthly ?? [
      { month: '2026-11', total: 1475 },
      { month: '2026-12', total: 4000 },
    ],
});

describe('paridade de somas', () => {
  it('fica verde quando contagens e centavos batem, inclusive o relatório', async () => {
    const r = await runSums(v1, reader());
    expect(r.green).toBe(true);
    expect(r.rows.length).toBe(2 + 1 + 1 + 2);
  });

  it('aponta mês com valor diferente, linha sumida e relatório fora', async () => {
    const r = await runSums(
      v1,
      reader(
        { bank_lines: [{ stmt: '2026-12', amount_cents: -700 }], expenses: [{ month: '2026-11', amount_cents: 1050 }] },
        [{ month: '2026-12', total: 3999 }],
      ),
    );
    expect(r.green).toBe(false);
    expect(r.mismatches.map((m) => `${m.what}|${m.group}`).sort()).toEqual([
      'bank_lines por extrato|2026-12',
      'expenses por mês|2026-11',
      'expenses por mês|2026-12',
      'relatório (12 meses)|2026-12',
    ]);
  });

  it('o markdown lista só os divergentes', async () => {
    const r = await runSums(v1, reader({ income: [] }));
    const md = sumsMarkdown(r, '2026-12-04');
    expect(md).toContain('NÃO VERDE');
    expect(md).toContain('income por mês');
    expect(md).not.toContain('bank_lines por extrato');
  });

  it('compara os módulos de cartão, carro, faturas e saúde', async () => {
    const data = {
      ...v1,
      'card-lines': [{ id: 'c1', stmt: '2026-11', amount: 50 }],
      'car-fuel': [{ id: 'f1', date: '2026-11-01', total: 45 }],
      receipts: [{ id: 'r1', date: '2026-11-05', paid: 12 }],
      'health-results': [{ id: 'h1', member: 'm1' }],
    };
    const ok = reader({
      card_lines: [{ stmt: '2026-11', amount_cents: 5000 }],
      car_fuel: [{ month: '2026-11', total_cents: 4500 }],
      receipts: [{ month: '2026-11', paid_cents: 1200 }],
      health_results: [{ member_id: 'm1' }],
    });
    const green = await runSums(data, ok);
    expect(green.green).toBe(true);
    expect(green.rows.map((r) => r.what)).toEqual(
      expect.arrayContaining([
        'card_lines por extrato',
        'car_fuel por mês',
        'receipts por mês',
        'health_results por membro',
      ]),
    );
    const bad = await runSums(data, reader({ car_fuel: [{ month: '2026-11', total_cents: 4400 }] }));
    expect(bad.mismatches.map((m) => m.what).sort()).toEqual(
      expect.arrayContaining(['car_fuel por mês', 'card_lines por extrato']),
    );
  });
});
