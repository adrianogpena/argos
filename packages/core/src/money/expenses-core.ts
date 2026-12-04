import { type Cents, parseCents } from '../base/index.js';
import type { Expense, Installment, Need } from './types.js';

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

/** Rótulo livre e curto que detalha a categoria (Transporte → Combustível). Vazio = sem rótulo. */
export const cleanLabel = (l: unknown): string =>
  String(l ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);

export type ExpenseInput = {
  id: string;
  date?: unknown;
  amountCents?: unknown;
  /** euros, aceita vírgula decimal; só vale se `amountCents` faltar */
  amount?: unknown;
  category?: unknown;
  note?: unknown;
  need?: unknown;
  source?: unknown;
  auto?: unknown;
  key?: unknown;
  motivo?: unknown;
  label?: unknown;
  card?: unknown;
  coverflex?: unknown;
  ck?: unknown;
  inst?: { of?: unknown; n?: unknown; leftCents?: unknown; last?: unknown } | null;
};

export type ExpenseRecordResult = { ok: true; rec: Expense } | { ok: false; error: 'date' | 'amount' | 'category' };

export function expenseRecord(e: ExpenseInput): ExpenseRecordResult {
  const date = String(e.date || '');
  const cents = e.amountCents !== undefined ? Math.round(Number(e.amountCents)) : parseCents(e.amount);
  const category = String(e.category || '')
    .trim()
    .slice(0, 40);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'date' };
  if (!(cents > 0 && cents < 1e9)) return { ok: false, error: 'amount' };
  if (!category) return { ok: false, error: 'category' };
  const rec: Expense = {
    id: e.id,
    date,
    amountCents: cents,
    category,
    note: String(e.note || '')
      .trim()
      .slice(0, 120),
    need: e.need === 'essential' || e.need === 'flexible' ? e.need : '',
  };
  if (e.source) rec.source = String(e.source).slice(0, 12);
  if (e.auto) rec.auto = true;
  if (e.key) rec.key = String(e.key).slice(0, 40);
  if (e.auto && e.motivo) rec.motivo = String(e.motivo).slice(0, 30);
  const label = cleanLabel(e.label);
  if (label) rec.label = label;
  if (e.card) rec.card = true;
  if (e.coverflex) rec.coverflex = true;
  if (e.ck === 'interest' || e.ck === 'stamp' || e.ck === 'fee') rec.ck = e.ck;
  if (e.inst && typeof e.inst === 'object') {
    const of = Math.round(Number(e.inst.of));
    const n = Math.round(Number(e.inst.n));
    const left = Number(e.inst.leftCents);
    if (of >= 1 && of <= 120 && n >= 0 && n <= of) {
      const inst: Installment = { of, n };
      if (e.inst.leftCents !== undefined && Number.isFinite(left) && left >= 0) inst.leftCents = Math.round(left);
      if (e.inst.last) inst.last = true;
      rec.inst = inst;
    }
  }
  return { ok: true, rec };
}

type Dated = { date: string; amountCents: Cents };

/** Essencial, flexível e sem tipo definido, no mês. */
export function needSplit(items: (Dated & { need?: Need | '' })[], month: string) {
  const out = { essential: 0, flexible: 0, none: 0 };
  for (const x of items) {
    if (x.date.startsWith(month))
      out[x.need === 'essential' || x.need === 'flexible' ? x.need : 'none'] += x.amountCents;
  }
  return out;
}

const monthKeyOf = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/** Totals per month, oldest first, with empty months filled in between so the time axis is honest. */
export function monthly(items: Dated[], months = 12, now: Date = new Date()) {
  const totals = new Map<string, number>();
  for (const x of items) {
    const k = x.date.slice(0, 7);
    totals.set(k, (totals.get(k) || 0) + x.amountCents);
  }
  const out: { month: string; total: Cents }[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const k = monthKeyOf(new Date(now.getFullYear(), now.getMonth() - i, 1));
    out.push({ month: k, total: totals.get(k) || 0 });
  }
  return out;
}

/** One month broken down by category, largest first. month = 'YYYY-MM', or null for everything. */
export function byCategory(items: (Dated & { category: string })[], month: string | null) {
  const m = new Map<string, number>();
  for (const x of items)
    if (!month || x.date.startsWith(month)) m.set(x.category, (m.get(x.category) || 0) + x.amountCents);
  const total = [...m.values()].reduce((a, b) => a + b, 0);
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([category, amountCents]) => ({ category, amountCents, share: total ? amountCents / total : 0 }));
}

export const monthTotal = (items: Dated[], month: string): Cents =>
  items.filter((x) => x.date.startsWith(month)).reduce((s, x) => s + x.amountCents, 0);

/** Change against the previous month, as a fraction; null when there is nothing to compare. */
export function delta(items: Dated[], month: string): number | null {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const prev = monthKeyOf(new Date(y, m - 2, 1));
  const p = monthTotal(items, prev);
  const c = monthTotal(items, month);
  return p ? (c - p) / p : null;
}

export const categoriesIn = (items: { category: string }[], extra: string[] = DEFAULT_CATEGORIES): string[] => [
  ...new Set([...extra, ...items.map((x) => x.category)]),
];

const fold = (s: unknown): string =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Opções do dropdown de categoria: padrões + as já usadas, sem repetir por caixa/acento ("mercado" = "Mercado"),
 * sem "Sem categoria", em ordem alfabética. `Outros` vai por último.
 */
export function categoryOptions(items: { category: string }[], extra: string[] = DEFAULT_CATEGORIES): string[] {
  const seen = new Map<string, string>();
  for (const c of [...extra, ...items.map((x) => x.category)]) {
    const name = String(c ?? '').trim();
    const k = fold(name);
    if (name && k !== 'sem categoria' && !seen.has(k)) seen.set(k, name);
  }
  return [...seen.values()].sort(
    (a, b) => Number(fold(a) === 'outros') - Number(fold(b) === 'outros') || a.localeCompare(b, 'pt'),
  );
}

/** Nome digitado para uma categoria nova: se já existe (ignorando caixa/acento), devolve a grafia existente. */
export function canonicalCategory(name: unknown, options: string[]): string {
  const n = String(name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  const k = fold(n);
  return options.find((o) => fold(o) === k) || n;
}

/** Categoria e, dentro dela, rótulo (sem rótulo = ""), no mês (ou tudo, com month=null). Maiores primeiro. */
export function byLabel(items: (Dated & { category: string; label?: string })[], month: string | null) {
  const cats = new Map<string, { category: string; amountCents: Cents; labels: Map<string, Cents> }>();
  for (const x of items) {
    if (month && !x.date.startsWith(month)) continue;
    const c = cats.get(x.category) || { category: x.category, amountCents: 0, labels: new Map<string, Cents>() };
    c.amountCents += x.amountCents;
    const l = cleanLabel(x.label);
    c.labels.set(l, (c.labels.get(l) || 0) + x.amountCents);
    cats.set(x.category, c);
  }
  return [...cats.values()]
    .sort((a, b) => b.amountCents - a.amountCents)
    .map((c) => ({
      category: c.category,
      amountCents: c.amountCents,
      labels: [...c.labels].sort((a, b) => b[1] - a[1]).map(([label, amountCents]) => ({ label, amountCents })),
    }));
}

/** Rótulos já usados, para sugerir no formulário (os da categoria dada primeiro). */
export function labelOptions(items: { category: string; label?: string }[], category: string): string[] {
  const seen = new Map<string, { n: number; cat: boolean }>();
  for (const x of items) {
    const l = cleanLabel(x.label);
    if (!l) continue;
    const v = seen.get(l) || { n: 0, cat: false };
    v.n++;
    if (x.category === category) v.cat = true;
    seen.set(l, v);
  }
  return [...seen]
    .sort((a, b) => Number(b[1].cat) - Number(a[1].cat) || b[1].n - a[1].n || a[0].localeCompare(b[0], 'pt'))
    .map(([l]) => l);
}

const fmtCents = (c: Cents): string => `${(c / 100).toFixed(2).replace('.', ',')} €`;

/** Texto curto do parcelamento de um gasto do cartão: "Parcela 2/6 · faltam 133,56 €", "Última parcela" ou "Compra em 6x". */
export function instText(inst: Installment | undefined | null, fmt: (cents: Cents) => string = fmtCents): string {
  if (!inst) return '';
  const left = inst.leftCents != null ? ` · faltam ${fmt(inst.leftCents)}` : '';
  if (inst.last) return `Última parcela (${inst.n}/${inst.of}) · quitado`;
  if (!inst.n) return `Compra em ${inst.of}x${left}`;
  return `Parcela ${inst.n}/${inst.of}${left}`;
}
