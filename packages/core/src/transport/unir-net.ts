// Rede da UNIR para a aba Unir: cada linha é um círculo (ida e volta do mesmo ônibus, sem início nem fim) e os dois
// lados da rua são o mesmo lugar. A UNIR só publica horários por parada; daqui sai o que falta:
//   - duração e horário de cada viagem (para saber quando o ônibus chega ao fim da linha e recomeça);
//   - grupos de paradas do mesmo lugar (mesmo nome, até 250 m).
// A rede é dado público de transporte, mas fica no cofre (coleção `unir-net`), não no git. Lógica pura.
import type { UnirRow, UnirStop } from './bus-core.js';

const hms = (t: unknown) => {
  const [h = 0, m = 0, s = 0] = String(t).split(':').map(Number);
  return h * 60 + m + s / 60;
};
const r1 = (x: number) => Math.round(x * 10) / 10;
export const norm = (t: unknown) =>
  String(t || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
export const GROUP_M = 250;
export const MAX_LAYOVER = 25; // minutos: espera máxima no fim da linha para ainda ser o mesmo ônibus

/** Constantes ajustáveis (minutos, exceto a razão). */
export const MAX_RIDE = 90; // chegadas com viagem mais longa que isso não aparecem
export const LONGER_RATIO = 1.25; // um sentido é "mais longo" se passa de melhor * razão + folga
export const LONGER_PAD = 2;

export type UnirTripSpan = [start: number, end: number, sentido: string];
export interface UnirNetLine {
  dur: Record<string, number>;
  trips: Record<string, UnirTripSpan>;
}
export interface UnirNet {
  lines: Record<string, UnirNetLine>;
  groups: string[][];
  built?: string | null;
}
export type UnirStopData = Omit<UnirStop, 'prg'> & { prg?: string };

const getOrSet = <K, V>(m: Map<K, V>, k: K, make: () => V): V => {
  let v = m.get(k);
  if (v === undefined) {
    v = make();
    m.set(k, v);
  }
  return v;
};

function meters(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = (x: number) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLon = r(b.lon - a.lon);
  return (
    2 *
    6371000 *
    Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2))
  );
}

/**
 * `stops` = { id: resposta de get_horarios_prg } (cada uma com designa, lat, lon e horarios[]).
 * Devolve { lines: { linha: { dur: { sentido: min }, trips: { trip_id: [início, fim, sentido] } } }, groups: [[id, ...]] }.
 * início/fim = minutos desde o começo do dia de serviço, da primeira à última parada da viagem.
 */
export function buildNet(stops: Record<string, UnirStopData>): UnirNet {
  const trips = new Map<string, { line: string; sentido: string; rows: { o: number; t: number }[] }>();
  for (const j of Object.values(stops))
    for (const x of j.horarios || []) {
      const v = getOrSet(trips, x.trip_id, () => ({ line: String(x.linha), sentido: String(x.sentido), rows: [] }));
      v.rows.push({ o: Number(x['ordem:']), t: hms(x.chegada) });
    }
  const lines: Record<string, UnirNetLine> = {};
  const durs: Record<string, number[]> = {};
  for (const [tid, v] of trips) {
    if (v.rows.length < 2) continue;
    v.rows.sort((a, b) => a.o - b.o);
    const start = (v.rows[0] as { t: number }).t;
    const end = (v.rows[v.rows.length - 1] as { t: number }).t;
    if (!(end > start)) continue;
    const ln = lines[v.line] ?? { dur: {}, trips: {} };
    lines[v.line] = ln;
    ln.trips[tid] = [r1(start), r1(end), v.sentido];
    const dk = `${v.line}|${v.sentido}`;
    const dl = durs[dk] ?? [];
    durs[dk] = dl;
    dl.push(end - start);
  }
  for (const [k, d] of Object.entries(durs)) {
    const [line = '', s = ''] = k.split('|');
    d.sort((a, b) => a - b);
    (lines[line] as UnirNetLine).dur[s] = r1(d[d.length >> 1] as number);
  }
  const byName = new Map<string, [string, { lat: number; lon: number }][]>();
  for (const [id, j] of Object.entries(stops)) {
    if (j.lat == null) continue;
    getOrSet(byName, norm(j.designa), () => []).push([id, { lat: j.lat as number, lon: j.lon ?? 0 }]);
  }
  const groups: string[][] = [];
  for (const list of byName.values()) {
    const used = new Set<string>();
    for (const [a, ja] of list) {
      if (used.has(a)) continue;
      const g = [a];
      used.add(a);
      for (const [b, jb] of list)
        if (!used.has(b) && meters(ja, jb) <= GROUP_M) {
          g.push(b);
          used.add(b);
        }
      if (g.length > 1) groups.push(g.sort((x, y) => Number(x) - Number(y)));
    }
  }
  return { lines, groups };
}

const SIZE = 6500; // o cofre aceita 8 KB por registro

export type NetRecord = { id: string; [k: string]: unknown };

/** Registros do cofre (coleção `unir-net`): meta, grupos de lugar e uma ou mais partes por linha. */
export function netRecords(net: UnirNet, built = new Date().toISOString().slice(0, 10)): NetRecord[] {
  const out: NetRecord[] = [{ id: 'meta', built, lines: Object.keys(net.lines).length, groups: net.groups.length }];
  let cur: string[][] = [];
  let n = 0;
  const flush = () => {
    if (cur.length) out.push({ id: `places-${n++}`, groups: cur });
    cur = [];
  };
  for (const g of net.groups) {
    cur.push(g);
    if (JSON.stringify(cur).length > SIZE) {
      const last = cur.pop() as string[];
      flush();
      cur = [last];
    }
  }
  flush();
  for (const [line, l] of Object.entries(net.lines)) {
    let part: Record<string, UnirTripSpan> = {};
    let k = 0;
    const emit = () => {
      if (Object.keys(part).length || k === 0) {
        out.push({ id: `line-${line}-${k++}`, line, ...(k === 1 ? { dur: l.dur } : {}), trips: part });
      }
      part = {};
    };
    for (const [tid, v] of Object.entries(l.trips)) {
      part[tid] = v;
      if (JSON.stringify(part).length > SIZE) {
        delete part[tid];
        emit();
        part[tid] = v;
      }
    }
    emit();
  }
  return out;
}

/** Inverso de netRecords. */
export function netFromRecords(items: NetRecord[] | null | undefined): UnirNet {
  const net: UnirNet = { lines: {}, groups: [], built: null };
  for (const r of items || []) {
    if (r.id === 'meta') net.built = r.built as string;
    else if (Array.isArray(r.groups)) net.groups.push(...(r.groups as string[][]));
    else if (r.line) {
      const l = net.lines[r.line as string] ?? { dur: {}, trips: {} };
      net.lines[r.line as string] = l;
      Object.assign(l.dur, r.dur || {});
      Object.assign(l.trips, r.trips || {});
    }
  }
  return net;
}

/** Paradas do mesmo lugar que `id` (inclui o próprio), em texto como vêm dos ids ("1443"). Aceita "vng:N". */
export function sisters(net: UnirNet | null | undefined, id: string | number): string[] {
  const n = String(id).replace(/^vng:/, '');
  const g = (net?.groups || []).find((x) => x.map(String).includes(n));
  return (g ? g.map(String) : [n]).map((x) => `vng:${x}`);
}

/** Viagem da tabela, ou estimada pelo horário do trip_id e pela duração mediana da linha. */
function span(net: UnirNet | null | undefined, line: string, tripId: string, sentido: string) {
  const t = net?.lines?.[line]?.trips?.[tripId];
  if (t) return { start: t[0], end: t[1] };
  const dur = net?.lines?.[line]?.dur?.[sentido];
  const m = /:(\d{2})(\d{2})$/.exec(tripId);
  if (dur == null || !m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  return { start, end: start + dur };
}

/** Sentido da viagem; respostas guardadas antes não o traziam, mas o trip_id também o diz (…:0:2:0630). */
const sentidoOf = (x: UnirRow) => (x.sentido != null ? String(x.sentido) : /:(\d):\d{4}$/.exec(x.trip_id)?.[1] || '');

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] as number;

interface DRow {
  tripId: string;
  line: string;
  sentido: string;
  t: number;
}
const dRowsOf = (stops: UnirStop[] | UnirStopData[] | undefined): DRow[] => {
  const out: DRow[] = [];
  for (const s of stops || [])
    for (const x of s.horarios || [])
      out.push({ tripId: x.trip_id, line: String(x.linha), sentido: sentidoOf(x), t: hms(x.chegada) });
  return out;
};
const dayBase = (date: string) => {
  const [y = 0, mo = 1, d = 1] = date.split('-').map(Number);
  return new Date(y, mo - 1, d).getTime();
};
const byDepLine = (a: { depAt: number; line: string }, b: { depAt: number; line: string }) =>
  a.depAt - b.depAt || a.line.localeCompare(b.line, 'pt', { numeric: true });

export interface Route {
  mode: string;
  arrAt: number | null;
  toTrip?: string;
}

/**
 * Como este ônibus (x, saindo da origem em t0) chega a um lugar, com `dRows` = paradas do lugar nesse dia.
 * 'direct' = o mesmo trip_id passa lá depois; 'continues'/'loop' = segue o círculo (ver loopDepartures);
 * 'ends' = o lugar é o fim da linha (`destName`, só se passa a lista de partidas): chegada estimada pelo fim da viagem, ou sem hora.
 * Devolve { mode, arrAt, toTrip } ou null.
 */
function routeTo(
  x: UnirRow,
  net: UnirNet | null | undefined,
  t0: number,
  dRows: DRow[],
  at: (m: number) => number,
  destName: string | null = null,
): Route | null {
  const line = String(x.linha);
  const sentido = sentidoOf(x);
  const hit = dRows.filter((r) => r.tripId === x.trip_id && r.t > t0).sort((a, b) => a.t - b.t)[0];
  if (hit) return { mode: 'direct', arrAt: at(hit.t) };
  const sp = span(net, line, x.trip_id, sentido);
  if (destName && norm(x.destino) === destName) return { mode: 'ends', arrAt: sp ? at(sp.end) : null };
  if (!sp) return null;
  // 1) o fim da linha, e a primeira viagem do outro sentido que sai depois e passa no destino
  const flip = sentido === '1' ? '2' : '1';
  const next = (want: string, after: number) =>
    dRows
      .filter((r) => r.line === line && r.sentido === want)
      .flatMap((r) => {
        const s = span(net, line, r.tripId, want);
        return s && s.start >= after - 0.5 && s.start - after <= MAX_LAYOVER && r.t >= s.start ? [r] : [];
      })
      .sort((a, b) => a.t - b.t)[0];
  let c = next(flip, sp.end);
  let mode = 'continues';
  if (!c) {
    // 2) uma volta inteira: a viagem seguinte (outro sentido) nem passa no destino; a depois dela, sim
    const mid = Object.entries(net?.lines?.[line]?.trips || {})
      .filter(([, v]) => v[2] === flip && v[0] >= sp.end - 0.5 && v[0] - sp.end <= MAX_LAYOVER)
      .sort((a, b) => a[1][0] - b[1][0])[0];
    if (mid) {
      c = next(sentido, mid[1][1]);
      mode = 'loop';
    }
  }
  return c && c.t > t0 ? { mode, arrAt: at(c.t), toTrip: c.tripId } : null;
}

export interface LoopRow {
  tripId: string;
  line: string;
  sentido: string;
  headsign: string;
  depAt: number;
  fromId: string | undefined;
  fromName: string;
  mode: string | null;
  arrAt?: number | null;
  toTrip?: string;
  rideMin?: number;
  fade?: 'longer' | 'none' | null;
  sideMedian?: number;
  bestMedian?: number;
}
export interface LoopDay {
  date: string;
  origin?: UnirStopData[];
  dest?: UnirStopData[] | null;
}

/**
 * Ônibus que saem do lugar de origem, em ordem de horário, e como chegam ao lugar de destino.
 * `days` = [{ date: 'AAAA-MM-DD', origin: [respostas das paradas do lugar de origem], dest: [idem do destino] }].
 * Cada linha é um círculo: se o mesmo ônibus não passa no destino depois da origem, ele segue até o fim da linha,
 * recomeça na viagem do outro sentido e passa no destino (mode 'continues'); se precisar de mais uma volta, 'loop'.
 * Por linha, o sentido do círculo com o menor trajeto fica normal; o outro (`fade`) é marcado como mais longo.
 * Sem destino (`days[].dest` ausente), só lista as saídas.
 */
export function loopDepartures(days: LoopDay[], net: UnirNet | null | undefined, now: number, limit = 10): LoopRow[] {
  const rows: LoopRow[] = [];
  for (const { date, origin = [], dest = null } of days) {
    const base = dayBase(date);
    const at = (m: number) => base + Math.round(m * 60000);
    const dRows = dRowsOf(dest || []); // paradas do destino nesse dia
    const seen = new Set<string>();
    for (const s of origin)
      for (const x of s.horarios || []) {
        const t0 = hms(x.chegada);
        const depAt = at(t0);
        if (depAt < now) continue;
        const key = `${x.trip_id}|${s.prg}|${Math.round(t0)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const line = String(x.linha);
        const sentido = sentidoOf(x);
        const row: LoopRow = {
          tripId: x.trip_id,
          line,
          sentido,
          headsign: String(x.destino || '').trim(),
          depAt,
          fromId: s.prg,
          fromName: String(s.designa || '').trim(),
          mode: null,
        };
        if (dest) {
          Object.assign(row, routeTo(x, net, t0, dRows, at) || {});
          if (row.arrAt) row.rideMin = Math.round((row.arrAt - depAt) / 60000);
        }
        rows.push(row);
      }
  }
  rows.sort(byDepLine);
  if (rows.some((r) => 'mode' in r) && days.some((d) => d.dest)) {
    const by = new Map<string, number[]>();
    for (const r of rows) if (r.rideMin != null) getOrSet(by, `${r.line}|${r.sentido}`, () => []).push(r.rideMin);
    const med = new Map([...by].map(([k, v]) => [k, median(v)]));
    const best = new Map<string, number>();
    for (const [k, m] of med) {
      const l = k.split('|')[0] as string;
      best.set(l, Math.min(best.get(l) ?? Number.POSITIVE_INFINITY, m));
    }
    for (const r of rows) {
      if (r.rideMin == null) {
        r.fade = 'none';
        continue;
      }
      const m = med.get(`${r.line}|${r.sentido}`) as number;
      const b = best.get(r.line) as number;
      r.fade = m > b * 1.25 + 2 ? 'longer' : null;
      r.sideMedian = m;
      r.bestMedian = b;
    }
  }
  return rows.slice(0, limit);
}

export interface PlaceArrival {
  id: string;
  mode: string;
  arrAt: number | null;
  rideMin: number | null;
}
export interface MultiRow {
  tripId: string;
  line: string;
  sentido: string;
  headsign: string;
  depAt: number;
  fromId: string | undefined;
  fromName: string;
  arrivals: PlaceArrival[];
  fade?: 'none';
}
export interface MultiDay {
  date: string;
  origin?: UnirStopData[];
  dests?: { id: string; stops: UnirStopData[] }[];
}
export interface MultiOptions {
  maxRide?: number;
  memo?: Record<string, Record<string, number>>;
  ratio?: number;
  pad?: number;
}

/**
 * Próximos ônibus de um lugar de origem e, para cada um, onde chega entre os lugares salvos (sem escolher destino).
 * `days` = [{ date, origin: [respostas do lugar de origem], dests: [{ id, stops: [respostas do lugar] }] }]; `dests` na ordem de exibição.
 * Cada ônibus ganha `arrivals` = [{ id, arrAt, rideMin, mode }] na ordem de `dests`. Regras, por lugar e linha:
 *   - o sentido de menor trajeto (o mínimo já visto, em `opts.memo`, que o chamador guarda entre chamadas para não oscilar) vale sempre;
 *   - o sentido mais longo só vale se chega antes do próximo ônibus do sentido curto (ou se não há outro);
 *   - viagens acima de `opts.maxRide` (MAX_RIDE) não contam.
 * Sem nenhuma chegada, `fade: 'none'`. Tudo é calculado sobre todos os ônibus dos dias recebidos; só no fim se aplica `limit`.
 */
export function multiDepartures(
  days: MultiDay[],
  net: UnirNet | null | undefined,
  now: number,
  limit = 10,
  opts: MultiOptions = {},
): MultiRow[] {
  const { maxRide = MAX_RIDE, memo = {}, ratio = LONGER_RATIO, pad = LONGER_PAD } = opts;
  const order: string[] = [];
  for (const d of days) for (const x of d.dests || []) if (!order.includes(x.id)) order.push(x.id);
  const rows: MultiRow[] = [];
  const cand = new Map<MultiRow, Record<string, PlaceArrival>>(); // linha da lista -> { id: chegada }
  for (const { date, origin = [], dests = [] } of days) {
    const base = dayBase(date);
    const at = (m: number) => base + Math.round(m * 60000);
    const places = dests.map((p) => ({
      id: p.id,
      dRows: dRowsOf(p.stops),
      name: norm((p.stops || []).find((s) => s.designa)?.designa),
    }));
    const seen = new Set<string>();
    for (const s of origin)
      for (const x of s.horarios || []) {
        const t0 = hms(x.chegada);
        const depAt = at(t0);
        if (depAt < now) continue;
        const key = `${x.trip_id}|${s.prg}|${Math.round(t0)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const row: MultiRow = {
          tripId: x.trip_id,
          line: String(x.linha),
          sentido: sentidoOf(x),
          headsign: String(x.destino || '').trim(),
          depAt,
          fromId: s.prg,
          fromName: String(s.designa || '').trim(),
          arrivals: [],
        };
        const c: Record<string, PlaceArrival> = {};
        for (const p of places) {
          const r = routeTo(x, net, t0, p.dRows, at, p.name);
          if (r)
            c[p.id] = {
              id: p.id,
              mode: r.mode,
              arrAt: r.arrAt,
              rideMin: r.arrAt != null ? Math.round((r.arrAt - depAt) / 60000) : null,
            };
        }
        cand.set(row, c);
        rows.push(row);
      }
  }
  rows.sort(byDepLine);
  const candOf = (r: MultiRow) => cand.get(r) as Record<string, PlaceArrival>;
  // menor trajeto por lugar, linha e sentido: o mínimo visto agora e antes
  for (const r of rows)
    for (const a of Object.values(candOf(r)))
      if (a.rideMin != null) {
        const m = memo[`${a.id}|${r.line}`] ?? {};
        memo[`${a.id}|${r.line}`] = m;
        m[r.sentido] = Math.min(m[r.sentido] ?? Number.POSITIVE_INFINITY, a.rideMin);
      }
  const isShort = (id: string, r: MultiRow, a: PlaceArrival) => {
    const m = memo[`${id}|${r.line}`] ?? {};
    return a.rideMin == null || (m[r.sentido] as number) <= Math.min(...Object.values(m)) * ratio + pad;
  };
  for (const id of order) {
    const byLine = new Map<string, [MultiRow, PlaceArrival][]>();
    for (const r of rows) {
      const a = candOf(r)[id];
      if (a) getOrSet(byLine, r.line, () => []).push([r, a]);
    }
    for (const list of byLine.values())
      list.forEach(([r, a], i) => {
        let keep = isShort(id, r, a);
        if (!keep) {
          // sentido mais longo: só se chega antes do próximo ônibus do sentido curto
          const g = list.slice(i + 1).find(([r2, a2]) => isShort(id, r2, a2) && a2.arrAt != null);
          keep = !g || (a.arrAt as number) < (g[1].arrAt as number);
        }
        if (keep && (a.rideMin == null || a.rideMin <= maxRide)) r.arrivals.push(a);
      });
  }
  for (const r of rows) {
    r.arrivals.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    if (!r.arrivals.length) r.fade = 'none';
  }
  return rows.slice(0, limit);
}
