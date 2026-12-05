import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearToken, getToken, resetTokenCache } from '../src/lib/api.js';
import { pairWithCode, refreshSession, session, unpair } from '../src/lib/session.svelte.js';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const server = (online: { value: boolean }) =>
  vi.fn(async (url: string, init?: RequestInit) => {
    if (!online.value) throw new TypeError('offline');
    const path = String(url);
    if (path === '/api/pair/redeem')
      return json(201, { ok: true, deviceId: 'd1', scope: 'app', token: 'ag2_ficticio' });
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    if (auth !== 'Bearer ag2_ficticio') return json(401, { error: { code: 'auth', message: 'no' } });
    if (path === '/api/me') return json(200, { ok: true, device: { id: 'd1', name: 'Celular', scope: 'app' } });
    if (path === '/api/status') return json(200, { ok: true, mode: 'mirror', lastSync: '2026-12-05T09:00:00.000Z' });
    return json(404, { error: { code: 'not_found', message: 'x' } });
  });

beforeEach(async () => {
  await clearToken();
  session.paired = null;
  session.device = null;
  session.offline = false;
  session.tokenError = false;
  session.savedAt = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pareamento, offline e cache', () => {
  it('pareia, guarda o token e mostra o estado do servidor', async () => {
    const online = { value: true };
    vi.stubGlobal('fetch', server(online));
    await refreshSession();
    expect(session.paired).toBe(false);
    await pairWithCode('ABCD2345');
    expect(await getToken()).toBe('ag2_ficticio');
    expect(session).toMatchObject({ paired: true, mode: 'mirror', offline: false, tokenError: false });
    expect(session.device?.name).toBe('Celular');
  });

  it('sem rede, o app abre com o dado salvo e marca offline', async () => {
    const online = { value: true };
    vi.stubGlobal('fetch', server(online));
    await pairWithCode('ABCD2345');
    const saved = session.savedAt;
    expect(saved).not.toBeNull();

    online.value = false;
    resetTokenCache();
    session.device = null;
    session.lastSync = null;
    await refreshSession();
    expect(session.paired).toBe(true);
    expect(session.offline).toBe(true);
    expect((session as { device: { name: string } | null }).device?.name).toBe('Celular');
    expect(session.lastSync).toBe('2026-12-05T09:00:00.000Z');
    expect(session.savedAt).toBe(saved);
  });

  it('token revogado marca o erro de token sem apagar o aparelho', async () => {
    const online = { value: true };
    vi.stubGlobal('fetch', server(online));
    await pairWithCode('ABCD2345');
    const f = vi.fn(async () => json(401, { error: { code: 'auth', message: 'revoked' } }));
    vi.stubGlobal('fetch', f);
    await refreshSession();
    expect(session.tokenError).toBe(true);
    expect(await getToken()).toBe('ag2_ficticio');
    await unpair();
    expect(await getToken()).toBeNull();
    expect(session.paired).toBe(false);
  });

  it('código inválido não grava token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(401, { error: { code: 'auth', message: 'invalid or expired code' } })),
    );
    await expect(pairWithCode('ZZZZZZZZ')).rejects.toMatchObject({ kind: 'auth' });
    expect(await getToken()).toBeNull();
  });
});
