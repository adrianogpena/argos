import { describe, expect, test } from 'vitest';
import { fuelLinks, fuelPending } from '../../src/documents/fuel-link.js';
import type { Expense } from '../../src/money/index.js';

const X = (
  id: string,
  date: string,
  amountCents: number,
  category: string,
  label?: string,
  extra: Partial<Expense> = {},
): Expense => ({
  id,
  date,
  amountCents,
  category,
  note: '',
  need: '',
  ...(label !== undefined && { label }),
  ...extra,
});

describe('fuelLinks', () => {
  test('recategoriza o lançamento de mesmo valor em até 5 dias e tira o auto', () => {
    const r = fuelLinks(
      [{ date: '2026-05-10', totalCents: 5000 }],
      [
        X('a', '2026-05-12', 5000, 'Mercado', 'Supermercado', { auto: true, motivo: 'm', key: 'k' }),
        X('b', '2026-05-12', 4900, 'Mercado'),
      ],
    );
    expect(r.updates).toHaveLength(1);
    const u = r.updates[0] as Expense;
    expect([u.id, u.category, u.label, u.need, 'auto' in u, 'motivo' in u, u.key]).toEqual([
      'a',
      'Transporte',
      'Combustível',
      'essential',
      false,
      false,
      'k',
    ]);
  });

  test('pula o que já é combustível e reporta o que não achou', () => {
    const r = fuelLinks(
      [
        { date: '2026-05-10', totalCents: 3000 },
        { date: '2026-06-01', totalCents: 4000 },
      ],
      [X('a', '2026-05-10', 3000, 'Transporte', 'Combustível')],
    );
    expect([r.updates.length, r.already, r.missing.length]).toEqual([0, 1, 1]);
  });

  test('dois abastecimentos de mesmo valor não tomam o mesmo lançamento', () => {
    const r = fuelLinks(
      [
        { date: '2026-05-10', totalCents: 4000 },
        { date: '2026-05-12', totalCents: 4000 },
      ],
      [X('a', '2026-05-10', 4000, 'Mercado'), X('b', '2026-05-12', 4000, 'Mercado')],
    );
    expect(r.updates.map((u) => u.id).sort()).toEqual(['a', 'b']);
  });

  test('fora da janela nada casa; tolerância de 1 centavo', () => {
    const out = fuelLinks([{ date: '2026-05-10', totalCents: 4000 }], [X('a', '2026-05-20', 4000, 'Mercado')]);
    expect([out.updates.length, out.missing.length]).toEqual([0, 1]);
    const near = fuelLinks([{ date: '2026-05-10', totalCents: 4001 }], [X('a', '2026-05-10', 4000, 'Mercado')]);
    expect(near.updates).toHaveLength(1);
    const far = fuelLinks([{ date: '2026-05-10', totalCents: 4002 }], [X('a', '2026-05-10', 4000, 'Mercado')]);
    expect(far.updates).toHaveLength(0);
  });
});

describe('fuelPending', () => {
  test('lista, no mês, o que falta ligar e o que não tem lançamento', () => {
    const fuels = [
      { date: '2026-05-10', totalCents: 5000 },
      { date: '2026-05-20', totalCents: 3000 },
      { date: '2026-06-02', totalCents: 4000 },
    ];
    const p = fuelPending(fuels, [X('a', '2026-05-11', 5000, 'Mercado', 'Supermercado', { note: 'LOJA' })], '2026-05');
    expect(p.toLink.map((x) => [x.date, x.category])).toEqual([['2026-05-11', 'Mercado']]);
    expect(p.missing.map((x) => x.date)).toEqual(['2026-05-20']);
  });
});
