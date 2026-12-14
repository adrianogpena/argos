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
import { moduleRoutes } from './modules.js';
import { auditRoutes, observe } from './observe.js';
import { openBankingRoutes } from './open-banking.js';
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

  systemRoutes(app, now);
  auditRoutes(app);
  expenseRoutes(app);
  expenseWriteRoutes(app, now);
  bankRoutes(app, now);
  openBankingRoutes(app, now);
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
