const EUR = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'EUR' });
const INT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

export const eur = (cents: number): string => EUR.format((cents ?? 0) / 100);
export const eur0 = (cents: number): string => INT.format(Math.round((cents ?? 0) / 100));
export const sgn = (cents: number): string => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${eur(Math.abs(cents))}`;
export const pct = (fraction: number): string => `${Math.round(fraction * 100)}%`;
export const dayBR = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];
export const monthName = (key: string): string => {
  const n = MONTHS[Number(key.slice(5, 7)) - 1] ?? key;
  return `${n.charAt(0).toUpperCase()}${n.slice(1)} de ${key.slice(0, 4)}`;
};
export const monthShort = (key: string): string => key.slice(5, 7);
