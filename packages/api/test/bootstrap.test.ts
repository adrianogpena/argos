import { describe, expect, it } from 'vitest';
import { createApp, sha256Hex } from '../src/app.js';
import { d1, sqlite } from './d1.js';

const SECRET = 'segredo-ficticio';

const setup = () => {
  const d = sqlite();
  const app = createApp(() => Date.parse('2026-12-04T00:00:00.000Z'));
  const env = { DB: d1(d), BOOTSTRAP_TOKEN: SECRET };
  const post = (token: string | null, ip = '1.1.1.1') =>
    app.request(
      '/api/bootstrap',
      {
        method: 'POST',
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'cf-connecting-ip': ip },
      },
      env,
    );
  return { d, app, env, post };
};

describe('POST /api/bootstrap', () => {
  it('cria o primeiro aparelho admin e o token serve em /api/mirror', async () => {
    const { d, app, env, post } = setup();
    const res = await post(SECRET);
    expect(res.status).toBe(201);
    const { token } = (await res.json()) as { token: string };
    expect(token).toMatch(/^ag2_[0-9a-f]{64}$/);
    const row = d.prepare('SELECT scope, token_hash FROM devices').get() as { scope: string; token_hash: string };
    expect(row.scope).toBe('admin');
    expect(row.token_hash).toBe(await sha256Hex(token));
    const h = await app.request(
      '/api/mirror/hashes?collection=fuel',
      { headers: { authorization: `Bearer ${token}` } },
      env,
    );
    expect(h.status).toBe(200);
  });

  it('recusa segundo bootstrap', async () => {
    const { post } = setup();
    await post(SECRET);
    expect((await post(SECRET)).status).toBe(409);
  });

  it('recusa token errado ou ausente e bloqueia o IP após 8 falhas', async () => {
    const { d, post } = setup();
    expect((await post('errado')).status).toBe(401);
    expect((await post(null)).status).toBe(401);
    for (let i = 0; i < 6; i++) await post('errado');
    expect((await post(SECRET)).status).toBe(429);
    expect(d.prepare('SELECT count(*) AS n FROM devices').get()).toEqual({ n: 0 });
  });

  it('recusa quando BOOTSTRAP_TOKEN não está configurado', async () => {
    const { app, env } = setup();
    const res = await app.request(
      '/api/bootstrap',
      { method: 'POST', headers: { authorization: 'Bearer x' } },
      { ...env, BOOTSTRAP_TOKEN: undefined },
    );
    expect(res.status).toBe(401);
  });
});
