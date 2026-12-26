import { describe, expect, it } from 'vitest';
import { readingProfilesTool } from '../src/reading-profiles.js';
import { d1 } from './d1.js';
import { harness } from './helpers.js';

const NOW = Date.UTC(2026, 11, 7);

const entry = (id: number, status: string, title: string, genres: string[], rec?: [number, string]) => ({
  status,
  progress: 5,
  media: {
    id,
    format: 'MANGA',
    countryOfOrigin: 'JP',
    title: { romaji: title },
    genres,
    tags: [],
    ...(rec
      ? {
          recommendations: {
            nodes: [
              {
                rating: 4,
                mediaRecommendation: { id: rec[0], type: 'MANGA', format: 'MANGA', title: { romaji: rec[1] } },
              },
            ],
          },
        }
      : {}),
  },
});

const theme = (name: string, source = 'anilist_genre') => ({ source, name });
const doc = {
  profiles: [
    {
      name: 'Food & Travel',
      anyOf: [theme('Food'), theme('Cooking', 'mangaupdates_category')],
      twoOf: [],
      mediaIds: [4],
      tags: [{ tag: 'Food', kind: 'base' }],
    },
  ],
  tags: [{ name: 'Food', themes: [theme('Food')] }],
};

const setup = async () => {
  const h = harness();
  const { token } = await h.addDevice('cli');
  const push = async (route: string, body: object) => {
    const r = await h.req(`/api/import/${route}`, { method: 'POST', token, body });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  await push('reading', {
    dryRun: false,
    entries: [
      entry(1, 'COMPLETED', 'Obra Um', ['Food'], [50, 'Obra Nova']),
      entry(2, 'DROPPED', 'Obra Dois', ['Food'], [51, 'Outra']),
      entry(3, 'COMPLETED', 'Obra Três', ['Drama'], [52, 'Fora do Perfil']),
      entry(4, 'COMPLETED', 'Obra Quatro', [], [1, 'Obra Um']),
      entry(5, 'PLANNING', 'Obra Cinco', ['Food']),
    ],
  });
  h.d
    .prepare(
      `INSERT INTO reading_mu (media_id, mu_id, match, title, url, categories, recommendations, checked_at)
       VALUES (3, 30, 'auto', 'Obra Três', NULL, '[{"name":"Cooking","votes":0}]', '[]', 'x'),
              (1, 10, 'auto', 'Obra Um', 'https://www.mangaupdates.com/series/um', '[]', '[]', 'x')`,
    )
    .run();
  const run = async (args: object) =>
    (await readingProfilesTool().run({ limit: 30, ...args }, { db: d1(h.d), now: () => NOW, deviceId: 'x' })) as Record<
      string,
      unknown
    >;
  return { h, push, run };
};

describe('perfis de leitura', () => {
  it('simula sem gravar, grava e troca tudo na segunda vez', async () => {
    const s = await setup();
    const n = () => s.h.d.prepare('SELECT count(*) n FROM reading_profiles').get()?.n;
    expect((await s.push('reading-profiles', doc)).body).toMatchObject({ applied: false, counts: { profiles: 1 } });
    expect(n()).toBe(0);
    await s.push('reading-profiles', { ...doc, dryRun: false });
    await s.push('reading-profiles', { ...doc, dryRun: false });
    expect(n()).toBe(1);
    expect((await s.push('reading-profiles', { ...doc, tags: [] })).status).toBe(400);
  });

  it('resume os perfis e, com o nome, traz obras e candidatas fora da lista', async () => {
    const s = await setup();
    await s.push('reading-profiles', { ...doc, dryRun: false });
    expect(await s.run({})).toMatchObject({
      works: 4,
      liked: 3,
      withoutProfile: 1,
      profiles: [
        {
          name: 'Food & Travel',
          works: 3,
          liked: 2,
          stopped: 1,
          tags: [{ tag: 'Food', kind: 'base', sharePct: 50, likedPct: 50 }],
        },
      ],
    });
    const one = await s.run({ profile: 'food & travel' });
    expect((one.items as { mediaId: number }[]).map((i) => i.mediaId).sort()).toEqual([1, 2, 4]);
    expect(one.rule).toMatch(/link/);
    expect((one.items as { link: string }[]).every((i) => /^\[Obra .+\]\(https:/.test(i.link))).toBe(true);
    expect(one.candidates).toEqual([
      {
        link: '[Obra Nova](https://anilist.co/manga/50)',
        score: 1,
        from: ['[Obra Um](https://www.mangaupdates.com/series/um)'],
        against: [],
        urls: ['https://anilist.co/manga/50'],
        mediaId: 50,
        muId: null,
      },
    ]);
    await expect(s.run({ profile: 'nada' })).rejects.toThrow(/Food & Travel/);
  });
});
