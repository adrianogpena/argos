import { describe, expect, it } from 'vitest';
import { planLinks } from '../src/link-receipts.js';

const r = (id: string, date: string, paid_cents: number, fiscal_doc_id: string | null = null) => ({
  id,
  date,
  paid_cents,
  fiscal_doc_id,
});
const d = (id: string, date: string, total_cents: number) => ({ id, date, total_cents });

describe('planLinks', () => {
  it('casa pelo gasto em comum e por data e total únicos', () => {
    const plan = planLinks(
      [r('r1', '2026-01-01', 500), r('r2', '2026-01-02', 700)],
      [d('d1', '2026-01-01', 999), d('d2', '2026-01-02', 700)],
      [
        { kind: 'receipt', doc_table: 'receipts', doc_id: 'r1', target_id: 'e1' },
        { kind: 'fiscal_doc', doc_table: 'fiscal_docs', doc_id: 'd1', target_id: 'e1' },
      ],
    );
    expect(plan.matches).toEqual([
      { receiptId: 'r1', docId: 'd1', via: 'gasto' },
      { receiptId: 'r2', docId: 'd2', via: 'data+total' },
    ]);
  });

  it('não liga quando há mais de uma nota, nenhuma nota ou a nota já tem talão', () => {
    const plan = planLinks(
      [r('a', '2026-01-01', 100), r('b', '2026-01-02', 200), r('c', '2026-01-03', 300), r('e', '2026-01-03', 300)],
      [d('x1', '2026-01-01', 100), d('x2', '2026-01-01', 100), d('y', '2026-01-03', 300)],
      [],
    );
    expect(plan.matches).toEqual([]);
    expect(plan.ambiguous.sort()).toEqual(['a', 'c', 'e']);
    expect(plan.unmatched).toEqual(['b']);
  });
});
