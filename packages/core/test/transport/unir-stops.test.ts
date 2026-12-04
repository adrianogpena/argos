import { describe, expect, it } from 'vitest';
import type { BusSetup } from '../../src/transport/home-bus.js';
import {
  destStops,
  originStops,
  percursoRows,
  savedStops,
  stopDepartures,
  stopLabel,
} from '../../src/transport/unir-stops.js';

const stop = (rows: string[][]) => ({
  horarios: rows.map(([trip_id, chegada, linha, destino]) => ({
    trip_id: trip_id as string,
    chegada: chegada as string,
    linha: linha as string,
    destino: destino as string,
  })),
});

describe('unir-stops', () => {
  it('paradas salvas: de todas as linhas UNIR, sem repetir, na ordem', () => {
    const setup: BusSetup = {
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
    };
    expect(savedStops(setup)).toEqual(['vng:1', 'vng:2', 'vng:3', 'vng:4', 'vng:9']);
    expect(savedStops({ ...setup, unirStops: ['vng:7', 'vng:2'] })).toEqual([
      'vng:1',
      'vng:2',
      'vng:3',
      'vng:4',
      'vng:9',
      'vng:7',
    ]);
    expect(savedStops(null)).toEqual([]);
  });

  it('rótulo: apelido, senão oficial, senão id', () => {
    expect(stopLabel('vng:1', { 'vng:1': ' Apelido ' }, 'Oficial')).toBe('Apelido');
    expect(stopLabel('vng:1', { 'vng:1': ' ' }, 'Oficial ')).toBe('Oficial');
    expect(stopLabel('vng:1', {}, '')).toBe('vng:1');
  });

  it('ônibus da parada: todos, em ordem, só dali em diante, com a madrugada no dia certo', () => {
    const now = new Date(2026, 9, 9, 17, 0).getTime();
    const ontem = { date: '2026-10-08', stop: stop([['Z0', '24:30:00', '9011', 'Destino B']]) };
    const hoje = {
      date: '2026-10-09',
      stop: stop([
        ['T2', '17:15:00', '9030', 'Destino A'],
        ['T1', '17:10:00', '9011', 'Destino B'],
        ['T0', '16:50:00', '9011', 'Destino B'],
        ['T3', '17:15:00', '1004', 'Outro'],
        ['Z1', '24:30:00', '9011', 'Destino B'],
      ]),
    };
    const amanha = { date: '2026-10-10', stop: stop([['T1', '06:00:00', '9011', 'Destino B']]) };
    const r = stopDepartures([ontem, hoje, amanha], now);
    expect(r.map((x) => [x.tripId, new Date(x.depAt).getDate(), x.line])).toEqual([
      ['T1', 9, '9011'],
      ['T3', 9, '1004'],
      ['T2', 9, '9030'],
      ['Z1', 10, '9011'],
      ['T1', 10, '9011'],
    ]);
    expect(stopDepartures([hoje, amanha], now, 2).length).toBe(2);
  });

  it('destino: marca quem chega, a viagem; quem não para fica na lista como não serve; fim de linha serve sem hora', () => {
    const now = new Date(2026, 9, 9, 17, 0).getTime();
    const org = {
      date: '2026-10-09',
      stop: {
        designa: 'Origem',
        ...stop([
          ['A', '17:10:00', '9011', 'Fim Exemplo'],
          ['B', '17:20:00', '9030', 'Outro'],
          ['C', '17:30:00', '9011', 'Destino Z'],
          ['D', '17:40:00', '9011', 'Destino Z'],
        ]),
      },
    };
    const dst = {
      date: '2026-10-09',
      stop: {
        designa: 'Destino Z',
        ...stop([
          ['C', '17:52:00', '9011', 'Fim Exemplo'],
          ['D', '17:35:00', '9011', 'Fim Exemplo'],
        ]),
      },
    };
    const r = stopDepartures([org], now, 10, [dst]);
    expect(r.map((x) => [x.tripId, x.serves, x.rideMin ?? null, x.ends ?? false])).toEqual([
      ['A', false, null, false],
      ['B', false, null, false],
      ['C', true, 22, false],
      ['D', false, null, false],
    ]);
    expect(new Date(r[2]?.arrAt as number).getMinutes()).toBe(52);
    const fim = { date: '2026-10-09', stop: { designa: 'Fim Exemplo', ...stop([]) } };
    expect(stopDepartures([org], now, 10, [fim]).map((x) => [x.tripId, x.serves, x.ends ?? false])).toEqual([
      ['A', true, true],
      ['B', false, false],
      ['C', false, false],
      ['D', false, false],
    ]);
    expect(stopDepartures([org], now, 10).every((x) => x.serves === undefined)).toBe(true);
  });

  it('percursos: origens sem as só-destino, destinos sem os descartados, ônibus só do destino', () => {
    const ids = ['vng:1', 'vng:2', 'vng:3', 'vng:4'];
    const setup: BusSetup = { unirOnlyDest: ['vng:3'], unirSkip: ['vng:1>vng:4'] };
    expect(originStops(ids, setup)).toEqual(['vng:1', 'vng:2', 'vng:4']);
    expect(destStops(ids, setup, 'vng:1')).toEqual(['vng:2', 'vng:3']);
    expect(destStops(ids, setup, 'vng:2')).toEqual(['vng:1', 'vng:3', 'vng:4']);
    const a = (id: string) => ({ id, mode: 'direct', arrAt: null, rideMin: null });
    const rows = [
      { line: 'A', arrivals: [a('vng:2')] },
      { line: 'B', arrivals: [a('vng:3')] },
      { line: 'C', arrivals: [] },
      { line: 'D', arrivals: [a('vng:2'), a('vng:3')] },
    ];
    expect(percursoRows(rows, 'vng:2').map((r) => [r.line, r.arrival.id])).toEqual([
      ['A', 'vng:2'],
      ['D', 'vng:2'],
    ]);
    expect(percursoRows(rows, 'vng:2', 1).map((r) => r.line)).toEqual(['A']);
  });
});
