import type { Hono } from 'hono';
import { z } from 'zod';
import { newToken, requireScope, sha256Hex } from './auth.js';
import { err } from './errors.js';
import { getFail, isBlocked, MAX_REDEEM_FAILS, recordFailure, retryAfterSeconds } from './limits.js';
import type { AppEnv, Clock } from './types.js';

const CODE_TTL_MS = 10 * 60_000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const newCode = (): string =>
  [...crypto.getRandomValues(new Uint8Array(8))].map((b) => ALPHABET[b % ALPHABET.length]).join('');

const pairSchema = z.object({
  name: z.string().trim().min(1).max(40),
  scope: z.enum(['app', 'mcp', 'cli', 'admin', 'reading']),
});
const redeemSchema = z.object({ code: z.string().min(6).max(20) });

const json = async (c: { req: { json(): Promise<unknown> } }): Promise<unknown> => {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
};

export const deviceRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  app.post('/api/devices/pair', requireScope('admin', 'app'), async (c) => {
    const body = pairSchema.safeParse(await json(c));
    if (!body.success) return c.json(err('validation', 'invalid pairing request'), 400);
    if (c.get('scope') !== 'admin' && body.data.scope !== 'app')
      return c.json(err('auth', 'admin scope required for this scope'), 403);
    const t = now();
    const code = newCode();
    const expiresAt = new Date(t + CODE_TTL_MS).toISOString();
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM pairing_codes WHERE expires_at < ?').bind(new Date(t).toISOString()),
      c.env.DB.prepare('INSERT INTO pairing_codes (code_hash, scope, name, expires_at) VALUES (?, ?, ?, ?)').bind(
        await sha256Hex(code),
        body.data.scope,
        body.data.name,
        expiresAt,
      ),
    ]);
    return c.json({ ok: true, code, expiresAt }, 201);
  });

  app.post('/api/pair/redeem', async (c) => {
    const db = c.env.DB;
    const key = `redeem:${c.req.header('cf-connecting-ip') ?? 'unknown'}`;
    const t = now();
    const fail = await getFail(db, key);
    if (isBlocked(fail, t, MAX_REDEEM_FAILS)) {
      c.header('Retry-After', String(retryAfterSeconds(fail, t)));
      return c.json(err('rate_limited', 'too many attempts'), 429);
    }
    const body = redeemSchema.safeParse(await json(c));
    if (!body.success) {
      await recordFailure(db, key, t, fail);
      return c.json(err('validation', 'invalid code'), 400);
    }
    const iso = new Date(t).toISOString();
    const hash = await sha256Hex(body.data.code.toUpperCase().replace(/[\s-]/g, ''));
    const token = newToken();
    const id = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          "INSERT INTO devices (id, name, scope, area, token_hash, created_at) SELECT ?, name, iif(scope = 'reading', 'mcp', scope), iif(scope = 'reading', 'reading', NULL), ?, ? FROM pairing_codes WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?",
        )
        .bind(id, await sha256Hex(token), iso, hash, iso),
      db
        .prepare(
          'UPDATE pairing_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND EXISTS (SELECT 1 FROM devices WHERE id = ?)',
        )
        .bind(iso, hash, id),
    ]);
    const dev = await db
      .prepare('SELECT coalesce(area, scope) AS scope FROM devices WHERE id = ?')
      .bind(id)
      .first<{ scope: string }>();
    if (!dev) {
      await recordFailure(db, key, t, fail);
      return c.json(err('auth', 'invalid or expired code'), 401);
    }
    await db
      .prepare("INSERT INTO audit_log (at, device_id, action, entity, entity_id) VALUES (?, ?, 'insert', 'device', ?)")
      .bind(iso, id, id)
      .run();
    return c.json({ ok: true, deviceId: id, scope: dev.scope, token }, 201);
  });

  app.get('/api/devices', requireScope('admin'), async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT id, name, coalesce(area, scope) AS scope, created_at AS createdAt, last_seen_at AS lastSeenAt, revoked_at AS revokedAt FROM devices ORDER BY created_at, id',
    ).all();
    return c.json({ ok: true, items: results });
  });

  app.delete('/api/devices/:id', requireScope('admin'), async (c) => {
    const id = c.req.param('id');
    if (id === c.get('deviceId')) return c.json(err('conflict', 'cannot revoke the current device'), 409);
    const dev = await c.env.DB.prepare('SELECT revoked_at FROM devices WHERE id = ?')
      .bind(id)
      .first<{ revoked_at: string | null }>();
    if (!dev) return c.json(err('not_found', 'device not found'), 404);
    if (!dev.revoked_at) {
      const iso = new Date(now()).toISOString();
      await c.env.DB.batch([
        c.env.DB.prepare('UPDATE devices SET revoked_at = ? WHERE id = ?').bind(iso, id),
        c.env.DB.prepare(
          "INSERT INTO audit_log (at, device_id, action, entity, entity_id) VALUES (?, ?, 'delete', 'device', ?)",
        ).bind(iso, c.get('deviceId'), id),
      ]);
    }
    return c.json({ ok: true });
  });
};
