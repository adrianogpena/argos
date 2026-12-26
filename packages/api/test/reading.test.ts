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

describe('/api/reading/items', () => {
  it('cria à mão, lista e edita com rev', async () => {
    const h = harness();
    const { token } = await h.addDevice('app');
    const made = await h.req('/api/reading/items', {
      method: 'POST',
      token,
      body: { title: 'Novel Exemplo', kind: 'novel', status: 'reading', progress: 3 },
    });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: string };
    const list = (await (await h.req('/api/reading/items', { token })).json()) as {
      items: { id: string; source: string; kind: string }[];
    };
    expect(list.items).toMatchObject([{ id, source: 'manual', kind: 'novel' }]);
    const up = await h.req(`/api/reading/items/${id}`, { method: 'PATCH', token, body: { progress: 4, rev: 1 } });
    expect(up.status).toBe(200);
    const stale = await h.req(`/api/reading/items/${id}`, { method: 'PATCH', token, body: { progress: 5, rev: 1 } });
    expect(stale.status).toBe(409);
  });

  it('recusa status e link inválidos', async () => {
    const h = harness();
    const { token } = await h.addDevice('app');
    const bad = (body: object) => h.req('/api/reading/items', { method: 'POST', token, body });
    expect((await bad({ title: 'X', kind: 'novel', status: 'lendo' })).status).toBe(400);
    expect((await bad({ title: 'X', kind: 'novel', status: 'reading', url: 'javascript:alert(1)' })).status).toBe(400);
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
