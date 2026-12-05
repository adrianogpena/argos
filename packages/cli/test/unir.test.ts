import { describe, expect, it, vi } from 'vitest';
import { harness } from '../../api/test/helpers.js';
import type { Send } from '../src/device.js';
import { fetchStop, parseScan, pushNet, scan, serializeScan, toRecords } from '../src/unir.js';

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

describe('argos unir: arquivo da rede pública', () => {
  const s1 = stop('Parada Exemplo 1', 41.1, [hor('t1', '10:00:00')]);
  const s2 = stop('Parada Exemplo 2', 41.3, [hor('t1', '10:20:00')]);
  const s10 = stop('Parada Exemplo 10', 41.4, [hor('t2', '11:00:00')]);

  it('grava em ordem numérica estável, uma parada por linha, independente da ordem de entrada', () => {
    const a = serializeScan({ '10': s10, '2': s2, '1': s1 }, '2026-12-07');
    const b = serializeScan({ '1': s1, '2': s2, '10': s10 }, '2026-12-07');
    expect(a).toBe(b);
    const lines = a.split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[1]?.startsWith('"1":')).toBe(true);
    expect(lines[3]?.startsWith('"10":')).toBe(true);
    expect(a.endsWith('\n')).toBe(true);
  });

  it('lê de volta o formato novo e o mapa simples antigo', () => {
    const text = serializeScan({ '1': s1, '2': s2 }, '2026-12-07');
    expect(parseScan(text)).toEqual({ built: '2026-12-07', stops: { '1': s1, '2': s2 } });
    expect(parseScan(JSON.stringify({ '1': s1 }))).toEqual({ stops: { '1': s1 } });
    expect(toRecords(parseScan(text).stops, '2026-12-07')[0]?.id).toBe('meta');
  });

  it('respeita o limite de ids e a concorrência', async () => {
    let live = 0;
    let peak = 0;
    const ids: number[] = [];
    const f = (async (url: string) => {
      ids.push(Number(/vng:(\d+)/.exec(String(url))?.[1]));
      live++;
      peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 1));
      live--;
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;
    await scan('2026-12-07', { max: 20, parallel: 3, fetchFn: f });
    expect(Math.max(...ids)).toBe(20);
    expect(ids).toHaveLength(20);
    expect(peak).toBeLessThanOrEqual(3);
  });
});
