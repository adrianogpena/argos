import { createApp, sha256Hex } from '../src/app.js';
import { d1, sqlite } from './d1.js';

export const T0 = Date.parse('2026-12-04T00:00:00.000Z');

export const harness = () => {
  const d = sqlite();
  let clock = T0;
  const app = createApp(() => clock);
  const env = { DB: d1(d), BOOTSTRAP_TOKEN: 'segredo-ficticio' };
  const addDevice = async (scope: string, name = scope): Promise<{ id: string; token: string }> => {
    const token = `ag2_${scope}_${name}_${d.prepare('SELECT count(*) AS n FROM devices').get()?.n}`;
    const id = `dev-${scope}-${name}`;
    d.prepare('INSERT INTO devices (id, name, scope, token_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      name,
      scope,
      await sha256Hex(token),
      new Date(clock).toISOString(),
    );
    return { id, token };
  };
  const req = (
    path: string,
    init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string>; ip?: string } = {},
  ) =>
    app.request(
      path,
      {
        method: init.method ?? 'GET',
        headers: {
          ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
          'cf-connecting-ip': init.ip ?? '2.2.2.2',
          ...init.headers,
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      },
      env,
    );
  return { d, app, env, addDevice, req, advance: (ms: number) => (clock += ms) };
};
