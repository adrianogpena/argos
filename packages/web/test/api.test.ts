import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, clearToken, messageFor, request, setToken } from '../src/lib/api.js';

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

beforeEach(async () => {
  await clearToken();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('request', () => {
  it('sem token falha como auth sem chamar a rede', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    await expect(request('/api/me')).rejects.toMatchObject({ kind: 'auth' });
    expect(f).not.toHaveBeenCalled();
  });

  it('envia o token como Bearer e devolve o JSON', async () => {
    await setToken('ag2_ficticio');
    const f = vi.fn(async () => reply(200, { ok: true }));
    vi.stubGlobal('fetch', f);
    await expect(request('/api/me')).resolves.toEqual({ ok: true });
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ag2_ficticio');
  });

  it('auth: false não envia Authorization', async () => {
    const f = vi.fn(async () => reply(201, { ok: true }));
    vi.stubGlobal('fetch', f);
    await request('/api/pair/redeem', { method: 'POST', body: { code: 'ABC' }, auth: false });
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it.each([
    [401, { error: { code: 'auth', message: 'x' } }, 'auth'],
    [403, { error: { code: 'auth', message: 'x' } }, 'auth'],
    [404, { error: { code: 'not_found', message: 'x' } }, 'not_found'],
    [409, { error: { code: 'mirror_readonly', message: 'x' } }, 'mirror_readonly'],
    [409, { error: { code: 'conflict', message: 'x' } }, 'conflict'],
    [400, { error: { code: 'validation', message: 'x' } }, 'validation'],
    [413, { error: { code: 'limit', message: 'x' } }, 'limit'],
    [500, { error: { code: 'internal', message: 'x' } }, 'server'],
  ])('status %i vira kind %s', async (status, body, kind) => {
    await setToken('t');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(status, body)),
    );
    await expect(request('/api/x')).rejects.toMatchObject({ kind, status });
  });

  it('429 guarda o Retry-After', async () => {
    await setToken('t');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(429, { error: { code: 'rate_limited', message: 'x' } }, { 'Retry-After': '900' })),
    );
    await expect(request('/api/x')).rejects.toMatchObject({ kind: 'rate_limited', retryAfter: 900 });
  });

  it('falha de rede vira kind network', async () => {
    await setToken('t');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    );
    await expect(request('/api/x')).rejects.toMatchObject({ kind: 'network' });
  });

  it('resposta sem JSON em erro ainda gera ApiError', async () => {
    await setToken('t');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>', { status: 502 })),
    );
    await expect(request('/api/x')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('messageFor', () => {
  it('traduz os tipos para português', () => {
    expect(messageFor(new ApiError('network', 0, 'x'))).toContain('Sem conexão');
    expect(messageFor(new ApiError('rate_limited', 429, 'x', 900))).toContain('15 min');
    expect(messageFor(new ApiError('mirror_readonly', 409, 'x'))).toContain('somente leitura');
    expect(messageFor(new Error('x'))).toBe('Algo deu errado.');
  });
});
