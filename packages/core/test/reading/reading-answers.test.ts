import { describe, expect, it } from 'vitest';
import { muThemes, nextAnswer, sameWork, tasteOf, type WorkIds } from '../../src/reading/index.js';

describe('tasteOf', () => {
  it('a avaliação manda; sem ela vale o status', () => {
    expect(tasteOf('hated', 'liked')).toBe('hated');
    expect(tasteOf('loved', 'stopped')).toBe('loved');
    expect(tasteOf('forgot', 'liked')).toBeNull();
    expect(tasteOf(null, 'stopped')).toBe('stopped');
    expect(tasteOf('later', null)).toBeNull();
  });
});

describe('nextAnswer', () => {
  it('começar tira de ler depois; a situação mantém a avaliação', () => {
    const later = nextAnswer(null, { answer: 'later' });
    expect(later).toEqual({ answer: 'later', situation: null });
    expect(nextAnswer(later, { situation: 'reading' })).toEqual({ answer: null, situation: 'reading' });
    expect(nextAnswer({ answer: 'liked', situation: 'reading' }, { situation: 'finished' })).toEqual({
      answer: 'liked',
      situation: 'finished',
    });
    expect(nextAnswer({ answer: null, situation: 'stopped' }, { answer: 'hated' })).toEqual({
      answer: 'hated',
      situation: 'stopped',
    });
  });
});

describe('sameWork', () => {
  const w = (x: Partial<WorkIds>): WorkIds => ({ mediaId: null, muId: null, kind: 'manga', titles: ['Obra Um'], ...x });
  it('compara por id e, sem id em comum, por tipo e título', () => {
    expect(sameWork(w({ muId: 1 }), w({ muId: 1, titles: ['Outra'] }))).toBe(true);
    expect(sameWork(w({ muId: 1 }), w({ muId: 2 }))).toBe(false);
    expect(sameWork(w({ mediaId: 5 }), w({ muId: 1, titles: ['X', 'obra um!'] }))).toBe(true);
    expect(sameWork(w({ mediaId: 5 }), w({ muId: 1, kind: 'novel' }))).toBe(false);
  });
});

describe('muThemes', () => {
  it('usa categorias com voto e gêneros de mesmo nome', () => {
    const wanted = [
      { source: 'anilist_genre' as const, name: 'Sci-Fi' },
      { source: 'anilist_tag' as const, name: 'Cooking' },
      { source: 'mangaupdates_category' as const, name: 'Cooking' },
      { source: 'mangaupdates_category' as const, name: 'Magic' },
    ];
    const cats = [
      { name: 'Cooking', votes: 2 },
      { name: 'Magic', votes: 0 },
    ];
    expect([...muThemes(wanted, ['Sci-fi'], cats)]).toEqual(['anilist_genre:Sci-Fi', 'mangaupdates_category:Cooking']);
  });
});
