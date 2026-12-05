import type { Hono } from 'hono';
import { requireScope } from './auth.js';
import type { D1 } from './d1.js';
import { err } from './errors.js';
import type { AppEnv, Clock } from './types.js';

const PRIVATE_TABLES = ['devices', 'pairing_codes', 'auth_failures', 'd1_migrations'];
const EXPORT_MAX = 1000;

export const exportTables = async (db: AppEnv['Bindings']['DB']): Promise<string[]> => {
  const { results } = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name",
    )
    .all<{ name: string }>();
  return results.map((r) => r.name).filter((n) => !PRIVATE_TABLES.includes(n));
};

export const loadStatus = async (db: D1, now: number = Date.now()) => {
  const { results } = await db.prepare('SELECT key, value FROM app_meta').all<{ key: string; value: string }>();
  const meta = Object.fromEntries(results.map((r) => [r.key, r.value]));
  const last = await db
    .prepare('SELECT finished_at AS finishedAt FROM sync_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1')
    .first<{ finishedAt: string }>();
  const { mode, ...feeds } = meta;
  const day = new Date(now).toISOString().slice(0, 10);
  const stats = await db
    .prepare('SELECT requests, writes, errors4xx, errors5xx FROM daily_stats WHERE day = ?')
    .bind(day)
    .first<{ requests: number; writes: number; errors4xx: number; errors5xx: number }>();
  const jobs = await db
    .prepare('SELECT job, at, ok, note FROM job_runs ORDER BY job')
    .all<{ job: string; at: string; ok: number; note: string | null }>();
  return {
    mode: mode ?? 'mirror',
    lastSync: last?.finishedAt ?? null,
    meta: feeds,
    today: stats ?? { requests: 0, writes: 0, errors4xx: 0, errors5xx: 0 },
    day,
    jobs: jobs.results.map((j) => ({ job: j.job, at: j.at, ok: j.ok === 1, note: j.note })),
  };
};

export const systemRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  app.get('/api/me', async (c) => {
    const d = await c.env.DB.prepare('SELECT id, name, scope FROM devices WHERE id = ?')
      .bind(c.get('deviceId'))
      .first();
    return c.json({ ok: true, device: d });
  });

  app.get('/api/status', async (c) => c.json({ ok: true, ...(await loadStatus(c.env.DB, now())) }));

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
