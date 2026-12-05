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

const NUM = (d: number) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const EUR3 = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

/** Número com `d` casas decimais fixas; `–` quando falta. */
export const dec = (n: number | null | undefined, d = 1): string => (n == null ? '–' : NUM(d).format(n));
export const km = (n: number): string => INT.format(Math.round(n));
/** Preço por litro em milésimos de euro: 1799 → 1,799 €. */
export const eur3 = (milli: number): string => EUR3.format(milli / 1000);
export const dateBR = (date: string): string => date.split('-').reverse().join('/');
export const todayISO = (): string => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
};
