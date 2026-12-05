import type { Hono, MiddlewareHandler } from 'hono';
import { requireScope } from './auth.js';
import type { D1, Stmt } from './d1.js';
import { err } from './errors.js';
import type { AppEnv, Clock } from './types.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const AUDIT_RETENTION_DAYS = 90;
const PAGE_MAX = 200;

/** Gravação auditável: método de escrita em /api/*, aceita (2xx). O sync do espelho fica de fora (centenas de lotes). */
export const isAuditedWrite = (method: string, path: string, status: number): boolean =>
  path.startsWith('/api/') &&
  !path.startsWith('/api/mirror/') &&
  !READ_METHODS.has(method) &&
  status >= 200 &&
  status < 300;

export const statsStmt = (db: D1, day: string, status: number, write: boolean): Stmt =>
  db
    .prepare(
      `INSERT INTO daily_stats (day, requests, writes, errors4xx, errors5xx) VALUES (?, 1, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET requests = requests + 1, writes = writes + excluded.writes,
         errors4xx = errors4xx + excluded.errors4xx, errors5xx = errors5xx + excluded.errors5xx`,
    )
    .bind(day, write ? 1 : 0, status >= 400 && status < 500 ? 1 : 0, status >= 500 ? 1 : 0);

/**
 * Conta a requisição do dia e audita as gravações aceitas. Guarda só quem, método, caminho e status:
 * nunca corpo nem query string. Falha de gravação aqui nunca derruba a resposta.
 */
export const observe =
  (now: Clock): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    await next();
    try {
      const status = c.res.status;
      const t = new Date(now()).toISOString();
      if (status === 401) return;
      const write = isAuditedWrite(c.req.method, c.req.path, status);
      const stmts = [statsStmt(c.env.DB, t.slice(0, 10), status, write)];
      if (write)
        stmts.push(
          c.env.DB.prepare(
            'INSERT INTO write_audit (at, device_id, scope, method, path, status) VALUES (?, ?, ?, ?, ?, ?)',
          ).bind(t, c.get('deviceId') ?? null, c.get('scope') ?? null, c.req.method, maskPath(c.req.path), status),
        );
      await c.env.DB.batch(stmts);
    } catch {
      // observabilidade nunca derruba a resposta
    }
  };

/** Troca o identificador (NIF, chave) das rotas que o levam no caminho: o log guarda só o padrão. */
export const maskPath = (path: string): string =>
  path.replace(/^(\/api\/(?:merchants|people|prefs|rules)\/)[^/]+/, '$1:id');

export const auditRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/audit', requireScope('admin'), async (c) => {
    const limit = Math.min(Number(c.req.query('limit') ?? 50) || 50, PAGE_MAX);
    const before = c.req.query('before');
    if (before !== undefined && !/^\d+$/.test(before)) return c.json(err('validation', 'invalid before'), 400);
    const { results } = await c.env.DB.prepare(
      `SELECT id, at, device_id AS deviceId, scope, method, path, status FROM write_audit
       ${before === undefined ? '' : 'WHERE id < ?'} ORDER BY id DESC LIMIT ?`,
    )
      .bind(...(before === undefined ? [limit] : [Number(before), limit]))
      .all<{ id: number }>();
    const next = results.length === limit ? (results[results.length - 1] as { id: number }).id : null;
    return c.json({ ok: true, items: results, next });
  });
};

/** Apaga auditoria e contadores com mais de `days` dias (chamado pelo Cron). */
export const pruneObservability = async (db: D1, now: number, days = AUDIT_RETENTION_DAYS): Promise<void> => {
  const cut = new Date(now - days * 864e5).toISOString();
  await db.batch([
    db.prepare('DELETE FROM write_audit WHERE at < ?').bind(cut),
    db.prepare('DELETE FROM daily_stats WHERE day < ?').bind(cut.slice(0, 10)),
  ]);
};
