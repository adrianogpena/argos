import { estimateWrites, type Issue, MAX_DAILY_WRITES, type MirrorEntry, type V1Record } from './engine.js';
import { type Batch, buildSync, planBatches, type Summary } from './sync.js';

/** O que o sync e o parity precisam do v2; a CLI implementa com `fetch`, os testes com `app.request`. */
export type V2Client = {
  hashes(collection: string): Promise<MirrorEntry[]>;
  batch(b: Batch): Promise<void>;
};

export type IssueSummary = Record<string, Record<string, number>>;
export type SyncReport = {
  applied: boolean;
  summary: Summary;
  batches: number;
  estimatedWrites: number;
  issues: IssueSummary;
  unmappedFields: Record<string, string[]>;
  merged: string[];
};

/** Contagens por coleção e tipo; só os nomes dos campos não mapeados aparecem, nunca valores. */
export const summarizeIssues = (
  issues: readonly Issue[],
): { counts: IssueSummary; unmapped: Record<string, string[]> } => {
  const counts: IssueSummary = {};
  const unmapped: Record<string, Set<string>> = {};
  for (const i of issues) {
    const c = counts[i.collection] ?? {};
    c[i.kind] = (c[i.kind] ?? 0) + 1;
    counts[i.collection] = c;
    if (i.kind === 'unmapped_field') {
      const set = unmapped[i.collection] ?? new Set<string>();
      set.add(i.detail);
      unmapped[i.collection] = set;
    }
  }
  return { counts, unmapped: Object.fromEntries(Object.entries(unmapped).map(([k, v]) => [k, [...v].sort()])) };
};

const mirrorOf = async (v2: V2Client, collections: Iterable<string>): Promise<Record<string, MirrorEntry[]>> => {
  const out: Record<string, MirrorEntry[]> = {};
  for (const c of collections) out[c] = await v2.hashes(c);
  return out;
};

/** Sem `apply` só planeja (dry-run). Com `apply` envia os lotes em ordem e recusa o que passar da cota diária de gravações. */
export const runSync = async (
  data: Record<string, readonly V1Record[]>,
  v2: V2Client,
  opts: { apply: boolean; only?: readonly string[] | undefined; onBatch?: (b: Batch, i: number, n: number) => void },
): Promise<SyncReport> => {
  const built = buildSync(data);
  const planned = planBatches(built, await mirrorOf(v2, built.items.keys()));
  const { summary } = planned;
  const batches = opts.only ? planned.batches.filter((b) => opts.only?.includes(b.collection)) : planned.batches;
  const rows = batches.reduce((n, b) => n + b.upsert.reduce((m, it) => m + it.rows.length, 0) + b.remove.length, 0);
  const estimatedWrites = estimateWrites(rows, 2);
  if (opts.apply && estimatedWrites > MAX_DAILY_WRITES)
    throw new Error(
      `estimativa de ${estimatedWrites} gravações passa do limite de ${MAX_DAILY_WRITES}; envie em dias separados`,
    );
  if (opts.apply)
    for (const [i, b] of batches.entries()) {
      opts.onBatch?.(b, i + 1, batches.length);
      await v2.batch(b);
    }
  const { counts, unmapped } = summarizeIssues(built.issues);
  return {
    applied: opts.apply,
    summary,
    batches: batches.length,
    estimatedWrites,
    issues: counts,
    unmappedFields: unmapped,
    merged: built.merged,
  };
};

export type ParityRow = {
  collection: string;
  v1: number;
  v2: number;
  missing: string[];
  extra: string[];
  divergent: string[];
};
export type ParityReport = {
  rows: ParityRow[];
  green: boolean;
  issues: IssueSummary;
  unmappedFields: Record<string, string[]>;
  merged: string[];
};

/** Compara o v1 transformado com o espelho do v2 por hash de registro: ausente, sobrando e divergente. */
export const runParity = async (data: Record<string, readonly V1Record[]>, v2: V2Client): Promise<ParityReport> => {
  const built = buildSync(data);
  const mirror = await mirrorOf(v2, built.items.keys());
  const rows: ParityRow[] = [];
  for (const [collection, items] of built.items) {
    const m = new Map((mirror[collection] ?? []).map((e) => [e.legacyId, e.srcHash]));
    const seen = new Set<string>();
    const missing: string[] = [];
    const divergent: string[] = [];
    for (const it of items) {
      seen.add(it.legacyId);
      const h = m.get(it.legacyId);
      if (h === undefined) missing.push(it.legacyId);
      else if (h !== it.srcHash) divergent.push(it.legacyId);
    }
    rows.push({
      collection,
      v1: items.length,
      v2: m.size,
      missing,
      extra: [...m.keys()].filter((k) => !seen.has(k)),
      divergent,
    });
  }
  const { counts, unmapped } = summarizeIssues(built.issues);
  const clean = rows.every((r) => !r.missing.length && !r.extra.length && !r.divergent.length);
  const noIssues = Object.keys(counts).length === 0;
  return { rows, green: clean && noIssues, issues: counts, unmappedFields: unmapped, merged: built.merged };
};

const sample = (ids: string[]) => (ids.length ? `${ids.length} (ex.: ${ids.slice(0, 10).join(', ')})` : '0');

/** Markdown do relatório; vai para `~/.argos/v2/parity/` (fora do git). Mostra ids, nunca conteúdo dos registros. */
export const parityMarkdown = (r: ParityReport, date: string): string => {
  const lines = [
    `# Paridade v1 × v2 — ${date}`,
    '',
    `Resultado: **${r.green ? 'VERDE' : 'NÃO VERDE'}**`,
    '',
    '| Coleção | v1 | v2 | Ausentes | Sobrando | Divergentes |',
    '|---|---|---|---|---|---|',
  ];
  for (const x of r.rows)
    lines.push(
      `| ${x.collection} | ${x.v1} | ${x.v2} | ${sample(x.missing)} | ${sample(x.extra)} | ${sample(x.divergent)} |`,
    );
  lines.push('', '## Avisos da transformação', '');
  const cols = Object.keys(r.issues);
  if (!cols.length) lines.push('Nenhum.');
  for (const c of cols) {
    lines.push(
      `- ${c}: ${Object.entries(r.issues[c] ?? {})
        .map(([k, n]) => `${k} ${n}`)
        .join(', ')}`,
    );
    if (r.unmappedFields[c]?.length) lines.push(`  - campos não mapeados: ${r.unmappedFields[c]?.join(', ')}`);
  }
  lines.push('', '## Fusões QR × e-fatura', '', r.merged.length ? `${r.merged.length} documento(s)` : 'Nenhuma.');
  lines.push(
    '',
    '_Esta versão compara hashes do espelho. Somas por mês e relatórios entram quando a API de leitura existir._',
    '',
  );
  return lines.join('\n');
};
