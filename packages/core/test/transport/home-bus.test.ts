import { describe, expect, it } from 'vitest';
import { createUnir, fetchJSON, type KeyStorage, PAGES_PROXY, STCP, stcpBase } from '../../src/transport/bus-net.js';
import { type BusSetup, busTargets, nextBuses } from '../../src/transport/home-bus.js';

const stops = [
  { id: 'S1', name: 'Praça Exemplo' },
  { id: 'S2', name: 'Rua Exemplo' },
];
const setup: BusSetup = {
  lines: [
    { key: 'x', short: '502', example: true, dirs: [{ name: 'Exemplo', stops, myStop: 'S1' }], activeDir: 0 },
    { key: 'a', short: '600', dirs: [{ name: 'Centro', stops, myStop: 'S2' }], activeDir: 0 },
    { key: 'b', short: '700', dirs: [{ name: 'Sem parada', stops, myStop: '' }], activeDir: 0 },
    {
      key: 'u',
      kind: 'unir',
      short: 'U',
      name: 'Casa → Trabalho',
      arrive: 'there',
      routes: [{ from: 'vng:1', to: ['vng:2'] }],
    },
    { key: 'v', kind: 'unir', short: 'V', routes: [] },
  ],
};

describe('home-bus', () => {
  it('só linhas com parada ou trajeto; exemplo fora', () => {
    expect(busTargets(setup).map((x) => x.line.key)).toEqual(['a', 'u']);
    expect(busTargets(null)).toEqual([]);
  });

  it('STCP: duas próximas chegadas da linha, ordenadas', async () => {
    const fetchStcp = async (id: string) => {
      expect(id).toBe('S2');
      return {
        arrivals: [
          { route_short_name: '600', trip_id: 'a', arrival_minutes: 9 },
          { route_short_name: '600', trip_id: 'b', arrival_minutes: 3 },
          { route_short_name: '600', trip_id: 'c', arrival_minutes: 20 },
          { route_short_name: '999', trip_id: 'd', arrival_minutes: 1 },
        ],
      };
    };
    const r = await nextBuses(setup, { fetchStcp, unirUpcoming: async () => [] });
    expect(r[0]?.minutesList).toEqual([3, 9]);
  });

  it('UNIR: pega o primeiro que não perde para um posterior; falha isolada', async () => {
    const now = Date.UTC(2026, 5, 1, 10, 0);
    const unirUpcoming = async () =>
      [
        { line: '1', depAt: now + 5 * 60000, doneAt: now + 30 * 60000, toName: 'Rua Exemplo', beaten: true },
        { line: '2', depAt: now + 12 * 60000, doneAt: now + 31 * 60000, toName: 'Rua Exemplo', beaten: false },
      ] as Awaited<ReturnType<Parameters<typeof nextBuses>[1]['unirUpcoming']>>;
    const r = await nextBuses(
      setup,
      {
        fetchStcp: async () => {
          throw new Error('x');
        },
        unirUpcoming,
      },
      now,
    );
    expect(r[0]?.err).toBe(true);
    expect(r[1]?.minutes).toBe(12);
    expect(r[1]?.line).toBe('2');
    expect(r[1]?.label).toBe('Casa → Trabalho');
  });
});

describe('bus-net', () => {
  it('createUnir busca cada parada/dia uma vez e usa o cache', async () => {
    const calls: string[] = [];
    const store: Record<string, string> = {};
    const storage: KeyStorage = {
      getItem: (k) => store[k] ?? null,
      setItem: (k, v) => {
        store[k] = v;
      },
      removeItem: (k) => {
        delete store[k];
      },
      keys: () => Object.keys(store),
    };
    const getJSON = async (_b: string, p: string) => {
      calls.push(p);
      const id = decodeURIComponent(p.split('id=')[1] as string);
      return JSON.stringify({
        prg: id,
        designa: id,
        horarios: [{ trip_id: 'T1', chegada: id === 'vng:1' ? '23:59:00' : '25:10:00', linha: 'L', destino: 'Fim' }],
      });
    };
    const u = createUnir({ getJSON, storage });
    const l = { routes: [{ from: 'vng:1', to: ['vng:2'] }] };
    const a = await u.unirDay(l, '2026-06-01');
    const b = await u.unirDay(l, '2026-06-01');
    expect(a.trips.length).toBe(1);
    expect(calls.length).toBe(2);
    expect(b.trips.length).toBe(1);
  });

  it('unirPrune apaga só os dias antigos; stcpBase escolhe o proxy na pages.dev; fetchJSON usa o fetch injetado', async () => {
    const store: Record<string, string> = {
      'argos.unir.vng:1@2000-01-01': '{}',
      'argos.unir.vng:1@2999-01-01': '{}',
      outra: '1',
    };
    const storage: KeyStorage = {
      getItem: (k) => store[k] ?? null,
      setItem: (k, v) => {
        store[k] = v;
      },
      removeItem: (k) => {
        delete store[k];
      },
      keys: () => Object.keys(store),
    };
    createUnir({ getJSON: async () => ({}), storage }).unirPrune();
    expect(Object.keys(store).sort()).toEqual(['argos.unir.vng:1@2999-01-01', 'outra']);
    expect(stcpBase('argos-ejb.pages.dev')).toBe(PAGES_PROXY);
    expect(stcpBase('localhost')).toBe(STCP);
    const fakeFetch = (async (url: string) => ({ ok: true, json: async () => ({ url }) })) as unknown as typeof fetch;
    expect(await fetchJSON(fakeFetch, 'https://x.test', '/a')).toEqual({ url: 'https://x.test/a' });
    const bad = (async () => ({ ok: false, status: 503 })) as unknown as typeof fetch;
    await expect(fetchJSON(bad, 'https://x.test', '/a')).rejects.toThrow('HTTP 503');
  });
});
