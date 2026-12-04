// Parser do QR fiscal português (A:valor*B:valor*...). Sem DOM nem rede. Valores em centavos.
import { type Cents, reconcile, toCents } from '../base/index.js';
import { QR_PROFILE } from './profiles.js';
import { type LinkableExpense, toReconTarget } from './receipt.js';

const KEY = /^(?:[A-H]|[I-K][1-8]|[L-S])$/;
const NUM = /^-?\d+(?:\.\d+)?$/;
const NUMERIC = (k: string): boolean => /^[I-K][2-8]$/.test(k) || /^[LMNOP]$/.test(k);
const money = (v: string | undefined): Cents => toCents(Number(v));

export class QrError extends Error {}

/** Texto bruto -> campos do QR (valores ainda como texto). Falha com mensagem clara. */
export function splitQr(raw: unknown): Record<string, string> {
  const text = String(raw ?? '').trim();
  if (!text) throw new QrError('QR vazio');
  const fields: Record<string, string> = {};
  for (const part of text.split('*')) {
    const i = part.indexOf(':');
    if (i < 1) throw new QrError(`Não é um QR fiscal: "${part.slice(0, 20)}"`);
    const k = part.slice(0, i);
    const v = part.slice(i + 1);
    if (!KEY.test(k)) throw new QrError(`Campo desconhecido no QR: ${k}`);
    if (k in fields) throw new QrError(`Campo repetido no QR: ${k}`);
    fields[k] = v;
  }
  return fields;
}

export type QrRecord = {
  id: string;
  nif: string;
  buyer: string | null;
  date: string;
  type: string | null;
  number: string;
  atcud: string;
  totalNetCents: Cents | null;
  totalVatCents: Cents | null;
  totalCents: Cents;
  check: 'ok' | 'diff' | null;
  raw: string;
  expenseId?: string;
};

/**
 * Texto bruto -> registro para o cofre (coleção receipt-qr). Lança QrError se faltar A, F, G, H ou O
 * ou se um valor for inválido. totalNetCents e totalVatCents ficam null quando o QR não traz o total de IVA (N).
 * IVA = soma dos campos por taxa; nota de crédito (NC) entra negativa.
 */
export function parseQr(raw: unknown): QrRecord {
  const f = splitQr(raw);
  for (const k of ['A', 'F', 'G', 'H', 'O']) if (!f[k]) throw new QrError(`Falta o campo obrigatório ${k}`);
  for (const [k, v] of Object.entries(f)) {
    if (NUMERIC(k) && v !== '' && !NUM.test(v)) throw new QrError(`Valor inválido em ${k}: ${v}`);
  }
  const A = f.A as string;
  const F = f.F as string;
  if (!/^\d{9}$/.test(A)) throw new QrError('NIF do emitente inválido (A)');
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(F);
  const d = m && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (
    !m ||
    !d ||
    d.getUTCFullYear() !== Number(m[1]) ||
    d.getUTCMonth() !== Number(m[2]) - 1 ||
    d.getUTCDate() !== Number(m[3])
  ) {
    throw new QrError(`Data inválida (F): ${F}`);
  }
  const sign = f.D === 'NC' ? -1 : 1; // nota de crédito = devolução: entra negativa, qualquer que seja o sinal no QR
  const total = Math.abs(money(f.O)) * sign + 0;
  // IVA: soma dos campos de IVA por taxa (I4, I6, I8; J e K nas regiões autónomas); alguns emitentes põem em N a soma das bases, não o IVA.
  const rate = Object.keys(f).filter((k) => /^[I-K][468]$/.test(k) && f[k] !== '');
  const vat0 = rate.length ? rate.reduce((t, k) => t + money(f[k]), 0) : f.N ? Math.abs(money(f.N)) : null;
  const vat = vat0 == null ? null : vat0 * sign + 0;
  // Conferência: bases (I2, I3, I5, I7, J e K idem) + não sujeito (L) + IVA + selo (M) devem somar o total.
  const bases = Object.keys(f).filter((k) => /^[I-K][2357]$/.test(k) && f[k] !== '');
  const check =
    !bases.length || vat0 == null
      ? null
      : Math.abs(
            bases.reduce((t, k) => t + Math.abs(money(f[k])), 0) +
              Math.abs(money(f.L || '0')) +
              vat0 +
              Math.abs(money(f.M || '0')) -
              Math.abs(total),
          ) <= 5
        ? 'ok'
        : 'diff';
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  return {
    id: `${A}-${f.H}`,
    nif: A,
    buyer: f.B && f.B !== '999999990' ? f.B : null, // NIF do comprador; null = consumidor final
    date,
    type: f.D || null,
    number: f.G as string,
    atcud: f.H as string,
    totalNetCents: vat == null ? null : total - vat,
    totalVatCents: vat,
    totalCents: total,
    check,
    raw: String(raw).trim(),
  };
}

type LinkableQr = { id: string; date: string; totalCents: Cents; expenseId?: string | undefined };

/**
 * Liga faturas do QR (id, date, totalCents) a lançamentos de Gastos com o mesmo valor, de 0 a 5 dias (motor `reconcile`, perfil `qr`).
 * `taken` = ids de lançamentos já ligados a outra fatura (receipts ou receipt-qr); o vínculo existente (`expenseId`) é mantido.
 * Nota de crédito (total negativo) não liga. Devolve Map id da fatura -> lançamento.
 */
export function linkQr(
  qrs: LinkableQr[],
  expenses: LinkableExpense[],
  taken: Iterable<string> = [],
): Map<string, LinkableExpense> {
  const used = new Set<string>([...taken, ...qrs.map((q) => q.expenseId).filter((x): x is string => Boolean(x))]);
  const byId = new Map(expenses.map((e) => [e.id, e]));
  const out = new Map<string, LinkableExpense>();
  for (const q of qrs) {
    const e = q.expenseId ? byId.get(q.expenseId) : undefined;
    if (e) out.set(q.id, e);
  }
  const open = qrs.filter((q) => q.totalCents > 0 && !(q.expenseId && byId.has(q.expenseId)));
  const matches = reconcile(
    open.map((q) => ({ id: q.id, date: q.date, amountCents: q.totalCents })),
    expenses.map(toReconTarget),
    QR_PROFILE,
    used,
  );
  for (const m of matches) out.set(m.docId, byId.get(m.targetId) as LinkableExpense);
  return out;
}

/** Fatura digital já importada (coleção receipts, com itens) que é a mesma compra: mesma data e mesmo valor pago. */
export const findReceipt = <R extends { date: string; paidCents: Cents }>(
  qr: { date: string; totalCents: Cents },
  receipts: R[],
): R | null =>
  qr.totalCents > 0 ? receipts.find((r) => r.date === qr.date && r.paidCents === qr.totalCents) || null : null;

/** Comerciante cadastrado para o NIF (coleção qr-merchants: id = NIF, name, category). */
export const merchantOf = <M extends { id: string }>(merchants: M[], nif: string): M | null =>
  merchants.find((m) => m.id === nif) || null;

export type MerchantResult =
  | { ok: false; error: 'nif' | 'name' }
  | { ok: true; rec: { id: string; name: string; category: string } };

/** Registro de comerciante; falha com a coluna que faltou. */
export function merchantRecord(input: { nif: unknown; name: unknown; category: unknown }): MerchantResult {
  const n = String(input.name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  const c = String(input.category ?? '')
    .trim()
    .slice(0, 40);
  if (!/^\d{9}$/.test(String(input.nif))) return { ok: false, error: 'nif' };
  if (!n) return { ok: false, error: 'name' };
  return { ok: true, rec: { id: String(input.nif), name: n, category: c } };
}

/** Pessoa cadastrada para o NIF do comprador (coleção qr-people: id = NIF, name). */
export const personOf = <P extends { id: string }>(people: P[], nif: string): P | null =>
  people.find((p) => p.id === nif) || null;
