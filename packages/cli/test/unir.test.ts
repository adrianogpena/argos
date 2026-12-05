import { describe, expect, it, vi } from 'vitest';
import { harness } from '../../api/test/helpers.js';
import type { Send } from '../src/device.js';
import { fetchStop, pushNet, scan, toRecords } from '../src/unir.js';

const hor = (trip: string, t: string) => ({
  trip_id: trip,
  chegada: t,
  linha: '100',
  destino: 'Fim Exemplo',
  sentido: 'A',
});
const stop = (name: string, lat: number, horarios: ReturnType<typeof hor>[]) => ({
  designa: name,
  lat,
  lon: -8.6,
  prg: 'x',
  horarios,
});
const hor = (trip: string, t: string) => ({
  trip_id: trip,
  chegada: t,
  linha: '100',
  destino: 'Fim Exemplo',
  sentido: 'A',
});

const fake = (known: Record<string, unknown>): typeof fetch =>
  (async (url: string) => {
    const id = /id=vng:(\d+)/.exec(String(url))?.[1] ?? '';
    return id in known ? new Response(JSON.stringify(known[id])) : new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

describe('argos unir', () => {
  it('lê só as paradas que existem e tolera resposta em texto', async () => {
    const known = {
      '1': stop('Parada Exemplo 1', 41.1, [hor('t1', '10:00:00')]),
      '3': JSON.stringify(stop('Parada Exemplo 3', 41.2, [hor('t1', '10:10:00')])),
    };
    const got = await scan('2026-12-07', { max: 5, parallel: 2, fetchFn: fake(known) });
    expect(Object.keys(got).sort()).toEqual(['1', '3']);
    expect(got['3']?.designa).toBe('Parada Exemplo 3');
  });

  it('tenta 3 vezes quando a rede falha e desiste com null', async () => {
    const f = vi.fn().mockRejectedValue(new Error('x'));
    const wait = vi.fn().mockResolvedValue(undefined);
    expect(await fetchStop(9, '2026-12-07', f as unknown as typeof fetch, wait)).toBeNull();
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('monta registros e envia em lotes: simula, depois grava no modo espelho', async () => {
    const stops = {
      '1': stop('Parada Exemplo 1', 41.1, [hor('t1', '10:00:00')]),
      '2': stop('Parada Exemplo 2', 41.3, [hor('t1', '10:20:00')]),
    };
    const records = toRecords(stops, '2026-12-07');
    expect(records[0]?.id).toBe('meta');
    const h = harness();
    const { token } = await h.addDevice('cli');
    const send: Send = (method, path, init) =>
      h.req(path, {
        method,
        ...(init?.token ? { token: init.token } : {}),
        ...(init?.body === undefined ? {} : { body: init.body }),
      });
    const dry = await pushNet(send, token, records, false);
    expect(dry).toMatchObject({ applied: false, new: records.length });
    const done = await pushNet(send, token, records, true);
    expect(done).toMatchObject({ applied: true, new: records.length });
    const again = await pushNet(send, token, records, true);
    expect(again.replaced).toBe(records.length);
  });
});
