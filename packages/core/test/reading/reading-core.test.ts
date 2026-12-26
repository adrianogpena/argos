import { describe, expect, it } from 'vitest';
import { type AniListEntry, fromAniList, kindOf } from '../../src/reading/index.js';

const entry = (over: Partial<AniListEntry> = {}, media: Partial<AniListEntry['media']> = {}): AniListEntry => ({
  status: 'CURRENT',
  score: 7.5,
  progress: 12,
  media: { id: 1, format: 'MANGA', countryOfOrigin: 'JP', title: { romaji: 'Obra Exemplo' }, ...media },
  ...over,
});

describe('kindOf', () => {
  it('novel pelo formato, senão pelo país', () => {
    expect(kindOf('NOVEL', 'JP')).toBe('novel');
    expect(kindOf('MANGA', 'KR')).toBe('manhwa');
    expect(kindOf('MANGA', 'CN')).toBe('manhua');
    expect(kindOf('MANGA', 'TW')).toBe('manhua');
    expect(kindOf('ONE_SHOT', 'JP')).toBe('manga');
    expect(kindOf(null, null)).toBe('manga');
  });
});

describe('fromAniList', () => {
  it('converte status, nota em décimos e datas completas', () => {
    const r = fromAniList(
      entry({
        status: 'REPEATING',
        startedAt: { year: 2025, month: 3, day: 9 },
        completedAt: { year: 2025, month: 4 },
      }),
    );
    expect(r?.sourceId).toBe('1');
    expect(r?.record).toMatchObject({
      status: 'rereading',
      score: 75,
      progress: 12,
      started: '2025-03-09',
      completed: '2025-04',
      kind: 'manga',
    });
  });

  it('sem nota, sem total e com url só do AniList', () => {
    const r = fromAniList(entry({ score: 0 }, { chapters: 0, siteUrl: 'https://exemplo.test/x' }));
    expect(r?.record).toMatchObject({ score: null, totalChapters: null, url: null });
  });

  it('descarta status desconhecido ou sem título', () => {
    expect(fromAniList(entry({ status: 'OUTRO' }))).toBeNull();
    expect(fromAniList(entry({}, { title: {} }))).toBeNull();
  });
});
