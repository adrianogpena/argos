import { ALL_TRANSFORMS, LOAD_ORDER } from './all.js';
import { Ctx, type Issue, type MirrorEntry, type Out, type Row, srcHash, type V1Record } from './engine.js';
import { categoryRows } from './expenses.js';
import { mergeFiscal } from './receipts.js';

export const CATEGORIES = '$categories';
export const MAX_BATCH = 500;

export type SyncItem = { legacyId: string; srcHash: string; srcUpdatedAt: string | null; rows: Out[] };
export type Built = {
  /** Itens por coleção, na ordem de carga (`$categories` primeiro). */
  items: Map<string, SyncItem[]>;
  issues: Issue[];
  merged: string[];
};
export type Batch = { collection: string; upsert: SyncItem[]; remove: string[] };

const FISCAL = new Set(['receipt-qr', 'efatura']);

/** Transforma o export v1 inteiro; nada é enviado aqui. Coleções sem transformação (`unir-net`, `zz-probe`) são ignoradas. */
export const buildSync = (data: Record<string, readonly V1Record[]>): Built => {
  const issues: Issue[] = [];
  const perRecord: { col: string; rec: V1Record; outs: Out[] }[] = [];
  for (const col of LOAD_ORDER) {
    const t = ALL_TRANSFORMS[col];
    if (!t) continue;
    for (const rec of data[col] ?? []) {
      const ctx = new Ctx(col, rec.id);
      perRecord.push({ col, rec, outs: t(rec, ctx) });
      issues.push(...ctx.issues);
    }
  }

  const fiscalOuts = perRecord
    .filter((p) => FISCAL.has(p.col))
    .flatMap((p) => p.outs.filter((o) => o.table === 'fiscal_docs'));
  const { outs: fiscalMerged, merged } = mergeFiscal(fiscalOuts);
  const mergedRow = new Map(fiscalMerged.map((o) => [String(o.row.id), o.row]));
  const mergedSet = new Set(merged);
  const hashOf = new Map(
    perRecord.filter((p) => FISCAL.has(p.col)).map((p) => [`${p.col}|${p.rec.id}`, srcHash(p.rec)]),
  );

  const claimed = new Set<string>();
  const items = new Map<string, SyncItem[]>([[CATEGORIES, []]]);
  const all: Out[] = [];
  for (const { col, rec, outs } of perRecord) {
    const rows: Out[] = [];
    for (const o of outs) {
      if (o.table === 'links') {
        const key = `${o.row.doc_table}|${o.row.doc_id}`;
        if (claimed.has(key)) continue;
        claimed.add(key);
        rows.push({ table: 'links', row: { ...o.row, created_by: `migrate:${col}:${rec.id}` } });
      } else if (o.table === 'fiscal_docs') {
        rows.push({ table: 'fiscal_docs', row: { ...(mergedRow.get(String(o.row.id)) as Row) } });
      } else rows.push(o);
    }
    all.push(...rows);
    let hash = srcHash(rec);
    if (FISCAL.has(col) && mergedSet.has(rec.id)) {
      const other = col === 'efatura' ? 'receipt-qr' : 'efatura';
      hash = srcHash({ id: rec.id, self: hash, partner: hashOf.get(`${other}|${rec.id}`) ?? '' });
    }
    const list = items.get(col) ?? [];
    list.push({
      legacyId: rec.id,
      srcHash: hash,
      srcUpdatedAt: rec.updatedAt ? new Date(rec.updatedAt).toISOString() : null,
      rows,
    });
    items.set(col, list);
  }
  items.set(
    CATEGORIES,
    categoryRows(all).map((row) => ({
      legacyId: String(row.name),
      srcHash: srcHash({ id: String(row.name), ...row }),
      srcUpdatedAt: null,
      rows: [{ table: 'categories', row }],
    })),
  );
  const ordered = new Map<string, SyncItem[]>();
  for (const c of [CATEGORIES, ...LOAD_ORDER]) if (items.has(c)) ordered.set(c, items.get(c) as SyncItem[]);
  return { items: ordered, issues, merged };
};

export type Summary = Record<string, { insert: number; update: number; remove: number; same: number }>;

/**
 * Compara com o espelho e monta os lotes: primeiro as gravações na ordem de carga, depois as remoções em ordem
 * inversa (para as FKs). Idempotente: sem diferença, nenhum lote.
 */
export const planBatches = (
  built: Built,
  mirror: Record<string, readonly MirrorEntry[]>,
): { batches: Batch[]; summary: Summary } => {
  const summary: Summary = {};
  const ups: Batch[] = [];
  const rems: Batch[] = [];
  const cols = [...built.items.keys()];
  for (const col of [...new Set([...cols, ...Object.keys(mirror)])]) {
    const items = built.items.get(col) ?? [];
    const m = new Map((mirror[col] ?? []).map((e) => [e.legacyId, e.srcHash]));
    const seen = new Set<string>();
    const changed: SyncItem[] = [];
    let ins = 0;
    let upd = 0;
    let same = 0;
    for (const it of items) {
      seen.add(it.legacyId);
      const old = m.get(it.legacyId);
      if (old === undefined) {
        ins++;
        changed.push(it);
      } else if (old !== it.srcHash) {
        upd++;
        changed.push(it);
      } else same++;
    }
    const removed = [...m.keys()].filter((id) => !seen.has(id));
    summary[col] = { insert: ins, update: upd, remove: removed.length, same };
    for (let i = 0; i < changed.length; i += MAX_BATCH)
      ups.push({ collection: col, upsert: changed.slice(i, i + MAX_BATCH), remove: [] });
    for (let i = 0; i < removed.length; i += MAX_BATCH)
      rems.push({ collection: col, upsert: [], remove: removed.slice(i, i + MAX_BATCH) });
  }
  const rank = (c: string) => (cols.indexOf(c) < 0 ? -1 : cols.indexOf(c));
  rems.sort((a, b) => rank(b.collection) - rank(a.collection));
  return { batches: [...ups, ...rems], summary };
};
