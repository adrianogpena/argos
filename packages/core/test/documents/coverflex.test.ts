import { describe, expect, test } from 'vitest';
import { type CoverflexRow, coverflexRecords, linkCoverflex } from '../../src/documents/coverflex.js';

const P = (date: string, amountCents: number, desc: string, extra: Partial<CoverflexRow> = {}): CoverflexRow => ({
  date,
  amountCents,
  desc,
  kind: 'purchase',
  category: 'Mercado',
  need: 'essential',
  detail: 'Supermercado',
  ...extra,
});

describe('coverflexRecords', () => {
  test('compras viram gastos coverflex; cargas ficam de fora', () => {
    const { records, errors } = coverflexRecords([
      { date: '2026-01-29', amountCents: 19200, desc: 'Meal top-up', kind: 'topup' },
      P('2026-01-03', 1914, 'intermarche'),
    ]);
    expect(errors).toHaveLength(0);
    expect(records).toHaveLength(1);
    const r = records[0] as NonNullable<(typeof records)[number]>;
    expect([r.source, r.coverflex, r.category, r.need, r.label, r.amountCents, r.note, 'auto' in r]).toEqual([
      'coverflex',
      true,
      'Mercado',
      'essential',
      'Supermercado',
      1914,
      'intermarche',
      false,
    ]);
  });

  test('ids estáveis e compras idênticas no mesmo dia não colidem', () => {
    const rows = [P('2026-10-06', 358, 'x'), P('2026-10-06', 358, 'x'), P('2026-10-06', 1730, 'x')];
    const a = coverflexRecords(rows).records.map((r) => r.id);
    const b = coverflexRecords(rows).records.map((r) => r.id);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(3);
    expect(a.every((id) => id.startsWith('v'))).toBe(true);
  });

  test('entrada inválida é reportada, não descartada em silêncio', () => {
    const { records, errors } = coverflexRecords([
      P('2026-01-03', 0, 'a'),
      P('2026-01-03', 500, 'b', { category: '' }),
    ]);
    expect([records.length, errors.length]).toEqual([0, 2]);
  });
});

const F = (id: string, date: string, totalCents: number, extra: { expenseId?: string } = {}) => ({
  id,
  nif: '1',
  name: 'Loja',
  tipo: 'Fatura',
  date,
  totalCents,
  sit: 'Registado',
  ...extra,
});

describe('linkCoverflex', () => {
  test('fatura não enviada ganha expenseId no lugar, a enviada vai para efatura+link, as ligadas ficam', () => {
    const cf = [
      { id: 'va', date: '2026-01-03', amountCents: 1000 },
      { id: 'vb', date: '2026-01-05', amountCents: 2000 },
      { id: 'vc', date: '2026-01-07', amountCents: 3000 },
    ];
    const plan = {
      efatura: [
        F('f1', '2026-01-03', 1000),
        F('f2', '2026-01-05', 2000),
        F('f3', '2026-01-07', 3000, { expenseId: 'bank1' }),
      ],
      expenses: cf,
    };
    const r = linkCoverflex(plan, { sent: { efatura: ['f2'] } }, cf);
    expect(r.plan.efatura.map((x) => x.expenseId)).toEqual(['va', undefined, 'bank1']);
    expect((r.plan['efatura+link'] as { id: string; expenseId: string }[]).map((x) => [x.id, x.expenseId])).toEqual([
      ['f2', 'vb'],
    ]);
    expect(Object.keys(r.plan)).toEqual(['efatura', 'expenses', 'efatura+link']);
  });

  test('rodar de novo não muda nada e a regra larga de 45 dias não é usada', () => {
    const cf = [{ id: 'va', date: '2026-03-01', amountCents: 1000 }];
    expect(linkCoverflex({ efatura: [F('f1', '2026-01-03', 1000)], expenses: cf }, {}, cf).direct).toHaveLength(0);
    const cf2 = [{ id: 'vb', date: '2026-01-03', amountCents: 1000 }];
    const once = linkCoverflex({ efatura: [F('f2', '2026-01-03', 1000)] }, { sent: { efatura: ['f2'] } }, cf2).plan;
    expect(linkCoverflex(once, { sent: { efatura: ['f2'] } }, cf2).resend).toEqual([]);
  });
});
