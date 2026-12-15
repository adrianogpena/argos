import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import report from '../dev/fixtures/expenses-report.json';
import type { ExpensesReport } from '../src/lib/gastos.js';
import Detalhes from '../src/routes/gastos/Detalhes.svelte';
import Visao from '../src/routes/gastos/Visao.svelte';

const fixture = report as unknown as ExpensesReport;
const base: ExpensesReport = {
  ...fixture,
  monthly: fixture.monthly.map((m, i, a) => (i === a.length - 1 ? { ...m, total: 204100 } : m)),
};
const XSS = '<img src=x onerror="document.title=1">';

describe('Gastos › Visão geral', () => {
  it('mês com extrato mostra gasto, receita x gasto e categorias', () => {
    const { container } = render(Visao, { report: base, onmonth: () => {} });
    const text = container.textContent ?? '';
    expect(text).toContain('Receita x gasto');
    expect(text).toContain('Guardou em');
    expect(text).toContain('Por categoria no mês');
    expect(text).toContain('Mercado');
    expect(text).toContain('Contra a sua média');
  });

  it('mês aberto mostra orçamento restante, fixos, cartão e frescor', () => {
    const { container } = render(Visao, { report: base, onmonth: () => {} });
    const text = container.textContent ?? '';
    expect(text).toContain('Ainda dá para gastar');
    expect(text).toContain('Variável contra o típico');
    expect(text).toContain('Fixos do mês');
    expect(text).toContain('Maiores gastos do mês');
    expect(text).toContain('Cartão de crédito');
    expect(text).toContain('Banco sincronizado');
    expect(container.querySelector('[aria-label="Gasto acumulado do mês"]')).not.toBeNull();
  });

  it('mês fechado não mostra o resumo do mês aberto', () => {
    const closed: ExpensesReport = { ...base, openMonth: null };
    const { container } = render(Visao, { report: closed, onmonth: () => {} });
    expect(container.textContent).not.toContain('Ainda dá para gastar');
  });

  it('mês sem gasto e com previsão mostra só a previsão', () => {
    const { container } = render(Visao, { report: fixture, onmonth: () => {} });
    const text = container.textContent ?? '';
    expect(text).toContain('Livre para outros gastos');
    expect(text).toContain('Este mês ainda não tem extrato');
    expect(text).not.toContain('Por categoria no mês');
  });

  it('nomes vindos do banco aparecem como texto', () => {
    const evil: ExpensesReport = {
      ...base,
      byCategory: [{ category: XSS, amountCents: 100, share: 1 }],
      vsAverage: [{ category: XSS, amountCents: 100, avgCents: 0, diffCents: 100 }],
    };
    const { container } = render(Visao, { report: evil, onmonth: () => {} });
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain(XSS);
  });

  it('clicar numa barra escolhe o mês', async () => {
    const picked: string[] = [];
    const { container } = render(Visao, { report: base, onmonth: (m: string) => picked.push(m) });
    const chart = [...container.querySelectorAll('.chart')].find(
      (c) => c.getAttribute('aria-label')?.includes('Gasto por mês') || c.textContent?.includes('Gasto por mês'),
    );
    const bars = (chart ?? container).querySelectorAll('.mb');
    (bars[2] as SVGElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(picked).toEqual([base.monthly[2]?.month]);
  });
});

describe('Gastos › Detalhes', () => {
  it('lista comerciantes e rótulos, com texto escapado', () => {
    const evil: ExpensesReport = {
      ...base,
      merchants: {
        totalCents: 100,
        rows: [{ key: 'x', name: XSS, category: 'a', amountCents: 100, count: 1, share: 1 }],
      },
    };
    const { container } = render(Detalhes, { report: evil });
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('Essencial x flexível');
    expect(container.textContent).toContain('Padaria');
  });
});
