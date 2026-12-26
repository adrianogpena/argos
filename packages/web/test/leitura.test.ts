import { describe, expect, it } from 'vitest';
import { buildItem, emptyForm, formOf, type ReadingItem } from '../src/lib/leitura.js';

describe('buildItem', () => {
  it('monta o corpo com nota em décimos e campos vazios como null', () => {
    const r = buildItem({ ...emptyForm(), title: ' Novel Exemplo ', progress: '12', score: '7,5', totalChapters: '' });
    expect(r).toEqual({
      ok: true,
      body: {
        title: 'Novel Exemplo',
        kind: 'novel',
        status: 'reading',
        progress: 12,
        totalChapters: null,
        score: 75,
        url: null,
        notes: null,
      },
    });
  });

  it('recusa título vazio, número ruim, nota fora da faixa e link sem https', () => {
    const f = { ...emptyForm(), title: 'X' };
    expect(buildItem({ ...f, title: ' ' }).ok).toBe(false);
    expect(buildItem({ ...f, progress: '1a' }).ok).toBe(false);
    expect(buildItem({ ...f, score: '11' }).ok).toBe(false);
    expect(buildItem({ ...f, url: 'http://exemplo.test' }).ok).toBe(false);
    expect(buildItem({ ...f, url: 'javascript:alert(1)' }).ok).toBe(false);
  });

  it('formOf devolve o que buildItem aceita', () => {
    const item = {
      id: 'a',
      rev: 1,
      source: 'manual',
      title: 'T',
      kind: 'manhwa',
      status: 'paused',
      progress: 4,
      volumes: null,
      totalChapters: 9,
      totalVolumes: null,
      score: 85,
      repeat: 0,
      started: null,
      completed: null,
      url: 'https://exemplo.test/x',
      notes: '',
      activityAt: null,
    } as ReadingItem;
    expect(formOf(item).score).toBe('8,5');
    expect(buildItem(formOf(item))).toMatchObject({ ok: true, body: { score: 85, totalChapters: 9 } });
  });
});
