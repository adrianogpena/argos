import { describe, expect, it } from 'vitest';
import { chaptersBehind, type MuWork, muCandidates, muConfirms, muData } from '../../src/reading/index.js';

const work: MuWork = {
  titles: ['Obra Exemplo', 'Example Work: The Journey'],
  kind: 'manga',
  year: 2018,
  authors: ['Eiichirou Exemplo'],
};
const hit = (id: number, title: string, type = 'Manga') => ({ record: { series_id: id, title, type } });

describe('MangaUpdates', () => {
  it('candidatos: só o mesmo tipo, título igual primeiro', () => {
    const hits = [hit(1, 'Obra Exemplo (Novel)', 'Novel'), hit(2, 'Obra Exemplo Gaiden'), hit(3, 'Obra Exemplo!')];
    expect(muCandidates(work, hits).map((h) => h.record.series_id)).toEqual([3, 2]);
  });

  it('confirma por título associado e ano, ou autor em ordem trocada', () => {
    const base = { series_id: 1, title: 'Outro', type: 'Manga', associated: [{ title: 'Example Work - The Journey' }] };
    expect(muConfirms(work, { ...base, year: '2019' })).toBe(true);
    expect(muConfirms(work, { ...base, year: '1999', authors: [{ name: 'EXEMPLO Eiichiro' }] })).toBe(true);
    expect(muConfirms(work, { ...base, year: '1999', authors: [{ name: 'Alguém' }] })).toBe(false);
    expect(muConfirms(work, { ...base, year: '2018', associated: [] })).toBe(false);
    expect(muConfirms(work, { ...base, year: '2018', type: 'Novel' })).toBe(false);
  });

  it('resume a ficha: categorias por votos e recomendações das duas origens', () => {
    const d = muData({
      series_id: 9,
      title: 'Obra Exemplo',
      latest_chapter: 80,
      completed: false,
      categories: [
        { category: 'Fraca', votes_plus: 1, votes_minus: 1 },
        { category: 'B', votes_plus: 3 },
        { category: 'A', votes_plus: 9, votes_minus: 1 },
      ],
      recommendations: [{ series_id: 2, series_name: 'Parecida', weight: 5 }],
      category_recommendations: [{ series_id: 3, series_name: 'Outra' }],
    });
    expect(d).toMatchObject({ muId: 9, latestChapter: 80, scanlated: 0, licensed: null });
    expect(JSON.parse(d.categories)).toEqual([
      { name: 'A', votes: 8 },
      { name: 'B', votes: 3 },
    ]);
    expect(JSON.parse(d.recommendations).map((r: { by: string }) => r.by)).toEqual(['users', 'category']);
  });

  it('capítulos à frente do progresso, nunca negativo', () => {
    expect(chaptersBehind(80, 79)).toBe(1);
    expect(chaptersBehind(413, 432)).toBe(0);
    expect(chaptersBehind(null, 5)).toBeNull();
  });
});
