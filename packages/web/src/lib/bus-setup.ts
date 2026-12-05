import { request } from './api.js';
import { kvGet, kvSet } from './kv.js';
import { session } from './session.svelte.js';

export interface BusSettings {
  count: number;
  interval: number;
  maxBack: number;
  ghost: number;
  theme: 'auto' | 'light' | 'dark';
}
export interface BusLine {
  key?: string;
  kind?: 'unir' | 'stcp';
  short?: string;
  name?: string;
  color?: string;
  [k: string]: unknown;
}
export interface BusSetup {
  v: 1;
  settings: BusSettings;
  activeLine: string | null;
  lines: BusLine[];
  unir: number;
  metroFav: string[];
  unirStops: string[];
  unirOnlyDest: string[];
  unirSkip: string[];
  stopNames: Record<string, string>;
}

export const DEFAULTS: BusSettings = { count: 2, interval: 30, maxBack: 15, ghost: 10, theme: 'auto' };
export const emptySetup = (): BusSetup => ({
  v: 1,
  settings: { ...DEFAULTS },
  activeLine: null,
  lines: [],
  unir: 2,
  metroFav: [],
  unirStops: [],
  unirOnlyDest: [],
  unirSkip: [],
  stopNames: {},
});

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const names = (v: unknown): Record<string, string> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string' && x.trim()))
    : {};

const clamp = (n: unknown, lo: number, hi: number, d: number): number => {
  const x = Number(n);
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : d;
};

/** Aceita qualquer objeto vindo do disco, do servidor ou de uma colagem e devolve uma configuração válida. */
export const normalizeSetup = (raw: unknown): BusSetup => {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const s = (r.settings && typeof r.settings === 'object' ? r.settings : {}) as Record<string, unknown>;
  const theme = s.theme === 'light' || s.theme === 'dark' ? s.theme : 'auto';
  const lines = Array.isArray(r.lines) ? (r.lines as BusLine[]).filter((l) => l && typeof l === 'object') : [];
  return {
    v: 1,
    settings: {
      count: clamp(s.count, 1, 5, DEFAULTS.count),
      interval: clamp(s.interval, 30, 300, DEFAULTS.interval),
      maxBack: clamp(s.maxBack, 0, 60, DEFAULTS.maxBack),
      ghost: clamp(s.ghost, 0, 60, DEFAULTS.ghost),
      theme,
    },
    activeLine: typeof r.activeLine === 'string' ? r.activeLine : null,
    lines,
    unir: clamp(r.unir, 1, 20, 2),
    metroFav: strings(r.metroFav),
    unirStops: strings(r.unirStops),
    unirOnlyDest: strings(r.unirOnlyDest),
    unirSkip: strings(r.unirSkip),
    stopNames: names(r.stopNames) as Record<string, string>,
  };
};

export const SETUP_KEY = 'bus.setup';
let rev = 0;

/**
 * Lê a configuração (decisão do dono): em espelho as edições ficam só neste aparelho (IndexedDB), semeadas pelo
 * `prefs bus.setup` do espelho; ao vivo vale o servidor e a cópia local serve de reserva sem rede.
 */
export const loadSetup = async (): Promise<BusSetup> => {
  const local = await kvGet<unknown>(SETUP_KEY).catch(() => undefined);
  let server: unknown = null;
  try {
    const r = await request<{ value: unknown; rev: number }>(`/api/prefs/${SETUP_KEY}`);
    rev = r.rev;
    server = r.value;
  } catch {
    /* sem rede: segue com a cópia do aparelho */
  }
  // Ao vivo, o servidor manda. Em espelho ele é só leitura: a cópia editada neste aparelho vale, e o servidor só semeia a primeira.
  const pick = session.mode === 'live' ? (server ?? local) : (local ?? server);
  const v = normalizeSetup(pick);
  // Só o servidor ao vivo vira cópia local; em espelho o espelho continua valendo até a primeira edição neste aparelho.
  if (session.mode === 'live' && pick && pick === server) await kvSet(SETUP_KEY, v).catch(() => undefined);
  return v;
};

export const saveSetup = async (input: BusSetup): Promise<void> => {
  const setup = JSON.parse(JSON.stringify(input)) as BusSetup; // $state é Proxy: o IndexedDB não clona
  await kvSet(SETUP_KEY, setup).catch(() => undefined);
  if (session.mode !== 'live') return;
  try {
    await request(`/api/prefs/${SETUP_KEY}`, { method: 'PUT', body: { value: setup, rev } });
    rev += 1;
  } catch {
    /* a cópia do aparelho vale até a próxima gravação */
  }
};

/** Texto para copiar/colar (T-25). */
export const exportSetup = (s: BusSetup): string => JSON.stringify(s, null, 2);
export const importSetup = (text: string): BusSetup => {
  const raw = JSON.parse(text) as { v?: unknown; lines?: unknown };
  if (raw?.v !== 1 || !Array.isArray(raw.lines)) throw new Error('Configuração inválida: falta v:1 ou lines[].');
  return normalizeSetup(raw);
};
