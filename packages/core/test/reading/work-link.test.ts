import { describe, expect, it } from 'vitest';
import { workLink } from '../../src/reading/index.js';

const AL = 'https://anilist.co/manga/1';
const MU = 'https://www.mangaupdates.com/series/abc/obra';

describe('workLink', () => {
  it('prefere o MangaUpdates, usa o AniList na falta dele e, sem endereço, só o título', () => {
    expect(workLink('Obra', [AL, MU])).toBe(`[Obra](${MU})`);
    expect(workLink('Obra', [null, AL])).toBe(`[Obra](${AL})`);
    expect(workLink('Obra', [null, undefined])).toBe('Obra');
  });

  it('protege colchetes no título e parênteses no endereço', () => {
    expect(workLink('Obra [Nova]', ['https://example.com/a_(b)'])).toBe(
      '[Obra \\[Nova\\]](https://example.com/a_%28b%29)',
    );
  });
});
