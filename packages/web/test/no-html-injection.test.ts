import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

describe('guarda de escape', () => {
  it('nenhum arquivo usa {@html} nem innerHTML', () => {
    const bad = walk(join(import.meta.dirname, '../src'))
      .filter((f) => /\.(svelte|ts)$/.test(f))
      .filter((f) => /\{@html|innerHTML|insertAdjacentHTML|document\.write/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });

  it('nenhum atributo style inline estático (CSP style-src self)', () => {
    const bad = walk(join(import.meta.dirname, '../src'))
      .filter((f) => f.endsWith('.svelte'))
      .filter((f) => /\sstyle="/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
