import type { MiddlewareHandler } from 'hono';
import { err } from './errors.js';
import { getFail, isBlocked, MAX_AUTH_FAILS, recordFailure, retryAfterSeconds } from './limits.js';
import type { AppEnv, Clock } from './types.js';

export const sha256Hex = async (s: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

export const newToken = (): string =>
  `ag2_${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

const SEEN_EVERY_MS = 3_600_000;
const OPEN_PATHS = new Set(['/api/ping', '/api/pair/redeem', '/api/bank/callback']);

/** Sem CORS: mesma origem. Um `Origin` diferente do próprio é recusado (defesa contra CSRF mesmo com Bearer). */
export const sameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.header('Cache-Control', 'no-store');
  const origin = c.req.header('origin');
  if (origin && origin !== new URL(c.req.url).origin) return c.json(err('forbidden_origin', 'origin not allowed'), 403);
  return next();
};

export const authenticate =
  (now: Clock): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (OPEN_PATHS.has(c.req.path)) return next();
    const db = c.env.DB;
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    const t = now();
    const fail = await getFail(db, ip);
    if (isBlocked(fail, t, MAX_AUTH_FAILS)) {
      c.header('Retry-After', String(retryAfterSeconds(fail, t)));
      return c.json(err('rate_limited', 'too many attempts'), 429);
    }
    const m = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '');
    if (c.req.path === '/api/bootstrap') {
      const secret = c.env.BOOTSTRAP_TOKEN;
      const ok = !!secret && !!m && (await sha256Hex(m[1] as string)) === (await sha256Hex(secret));
      if (!ok) {
        await recordFailure(db, ip, t, fail);
        return c.json(err('auth', 'invalid token'), 401);
      }
      return next();
    }
    const dev = m
      ? await db
          .prepare(
            'SELECT id, coalesce(area, scope) AS scope, last_seen_at FROM devices WHERE token_hash = ? AND revoked_at IS NULL',
          )
          .bind(await sha256Hex(m[1] as string))
          .first<{ id: string; scope: string; last_seen_at: string | null }>()
      : null;
    if (!dev) {
      await recordFailure(db, ip, t, fail);
      return c.json(err('auth', 'invalid token'), 401);
    }
    if (dev.scope === 'reading' && c.req.path !== '/mcp') return c.json(err('auth', 'reading scope: /mcp only'), 403);
    if (!dev.last_seen_at || t - Date.parse(dev.last_seen_at) >= SEEN_EVERY_MS)
      await db
        .prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?')
        .bind(new Date(t).toISOString(), dev.id)
        .run();
    c.set('deviceId', dev.id);
    c.set('scope', dev.scope);
    return next();
  };

export const requireScope =
  (...scopes: string[]): MiddlewareHandler<AppEnv> =>
  async (c, next) =>
    scopes.includes(c.get('scope')) ? next() : c.json(err('auth', `${scopes.join(' or ')} scope required`), 403);
