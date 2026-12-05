import { reconcile } from '@argos/core/base';
import { checkItems, ocrRecords, parseQr, QR_PROFILE, QrError, toReconTarget } from '@argos/core/documents';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { requireScope } from './auth.js';
import type { D1, Stmt } from './d1.js';
import { err } from './errors.js';
import { expensesAround, linkStmt, takenTargets } from './fatura-link.js';
import type { AppEnv, Clock } from './types.js';
import { audit, requireLive } from './write.js';

const WRITERS = ['app', 'admin'];
const isoDate = z.string().refine((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)), 'AAAA-MM-DD');
const cents = z.number().int();
const opt = <T extends z.ZodType>(t: T) => t.nullable().optional();

export const fiscalDocSchema = z
  .object({
    nif: z.string().min(1).max(20),
    buyerNif: opt(z.string().max(20)),
    date: isoDate,
    docType: opt(z.string().max(10)),
    number: opt(z.string().max(60)),
    atcud: opt(z.string().max(60)),
    totalNetCents: opt(cents),
    totalVatCents: opt(cents),
    totalCents: cents.min(0),
    sector: opt(z.string().max(60)),
    issuerName: opt(z.string().max(120)),
    cancelled: z.boolean().default(false),
    fromQr: z.boolean().default(false),
    fromEfatura: z.boolean().default(false),
    rawQr: opt(z.string().max(2000)),
  })
  .refine((d) => !!(d.atcud || d.number), 'atcud ou number é obrigatório');

export const ocrItemSchema = z.object({
  kind: z.enum(['item', 'deposit', 'discount']).default('item'),
  name: z.string().min(1).max(200),
  section: z.string().max(80).default(''),
  flag: z.string().max(10).default(''),
  qty: z.number().default(1),
  weightKg: z.number().optional(),
  unitCents: cents,
  grossCents: cents,
  discountCents: cents.default(0),
  netCents: cents,
  vat: z.number().optional(),
});
export const itemsSchema = z.object({ items: z.array(ocrItemSchema).min(1).max(300) });

export const fiscalLinksSchema = z.object({
  links: z
    .array(z.object({ receiptId: z.string().min(1), docId: z.string().min(1) }))
    .min(1)
    .max(500),
});

export const qrSchema = z.object({ raw: z.string().min(1).max(2000) });

export const fiscalDocId = (d: {
  nif: string;
  atcud?: string | null | undefined;
  number?: string | null | undefined;
}) => `${d.nif}-${d.atcud || d.number}`;

type ReceiptRow = ReturnType<typeof ocrRecords>;

/** INSERT do talão e das linhas (ids determinísticos; o chamador decide se já existe). */
export const receiptStmts = (
  db: D1,
  { receipt: r, lines }: ReceiptRow,
  source: 'pdf' | 'transcript' | 'qr-ocr',
  fiscalDocId: string | null,
  file: string | null,
  at: string,
): Stmt[] => [
  db
    .prepare(
      'INSERT INTO receipts (id, store, branch, date, time, doc, gross_cents, savings_cents, paid_cents, payment, card_last4, card_type, n_lines, check_result, file, source, fiscal_doc_id, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    )
    .bind(
      r.id,
      r.store,
      r.branch || null,
      r.date,
      r.time || null,
      r.doc || null,
      r.grossCents,
      r.savingsCents,
      r.paidCents,
      r.payment || null,
      r.card || null,
      r.cardType || null,
      r.nLines,
      JSON.stringify(r.check),
      file,
      source,
      fiscalDocId,
      at,
    ),
  ...lines.map((l) =>
    db
      .prepare(
        'INSERT INTO receipt_lines (id, receipt_id, seq, kind, name, pkey, section, flag, vat_bp, qty, weight_kg, unit_cents, gross_cents, discount_cents, net_cents, category, need, auto, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .bind(
        l.id,
        l.rid,
        l.seq,
        l.kind,
        l.name,
        l.pkey || null,
        l.section || null,
        l.flag || null,
        l.vat == null ? null : Math.round(l.vat * 100),
        l.qty,
        l.weightKg ?? null,
        l.unitCents,
        l.grossCents,
        l.discountCents,
        l.netCents,
        l.category || null,
        l.need,
        l.auto ? 1 : 0,
        at,
      ),
  ),
];

type FiscalDocInput = z.output<typeof fiscalDocSchema>;

const insertDoc = (db: D1, id: string, d: FiscalDocInput, check: 'ok' | 'diff' | null, at: string): Stmt =>
  db
    .prepare(
      'INSERT INTO fiscal_docs (id, nif, buyer_nif, date, doc_type, number, atcud, total_net_cents, total_vat_cents, total_cents, check_result, sector, issuer_name, cancelled, from_qr, from_efatura, raw_qr, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    )
    .bind(
      id,
      d.nif,
      d.buyerNif ?? null,
      d.date,
      d.docType ?? null,
      d.number ?? null,
      d.atcud ?? null,
      d.totalNetCents ?? null,
      d.totalVatCents ?? null,
      d.totalCents,
      check,
      d.sector ?? null,
      d.issuerName ?? null,
      d.cancelled ? 1 : 0,
      d.fromQr ? 1 : 0,
      d.fromEfatura ? 1 : 0,
      d.rawQr ?? null,
      at,
    );

type Ctx = Context<AppEnv>;

const findReceiptRow = (db: D1, date: string, paidCents: number) =>
  db
    .prepare('SELECT id, store FROM receipts WHERE date = ? AND paid_cents = ? LIMIT 1')
    .bind(date, paidCents)
    .first<{ id: string; store: string }>();

/** Liga a fatura recém-lida ao gasto de mesmo valor (0 a 5 dias, motor `reconcile`, perfil `qr`). Não altera o gasto. */
const autoLink = async (db: D1, doc: { id: string; date: string; totalCents: number }) => {
  if (doc.totalCents <= 0) return null;
  const taken = await takenTargets(db, 'fiscal_doc');
  const exps = (await expensesAround(db, doc.date, doc.date, 7, 7)).filter((e) => !taken.has(e.id));
  const [hit] = reconcile(
    [{ id: doc.id, date: doc.date, amountCents: doc.totalCents }],
    exps.map(toReconTarget),
    QR_PROFILE,
    taken,
  );
  return hit ?? null;
};

type DocRow = {
  id: string;
  nif: string;
  number: string | null;
  date: string;
  total_cents: number;
  issuer_name: string | null;
};

/** Grava (ou, com `replace`, refaz) os itens lidos do talão. Só grava se a soma fechar com o total da fatura. */
const saveItems = async (c: Ctx, now: Clock, replace: boolean) => {
  const p = itemsSchema.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json(err('validation', 'invalid items'), 400);
  const db = c.env.DB;
  const id = c.req.param('id') ?? '';
  const doc = await db
    .prepare('SELECT id, nif, number, date, total_cents, issuer_name FROM fiscal_docs WHERE id = ?')
    .bind(id)
    .first<DocRow>();
  if (!doc) return c.json(err('not_found', 'fiscal doc not found'), 404);
  const linked = (
    await db
      .prepare('SELECT id, source FROM receipts WHERE fiscal_doc_id = ?')
      .bind(id)
      .all<{ id: string; source: string }>()
  ).results;
  if (linked.some((r) => r.source !== 'qr-ocr'))
    return c.json(err('conflict', 'fiscal doc already has a receipt from another source'), 409);
  const own = linked.map((r) => r.id);
  if (own.length && !replace) return c.json(err('conflict', 'fiscal doc already has items'), 409);
  const items = p.data.items.map(({ weightKg, vat, ...i }) => ({
    ...i,
    ...(weightKg !== undefined && { weightKg }),
    ...(vat !== undefined && { vat }),
  }));
  const chk = checkItems(items, doc.total_cents);
  if (Math.abs(chk.diffCents) > 1)
    return c.json(
      {
        ...err('sum_mismatch', 'items do not add up to the document total'),
        sumCents: chk.sumCents,
        totalCents: doc.total_cents,
      },
      422,
    );
  const merchant = await db
    .prepare('SELECT name FROM merchants WHERE nif = ?')
    .bind(doc.nif)
    .first<{ name: string | null }>();
  const store = merchant?.name || doc.issuer_name || doc.nif;
  const rec = ocrRecords({ id, date: doc.date, number: doc.number || id, totalCents: doc.total_cents }, store, items);
  if (
    !own.includes(rec.receipt.id) &&
    (await db.prepare('SELECT 1 AS x FROM receipts WHERE id = ?').bind(rec.receipt.id).first())
  )
    return c.json(err('conflict', 'receipt already exists'), 409);
  const at = new Date(now()).toISOString();
  await db.batch([
    ...own.flatMap((rid) => [
      db.prepare('DELETE FROM receipt_lines WHERE receipt_id = ?').bind(rid),
      db.prepare("DELETE FROM links WHERE doc_table = 'receipts' AND doc_id = ?").bind(rid),
      db.prepare('DELETE FROM receipts WHERE id = ?').bind(rid),
    ]),
    ...receiptStmts(db, rec, 'qr-ocr', id, null, at),
    audit(db, at, c.get('deviceId'), own.length ? 'update' : 'insert', 'receipt', rec.receipt.id, null, {
      fiscalDocId: id,
      lines: rec.lines.length,
    }),
  ]);
  return c.json(
    { ok: true, receiptId: rec.receipt.id, lines: rec.lines.length, replaced: own.length > 0 },
    own.length ? 200 : 201,
  );
};

export const faturaWriteRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  app.use('/api/fiscal-docs', async (c, next) =>
    c.req.method === 'POST' ? requireScope(...WRITERS)(c, next) : next(),
  );
  app.use('/api/fiscal-docs/qr', async (c, next) => requireScope(...WRITERS)(c, next));
  app.use('/api/fiscal-docs/:id', async (c, next) =>
    c.req.method === 'GET' ? next() : requireScope(...WRITERS)(c, next),
  );
  app.use('/api/fiscal-docs/:id/items', async (c, next) => requireScope(...WRITERS)(c, next));
  app.use('/api/receipts/fiscal-links', async (c, next) => requireScope(...WRITERS, 'cli')(c, next));

  app.post('/api/receipts/fiscal-links', requireLive, async (c) => {
    const p = fiscalLinksSchema.safeParse(await c.req.json().catch(() => null));
    if (!p.success) return c.json(err('validation', 'invalid links'), 400);
    const db = c.env.DB;
    const at = new Date(now()).toISOString();
    const stmts: Stmt[] = [];
    const used = new Set<string>();
    const skipped: { receiptId: string; reason: string }[] = [];
    for (const { receiptId, docId } of p.data.links) {
      const r = await db
        .prepare('SELECT fiscal_doc_id AS f FROM receipts WHERE id = ?')
        .bind(receiptId)
        .first<{ f: string | null }>();
      const d = await db.prepare('SELECT id FROM fiscal_docs WHERE id = ?').bind(docId).first();
      const taken =
        used.has(docId) ||
        (await db.prepare('SELECT 1 AS x FROM receipts WHERE fiscal_doc_id = ?').bind(docId).first());
      const reason = !r
        ? 'receipt_not_found'
        : r.f
          ? 'receipt_linked'
          : !d
            ? 'doc_not_found'
            : taken
              ? 'doc_taken'
              : null;
      if (reason) {
        skipped.push({ receiptId, reason });
        continue;
      }
      used.add(docId);
      stmts.push(
        db.prepare('UPDATE receipts SET fiscal_doc_id = ?, updated_at = ? WHERE id = ?').bind(docId, at, receiptId),
        audit(db, at, c.get('deviceId'), 'update', 'receipt', receiptId, { fiscalDocId: null }, { fiscalDocId: docId }),
      );
    }
    if (stmts.length) await db.batch(stmts);
    return c.json({ ok: true, linked: used.size, skipped });
  });

  app.post('/api/fiscal-docs', requireLive, async (c) => {
    const p = fiscalDocSchema.safeParse(await c.req.json().catch(() => null));
    if (!p.success) return c.json(err('validation', 'invalid fiscal doc'), 400);
    const d = p.data;
    const db = c.env.DB;
    const id = fiscalDocId(d);
    if (await db.prepare('SELECT 1 AS x FROM fiscal_docs WHERE id = ?').bind(id).first())
      return c.json(err('conflict', 'fiscal doc already exists'), 409);
    const at = new Date(now()).toISOString();
    await db.batch([
      insertDoc(db, id, d, null, at),
      audit(db, at, c.get('deviceId'), 'insert', 'fiscal_doc', id, null, d),
    ]);
    return c.json({ ok: true, id }, 201);
  });

  /** Fatura lida pela câmera: o servidor lê o QR, confere, grava e liga ao gasto. Gastos nunca é alterado (decisão 10). */
  app.post('/api/fiscal-docs/qr', requireLive, async (c) => {
    const p = qrSchema.safeParse(await c.req.json().catch(() => null));
    if (!p.success) return c.json(err('validation', 'invalid qr'), 400);
    let q: ReturnType<typeof parseQr>;
    try {
      q = parseQr(p.data.raw);
    } catch (e) {
      if (e instanceof QrError) return c.json(err('validation', e.message), 400);
      throw e;
    }
    const db = c.env.DB;
    if (await db.prepare('SELECT 1 AS x FROM fiscal_docs WHERE id = ?').bind(q.id).first())
      return c.json(err('conflict', 'Esta fatura já estava salva.', { reason: 'duplicate' }), 409);
    const dup = q.totalCents > 0 ? await findReceiptRow(db, q.date, q.totalCents) : null;
    if (dup)
      return c.json(
        err('conflict', 'Já importada com itens: não salvei.', { reason: 'has_receipt', store: dup.store }),
        409,
      );
    const merchant = await db
      .prepare('SELECT name FROM merchants WHERE nif = ?')
      .bind(q.nif)
      .first<{ name: string | null }>();
    const at = new Date(now()).toISOString();
    const deviceId = c.get('deviceId');
    const hit = await autoLink(db, q);
    const d = {
      nif: q.nif,
      buyerNif: q.buyer,
      date: q.date,
      docType: q.type,
      number: q.number,
      atcud: q.atcud,
      totalNetCents: q.totalNetCents,
      totalVatCents: q.totalVatCents,
      totalCents: q.totalCents,
      issuerName: merchant?.name ?? null,
      cancelled: false,
      fromQr: true,
      fromEfatura: false,
      rawQr: q.raw.slice(0, 2000),
    };
    await db.batch([
      insertDoc(db, q.id, d, q.check, at),
      ...(hit
        ? [linkStmt(db, 'fiscal_doc', 'fiscal_docs', q.id, hit.targetId, 'qr', hit.confidence, at, deviceId)]
        : []),
      audit(db, at, deviceId, 'insert', 'fiscal_doc', q.id, null, {
        ...d,
        rawQr: undefined,
        linked: hit?.targetId ?? null,
      }),
    ]);
    return c.json({ ok: true, id: q.id, check: q.check, expenseId: hit?.targetId ?? null }, 201);
  });

  app.delete('/api/fiscal-docs/:id', requireLive, async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const before = await db.prepare('SELECT * FROM fiscal_docs WHERE id = ?').bind(id).first();
    if (!before) return c.json(err('not_found', 'fiscal doc not found'), 404);
    const at = new Date(now()).toISOString();
    const own = `SELECT id FROM receipts WHERE fiscal_doc_id = ? AND source = 'qr-ocr'`;
    await db.batch([
      db.prepare(`DELETE FROM receipt_lines WHERE receipt_id IN (${own})`).bind(id),
      db.prepare(`DELETE FROM links WHERE doc_table = 'receipts' AND doc_id IN (${own})`).bind(id),
      db.prepare(`DELETE FROM receipts WHERE id IN (${own})`).bind(id),
      db.prepare("DELETE FROM links WHERE doc_table = 'fiscal_docs' AND doc_id = ?").bind(id),
      db.prepare('UPDATE receipts SET fiscal_doc_id = NULL WHERE fiscal_doc_id = ?').bind(id),
      db.prepare('DELETE FROM fiscal_docs WHERE id = ?').bind(id),
      audit(db, at, c.get('deviceId'), 'delete', 'fiscal_doc', id, before, null),
    ]);
    return c.json({ ok: true });
  });

  app.post('/api/fiscal-docs/:id/items', requireLive, (c) => saveItems(c, now, false));
  app.put('/api/fiscal-docs/:id/items', requireLive, (c) => saveItems(c, now, true));
};
