import { describe, expect, it } from 'vitest';
import { inProfile, rankSuggestions, readingTaste, type Suggestion } from '../../src/reading/index.js';

const NOW = Date.UTC(2026, 11, 7);

describe('readingTaste', () => {
  it('separa gostadas, paradas e planejadas', () => {
    expect(readingTaste('completed', null, NOW)).toBe('liked');
    expect(readingTaste('reading', '2026-06-01T00:00:00Z', NOW)).toBe('liked');
    expect(readingTaste('reading', '2025-06-01T00:00:00Z', NOW)).toBe('stopped');
    expect(readingTaste('reading', null, NOW)).toBe('stopped');
    expect(readingTaste('dropped', '2026-12-01T00:00:00Z', NOW)).toBe('stopped');
    expect(readingTaste('planning', null, NOW)).toBeNull();
  });
});

describe('inProfile', () => {
  const p = {
    name: 'X',
    anyOf: [{ source: 'anilist_genre' as const, name: 'A' }],
    twoOf: [
      { source: 'anilist_tag' as const, name: 'B' },
      { source: 'anilist_tag' as const, name: 'C' },
    ],
    mediaIds: [9],
  };
  it('um tema forte, dois fracos ou vínculo à mão', () => {
    expect(inProfile(p, 1, new Set(['anilist_genre:A']))).toBe(true);
    expect(inProfile(p, 1, new Set(['anilist_tag:A', 'anilist_tag:B']))).toBe(false);
    expect(inProfile(p, 1, new Set(['anilist_tag:B', 'anilist_tag:C']))).toBe(true);
    expect(inProfile(p, 9, new Set())).toBe(true);
  });
});

describe('rankSuggestions', () => {
  const s = (from: string, title: string, by: Suggestion['by'], votes = 0, weight = 1): Suggestion => ({
    from,
    title,
    by,
    votes,
    weight,
    mediaId: null,
    muId: null,
    url: `https://example.com/${by}/${title}`,
  });
  it('junta as fontes, tira as da lista e pesa menos a sugestão automática', () => {
    const r = rankSuggestions(
      [
        s('Um', 'Obra Nova', 'anilist', 3),
        s('Um', 'Obra nova!', 'mu_category'),
        s('Dois', 'Obra Nova', 'mu_users'),
        s('Um', 'Automática', 'mu_category'),
        s('Dois', 'Automática', 'mu_category'),
        s('Um', 'Já Lida (Novel)', 'mu_users'),
      ],
      ['Já lida'],
    );
    expect(r.map((x) => [x.title, x.score, x.from, x.urls.length])).toEqual([
      ['Obra Nova', 2, ['Um', 'Dois'], 3],
      ['Automática', 0.25, ['Um', 'Dois'], 1],
    ]);
  });

  it('gostou muito vale 2, odiada desconta 1 e sozinha não gera candidata', () => {
    const r = rankSuggestions(
      [
        s('Um', 'Obra A', 'mu_users'),
        s('Dois', 'Obra B', 'mu_users', 0, 2),
        s('Um', 'Obra C', 'mu_users'),
        s('Odiada', 'Obra C', 'mu_users', 0, -1),
        s('Odiada', 'Obra A', 'mu_category', 0, -1),
        s('Odiada', 'Obra D', 'anilist', 9, -1),
      ],
      [],
    );
    expect(r.map((x) => [x.title, x.score, x.against])).toEqual([
      ['Obra B', 2, []],
      ['Obra A', 1, []],
      ['Obra C', 0, ['Odiada']],
    ]);
  });
});
