// Acesso à rede dos ônibus, compartilhado pelas telas. Sem DOM nem globais: fetch e storage entram por parâmetro.
import Core, { type Json, type UnirNextRow, type UnirStop, type UnirTrip } from './bus-core.js';

export const STCP = 'https://stcp.pt';
export const UNIR = 'https://paragens.amp.pt';
export const PAGES_PROXY = 'https://argos-proxy.adrianogpena.workers.dev';
export const UNIR_KEY = 'argos.unir.';
export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Armazenamento no formato do localStorage, com `keys()` no lugar de `Object.keys(storage)`. */
export interface KeyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

/** GET simples para JSON, com limite de tempo. `fetchFn` é injetado. */
export async function fetchJSON(fetchFn: typeof fetch, base: string, path: string, timeoutMs = 10000): Promise<Json> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(base + path, {
      signal: ctl.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** Base da API da STCP: o Worker na pages.dev (a stcp.pt não libera CORS), senão direto. */
export const stcpBase = (host: string) => (/pages\.dev$/.test(host) ? PAGES_PROXY : STCP);

export interface UnirRoute {
  from: string;
  to: string[];
  est?: string[];
}
export interface UnirLine {
  key?: string;
  kind: 'unir';
  short?: string;
  name?: string;
  arrive?: string;
  target?: string;
  routes: UnirRoute[];
  [k: string]: unknown;
}

/**
 * Horários UNIR. Um dia de horário não muda, então cada um é buscado uma vez e guardado em `storage`.
 * `getJSON(base, path)` e `storage` são injetados; `getNames()` devolve os apelidos das paradas.
 */
export function createUnir({
  getJSON,
  storage,
  getNames = () => ({}),
}: {
  getJSON: (base: string, path: string) => Promise<Json>;
  storage: KeyStorage;
  getNames?: () => Record<string, string> | null | undefined;
}) {
  const mem = new Map<string, Promise<UnirStop>>();
  function unirStop(id: string, date: string): Promise<UnirStop> {
    const k = `${UNIR_KEY}${id}@${date}`;
    let p = mem.get(k);
    if (!p) {
      p = (async () => {
        try {
          const raw = storage.getItem(k);
          const c = raw ? JSON.parse(raw) : null;
          if (c) return c as UnirStop;
        } catch {}
        const j = Core.unirParse(
          await getJSON(UNIR, `/acarto2/get_horarios_prg?dia=${date}&id=${encodeURIComponent(id)}`),
        );
        const slim: UnirStop = {
          prg: j.prg,
          designa: j.designa,
          lat: j.lat,
          lon: j.lon,
          horarios: j.horarios.map(({ trip_id, chegada, linha, destino, sentido }) => ({
            trip_id,
            chegada,
            linha,
            ...(destino !== undefined ? { destino } : {}),
            ...(sentido !== undefined ? { sentido } : {}),
          })),
        };
        try {
          storage.setItem(k, JSON.stringify(slim));
        } catch {}
        return slim;
      })().catch((e) => {
        mem.delete(k);
        throw e;
      });
      mem.set(k, p);
    }
    return p;
  }
  function unirPrune() {
    const keep = ymd(new Date(Date.now() - 864e5));
    try {
      for (const k of storage.keys())
        if (k.startsWith(UNIR_KEY) && (k.split('@')[1] ?? '') < keep) storage.removeItem(k);
    } catch {}
  }
  async function unirDay(
    l: Pick<UnirLine, 'routes' | 'target'>,
    date: string,
  ): Promise<{ date: string; trips: UnirTrip[] }> {
    const target = l.target ? await unirStop(l.target, date) : null;
    const trips: UnirTrip[] = [];
    for (const r of l.routes) {
      const [from, ...to] = await Promise.all([r.from, ...r.to].map((id) => unirStop(id, date)));
      const est = r.est
        ? Core.unirRides(...((await Promise.all(r.est.map((id) => unirStop(id, date)))) as [UnirStop, UnirStop]))
        : {};
      trips.push(...Core.unirTrips({ from: from as UnirStop, to, est, target, names: getNames() || {} }));
    }
    return { date, trips };
  }
  /** Ontem (para as viagens depois da meia-noite), hoje e os dias seguintes até haver `n` ônibus. */
  async function unirUpcoming(l: Pick<UnirLine, 'routes' | 'target'>, n = 6): Promise<UnirNextRow[]> {
    const now = Date.now();
    const days: { date: string; trips: UnirTrip[] }[] = [];
    for (let k = -1; k < 8; k++) {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() + k);
      days.push(await unirDay(l, ymd(d)));
      if (k >= 0 && Core.unirNext(days, now, n).length >= n) break;
    }
    return Core.unirNext(days, now, n);
  }
  return { unirStop, unirDay, unirUpcoming, unirPrune };
}
