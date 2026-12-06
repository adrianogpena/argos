import { beforeEach, describe, expect, it, vi } from 'vitest';
import { kvDel, kvGet, kvKeys, kvSet } from '../src/lib/kv.js';

const calls: { path: string; method?: string; body?: unknown }[] = [];
let server: unknown = null;
vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string, o: { method?: string; body?: unknown } = {}) => {
      calls.push({ path, ...o });
      return { value: server, rev: 4, ok: true };
    },
  };
});
const { loadSetup, saveSetup, SETUP_KEY } = await import('../src/lib/bus-setup.js');

const remote = { v: 1, lines: [{ key: 'r', short: '200' }], unirStops: ['vng:1'] };
const mine = { v: 1, lines: [{ key: 'm', short: '300' }] };

beforeEach(async () => {
  for (const k of await kvKeys('')) await kvDel(k);
  calls.length = 0;
  server = remote;
});

describe('configuração dos ônibus', () => {
  it('o servidor manda, vira cópia local e a gravação usa a revisão', async () => {
    await kvSet(SETUP_KEY, mine);
    const s = await loadSetup();
    expect(s.lines[0]?.key).toBe('r');
    expect((await kvGet<{ lines: { key: string }[] }>(SETUP_KEY))?.lines[0]?.key).toBe('r');
    await saveSetup(s);
    expect(calls.at(-1)).toMatchObject({ path: '/api/prefs/bus.setup', method: 'PUT', body: { rev: 4 } });
  });
});
