import { describe, expect, it, vi } from 'vitest';
import * as core from '../src/transport/index.js';
import { pad, Rng } from './gen.js';
import { genGtfs, genStcp, genUnirStops } from './gen-transport.js';
import { loadV1 } from './v1.js';

const bc1 = await loadV1('bus-core');
const bn1 = await loadV1('bus-net');
const hb1 = await loadV1('home-bus');
const un1 = await loadV1('unir-net');
const us1 = await loadV1('unir-stops');
const mg1 = await loadV1('metro-gtfs');
const mn1 = await loadV1('metro-net');
const Core1 = bc1.default;

/** Maps and Sets become sorted arrays so deep equality reads the content only. */
function plainify(v: unknown): unknown {
  if (v instanceof Map) return { __map: [...v].map(([k, x]) => [k, plainify(x)]) };
  if (v instanceof Set) return { __set: [...v].sort() };
  if (Array.isArray(v)) return v.map(plainify);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v)
        .filter(([, x]) => x !== undefined)
        .map(([k, x]) => [k, plainify(x)]),
    );
  return v;
}
const eq = (b: unknown, a: unknown) => expect(plainify(b)).toEqual(plainify(a));

describe('bus-core (STCP)', () => {
  it('parseStopList over several layouts', () => {
    const lists = [
      'BLRB2 Bolhão, BLFZ1 Bolhão (Firmeza), JN3 Jornal de Notícias, PRR1 Pr. da República, FIG Figueiroa',
      '1. Bolhão (BLRB2)\nJornal de Notícias\tJN3\nFIG - Figueiroa\nnot a stop line',
      '',
      'lixo',
    ];
    for (const t of lists) eq(core.parseStopList(t), Core1.parseStopList(t));
  });
  it('lineArrivals', () => {
    const r = new Rng(201);
    for (let i = 0; i < 20; i++) {
      const sc = genStcp(r);
      for (const list of Object.values(sc.lists)) eq(core.lineArrivals(list, '502'), Core1.lineArrivals(list, '502'));
    }
    eq(core.lineArrivals(undefined as never, '502'), Core1.lineArrivals(undefined, '502'));
  });
  it('track, locate and locatePassed over 60 generated scenarios and option sets', async () => {
    const r = new Rng(202);
    let placed = 0;
    for (let i = 0; i < 60; i++) {
      const sc = genStcp(r);
      const failing = r.chance(0.2) ? `S${r.int(0, sc.myIdx)}` : null;
      const mk = () => {
        const calls: string[] = [];
        const fn = async (id: string) => {
          calls.push(id);
          if (id === failing) throw new Error('HTTP 500');
          return { stop_id: id, arrivals: sc.lists[id] ?? [] };
        };
        return { calls, fn };
      };
      const opts = {
        count: r.int(1, 3),
        maxBack: r.pick([0, 4, 30]),
        ahead: r.pick([0, 3, 6]),
        concurrency: r.pick([1, 3, 4]),
      };
      const m1 = mk();
      const m2 = mk();
      const a = await Core1.track({ fetchStop: m1.fn, stops: sc.stops, myIdx: sc.myIdx, line: '502', ...opts });
      const b = await core.track({ fetchStop: m2.fn, stops: sc.stops, myIdx: sc.myIdx, line: '502', ...opts });
      eq(b, a);
      expect(m2.calls).toEqual(m1.calls);
      const la = Core1.locate({ obs: a.obs, stops: sc.stops, myIdx: sc.myIdx, count: opts.count });
      const lb = core.locate({ obs: b.obs, stops: sc.stops, myIdx: sc.myIdx, count: opts.count });
      eq(lb, la);
      if (la.length) placed++;
      eq(
        core.locatePassed({ obs: b.obs, stops: sc.stops, myIdx: sc.myIdx }),
        Core1.locatePassed({ obs: a.obs, stops: sc.stops, myIdx: sc.myIdx }),
      );
      eq(
        core.locate({ obs: b.obs, stops: sc.stops, myIdx: sc.myIdx, count: 2, ghostMinutes: 10 }),
        Core1.locate({ obs: a.obs, stops: sc.stops, myIdx: sc.myIdx, count: 2, ghostMinutes: 10 }),
      );
    }
    expect(placed).toBeGreaterThan(30);
  });
  it('findRoute, normaliseRouteStops, normColor', () => {
    const json = {
      dropdown_routes: [
        { route_id: 77, route_short_name: '500', route_color: 'aa3333' },
        { route_id: 81, route_short_name: '502', route_color: 'F5D24C' },
      ],
    };
    for (const l of ['502', '500', '999']) eq(core.findRoute(json, l), Core1.findRoute(json, l));
    const s = {
      stops: [
        {
          stop_id: 'AGM1',
          stop_code: 'AGM1',
          stop_name: 'Agramonte',
          stop_sequence: 2,
          stop_lat: 41.1,
          stop_lon: -8.6,
        },
        { stop_id: 'BCM1', stop_code: 'BCM1', stop_name: 'Casa da Música', stop_sequence: 1 },
      ],
    };
    eq(core.normaliseRouteStops(s), Core1.normaliseRouteStops(s));
    for (const c of ['aa3333', '#FFF', '', undefined, 'zzz'])
      expect(core.normColor(c as never)).toBe(Core1.normColor(c));
  });
});

const tt = (prg: string, designa: string, lat: number, lon: number, rows: string[][]) => ({
  prg,
  designa,
  lat,
  lon,
  horarios: rows.map(([trip_id, chegada, linha, destino]) => ({ trip_id, chegada, linha, destino })),
});

describe('bus-core (UNIR timetables)', () => {
  const PX = tt('vng:1', 'Praça Exemplo (Metro)', 41.19, -8.65, [
    ['T1', '17:10:00', '9011', 'Destino B'],
    ['T2', '17:15:00', '9030', 'Destino A'],
    ['T3', '17:20:00', '9025', 'Elsewhere'],
    ['T4', '24:30:00', '9011', 'Destino B'],
  ]);
  const RA = tt('vng:3', 'Rua Alfa', 41.15, -8.6, [['T2', '17:33:00', '9030', 'Destino A']]);
  const RB = tt('vng:2', 'Rua Beta ', 41.15298, -8.60699, [
    ['T1', '17:26:00', '9011', 'Destino B'],
    ['T4', '24:46:00', '9011', 'Destino B'],
  ]);
  const V4 = tt('vng:4', 'Rua Alfa', 41.15, -8.6, [
    ['U1', '06:26:22', '9030', 'Praça Exemplo (Metro)'],
    ['U2', '07:59:06', '9031', 'Destino C'],
  ]);
  it('unirParse, walkMinutes, stopName, unirRides', () => {
    eq(
      core.unirParse(JSON.stringify({ prg: 'vng:1', horarios: [] })),
      Core1.unirParse(JSON.stringify({ prg: 'vng:1', horarios: [] })),
    );
    expect(() => core.unirParse('{"prg":"x"}')).toThrow();
    expect(() => Core1.unirParse('{"prg":"x"}')).toThrow();
    expect(core.walkMinutes(RB as never, RA as never)).toBe(Core1.walkMinutes(RB, RA));
    expect(core.stopName(PX as never, undefined)).toBe(Core1.stopName(PX, undefined));
    expect(core.stopName(PX as never, { 'vng:1': 'Apelido' })).toBe(Core1.stopName(PX, { 'vng:1': 'Apelido' }));
    eq(core.unirRides(PX as never, RA as never), Core1.unirRides(PX, RA));
  });
  it('unirTrips and unirNext', () => {
    const names = { 'vng:3': 'Apelido Alfa', 'vng:2': '  ' };
    const cases = [
      { from: PX, to: [RA, RB], target: RA },
      { from: PX, to: [RA, RB], names },
      { from: V4, to: [PX], est: Core1.unirRides(PX, RA) },
    ];
    for (const c of cases) eq(core.unirTrips(c as never), Core1.unirTrips(c));
    const trips = Core1.unirTrips(cases[0]);
    const days = [
      { date: '2026-10-09', trips },
      { date: '2026-10-10', trips },
    ];
    for (const now of [new Date(2026, 9, 9, 17, 0), new Date(2026, 9, 11, 2, 0), new Date(2026, 9, 8, 1, 0)])
      eq(core.unirNext(days as never, now.getTime(), 6), Core1.unirNext(days, now.getTime(), 6));
  });
  it('unirTrips and unirNext over generated timetables', () => {
    const r = new Rng(211);
    for (let i = 0; i < 30; i++) {
      const stops = genUnirStops(r);
      const mkStop = (id: number) => ({
        prg: `vng:${id}`,
        designa: stops[id]?.designa ?? '',
        lat: stops[id]?.lat ?? 0,
        lon: stops[id]?.lon ?? 0,
        horarios: (stops[id]?.horarios ?? []).map((h) => ({
          trip_id: h.trip_id,
          chegada: h.chegada,
          linha: h.linha,
          destino: h.destino,
        })),
      });
      const ids = Object.keys(stops).map(Number);
      const from = mkStop(r.pick(ids));
      const to = [mkStop(r.pick(ids)), mkStop(r.pick(ids))];
      const est = Core1.unirRides(from, to[0]);
      const trips1 = Core1.unirTrips({ from, to, est });
      eq(core.unirTrips({ from, to, est } as never), trips1);
      eq(core.unirRides(from as never, to[0] as never), est);
      const days = [
        { date: '2026-10-09', trips: trips1 },
        { date: '2026-10-10', trips: trips1 },
      ];
      const now = new Date(2026, 9, 9, r.int(0, 23), 0).getTime();
      eq(core.unirNext(days as never, now, 6), Core1.unirNext(days, now, 6));
    }
  });
});

describe('bus-net', () => {
  it('constants, ymd, stcpBase', () => {
    expect(core.STCP).toBe(bn1.STCP);
    expect(core.UNIR).toBe(bn1.UNIR);
    expect(core.PAGES_PROXY).toBe(bn1.PAGES_PROXY);
    expect(core.UNIR_KEY).toBe(bn1.UNIR_KEY);
    expect(core.ymd(new Date(2026, 0, 5))).toBe(bn1.ymd(new Date(2026, 0, 5)));
    for (const h of ['argos-ejb.pages.dev', 'localhost', 'x.github.io']) expect(core.stcpBase(h)).toBe(bn1.stcpBase(h));
  });
  it('fetchJSON (v1 takes the base first; core takes the fetch function first)', async () => {
    const res = (ok: boolean) => ({ ok, status: ok ? 200 : 500, json: async () => ({ a: 1 }) });
    for (const ok of [true, false]) {
      const g = globalThis as { fetch: unknown };
      const keep = g.fetch;
      g.fetch = async () => res(ok);
      const a = await bn1.fetchJSON('https://x', '/p').then(
        (x: unknown) => x,
        (e: Error) => e.message,
      );
      const b = await core.fetchJSON((async () => res(ok)) as never, 'https://x', '/p').then(
        (x: unknown) => x,
        (e: Error) => e.message,
      );
      g.fetch = keep;
      expect(b).toEqual(a);
    }
  });
  it('createUnir: unirStop, unirDay, unirUpcoming, unirPrune with injected storage', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 9, 10, 0, 0));
    try {
      const r = new Rng(221);
      const stops = genUnirStops(r);
      const mkEnv = () => {
        const calls: string[] = [];
        const data = new Map<string, string>();
        const storage = {
          getItem: (k: string) => data.get(k) ?? null,
          setItem: (k: string, v: string) => void data.set(k, v),
          removeItem: (k: string) => void data.delete(k),
          keys: () => [...data.keys()],
        };
        const getJSON = async (base: string, path: string) => {
          calls.push(`${base}${path}`);
          const id = /id=([^&]*)/.exec(path)?.[1] ?? '';
          const n = decodeURIComponent(id).replace('vng:', '');
          const s = stops[n];
          return JSON.stringify({
            prg: `vng:${n}`,
            designa: s?.designa ?? '',
            lat: s?.lat ?? 0,
            lon: s?.lon ?? 0,
            horarios: s?.horarios ?? [],
          });
        };
        return { calls, data, storage, getJSON };
      };
      const line = { routes: [{ from: 'vng:1', to: ['vng:2', 'vng:3'], est: ['vng:3', 'vng:4'] }], target: 'vng:3' };
      const e1 = mkEnv();
      const e2 = mkEnv();
      // v1 storage is probed with Object.keys(storage): expose the keys as own properties so both versions see them
      const own = (e: ReturnType<typeof mkEnv>) =>
        new Proxy(e.storage, {
          ownKeys: () => e.storage.keys(),
          getOwnPropertyDescriptor: (_t, k) => ({ enumerable: true, configurable: true, value: e.data.get(String(k)) }),
        });
      const u1 = bn1.createUnir({ getJSON: e1.getJSON, storage: own(e1) });
      const u2 = core.createUnir({ getJSON: e2.getJSON as never, storage: own(e2) as never });
      eq(await u2.unirStop('vng:1', '2026-10-09'), await u1.unirStop('vng:1', '2026-10-09'));
      eq(await u2.unirDay(line as never, '2026-10-09'), await u1.unirDay(line, '2026-10-09'));
      eq(await u2.unirUpcoming(line as never, 4), await u1.unirUpcoming(line, 4));
      expect(e2.calls).toEqual(e1.calls);
      expect([...e2.data.keys()].sort()).toEqual([...e1.data.keys()].sort());
      e1.data.set(`${core.UNIR_KEY}vng:9@2020-01-01`, '{}');
      e2.data.set(`${core.UNIR_KEY}vng:9@2020-01-01`, '{}');
      u1.unirPrune();
      u2.unirPrune();
      expect([...e2.data.keys()].sort()).toEqual([...e1.data.keys()].sort());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('home-bus', () => {
  const setup = {
    lines: [
      { example: true, short: '1' },
      { key: 'u', kind: 'unir', name: 'Casa', arrive: '08:30', routes: [{ from: 'vng:1', to: ['vng:2'] }] },
      { key: 'v', kind: 'unir', routes: [] },
      {
        key: 's',
        short: '502',
        activeDir: 1,
        dirs: [
          { name: 'A', stops: [{ id: 'X', name: 'X', code: 'X' }], myStop: 'X' },
          { name: 'B', stops: [{ id: 'Y', name: 'Paragem Y', code: 'Y' }], myStop: 'Y' },
        ],
      },
      { key: 't', short: '300', dirs: [{ name: 'A', stops: [], myStop: 'Q' }] },
      { key: 'w', short: '400', dirs: [{ name: 'A', stops: [{ id: 'W', name: 'W' }], myStop: 'W' }] },
    ],
  };
  it('busTargets', () => {
    eq(core.busTargets(setup as never), hb1.busTargets(setup));
    eq(core.busTargets(null as never), hb1.busTargets(null));
  });
  it('nextBuses with ok, empty and failing sources', async () => {
    const now = new Date(2026, 9, 9, 10, 0).getTime();
    const arrivals = (route: string, mins: number[]) =>
      mins.map((m, i) => ({ route_short_name: route, trip_id: `${route}|${i}`, arrival_minutes: m }));
    for (const variant of ['ok', 'empty', 'fail']) {
      const deps = (kind: 'new' | 'old') => ({
        fetchStcp: async (id: string) => {
          if (variant === 'fail' && id === 'Y') throw new Error('x');
          return { arrivals: variant === 'empty' ? [] : arrivals(id === 'Y' ? '502' : '400', [7, 3, 12]) };
        },
        unirUpcoming: async () => {
          if (variant === 'fail') throw new Error('y');
          return variant === 'empty'
            ? []
            : [
                {
                  line: '9011',
                  depAt: now + 7 * 60000,
                  toName: 'Rua Beta',
                  doneAt: now + 20 * 60000,
                  est: kind === 'new',
                  beaten: true,
                },
                { line: '9030', depAt: now + 9 * 60000, toName: 'Rua Alfa', doneAt: now + 30 * 60000, beaten: false },
              ];
        },
      });
      const a = await hb1.nextBuses(setup, deps('old'), now);
      const b = await core.nextBuses(setup as never, deps('new') as never, now);
      eq(
        (b as unknown as Record<string, unknown>[]).map((x) => ({ ...x, est: undefined })),
        a.map((x: Record<string, unknown>) => ({ ...x, est: undefined })),
      );
      void pad;
    }
  });
});

describe('unir-net and unir-stops', () => {
  const nets = Array.from({ length: 12 }, (_, i) => genUnirStops(new Rng(300 + i)));
  it('buildNet, netRecords, netFromRecords, sisters', () => {
    for (const stops of nets) {
      const a = un1.buildNet(stops);
      const b = core.buildUnirNet(stops as never);
      eq(b, a);
      eq(core.netRecords(b, '2026-01-01'), un1.netRecords(a, '2026-01-01'));
      eq(core.netFromRecords(core.netRecords(b, '2026-01-01')), un1.netFromRecords(un1.netRecords(a, '2026-01-01')));
      for (const id of Object.keys(stops)) eq(core.sisters(b, `vng:${id}`), un1.sisters(a, `vng:${id}`));
    }
    const big = {
      lines: {
        L: {
          dur: { 1: 5 },
          trips: Object.fromEntries(
            Array.from({ length: 400 }, (_, i) => [`AU:L:0:1:${String(i).padStart(4, '0')}`, [i, i + 5, '1']]),
          ),
        },
      },
      groups: [],
    };
    eq(core.netRecords(big as never), un1.netRecords(big));
  });
  it('loopDepartures and multiDepartures with origin and destination combinations', () => {
    const r = new Rng(231);
    let rows = 0;
    for (const stops of nets) {
      const a = un1.buildNet(stops);
      const b = core.buildUnirNet(stops as never);
      const ids = Object.keys(stops);
      const days = (o: string[], d: string[] | null) => [
        {
          date: '2026-10-09',
          origin: o.map((i) => ({ prg: `vng:${i}`, ...stops[i] })),
          dest: d ? d.map((i) => ({ prg: `vng:${i}`, ...stops[i] })) : null,
        },
      ];
      for (let k = 0; k < 6; k++) {
        const o = [r.pick(ids), ...(r.chance(0.4) ? [r.pick(ids)] : [])];
        const d = r.chance(0.8) ? [r.pick(ids)] : null;
        const now = new Date(2026, 9, 9, r.int(4, 22), 0).getTime();
        const la = un1.loopDepartures(days(o, d), a, now, 10);
        rows += la.length;
        eq(core.loopDepartures(days(o, d) as never, b, now, 10), la);
        const ma = un1.multiDepartures(days(o, d ? d : [r.pick(ids)]), a, now, 10);
        const dd = d ?? [ids[0] as string];
        eq(core.multiDepartures(days(o, dd) as never, b, now, 10), un1.multiDepartures(days(o, dd), a, now, 10));
        void ma;
      }
    }
    expect(rows).toBeGreaterThan(20);
  });
  it('savedStops, originStops, destStops, percursoRows, stopLabel', () => {
    const setups = [
      {
        lines: [
          { key: 'a', short: '502', dirs: [] },
          {
            key: 'u',
            kind: 'unir',
            target: 'vng:9',
            routes: [{ from: 'vng:1', to: ['vng:2', 'vng:3'], est: ['vng:3', 'vng:4'] }],
          },
          { key: 'v', kind: 'unir', routes: [{ from: 'vng:2', to: ['vng:1'] }] },
        ],
        unirStops: ['vng:7', 'vng:2'],
        unirOnlyDest: ['vng:3'],
        unirSkip: ['vng:1>vng:4'],
      },
      null,
      {},
    ];
    for (const s of setups) {
      eq(core.savedStops(s as never), us1.savedStops(s));
      const ids = ['vng:1', 'vng:2', 'vng:3', 'vng:4'];
      eq(core.originStops(ids, s as never), us1.originStops(ids, s));
      for (const from of ids) eq(core.destStops(ids, s as never, from), us1.destStops(ids, s, from));
    }
    const rows = [
      { line: 'A', arrivals: [{ id: 'vng:2', mode: 'direct' }] },
      { line: 'B', arrivals: [{ id: 'vng:3' }] },
      { line: 'C', arrivals: [] },
      { line: 'D', arrivals: [{ id: 'vng:2' }, { id: 'vng:3' }] },
    ];
    for (const lim of [undefined, 1, 5])
      eq(core.percursoRows(rows as never, 'vng:2', lim), us1.percursoRows(rows, 'vng:2', lim));
    for (const [id, names, off] of [
      ['vng:1', { 'vng:1': ' Apelido ' }, 'Oficial'],
      ['vng:1', { 'vng:1': ' ' }, 'Oficial '],
      ['vng:1', {}, ''],
    ] as const)
      expect(core.stopLabel(id, names, off)).toBe(us1.stopLabel(id, names, off));
  });
  it('stopDepartures with and without destination', () => {
    const r = new Rng(232);
    for (const stops of nets) {
      const ids = Object.keys(stops);
      const mk = (date: string, id: string) => ({ date, stop: { prg: `vng:${id}`, ...stops[id] } });
      const o = r.pick(ids);
      const d = r.pick(ids);
      const now = new Date(2026, 9, 9, r.int(4, 20), 0).getTime();
      const days = [mk('2026-10-08', o), mk('2026-10-09', o), mk('2026-10-10', o)];
      eq(core.stopDepartures(days as never, now, 10), us1.stopDepartures(days, now, 10));
      const dest = [mk('2026-10-09', d), mk('2026-10-10', d)];
      eq(core.stopDepartures(days as never, now, 15, dest as never), us1.stopDepartures(days, now, 15, dest));
    }
  });
});

describe('metro-gtfs and metro-net over generated feeds', () => {
  const feeds = Array.from({ length: 10 }, (_, i) => genGtfs(new Rng(400 + i)));
  it('parseCsv and minutes', () => {
    for (const f of feeds) eq(core.parseCsv(f['stops.txt'] as string), mg1.parseCsv(f['stops.txt']));
    eq(core.parseCsv('a,b\r\n1,2\r\n'), mg1.parseCsv('a,b\r\n1,2\r\n'));
    for (const t of ['6:01:00', '24:10:00', '0:00:00']) expect(core.minutes(t)).toBe(mg1.minutes(t));
    for (const t of ['6:01:30', 'abc']) {
      expect(() => core.minutes(t)).toThrow();
      expect(() => mg1.minutes(t)).toThrow();
    }
  });
  it('buildNet, activeServices, tripStops', () => {
    for (const f of feeds) {
      const a = mg1.buildNet(f);
      const b = core.buildMetroNet(f as never);
      eq(b, a);
      for (const d of ['2026-11-26', '2026-11-28', '2026-12-08', '2026-12-09', '2027-02-01'])
        eq(core.activeServices(b, d), mg1.activeServices(a, d));
      a.trips.slice(0, 40).forEach((t: unknown, i: number) => {
        eq(core.tripStops(b, b.trips[i] as never), mg1.tripStops(a, t));
      });
    }
  });
  it('stationList, destinationsFrom, departures', () => {
    const r = new Rng(241);
    let rows = 0;
    for (const f of feeds) {
      const a = mg1.buildNet(f);
      const b = core.buildMetroNet(f as never);
      eq(core.stationList(b), mn1.stationList(a));
      for (const st of mn1.stationList(a)) {
        eq(core.destinationsFrom(b, st.id), mn1.destinationsFrom(a, st.id));
        for (const now of [
          new Date(2026, 10, 26, r.int(0, 23), r.int(0, 59)),
          new Date(2026, 10, 28, 6, 0),
          new Date(2026, 11, 8, 23, 30),
        ]) {
          const da = mn1.departures(a, st.id, now.getTime(), { limit: 6 });
          rows += da.length;
          eq(core.departures(b, st.id, now.getTime(), { limit: 6 }), da);
          const dest = mn1.destinationsFrom(a, st.id)[0];
          if (dest)
            eq(
              core.departures(b, st.id, now.getTime(), { dest: dest.id, limit: 4 }),
              mn1.departures(a, st.id, now.getTime(), { dest: dest.id, limit: 4 }),
            );
        }
      }
    }
    expect(rows).toBeGreaterThan(100);
    expect(core.SERVICE_DAYS_BACK).toBe(mn1.SERVICE_DAYS_BACK);
    expect(core.SERVICE_DAYS_AHEAD).toBe(mn1.SERVICE_DAYS_AHEAD);
  });
});
