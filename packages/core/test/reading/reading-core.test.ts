import { describe, expect, it } from 'vitest';
import {
  type AniListEntry,
  countByKind,
  countByStatus,
  filterItems,
  fromAniList,
  kindOf,
  progressText,
  STATUSES,
  scoreText,
  sortItems,
} from '../../src/reading/index.js';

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
      completed: null,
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

describe('filtros e contagens', () => {
  const items = [
    { title: 'Árvore Alta', status: 'reading', kind: 'manhwa', activityAt: '2026-01-02T00:00:00Z' },
    { title: 'Beta', status: 'dropped', kind: 'manga', activityAt: null },
    { title: 'Alfa', status: 'reading', kind: 'novel', activityAt: null },
  ] as const;
  const list = [...items] as unknown as Parameters<typeof filterItems>[0];

  it('busca ignora acento e caixa', () => {
    expect(filterItems(list, { query: 'arvore' })).toHaveLength(1);
    expect(filterItems(list, { status: 'reading', kind: 'novel' })).toHaveLength(1);
  });

  it('todos os status aparecem, mesmo zerados', () => {
    const c = countByStatus(list);
    expect(Object.keys(c)).toEqual([...STATUSES]);
    expect(c).toMatchObject({ reading: 2, dropped: 1, planning: 0 });
    expect(countByKind(list, { status: 'reading' })).toMatchObject({ manhwa: 1, novel: 1, manga: 0 });
  });

  it('ordena por atividade e depois por título', () => {
    expect(sortItems(list as unknown as Parameters<typeof sortItems>[0]).map((i) => i.title)).toEqual([
      'Árvore Alta',
      'Alfa',
      'Beta',
    ]);
  });
});

describe('texto', () => {
  it('nota e progresso', () => {
    expect(scoreText(75)).toBe('7,5');
    expect(scoreText(80)).toBe('8');
    expect(scoreText(null)).toBe('');
    expect(progressText({ progress: 3, totalChapters: null })).toBe('cap. 3');
    expect(progressText({ progress: 3, totalChapters: 10 })).toBe('cap. 3/10');
  });
});
