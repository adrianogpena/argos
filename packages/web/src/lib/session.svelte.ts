import { ApiError, clearToken, getToken, request, setToken } from './api.js';
import { swr } from './query.js';
import { flushQueue, listQueue } from './queue.js';

export interface DeviceInfo {
  id: string;
  name: string;
  scope: string;
}

export const session = $state({
  paired: null as boolean | null,
  device: null as DeviceInfo | null,
  mode: 'mirror' as 'mirror' | 'live',
  lastSync: null as string | null,
  savedAt: null as number | null,
  tokenError: false,
  offline: typeof navigator === 'undefined' ? false : !navigator.onLine,
  pending: 0,
  update: null as (() => void) | null,
});

export const readonly = (): boolean => session.mode === 'mirror';

export const refreshSession = async (): Promise<void> => {
  session.paired = (await getToken()) !== null;
  if (!session.paired) return;
  await swr<{ ok: true; device: DeviceInfo }>(
    'me',
    () => request('/api/me'),
    (s) => {
      if (s.data) session.device = s.data.device;
      if (s.error) {
        session.tokenError = s.error.kind === 'auth';
        session.offline = s.error.kind === 'network' ? true : session.offline;
      } else if (!s.loading) {
        session.tokenError = false;
        session.offline = false;
      }
    },
  );
  await swr<{ ok: true; mode: 'mirror' | 'live'; lastSync: string | null }>(
    'status',
    () => request('/api/status'),
    (s) => {
      if (s.data) {
        session.mode = s.data.mode;
        session.lastSync = s.data.lastSync;
        session.savedAt = s.savedAt;
      }
    },
  );
  session.pending = (await listQueue()).length;
};

export const pairWithCode = async (code: string): Promise<void> => {
  const res = await request<{ ok: true; token: string }>('/api/pair/redeem', {
    method: 'POST',
    body: { code },
    auth: false,
  });
  await setToken(res.token);
  await refreshSession();
};

export const unpair = async (): Promise<void> => {
  await clearToken();
  session.paired = false;
  session.device = null;
  session.tokenError = false;
};

export const flushPending = async (): Promise<void> => {
  if (session.mode === 'mirror' || session.offline) return;
  const r = await flushQueue();
  session.pending = r.pending;
};

export const watchConnection = (): void => {
  addEventListener('online', () => {
    session.offline = false;
    void refreshSession().then(flushPending);
  });
  addEventListener('offline', () => {
    session.offline = true;
  });
};

export const isAuthError = (e: unknown): boolean => e instanceof ApiError && e.kind === 'auth';
