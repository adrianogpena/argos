import { ApiError, request } from './api.js';

export interface FiscalDoc {
  id: string;
  nif: string;
  buyerNif: string | null;
  date: string;
  docType: string | null;
  number: string | null;
  totalCents: number;
  check: 'ok' | 'diff' | null;
  cancelled: number;
  fromQr: number;
  fromEfatura: number;
  expenseId: string | null;
  expCategory: string | null;
  expLabel: string | null;
  expAuto: number | null;
  expNote: string | null;
  receiptId: string | null;
  nItems: number | null;
  receiptSource?: string | null;
}
export interface Merchant {
  nif: string;
  name: string | null;
  category: string | null;
}
export interface Person {
  nif: string;
  name: string | null;
}

export const merchantOf = (merchants: Merchant[], nif: string): Merchant | undefined =>
  merchants.find((m) => m.nif === nif);
export const personOf = (people: Person[], nif: string): Person | undefined => people.find((p) => p.nif === nif);

export const merchantName = (merchants: Merchant[], nif: string): string => merchantOf(merchants, nif)?.name || '';
export const issuerText = (d: FiscalDoc, merchants: Merchant[]): string =>
  merchantName(merchants, d.nif) || `NIF ${d.nif}`;
export const buyerText = (d: FiscalDoc, people: Person[]): string =>
  d.buyerNif ? personOf(people, d.buyerNif)?.name || `NIF ${d.buyerNif}` : 'sem NIF (consumidor final)';

/** Texto do gasto de Gastos a que a fatura está ligada (só leitura: faturas não alteram Gastos). */
export const expenseText = (d: FiscalDoc): string =>
  d.expenseId
    ? `${d.expCategory ?? 'Sem categoria'}${d.expLabel ? ` › ${d.expLabel}` : ''}${d.expAuto ? ' (a confirmar)' : ''}${d.expNote ? ` · ${d.expNote}` : ''}`
    : 'sem lançamento em Gastos';

export const sortDocs = (docs: FiscalDoc[]): FiscalDoc[] =>
  [...docs].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

export type Origin = 'all' | 'qr' | 'efatura';
export const byOrigin = (docs: FiscalDoc[], o: Origin): FiscalDoc[] =>
  o === 'qr' ? docs.filter((d) => d.fromQr) : o === 'efatura' ? docs.filter((d) => d.fromEfatura) : docs;

export const monthTotals = (docs: FiscalDoc[]): { count: number; totalCents: number } => {
  const live = docs.filter((d) => !d.cancelled);
  return { count: live.length, totalCents: live.reduce((s, d) => s + d.totalCents, 0) };
};

export const fetchDocs = async (month: string): Promise<FiscalDoc[]> => {
  const out: FiscalDoc[] = [];
  let after = 0;
  for (let i = 0; i < 50; i++) {
    const r = await request<{ items: FiscalDoc[]; next: number | null }>(
      `/api/fiscal-docs?month=${month}&limit=200&after=${after}`,
    );
    out.push(...r.items);
    if (r.next === null) break;
    after = r.next;
  }
  return out;
};

/** Mensagem do HUD/aviso para um erro ao salvar a fatura lida. */
export const saveErrorText = (e: unknown): string => {
  if (e instanceof ApiError) {
    const d = e.details as { reason?: string; store?: string } | undefined;
    if (e.kind === 'conflict' && d?.reason === 'duplicate') return 'Esta fatura já estava salva.';
    if (e.kind === 'conflict' && d?.reason === 'has_receipt')
      return `Já importada com itens (${d.store || 'fatura digital'}): não salvei.`;
    if (e.kind === 'auth') return 'Token recusado. Pareie de novo.';
    if (e.kind === 'mirror_readonly') return 'Espelho do Argos atual: somente leitura.';
    return e.message;
  }
  return e instanceof Error ? e.message : 'Não consegui salvar.';
};

/** Mês AAAA-MM de uma data AAAA-MM-DD. */
export const monthOf = (date: string): string => date.slice(0, 7);

export interface ReceiptsReport {
  month: string | null;
  stores: { store: string; n: number; paidCents: number; savingsCents: number }[];
  months: { month: string; n: number; paidCents: number }[];
  categories: { category: string; netCents: number }[];
  needs: { need: string; netCents: number }[];
  unlinked: number;
}
export interface PriceVolume {
  a: string;
  b: string;
  totalACents: number;
  totalBCents: number;
  diffCents: number;
  priceCents: number;
  volumeCents: number;
  newProductsCents: number;
  droppedCents: number;
  common: { key: string; name: string; priceEffectCents: number; volumeEffectCents: number }[];
}
