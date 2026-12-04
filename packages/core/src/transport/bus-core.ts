// Lógica pura dos ônibus (sem DOM). Porte de lib/bus-core.js do v1, mesmo comportamento.

// Respostas das APIs externas (STCP, UNIR) chegam sem esquema fixo.
// biome-ignore lint/suspicious/noExplicitAny: JSON externo sem esquema
export type Json = any;

export interface Arrival {
  route_short_name?: string;
  route_long_name?: string;
  route_id?: string | number;
  trip_id?: string;
  trip_headsign?: string;
  arrival_minutes?: number | string | null;
  estimated_arrival_time?: string | null;
  delay_minutes?: number | null;
  status?: string | null;
  [k: string]: unknown;
}
export type TrackedArrival = Arrival & { _m: number };
export type LineArrivals = Map<string, TrackedArrival> & { listed: number; horizon: number };
export interface BusStop {
  id: string;
  code?: string;
  name?: string;
  [k: string]: unknown;
}
export interface StopResponse {
  arrivals?: Arrival[];
  stop_name?: string | undefined;
  last_updated?: string | undefined;
  data_source?: string | undefined;
}
export interface Located {
  tripId: string | undefined;
  headsign: string;
  minutes: number;
  clock: string | null;
  delay: number | null;
  status: string | null;
  nextIdx: number;
  nextName: string;
  nextMinutes: number;
  stopsAway: number;
  state: string;
  etas: Record<number, number>;
}
export interface Passed {
  tripId: string | undefined;
  headsign: string;
  nextIdx: number;
  nextName: string;
  nextMinutes: number;
  stopsPast: number;
  delay: number | null;
  status: string | null;
}
export type Obs = Map<number, LineArrivals>;

const norm = (s: unknown) =>
  String(s ?? '')
    .trim()
    .toUpperCase();
const routeOf = (a: Arrival) => norm(a.route_short_name ?? a.route_long_name ?? a.route_id);

/**
 * Chegadas de uma linha numa parada, por trip_id (menor minuto não negativo por viagem).
 * O mapa leva `listed` (linhas da parada, todas as linhas) e `horizon` (maior minuto listado),
 * para `maybeCut` saber se uma viagem ausente pode só ter sido cortada de uma lista longa.
 */
export function lineArrivals(arrivals: Arrival[] | null | undefined, line: unknown): LineArrivals {
  const L = norm(line);
  const byTrip = Object.assign(new Map<string, TrackedArrival>(), {
    listed: (arrivals || []).length,
    horizon: Math.max(-1, ...(arrivals || []).map((a) => Number(a.arrival_minutes)).filter(Number.isFinite)),
  });
  for (const a of arrivals || []) {
    if (routeOf(a) !== L) continue;
    const m = Number(a.arrival_minutes);
    if (a.arrival_minutes === null || a.arrival_minutes === '' || !Number.isFinite(m) || m < 0) continue;
    const id = a.trip_id || `${L}@${a.estimated_arrival_time ?? m}`;
    const prev = byTrip.get(id);
    if (!prev || m < prev._m) byTrip.set(id, { ...a, _m: m });
  }
  return byTrip;
}

/** Lista cheia (parada movimentada): uma viagem ausente pode só ter sido cortada. */
const LIST_FULL = 8;
const maybeCut = (m: LineArrivals | undefined, minutes: number) => !!m && m.listed >= LIST_FULL && minutes > m.horizon;

const isPassed = (a: TrackedArrival, atMine: LineArrivals, ghostMinutes: number) =>
  !!a.trip_id && !atMine.has(a.trip_id) && a._m <= ghostMinutes && !maybeCut(atMine, a._m);

const stopAt = (stops: BusStop[], i: number): BusStop => {
  const s = stops[i];
  if (!s) throw new TypeError(`parada ${i} não existe`);
  return s;
};

export interface TrackOptions {
  fetchStop: (id: string) => Promise<StopResponse>;
  stops: BusStop[];
  myIdx: number;
  line: string;
  count?: number;
  maxBack?: number;
  concurrency?: number;
  ahead?: number;
  ghostMinutes?: number;
}

/**
 * Consulta a minha parada e volta em direção ao início da linha, `concurrency` paradas por vez,
 * até todo ônibus seguido sair da lista de uma parada (é lá que ele está) ou `maxBack` paradas.
 * Devolve observações brutas: Map(índice da parada -> Map(trip_id -> chegada)).
 */
export async function track({
  fetchStop,
  stops,
  myIdx,
  line,
  count = 2,
  maxBack = 15,
  concurrency = 3,
  ahead = 0,
  ghostMinutes = 10,
}: TrackOptions) {
  const obs: Obs = new Map();
  const errors: { idx: number; error: unknown }[] = [];
  let requests = 1;
  const mine = await fetchStop(stopAt(stops, myIdx).id); // falha aqui é fatal: quem chama mostra
  const atMine = lineArrivals(mine.arrivals, line);
  obs.set(myIdx, atMine);
  const followed = [...atMine.values()]
    .sort((a, b) => a._m - b._m)
    .slice(0, count)
    .map((a) => a.trip_id || null);
  const open = new Set(followed.filter((x): x is string => !!x));
  const lastMin = new Map<string | undefined, number>([...atMine.values()].map((a) => [a.trip_id, a._m]));
  const floor = Math.max(0, myIdx - maxBack);
  let k = myIdx - 1;
  while (k >= floor && open.size) {
    const batch: number[] = [];
    for (let i = k; i >= floor && batch.length < concurrency; i--) batch.push(i);
    const res = await Promise.allSettled(batch.map((i) => fetchStop(stopAt(stops, i).id)));
    requests += batch.length;
    let broken = false;
    for (let j = 0; j < batch.length; j++) {
      const i = batch[j] as number;
      const r = res[j] as PromiseSettledResult<StopResponse>;
      if (r.status === 'rejected') {
        errors.push({ idx: i, error: r.reason });
        broken = true;
        break;
      }
      const m = lineArrivals(r.value.arrivals, line);
      obs.set(i, m);
      for (const t of [...open]) {
        const hit = m.get(t);
        if (hit) lastMin.set(t, hit._m);
        else if (!maybeCut(m, lastMin.get(t) ?? 0)) open.delete(t);
      }
      if (!open.size) break;
    }
    if (broken) break;
    k -= batch.length;
  }
  // Depois avança até `ahead` paradas, até uma parada listar uma viagem que a minha já não lista:
  // é o último ônibus que passou. Falha aqui só significa que ele não é mostrado.
  const last = Math.min(stops.length - 1, myIdx + ahead);
  let f = myIdx + 1;
  let found = false;
  while (f <= last && !found) {
    const batch: number[] = [];
    for (let i = f; i <= last && batch.length < concurrency; i++) batch.push(i);
    const res = await Promise.allSettled(batch.map((i) => fetchStop(stopAt(stops, i).id)));
    requests += batch.length;
    let broken = false;
    for (let j = 0; j < batch.length; j++) {
      const r = res[j] as PromiseSettledResult<StopResponse>;
      if (r.status === 'rejected') {
        broken = true;
        break;
      }
      const m = lineArrivals(r.value.arrivals, line);
      obs.set(batch[j] as number, m);
      if ([...m.values()].some((a) => isPassed(a, atMine, ghostMinutes))) {
        found = true;
        break;
      }
    }
    if (broken) break;
    f += batch.length;
  }
  return {
    obs,
    errors,
    requests,
    meta: { stop_name: mine.stop_name, last_updated: mine.last_updated, data_source: mine.data_source },
  };
}

export interface LocateOptions {
  obs: Obs;
  stops: BusStop[];
  myIdx: number;
  count?: number;
  ghostMinutes?: number;
}

/**
 * Transforma observações em "onde está cada ônibus que me interessa".
 * Próxima parada = na sequência contígua de paradas (contando de trás da minha) que listam a viagem,
 * a de menor arrival_minutes (empate: a mais cedo).
 */
export function locate({ obs, stops, myIdx, count = 2, ghostMinutes = 10 }: LocateOptions): Located[] {
  const atMine = obs.get(myIdx);
  if (!atMine) return [];
  const lowest = Math.min(...obs.keys());
  return [...atMine.values()]
    .sort((a, b) => a._m - b._m)
    .slice(0, count)
    .map((a) => {
      const t = a.trip_id;
      const seen: [number, TrackedArrival][] = [];
      let i = myIdx;
      while (i >= 0 && obs.has(i)) {
        const x = obs.get(i)?.get(t || '__none__') ?? (i === myIdx ? a : null);
        if (!x) {
          if (t && maybeCut(obs.get(i), seen.at(-1)?.[1]._m ?? 0)) {
            i--; // lista de parada movimentada cortada: olha mais atrás
            continue;
          }
          break;
        }
        seen.push([i, x]);
        if (!t) break; // sem trip_id não dá para seguir o ônibus entre paradas
        i--;
      }
      const runEndedUnpolled = i >= 0 && !obs.has(i); // chegou a paradas não consultadas
      let next = seen[0] as [number, TrackedArrival];
      for (const s of seen) if (s[1]._m < next[1]._m || (s[1]._m === next[1]._m && s[0] < next[0])) next = s;
      const nextIdx = next[0];
      const nextMin = next[1]._m;
      let state = 'moving';
      if (!t) state = 'unknown';
      else if (runEndedUnpolled && nextIdx === lowest && lowest > 0) state = 'far';
      else if (nextIdx === 0) state = 'terminus';
      else if (nextMin > ghostMinutes) state = 'scheduled'; // "chegando" a uma parada que só alcança daqui a muito: não saiu
      if (state === 'moving' && nextIdx === myIdx && a._m <= 1) state = 'arriving';
      const etas: Record<number, number> = {};
      for (const [j, x] of seen) etas[j] = x._m;
      return {
        tripId: t,
        headsign: a.trip_headsign || '',
        minutes: a._m,
        clock: a.estimated_arrival_time ?? null,
        delay: a.delay_minutes ?? null,
        status: a.status ?? null,
        nextIdx,
        nextName: stops[nextIdx]?.name ?? '',
        nextMinutes: nextMin,
        stopsAway: myIdx - nextIdx,
        state,
        etas,
      };
    });
}

/**
 * O último ônibus que passou pela minha parada: a primeira parada depois da minha (na sequência consultada)
 * que lista uma viagem que a minha já não lista. Se vários, o mais distante dessa parada.
 */
export function locatePassed({
  obs,
  stops,
  myIdx,
  ghostMinutes = 10,
}: {
  obs: Obs;
  stops: BusStop[];
  myIdx: number;
  ghostMinutes?: number;
}): Passed | null {
  const atMine = obs.get(myIdx);
  if (!atMine) return null;
  for (let i = myIdx + 1; obs.has(i); i++) {
    const hit = [...(obs.get(i)?.values() ?? [])]
      .filter((a) => isPassed(a, atMine, ghostMinutes))
      .sort((a, b) => b._m - a._m)[0];
    if (hit)
      return {
        tripId: hit.trip_id,
        headsign: hit.trip_headsign || '',
        nextIdx: i,
        nextName: stops[i]?.name ?? '',
        nextMinutes: hit._m,
        stopsPast: i - myIdx,
        delay: hit.delay_minutes ?? null,
        status: hit.status ?? null,
      };
  }
  return null;
}

const isCode = (s: string) => /^[A-Z][A-Z0-9]{1,7}$/.test(s) && (/\d/.test(s) || s.length <= 4);

// Tenta um padrão de linha; `ci`/`ni` = grupos do código e do nome.
function tryLine(r: string, re: RegExp, ci: number, ni: number) {
  const m = r.match(re);
  const code = m?.[ci] ?? '';
  return m && isCode(code) ? { code, name: m[ni] ?? '' } : null;
}

/** Lê uma lista de paradas colada. Devolve [{id, code, name}]. */
export function parseStopList(text: unknown) {
  let rows = String(text || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (rows.length === 1)
    rows = (rows[0] as string)
      .split(/[,;]\s*(?=[A-Z][A-Z0-9]{1,7}\s)/)
      .map((s) => s.trim())
      .filter(Boolean);
  const out: { id: string; code: string; name: string }[] = [];
  for (const raw of rows) {
    const r = raw
      .replace(/^\d+\s*[.)]\s+/, '')
      .replace(/[.,;]$/, '')
      .trim();
    const hit =
      tryLine(r, /^([A-Z][A-Z0-9]{1,7})\s*[\t,;|:–—-]?\s+(.+)$/, 1, 2) ||
      tryLine(r, /^(.+?)\s*[([]([A-Z][A-Z0-9]{1,7})[)\]]$/, 2, 1) ||
      tryLine(r, /^(.+?)\s*[\t,;|–—-]?\s+([A-Z][A-Z0-9]{1,7})$/, 2, 1);
    if (hit) out.push({ id: hit.code, code: hit.code, name: hit.name.replace(/^[\s,;|:–—-]+|[\s,;|:–—-]+$/g, '') });
  }
  return out;
}

/** Normaliza a saída de /api/route/{id}/stops/direction. */
export function normaliseRouteStops(json: Json) {
  const list: Json[] = Array.isArray(json) ? json : (json && (json.stops || json.data)) || [];
  return list
    .map((s) => ({
      id: String(s.stop_id ?? s.stop_code ?? s.code),
      code: String(s.stop_code ?? s.stop_id ?? s.code),
      name: String(s.stop_name ?? s.name ?? ''),
      seq: Number(s.stop_sequence ?? s.seq ?? 0),
      lat: s.stop_lat ?? s.lat ?? null,
      lon: s.stop_lon ?? s.lon ?? null,
    }))
    .sort((a, b) => a.seq - b.seq);
}

/** Cor "#RRGGBB" (ou "#RGB") em maiúsculas, ou null. */
export function normColor(c: unknown): string | null {
  if (!c) return null;
  const s = String(c).trim().replace(/^#?/, '#');
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : /^#[0-9a-f]{3}$/i.test(s) ? s.toUpperCase() : null;
}

/** Acha o route_id interno e a cor de uma linha na saída de /api/stops/{id}/routes. */
export function findRoute(json: Json, line: unknown) {
  const L = norm(line);
  const list: Json[] = Array.isArray(json) ? json : (json && (json.dropdown_routes || json.routes)) || [];
  const hit = list.find((r) => norm(r.route_short_name ?? r.route_slug ?? r.short_name) === L);
  if (!hit) return null;
  return {
    routeId: String(hit.route_id),
    color: normColor(hit.route_color ?? hit.color ?? hit.colour),
    name: (hit.route_long_name as string) || '',
  };
}

// ---------- UNIR (paragens.amp.pt): só horários, sem dados ao vivo ----------

export interface UnirRow {
  trip_id: string;
  chegada: string;
  linha: string;
  destino?: string;
  sentido?: string | number;
  'ordem:'?: number | string;
}
export interface UnirStop {
  prg: string;
  designa?: string | undefined;
  lat?: number | null | undefined;
  lon?: number | null | undefined;
  horarios: UnirRow[];
}
export interface UnirTrip {
  tripId: string;
  line: string;
  headsign: string;
  from: string;
  fromOfficial: string;
  fromName: string;
  to: string;
  toOfficial: string;
  toName: string;
  dep: number;
  arr: number;
  walk: number;
  est: boolean;
}
export type UnirNextRow = UnirTrip & { depAt: number; arrAt: number; doneAt: number; best: boolean; beaten: boolean };

/** A API da UNIR manda o JSON dentro de uma string JSON. */
export function unirParse(input: unknown): UnirStop {
  const j = typeof input === 'string' ? JSON.parse(input) : input;
  if (!j || !Array.isArray(j.horarios))
    throw new Error('The UNIR answer has no "horarios" list. The API may have changed.');
  return j;
}

/** "HH:MM:SS" em minutos desde o início do dia de serviço (pode passar de 24 h, ex. "25:00:00"). */
const hms = (t: unknown) => {
  const [h = 0, m = 0, s = 0] = String(t).split(':').map(Number);
  return h * 60 + m + s / 60;
};

/** Minutos a pé entre duas paradas: linha reta + 30 %, a 80 m/min. */
export function walkMinutes(
  a: { lat?: number | null | undefined; lon?: number | null | undefined } | undefined,
  b: { lat?: number | null | undefined; lon?: number | null | undefined } | undefined,
) {
  if (a?.lat == null || b?.lat == null) return 0;
  const r = (x: number) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLon = r((b.lon ?? 0) - (a.lon ?? 0));
  const m =
    2 *
    6371000 *
    Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2));
  return Math.ceil((m * 1.3) / 80);
}

/** Apelido da parada (se houver e não for vazio) ou o nome oficial da UNIR. */
export function stopName(
  stop: { prg?: string | undefined; designa?: string | undefined } | undefined,
  names: Record<string, string> = {},
) {
  const v = stop?.prg ? names?.[stop.prg] : undefined;
  const a = typeof v === 'string' ? v.trim() : '';
  return a || String(stop?.designa || '').trim();
}

/** Mediana de minutos de viagem por linha, para viagens listadas na parada `a` e depois na `b` no mesmo dia. */
export function unirRides(a: UnirStop, b: UnirStop): Record<string, number> {
  const at = new Map(b.horarios.map((x) => [x.trip_id, x]));
  const by: Record<string, number[]> = {};
  for (const x of a.horarios) {
    const y = at.get(x.trip_id);
    if (y && hms(y.chegada) > hms(x.chegada)) {
      const list = by[x.linha] ?? [];
      by[x.linha] = list;
      list.push(hms(y.chegada) - hms(x.chegada));
    }
  }
  const out: Record<string, number> = {};
  for (const [l, v] of Object.entries(by)) {
    v.sort((p, q) => p - q);
    out[l] = v[v.length >> 1] as number;
  }
  return out;
}

/**
 * Um dia de serviço de uma rota: cada viagem listada em `from` e depois numa das paradas `to`.
 * Um terminal lista só partidas, então uma parada `to` sem viagens iguais recebe as viagens de `from`
 * cujo destino é essa parada, chegando após o tempo de viagem em `est` ({ linha: minutos }).
 * `target` (parada perto de casa ou da escola) soma a caminhada desde a parada de descida.
 * `names` = apelidos por id de parada; o nome oficial fica em fromOfficial/toOfficial.
 * Horários em minutos desde o início do dia de serviço.
 */
export function unirTrips({
  from,
  to,
  est = {},
  target = null,
  names = {},
}: {
  from: UnirStop;
  to: UnirStop[];
  est?: Record<string, number>;
  target?: UnirStop | null;
  names?: Record<string, string>;
}): UnirTrip[] {
  const out: UnirTrip[] = [];
  const row = (x: UnirRow, t: UnirStop, arr: number, isEst: boolean): UnirTrip => ({
    tripId: x.trip_id,
    line: x.linha,
    headsign: String(x.destino || '').trim(),
    from: from.prg,
    fromOfficial: String(from.designa || '').trim(),
    fromName: stopName(from, names),
    to: t.prg,
    toOfficial: String(t.designa || '').trim(),
    toName: stopName(t, names),
    dep: hms(x.chegada),
    arr,
    walk: target && t.prg !== target.prg ? walkMinutes(t, target) : 0,
    est: isEst,
  });
  for (const t of to) {
    const at = new Map(t.horarios.map((x) => [x.trip_id, x]));
    const before = out.length;
    for (const x of from.horarios) {
      const y = at.get(x.trip_id);
      if (y && hms(y.chegada) > hms(x.chegada)) out.push(row(x, t, hms(y.chegada), false));
    }
    if (out.length > before) continue;
    for (const x of from.horarios) {
      const e = est[x.linha];
      if (e != null && norm(x.destino) === norm(t.designa)) out.push(row(x, t, hms(x.chegada) + e, true));
    }
  }
  return out;
}

/**
 * Os próximos `n` ônibus depois de `now` em vários dias de serviço ([{ date: 'AAAA-MM-DD', trips }], meia-noite local).
 * Uma linha por ônibus, com a descida mais rápida. `best` = chegada mais cedo; `beaten` = um ônibus posterior chega antes ou junto.
 */
export function unirNext(days: { date: string; trips: UnirTrip[] }[], now: number, n = 6): UnirNextRow[] {
  const byBus = new Map<string, UnirTrip & { depAt: number; arrAt: number; doneAt: number }>();
  for (const { date, trips } of days) {
    const [y = 0, mo = 1, d = 1] = date.split('-').map(Number);
    const base = new Date(y, mo - 1, d).getTime();
    for (const t of trips) {
      const depAt = base + Math.round(t.dep * 60000);
      if (depAt < now) continue;
      const o = {
        ...t,
        depAt,
        arrAt: base + Math.round(t.arr * 60000),
        doneAt: base + Math.round((t.arr + t.walk) * 60000),
      };
      const k = `${t.tripId}@${Math.round(depAt / 60000)}`;
      const prev = byBus.get(k);
      if (!prev || o.doneAt < prev.doneAt) byBus.set(k, o);
    }
  }
  const list = [...byBus.values()].sort((a, b) => a.depAt - b.depAt || a.doneAt - b.doneAt).slice(0, n);
  const first = Math.min(...list.map((o) => o.doneAt));
  return list.map((o) => ({
    ...o,
    best: o.doneAt === first,
    beaten: list.some((p) => p.depAt > o.depAt && p.doneAt <= o.doneAt),
  }));
}

/** Objeto compatível com o v1 (`Core.x`). */
const Core = {
  lineArrivals,
  track,
  locate,
  locatePassed,
  parseStopList,
  normaliseRouteStops,
  findRoute,
  normColor,
  unirParse,
  stopName,
  walkMinutes,
  unirRides,
  unirTrips,
  unirNext,
};
export default Core;
