import type { QueryState } from './query.js';
import { swr } from './query.js';

export const useQuery = <T>(
  key: string,
  fetcher: () => Promise<T>,
): { state: QueryState<T>; reload: () => Promise<void> } => {
  const state: QueryState<T> = $state({ data: undefined, savedAt: null, loading: true, error: null });
  const reload = () =>
    swr<T>(key, fetcher, (s) => {
      state.data = s.data;
      state.savedAt = s.savedAt;
      state.loading = s.loading;
      state.error = s.error;
    });
  void reload();
  return { state, reload };
};
