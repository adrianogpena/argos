import { Hono } from 'hono';
import { authenticate, newToken, requireScope, sameOrigin, sha256Hex } from './auth.js';
import { bankRoutes } from './bank.js';
import { crudRoutes } from './crud.js';
import { deviceRoutes } from './devices.js';
import { err } from './errors.js';
import { expenseWriteRoutes } from './expense-writes.js';
import { expenseRoutes } from './expenses.js';
import { faturaWriteRoutes } from './fatura-writes.js';
import { importRoutes } from './import.js';
import { mcpRoutes } from './mcp.js';
import { applyBatch, batchSchema, MirrorError } from './mirror.js';
import { moduleRoutes } from './modules.js';
import { auditRoutes, observe } from './observe.js';
import { reportRoutes } from './reports.js';
import { systemRoutes } from './system.js';
import { transportRoutes } from './transport.js';
import type { AppEnv, Clock } from './types.js';

export { sha256Hex };

export const createApp = (now: Clock = Date.now) => {
  const app = new Hono<AppEnv>();

  app.get('/api/ping', (c) => c.json({ ok: true }));

  app.use('/api/*', observe(now));
  app.use('/mcp', observe(now));
  app.use('/api/*', sameOrigin);
  app.use('/api/*', authenticate(now));

  app.post('/api/bootstrap', async (c) => {
    const db = c.env.DB;
    const any = await db.prepare('SELECT id FROM devices LIMIT 1').first();
    if (any) return c.json(err('conflict', 'already bootstrapped'), 409);
    const token = newToken();
    const id = crypto.randomUUID();
    await db
      .prepare('INSERT INTO devices (id, name, scope, token_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, 'admin', 'admin', await sha256Hex(token), new Date(now()).toISOString())
      .run();
    return c.json({ ok: true, deviceId: id, token }, 201);
  });

  app.use('/api/mirror/*', requireScope('admin'));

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

  systemRoutes(app, now);
  auditRoutes(app);
  expenseRoutes(app);
  expenseWriteRoutes(app, now);
  bankRoutes(app, now);
  importRoutes(app, now);
  reportRoutes(app, now);
  moduleRoutes(app);
  faturaWriteRoutes(app, now);
  crudRoutes(app, now);
  mcpRoutes(app, now);
  deviceRoutes(app, now);
  transportRoutes(app);

  return app;
};
