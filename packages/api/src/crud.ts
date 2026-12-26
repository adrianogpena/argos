import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { requireScope } from './auth.js';
import { err } from './errors.js';
import type { AppEnv, Clock } from './types.js';
import { audit } from './write.js';

const WRITERS = ['app', 'admin'];

const isoDate = z.string().refine((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)), 'AAAA-MM-DD');
const text = (max: number) => z.string().max(max);
const opt = <T extends z.ZodType>(t: T) => t.nullable().optional();

type Entity = {
  path: string;
  table: string;
  audit: string;
  schema: z.ZodObject;
  cols: Record<string, string>;
  bool?: string[];
};

const ENTITIES: Entity[] = [
  {
    path: '/api/car/fuel',
    table: 'car_fuel',
    audit: 'car_fuel',
    schema: z.object({
      date: isoDate,
      odometerKm: z.number().int().min(0),
      liters: z.number().gt(0).lt(1000),
      totalCents: z.number().int().min(0),
      full: z.boolean(),
      fuelLevelPct: opt(z.number().int().min(0).max(100)),
      station: opt(text(60)),
      note: opt(text(300)),
    }),
    cols: {
      date: 'date',
      odometerKm: 'odometer_km',
      liters: 'liters',
      totalCents: 'total_cents',
      full: 'full',
      fuelLevelPct: 'fuel_level_pct',
      station: 'station',
      note: 'note',
    },
    bool: ['full'],
  },
  {
    path: '/api/car/service',
    table: 'car_service',
    audit: 'car_service',
    schema: z.object({
      date: isoDate,
      odometerKm: z.number().int().min(0).default(0),
      kind: z.string().min(1).max(60),
      costCents: opt(z.number().int().min(0)),
      nextKm: opt(z.number().int().min(0)),
      nextDate: opt(isoDate),
      note: opt(text(300)),
    }),
    cols: {
      date: 'date',
      odometerKm: 'odometer_km',
      kind: 'kind',
      costCents: 'cost_cents',
      nextKm: 'next_km',
      nextDate: 'next_date',
      note: 'note',
    },
  },
  {
    path: '/api/car/status',
    table: 'car_status',
    audit: 'car_status',
    schema: z.object({
      date: isoDate,
      odometerKm: z.number().int().min(0),
      fuelLevelPct: opt(z.number().int().min(0).max(100)),
      dashRangeKm: opt(z.number().int().min(0)),
      dashAvgL100: opt(z.number().min(0).max(100)),
      note: opt(text(300)),
    }),
    cols: {
      date: 'date',
      odometerKm: 'odometer_km',
      fuelLevelPct: 'fuel_level_pct',
      dashRangeKm: 'dash_range_km',
      dashAvgL100: 'dash_avg_l100',
      note: 'note',
    },
  },
  {
    path: '/api/health/members',
    table: 'health_members',
    audit: 'health_member',
    schema: z.object({
      name: z.string().min(1).max(40),
      kind: z.enum(['human', 'pet']),
      species: opt(text(40)),
      sex: opt(text(20)),
      birth: opt(isoDate),
      notes: opt(text(300)),
    }),
    cols: { name: 'name', kind: 'kind', species: 'species', sex: 'sex', birth: 'birth', notes: 'notes' },
  },
  {
    path: '/api/reading/items',
    table: 'reading_items',
    audit: 'reading_item',
    schema: z.object({
      title: z.string().min(1).max(200),
      kind: z.enum(['manga', 'manhwa', 'manhua', 'novel']),
      status: z.enum(['reading', 'planning', 'completed', 'rereading', 'paused', 'dropped']),
      progress: z.number().int().min(0).max(100000).default(0),
      volumes: opt(z.number().int().min(0).max(10000)),
      totalChapters: opt(z.number().int().min(0).max(100000)),
      totalVolumes: opt(z.number().int().min(0).max(10000)),
      score: opt(z.number().int().min(0).max(100)),
      started: opt(isoDate),
      completed: opt(isoDate),
      url: opt(
        z
          .string()
          .max(300)
          .regex(/^https:\/\//, 'https'),
      ),
      notes: opt(text(300)),
    }),
    cols: {
      title: 'title',
      kind: 'kind',
      status: 'status',
      progress: 'progress',
      volumes: 'volumes',
      totalChapters: 'total_chapters',
      totalVolumes: 'total_volumes',
      score: 'score',
      started: 'started',
      completed: 'completed',
      url: 'url',
      notes: 'notes',
    },
  },
];

const body = async (c: Context): Promise<unknown> => {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
};

const dbValue = (v: unknown, isBool: boolean): unknown => (v === undefined ? null : isBool ? (v ? 1 : 0) : v);

const entityRoutes = (app: Hono<AppEnv>, now: Clock, e: Entity): void => {
  const create = e.schema;
  const patch = e.schema.partial().extend({ rev: z.number().int().min(1).optional() });
  const keys = Object.keys(e.cols);
  const colList = (k: string[]) => k.map((x) => `"${e.cols[x]}"`);
  const select = `SELECT id, rev, ${colList(keys).join(', ')} FROM ${e.table} WHERE id = ?`;
  const bool = new Set(e.bool ?? []);

  app.use(e.path, async (c, next) => (c.req.method === 'POST' ? requireScope(...WRITERS)(c, next) : next()));
  app.use(`${e.path}/:id`, async (c, next) => requireScope(...WRITERS)(c, next));

  app.post(e.path, async (c) => {
    const p = create.safeParse(await body(c));
    if (!p.success) return c.json(err('validation', `invalid ${e.audit}`), 400);
    const data = p.data as Record<string, unknown>;
    const id = crypto.randomUUID();
    const at = new Date(now()).toISOString();
    const db = c.env.DB;
    await db.batch([
      db
        .prepare(
          `INSERT INTO ${e.table} (id, ${colList(keys).join(', ')}, rev, updated_at) VALUES (?, ${keys.map(() => '?').join(', ')}, 1, ?)`,
        )
        .bind(id, ...keys.map((k) => dbValue(data[k], bool.has(k))), at),
      audit(db, at, c.get('deviceId'), 'insert', e.audit, id, null, data),
    ]);
    return c.json({ ok: true, id, rev: 1 }, 201);
  });

  app.patch(`${e.path}/:id`, async (c) => {
    const p = patch.safeParse(await body(c));
    if (!p.success) return c.json(err('validation', `invalid ${e.audit}`), 400);
    const db = c.env.DB;
    const id = c.req.param('id');
    const row = await db.prepare(select).bind(id).first<Record<string, unknown> & { rev: number }>();
    if (!row) return c.json(err('not_found', `${e.audit} not found`), 404);
    if (p.data.rev !== undefined && p.data.rev !== row.rev)
      return c.json({ ...err('rev', `${e.audit} changed; reload`), current: row.rev }, 409);
    const { rev: _rev, ...fields } = p.data as Record<string, unknown>;
    const set = keys.filter((k) => fields[k] !== undefined);
    if (!set.length) return c.json(err('validation', 'nothing to change'), 400);
    const merged = z
      .object(Object.fromEntries(keys.map((k) => [k, (e.schema.shape as Record<string, z.ZodType>)[k] as z.ZodType])))
      .safeParse({
        ...Object.fromEntries(
          keys.map((k) => [k, bool.has(k) ? row[e.cols[k] as string] === 1 : row[e.cols[k] as string]]),
        ),
        ...fields,
      });
    if (!merged.success) return c.json(err('validation', `invalid ${e.audit}`), 400);
    const at = new Date(now()).toISOString();
    await db.batch([
      db
        .prepare(
          `UPDATE ${e.table} SET ${colList(set)
            .map((x) => `${x} = ?`)
            .join(', ')}, rev = rev + 1, updated_at = ? WHERE id = ?`,
        )
        .bind(...set.map((k) => dbValue(fields[k], bool.has(k))), at, id),
      audit(
        db,
        at,
        c.get('deviceId'),
        'update',
        e.audit,
        id,
        Object.fromEntries(set.map((k) => [k, row[e.cols[k] as string]])),
        fields,
      ),
    ]);
    return c.json({ ok: true, id, rev: row.rev + 1 });
  });

  app.delete(`${e.path}/:id`, async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const row = await db.prepare(select).bind(id).first<Record<string, unknown> & { rev: number }>();
    if (!row) return c.json(err('not_found', `${e.audit} not found`), 404);
    if (row.rev !== Number(c.req.query('rev')))
      return c.json({ ...err('rev', `${e.audit} changed; reload`), current: row.rev }, 409);
    const at = new Date(now()).toISOString();
    await db.batch([
      db.prepare(`DELETE FROM ${e.table} WHERE id = ?`).bind(id),
      audit(db, at, c.get('deviceId'), 'delete', e.audit, id, row, null),
    ]);
    return c.json({ ok: true });
  });
};

const measureSchema = z.object({
  memberId: z.string().min(1),
  metric: z.enum(['weight', 'height']),
  value: z.number().gt(0).lt(1000),
  date: isoDate,
});

const PREF_KEYS = ['bus.setup', 'car.favorite', 'card.plan', 'car.vehicle'] as const;
const prefSchema = z.object({ rev: z.number().int().min(0), value: z.record(z.string(), z.unknown()) });

const nif = z.string().regex(/^\d{9}$/);
const merchantSchema = z.object({ name: opt(text(80)), category: opt(text(60)) });
const personSchema = z.object({ name: opt(text(80)) });

export const crudRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  for (const e of ENTITIES) entityRoutes(app, now, e);

  app.post('/api/car/prices', requireScope(...WRITERS), async (c) => {
    const p = z
      .object({ stationId: z.string().min(1).max(40), date: isoDate, priceMilli: z.number().int().min(1).max(10000) })
      .safeParse(await body(c));
    if (!p.success) return c.json(err('validation', 'invalid price'), 400);
    const at = new Date(now()).toISOString();
    await c.env.DB.prepare(
      "INSERT INTO car_prices (station_id, date, price_milli, seen_at, source) VALUES (?, ?, ?, ?, 'app') ON CONFLICT(station_id, date) DO UPDATE SET price_milli = excluded.price_milli, seen_at = excluded.seen_at",
    )
      .bind(p.data.stationId, p.data.date, p.data.priceMilli, at)
      .run();
    return c.json({ ok: true }, 201);
  });

  app.use('/api/health/measures', async (c, next) =>
    c.req.method === 'POST' ? requireScope(...WRITERS)(c, next) : next(),
  );
  app.use('/api/health/measures/:id', async (c, next) => requireScope(...WRITERS)(c, next));

  app.post('/api/health/measures', async (c) => {
    const p = measureSchema.safeParse(await body(c));
    if (!p.success) return c.json(err('validation', 'invalid measure'), 400);
    const db = c.env.DB;
    const m = p.data;
    if (!(await db.prepare('SELECT id FROM health_members WHERE id = ?').bind(m.memberId).first()))
      return c.json(err('not_found', 'member not found'), 404);
    const at = new Date(now()).toISOString();
    const id = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          'INSERT INTO health_measures (id, member_id, metric, value, date, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(member_id, metric, date) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
        )
        .bind(id, m.memberId, m.metric, m.value, m.date, at),
      audit(db, at, c.get('deviceId'), 'insert', 'health_measure', id, null, m),
    ]);
    return c.json({ ok: true }, 201);
  });

  app.delete('/api/health/measures/:id', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const row = await db.prepare('SELECT * FROM health_measures WHERE id = ?').bind(id).first();
    if (!row) return c.json(err('not_found', 'measure not found'), 404);
    const at = new Date(now()).toISOString();
    await db.batch([
      db.prepare('DELETE FROM health_measures WHERE id = ?').bind(id),
      audit(db, at, c.get('deviceId'), 'delete', 'health_measure', id, row, null),
    ]);
    return c.json({ ok: true });
  });

  app.get('/api/prefs/:key', async (c) => {
    const key = c.req.param('key');
    if (!(PREF_KEYS as readonly string[]).includes(key)) return c.json(err('not_found', 'unknown pref'), 404);
    const row = await c.env.DB.prepare('SELECT value, rev FROM prefs WHERE key = ?')
      .bind(key)
      .first<{ value: string; rev: number }>();
    c.header('cache-control', 'no-store');
    return c.json({ ok: true, key, value: row ? JSON.parse(row.value) : null, rev: row?.rev ?? 0 });
  });

  app.put('/api/prefs/:key', requireScope(...WRITERS), async (c) => {
    const key = c.req.param('key');
    if (!(PREF_KEYS as readonly string[]).includes(key)) return c.json(err('not_found', 'unknown pref'), 404);
    const p = prefSchema.safeParse(await body(c));
    if (!p.success) return c.json(err('validation', 'invalid pref'), 400);
    const json = JSON.stringify(p.data.value);
    if (json.length > 8000) return c.json(err('limit', 'pref over 8 KB'), 413);
    const db = c.env.DB;
    const cur = await db.prepare('SELECT rev FROM prefs WHERE key = ?').bind(key).first<{ rev: number }>();
    if ((cur?.rev ?? 0) !== p.data.rev)
      return c.json({ ...err('rev', 'pref changed; reload'), current: cur?.rev ?? 0 }, 409);
    const at = new Date(now()).toISOString();
    await db.batch([
      db
        .prepare(
          'INSERT INTO prefs (key, value, rev, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, rev = rev + 1, updated_at = excluded.updated_at',
        )
        .bind(key, json, at),
      audit(db, at, c.get('deviceId'), cur ? 'update' : 'insert', 'pref', key, null, p.data.value),
    ]);
    return c.json({ ok: true, key, rev: (cur?.rev ?? 0) + 1 });
  });

  for (const [path, table, schema, cols] of [
    ['merchants', 'merchants', merchantSchema, ['name', 'category']],
    ['people', 'people', personSchema, ['name']],
  ] as const) {
    app.put(`/api/${path}/:nif`, requireScope(...WRITERS), async (c) => {
      const key = nif.safeParse(c.req.param('nif'));
      const p = schema.safeParse(await body(c));
      if (!key.success || !p.success) return c.json(err('validation', `invalid ${path}`), 400);
      const data = p.data as Record<string, string | null | undefined>;
      const at = new Date(now()).toISOString();
      const db = c.env.DB;
      await db.batch([
        db
          .prepare(
            `INSERT INTO ${table} (nif, ${cols.join(', ')}, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?) ON CONFLICT(nif) DO UPDATE SET ${cols.map((x) => `${x} = excluded.${x}`).join(', ')}, updated_at = excluded.updated_at`,
          )
          .bind(key.data, ...cols.map((x) => data[x] ?? null), at),
        audit(db, at, c.get('deviceId'), 'update', table, key.data, null, data),
      ]);
      return c.json({ ok: true });
    });
    app.delete(`/api/${path}/:nif`, requireScope(...WRITERS), async (c) => {
      const key = nif.safeParse(c.req.param('nif'));
      if (!key.success) return c.json(err('validation', `invalid ${path}`), 400);
      const db = c.env.DB;
      const row = await db.prepare(`SELECT * FROM ${table} WHERE nif = ?`).bind(key.data).first();
      if (!row) return c.json(err('not_found', `${path} not found`), 404);
      const at = new Date(now()).toISOString();
      await db.batch([
        db.prepare(`DELETE FROM ${table} WHERE nif = ?`).bind(key.data),
        audit(db, at, c.get('deviceId'), 'delete', table, key.data, row, null),
      ]);
      return c.json({ ok: true });
    });
  }
};
