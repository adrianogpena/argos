import { type Ctx, iso, num, type Out, type Row, str } from './engine.js';
import { link } from './expenses.js';
import type { Transform } from './simple.js';

const EPOCH = '1970-01-01T00:00:00.000Z';
const SOURCES = new Set(['pdf', 'transcript', 'qr-ocr']);
const LINE_KINDS = new Set(['item', 'deposit', 'discount']);

export const receipts: Transform = (r, ctx: Ctx) => {
  ctx.unmapped(r, [
    'month',
    'store',
    'branch',
    'date',
    'time',
    'doc',
    'gross',
    'savings',
    'paid',
    'payment',
    'card',
    'cardType',
    'nLines',
    'check',
    'file',
    'source',
    'qrId',
    'expenseId',
  ]);
  let source = str(r.source) ?? 'pdf';
  if (!SOURCES.has(source)) {
    ctx.add('invalid', `source: ${source}`);
    source = 'pdf';
  }
  const at = iso(r.updatedAt) ?? EPOCH;
  const row: Row = {
    id: r.id,
    store: String(r.store ?? ''),
    branch: str(r.branch),
    date: String(r.date ?? ''),
    time: str(r.time),
    doc: str(r.doc),
    gross_cents: ctx.cents('gross', r.gross),
    savings_cents: ctx.cents('savings', r.savings),
    paid_cents: ctx.cents('paid', r.paid) ?? 0,
    payment: str(r.payment),
    card_last4: str(r.card),
    card_type: str(r.cardType),
    n_lines: num(r.nLines),
    check_result: typeof r.check === 'string' ? r.check : r.check == null ? null : JSON.stringify(r.check),
    file: str(r.file),
    source,
    fiscal_doc_id: str(r.qrId),
    updated_at: at,
  };
  const outs: Out[] = [{ table: 'receipts', row }];
  if (r.expenseId) outs.push(link('receipt', 'receipts', r.id, 'expenses', String(r.expenseId), at));
  return outs;
};

export const receiptLines: Transform = (r, ctx: Ctx) => {
  ctx.unmapped(r, [
    'rid',
    'month',
    'store',
    'branch',
    'date',
    'time',
    'seq',
    'kind',
    'name',
    'pkey',
    'section',
    'flag',
    'vat',
    'qty',
    'weightKg',
    'unit',
    'gross',
    'discount',
    'net',
    'category',
    'need',
    'auto',
  ]);
  let kind = String(r.kind ?? 'item');
  if (!LINE_KINDS.has(kind)) {
    ctx.add('invalid', `kind: ${kind}`);
    kind = 'item';
  }
  const need = String(r.need ?? '');
  if (need !== '' && need !== 'essential' && need !== 'flexible') ctx.add('invalid', `need: ${need}`);
  const row: Row = {
    id: r.id,
    receipt_id: String(r.rid ?? ''),
    seq: num(r.seq) ?? 0,
    kind,
    name: String(r.name ?? ''),
    pkey: str(r.pkey),
    section: str(r.section),
    flag: str(r.flag),
    vat_bp: ctx.bp('vat', r.vat),
    qty: num(r.qty),
    weight_kg: num(r.weightKg),
    unit_cents: ctx.cents('unit', r.unit),
    gross_cents: ctx.cents('gross', r.gross),
    discount_cents: ctx.cents('discount', r.discount),
    net_cents: ctx.cents('net', r.net) ?? 0,
    category: str(r.category),
    need: need === 'essential' || need === 'flexible' ? need : '',
    auto: r.auto === false ? 0 : 1,
    updated_at: iso(r.updatedAt) ?? EPOCH,
  };
  return [{ table: 'receipt_lines', row }];
};

export const receiptQr: Transform = (r, ctx: Ctx) => {
  ctx.unmapped(r, [
    'nif',
    'buyer',
    'date',
    'type',
    'number',
    'atcud',
    'totalNet',
    'totalVat',
    'total',
    'check',
    'raw',
    'expenseId',
    'rid',
    'nItems',
  ]);
  const at = iso(r.updatedAt) ?? EPOCH;
  const check = str(r.check);
  if (check && check !== 'ok' && check !== 'diff') ctx.add('invalid', `check: ${check}`);
  const row: Row = {
    id: r.id,
    nif: String(r.nif ?? ''),
    buyer_nif: str(r.buyer),
    date: String(r.date ?? ''),
    doc_type: str(r.type),
    number: str(r.number),
    atcud: str(r.atcud),
    total_net_cents: ctx.cents('totalNet', r.totalNet),
    total_vat_cents: ctx.cents('totalVat', r.totalVat),
    total_cents: ctx.cents('total', r.total) ?? 0,
    check_result: check === 'ok' || check === 'diff' ? check : null,
    sector: null,
    issuer_name: null,
    cancelled: 0,
    from_qr: 1,
    from_efatura: 0,
    raw_qr: str(r.raw),
    updated_at: at,
  };
  const outs: Out[] = [{ table: 'fiscal_docs', row }];
  if (r.expenseId) outs.push(link('fiscal_doc', 'fiscal_docs', r.id, 'expenses', String(r.expenseId), at));
  return outs;
};

export const efatura: Transform = (r, ctx: Ctx) => {
  ctx.unmapped(r, ['nif', 'name', 'setor', 'num', 'tipo', 'date', 'total', 'vat', 'base', 'sit', 'expenseId']);
  const at = iso(r.updatedAt) ?? EPOCH;
  const sit = String(r.sit ?? '');
  const tipo = String(r.tipo ?? '');
  const row: Row = {
    id: r.id,
    nif: String(r.nif ?? ''),
    buyer_nif: null,
    date: String(r.date ?? ''),
    doc_type: str(tipo),
    number: str(r.num),
    atcud: null,
    total_net_cents: ctx.cents('base', r.base),
    total_vat_cents: ctx.cents('vat', r.vat),
    total_cents: ctx.cents('total', r.total) ?? 0,
    check_result: null,
    sector: str(r.setor),
    issuer_name: str(r.name),
    cancelled: /anulad/i.test(sit) ? 1 : 0,
    from_qr: 0,
    from_efatura: 1,
    raw_qr: null,
    updated_at: at,
  };
  const outs: Out[] = [{ table: 'fiscal_docs', row }];
  if (r.expenseId) outs.push(link('fiscal_doc', 'fiscal_docs', r.id, 'expenses', String(r.expenseId), at));
  return outs;
};

/**
 * Funde os `fiscal_docs` de mesmo id (QR × e-fatura): marca os dois `from_*`, completa os campos vazios com o outro lado
 * (o QR vence nos valores, a e-fatura traz nome, setor e situação) e deduplica `links` por (doc_table, doc_id).
 * Devolve as saídas fundidas e os ids que foram fundidos (para o relatório).
 */
export const mergeFiscal = (outs: readonly Out[]): { outs: Out[]; merged: string[] } => {
  const docs = new Map<string, Row>();
  const merged: string[] = [];
  const linkKeys = new Set<string>();
  const result: Out[] = [];
  for (const o of outs) {
    if (o.table === 'fiscal_docs') {
      const id = String(o.row.id);
      const prev = docs.get(id);
      if (!prev) {
        const row = { ...o.row };
        docs.set(id, row);
        result.push({ table: 'fiscal_docs', row });
        continue;
      }
      merged.push(id);
      for (const [k, v] of Object.entries(o.row)) {
        if (k === 'from_qr' || k === 'from_efatura') prev[k] = Number(prev[k]) || Number(v) ? 1 : 0;
        else if (k === 'cancelled') prev[k] = Number(prev[k]) || Number(v) ? 1 : 0;
        else if (k === 'updated_at') prev[k] = String(v) > String(prev[k]) ? v : (prev[k] as string);
        else if (prev[k] === null || prev[k] === undefined) prev[k] = v;
      }
      continue;
    }
    if (o.table === 'links') {
      const key = `${o.row.doc_table}|${o.row.doc_id}`;
      if (linkKeys.has(key)) continue;
      linkKeys.add(key);
    }
    result.push(o);
  }
  return { outs: result, merged };
};
