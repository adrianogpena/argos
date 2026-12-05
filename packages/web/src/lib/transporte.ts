import { kvGet, kvSet } from './kv.js';

/** Cor de tinta (branco ou quase preto) com melhor contraste WCAG sobre a cor da linha (T-03). */
export const inkFor = (hex: string | null | undefined): string => {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec((hex ?? '').trim());
  const raw = m ? (m[1] as string) : 'F5D24C';
  const full = raw.length === 3 ? [...raw].map((c) => c + c).join('') : raw;
  const [r, g, b] = [0, 2, 4]
    .map((i) => Number.parseInt(full.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number);
  return 1.05 / (L + 0.05) > (L + 0.05) / 0.05 ? '#FFFFFF' : '#15171A';
};

export const hm = (ms: number): string => new Date(ms).toTimeString().slice(0, 5);

/** '' para hoje, 'Amanhã' ou o dia da semana abreviado. */
export const dayLabel = (ms: number, now: number = Date.now()): string => {
  const d = new Date(ms);
  const t = new Date(now);
  if (d.toDateString() === t.toDateString()) return '';
  t.setDate(t.getDate() + 1);
  return d.toDateString() === t.toDateString() ? 'Amanhã' : d.toLocaleDateString('pt-BR', { weekday: 'short' });
};

export const ymd = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Fim do feed AAAAMMDD → dd/mm/aaaa. */
export const feedDate = (s: string): string => `${s.slice(6)}/${s.slice(4, 6)}/${s.slice(0, 4)}`;

/** Feed vencido: hoje (AAAAMMDD) depois de `feed.end` (T-23). */
export const feedExpired = (end: string | undefined, now: number = Date.now()): boolean =>
  !!end && ymd(new Date(now)).replace(/-/g, '') > end;

export const FEED_WARN_DAYS = 30;
/** Dias que faltam para o feed vencer (negativo = já venceu); null sem data. */
export const feedDaysLeft = (end: string | undefined, now: number = Date.now()): number | null => {
  if (!end || !/^\d{8}$/.test(end)) return null;
  const e = Date.UTC(+end.slice(0, 4), +end.slice(4, 6) - 1, +end.slice(6, 8));
  const n = new Date(now);
  return Math.round((e - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5);
};

// ---- escolhas do Metro no aparelho (T-21) ----
export interface MetroPick {
  station: string | null;
  dest: string | null;
}
const PICK_KEY = 'transporte.metro';
export const loadPick = async (): Promise<MetroPick> =>
  (await kvGet<MetroPick>(PICK_KEY).catch(() => undefined)) ?? { station: null, dest: null };
export const savePick = (p: MetroPick): Promise<void> => kvSet(PICK_KEY, p).catch(() => undefined);
