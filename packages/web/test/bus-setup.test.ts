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
const { session } = await import('../src/lib/session.svelte.js');

const remote = { v: 1, lines: [{ key: 'r', short: '200' }], unirStops: ['vng:1'] };
const mine = { v: 1, lines: [{ key: 'm', short: '300' }] };

beforeEach(async () => {
  for (const k of await kvKeys('')) await kvDel(k);
  calls.length = 0;
  server = remote;
  session.mode = 'mirror';
});

describe('configuração dos ônibus (decisão: em espelho só no aparelho)', () => {
  it('espelho: o servidor semeia sem ser copiado; a edição local passa a valer; gravar não chama a API', async () => {
    const first = await loadSetup();
    expect(first.lines).toHaveLength(1);
    expect(first.unirStops).toEqual(['vng:1']);
    expect(await kvGet(SETUP_KEY)).toBeUndefined();
    first.metroFav = ['A'];
    await saveSetup(first);
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    const second = await loadSetup();
    expect(second.metroFav).toEqual(['A']);
    expect(second.unirStops).toEqual(['vng:1']);
  });

  it('ao vivo: o servidor manda, vira cópia local e a gravação usa a revisão', async () => {
    session.mode = 'live';
    await kvSet(SETUP_KEY, mine);
    const s = await loadSetup();
    expect(s.lines[0]?.key).toBe('r');
    expect((await kvGet<{ lines: { key: string }[] }>(SETUP_KEY))?.lines[0]?.key).toBe('r');
    await saveSetup(s);
    expect(calls.at(-1)).toMatchObject({ path: '/api/prefs/bus.setup', method: 'PUT', body: { rev: 4 } });
  });
});
