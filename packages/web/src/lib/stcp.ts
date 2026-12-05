import { ApiError, request } from './api.js';
import { kvGet, kvSet } from './kv.js';

/** Erros da STCP com os mesmos tipos do v1 (T-04): sem internet, tempo esgotado, resposta de erro ou fora do formato. */
export type StcpKind = 'offline' | 'timeout' | 'http' | 'parse';
export class StcpError extends Error {
  constructor(
    readonly kind: StcpKind,
    message: string,
  ) {
    super(message);
    this.name = 'StcpError';
  }
}

export const ERROR_TEXT: Record<StcpKind, [string, (m: string) => string]> = {
  offline: ['Sem internet', () => 'Reconecte e a página atualiza sozinha.'],
  timeout: ['A STCP está demorando a responder', (m) => m],
  http: ['A API devolveu um erro', (m) => `${m} A API não oficial pode ter mudado ou estar fora do ar por um momento.`],
  parse: ['Resposta inesperada da STCP', (m) => m],
};
export const errorText = (e: StcpError): { title: string; text: string } => {
  const [title, text] = ERROR_TEXT[e.kind];
  return { title, text: text(e.message) };
};

// ---- medida de cota (T-04/§9 F8): quantas chamadas a /api/stcp este aparelho fez hoje ----
const QUOTA_KEY = 'transporte.quota';
export interface Quota {
  date: string;
  count: number;
  refreshes: number;
}
const today = (): string => new Date().toISOString().slice(0, 10);
let quota: Quota = { date: today(), count: 0, refreshes: 0 };
let loaded = false;
let pending: ReturnType<typeof setTimeout> | undefined;

const ensure = async (): Promise<void> => {
  if (loaded) return;
  loaded = true;
  const saved = await kvGet<Quota>(QUOTA_KEY).catch(() => undefined);
  if (saved && saved.date === quota.date)
    quota = { date: saved.date, count: saved.count + quota.count, refreshes: saved.refreshes + quota.refreshes };
};
const flush = (): void => {
  clearTimeout(pending);
  pending = setTimeout(() => void kvSet(QUOTA_KEY, quota).catch(() => undefined), 500);
};
const roll = (): void => {
  if (quota.date !== today()) quota = { date: today(), count: 0, refreshes: 0 };
};
export const countRequest = (): void => {
  roll();
  quota.count += 1;
  flush();
};
export const countRefresh = (): void => {
  roll();
  quota.refreshes += 1;
  flush();
};
export const readQuota = async (): Promise<Quota> => {
  await ensure();
  roll();
  return { ...quota };
};
/** Só para testes. */
export const resetQuota = (): void => {
  quota = { date: today(), count: 0, refreshes: 0 };
  loaded = false;
};

/** GET em `/api/stcp/...` do próprio Worker (lista branca e cache no servidor); `path` no formato da STCP, ex. `/api/stops/X/realtime`. */
export const stcpGet = async (path: string, timeoutMs = 10000): Promise<unknown> => {
  await ensure();
  countRequest();
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await request<unknown>(`/api/stcp/${path.replace(/^\/api\//, '')}`, { signal: ctl.signal });
  } catch (e) {
    if (ctl.signal.aborted) throw new StcpError('timeout', 'A STCP não respondeu em 10 segundos.');
    if (e instanceof ApiError) {
      if (e.kind === 'network') throw new StcpError('offline', 'Você está sem internet.');
      if (e.kind === 'auth') throw e;
      throw new StcpError('http', `A API respondeu ${e.status || 'com erro'}.`);
    }
    throw new StcpError('parse', 'A API enviou algo que não é JSON. Ela pode ter mudado.');
  } finally {
    clearTimeout(t);
  }
};

export interface RealtimeResponse {
  arrivals: unknown[];
  stop_name?: string;
  last_updated?: string;
  data_source?: string;
}
export const fetchStop = async (id: string): Promise<RealtimeResponse> => {
  const j = (await stcpGet(`/api/stops/${encodeURIComponent(id)}/realtime`)) as RealtimeResponse | null;
  if (!j || !Array.isArray(j.arrivals))
    throw new StcpError('parse', 'A resposta em tempo real não tem a lista "arrivals". A API pode ter mudado.');
  return j;
};
