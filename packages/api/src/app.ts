import { Hono } from 'hono';
import type { Env } from './d1.js';
import { applyBatch, batchSchema, MirrorError } from './mirror.js';

export const sha256Hex = async (s: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const MAX_FAILS = 8;
const WINDOW_MS = 15 * 60_000;

type Vars = { deviceId: string; scope: string };
const err = (code: string, message: string) => ({ error: { code, message } });

export const createApp = (now: () => number = Date.now) => {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>();

  app.get('/api/ping', (c) => c.json({ ok: true }));

  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/ping') return next();
    const db = c.env.DB;
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    const t = now();
    const fail = await db
      .prepare('SELECT window_start, count FROM auth_failures WHERE ip = ?')
      .bind(ip)
      .first<{ window_start: number; count: number }>();
    if (fail && t - fail.window_start < WINDOW_MS && fail.count >= MAX_FAILS)
      return c.json(err('rate_limited', 'too many attempts'), 429);
    const m = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '');
    const dev = m
      ? await db
          .prepare('SELECT id, scope FROM devices WHERE token_hash = ? AND revoked_at IS NULL')
          .bind(await sha256Hex(m[1] as string))
          .first<{ id: string; scope: string }>()
      : null;
    if (!dev) {
      const fresh = !fail || t - fail.window_start >= WINDOW_MS;
      await db
        .prepare(
          'INSERT INTO auth_failures (ip, window_start, count) VALUES (?, ?, 1) ON CONFLICT(ip) DO UPDATE SET window_start = ?, count = ?',
        )
        .bind(ip, t, fresh ? t : fail.window_start, fresh ? 1 : fail.count + 1)
        .run();
      return c.json(err('auth', 'invalid token'), 401);
    }
    c.set('deviceId', dev.id);
    c.set('scope', dev.scope);
    return next();
  });

  app.use('/api/mirror/*', async (c, next) => {
    if (c.get('scope') !== 'admin') return c.json(err('auth', 'admin scope required'), 403);
    return next();
  });

  app.post('/api/mirror/batch', async (c) => {
    const text = await c.req.text();
    if (text.length > 1_000_000) return c.json(err('limit', 'body over 1 MB'), 413);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return c.json(err('validation', 'invalid JSON'), 400);
    }
    const parsed = batchSchema.safeParse(body);
    if (!parsed.success) return c.json(err('validation', 'invalid batch'), 400);
    const mode = await c.env.DB.prepare("SELECT value FROM app_meta WHERE key = 'mode'").first<{ value: string }>();
    if (mode && mode.value !== 'mirror') return c.json(err('conflict', 'database is not in mirror mode'), 409);
    try {
      return c.json({ ok: true, ...(await applyBatch(c.env.DB, parsed.data, new Date(now()).toISOString())) });
    } catch (e) {
      if (e instanceof MirrorError) return c.json(err(e.code, e.message), e.code === 'limit' ? 413 : 400);
      return c.json(err('internal', 'mirror batch failed'), 500);
    }
  });

  app.get('/api/mirror/hashes', async (c) => {
    const collection = c.req.query('collection');
    if (!collection) return c.json(err('validation', 'collection required'), 400);
    const { results } = await c.env.DB.prepare(
      'SELECT legacy_id AS legacyId, src_hash AS srcHash FROM legacy_mirror WHERE collection = ?',
    )
      .bind(collection)
      .all();
    return c.json({ collection, items: results });
  });

  return app;
};
