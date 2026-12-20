import type { Cents } from '../base/index.js';

/** Transação como o Enable Banking devolve (só os campos que usamos). */
export type EbTransaction = {
  status?: string;
  entry_reference?: string | null;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  transaction_amount?: { amount?: string | number; currency?: string } | null;
  credit_debit_indicator?: string | null;
  creditor?: { name?: string | null } | null;
  debtor?: { name?: string | null } | null;
  remittance_information?: string[] | null;
  note?: string | null;
};

/** `file` das linhas vindas da sincronização com o banco (as do extrato em PDF têm outro nome ou nenhum). */
export const OPEN_BANKING_FILE = 'open-banking';
/** Tipo de conta do banco (`cash_account_type` do Enable Banking, simplificado). */
export type AccountKind = 'cash' | 'savings' | 'card';

export type OpenLine = {
  date: string;
  valueDate?: string;
  desc: string;
  amountCents: Cents;
  /** `entry_reference` do banco: estável na conta à ordem; no cartão muda a cada consulta. */
  ref?: string;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Lançamento cancelado/rejeitado nunca moveu dinheiro; pendente ainda não foi contabilizado. */
const SKIP = new Set(['CNCL', 'RJCT', 'PDNG', 'PENDING', 'HOLD', 'SCHD']);

/** "12,34" ou "12.34" (também negativo) -> centavos inteiros; null se inválido. */
export const parseAmountCents = (v: string | number | undefined | null): Cents | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim().replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const [i = '0', f = ''] = s.replace('-', '').split('.');
  const cents = Number(i) * 100 + Number(f.padEnd(2, '0'));
  return neg ? -cents : cents;
};

/**
 * Transação do banco -> linha do extrato (valor com sinal: saída negativa). Null se não contabilizada ou ilegível.
 * A descrição junta o nome da contraparte e a referência, na ordem em que o banco as manda.
 */
export const openLine = (t: EbTransaction, kind: AccountKind = 'cash'): OpenLine | null => {
  if (t.status && SKIP.has(t.status.toUpperCase())) return null;
  // No cartão o banco repete a mesma `booking_date` em tudo; a data da compra é `transaction_date`.
  const date =
    (kind === 'card'
      ? (t.transaction_date ?? t.booking_date ?? t.value_date)
      : (t.booking_date ?? t.value_date ?? t.transaction_date)) ?? '';
  if (!DATE.test(date)) return null;
  const abs = parseAmountCents(t.transaction_amount?.amount);
  if (abs === null || abs === 0) return null;
  const debit = (t.credit_debit_indicator ?? '').toUpperCase() !== 'CRDT';
  const party = (debit ? t.creditor?.name : t.debtor?.name) ?? '';
  const desc = [party, ...(t.remittance_information ?? []), t.note ?? '']
    .map((s) => (s ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, 300);
  if (!desc) return null;
  const line: OpenLine = { date, desc, amountCents: debit ? -Math.abs(abs) : Math.abs(abs) };
  if (t.value_date && DATE.test(t.value_date)) line.valueDate = t.value_date;
  if (t.entry_reference) line.ref = t.entry_reference;
  return line;
};

/**
 * Texto que identifica a linha da API (o id é o hash dele). A conta é identificada pelo rótulo (••últimos 4 do IBAN),
 * que sobrevive a uma nova autorização; o uid da sessão não.
 * Conta à ordem com `entry_reference`: a referência. Sem referência, ou no cartão (a referência muda a cada consulta):
 * data, valor e descrição, com contador para lançamentos idênticos no mesmo dia.
 */
export const apiLineKey = (kind: AccountKind, accountKey: string, l: OpenLine, seen: Map<string, number>): string => {
  if (kind !== 'card' && l.ref) return `ref|${accountKey}|${l.ref}`;
  const base = `content|${accountKey}|${l.date}|${l.amountCents}|${l.desc}`;
  const n = seen.get(base) ?? 0;
  seen.set(base, n + 1);
  return `${base}|${n}`;
};

/** Ordem estável dentro do mês: dia * 1000 + posição entre as linhas do dia na ordem cronológica (o banco manda o mais novo primeiro; a sincronização inverte). */
export const apiSeq = (date: string, indexInDay: number): number =>
  Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000) * 1000 + Math.min(indexInDay, 999);

const IBAN = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g;
/** Cópia do JSON do banco sem IBAN completo (só ••últimos 4), como o resto do Argos guarda a conta. */
export const maskBankPayload = (v: unknown): unknown => {
  if (typeof v === 'string') return v.replace(IBAN, (m) => `••${m.slice(-4)}`);
  if (Array.isArray(v)) return v.map(maskBankPayload);
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, maskBankPayload(x)]));
  return v;
};

type BalanceList = { balances?: { balance_type?: string; balance_amount?: { amount?: string | number } }[] };
/** Valor do saldo `type` (CLBD = fechado contabilizado) na resposta de `/balances`; null se não vier. */
export const pickBalanceCents = (balances: unknown, type: string): Cents | null => {
  const b = (balances as BalanceList | null)?.balances?.find((x) => x.balance_type === type);
  return parseAmountCents(b?.balance_amount?.amount);
};

/** Datas AAAA-MM-DD: soma `days` (negativo volta). */
export const shiftDay = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Agrupa linhas por mês (`stmt`), como o arquivo de extrato `bank_lines` espera. */
export const byMonth = <T extends { date: string }>(lines: T[]): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const l of lines) {
    const m = l.date.slice(0, 7);
    out.set(m, [...(out.get(m) ?? []), l]);
  }
  return out;
};
