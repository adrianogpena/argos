import type { V1Record } from './engine.js';
import type { V2Reader } from './sums.js';

export type FieldMismatch = { table: string; id: string; field: string; v1: string; v2: string };
export type FieldsReport = {
  checked: Record<string, number>;
  mismatches: FieldMismatch[];
  green: boolean;
};

type Rec = Record<string, unknown>;
type Spec = { collection: string; table: string; fields: Record<string, (x: Rec) => unknown> };

const orNull = (x: unknown): unknown => (x === undefined || x === '' ? null : x);
const numOrNull = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const flag = (x: unknown): number => (x ? 1 : 0);

const EXPENSE_SOURCES = new Set(['bank', 'card', 'coverflex', 'manual']);
const CHARGES = new Set(['interest', 'stamp', 'fee']);
const RECEIPT_SOURCES = new Set(['pdf', 'transcript', 'qr-ocr']);

const expenseSource = (x: Rec): string => {
  const s = String(orNull(x.source) ?? (x.card ? 'card' : x.coverflex ? 'coverflex' : 'manual'));
  return EXPENSE_SOURCES.has(s) ? s : 'manual';
};
const inst = (x: Rec): Rec | null => (x.inst && typeof x.inst === 'object' ? (x.inst as Rec) : null);

/** Campos que a transformação infere ou normaliza, comparados registro a registro. Só enumerações, flags e ids: nada de texto digitado. */
const SPECS: Spec[] = [
  {
    collection: 'expenses',
    table: 'expenses',
    fields: {
      source: expenseSource,
      raw_table: (x) => (expenseSource(x) === 'bank' ? 'bank_lines' : null),
      raw_id: (x) => (expenseSource(x) === 'bank' ? x.id : null),
      charge_kind: (x) => (CHARGES.has(String(x.ck)) ? x.ck : null),
      need: (x) => (x.need === 'essential' || x.need === 'flexible' ? x.need : ''),
      auto: (x) => flag(x.auto),
      inst_of: (x) => numOrNull(inst(x)?.of),
      inst_n: (x) => numOrNull(inst(x)?.n),
      inst_last: (x) => (inst(x) ? flag(inst(x)?.last) : null),
    },
  },
  {
    collection: 'receipts',
    table: 'receipts',
    fields: {
      source: (x) => (RECEIPT_SOURCES.has(String(x.source)) ? x.source : 'pdf'),
      fiscal_doc_id: (x) => orNull(x.qrId),
    },
  },
  {
    collection: 'car-fuel',
    table: 'car_fuel',
    fields: { full: (x) => flag(x.full !== false) },
  },
  {
    collection: 'health-results',
    table: 'health_results',
    fields: { exam_id: (x) => String(x.source ?? ''), member_id: (x) => String(x.member ?? '') },
  },
];

const show = (x: unknown): string => (x === null || x === undefined ? 'null' : String(x));

type Link = { collection: string; table: string; doc: string; kind: string; docTable: string; v1Field: string };
const LINKS: Link[] = [
  { collection: 'expenses', table: 'expenses', doc: 'receiptId', kind: 'receipt', docTable: 'receipts', v1Field: 'id' },
  {
    collection: 'expenses',
    table: 'expenses',
    doc: 'qrId',
    kind: 'fiscal_doc',
    docTable: 'fiscal_docs',
    v1Field: 'id',
  },
];

/** Compara, por id, as colunas inferidas e confere que cada vínculo do v1 existe no v2. Devolve só ids, nomes de campo e valores enumerados. */
export const runFields = async (data: Record<string, readonly V1Record[]>, v2: V2Reader): Promise<FieldsReport> => {
  const checked: Record<string, number> = {};
  const mismatches: FieldMismatch[] = [];
  for (const spec of SPECS) {
    const rows = new Map((await v2.table(spec.table)).map((r) => [String(r.id), r]));
    for (const rec of data[spec.collection] ?? []) {
      checked[spec.table] = (checked[spec.table] ?? 0) + 1;
      const got = rows.get(rec.id);
      if (!got) {
        mismatches.push({ table: spec.table, id: rec.id, field: '(registro)', v1: 'existe', v2: 'ausente' });
        continue;
      }
      for (const [field, expected] of Object.entries(spec.fields)) {
        const e = orNull(expected(rec));
        const g = orNull(got[field]);
        if (show(e) !== show(g)) mismatches.push({ table: spec.table, id: rec.id, field, v1: show(e), v2: show(g) });
      }
    }
  }
  const links = (await v2.table('links')) as Rec[];
  const have = new Set(links.map((l) => `${l.kind}|${l.doc_table}|${l.doc_id}|${l.target_table}|${l.target_id}`));
  for (const l of LINKS) {
    for (const rec of data[l.collection] ?? []) {
      const doc = orNull(rec[l.doc]);
      if (doc === null) continue;
      checked.links = (checked.links ?? 0) + 1;
      if (!have.has(`${l.kind}|${l.docTable}|${doc}|${l.table}|${rec.id}`))
        mismatches.push({ table: 'links', id: rec.id, field: l.kind, v1: 'existe', v2: 'ausente' });
    }
  }
  return { checked, mismatches, green: mismatches.length === 0 };
};

export const fieldsMarkdown = (r: FieldsReport, date: string): string =>
  [
    `# Campos inferidos v1 × v2 — ${date}`,
    '',
    `Resultado: **${r.green ? 'VERDE' : 'NÃO VERDE'}** (${Object.entries(r.checked)
      .map(([t, n]) => `${t} ${n}`)
      .join(', ')}; ${r.mismatches.length} divergentes)`,
    '',
    '| Tabela | Id | Campo | v1 | v2 |',
    '|---|---|---|---|---|',
    ...(r.mismatches.length
      ? r.mismatches.slice(0, 200).map((m) => `| ${m.table} | ${m.id} | ${m.field} | ${m.v1} | ${m.v2} |`)
      : ['| — | — | — | — | — |']),
    '',
  ].join('\n');
