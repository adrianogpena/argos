import { describe, expect, it, vi } from 'vitest';
import { readingDetailTool, readingListTool } from '../src/reading.js';
import { type MuFetch, muTools, syncMu } from '../src/reading-mu.js';
import { d1 } from './d1.js';
import { harness } from './helpers.js';

const NOW = Date.UTC(2026, 11, 7);

const entry = (id: number, status: string, title: string, native?: string) => ({
  status,
  progress: 5,
  media: {
    id,
    format: 'MANGA',
    countryOfOrigin: 'JP',
    title: { romaji: title, native },
    startDate: { year: 2018 },
    genres: [],
    tags: [],
  },
});

const series = {
  series_id: 900,
  title: 'Obra Um',
  type: 'Manga',
  year: '2018',
  url: 'https://example.com/900',
  latest_chapter: 8,
  categories: [{ category: 'Slime', votes_plus: 2 }],
};

const reply = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body });

const api = () =>
  vi.fn<MuFetch>(async (url, init) => {
    if (!url.endsWith('/search')) return reply(series);
    const { search } = JSON.parse(init.body ?? '{}') as { search: string };
    const results = search === 'Obra Um' ? [{ record: { series_id: 900, title: 'Obra Um', type: 'Manga' } }] : [];
    return reply({ results });
  });

const setup = async () => {
  const h = harness();
  const { token } = await h.addDevice('cli');
  await h.req('/api/import/reading', {
    method: 'POST',
    token,
    body: {
      entries: [entry(1, 'CURRENT', 'Obra Um'), entry(2, 'COMPLETED', 'Obra Dois', 'Obra Original')],
      dryRun: false,
    },
  });
  const db = d1(h.d);
  const ctx = { db, now: () => NOW, deviceId: 'x' };
  const run = (fetch: MuFetch, apply = true, now = NOW) =>
    syncMu(db, { fetch, now, apply, pause: async () => {} }, null);
  const items = () => h.d.prepare('SELECT * FROM reading_items ORDER BY id').all();
  return { h, ctx, run, items };
};

describe('syncMu', () => {
  it('simula sem gravar; grava, não toca na lista e não repete antes do prazo', async () => {
    const s = await setup();
    const before = s.items();
    const fetch = api();
    expect(await s.run(fetch, false)).toMatchObject({ applied: false, counts: { linked: 1, none: 1 } });
    expect(s.h.d.prepare('SELECT count(*) n FROM reading_mu').get()?.n).toBe(0);
    await s.run(fetch);
    expect(s.items()).toEqual(before);
    expect(fetch.mock.calls[0]?.[1].headers['user-agent']).toContain('Argos/');
    expect((await s.run(fetch)).counts).toMatchObject({ requests: 0, remaining: 0 });
    expect((await s.run(fetch, true, NOW + 8 * 86_400_000)).counts).toMatchObject({ requests: 1, linked: 1 });
  });

  it('liga pelo título original quando o romanizado não acha', async () => {
    const s = await setup();
    const fetch: MuFetch = async (url, init) => {
      if (!url.endsWith('/search')) return reply({ ...series, series_id: 901, title: 'Obra Original' });
      const { search } = JSON.parse(init.body ?? '{}') as { search: string };
      const record = { series_id: 901, title: 'Obra Original', type: 'Manga' };
      return reply({ results: search === 'Obra Original' ? [{ record }] : [] });
    };
    expect((await s.run(fetch, false)).items).toContainEqual(
      expect.objectContaining({ mediaId: 2, match: 'auto', found: 'Obra Original' }),
    );
  });

  it('para no 429 sem gravar', async () => {
    const s = await setup();
    const r = await s.run(async () => reply({}, 429));
    expect(r).toMatchObject({ applied: false, counts: { errors: 1 }, stopped: 'MangaUpdates respondeu 429' });
  });

  it('reading_list e reading_detail mostram o complemento; reading_link corrige', async () => {
    const s = await setup();
    await s.run(api());
    const list = (await readingListTool().run({ minRank: 0, limit: 10, category: 'slime' }, s.ctx)) as {
      items: object[];
    };
    expect(list.items).toMatchObject([
      { mediaId: 1, latestChapter: 8, chaptersBehind: 3, link: expect.stringContaining('](https://example.com/900)') },
    ]);
    const link = muTools(api).find((t) => t.name === 'reading_link');
    await link?.run({ mediaId: 2, muId: 900, apply: true }, s.ctx);
    const detail = (await readingDetailTool().run({ mediaIds: [2] }, s.ctx)) as { items: object[] };
    expect(detail.items).toMatchObject([{ mangaupdates: { match: 'manual', muId: 900 } }]);
  });
});
