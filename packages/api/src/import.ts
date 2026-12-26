import { parseCsv } from '@argos/core/car';
import { examRecord, resultRecord } from '@argos/core/health';
import { type BuildEntry, buildRecords, type Expense, isMonth, type LearnedRule } from '@argos/core/money';
import type { AniListActivity, AniListEntry } from '@argos/core/reading';
import type { Hono } from 'hono';
import { z } from 'zod';
import { requireScope } from './auth.js';
import type { D1, Stmt } from './d1.js';
import { err } from './errors.js';
import {
  planReadingActivity,
  planReadingEntries,
  readingActivitySchema,
  readingCursor,
  readingEntriesSchema,
} from './reading.js';
import { planReadingProfiles, readingProfilesSchema } from './reading-profiles.js';
import type { AppEnv, Clock } from './types.js';
import { audit, ensureCategory } from './write.js';

export const IMPORT_MAX_ITEMS = 500;
export const IMPORT_MAX_BODY = 1_000_000;
const IMPORTERS = ['cli', 'mcp', 'admin'];

export type ImportPlan = { counts: Record<string, number>; sample?: unknown[]; errors?: string[] };
export type ImportResult = { ok: true; dryRun: boolean; applied: boolean } & ImportPlan;

type Planned = ImportPlan & { stmts: Stmt[]; entity: string };

const p = (db: D1, sql: string, ...v: unknown[]): Stmt => db.prepare(sql).bind(...v);
export const inChunks = async <T>(db: D1, sqlPrefix: string, ids: (string | number)[]): Promise<T[]> => {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const { results } = await db
      .prepare(`${sqlPrefix} (${part.map(() => '?').join(',')})`)
      .bind(...part)
      .all<T>();
    out.push(...results);
  }
  return out;
};

const sha1Id = async (base: string): Promise<string> =>
  `b${[...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(base)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 20)}`;

// --- extrato bruto (bank_lines) ---

export const bankLinesSchema = z.object({
  stmt: z.string().refine(isMonth, 'use AAAA-MM'),
  file: z.string().max(200).optional(),
  lines: z
    .array(
      z.object({
        /** Id próprio (sincronização com o banco); sem ele o id é o hash da linha. */
        id: z.string().min(1).max(40).optional(),
        account: z.string().min(1).max(60),
        accountNo: z.string().max(60).optional(),
        period: z.string().max(40).optional(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        valueDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        desc: z.string().min(1).max(300),
        amountCents: z.number().int(),
        balanceCents: z.number().int().optional(),
        seq: z.number().int().min(0).optional(),
      }),
    )
    .min(1)
    .max(IMPORT_MAX_ITEMS),
});

const money2 = (cents: number | undefined): string => (cents === undefined ? 'undefined' : (cents / 100).toFixed(2));

export const planBankLines = async (
  db: D1,
  a: z.infer<typeof bankLinesSchema>,
  at: string,
  deviceId: string | null,
): Promise<Planned> => {
  const seen = new Map<string, number>();
  const rows = await Promise.all(
    a.lines.map(async (l) => {
      if (l.id) return { id: l.id, l };
      const base = [
        l.accountNo ?? '',
        l.date,
        l.valueDate ?? '',
        l.desc,
        money2(l.amountCents),
        money2(l.balanceCents),
      ].join('|');
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return { id: await sha1Id(`${base}|${n}`), l };
    }),
  );
  const have = new Set(
    (
      await inChunks<{ id: string }>(
        db,
        'SELECT id FROM bank_lines WHERE id IN',
        rows.map((r) => r.id),
      )
    ).map((r) => r.id),
  );
  const fresh = rows.filter((r) => !have.has(r.id));
  const stmts = fresh.map(({ id, l }, i) =>
    p(
      db,
      'INSERT INTO bank_lines (id, account, account_no, period, date, value_date, description, amount_cents, balance_cents, seq, stmt, file, imported_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id,
      l.account,
      l.accountNo ?? null,
      l.period ?? null,
      l.date,
      l.valueDate ?? null,
      l.desc,
      l.amountCents,
      l.balanceCents ?? null,
      l.seq ?? i,
      a.stmt,
      a.file ?? null,
      at,
    ),
  );
  if (stmts.length)
    stmts.push(
      audit(db, at, deviceId, 'import', 'bank_lines', a.stmt, null, { file: a.file ?? null, added: fresh.length }),
    );
  return {
    entity: 'bank_lines',
    stmts,
    counts: { received: rows.length, new: fresh.length, repeated: rows.length - fresh.length },
    sample: fresh.slice(0, 5).map((r) => ({ id: r.id, date: r.l.date, desc: r.l.desc, amountCents: r.l.amountCents })),
  };
};

// --- gastos (expenses) ---

export const expensesSchema = z.object({
  entries: z
    .array(
      z.object({
        date: z.string(),
        amountCents: z.number().int(),
        desc: z.string(),
        category: z.string().max(40).optional(),
        need: z.enum(['essential', 'flexible', '']).optional(),
        label: z.string().max(60).optional(),
      }),
    )
    .min(1)
    .max(IMPORT_MAX_ITEMS),
});

const MERGE_DAYS = 2;
const dayNum = (d: string): number => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

type ManualRow = {
  id: string;
  date: string;
  amount_cents: number;
  category: string | null;
  label: string | null;
  need: string;
  note: string | null;
};

/**
 * O banco manda: um gasto manual com o mesmo valor e data até 2 dias de diferença é o mesmo gasto.
 * O registro do banco herda categoria, tipo, rótulo e nota do manual (e fica confirmado); o manual sai.
 * Altera `records` no lugar e devolve os pares (banco, manual) a fundir.
 */
const mergeManual = async (
  db: D1,
  records: Expense[],
  fromApi: boolean,
): Promise<{ bankId: string; manualId: string }[]> => {
  if (!records.length) return [];
  // um gasto do extrato também absorve o que a sincronização criou antes (a descrição do PDF costuma diferir da da API)
  const who = fromApi ? "source = 'manual'" : "(source = 'manual' OR origin = 'api')";
  const rows = await inChunks<ManualRow>(
    db,
    `SELECT id, date, amount_cents, category, label, need, note FROM expenses WHERE ${who} AND amount_cents IN`,
    [...new Set(records.map((r) => r.amountCents))],
  );
  const used = new Set<string>();
  const out: { bankId: string; manualId: string }[] = [];
  for (const r of records) {
    let best: ManualRow | undefined;
    let bestGap = MERGE_DAYS + 1;
    for (const m of rows) {
      if (used.has(m.id) || m.amount_cents !== r.amountCents) continue;
      const gap = Math.abs(dayNum(m.date) - dayNum(r.date));
      if (gap < bestGap) {
        best = m;
        bestGap = gap;
      }
    }
    if (!best) continue;
    used.add(best.id);
    if (best.category) {
      r.category = best.category;
      r.auto = false;
    }
    if (best.need) r.need = best.need as Expense['need'];
    if (best.label) r.label = best.label;
    const extra = (best.note ?? '').trim();
    if (extra && extra !== r.note) r.note = `${r.note} · ${extra}`.slice(0, 120);
    out.push({ bankId: r.id, manualId: best.id });
  }
  return out;
};

export const planExpenses = async (
  db: D1,
  a: z.infer<typeof expensesSchema>,
  at: string,
  deviceId: string | null,
  origin: 'api' | null = null,
): Promise<Planned> => {
  const { results: rules } = await db
    .prepare('SELECT key, category, need, tag, skip FROM expense_rules')
    .all<{ key: string; category: string | null; need: string | null; tag: string | null; skip: number }>();
  const learned = new Map<string, LearnedRule>(
    rules.map((r) => [
      r.key,
      {
        ...(r.category ? { category: r.category } : {}),
        need: r.need === 'essential' || r.need === 'flexible' ? r.need : '',
        ...(r.tag ? { tag: r.tag } : {}),
        ...(r.skip ? { skip: true } : {}),
      },
    ]),
  );
  const entries = a.entries as BuildEntry[];
  // ids dependem só de (data, valor, desc, contador do dia): gera uma vez sem `existing` para consultar o banco, e de novo com ele.
  const draft = buildRecords(entries, new Set(), learned);
  const have = new Set(
    (
      await inChunks<{ id: string }>(
        db,
        'SELECT id FROM expenses WHERE id IN',
        draft.records.map((r) => r.id),
      )
    ).map((r) => r.id),
  );
  const built = buildRecords(entries, have, learned);
  const merges = await mergeManual(db, built.records, origin === 'api');
  const cats = [...new Set(built.records.map((r) => r.category))];
  const stmts: Stmt[] = [
    ...cats.map((c) => ensureCategory(db, c)),
    ...built.records.map((e) =>
      p(
        db,
        "INSERT OR IGNORE INTO expenses (id, date, amount_cents, category, label, need, note, source, auto, motivo, merchant_key, rev, created_at, updated_at, origin) VALUES (?,?,?,?,?,?,?,'bank',?,NULL,?,1,?,?,?)",
        e.id,
        e.date,
        e.amountCents,
        e.category,
        e.label ?? null,
        e.need,
        e.note || null,
        e.auto ? 1 : 0,
        e.key ?? null,
        at,
        at,
        origin,
      ),
    ),
  ];
  for (const m of merges) {
    stmts.push(
      p(db, "UPDATE links SET target_id = ? WHERE target_table = 'expenses' AND target_id = ?", m.bankId, m.manualId),
      p(
        db,
        "DELETE FROM expenses WHERE id = ? AND (source = 'manual' OR origin = 'api') AND EXISTS (SELECT 1 FROM expenses WHERE id = ?)",
        m.manualId,
        m.bankId,
      ),
      audit(db, at, deviceId, 'delete', 'expense', m.manualId, null, { mergedInto: m.bankId }),
    );
  }
  if (built.records.length)
    stmts.push(audit(db, at, deviceId, 'import', 'expenses', at, null, { added: built.records.length }));
  return {
    entity: 'expenses',
    stmts,
    counts: {
      received: entries.length,
      new: built.records.length,
      merged: merges.length,
      duplicates: built.duplicates,
      skipped: built.skipped,
      errors: built.errors.length,
    },
    errors: built.errors,
    sample: built.records.slice(0, 5),
  };
};

// --- passagens (car_tolls) ---

export const tollsSchema = z.object({ csv: z.string().min(1).max(IMPORT_MAX_BODY) });

export const planTolls = async (
  db: D1,
  a: z.infer<typeof tollsSchema>,
  at: string,
  deviceId: string | null,
): Promise<Planned> => {
  const { rows, skipped } = parseCsv(a.csv);
  const capped = rows.slice(0, IMPORT_MAX_ITEMS);
  const have = new Set(
    (
      await inChunks<{ id: string }>(
        db,
        'SELECT id FROM car_tolls WHERE id IN',
        capped.map((r) => r.id),
      )
    ).map((r) => r.id),
  );
  const fresh = capped.filter((r) => !have.has(r.id));
  const stmts = fresh.map((r) =>
    p(
      db,
      'INSERT OR IGNORE INTO car_tolls (id, date, time, kind, entry, exit, exit_date, exit_time, amount_cents, discount_cents, vat_cents, operator, pay_date, approx, single) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      r.id,
      r.date,
      r.time || null,
      r.kind,
      r.entry || null,
      r.exit || null,
      r.exitDate || null,
      r.exitTime || null,
      r.amountCents,
      r.discountCents ?? null,
      Number.isFinite(r.vat) ? Math.round(r.vat * 100) : null,
      r.operator || null,
      r.payDate || null,
      r.approx ? 1 : 0,
      r.single ? 1 : 0,
    ),
  );
  if (stmts.length) stmts.push(audit(db, at, deviceId, 'import', 'car_tolls', at, null, { added: fresh.length }));
  const total = fresh.reduce((s, r) => s + r.amountCents, 0);
  return {
    entity: 'car_tolls',
    stmts,
    counts: {
      parsed: rows.length,
      new: fresh.length,
      repeated: capped.length - fresh.length,
      overLimit: rows.length - capped.length,
      skipped: skipped.length,
      totalNewCents: total,
    },
    errors: skipped.slice(0, 20),
    sample: fresh.slice(0, 5).map((r) => ({ id: r.id, date: r.date, kind: r.kind, amountCents: r.amountCents })),
  };
};

// --- linhas já montadas (cartão, talões, exames): tabelas permitidas, INSERT OR IGNORE ---

const GROUPS = {
  card: ['card_statements', 'card_lines'],
  receipts: ['fiscal_docs', 'receipts', 'receipt_lines'],
  'health-exam': ['health_exams', 'health_results'],
} as const;
type Group = keyof typeof GROUPS;
const PK: Record<string, string> = {
  card_statements: 'stmt',
  card_lines: 'id',
  fiscal_docs: 'id',
  receipts: 'id',
  receipt_lines: 'id',
  health_exams: 'id',
  health_results: 'id',
};
const IDENT = /^[a-z][a-z0-9_]*$/;
const cell = z.union([z.string().max(20_000), z.number(), z.null()]);

export const rowsSchema = z.object({
  rows: z
    .array(z.object({ table: z.string(), row: z.record(z.string(), cell) }))
    .min(1)
    .max(IMPORT_MAX_ITEMS),
});

export const planRows = async (
  db: D1,
  group: Group,
  a: z.infer<typeof rowsSchema>,
  at: string,
  deviceId: string | null,
): Promise<Planned | { error: string }> => {
  const allowed = new Set<string>(GROUPS[group]);
  const stmts: Stmt[] = [];
  const counts: Record<string, number> = { received: a.rows.length };
  const have = new Map<string, Set<string>>();
  for (const t of allowed) {
    const ids = a.rows.filter((r) => r.table === t).map((r) => String(r.row[PK[t] as string]));
    have.set(
      t,
      new Set(
        ids.length
          ? (await inChunks<{ k: string }>(db, `SELECT ${PK[t]} AS k FROM ${t} WHERE ${PK[t]} IN`, ids)).map((r) => r.k)
          : [],
      ),
    );
  }
  for (const { table, row } of a.rows) {
    if (!allowed.has(table)) return { error: `table not allowed for ${group}: ${table}` };
    const cols = Object.keys(row);
    if (!cols.length || cols.some((c) => !IDENT.test(c))) return { error: `bad columns in ${table}` };
    const pk = PK[table] as string;
    if (row[pk] === undefined || row[pk] === null) return { error: `missing ${pk} in ${table}` };
    if (have.get(table)?.has(String(row[pk]))) {
      counts[`${table}:repeated`] = (counts[`${table}:repeated`] ?? 0) + 1;
      continue;
    }
    counts[`${table}:new`] = (counts[`${table}:new`] ?? 0) + 1;
    stmts.push(
      p(
        db,
        `INSERT OR IGNORE INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
        ...cols.map((c) => row[c]),
      ),
    );
  }
  if (stmts.length) stmts.push(audit(db, at, deviceId, 'import', group, at, null, counts));
  return { entity: group, stmts, counts };
};

// --- laudo de exames (formato: member + exam + results) ---

const num = z.union([z.number(), z.string().max(40)]);
export const healthExamSchema = z.object({
  member: z.string().min(1).max(40),
  exam: z.object({
    date: z.string(),
    issued: z.string().optional(),
    lab: z.string().optional(),
    place: z.string().optional(),
    episode: z.string().optional(),
    notes: z.string().optional(),
  }),
  results: z
    .array(
      z.object({
        test: z.string(),
        date: z.string().optional(),
        value: num.nullish(),
        text: z.string().optional(),
        cmp: z.string().optional(),
        unit: z.string().optional(),
        low: num.nullish(),
        high: num.nullish(),
        highExcl: z.boolean().optional(),
        refText: z.string().optional(),
        flag: z.string().optional(),
      }),
    )
    .min(1)
    .max(IMPORT_MAX_ITEMS),
});

export const planHealthExam = async (
  db: D1,
  a: z.infer<typeof healthExamSchema>,
  at: string,
  deviceId: string | null,
): Promise<Planned> => {
  const member = await db.prepare('SELECT id FROM health_members WHERE id = ?').bind(a.member).first<{ id: string }>();
  if (!member) throw new Error(`member não existe: ${a.member}`);
  const ex = examRecord({ ...a.exam, member: a.member });
  if (!ex.ok) throw new Error(`exam inválido: ${ex.error}`);
  const errors: string[] = [];
  const seen = new Set<string>();
  const results = a.results.flatMap((r, i) => {
    const rr = resultRecord({ ...r, date: r.date ?? a.exam.date, member: a.member, source: ex.rec.id });
    if (!rr.ok) {
      errors.push(`results[${i}] (${r.test}): ${rr.error}`);
      return [];
    }
    if (seen.has(rr.rec.id)) {
      errors.push(`results[${i}] (${r.test}): repetido no laudo (${rr.rec.id})`);
      return [];
    }
    seen.add(rr.rec.id);
    return [rr.rec];
  });
  if (errors.length) throw new Error(`laudo inválido, nada importado: ${errors.join('; ')}`);
  const e = ex.rec;
  const rows = [
    {
      table: 'health_exams',
      row: {
        id: e.id,
        member_id: e.member,
        date: e.date,
        issued: e.issued ?? null,
        lab: e.lab ?? null,
        place: e.place ?? null,
        episode: e.episode ?? null,
        notes: e.notes ?? null,
        updated_at: at,
      },
    },
    ...results.map((r) => ({
      table: 'health_results',
      row: {
        id: r.id,
        exam_id: e.id,
        member_id: r.member,
        test: r.test,
        date: r.date,
        value: r.value ?? null,
        cmp: r.cmp ?? null,
        text: r.text ?? null,
        unit: r.unit,
        low: r.low ?? null,
        high: r.high ?? null,
        high_excl: r.highExcl ? 1 : null,
        ref_text: r.refText ?? null,
        flag: r.flag ?? null,
      },
    })),
  ];
  const planned = await planRows(db, 'health-exam', { rows }, at, deviceId);
  if ('error' in planned) throw new Error(planned.error);
  return planned;
};

// --- rede UNIR (documentos meta, places-N, line-*): substitui por id; é dado público refeito de vez em quando ---

export const unirNetSchema = z.object({
  records: z
    .array(z.object({ id: z.string().regex(/^[A-Za-z0-9._-]{1,60}$/) }).catchall(z.unknown()))
    .min(1)
    .max(IMPORT_MAX_ITEMS),
});

export const planUnirNet = async (
  db: D1,
  a: z.infer<typeof unirNetSchema>,
  at: string,
  deviceId: string | null,
): Promise<Planned | { error: string }> => {
  const ids = new Set(a.records.map((r) => r.id));
  if (ids.size !== a.records.length) return { error: 'ids repetidos' };
  const big = a.records.find((r) => JSON.stringify(r).length > 8192);
  if (big) return { error: `registro acima de 8 KB: ${big.id}` };
  const have = new Set(
    (await inChunks<{ k: string }>(db, 'SELECT id AS k FROM unir_net WHERE id IN', [...ids])).map((r) => r.k),
  );
  const stmts = a.records.map((r) =>
    p(db, 'INSERT OR REPLACE INTO unir_net (id, json, updated_at) VALUES (?, ?, ?)', r.id, JSON.stringify(r), at),
  );
  stmts.push(audit(db, at, deviceId, 'import', 'unir_net', at, null, { records: a.records.length }));
  const repeated = a.records.filter((r) => have.has(r.id)).length;
  return {
    entity: 'unir_net',
    stmts,
    counts: { received: a.records.length, new: a.records.length - repeated, replaced: repeated },
    sample: a.records.slice(0, 5).map((r) => ({ id: r.id })),
  };
};

// --- execução ---

export const runPlan = async (db: D1, plan: Planned, apply: boolean): Promise<ImportResult> => {
  if (apply && plan.stmts.length) await db.batch(plan.stmts);
  const { stmts: _s, entity: _e, ...rest } = plan;
  return { ok: true, dryRun: !apply, applied: apply && plan.stmts.length > 0, ...rest };
};

const readBody = async (c: {
  req: { text(): Promise<string> };
}): Promise<{ body?: unknown; status?: 400 | 413; msg?: string }> => {
  const text = await c.req.text();
  if (text.length > IMPORT_MAX_BODY) return { status: 413, msg: 'body over 1 MB' };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { status: 400, msg: 'invalid JSON' };
  }
};

export const importRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  app.use('/api/import/*', requireScope(...IMPORTERS));

  const route = <S extends z.ZodType>(
    name: string,
    schema: S,
    plan: (db: D1, a: z.infer<S>, at: string, deviceId: string | null) => Promise<Planned | { error: string }>,
  ) =>
    app.post(`/api/import/${name}`, async (c) => {
      const b = await readBody(c);
      if (b.status) return c.json(err(b.status === 413 ? 'limit' : 'validation', b.msg as string), b.status);
      const raw = (b.body ?? {}) as Record<string, unknown>;
      const { dryRun, ...rest } = raw;
      if (dryRun !== undefined && typeof dryRun !== 'boolean')
        return c.json(err('validation', 'dryRun must be boolean'), 400);
      const apply = dryRun === false;
      const parsed = schema.safeParse(rest);
      if (!parsed.success) return c.json(err('validation', 'invalid import'), 400);
      const planned = await plan(c.env.DB, parsed.data, new Date(now()).toISOString(), c.get('deviceId'));
      if ('error' in planned) return c.json(err('validation', planned.error), 400);
      return c.json(await runPlan(c.env.DB, planned, apply));
    });

  route('bank-lines', bankLinesSchema, planBankLines);
  route('expenses', expensesSchema, planExpenses);
  route('tolls', tollsSchema, planTolls);
  for (const g of Object.keys(GROUPS) as Group[]) route(g, rowsSchema, (db, a, at, dev) => planRows(db, g, a, at, dev));
  route('unir-net', unirNetSchema, planUnirNet);
  route('reading', readingEntriesSchema, (db, a, at, dev) =>
    planReadingEntries(db, a.entries as AniListEntry[], at, dev, a.ids, a.partial),
  );
  app.get('/api/import/reading-cursor', async (c) => c.json(await readingCursor(c.env.DB)));
  route('reading-activity', readingActivitySchema, (db, a, at, dev) =>
    planReadingActivity(db, a.activities as AniListActivity[], at, dev),
  );
  route('reading-profiles', readingProfilesSchema, planReadingProfiles);
};
