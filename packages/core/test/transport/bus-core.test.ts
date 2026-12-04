import { describe, expect, it } from 'vitest';
import Core, { type Arrival, type BusStop, type StopResponse, type UnirStop } from '../../src/transport/bus-core.js';

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const eq = (a: unknown, b: unknown) => expect(plain(a)).toEqual(plain(b));

const BRIEF =
  'BLRB2 Bolhão, BLFZ1 Bolhão (Firmeza), JN3 Jornal de Notícias, PRR1 Pr. da República, FIG Figueiroa, CVA1 Carvalhosa, HML1 Hospital Militar, BVBR2 Boavista Brasília, BCM1 Boavista-Casa da Música, AGM1 Agramonte, ACRD1 António Cardoso, BSS1 Bessa, FOCO1 Foco, PINM1 Pinheiro Manso, SRV3 Serralves, PNV2 Paulo Novais, FTM4 Fonte da Moura, LGO2 Liceu Garcia Orta, PRCD3 Parque da Cidade, NEV2 Nevogilde, MAL2 Malaca, CQ5 Sea Life Castelo do Queijo, PCID1 Pr. Cid. Salvador, SAR1 Sousa Aroso, AVM1 Av. Menéres, MTSP1 Matosinhos Praia, GODH5 Godinho, LOTA1 Lota, SP1 S. Pedro, MATM6 Matosinhos Mercado.';
const stops: BusStop[] = Core.parseStopList(BRIEF);
const idx = (code: string) => stops.findIndex((s) => s.code === code);
const MY = idx('BCM1');

const A = '502_0_1|311|D1|T9|N7'; // na estrada, entre Carvalhosa e Hospital Militar
const B = '502_0_1|311|D1|T10|N7'; // esperando em Bolhão (primeira parada)
const C = '502_0_1|311|D1|T11|N7'; // só horário perto da minha parada: não saiu
const PASSED = '502_0_1|311|D1|T8|N7'; // acabou de sair de BCM1

const arr = (route: string, trip: string, min: number, extra: { delay?: number; status?: string } = {}): Arrival => ({
  route_short_name: route,
  trip_headsign: route === '502' ? 'Matosinhos (Mercado)' : 'Other',
  trip_id: trip,
  arrival_minutes: min,
  estimated_arrival_time: `21:${String(10 + min).padStart(2, '0')}:00`,
  delay_minutes: extra.delay ?? 0,
  status: extra.status ?? 'on_time',
  vehicle_id: null,
});
const rt: Record<string, Arrival[]> = {
  BLRB2: [arr('502', B, 9), arr('200', '200_0_1|99|D1|T3|N2', 4)],
  BLFZ1: [arr('502', B, 10)],
  JN3: [arr('502', B, 12), arr('201', '201_1_1|7|D1|T1|N1', 2)],
  PRR1: [arr('502', B, 14)],
  FIG: [arr('502', B, 16)],
  CVA1: [arr('502', B, 18)],
  HML1: [arr('502', A, 1, { delay: 3, status: 'delayed' }), arr('502', B, 20)],
  BVBR2: [arr('502', A, 3, { delay: 3, status: 'delayed' }), arr('502', B, 22), arr('502', C, 46)],
  BCM1: [
    arr('502', A, 5, { delay: 3, status: 'delayed' }),
    arr('502', PASSED, -1),
    arr('502', B, 25),
    arr('502', B, 26),
    arr('502', C, 48),
    arr('200', '200_0_1|99|D1|T3|N2', 2),
  ],
  AGM1: [arr('502', PASSED, 1), arr('502', A, 7), arr('502', B, 27)],
  ACRD1: [arr('502', PASSED, 3), arr('502', A, 9)],
};
const response = (code: string): StopResponse => ({
  stop_name: stops[idx(code)]?.name,
  arrivals: rt[code] || [],
  last_updated: '2026-10-08T21:10:00',
  data_source: 'realtime',
});

function mockFetch() {
  const calls: string[] = [];
  const fn = async (id: string) => {
    calls.push(id);
    return response(id);
  };
  return Object.assign(fn, { calls });
}

describe('bus-core', () => {
  it('o leitor de lista lê a lista do 502 separada por vírgulas', () => {
    expect(stops.length).toBe(30);
    eq(stops[0], { id: 'BLRB2', code: 'BLRB2', name: 'Bolhão' });
    expect(stops[1]?.name).toBe('Bolhão (Firmeza)');
    expect(stops[4]?.code).toBe('FIG');
    expect(stops[29]?.code).toBe('MATM6');
    expect(stops[29]?.name).toBe('Matosinhos Mercado');
    expect(MY).toBe(8);
  });

  it('o leitor de lista aceita outros formatos', () => {
    const s = Core.parseStopList('1. Bolhão (BLRB2)\nJornal de Notícias\tJN3\nFIG - Figueiroa\nnot a stop line');
    eq(
      s.map((x) => x.code),
      ['BLRB2', 'JN3', 'FIG'],
    );
    eq(
      s.map((x) => x.name),
      ['Bolhão', 'Jornal de Notícias', 'Figueiroa'],
    );
  });

  it('agrupa por trip_id numa parada: só a linha 502, descarta minutos negativos, sem duplicar', () => {
    const g = Core.lineArrivals(rt.BCM1, '502');
    eq([...g.keys()].sort(), [A, B, C].sort());
    expect(g.get(B)?._m).toBe(25);
    expect(g.has(PASSED)).toBe(false);
  });

  it('localiza os próximos 3 ônibus para BCM1', async () => {
    const f = mockFetch();
    const r = await Core.track({ fetchStop: f, stops, myIdx: MY, line: '502', count: 3, maxBack: 30 });
    const [a, b, c] = Core.locate({ obs: r.obs, stops, myIdx: MY, count: 3 });
    expect(a?.tripId).toBe(A);
    expect(a?.minutes).toBe(5);
    expect(a?.nextName).toBe('Hospital Militar');
    expect(a?.stopsAway).toBe(2);
    expect(a?.state).toBe('moving');
    expect(a?.delay).toBe(3);
    eq(a?.etas, { 6: 1, 7: 3, 8: 5 });
    expect(b?.tripId).toBe(B);
    expect(b?.state).toBe('terminus');
    expect(b?.nextIdx).toBe(0);
    expect(b?.stopsAway).toBe(8);
    expect(c?.tripId).toBe(C);
    expect(c?.state).toBe('scheduled');
    expect(r.requests).toBe(9);
    expect(f.calls.every((id) => idx(id) <= MY)).toBe(true);
  });

  it('seguir só o próximo ônibus para de consultar assim que ele é localizado', async () => {
    const f = mockFetch();
    const r = await Core.track({ fetchStop: f, stops, myIdx: MY, line: '502', count: 1, maxBack: 30, concurrency: 3 });
    eq(f.calls, ['BCM1', 'BVBR2', 'HML1', 'CVA1']);
    const [a] = Core.locate({ obs: r.obs, stops, myIdx: MY, count: 1 });
    expect(a?.stopsAway).toBe(2);
  });

  it('maxBack limita as consultas e marca ônibus distantes como "far"', async () => {
    const f = mockFetch();
    const r = await Core.track({ fetchStop: f, stops, myIdx: MY, line: '502', count: 2, maxBack: 4 });
    expect(r.requests).toBe(5);
    const [, b] = Core.locate({ obs: r.obs, stops, myIdx: MY, count: 2 });
    expect(b?.state).toBe('far');
    expect(b?.stopsAway).toBe(4);
  });

  it('uma parada que falha no meio do caminho é registrada, não fatal', async () => {
    const f = async (id: string) => {
      if (id === 'JN3') throw new Error('HTTP 500');
      return response(id);
    };
    const r = await Core.track({ fetchStop: f, stops, myIdx: MY, line: '502', count: 2, maxBack: 30 });
    expect(r.errors.length).toBe(1);
    expect(stops[(r.errors[0] as { idx: number }).idx]?.code).toBe('JN3');
    const [a, b] = Core.locate({ obs: r.obs, stops, myIdx: MY, count: 2 });
    expect(a?.stopsAway).toBe(2);
    expect(b?.state).toBe('far');
  });

  it('busca de linha e normalização da lista de paradas', () => {
    const r = Core.findRoute(
      {
        dropdown_routes: [
          { route_id: 77, route_short_name: '500', route_color: 'aa3333' },
          { route_id: 81, route_short_name: '502', route_color: 'F5D24C' },
        ],
      },
      '502',
    );
    eq(r, { routeId: '81', color: '#F5D24C', name: '' });
    const s = Core.normaliseRouteStops({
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
    });
    eq(
      s.map((x) => x.id),
      ['BCM1', 'AGM1'],
    );
  });

  it('o último ônibus que passou está uma parada depois da minha', async () => {
    const base = await Core.track({ fetchStop: mockFetch(), stops, myIdx: MY, line: '502', count: 1 });
    const f = mockFetch();
    const r = await Core.track({ fetchStop: f, stops, myIdx: MY, line: '502', count: 1, ahead: 6 });
    eq(f.calls.slice(base.requests), ['AGM1', 'ACRD1', 'BSS1']);
    eq(r.requests, base.requests + 3);
    const p = Core.locatePassed({ obs: r.obs, stops, myIdx: MY });
    eq([p?.tripId, p?.nextIdx, p?.stopsPast, p?.nextMinutes], [PASSED, idx('AGM1'), 1, 1]);
    eq(Core.locate({ obs: r.obs, stops, myIdx: MY, count: 1 })[0]?.tripId, A);
  });

  it('nenhum ônibus passou: a busca adiante para depois de `ahead` paradas', async () => {
    const calls: string[] = [];
    const fetchStop = async (id: string): Promise<StopResponse> => {
      calls.push(id);
      return id === 'BCM1' ? response('BCM1') : { arrivals: [arr('502', C, 40)] };
    };
    const r = await Core.track({ fetchStop, stops, myIdx: MY, line: '502', count: 1, ahead: 6 });
    eq(
      calls.slice(-6),
      stops.slice(MY + 1, MY + 7).map((s) => s.id),
    );
    eq(r.requests, 1 + 3 + 6);
    eq(Core.locatePassed({ obs: r.obs, stops, myIdx: MY }), null);
  });

  it('parada movimentada com lista cortada antes do ônibus é pulada, não tomada como "passou"', async () => {
    const busy = (n: number) => Array.from({ length: n }, (_, i) => arr('200', `200_0_1|99|D1|T${i}|N2`, 1 + (i % 2)));
    const lists: Record<string, Arrival[]> = {
      BCM1: [arr('502', A, 5)],
      BVBR2: [arr('502', A, 3)],
      HML1: busy(8),
      CVA1: [arr('502', A, 1)],
      FIG: [],
    };
    const fetchStop = async (id: string): Promise<StopResponse> => ({ arrivals: lists[id] || [] });
    const r = await Core.track({ fetchStop, stops, myIdx: MY, line: '502', count: 1, maxBack: 30, concurrency: 1 });
    const [a] = Core.locate({ obs: r.obs, stops, myIdx: MY, count: 1 });
    eq([a?.nextIdx, a?.stopsAway, a?.etas], [idx('CVA1'), 3, { [idx('CVA1')]: 1, [idx('BVBR2')]: 3, [MY]: 5 }]);
    lists.HML1 = busy(7);
    const r2 = await Core.track({ fetchStop, stops, myIdx: MY, line: '502', count: 1, maxBack: 30, concurrency: 1 });
    eq(Core.locate({ obs: r2.obs, stops, myIdx: MY, count: 1 })[0]?.nextIdx, idx('BVBR2'));
  });

  it('ônibus ausente da minha lista cortada só conta como "passou" se chega antes do fim da lista', async () => {
    const mine = [arr('502', A, 1), ...Array.from({ length: 7 }, (_, i) => arr('200', `200_0_1|99|D1|T${i}|N2`, 3))];
    const lists: Record<string, Arrival[]> = {
      BCM1: mine,
      AGM1: [arr('502', C, 5)],
      ACRD1: [arr('502', PASSED, 2), arr('502', C, 7)],
    };
    const fetchStop = async (id: string): Promise<StopResponse> => ({ arrivals: lists[id] || [] });
    const r = await Core.track({
      fetchStop,
      stops,
      myIdx: MY,
      line: '502',
      count: 1,
      maxBack: 0,
      ahead: 6,
      concurrency: 1,
    });
    const p = Core.locatePassed({ obs: r.obs, stops, myIdx: MY });
    eq([p?.tripId, p?.nextIdx], [PASSED, idx('ACRD1')]);
  });
});

const tt = (prg: string, designa: string, lat: number, lon: number, rows: string[][]): UnirStop => ({
  prg,
  designa,
  lat,
  lon,
  horarios: rows.map(([trip_id, chegada, linha, destino]) => ({
    trip_id: trip_id as string,
    chegada: chegada as string,
    linha: linha as string,
    destino: destino as string,
  })),
});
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

describe('bus-core UNIR', () => {
  it('a resposta da UNIR é JSON dentro de uma string JSON', () => {
    eq(Core.unirParse(JSON.stringify({ prg: 'vng:1', horarios: [] })).prg, 'vng:1');
    expect(() => Core.unirParse('{"prg":"x"}')).toThrow();
  });

  it('viagens UNIR: casadas por trip_id, com a caminhada da descida até o destino', () => {
    const trips = Core.unirTrips({ from: PX, to: [RA, RB], target: RA });
    eq(
      trips.map((t) => [t.tripId, t.to, t.toName, t.arr - t.dep, t.walk > 0, t.est]),
      [
        ['T2', 'vng:3', 'Rua Alfa', 18, false, false],
        ['T1', 'vng:2', 'Rua Beta', 16, true, false],
        ['T4', 'vng:2', 'Rua Beta', 16, true, false],
      ],
    );
    expect(Core.walkMinutes(RB, RA)).toBeGreaterThanOrEqual(10);
    expect(Core.walkMinutes(RB, RA)).toBeLessThanOrEqual(14);
  });

  it('apelidos UNIR: usa o apelido, guarda o oficial; vazio volta ao oficial', () => {
    const names = { 'vng:3': 'Apelido Alfa', 'vng:2': '  ' };
    const trips = Core.unirTrips({ from: PX, to: [RA, RB], names });
    eq(
      trips.map((t) => [t.toName, t.toOfficial, t.fromName, t.fromOfficial]),
      [
        ['Apelido Alfa', 'Rua Alfa', 'Praça Exemplo (Metro)', 'Praça Exemplo (Metro)'],
        ['Rua Beta', 'Rua Beta', 'Praça Exemplo (Metro)', 'Praça Exemplo (Metro)'],
        ['Rua Beta', 'Rua Beta', 'Praça Exemplo (Metro)', 'Praça Exemplo (Metro)'],
      ],
    );
    eq(Core.stopName(PX, undefined), 'Praça Exemplo (Metro)');
  });

  it('terminal UNIR: chegada estimada pela viagem no outro sentido, só para viagens que terminam ali', () => {
    const V4 = tt('vng:4', 'Rua Alfa', 41.15, -8.6, [
      ['U1', '06:26:22', '9030', 'Praça Exemplo (Metro)'],
      ['U2', '07:59:06', '9031', 'Destino C'],
    ]);
    const est = Core.unirRides(PX, RA);
    eq(est, { 9030: 18 });
    const trips = Core.unirTrips({ from: V4, to: [PX], est });
    eq(
      trips.map((t) => [t.tripId, Math.round(t.arr * 60), t.est]),
      [['U1', Math.round((6 * 60 + 26 + 22 / 60 + 18) * 60), true]],
    );
  });

  it('próximos ônibus UNIR: em vários dias, uma linha por ônibus, best e beaten marcados', () => {
    const trips = Core.unirTrips({ from: PX, to: [RA, RB], target: RA });
    const days = [
      { date: '2026-10-09', trips },
      { date: '2026-10-10', trips },
    ];
    const now = new Date(2026, 9, 9, 17, 0).getTime();
    const next = Core.unirNext(days, now, 6);
    eq(
      next.map((o) => [new Date(o.depAt).getDate(), o.tripId, o.best, o.beaten]),
      [
        [9, 'T1', false, true],
        [9, 'T2', true, false],
        [10, 'T4', false, false],
        [10, 'T1', false, true],
        [10, 'T2', false, false],
        [11, 'T4', false, false],
      ],
    );
    eq(Core.unirNext(days, new Date(2026, 9, 11, 2, 0).getTime(), 6), []);
  });
});
