import { consumption, monthlySpend, summary } from '@argos/core/car';
import { type ForecastStatement, type Mode, simulate, stampRatio } from '@argos/core/card';
import { type PriceLine, priceVolume } from '@argos/core/documents';
import { overview } from '@argos/core/health';
import { isMonth } from '@argos/core/money';
import type { Hono } from 'hono';
import type { D1 } from './d1.js';
import { err } from './errors.js';
import { monthParam, pageParams } from './page.js';
import { readingRoutes } from './reading.js';
import type { AppEnv } from './types.js';

const json = <T>(s: string | null): T | null => {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
};

export const all = async <T>(db: D1, sql: string, ...args: unknown[]): Promise<T[]> =>
  (
    await db
      .prepare(sql)
      .bind(...args)
      .all<T>()
  ).results;

const num = (v: string | undefined, def: number): number | null => {
  if (v === undefined) return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* ---------- Cartão ---------- */

export type StmtRow = {
  stmt: string;
  n: number | null;
  period_from: string | null;
  period_to: string | null;
  prev_issue: string | null;
  issue: string | null;
  pay_date: string | null;
  option_pct_bp: number | null;
  tan_bp: number | null;
  limit_cents: number | null;
  total_due_cents: number | null;
  min_due_cents: number | null;
  prev_balance_cents: number | null;
  credits_cents: number | null;
  debits_cents: number | null;
  balance_cents: number | null;
  paid: string | null;
  paid_fractioned: string | null;
  debt_detail: string | null;
  next: string | null;
  plans: string | null;
  n_lines: number | null;
  check_result: string | null;
  status: string | null;
  validated_at: string | null;
  file: string | null;
  note: string | null;
};

export const STMT_COLS =
  'stmt, n, period_from, period_to, prev_issue, issue, pay_date, option_pct_bp, tan_bp, limit_cents, total_due_cents, min_due_cents, prev_balance_cents, credits_cents, debits_cents, balance_cents, paid, paid_fractioned, debt_detail, next, plans, n_lines, check_result, status, validated_at, file, note';

export const toStatement = (r: StmtRow) => ({
  stmt: r.stmt,
  n: r.n,
  from: r.period_from,
  to: r.period_to,
  prevIssue: r.prev_issue,
  issue: r.issue,
  payDate: r.pay_date,
  optionPctBp: r.option_pct_bp,
  tanBp: r.tan_bp,
  limitCents: r.limit_cents,
  totalDueCents: r.total_due_cents,
  minDueCents: r.min_due_cents,
  prevBalanceCents: r.prev_balance_cents,
  creditsCents: r.credits_cents,
  debitsCents: r.debits_cents,
  balanceCents: r.balance_cents,
  paid: json(r.paid),
  paidFractioned: json(r.paid_fractioned),
  debtDetail: json(r.debt_detail),
  next: json(r.next),
  plans: json<unknown[]>(r.plans) ?? [],
  nLines: r.n_lines,
  check: r.check_result,
  status: r.status,
  validatedAt: r.validated_at,
  file: r.file,
  note: r.note,
});

export const forecastInput = (r: StmtRow): ForecastStatement => ({
  stmt: r.stmt,
  balanceCents: r.balance_cents ?? 0,
  ...(r.prev_balance_cents != null ? { prevBalanceCents: r.prev_balance_cents } : {}),
  ...(r.debits_cents != null ? { debitsCents: r.debits_cents } : {}),
  ...(r.credits_cents != null ? { creditsCents: r.credits_cents } : {}),
  ...(r.option_pct_bp != null ? { optionPctBp: r.option_pct_bp } : {}),
  ...(r.tan_bp != null ? { tanBp: r.tan_bp } : {}),
  ...(r.pay_date ? { payDate: r.pay_date } : {}),
  ...(r.min_due_cents != null ? { minDueCents: r.min_due_cents } : {}),
  next: json(r.next),
  paid: json(r.paid),
  paidFractioned: json(r.paid_fractioned),
});

const cardRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/card/statements', async (c) => {
    const rows = await all<StmtRow>(c.env.DB, `SELECT ${STMT_COLS} FROM card_statements ORDER BY stmt DESC`);
    return c.json({ ok: true, items: rows.map(toStatement) });
  });

  app.get('/api/card/statements/:stmt', async (c) => {
    const stmt = c.req.param('stmt');
    const row = await c.env.DB.prepare(`SELECT ${STMT_COLS} FROM card_statements WHERE stmt = ?`)
      .bind(stmt)
      .first<StmtRow>();
    if (!row) return c.json(err('not_found', 'statement not found'), 404);
    const lines = await all<Record<string, unknown>>(
      c.env.DB,
      'SELECT id, seq, date, value_date AS valueDate, description AS desc, amount_cents AS amountCents, credit, kind FROM card_lines WHERE stmt = ? ORDER BY seq, id',
      stmt,
    );
    return c.json({ ok: true, statement: toStatement(row), lines });
  });

  app.get('/api/card/forecast', async (c) => {
    const modeQ = c.req.query('mode') ?? 'percent';
    const extra = num(c.req.query('extra'), 0);
    const bonus = num(c.req.query('bonus'), 0);
    const spend = num(c.req.query('newSpend'), 0);
    if ((modeQ !== 'percent' && modeQ !== 'min') || extra === null || bonus === null || spend === null)
      return c.json(err('validation', 'invalid query'), 400);
    if (extra < 0 || bonus < 0 || spend < 0) return c.json(err('validation', 'negative value'), 400);
    const rows = await all<StmtRow>(c.env.DB, `SELECT ${STMT_COLS} FROM card_statements ORDER BY stmt DESC LIMIT 12`);
    const latest = rows[0];
    if (!latest) return c.json({ ok: true, simulation: null });
    const charges = rows
      .map((r) => json<{ interestCents: number; stampCents: number }[]>(r.plans) ?? [])
      .reverse()
      .flat();
    const plan = await c.env.DB.prepare("SELECT value FROM prefs WHERE key = 'card.plan'").first<{ value: string }>();
    const simulation = simulate(forecastInput(latest), {
      mode: modeQ as Mode,
      stamp: stampRatio(charges),
      extraCents: Math.round(extra),
      specialCents: Math.round(bonus),
      purchasesCents: Math.round(spend),
    });
    return c.json({ ok: true, stmt: latest.stmt, plan: json(plan?.value ?? null), simulation });
  });
};

/* ---------- Carro ---------- */

type FuelRow = {
  id: string;
  rev: number;
  date: string;
  odometer_km: number;
  liters: number;
  total_cents: number;
  full: number;
  fuel_level_pct: number | null;
  station: string | null;
  note: string | null;
};
type ServiceRow = {
  id: string;
  rev: number;
  date: string;
  odometer_km: number;
  kind: string;
  cost_cents: number | null;
  next_km: number | null;
  next_date: string | null;
  note: string | null;
};
type StatusRow = {
  id: string;
  rev: number;
  date: string;
  odometer_km: number;
  fuel_level_pct: number | null;
  dash_range_km: number | null;
  dash_avg_l100: number | null;
  note: string | null;
};

export const toFuel = (r: FuelRow) => ({
  id: r.id,
  rev: r.rev,
  date: r.date,
  odometer: r.odometer_km,
  liters: r.liters,
  totalCents: r.total_cents,
  full: r.full === 1,
  ...(r.fuel_level_pct != null ? { fuelLevel: r.fuel_level_pct } : {}),
  station: r.station ?? '',
  note: r.note ?? '',
  priceMilli: Math.round((r.total_cents * 10) / r.liters),
});

export const toService = (r: ServiceRow) => ({
  id: r.id,
  rev: r.rev,
  date: r.date,
  odometer: r.odometer_km,
  kind: r.kind,
  costCents: r.cost_cents ?? 0,
  ...(r.next_km != null ? { nextKm: r.next_km } : {}),
  ...(r.next_date ? { nextDate: r.next_date } : {}),
  note: r.note ?? '',
});

export const toStatus = (r: StatusRow) => ({
  id: r.id,
  rev: r.rev,
  date: r.date,
  odometer: r.odometer_km,
  ...(r.fuel_level_pct != null ? { fuelLevel: r.fuel_level_pct } : {}),
  ...(r.dash_range_km != null ? { dashRange: r.dash_range_km } : {}),
  ...(r.dash_avg_l100 != null ? { dashAvg: r.dash_avg_l100 } : {}),
  note: r.note ?? '',
});

export const FUEL_SQL =
  'SELECT id, rev, date, odometer_km, liters, total_cents, "full", fuel_level_pct, station, note FROM car_fuel ORDER BY date, odometer_km, id';
export const SERVICE_SQL =
  'SELECT id, rev, date, odometer_km, kind, cost_cents, next_km, next_date, note FROM car_service ORDER BY date, id';
export const STATUS_SQL =
  'SELECT id, rev, date, odometer_km, fuel_level_pct, dash_range_km, dash_avg_l100, note FROM car_status ORDER BY date, id';

type TollRow = {
  id: string;
  date: string;
  time: string | null;
  kind: string;
  entry: string | null;
  exit: string | null;
  exit_date: string | null;
  exit_time: string | null;
  amount_cents: number;
  discount_cents: number | null;
  vat_cents: number | null;
  operator: string | null;
  pay_date: string | null;
  approx: number;
  single: number;
  month: string;
};

const carRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/car/fuel', async (c) => {
    c.header('cache-control', 'no-store');
    return c.json({ ok: true, items: (await all<FuelRow>(c.env.DB, FUEL_SQL)).map(toFuel) });
  });
  app.get('/api/car/service', async (c) =>
    c.json({ ok: true, items: (await all<ServiceRow>(c.env.DB, SERVICE_SQL)).map(toService) }),
  );
  app.get('/api/car/status', async (c) =>
    c.json({ ok: true, items: (await all<StatusRow>(c.env.DB, STATUS_SQL)).map(toStatus) }),
  );

  app.get('/api/car/summary', async (c) => {
    const fuels = (await all<FuelRow>(c.env.DB, FUEL_SQL)).map(toFuel);
    const services = (await all<ServiceRow>(c.env.DB, SERVICE_SQL)).map(toService);
    const statuses = (await all<StatusRow>(c.env.DB, STATUS_SQL)).map(toStatus);
    return c.json({
      ok: true,
      summary: summary(fuels, services, statuses),
      consumption: consumption(fuels),
      monthly: monthlySpend(fuels, services),
    });
  });

  app.get('/api/car/prices', async (c) => {
    const station = c.req.query('station');
    const page = pageParams(c, 500);
    if (!page) return c.json(err('validation', 'invalid query'), 400);
    const where = station ? 'WHERE station_id = ?' : '';
    const rows = await all<{ stationId: string; date: string; priceMilli: number; source: string }>(
      c.env.DB,
      `SELECT station_id AS stationId, date, price_milli AS priceMilli, source FROM car_prices ${where} ORDER BY date DESC, station_id LIMIT ? OFFSET ?`,
      ...(station ? [station] : []),
      page.limit,
      page.after,
    );
    return c.json({ ok: true, items: rows, next: rows.length === page.limit ? page.after + rows.length : null });
  });

  app.get('/api/car/tolls', async (c) => {
    const months = num(c.req.query('months'), 6);
    if (months === null || !Number.isInteger(months) || months < 1 || months > 120)
      return c.json(err('validation', 'invalid months'), 400);
    const latest = await c.env.DB.prepare('SELECT max(month) AS m FROM car_tolls').first<{ m: string | null }>();
    if (!latest?.m) return c.json({ ok: true, items: [], totals: [] });
    const [y, m] = latest.m.split('-').map(Number) as [number, number];
    const idx = y * 12 + (m - 1) - (months - 1);
    const from = `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
    const rows = await all<TollRow>(
      c.env.DB,
      'SELECT id, date, time, kind, entry, exit, exit_date, exit_time, amount_cents, discount_cents, vat_cents, operator, pay_date, approx, single, month FROM car_tolls WHERE month >= ? ORDER BY date, time, id',
      from,
    );
    const totals = await all<{ month: string; kind: string; n: number; totalCents: number }>(
      c.env.DB,
      'SELECT month, kind, count(*) AS n, sum(amount_cents) AS totalCents FROM car_tolls WHERE month >= ? GROUP BY month, kind ORDER BY month, kind',
      from,
    );
    return c.json({
      ok: true,
      from,
      items: rows.map((r) => ({
        id: r.id,
        date: r.date,
        time: r.time ?? '',
        kind: r.kind,
        entry: r.entry ?? '',
        exit: r.exit ?? '',
        exitDate: r.exit_date ?? '',
        exitTime: r.exit_time ?? '',
        amountCents: r.amount_cents,
        discountCents: r.discount_cents ?? 0,
        vatCents: r.vat_cents ?? 0,
        operator: r.operator ?? '',
        payDate: r.pay_date ?? '',
        month: r.month,
        ...(r.approx ? { approx: true } : {}),
        ...(r.single ? { single: true } : {}),
      })),
      totals,
    });
  });
};

/* ---------- Saúde ---------- */

type ResultRow = {
  id: string;
  exam_id: string;
  member_id: string;
  test: string;
  date: string;
  value: number | null;
  cmp: '<' | '>' | null;
  text: string | null;
  unit: string | null;
  low: number | null;
  high: number | null;
  high_excl: number | null;
  ref_text: string | null;
  flag: 'ok' | 'high' | 'low' | null;
};

const toResult = (r: ResultRow) => ({
  id: r.id,
  member: r.member_id,
  test: r.test,
  date: r.date,
  ...(r.value != null ? { value: r.value } : {}),
  ...(r.cmp ? { cmp: r.cmp } : {}),
  ...(r.text ? { text: r.text } : {}),
  unit: r.unit ?? '',
  ...(r.low != null ? { low: r.low } : {}),
  ...(r.high != null ? { high: r.high } : {}),
  ...(r.high_excl ? { highExcl: true as const } : {}),
  ...(r.ref_text ? { refText: r.ref_text } : {}),
  ...(r.flag ? { flag: r.flag } : {}),
});

const healthRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/health/members', async (c) => {
    const rows = await all<Record<string, string | number | null>>(
      c.env.DB,
      'SELECT id, rev, name, kind, species, sex, birth, notes FROM health_members ORDER BY name, id',
    );
    return c.json({
      ok: true,
      items: rows.map((r) => ({
        id: r.id,
        rev: r.rev,
        name: r.name,
        kind: r.kind,
        species: r.species ?? '',
        sex: r.sex ?? '',
        birth: r.birth ?? '',
        notes: r.notes ?? '',
      })),
    });
  });

  app.get('/api/health/measures', async (c) => {
    const member = c.req.query('member');
    const rows = await all<{ id: string; member: string; metric: string; value: number; date: string }>(
      c.env.DB,
      `SELECT id, member_id AS member, metric, value, date FROM health_measures ${member ? 'WHERE member_id = ?' : ''} ORDER BY date, id`,
      ...(member ? [member] : []),
    );
    return c.json({ ok: true, items: rows });
  });

  app.get('/api/health/exams', async (c) => {
    const member = c.req.query('member');
    const rows = await all<Record<string, string | null>>(
      c.env.DB,
      `SELECT id, member_id AS member, date, issued, lab, place, episode, notes, file_id AS fileId FROM health_exams ${member ? 'WHERE member_id = ?' : ''} ORDER BY date DESC, id`,
      ...(member ? [member] : []),
    );
    return c.json({ ok: true, items: rows });
  });

  app.get('/api/health/results', async (c) => {
    const member = c.req.query('member');
    if (!member) return c.json(err('validation', 'member required'), 400);
    const rows = await all<ResultRow>(
      c.env.DB,
      'SELECT id, exam_id, member_id, test, date, value, cmp, text, unit, low, high, high_excl, ref_text, flag FROM health_results WHERE member_id = ? ORDER BY date, test, id',
      member,
    );
    const items = rows.map(toResult);
    return c.json({ ok: true, items, overview: overview(items as Parameters<typeof overview>[0], member) });
  });
};

/* ---------- Faturas ---------- */

export const receiptsReport = async (db: D1, month: string | undefined) => {
  const w = month ? 'WHERE month = ?' : '';
  const args = month ? [month] : [];
  const stores = await all(
    db,
    `SELECT store, count(*) AS n, sum(paid_cents) AS paidCents, sum(COALESCE(savings_cents, 0)) AS savingsCents FROM receipts ${w} GROUP BY store ORDER BY paidCents DESC, store`,
    ...args,
  );
  const months = await all(
    db,
    `SELECT month, count(*) AS n, sum(paid_cents) AS paidCents FROM receipts ${w} GROUP BY month ORDER BY month`,
    ...args,
  );
  const categories = await all(
    db,
    `SELECT COALESCE(l.category, '') AS category, sum(l.net_cents) AS netCents FROM receipt_lines l JOIN receipts r ON r.id = l.receipt_id ${month ? 'WHERE r.month = ?' : ''} GROUP BY COALESCE(l.category, '') ORDER BY netCents DESC`,
    ...args,
  );
  const needs = await all<{ need: string; netCents: number }>(
    db,
    `SELECT COALESCE(l.need, '') AS need, sum(l.net_cents) AS netCents FROM receipt_lines l JOIN receipts r ON r.id = l.receipt_id ${month ? 'WHERE r.month = ?' : ''} GROUP BY COALESCE(l.need, '')`,
    ...args,
  );
  const unlinked =
    (
      await all<{ n: number }>(
        db,
        `SELECT count(*) AS n FROM receipts r WHERE NOT EXISTS (SELECT 1 FROM links k WHERE k.doc_table = 'receipts' AND k.doc_id = r.id) ${month ? 'AND r.month = ?' : ''}`,
        ...args,
      )
    )[0]?.n ?? 0;
  return { month: month ?? null, stores, months, categories, needs, unlinked };
};

export const receiptsCompare = async (db: D1, month: string | undefined) => {
  const w = month ? 'WHERE month = ?' : '';
  const args = month ? [month] : [];
  const receipts = await all<{ month: string; n: number; totalCents: number; linked: number }>(
    db,
    `SELECT month, count(*) AS n, sum(paid_cents) AS totalCents, sum(fiscal_doc_id IS NOT NULL) AS linked FROM receipts ${w} GROUP BY month ORDER BY month`,
    ...args,
  );
  const docs = await all<{ month: string; n: number; totalCents: number }>(
    db,
    `SELECT month, count(*) AS n, sum(total_cents) AS totalCents FROM fiscal_docs ${w ? `${w} AND cancelled = 0` : 'WHERE cancelled = 0'} GROUP BY month ORDER BY month`,
    ...args,
  );
  const keys = [...new Set([...receipts.map((r) => r.month), ...docs.map((d) => d.month)])].sort();
  return {
    items: keys.map((k) => {
      const r = receipts.find((x) => x.month === k);
      const d = docs.find((x) => x.month === k);
      return {
        month: k,
        receipts: { n: r?.n ?? 0, totalCents: r?.totalCents ?? 0, linked: r?.linked ?? 0 },
        fiscalDocs: { n: d?.n ?? 0, totalCents: d?.totalCents ?? 0 },
        diffCents: (r?.totalCents ?? 0) - (d?.totalCents ?? 0),
      };
    }),
  };
};

export const receiptsPriceVolume = async (db: D1, a: string, b: string) => {
  const lines = (month: string) =>
    all<PriceLine>(
      db,
      `SELECT l.kind, r.store, COALESCE(l.pkey, '') AS pkey, l.name, COALESCE(l.qty, 1) AS qty, l.weight_kg AS weightKg, l.net_cents AS netCents FROM receipt_lines l JOIN receipts r ON r.id = l.receipt_id WHERE r.month = ?`,
      month,
    );
  const r = priceVolume(await lines(a), await lines(b));
  return { a, b, ...r, common: r.common.slice(0, 15) };
};

const faturaRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/fiscal-docs', async (c) => {
    const month = monthParam(c);
    const page = pageParams(c);
    if (month === null || !page) return c.json(err('validation', 'invalid query'), 400);
    const rows = await all<Record<string, unknown> & { _rowid: number }>(
      c.env.DB,
      `SELECT d.rowid AS _rowid, d.id, d.nif, d.buyer_nif AS buyerNif, d.date, d.doc_type AS docType, d.number, d.atcud, d.total_net_cents AS totalNetCents, d.total_vat_cents AS totalVatCents, d.total_cents AS totalCents, d.check_result AS "check", d.sector, d.issuer_name AS issuerName, d.cancelled, d.from_qr AS fromQr, d.from_efatura AS fromEfatura, k.target_id AS expenseId, e.category AS expCategory, e.label AS expLabel, e.auto AS expAuto, e.note AS expNote, (SELECT r.id FROM receipts r WHERE r.fiscal_doc_id = d.id ORDER BY r.id LIMIT 1) AS receiptId, (SELECT r.n_lines FROM receipts r WHERE r.fiscal_doc_id = d.id ORDER BY r.id LIMIT 1) AS nItems, (SELECT r.source FROM receipts r WHERE r.fiscal_doc_id = d.id ORDER BY r.id LIMIT 1) AS receiptSource FROM fiscal_docs d LEFT JOIN links k ON k.doc_table = 'fiscal_docs' AND k.doc_id = d.id LEFT JOIN expenses e ON e.id = k.target_id WHERE d.rowid > ? ${month ? 'AND d.month = ?' : ''} ORDER BY d.rowid LIMIT ?`,
      page.after,
      ...(month ? [month] : []),
      page.limit,
    );
    const next = rows.length === page.limit ? (rows[rows.length - 1] as { _rowid: number })._rowid : null;
    return c.json({ ok: true, items: rows.map(({ _rowid, ...r }) => r), next });
  });

  app.get('/api/merchants', async (c) =>
    c.json({
      ok: true,
      items: await all(c.env.DB, 'SELECT nif, name, category FROM merchants ORDER BY nif'),
    }),
  );

  app.get('/api/people', async (c) =>
    c.json({ ok: true, items: await all(c.env.DB, 'SELECT nif, name FROM people ORDER BY nif') }),
  );

  app.get('/api/receipts', async (c) => {
    const month = monthParam(c);
    const page = pageParams(c);
    if (month === null || !page) return c.json(err('validation', 'invalid query'), 400);
    const rows = await all<Record<string, unknown> & { _rowid: number }>(
      c.env.DB,
      `SELECT rowid AS _rowid, id, store, branch, date, time, doc, gross_cents AS grossCents, savings_cents AS savingsCents, paid_cents AS paidCents, payment, card_last4 AS cardLast4, n_lines AS nLines, check_result AS "check", source, fiscal_doc_id AS fiscalDocId FROM receipts WHERE rowid > ? ${month ? 'AND month = ?' : ''} ORDER BY rowid LIMIT ?`,
      page.after,
      ...(month ? [month] : []),
      page.limit,
    );
    const next = rows.length === page.limit ? (rows[rows.length - 1] as { _rowid: number })._rowid : null;
    return c.json({ ok: true, items: rows.map(({ _rowid, ...r }) => r), next });
  });

  app.get('/api/reports/receipts', async (c) => {
    const month = monthParam(c);
    if (month === null) return c.json(err('validation', 'invalid month'), 400);
    return c.json({ ok: true, ...(await receiptsReport(c.env.DB, month)) });
  });

  app.get('/api/reports/receipts/price-volume', async (c) => {
    const a = c.req.query('a');
    const b = c.req.query('b');
    if (!a || !b || !isMonth(a) || !isMonth(b)) return c.json(err('validation', 'a e b: AAAA-MM'), 400);
    return c.json({ ok: true, ...(await receiptsPriceVolume(c.env.DB, a, b)) });
  });

  app.get('/api/reports/receipts/compare', async (c) => {
    const month = monthParam(c);
    if (month === null) return c.json(err('validation', 'invalid month'), 400);
    return c.json({ ok: true, ...(await receiptsCompare(c.env.DB, month)) });
  });
};

export const moduleRoutes = (app: Hono<AppEnv>): void => {
  cardRoutes(app);
  carRoutes(app);
  healthRoutes(app);
  faturaRoutes(app);
  readingRoutes(app);
};
