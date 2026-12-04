import { bool, type Ctx, iso, num, type Out, type Row, str } from './engine.js';
import type { Transform } from './simple.js';

export const DEFAULT_CATEGORIES = [
  'Moradia',
  'Contas',
  'Mercado',
  'Restaurantes',
  'Transporte',
  'Saúde',
  'Seguros',
  'Impostos',
  'Lazer',
  'Assinaturas',
  'Educação',
  'Outros',
];

const SOURCES = new Set(['bank', 'card', 'coverflex', 'manual']);
const CHARGES = new Set(['interest', 'stamp', 'fee']);
const EPOCH = '1970-01-01T00:00:00.000Z';

const needOf = (ctx: Ctx, v: unknown): string => {
  const s = String(v ?? '');
  if (s === '' || s === 'essential' || s === 'flexible') return s;
  ctx.add('invalid', `need: ${s}`);
  return '';
};

export const link = (
  kind: string,
  docTable: string,
  docId: string,
  targetTable: string,
  targetId: string,
  at: string,
  confirmed = 1,
): Out => ({
  table: 'links',
  row: {
    kind,
    doc_table: docTable,
    doc_id: docId,
    target_table: targetTable,
    target_id: targetId,
    rule: 'legacy',
    confidence: 1,
    confirmed,
    created_at: at,
    created_by: 'migrate',
  },
});

export const expenses: Transform = (r, ctx) => {
  ctx.unmapped(r, [
    'date',
    'amount',
    'category',
    'note',
    'need',
    'source',
    'auto',
    'key',
    'motivo',
    'label',
    'card',
    'coverflex',
    'ck',
    'inst',
    'receiptId',
    'qrId',
  ]);
  let source = str(r.source) ?? (r.card ? 'card' : r.coverflex ? 'coverflex' : 'manual');
  if (!SOURCES.has(source)) {
    ctx.add('invalid', `source: ${source}`);
    source = 'manual';
  }
  let ck = str(r.ck);
  if (ck && !CHARGES.has(ck)) {
    ctx.add('invalid', `ck: ${ck}`);
    ck = null;
  }
  const inst = (r.inst ?? null) as Record<string, unknown> | null;
  const at = iso(r.updatedAt) ?? EPOCH;
  const row: Row = {
    id: r.id,
    date: String(r.date ?? ''),
    amount_cents: ctx.cents('amount', r.amount) ?? 0,
    category: str(r.category),
    label: str(r.label),
    need: needOf(ctx, r.need),
    note: str(r.note),
    source,
    auto: bool(r.auto),
    motivo: str(r.motivo),
    merchant_key: str(r.key),
    raw_table: source === 'bank' ? 'bank_lines' : null,
    raw_id: source === 'bank' ? r.id : null,
    charge_kind: ck,
    inst_of: inst ? num(inst.of) : null,
    inst_n: inst ? num(inst.n) : null,
    inst_left: inst ? ctx.cents('inst.left', inst.left) : null,
    inst_last: inst ? bool(inst.last) : null,
    rev: 1,
    created_at: at,
    updated_at: at,
  };
  const outs: Out[] = [{ table: 'expenses', row }];
  if (r.receiptId) outs.push(link('receipt', 'receipts', String(r.receiptId), 'expenses', r.id, at));
  if (r.qrId) outs.push(link('fiscal_doc', 'fiscal_docs', String(r.qrId), 'expenses', r.id, at));
  return outs;
};

/** Categorias usadas pelos gastos e regras que não estão na lista fixa entram como não-embutidas: a FK exige que existam. */
export const categoryRows = (outs: readonly Out[]): Row[] => {
  const used = new Set<string>();
  for (const o of outs) {
    if (o.table !== 'expenses' && o.table !== 'expense_rules') continue;
    const c = o.row.category;
    if (typeof c === 'string' && c) used.add(c);
  }
  const rows: Row[] = DEFAULT_CATEGORIES.map((name, i) => ({ name, sort: i, builtin: 1 }));
  let sort = DEFAULT_CATEGORIES.length;
  for (const name of [...used].sort()) {
    if (!DEFAULT_CATEGORIES.includes(name)) rows.push({ name, sort: sort++, builtin: 0 });
  }
  return rows;
};
