import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../src/reading.js';
import { harness } from './helpers.js';

const entry = (id: number, status: string, over: Record<string, unknown> = {}) => ({
  status,
  score: 8,
  progress: 5,
  media: {
    id,
    format: 'MANGA',
    countryOfOrigin: 'KR',
    title: { romaji: `Obra ${id}` },
    siteUrl: `https://anilist.co/manga/${id}`,
  },
  ...over,
});

const mkFetcher =
  (entries: unknown[]): Fetcher =>
  async () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: { MediaListCollection: { lists: [{ entries }, { entries: [entries[0]] }] } } }),
  });

describe('reading_sync', () => {
  const run = async (h: ReturnType<typeof harness>, entries: unknown[], apply: boolean) => {
    const { planReadingSync } = await import('../src/reading.js');
    const { runPlan } = await import('../src/import.js');
    const { d1 } = await import('./d1.js');
    const plan = await planReadingSync(d1(h.d), { user: 'fulano' }, '2026-12-26T00:00:00Z', null, mkFetcher(entries));
    return { plan, res: await runPlan(d1(h.d), plan, apply) };
  };

  it('simula sem gravar, grava, e a segunda vez nada muda', async () => {
    const h = harness();
    const entries = [entry(1, 'CURRENT'), entry(2, 'COMPLETED')];
    const dry = await run(h, entries, false);
    expect(dry.res.counts).toMatchObject({ received: 2, new: 2, updated: 0, unchanged: 0 });
    expect(h.d.prepare('SELECT count(*) n FROM reading_items').get()?.n).toBe(0);

    await run(h, entries, true);
    const row = h.d.prepare("SELECT kind, status, score, rev FROM reading_items WHERE id = 'anilist:1'").get();
    expect(row).toMatchObject({ kind: 'manhwa', status: 'reading', score: 80, rev: 1 });

    const again = await run(h, entries, true);
    expect(again.res.counts).toMatchObject({ new: 0, updated: 0, unchanged: 2 });
    expect(again.res.applied).toBe(false);
  });

  it('atualiza o que mudou, conta o que sumiu e não apaga', async () => {
    const h = harness();
    await run(h, [entry(1, 'CURRENT'), entry(2, 'COMPLETED')], true);
    const r = await run(h, [entry(1, 'DROPPED', { progress: 9 })], true);
    expect(r.res.counts).toMatchObject({ new: 0, updated: 1, missing: 1 });
    expect(h.d.prepare("SELECT status, progress, rev FROM reading_items WHERE id = 'anilist:1'").get()).toMatchObject({
      status: 'dropped',
      progress: 9,
      rev: 2,
    });
    expect(h.d.prepare('SELECT count(*) n FROM reading_items').get()?.n).toBe(2);
  });

  it('lista privada ou inexistente dá erro claro', async () => {
    const { fetchAniList } = await import('../src/reading.js');
    const f: Fetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: { MediaListCollection: null } }),
    });
    await expect(fetchAniList('x', f)).rejects.toThrow(/não encontrado/);
  });
});

describe('reading_list', () => {
  it('lista e filtra por status e tipo', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    await h.req('/api/import/reading', {
      method: 'POST',
      token,
      body: { entries: [entry(1, 'CURRENT'), entry(2, 'DROPPED')], dryRun: false },
    });
    const { token: mcp } = await h.addDevice('mcp');
    const call = async (args: object) => {
      const r = await h.req('/mcp', {
        method: 'POST',
        token: mcp,
        body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'reading_list', arguments: args } },
      });
      const j = (await r.json()) as { result: { content: { text: string }[] } };
      return JSON.parse(j.result.content[0]?.text ?? '{}') as {
        items: { title: string; status: string; score: number }[];
      };
    };
    expect((await call({})).items).toHaveLength(2);
    expect((await call({ status: 'dropped' })).items).toMatchObject([{ title: 'Obra 2', score: 80 }]);
    expect((await call({ kind: 'novel' })).items).toHaveLength(0);
  });
});

describe('POST /api/import/reading', () => {
  it('simula, grava e repete sem mudar nada', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    const entries = [entry(1, 'CURRENT'), entry(2, 'PLANNING')];
    const post = (dryRun: boolean) =>
      h.req('/api/import/reading', { method: 'POST', token, body: { entries, dryRun } });
    const dry = (await (await post(true)).json()) as { counts: Record<string, number>; applied: boolean };
    expect(dry).toMatchObject({ applied: false, counts: { new: 2 } });
    expect(h.d.prepare('SELECT count(*) n FROM reading_items').get()?.n).toBe(0);
    await post(false);
    expect(h.d.prepare("SELECT count(*) n FROM reading_items WHERE status = 'planning'").get()?.n).toBe(1);
    expect(((await (await post(false)).json()) as { counts: Record<string, number> }).counts).toMatchObject({
      unchanged: 2,
    });
  });

  it('recusa corpo sem entries', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    expect((await h.req('/api/import/reading', { method: 'POST', token, body: { entries: [] } })).status).toBe(400);
  });
});
