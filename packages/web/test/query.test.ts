import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api.js';
import { type QueryState, swr } from '../src/lib/query.js';

const collect = async <T>(key: string, fetcher: () => Promise<T>, now = () => 1000) => {
  const states: QueryState<T>[] = [];
  await swr(key, fetcher, (s) => states.push(s), now);
  return states;
};

describe('swr', () => {
  it('sem cache: carregando e depois o dado', async () => {
    const s = await collect('a', async () => 1);
    expect(s[0]).toMatchObject({ data: undefined, loading: true });
    expect(s[1]).toMatchObject({ data: 1, loading: false, savedAt: 1000, error: null });
  });

  it('com cache: emite o salvo antes do novo', async () => {
    await collect(
      'b',
      async () => 'velho',
      () => 5,
    );
    const s = await collect(
      'b',
      async () => 'novo',
      () => 9,
    );
    expect(s[0]).toMatchObject({ data: 'velho', savedAt: 5, loading: true });
    expect(s[1]).toMatchObject({ data: 'novo', savedAt: 9, loading: false });
  });

  it('offline: mantém o dado salvo e informa o erro', async () => {
    await collect(
      'c',
      async () => 'salvo',
      () => 7,
    );
    const s = await collect('c', async () => Promise.reject(new ApiError('network', 0, 'x')));
    const last = s[s.length - 1];
    expect(last).toMatchObject({ data: 'salvo', savedAt: 7, loading: false });
    expect(last?.error?.kind).toBe('network');
  });
});
