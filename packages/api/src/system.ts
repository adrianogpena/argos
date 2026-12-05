import type { Hono } from 'hono';
import { requireScope } from './auth.js';
import type { D1 } from './d1.js';
import { err } from './errors.js';
import type { AppEnv } from './types.js';

const PRIVATE_TABLES = ['devices', 'pairing_codes', 'auth_failures', 'd1_migrations'];
const EXPORT_MAX = 1000;

const exportTables = async (db: AppEnv['Bindings']['DB']): Promise<string[]> => {
  const { results } = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name",
    )
    .all<{ name: string }>();
  return results.map((r) => r.name).filter((n) => !PRIVATE_TABLES.includes(n));
};

export const loadStatus = async (db: D1) => {
  const { results } = await db.prepare('SELECT key, value FROM app_meta').all<{ key: string; value: string }>();
  const meta = Object.fromEntries(results.map((r) => [r.key, r.value]));
  const last = await db
    .prepare('SELECT finished_at AS finishedAt FROM sync_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1')
    .first<{ finishedAt: string }>();
  const { mode, ...feeds } = meta;
  return { mode: mode ?? 'mirror', lastSync: last?.finishedAt ?? null, meta: feeds };
};

export const systemRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/me', async (c) => {
    const d = await c.env.DB.prepare('SELECT id, name, scope FROM devices WHERE id = ?')
      .bind(c.get('deviceId'))
      .first();
    return c.json({ ok: true, device: d });
  });

  app.get('/api/status', async (c) => c.json({ ok: true, ...(await loadStatus(c.env.DB)) }));

  app.get('/api/export', requireScope('admin', 'cli'), async (c) => {
    const db = c.env.DB;
    const tables = await exportTables(db);
    const table = c.req.query('table');
    if (!table) {
      const counts = [];
      for (const name of tables) {
        const r = await db.prepare(`SELECT count(*) AS n FROM "${name}"`).first<{ n: number }>();
        counts.push({ name, rows: r?.n ?? 0 });
      }
      return c.json({ ok: true, tables: counts });
    }
    if (!tables.includes(table)) return c.json(err('validation', 'unknown table'), 400);
    const after = Number(c.req.query('after') ?? 0);
    const limit = Math.min(Number(c.req.query('limit') ?? 500) || 500, EXPORT_MAX);
    if (!Number.isInteger(after) || after < 0) return c.json(err('validation', 'invalid after'), 400);
    const { results } = await db
      .prepare(`SELECT rowid AS _rowid, * FROM "${table}" WHERE rowid > ? ORDER BY rowid LIMIT ?`)
      .bind(after, limit)
      .all<Record<string, unknown> & { _rowid: number }>();
    const next = results.length === limit ? (results[results.length - 1] as { _rowid: number })._rowid : null;
    return c.json({ ok: true, table, items: results.map(({ _rowid, ...row }) => row), next });
  });
};
