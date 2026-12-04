import { describe, expect, it } from 'vitest';
import { fieldsMarkdown, runFields } from '../src/fields.js';
import type { V2Reader } from '../src/sums.js';

const data = {
  expenses: [
    { id: 'e1', date: '2026-11-05', amount: 10, source: 'bank', receiptId: 'r1' },
    { id: 'e2', date: '2026-11-06', amount: 5, card: true, ck: 'fee', need: 'essential', qrId: 'q1' },
    { id: 'e3', date: '2026-11-07', amount: 7, source: 'xyz', inst: { of: 3, n: 1, last: false } },
  ],
  receipts: [{ id: 'r1', source: 'transcript', qrId: 'q9' }],
  'car-fuel': [{ id: 'f1', full: false }, { id: 'f2' }],
  'health-results': [{ id: 'h1', source: 'x1', member: 'm1' }],
};

const good: Record<string, Record<string, unknown>[]> = {
  expenses: [
    { id: 'e1', source: 'bank', raw_table: 'bank_lines', raw_id: 'e1', charge_kind: null, need: '', auto: 0 },
    { id: 'e2', source: 'card', raw_table: null, raw_id: null, charge_kind: 'fee', need: 'essential', auto: 0 },
    {
      id: 'e3',
      source: 'manual',
      raw_table: null,
      raw_id: null,
      charge_kind: null,
      need: '',
      auto: 0,
      inst_of: 3,
      inst_n: 1,
      inst_last: 0,
    },
  ],
  receipts: [{ id: 'r1', source: 'transcript', fiscal_doc_id: 'q9' }],
  car_fuel: [
    { id: 'f1', full: 0 },
    { id: 'f2', full: 1 },
  ],
  health_results: [{ id: 'h1', exam_id: 'x1', member_id: 'm1' }],
  links: [
    { kind: 'receipt', doc_table: 'receipts', doc_id: 'r1', target_table: 'expenses', target_id: 'e1' },
    { kind: 'fiscal_doc', doc_table: 'fiscal_docs', doc_id: 'q1', target_table: 'expenses', target_id: 'e2' },
  ],
};

const reader = (over: Record<string, Record<string, unknown>[]> = {}): V2Reader => ({
  table: async (name) => ({ ...good, ...over })[name] ?? [],
  monthly: async () => [],
});

describe('campos inferidos', () => {
  it('fica verde quando todas as colunas inferidas e os vínculos batem', async () => {
    const r = await runFields(data, reader());
    expect(r.mismatches).toEqual([]);
    expect(r.green).toBe(true);
    expect(r.checked).toEqual({ expenses: 3, receipts: 1, car_fuel: 2, health_results: 1, links: 2 });
  });

  it('aponta campo diferente, registro ausente e vínculo perdido', async () => {
    const bad = structuredClone(good);
    (bad.expenses as Record<string, unknown>[])[0]!.raw_id = null;
    (bad.expenses as Record<string, unknown>[])[1]!.source = 'manual';
    bad.car_fuel = [{ id: 'f1', full: 1 }];
    bad.links = [];
    const r = await runFields(data, reader(bad));
    expect(r.green).toBe(false);
    expect(r.mismatches.map((m) => `${m.table}|${m.id}|${m.field}`).sort()).toEqual([
      'car_fuel|f1|full',
      'car_fuel|f2|(registro)',
      'expenses|e1|raw_id',
      'expenses|e2|source',
      'links|e1|receipt',
      'links|e2|fiscal_doc',
    ]);
  });

  it('o markdown lista os divergentes sem texto digitado', async () => {
    const r = await runFields(data, reader({ health_results: [{ id: 'h1', exam_id: 'outro', member_id: 'm1' }] }));
    const md = fieldsMarkdown(r, '2026-12-04');
    expect(md).toContain('NÃO VERDE');
    expect(md).toContain('| health_results | h1 | exam_id | x1 | outro |');
  });
});
