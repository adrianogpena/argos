import { type Expense, expenseRecord, UNCAT } from '@argos/core/money';
import type { Hono } from 'hono';
import { z } from 'zod';
import { requireScope } from './auth.js';
import { err } from './errors.js';
import { EXPENSE_COLS, type ExpenseRow, toExpense } from './rows.js';
import { confirmDecisions, decisionsSchema } from './tools.js';
import type { AppEnv, Clock } from './types.js';
import { audit, classification, ensureCategory, requireLive, upsertRule } from './write.js';

const WRITERS = ['app', 'admin'];

const createSchema = z.object({
  date: z.string(),
  amountCents: z.number().int().positive(),
  category: z.string().min(1),
  note: z.string().max(120).optional(),
  need: z.enum(['essential', 'flexible', '']).optional(),
  label: z.string().max(60).optional(),
});

const patchSchema = z.object({
  rev: z.number().int().min(1),
  date: z.string().optional(),
  amountCents: z.number().int().positive().optional(),
  category: z.string().min(1).optional(),
  note: z.string().max(120).optional(),
  need: z.enum(['essential', 'flexible', '']).optional(),
  label: z.string().max(60).optional(),
  confirm: z.boolean().optional(),
});

const ruleSchema = z.object({
  rev: z.number().int().min(0),
  category: z.string().min(1).nullable(),
  need: z.enum(['essential', 'flexible', '']).default(''),
  note: z.string().max(60).nullable().default(null),
  tag: z.string().max(30).nullable().default(null),
  skip: z.boolean().default(false),
});

const body = async (c: { req: { json(): Promise<unknown> } }): Promise<unknown> => {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
};

const ROW = `SELECT ${EXPENSE_COLS}, rev FROM expenses WHERE id = ?`;

export const expenseWriteRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  app.use('/api/expenses', async (c, next) => (c.req.method === 'POST' ? requireScope(...WRITERS)(c, next) : next()));
  app.use('/api/expenses/:id', async (c, next) =>
    c.req.method === 'GET' ? next() : requireScope(...WRITERS)(c, next),
  );
  app.use('/api/expenses/apply-rule', async (c, next) => requireScope(...WRITERS)(c, next));
  app.use('/api/rules/:key', async (c, next) => requireScope(...WRITERS)(c, next));

  app.post('/api/expenses', requireLive, async (c) => {
    const p = createSchema.safeParse(await body(c));
    if (!p.success) return c.json(err('validation', 'invalid expense'), 400);
    const id = crypto.randomUUID();
    const made = expenseRecord({ id, ...p.data, source: 'manual' });
    if (!made.ok || made.rec.category === UNCAT) return c.json(err('validation', 'invalid expense'), 400);
    const e = made.rec;
    const at = new Date(now()).toISOString();
    const db = c.env.DB;
    await db.batch([
      ensureCategory(db, e.category),
      db
        .prepare(
          "INSERT INTO expenses (id, date, amount_cents, category, label, need, note, source, auto, rev, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 0, 1, ?, ?)",
        )
        .bind(id, e.date, e.amountCents, e.category, e.label ?? null, e.need, e.note || null, at, at),
      audit(db, at, c.get('deviceId'), 'insert', 'expense', id, null, e),
    ]);
    return c.json({ ok: true, id, rev: 1 }, 201);
  });

  app.patch('/api/expenses/:id', requireLive, async (c) => {
    const p = patchSchema.safeParse(await body(c));
    if (!p.success) return c.json(err('validation', 'invalid patch'), 400);
    const db = c.env.DB;
    const id = c.req.param('id');
    const row = await db.prepare(ROW).bind(id).first<ExpenseRow & { rev: number }>();
    if (!row) return c.json(err('not_found', 'expense not found'), 404);
    if (row.rev !== p.data.rev) return c.json({ ...err('rev', 'expense changed; reload'), current: row.rev }, 409);
    const before = toExpense(row);
    const { rev: _r, confirm, ...fields } = p.data;
    const made = expenseRecord({ ...before, ...fields, auto: confirm ? false : before.auto });
    if (!made.ok || made.rec.category === UNCAT) return c.json(err('validation', 'invalid expense'), 400);
    const e: Expense = made.rec;
    const at = new Date(now()).toISOString();
    await db.batch([
      ensureCategory(db, e.category),
      db
        .prepare(
          'UPDATE expenses SET date = ?, amount_cents = ?, category = ?, label = ?, need = ?, note = ?, auto = ?, motivo = ?, rev = rev + 1, updated_at = ? WHERE id = ?',
        )
        .bind(
          e.date,
          e.amountCents,
          e.category,
          e.label ?? null,
          e.need,
          e.note || null,
          e.auto ? 1 : 0,
          e.auto ? (e.motivo ?? null) : null,
          at,
          id,
        ),
      audit(
        db,
        at,
        c.get('deviceId'),
        'update',
        'expense',
        id,
        { ...classification(before), date: before.date, amountCents: before.amountCents },
        { ...classification(e), date: e.date, amountCents: e.amountCents },
      ),
    ]);
    return c.json({ ok: true, id, rev: row.rev + 1 });
  });

  app.post('/api/expenses/apply-rule', async (c) => {
    const p = z.object({ decisions: decisionsSchema, dryRun: z.boolean().default(true) }).safeParse(await body(c));
    if (!p.success) return c.json(err('validation', 'invalid decisions'), 400);
    try {
      const r = await confirmDecisions(
        { db: c.env.DB, now, deviceId: c.get('deviceId') },
        p.data.decisions,
        !p.data.dryRun,
      );
      return c.json({ ok: true, ...r });
    } catch (e) {
      const m = e instanceof Error ? e.message : 'failed';
      const code = m.split(':')[0] ?? 'failed';
      if (code === 'mirror_readonly') return c.json(err(code, m), 409);
      if (code === 'limit') return c.json(err(code, m), 413);
      return c.json(err('validation', m), 400);
    }
  });

  app.post('/api/expenses/:id/confirm', requireLive, async (c) => {
    const p = z.object({ rev: z.number().int().min(1) }).safeParse(await body(c));
    if (!p.success) return c.json(err('validation', 'rev required'), 400);
    const db = c.env.DB;
    const id = c.req.param('id');
    const row = await db.prepare(ROW).bind(id).first<ExpenseRow & { rev: number }>();
    if (!row) return c.json(err('not_found', 'expense not found'), 404);
    if (row.rev !== p.data.rev) return c.json({ ...err('rev', 'expense changed; reload'), current: row.rev }, 409);
    const before = toExpense(row);
    if (!before.category || before.category === UNCAT)
      return c.json(err('validation', 'classify the expense before confirming'), 400);
    const at = new Date(now()).toISOString();
    await db.batch([
      db
        .prepare('UPDATE expenses SET auto = 0, motivo = NULL, rev = rev + 1, updated_at = ? WHERE id = ?')
        .bind(at, id),
      audit(db, at, c.get('deviceId'), 'update', 'expense', id, classification(before), {
        ...classification(before),
        auto: false,
        motivo: null,
      }),
    ]);
    return c.json({ ok: true, id, rev: row.rev + 1 });
  });

  app.patch('/api/income/:id', requireScope(...WRITERS), requireLive, async (c) => {
    const p = z
      .object({
        rev: z.number().int().min(1),
        kind: z.enum(['salary', 'coverflex', 'transfer', 'refund', 'tax', 'interest', 'other']).optional(),
        note: z.string().max(120).optional(),
        skip: z.boolean().optional(),
      })
      .safeParse(await body(c));
    if (!p.success) return c.json(err('validation', 'invalid income patch'), 400);
    const db = c.env.DB;
    const id = c.req.param('id');
    const row = await db
      .prepare('SELECT kind, note, skip, rev FROM income WHERE id = ?')
      .bind(id)
      .first<{ kind: string; note: string | null; skip: number; rev: number }>();
    if (!row) return c.json(err('not_found', 'income not found'), 404);
    if (row.rev !== p.data.rev) return c.json({ ...err('rev', 'income changed; reload'), current: row.rev }, 409);
    const next = {
      kind: p.data.kind ?? row.kind,
      note: p.data.note ?? row.note,
      skip: p.data.skip ?? row.skip === 1,
    };
    const at = new Date(now()).toISOString();
    await db.batch([
      db
        .prepare('UPDATE income SET kind = ?, note = ?, skip = ?, rev = rev + 1, updated_at = ? WHERE id = ?')
        .bind(next.kind, next.note, next.skip ? 1 : 0, at, id),
      audit(
        db,
        at,
        c.get('deviceId'),
        'update',
        'income',
        id,
        { kind: row.kind, note: row.note, skip: row.skip === 1 },
        next,
      ),
    ]);
    return c.json({ ok: true, id, rev: row.rev + 1 });
  });

  app.delete('/api/expenses/:id', requireLive, async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const row = await db.prepare(ROW).bind(id).first<ExpenseRow & { rev: number }>();
    if (!row) return c.json(err('not_found', 'expense not found'), 404);
    if (row.rev !== Number(c.req.query('rev')))
      return c.json({ ...err('rev', 'expense changed; reload'), current: row.rev }, 409);
    const at = new Date(now()).toISOString();
    await db.batch([
      db.prepare('DELETE FROM expenses WHERE id = ?').bind(id),
      audit(db, at, c.get('deviceId'), 'delete', 'expense', id, toExpense(row), null),
    ]);
    return c.json({ ok: true });
  });

  app.put('/api/rules/:key', requireLive, async (c) => {
    const p = ruleSchema.safeParse(await body(c));
    if (!p.success) return c.json(err('validation', 'invalid rule'), 400);
    const db = c.env.DB;
    const key = c.req.param('key');
    const cur = await db.prepare('SELECT rev FROM expense_rules WHERE key = ?').bind(key).first<{ rev: number }>();
    if ((cur?.rev ?? 0) !== p.data.rev)
      return c.json({ ...err('rev', 'rule changed; reload'), current: cur?.rev ?? 0 }, 409);
    const at = new Date(now()).toISOString();
    const stmts = [
      ...(p.data.category ? [ensureCategory(db, p.data.category)] : []),
      upsertRule(db, at, {
        id: key,
        ...(p.data.category ? { category: p.data.category } : {}),
        need: p.data.need,
        ...(p.data.note ? { label: p.data.note } : {}),
        ...(p.data.tag ? { tag: p.data.tag } : {}),
        skip: p.data.skip,
      }),
      audit(db, at, c.get('deviceId'), cur ? 'update' : 'insert', 'expense_rule', key, null, p.data),
    ];
    await db.batch(stmts);
    return c.json({ ok: true, key, rev: (cur?.rev ?? 0) + 1 });
  });
};
