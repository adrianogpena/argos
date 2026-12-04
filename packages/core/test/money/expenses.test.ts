import { describe, expect, test } from 'vitest';
import {
  byCategory,
  byLabel,
  canonicalCategory,
  categoriesIn,
  categoryOptions,
  cleanLabel,
  delta,
  expenseRecord,
  instText,
  labelOptions,
  monthly,
  monthTotal,
  needSplit,
} from '../../src/money/expenses-core.js';
import type { Expense } from '../../src/money/types.js';

const E = (date: string, euros: number, category: string, extra: Partial<Expense> = {}): Expense => ({
  id: date + euros,
  date,
  amountCents: Math.round(euros * 100),
  category,
  note: '',
  need: '',
  ...extra,
});

describe('expenses-core', () => {
  test('expenseRecord validates', () => {
    expect(expenseRecord({ id: 'a', date: '2026-05-02', amount: '12,50', category: 'Mercado' }).ok).toBe(true);
    const r = expenseRecord({ id: 'a', date: '2026-05-02', amount: '12,50', category: 'Mercado' });
    expect(r.ok && r.rec.amountCents).toBe(1250);
    const c = expenseRecord({ id: 'a', date: '2026-05-02', amountCents: 999, category: 'Mercado' });
    expect(c.ok && c.rec.amountCents).toBe(999);
    expect(expenseRecord({ id: 'a', date: '2026-05-02', amount: '0', category: 'x' })).toEqual({
      ok: false,
      error: 'amount',
    });
    expect(expenseRecord({ id: 'a', date: '2026-05-02', amount: '5', category: ' ' })).toEqual({
      ok: false,
      error: 'category',
    });
    expect(expenseRecord({ id: 'a', date: 'hoje', amount: '5', category: 'x' })).toEqual({ ok: false, error: 'date' });
  });

  test('expenseRecord keeps the bank fields and rejects an unknown need', () => {
    const r = expenseRecord({
      id: 'a',
      date: '2026-05-02',
      amount: '9',
      category: 'Mercado',
      need: 'essential',
      source: 'bank',
      auto: true,
      key: 'loja-exemplo',
    });
    if (!r.ok) throw new Error('invalid');
    expect([r.rec.need, r.rec.source, r.rec.auto, r.rec.key]).toEqual(['essential', 'bank', true, 'loja-exemplo']);
    const m = expenseRecord({ id: 'b', date: '2026-05-02', amount: '9', category: 'Mercado', need: 'xyz' });
    if (!m.ok) throw new Error('invalid');
    expect(m.rec.need).toBe('');
    expect('auto' in m.rec).toBe(false);
    expect('source' in m.rec).toBe(false);
  });

  test('needSplit separates essential, flexible and undefined in the month', () => {
    const items = [
      E('2026-05-01', 100, 'Moradia', { need: 'essential' }),
      E('2026-05-02', 20, 'Lazer', { need: 'flexible' }),
      E('2026-05-03', 5, 'x'),
      E('2026-04-03', 99, 'x', { need: 'essential' }),
    ];
    expect(needSplit(items, '2026-05')).toEqual({ essential: 10000, flexible: 2000, none: 500 });
  });

  test('monthly fills empty months and keeps order', () => {
    const m = monthly(
      [E('2026-03-10', 5, 'a'), E('2026-03-20', 7, 'a'), E('2026-05-01', 3, 'a')],
      4,
      new Date(2026, 4, 15),
    );
    expect(m).toEqual([
      { month: '2026-02', total: 0 },
      { month: '2026-03', total: 1200 },
      { month: '2026-04', total: 0 },
      { month: '2026-05', total: 300 },
    ]);
  });

  test('monthly crosses a year boundary', () => {
    expect(monthly([], 3, new Date(2026, 0, 31)).map((x) => x.month)).toEqual(['2025-11', '2025-12', '2026-01']);
  });

  test('byCategory sorts, shares add to 1, month filter works', () => {
    const items = [E('2026-05-01', 30, 'Mercado'), E('2026-05-09', 70, 'Moradia'), E('2026-04-09', 100, 'Lazer')];
    const c = byCategory(items, '2026-05');
    expect(c.map((x) => x.category)).toEqual(['Moradia', 'Mercado']);
    expect(c[0]?.share).toBe(0.7);
    expect(byCategory(items, null).length).toBe(3);
    expect(byCategory([], '2026-05')).toEqual([]);
  });

  test('delta against previous month, including January', () => {
    const items = [E('2025-12-10', 100, 'a'), E('2026-01-10', 150, 'a')];
    expect(delta(items, '2026-01')).toBe(0.5);
    expect(delta(items, '2025-12')).toBeNull();
    expect(monthTotal(items, '2026-01')).toBe(15000);
  });

  test('categoriesIn keeps defaults and adds custom ones once', () => {
    const c = categoriesIn([E('2026-01-01', 1, 'Pets'), E('2026-01-02', 1, 'Mercado')]);
    expect(c).toContain('Pets');
    expect(c.filter((x) => x === 'Mercado').length).toBe(1);
  });

  test('default categories are the closed list of 12', () => {
    expect(categoryOptions([]).length).toBe(12);
  });

  test('categoryOptions: sem repetir por caixa/acento, sem "Sem categoria", Outros por último', () => {
    const o = categoryOptions([
      E('2026-01-01', 1, 'mercado'),
      E('2026-01-01', 1, 'Pets'),
      E('2026-01-01', 1, 'Sem categoria'),
      E('2026-01-01', 1, ' '),
    ]);
    expect(o.filter((x) => x.toLowerCase() === 'mercado').length).toBe(1);
    expect(o).toContain('Pets');
    expect(o).not.toContain('Sem categoria');
    expect(o.at(-1)).toBe('Outros');
    expect(o.slice(0, -1)).toEqual([...o.slice(0, -1)].sort((a, b) => a.localeCompare(b, 'pt')));
  });

  test('canonicalCategory: reaproveita a grafia existente, ignorando caixa e acento', () => {
    const o = ['Saúde', 'Mercado'];
    expect(canonicalCategory('saude', o)).toBe('Saúde');
    expect(canonicalCategory('  MERCADO ', o)).toBe('Mercado');
    expect(canonicalCategory('Pets  e   Bichos', o)).toBe('Pets e Bichos');
  });

  test('rótulo: expenseRecord limpa e limita; byLabel agrupa por categoria > rótulo; labelOptions prioriza a categoria', () => {
    const r = expenseRecord({
      id: 'x',
      date: '2026-03-01',
      amount: 5,
      category: 'Transporte',
      label: '  Combustível  ',
    });
    expect(r.ok && r.rec.label).toBe('Combustível');
    const nl = expenseRecord({ id: 'x', date: '2026-03-01', amount: 5, category: 'A' });
    expect(nl.ok && 'label' in nl.rec).toBe(false);
    expect(cleanLabel('x'.repeat(50)).length).toBe(30);
    const it = [
      E('2026-03-01', 10, 'Transporte', { label: 'Combustível' }),
      E('2026-03-02', 4, 'Transporte', { label: 'Estacionamento' }),
      E('2026-03-03', 2, 'Transporte'),
      E('2026-03-04', 20, 'Saúde', { label: 'Farmácia' }),
      E('2026-02-04', 99, 'Saúde', { label: 'Dentista' }),
    ];
    const b = byLabel(it, '2026-03');
    expect(b.map((c) => [c.category, c.amountCents])).toEqual([
      ['Saúde', 2000],
      ['Transporte', 1600],
    ]);
    expect(b[1]?.labels).toEqual([
      { label: 'Combustível', amountCents: 1000 },
      { label: 'Estacionamento', amountCents: 400 },
      { label: '', amountCents: 200 },
    ]);
    expect(labelOptions(it, 'Saúde').slice(0, 2).sort()).toEqual(['Dentista', 'Farmácia']);
  });

  test('cartão: parcelamento (inst) e texto', () => {
    const base = {
      id: 'c1',
      date: '2026-01-31',
      amountCents: 114,
      category: 'Cartão de crédito',
      source: 'card',
      card: true,
    };
    const r = expenseRecord({ ...base, inst: { n: 2, of: 6, leftCents: 13356.4, last: false } });
    if (!r.ok) throw new Error('invalid');
    expect(r.rec.card).toBe(true);
    expect(r.rec.inst).toEqual({ of: 6, n: 2, leftCents: 13356 });
    expect(instText(r.rec.inst)).toBe('Parcela 2/6 · faltam 133,56 €');
    const l = expenseRecord({ ...base, inst: { n: 6, of: 6, leftCents: 0, last: true } });
    if (!l.ok) throw new Error('invalid');
    expect(l.rec.inst?.last).toBe(true);
    expect(instText(l.rec.inst)).toBe('Última parcela (6/6) · quitado');
    expect(instText({ n: 0, of: 6, leftCents: 19900 })).toBe('Compra em 6x · faltam 199,00 €');
    const out = expenseRecord({ ...base, inst: { n: 9, of: 6 } });
    expect(out.ok && out.rec.inst).toBeUndefined();
    const none = expenseRecord({ ...base });
    expect(none.ok && none.rec.inst).toBeUndefined();
  });
});
