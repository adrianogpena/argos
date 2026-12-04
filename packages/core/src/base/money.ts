export type Cents = number;

export const toCents = (euros: number): Cents => Math.round(euros * 100);

export const fromCents = (cents: Cents): number => cents / 100;

const eur = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'EUR' });

export const formatEUR = (cents: Cents): string => eur.format(cents / 100);

export function parseNum(value: unknown): number {
  let t = String(value ?? '').trim();
  if (t === '') return Number.NaN;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
}

export const parseCents = (text: unknown): Cents => toCents(parseNum(text));
