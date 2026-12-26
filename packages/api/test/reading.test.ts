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

const rich = (id: number, status: string, media: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => {
  const base = entry(id, status);
  return {
    ...base,
    scoreRaw: 8,
    private: true,
    favourite: true,
    createdAt: 1700000000,
    customLists: { Exemplo: true, Outra: false },
    advancedScores: { Arte: 0 },
    startedAt: { year: 2024, month: 5 },
    ...over,
    media: {
      ...base.media,
      chapters: 20,
      description: 'Descrição fictícia',
      synonyms: ['Outro Nome'],
      genres: ['Romance', 'Fantasy'],
      popularity: 10,
      tags: [
        { id: 1, name: 'Isekai', category: 'Theme', rank: 90, isMediaSpoiler: false },
        { id: 2, name: 'Tragedy', category: 'Theme', rank: 30, isMediaSpoiler: true },
      ],
      staff: { edges: [{ role: 'Story', node: { id: 7, name: { full: 'Autora Fictícia' } } }] },
      relations: {
        edges: [{ relationType: 'SEQUEL', node: { id: 50, type: 'MANGA', title: { romaji: 'Sequência' } } }],
      },
      recommendations: {
        nodes: [{ rating: 5, mediaRecommendation: { id: 60, title: { romaji: 'Parecida' } } }, { rating: 1 }],
      },
      ...media,
    },
  };
};

describe('detalhes do AniList', () => {
  const setup = async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    const { token: mcp } = await h.addDevice('mcp');
    const push = async (entries: unknown[], extra: object = {}) =>
      (await (
        await h.req('/api/import/reading', { method: 'POST', token, body: { entries, dryRun: false, ...extra } })
      ).json()) as { applied: boolean; counts: Record<string, number> };
    const call = async (name: string, args: object) => {
      const r = await h.req('/mcp', {
        method: 'POST',
        token: mcp,
        body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      const j = (await r.json()) as { result: { content: { text: string }[] } };
      return JSON.parse(j.result.content[0]?.text ?? '{}') as { items: Record<string, unknown>[] };
    };
    const count = (table: string) => h.d.prepare(`SELECT count(*) n FROM ${table}`).get()?.n;
    return { h, push, call, count };
  };

  it('grava a ficha completa e repetir não muda nada', async () => {
    const { push, call } = await setup();
    const entries = [rich(1, 'DROPPED'), rich(2, 'CURRENT')];
    expect((await push(entries)).counts).toMatchObject({ new: 2, mediaChanged: 2, withoutDetails: 0 });
    expect(await push(entries)).toMatchObject({ applied: false, counts: { unchanged: 2, mediaChanged: 0 } });
    const [d] = (await call('reading_detail', { mediaIds: [1] })).items;
    expect(d).toMatchObject({
      entry: {
        status: 'dropped',
        progress: 5,
        progressRatio: 0.25,
        started: '2024-05',
        private: 1,
        favourite: 1,
        customLists: '["Exemplo"]',
        advancedScores: null,
      },
      media: { description: 'Descrição fictícia', synonyms: '["Outro Nome"]' },
      genres: ['Fantasy', 'Romance'],
      tags: [
        { name: 'Isekai', rank: 90, spoiler: 0 },
        { name: 'Tragedy', rank: 30, spoiler: 1 },
      ],
      staff: [{ name: 'Autora Fictícia', role: 'Story' }],
      links: [
        { relation: 'RECOMMENDATION', other_id: 60, rating: 5 },
        { relation: 'SEQUEL', other_id: 50, link: '[Sequência](https://anilist.co/manga/50)' },
      ],
    });
  });

  it('refaz só o que mudou na obra e um arquivo básico não apaga a ficha', async () => {
    const { h, push, count } = await setup();
    await push([rich(1, 'CURRENT'), rich(2, 'CURRENT')]);
    const tags = [{ id: 1, name: 'Isekai', category: 'Theme', rank: 95 }];
    const r = await push([rich(1, 'CURRENT', { tags }), rich(2, 'CURRENT', { popularity: 11 })]);
    expect(r.counts).toMatchObject({ unchanged: 2, mediaChanged: 2 });
    expect(count('reading_media_tags')).toBe(3);
    expect(h.d.prepare('SELECT rank FROM reading_media_tags WHERE media_id = 1').get()?.rank).toBe(95);
    expect(h.d.prepare('SELECT popularity FROM reading_media WHERE id = 2').get()?.popularity).toBe(11);
    expect((await push([entry(1, 'CURRENT')])).counts).toMatchObject({ withoutDetails: 1, mediaChanged: 0 });
    expect(count('reading_media')).toBe(2);
  });

  it('histórico: última leitura, mais lidas no período e repetição sem gravar', async () => {
    const { h, push, call } = await setup();
    await push([rich(1, 'CURRENT'), rich(2, 'CURRENT'), rich(3, 'CURRENT')]);
    const { token } = await h.addDevice('cli', 'hist');
    const day = (n: number) => Date.parse('2026-12-04T00:00:00Z') / 1000 - n * 86_400;
    const act = (id: number, media: number, ago: number, progress: string | null, status = 'read chapter') => ({
      id,
      status,
      progress,
      createdAt: day(ago),
      media: { id: media },
    });
    const activities = [
      act(1, 1, 400, '1'),
      act(2, 1, 5, '2'),
      act(3, 2, 6, '10 - 12'),
      act(4, 2, 4, '12 - 14'),
      act(5, 3, 100, '3'),
      act(6, 3, 1, null, 'paused reading'),
    ];
    const send = async (xs: unknown[]) =>
      (await (
        await h.req('/api/import/reading-activity', {
          method: 'POST',
          token,
          body: { activities: xs, dryRun: false },
        })
      ).json()) as { applied: boolean; counts: Record<string, number> };
    expect((await send(activities)).counts).toMatchObject({ new: 6, skipped: 0 });
    expect(await send(activities)).toMatchObject({ applied: false, counts: { unchanged: 6 } });
    expect((await send([act(2, 1, 5, '2 - 3')])).counts).toMatchObject({ new: 0, updated: 1 });
    expect((await call('reading_list', { recentDays: 30 })).items).toMatchObject([
      { mediaId: 2, recentChapters: 5, recentReadDays: 2, lastReadAt: '2026-11-30T00:00:00.000Z' },
      { mediaId: 1, recentChapters: 2, recentReadDays: 1 },
    ]);
    const third = (await call('reading_list', {})).items.find((i) => i.mediaId === 3);
    expect(third?.lastReadAt).toBe('2026-08-26T00:00:00.000Z');
  });

  it('missing usa os ids do arquivo inteiro', async () => {
    const { push } = await setup();
    await push([rich(1, 'CURRENT'), rich(2, 'CURRENT'), rich(3, 'CURRENT')]);
    expect((await push([rich(1, 'CURRENT')], { ids: [1, 2] })).counts.missing).toBe(1);
  });

  it('filtra por tag, relevância e gênero', async () => {
    const { push, call } = await setup();
    await push([rich(1, 'CURRENT'), rich(2, 'CURRENT', { genres: ['Action'], tags: [] })]);
    expect((await call('reading_list', { tag: 'isekai' })).items).toMatchObject([{ mediaId: 1 }]);
    expect((await call('reading_list', { tag: 'Tragedy', minRank: 50 })).items).toHaveLength(0);
    expect((await call('reading_list', { genre: 'Action', status: 'reading' })).items).toMatchObject([{ mediaId: 2 }]);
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
