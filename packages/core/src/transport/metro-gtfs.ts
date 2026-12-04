// GTFS do Metro do Porto -> rede compacta (net.json). Puro, sem DOM nem rede.
// Os horários são idênticos de uma viagem para outra no mesmo "padrão" (linha, sentido, destino, paradas), só muda a hora de saída
// e, em poucas variantes, os minutos entre paradas. Por isso a rede guarda padrões + variantes de deslocamento + viagens (padrão, variante, saída).
// Minutos desde 00:00 do dia de serviço; viagens depois da meia-noite passam de 1440 (GTFS usa 24:10:00, 25:00:00...).
// A exceção `BexDF` (sem viagens) é ignorada: só entra o que está em trips.txt.

export type CsvRow = Record<string, string>;

export function parseCsv(text: string): CsvRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s.charAt(i);
    if (q) {
      if (c === '"') {
        if (s.charAt(i + 1) === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head, ...body] = rows.filter((r) => r.some((x) => x !== ''));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}

// "6:01:00" -> 361. Segundos têm de ser 0 (o feed do Metro só usa minutos inteiros).
export function minutes(t: unknown): number {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(String(t).trim());
  if (!m) throw new Error(`hora inválida: ${t}`);
  if (m[3] !== '00') throw new Error(`hora com segundos: ${t}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export type MetroStop = [name: string, lat: number, lon: number, zone: string];
export interface MetroRoute {
  short: string;
  color: string;
  text: string;
}
export interface MetroService {
  days: number[];
  start: string;
  end: string;
}
export interface MetroPattern {
  route: string;
  dir: number;
  headsign: string;
  stops: string[];
  variants: number[][];
}
export type MetroTrip = [pattern: number, variant: number, start: number, service: string, tripId: string];
export interface MetroNet {
  feed: { start: string; end: string; version: string };
  stops: Record<string, MetroStop>;
  routes: Record<string, MetroRoute>;
  services: Record<string, MetroService>;
  exceptions: Record<string, { add: string[]; remove: string[] }>;
  patterns: MetroPattern[];
  trips: MetroTrip[];
}

/** Arquivos do GTFS: nome -> texto. `calendar_dates.txt` e `feed_info.txt` são opcionais. */
export type GtfsFiles = Record<string, string>;

interface StopRow {
  stop_id: string;
  stop_name: string;
  stop_lat: string;
  stop_lon: string;
  zone_id: string;
}
interface RouteRow {
  route_id: string;
  route_short_name: string;
  route_color: string;
  route_text_color: string;
}
interface TripRow {
  route_id: string;
  service_id: string;
  trip_id: string;
  trip_headsign: string;
  direction_id: string;
}
interface TimeRow {
  trip_id: string;
  arrival_time: string;
  departure_time: string;
  stop_id: string;
  stop_sequence: string;
}
interface CalRow {
  service_id: string;
  start_date: string;
  end_date: string;
  [k: string]: string;
}
interface DateRow {
  service_id: string;
  date: string;
  exception_type: string;
}

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export function buildNet(files: GtfsFiles): MetroNet {
  const stopsRows = parseCsv(files['stops.txt'] ?? '') as unknown as StopRow[];
  const routesRows = parseCsv(files['routes.txt'] ?? '') as unknown as RouteRow[];
  const tripsRows = parseCsv(files['trips.txt'] ?? '') as unknown as TripRow[];
  const timesRows = parseCsv(files['stop_times.txt'] ?? '') as unknown as TimeRow[];
  const calRows = parseCsv(files['calendar.txt'] ?? '') as unknown as CalRow[];
  const datesRows = files['calendar_dates.txt'] ? (parseCsv(files['calendar_dates.txt']) as unknown as DateRow[]) : [];
  const feedRow: CsvRow = files['feed_info.txt'] ? (parseCsv(files['feed_info.txt'])[0] ?? {}) : {};

  const stops: Record<string, MetroStop> = {};
  for (const s of stopsRows) stops[s.stop_id] = [s.stop_name, Number(s.stop_lat), Number(s.stop_lon), s.zone_id];
  const routes: Record<string, MetroRoute> = {};
  for (const r of routesRows)
    routes[r.route_id] = { short: r.route_short_name, color: r.route_color, text: r.route_text_color };
  const services: Record<string, MetroService> = {};
  for (const c of calRows)
    services[c.service_id] = { days: DAYS.map((d) => Number(c[d])), start: c.start_date, end: c.end_date };
  const exceptions: Record<string, { add: string[]; remove: string[] }> = {};
  for (const d of datesRows) {
    const e = exceptions[d.date] ?? { add: [], remove: [] };
    exceptions[d.date] = e;
    (d.exception_type === '1' ? e.add : e.remove).push(d.service_id);
  }

  const byTrip = new Map<string, TimeRow[]>();
  for (const r of timesRows) {
    const a = byTrip.get(r.trip_id) ?? [];
    byTrip.set(r.trip_id, a);
    a.push(r);
  }

  const patterns: MetroPattern[] = [];
  const pIndex = new Map<string, number>();
  const vIndex: Map<string, number>[] = [];
  const trips: MetroTrip[] = [];
  for (const t of tripsRows) {
    const rows = byTrip.get(t.trip_id);
    if (!rows) throw new Error(`viagem sem horários: ${t.trip_id}`);
    if (!services[t.service_id]) throw new Error(`serviço sem calendário: ${t.service_id} (viagem ${t.trip_id})`);
    rows.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
    const ids = rows.map((r) => r.stop_id);
    for (const id of ids) if (!stops[id]) throw new Error(`parada desconhecida: ${id} (viagem ${t.trip_id})`);
    const times = rows.map((r) => {
      const a = minutes(r.arrival_time);
      const d = minutes(r.departure_time);
      if (a !== d) throw new Error(`chegada diferente da saída em ${t.trip_id}`);
      return a;
    });
    for (let i = 1; i < times.length; i++)
      if ((times[i] as number) < (times[i - 1] as number)) throw new Error(`horário volta no tempo em ${t.trip_id}`);
    const key = [t.route_id, t.direction_id, t.trip_headsign, ids.join('-')].join('|');
    let p = pIndex.get(key);
    if (p == null) {
      p = patterns.length;
      pIndex.set(key, p);
      patterns.push({
        route: t.route_id,
        dir: Number(t.direction_id),
        headsign: t.trip_headsign,
        stops: ids,
        variants: [],
      });
      vIndex.push(new Map());
    }
    const pat = patterns[p] as MetroPattern;
    const vmap = vIndex[p] as Map<string, number>;
    const start = times[0] as number;
    const off = times.map((x) => x - start);
    const vk = off.join(',');
    let v = vmap.get(vk);
    if (v == null) {
      v = pat.variants.length;
      vmap.set(vk, v);
      pat.variants.push(off);
    }
    trips.push([p, v, start, t.service_id, t.trip_id]);
  }
  trips.sort((a, b) => a[2] - b[2] || a[0] - b[0]);
  return {
    feed: {
      start: feedRow.feed_start_date || '',
      end: feedRow.feed_end_date || '',
      version: feedRow.feed_version || '',
    },
    stops,
    routes,
    services,
    exceptions,
    patterns,
    trips,
  };
}

// Serviços ativos numa data (AAAA-MM-DD ou Date): calendário semanal dentro de start/end, mais as exceções (1 = acrescenta, 2 = remove).
export function activeServices(net: MetroNet, date: string | Date): Set<string> {
  const d = typeof date === 'string' ? new Date(`${date}T12:00:00`) : date;
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const dow = (d.getDay() + 6) % 7;
  const on = new Set(
    Object.entries(net.services)
      .filter(([, s]) => s.days[dow] && s.start <= ymd && ymd <= s.end)
      .map(([id]) => id),
  );
  const ex = net.exceptions[ymd];
  if (ex) {
    for (const id of ex.remove) on.delete(id);
    for (const id of ex.add) on.add(id);
  }
  return on;
}

// Hora de cada parada de uma viagem: [[stopId, minutos], ...]
export function tripStops(net: MetroNet, trip: MetroTrip): [string, number][] {
  const p = net.patterns[trip[0]] as MetroPattern;
  const off = p.variants[trip[1]] as number[];
  return p.stops.map((id, i) => [id, trip[2] + (off[i] as number)]);
}
