import { ApiError } from './api.js';
import { kvGet, kvSet } from './kv.js';

export interface QueryState<T> {
  data: T | undefined;
  savedAt: number | null;
  loading: boolean;
  error: ApiError | null;
}

interface Cached<T> {
  data: T;
  savedAt: number;
}

export const cacheKey = (key: string): string => `q:${key}`;

/**
 * Stale-while-revalidate: emite o dado salvo (se houver) e depois busca o novo.
 * Se a busca falha, o dado salvo permanece e o erro é informado.
 */
export const swr = async <T>(
  key: string,
  fetcher: () => Promise<T>,
  emit: (s: QueryState<T>) => void,
  now: () => number = Date.now,
): Promise<void> => {
  const cached = await kvGet<Cached<T>>(cacheKey(key)).catch(() => undefined);
  emit({ data: cached?.data, savedAt: cached?.savedAt ?? null, loading: true, error: null });
  try {
    const data = await fetcher();
    const savedAt = now();
    await kvSet(cacheKey(key), { data, savedAt } satisfies Cached<T>).catch(() => undefined);
    emit({ data, savedAt, loading: false, error: null });
  } catch (e) {
    const error = e instanceof ApiError ? e : new ApiError('server', 0, 'Falha ao carregar.');
    emit({ data: cached?.data, savedAt: cached?.savedAt ?? null, loading: false, error });
  }
};

export const hhmm = (ms: number): string =>
  new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
