import { render } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import car from '../dev/fixtures/car.json';
import { ApiError } from '../src/lib/api.js';
import { kvDel } from '../src/lib/kv.js';

const calls: { path: string; method?: string; body?: unknown }[] = [];
let fail: ApiError | null = null;
vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string, o: { method?: string; body?: unknown } = {}) => {
      calls.push({ path, ...o });
      if (fail) throw fail;
      return { ok: true };
    },
  };
});
const d = await import('../src/lib/diesel.js');
const { default: Diesel } = await import('../src/routes/carro/Diesel.svelte');
const { session } = await import('../src/lib/session.svelte.js');

let fetched: string[] = [];
let dgeg: 'ok' | 'down' | 'sem-preco' = 'ok';
beforeEach(async () => {
  calls.length = 0;
  fetched = [];
  fail = null;
  dgeg = 'ok';
  session.mode = 'live';
  await kvDel('carro.diesel');
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url);
    if (dgeg === 'down') throw new TypeError('rede');
    const body = url.includes('GetDadosPosto')
      ? dgeg === 'sem-preco'
        ? { resultado: { Nome: 'Posto Exemplo', Combustiveis: [] } }
        : car.dgeg.station
      : car.dgeg.list;
    return { ok: true, status: 200, json: async () => body } as Response;
  });
});

describe('Carro › gasóleo (C-08 a C-10)', () => {
  it('lê o preço do posto, em milésimos, e guarda 3 h', async () => {
    const p = await d.loadPrice(101, 1_000);
    expect(p).toMatchObject({ id: 101, name: 'Posto Exemplo', priceMilli: 1699, updated: '2026-12-01' });
    expect(await d.loadPrice(101, 1_000 + d.PRICE_TTL - 1)).toEqual(p);
    expect(fetched).toHaveLength(1);
    await d.loadPrice(101, 1_000 + d.PRICE_TTL);
    expect(fetched).toHaveLength(2);
    await d.loadPrice(202, 2_000);
    expect(fetched).toHaveLength(3);
  });

  it('DGEG fora do ar ou sem preço do gasóleo: null, sem quebrar', async () => {
    dgeg = 'down';
    expect(await d.loadPrice(101)).toBeNull();
    dgeg = 'sem-preco';
    expect(await d.loadPrice(101)).toBeNull();
  });

  it('histórico: até 3 preços anteriores ao atual, variação contra o anterior', () => {
    const price = { id: 101, at: 0, name: 'x', priceMilli: 1699, updated: '2026-12-01' };
    const items = [
      ...car.prices,
      { stationId: '101', date: '2026-11-01', priceMilli: 1600, source: 'app' },
      { stationId: '101', date: '2026-10-01', priceMilli: 1590, source: 'app' },
      { stationId: '999', date: '2026-11-25', priceMilli: 1, source: 'app' },
    ];
    expect(d.history(items, price).map((r) => [r.date, r.priceMilli, r.change])).toEqual([
      ['2026-11-20', 1620, -30],
      ['2026-11-10', 1650, 50],
      ['2026-11-01', 1600, 10],
    ]);
    expect(d.change(items, price)).toBe(79);
    expect(d.change([], price)).toBeNull();
    expect(d.alreadyRecorded(items, price)).toBe(false);
    expect(
      d.alreadyRecorded([...items, { stationId: '101', date: '2026-12-01', priceMilli: 1699, source: 'app' }], price),
    ).toBe(true);
  });

  it('grava o preço novo; erro da API (espelho) não derruba', async () => {
    const price = { id: 101, at: 0, name: 'x', priceMilli: 1699, updated: '2026-12-01' };
    expect(await d.recordPrice(price)).toBe(true);
    expect(calls[0]).toMatchObject({
      path: '/api/car/prices',
      method: 'POST',
      body: { stationId: '101', date: '2026-12-01', priceMilli: 1699 },
    });
    fail = new ApiError('mirror_readonly', 409, 'x');
    expect(await d.recordPrice(price)).toBe(false);
    fail = null;
  });

  it('favorito: só aceita id inteiro positivo', () => {
    expect(d.readFavorite({ stationId: 101, name: 'A' })).toEqual({ stationId: 101, name: 'A' });
    expect(d.readFavorite({ stationId: '7' })).toEqual({ stationId: 7, name: '' });
    expect(d.readFavorite({ stationId: 0 })).toBeNull();
    expect(d.readFavorite(null)).toBeNull();
  });

  it('tela: mostra preço, variação e histórico; grava o preço novo ao vivo', async () => {
    const onchanged = vi.fn();
    const { findByText, container } = render(Diesel, {
      favorite: { stationId: 101, name: 'Posto Exemplo' },
      favRev: 1,
      prices: car.prices,
      onchanged,
    });
    await findByText(/1,699 €\/l/);
    expect(container.textContent).toContain('▲ subiu 0,079');
    expect(container.querySelectorAll('.dhist li')).toHaveLength(2);
    await vi.waitFor(() => expect(onchanged).toHaveBeenCalled());
    expect(calls.some((c) => c.path === '/api/car/prices')).toBe(true);
  });

  it('tela em espelho não grava e sem favorito pede a escolha', async () => {
    session.mode = 'mirror';
    const a = render(Diesel, { favorite: { stationId: 101, name: 'x' }, favRev: 1, prices: [], onchanged: () => {} });
    await a.findByText(/1,699 €\/l/);
    expect(calls).toEqual([]);
    expect(a.queryByText('Trocar posto')).toBeNull();
    const b = render(Diesel, { favorite: null, favRev: 0, prices: [], onchanged: () => {} });
    expect(b.getByText('Escolha o seu posto favorito.')).toBeTruthy();
  });
});
