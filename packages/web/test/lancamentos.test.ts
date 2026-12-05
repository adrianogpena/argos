import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import expenses from '../dev/fixtures/expenses.json';
import { type ExpenseItem, filterExpenses, reviewCount, similarCount } from '../src/lib/gastos.js';
import Lancamentos from '../src/routes/gastos/Lancamentos.svelte';

vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string) =>
      path.startsWith('/api/expenses')
        ? expenses
        : path.startsWith('/api/categories')
          ? { items: [{ name: 'Mercado' }] }
          : { items: [] },
  };
});

const items = expenses.items as unknown as ExpenseItem[];

describe('Gastos › Lançamentos (lógica)', () => {
  it('conta os a revisar e filtra por tipo', () => {
    expect(reviewCount(items)).toBe(3);
    expect(filterExpenses([...items], 'review').map((x) => x.id)).toEqual(['e4', 'e3', 'e1']);
    expect(filterExpenses([...items], 'flexible').map((x) => x.id)).toEqual(['e2']);
    expect(filterExpenses([...items], 'all')[0]?.id).toBe('e4');
  });

  it('parecidos: mesmo comerciante, ainda não confirmados, sem o próprio', () => {
    expect(similarCount(items, items[0] as ExpenseItem)).toBe(1);
    expect(similarCount(items, items[1] as ExpenseItem)).toBe(0);
    expect(similarCount(items, { id: 'x' })).toBe(0);
  });
});

describe('Gastos › Lançamentos (tela)', () => {
  it('lista, mostra revisar e esconde ações no modo espelho', async () => {
    const { container, findByText } = render(Lancamentos, { month: '2026-12', onchanged: () => {} });
    await findByText('Revisar (3)');
    expect(container.textContent).toContain('palpite: confira');
    expect(container.textContent).toContain('definir categoria');
    expect(container.querySelector('.acts')).toBeNull();
  });
});

describe('Gastos › Lançamentos (ao vivo)', () => {
  it('abre o formulário, recusa vazio e mostra os parecidos', async () => {
    const { session } = await import('../src/lib/session.svelte.js');
    session.mode = 'live';
    const { container, findByText, getAllByText, getByText } = render(Lancamentos, {
      month: '2026-12',
      onchanged: () => {},
    });
    await findByText('Revisar (3)');
    fireEvent.click(getAllByText('Editar')[0] as HTMLElement);
    await findByText('Editar gasto');
    expect(container.ownerDocument.body.textContent).toContain('Aplicar aos 1 lançamentos parecidos');
    fireEvent.click(getByText('+ Novo gasto'));
    await findByText('Novo gasto');
    fireEvent.click(getByText('Salvar'));
    await findByText('Confira o valor.');
    session.mode = 'mirror';
  });
});
