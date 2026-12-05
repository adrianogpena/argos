import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.js';
import type { ExpenseItem } from '../src/lib/gastos.js';

const calls: { path: string; method?: string; body?: unknown }[] = [];
let failWith: ApiError | null = null;

vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string, o: { method?: string; body?: unknown } = {}) => {
      calls.push({ path, ...o });
      if (failWith) throw failWith;
      return { ok: true };
    },
  };
});

const { confirmExpense, learn, removeExpense, saveExpense, skipIncome } = await import('../src/lib/gastos-write.js');
const { listQueue } = await import('../src/lib/queue.js');
const { session } = await import('../src/lib/session.svelte.js');

const x: ExpenseItem = {
  id: 'e1',
  date: '2026-12-01',
  amountCents: 1000,
  category: 'Mercado',
  note: 'Loja',
  need: '',
  key: 'loja',
  rev: 3,
};
const form = {
  date: '2026-12-02',
  amountCents: 1200,
  category: 'Mercado',
  note: 'Loja',
  need: 'essential' as const,
  label: '',
};

beforeEach(async () => {
  calls.length = 0;
  failWith = null;
  session.pending = 0;
  indexedDB.deleteDatabase('argos');
});

describe('escritas de Gastos', () => {
  it('edição manda PATCH com rev e confirm', async () => {
    expect(await saveExpense(x, form)).toBe('done');
    expect(calls[0]).toMatchObject({
      path: '/api/expenses/e1',
      method: 'PATCH',
      body: { ...form, confirm: true, rev: 3 },
    });
  });

  it('novo gasto manda POST sem rev', async () => {
    await saveExpense(null, form);
    expect(calls[0]).toMatchObject({ path: '/api/expenses', method: 'POST', body: form });
  });

  it('apagar leva o rev na URL; confirmar e receita levam o rev no corpo', async () => {
    await removeExpense(x);
    await confirmExpense(x);
    await skipIncome('i1', 4, true);
    expect(calls[0]).toMatchObject({ path: '/api/expenses/e1?rev=3', method: 'DELETE' });
    expect(calls[1]).toMatchObject({ path: '/api/expenses/e1/confirm', body: { rev: 3 } });
    expect(calls[2]).toMatchObject({ path: '/api/income/i1', method: 'PATCH', body: { skip: true, rev: 4 } });
  });

  it('aprender grava a regra e, se pedido, aplica aos parecidos', async () => {
    await learn('loja a', { category: 'Mercado', need: 'essential', note: 'Loja', label: 'Feira' }, 2, true);
    expect(calls[0]).toMatchObject({
      path: '/api/rules/loja%20a',
      method: 'PUT',
      body: { category: 'Mercado', need: 'essential', note: 'Loja', tag: 'Feira', skip: false, rev: 2 },
    });
    expect(calls[1]).toMatchObject({
      path: '/api/expenses/apply-rule',
      body: {
        dryRun: false,
        decisions: [{ key: 'loja a', category: 'Mercado', confirm: true, need: 'essential', label: 'Feira' }],
      },
    });
    calls.length = 0;
    await learn('k', { category: 'Mercado', need: '', note: '', label: '' }, 0, false);
    expect(calls).toHaveLength(1);
  });

  it('sem rede, vai para a fila e conta como pendente; outros erros sobem', async () => {
    failWith = new ApiError('network', 0, 'x');
    expect(await saveExpense(x, form)).toBe('queued');
    expect(session.pending).toBe(1);
    expect((await listQueue()).some((o) => o.path === '/api/expenses/e1' && o.baseRev === 3)).toBe(true);
    failWith = new ApiError('conflict', 409, 'x');
    await expect(saveExpense(x, form)).rejects.toMatchObject({ kind: 'conflict' });
  });
});
