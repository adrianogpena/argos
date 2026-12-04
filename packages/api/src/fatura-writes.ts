import { type ReceiptSource, receiptRecords } from '@argos/core/documents';
import type { Hono } from 'hono';
import { z } from 'zod';
import { requireScope } from './auth.js';
import type { D1, Stmt } from './d1.js';
import { err } from './errors.js';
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

export const fiscalDocId = (d: {
  nif: string;
  atcud?: string | null | undefined;
  number?: string | null | undefined;
}) => `${d.nif}-${d.atcud || d.number}`;

type ReceiptRow = ReturnType<typeof receiptRecords>;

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

export const faturaWriteRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  app.use('/api/fiscal-docs', async (c, next) =>
    c.req.method === 'POST' ? requireScope(...WRITERS)(c, next) : next(),
  );
  app.use('/api/fiscal-docs/:id', async (c, next) => requireScope(...WRITERS)(c, next));
  app.use('/api/fiscal-docs/:id/items', async (c, next) => requireScope(...WRITERS)(c, next));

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
      db
        .prepare(
          'INSERT INTO fiscal_docs (id, nif, buyer_nif, date, doc_type, number, atcud, total_net_cents, total_vat_cents, total_cents, sector, issuer_name, cancelled, from_qr, from_efatura, raw_qr, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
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
          d.sector ?? null,
          d.issuerName ?? null,
          d.cancelled ? 1 : 0,
          d.fromQr ? 1 : 0,
          d.fromEfatura ? 1 : 0,
          d.rawQr ?? null,
          at,
        ),
      audit(db, at, c.get('deviceId'), 'insert', 'fiscal_doc', id, null, d),
    ]);
    return c.json({ ok: true, id }, 201);
  });

  app.delete('/api/fiscal-docs/:id', requireLive, async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const before = await db.prepare('SELECT * FROM fiscal_docs WHERE id = ?').bind(id).first();
    if (!before) return c.json(err('not_found', 'fiscal doc not found'), 404);
    const at = new Date(now()).toISOString();
    await db.batch([
      db.prepare("DELETE FROM links WHERE doc_table = 'fiscal_docs' AND doc_id = ?").bind(id),
      db.prepare('UPDATE receipts SET fiscal_doc_id = NULL WHERE fiscal_doc_id = ?').bind(id),
      db.prepare('DELETE FROM fiscal_docs WHERE id = ?').bind(id),
      audit(db, at, c.get('deviceId'), 'delete', 'fiscal_doc', id, before, null),
    ]);
    return c.json({ ok: true });
  });

  app.post('/api/fiscal-docs/:id/items', requireLive, async (c) => {
    const p = itemsSchema.safeParse(await c.req.json().catch(() => null));
    if (!p.success) return c.json(err('validation', 'invalid items'), 400);
    const db = c.env.DB;
    const id = c.req.param('id');
    const doc = await db
      .prepare('SELECT id, nif, date, total_cents, issuer_name FROM fiscal_docs WHERE id = ?')
      .bind(id)
      .first<{ id: string; nif: string; date: string; total_cents: number; issuer_name: string | null }>();
    if (!doc) return c.json(err('not_found', 'fiscal doc not found'), 404);
    if (await db.prepare('SELECT 1 AS x FROM receipts WHERE fiscal_doc_id = ?').bind(id).first())
      return c.json(err('conflict', 'fiscal doc already has items'), 409);
    const sum = p.data.items.reduce((s, i) => s + i.netCents, 0);
    if (sum !== doc.total_cents)
      return c.json(
        {
          ...err('sum_mismatch', 'items do not add up to the document total'),
          sumCents: sum,
          totalCents: doc.total_cents,
        },
        422,
      );
    const source: ReceiptSource = {
      store: doc.issuer_name || doc.nif,
      branch: '',
      date: doc.date,
      time: '',
      doc: id,
      grossCents: p.data.items.reduce((s, i) => s + i.grossCents, 0),
      savingsCents: 0,
      paidCents: doc.total_cents,
      payment: '',
      card: '',
      cardType: '',
      items: p.data.items.map(({ weightKg, vat, ...i }) => ({
        ...i,
        ...(weightKg !== undefined && { weightKg }),
        ...(vat !== undefined && { vat }),
      })),
      check: { ok: true, sumCents: sum, diffCents: 0 },
    };
    const rec = receiptRecords(source);
    if (await db.prepare('SELECT 1 AS x FROM receipts WHERE id = ?').bind(rec.receipt.id).first())
      return c.json(err('conflict', 'receipt already exists'), 409);
    const at = new Date(now()).toISOString();
    await db.batch([
      ...receiptStmts(db, rec, 'qr-ocr', id, null, at),
      audit(db, at, c.get('deviceId'), 'insert', 'receipt', rec.receipt.id, null, {
        fiscalDocId: id,
        lines: rec.lines.length,
      }),
    ]);
    return c.json({ ok: true, receiptId: rec.receipt.id, lines: rec.lines.length }, 201);
  });
};
