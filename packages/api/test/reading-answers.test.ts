import { describe, expect, it, vi } from 'vitest';
import { answerTools } from '../src/reading-answers.js';
import type { MuFetch } from '../src/reading-mu.js';
import { readingProfilesTool } from '../src/reading-profiles.js';
import { d1 } from './d1.js';
import { harness } from './helpers.js';

const NOW = Date.UTC(2026, 11, 7);

const entry = (id: number, status: string, title: string, recs: [number, string][] = []) => ({
  status,
  progress: 5,
  media: {
    id,
    format: 'MANGA',
    countryOfOrigin: 'JP',
    title: { romaji: title },
    genres: ['Food'],
    tags: [],
    recommendations: {
      nodes: recs.map(([rid, romaji]) => ({
        rating: 4,
        mediaRecommendation: { id: rid, type: 'MANGA', format: 'MANGA', title: { romaji } },
      })),
    },
  },
});

const rec = (id: number, name: string) => ({
  series_id: id,
  series_name: name,
  series_url: `https://www.mangaupdates.com/series/${id}`,
});
const series = [
  {
    series_id: 500,
    title: 'Obra Nova',
    type: 'Manga',
    genres: [{ genre: 'Food' }],
    recommendations: [rec(700, 'Rara')],
  },
  {
    series_id: 600,
    title: 'Fora da Lista',
    type: 'Manhwa',
    associated: [{ title: 'Outro Nome' }],
    genres: [{ genre: 'Food' }],
    recommendations: [rec(700, 'Rara'), rec(500, 'Obra Nova')],
  },
  { series_id: 601, title: 'Gêmea', type: 'Manga' },
  { series_id: 602, title: 'Gêmea', type: 'Novel' },
].map((s) => ({ ...s, url: `https://www.mangaupdates.com/series/${s.series_id}` }));

const reply = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body });

const setup = async () => {
  const h = harness();
  const { token } = await h.addDevice('cli');
  const importList = (...entries: object[]) =>
    h.req('/api/import/reading', { method: 'POST', token, body: { dryRun: false, entries } });
  await importList(
    entry(1, 'COMPLETED', 'Obra Um', [
      [50, 'Obra Nova'],
      [51, 'Segunda'],
    ]),
    entry(2, 'COMPLETED', 'Obra Dois', [[51, 'Segunda']]),
    entry(3, 'PLANNING', 'Obra Três'),
  );
  const theme = { source: 'anilist_genre', name: 'Food' };
  await h.req('/api/import/reading-profiles', {
    method: 'POST',
    token,
    body: {
      dryRun: false,
      profiles: [{ name: 'Comida', anyOf: [theme], twoOf: [], mediaIds: [], tags: [] }],
      tags: [],
    },
  });
  const mu = vi.fn<MuFetch>(async (url, init) => {
    if (!url.endsWith('/search')) return reply(series.find((s) => url.endsWith(`/${s.series_id}`)));
    const { search } = JSON.parse(init.body ?? '{}') as { search: string };
    return reply({ results: series.filter((s) => s.title.includes(search)).map((record) => ({ record })) });
  });
  const ctx = { db: d1(h.d), now: () => NOW, deviceId: 'x' };
  const tools = [
    ...answerTools(
      () => mu,
      async () => {},
    ),
    readingProfilesTool(),
  ];
  const call = async (name: string, args: object) => {
    const t = tools.find((x) => x.name === name);
    return (await t?.run(t.schema.parse(args), ctx)) as Record<string, unknown> & { items: Record<string, unknown>[] };
  };
  const answer = (...items: object[]) => call('reading_answer', { items, apply: true });
  const candidates = async () =>
    ((await call('reading_profiles', { profile: 'comida' })).candidates as { link: string; score: number }[]).map(
      (c) => [/\[(.+?)\]/.exec(c.link)?.[1], c.score],
    );
  const show = async (s: string, more: object = {}) =>
    (await call('reading_feedback', { show: s, ...more })).items.map((i) => /\[(.+?)\]/.exec(String(i.link))?.[1]);
  const rows = () => h.d.prepare('SELECT count(*) n FROM reading_answers').get()?.n;
  return { h, mu, call, answer, candidates, show, rows, importList };
};

describe('respostas de leitura', () => {
  it('simula sem gravar; guardar e recusar tiram a candidata, desfazer devolve', async () => {
    const s = await setup();
    expect(await s.candidates()).toEqual([
      ['Segunda', 2],
      ['Obra Nova', 1],
    ]);
    const dry = await s.call('reading_answer', { items: [{ mediaId: 50, answer: 'later' }] });
    expect(dry).toMatchObject({ applied: false, items: [{ muId: 500, mediaId: 50, before: null }] });
    expect(s.rows()).toBe(0);
    await s.answer({ mediaId: 50, answer: 'later' }, { mediaId: 51, answer: 'not_interested' });
    expect(await s.candidates()).toEqual([]);
    expect((await s.show('later')).sort()).toEqual(['Obra Nova', 'Obra Três']);
    expect(await s.show('later', { profile: 'Comida', kind: 'manga', title: 'nova' })).toEqual(['Obra Nova']);
    expect(await s.show('not_interested')).toEqual(['Segunda']);
    await s.answer({ mediaId: 50, situation: 'reading' });
    expect(await s.show('later')).toEqual(['Obra Três']);
    expect(await s.show('unrated')).toContain('Obra Nova');
    await s.answer({ mediaId: 51, answer: 'undo' });
    expect(await s.candidates()).toEqual([['Segunda', 2]]);
  });

  it('a avaliação da lista muda o peso das sugestões', async () => {
    const s = await setup();
    await s.answer({ mediaId: 1, answer: 'loved' }, { title: 'obra dois', answer: 'hated' });
    expect(s.mu).not.toHaveBeenCalled();
    expect(await s.candidates()).toEqual([
      ['Obra Nova', 2],
      ['Segunda', 1],
    ]);
    expect(await s.show('unrated')).toEqual([]);
    await s.answer({ mediaId: 1, answer: 'forgot' });
    expect(await s.candidates()).toEqual([]);
  });

  it('obra gostada fora da lista entra no perfil e gera candidatas', async () => {
    const s = await setup();
    await s.answer({ title: 'Fora da Lista', answer: 'loved' });
    expect(await s.candidates()).toEqual([
      ['Obra Nova', 3],
      ['Segunda', 2],
      ['Rara', 2],
    ]);
  });

  it('título com mais de uma obra volta com opções, sem gravar', async () => {
    const s = await setup();
    const r = await s.answer({ title: 'Gêmea', answer: 'liked' }, { title: 'Nada', answer: 'liked' });
    expect(r).toMatchObject({ applied: false, doubts: [{ candidates: [{ muId: 601 }, { muId: 602 }] }, {}] });
    expect((await s.answer({ title: 'Gêmea', kind: 'novel', answer: 'liked' })).items).toMatchObject([{ muId: 602 }]);
  });

  it('a importação do AniList não duplica nem perde a avaliação', async () => {
    const s = await setup();
    await s.answer({ title: 'Fora da Lista', answer: 'hated' }, { mediaId: 50, answer: 'later' });
    const manhwa = entry(60, 'COMPLETED', 'Outro Nome');
    manhwa.media.countryOfOrigin = 'KR';
    await s.importList(manhwa, entry(50, 'CURRENT', 'Obra Nova'));
    expect(await s.show('rated')).toEqual(['Outro Nome']);
    expect(await s.show('later')).toEqual(['Obra Três']);
    await s.answer({ mediaId: 60, answer: 'liked' });
    expect(s.rows()).toBe(2);
    expect((await s.answer({ mediaId: 60, answer: 'later' })).doubts).toHaveLength(1);
  });

  it('duas respostas da mesma obra viram uma quando o id que faltava aparece', async () => {
    const s = await setup();
    await s.answer({ muId: 601, answer: 'liked' }, { mediaId: 51, answer: 'liked' });
    await s.answer({ mediaId: 51, muId: 601, answer: 'loved' });
    expect(s.rows()).toBe(1);
  });

  it('para no 429 e devolve o que faltou', async () => {
    const s = await setup();
    s.mu.mockResolvedValue(reply({}, 429));
    const r = await s.answer({ title: 'X', answer: 'liked' }, { title: 'Y', answer: 'liked' });
    expect(r).toMatchObject({ applied: false, pending: [{ title: 'X' }, { title: 'Y' }] });
    expect(s.mu).toHaveBeenCalledTimes(1);
  });
});
