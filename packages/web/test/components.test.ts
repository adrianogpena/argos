import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import BarChart from '../src/components/BarChart.svelte';
import CategorySelect from '../src/components/CategorySelect.svelte';
import EmptyState from '../src/components/EmptyState.svelte';
import MoneyInput from '../src/components/MoneyInput.svelte';
import MonthPicker from '../src/components/MonthPicker.svelte';
import Tabs from '../src/components/Tabs.svelte';
import Tiles from '../src/components/Tiles.svelte';

const XSS = '<img src=x onerror="document.title=1">';

describe('escape de HTML', () => {
  it('texto de usuário em Tiles e BarChart aparece como texto', () => {
    const { container } = render(Tiles, { items: [{ k: XSS, v: XSS, s: XSS }] });
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain(XSS);
    const chart = render(BarChart, { items: [{ label: XSS, value: 3 }], title: XSS });
    expect(chart.container.querySelector('img')).toBeNull();
    expect(chart.container.textContent).toContain(XSS);
  });

  it('EmptyState com título malicioso', () => {
    const { container } = render(EmptyState, { title: XSS });
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('Tabs', () => {
  it('setas movem a seleção e o foco, com tabindex móvel', async () => {
    render(Tabs, {
      items: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
        { id: 'c', label: 'C' },
      ],
      value: 'a',
      label: 'Seções',
    });
    const [a, b, c] = screen.getAllByRole('tab') as HTMLButtonElement[];
    expect(a?.tabIndex).toBe(0);
    expect(b?.tabIndex).toBe(-1);
    await fireEvent.keyDown(a as HTMLElement, { key: 'ArrowRight' });
    expect(b?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(b);
    await fireEvent.keyDown(b as HTMLElement, { key: 'End' });
    expect(c?.getAttribute('aria-selected')).toBe('true');
    await fireEvent.keyDown(c as HTMLElement, { key: 'ArrowRight' });
    expect(a?.getAttribute('aria-selected')).toBe('true');
  });
});

describe('MonthPicker', () => {
  it('avança e volta passando pelo ano e respeita os limites', async () => {
    render(MonthPicker, { value: '2026-12', min: '2026-11', max: '2027-01' });
    const prev = screen.getByLabelText('Mês anterior') as HTMLButtonElement;
    const next = screen.getByLabelText('Mês seguinte') as HTMLButtonElement;
    await fireEvent.click(next);
    expect(screen.getByText(/janeiro de 2027/i)).toBeTruthy();
    expect(next.disabled).toBe(true);
    await fireEvent.click(prev);
    await fireEvent.click(prev);
    expect(screen.getByText(/novembro de 2026/i)).toBeTruthy();
    expect(prev.disabled).toBe(true);
  });
});

describe('MoneyInput', () => {
  it.each([
    ['1.234,56', 123456],
    ['1234,56', 123456],
    ['1234.56', 123456],
    ['0,5', 50],
  ])('aceita %s', async (text, cents) => {
    const seen: (number | null)[] = [];
    const { container } = render(MoneyInput, {
      cents: null,
      label: 'Valor',
      id: 'm',
      onchange: (c: number | null) => seen.push(c),
    });
    const input = container.querySelector('input') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: text } });
    expect(seen.at(-1)).toBe(cents);
    await fireEvent.blur(input);
    expect(input.value).toMatch(/^\d+,\d{2}$/);
  });

  it('texto inválido vira nulo e não é reformatado', async () => {
    const seen: (number | null)[] = [];
    const { container } = render(MoneyInput, {
      cents: null,
      label: 'Valor',
      id: 'm2',
      onchange: (c: number | null) => seen.push(c),
    });
    const input = container.querySelector('input') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'abc' } });
    await fireEvent.blur(input);
    expect(seen.at(-1)).toBeNull();
    expect(input.value).toBe('abc');
  });
});

describe('CategorySelect', () => {
  it('lista fechada mais a opção de nova categoria', async () => {
    const { container } = render(CategorySelect, {
      value: 'Mercado',
      options: ['Mercado', 'Saúde'],
      label: 'Categoria',
      id: 'c',
    });
    const options = [...container.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toEqual(['Mercado', 'Saúde', '+ Nova categoria…']);
    await fireEvent.change(container.querySelector('select') as HTMLSelectElement, { target: { value: '__new__' } });
    expect(screen.getByLabelText('Nova categoria')).toBeTruthy();
  });
});

describe('rótulos repetidos', () => {
  it('BarChart desenha todas as barras quando dois rótulos são iguais', () => {
    const items = [
      { label: '01/11', value: 3 },
      { label: '01/11', value: 4 },
      { label: '02/11', value: 5 },
    ];
    const { container } = render(BarChart, { items, title: 'Consumo' });
    expect(container.querySelectorAll('.mb')).toHaveLength(3);
  });
});
