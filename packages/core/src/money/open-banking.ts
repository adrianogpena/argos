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

export type OpenLine = { date: string; valueDate?: string; desc: string; amountCents: Cents };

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
export const openLine = (t: EbTransaction): OpenLine | null => {
  if (t.status && SKIP.has(t.status.toUpperCase())) return null;
  const date = t.booking_date ?? t.value_date ?? t.transaction_date ?? '';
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
  return line;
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
