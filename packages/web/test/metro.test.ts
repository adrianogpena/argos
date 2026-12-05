import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import metro from '../dev/fixtures/metro-net.json';
import {
  dayLabel,
  feedDate,
  feedDaysLeft,
  feedExpired,
  hm,
  inkFor,
  loadPick,
  savePick,
} from '../src/lib/transporte.js';

vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response(JSON.stringify(metro), { status: 200 })),
);
const { default: Metro } = await import('../src/routes/transporte/Metro.svelte');

const at = (h: number, m: number): number => new Date(2026, 5, 10, h, m).getTime();

describe('Transporte › funções (T-03, T-23)', () => {
  it('tinta branca sobre cor escura e escura sobre cor clara; cor inválida usa o amarelo padrão', () => {
    expect(inkFor('#003366')).toBe('#FFFFFF');
    expect(inkFor('#FFFF00')).toBe('#15171A');
    expect(inkFor('abc')).toBe(inkFor('#aabbcc'));
    expect(inkFor('zzz')).toBe(inkFor('#F5D24C'));
  });

  it('feed vence só depois do dia final e avisa nos últimos 30 dias', () => {
    expect(feedExpired('20261231', new Date(2026, 11, 31, 23).getTime())).toBe(false);
    expect(feedExpired('20261231', new Date(2027, 0, 1, 1).getTime())).toBe(true);
    expect(feedExpired(undefined)).toBe(false);
    expect(feedDaysLeft('20261231', new Date(2026, 11, 5, 10).getTime())).toBe(26);
    expect(feedDaysLeft('20261231', new Date(2027, 0, 2).getTime())).toBe(-2);
    expect(feedDaysLeft('x')).toBeNull();
    expect(feedDate('20261231')).toBe('31/12/2026');
  });

  it('rótulo do dia e hora', () => {
    const now = at(10, 0);
    expect(dayLabel(at(23, 0), now)).toBe('');
    expect(dayLabel(at(23, 0) + 864e5, now)).toBe('Amanhã');
    expect(dayLabel(at(23, 0) + 3 * 864e5, now)).not.toBe('');
    expect(hm(at(7, 5))).toBe('07:05');
  });

  it('guarda estação e destino no aparelho', async () => {
    expect(await loadPick()).toEqual({ station: null, dest: null });
    await savePick({ station: 'A', dest: 'C' });
    expect(await loadPick()).toEqual({ station: 'A', dest: 'C' });
  });
});

describe('Transporte › tela do Metro (T-21..T-23)', () => {
  beforeEach(async () => {
    vi.useRealTimers();
    await savePick({ station: null, dest: null });
  });

  it('pede a estação, lista partidas com destino e mostra favoritas no topo', async () => {
    const favs: string[][] = [];
    render(Metro, { favorites: ['C'], onfavorites: (x: string[]) => favs.push(x) });
    expect(await screen.findByText('Escolha uma estação.')).toBeTruthy();
    const station = screen.getByLabelText('Estação') as HTMLSelectElement;
    expect([...station.querySelectorAll('optgroup')].map((g) => g.label)).toEqual(['Favoritas', 'Todas']);
    await fireEvent.change(station, { target: { value: 'A' } });
    expect(await screen.findAllByText(/para Praça Exemplo/)).not.toHaveLength(0);
    const dest = screen.getByLabelText('Destino') as HTMLSelectElement;
    expect([...dest.options].map((o) => o.textContent)).toEqual(['Qualquer destino', 'Estação C', 'Estação B']);
    await fireEvent.change(dest, { target: { value: 'C' } });
    expect(await screen.findAllByText(/Estação C \d\d:\d\d/)).not.toHaveLength(0);
    expect(document.body.textContent).toMatch(/\d+ min · 2 paradas/);
    await fireEvent.click(screen.getByRole('button', { name: '☆ Favoritar' }));
    expect(favs).toEqual([['C', 'A']]);
  });

  it('mostra aviso de feed vencido', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ ...metro, feed: { start: '20200101', end: '20200102', version: '' } })),
    );
    render(Metro, {});
    expect(await screen.findByText('Horário do Metro vencido')).toBeTruthy();
  });

  it('erro de rede oferece tentar de novo', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('x', { status: 500 }));
    render(Metro, {});
    expect(await screen.findByText('Não consegui carregar os horários do Metro')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
  });
});
