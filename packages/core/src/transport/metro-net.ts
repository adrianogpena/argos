// Partidas do Metro do Porto a partir da rede compacta (ver metro-gtfs.ts). Puro, sem DOM nem rede.
// O Metro tem uma parada por estação (as duas plataformas dividem o stop_id) e viagens com início e fim. O sentido vem do
// destino da viagem (`headsign`, sempre o nome da última estação) e da próxima estação. Chegar a um destino = a mesma viagem
// passa nele depois da origem. Horários depois da meia-noite pertencem ao dia de serviço anterior (minutos acima de 1440).
import { activeServices, type MetroNet } from './metro-gtfs.js';

const norm = (t: unknown) =>
  String(t || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
export const SERVICE_DAYS_BACK = 1; // ontem: viagens que passam da meia-noite
export const SERVICE_DAYS_AHEAD = 1; // amanhã: quando a noite já não tem mais saídas

export interface Station {
  id: string;
  name: string;
  zone: string;
}
export interface Destination extends Station {
  routes: string[];
}

/** Estações em ordem alfabética: [{ id, name, zone }]. */
export function stationList(net: MetroNet): Station[] {
  return Object.entries(net.stops)
    .map(([id, s]) => ({ id, name: s[0], zone: s[3], sort: norm(s[0]) }))
    .sort((a, b) => a.sort.localeCompare(b.sort, 'pt'))
    .map(({ sort: _sort, ...s }) => s);
}

/** Estações que o metro alcança direto saindo de `originId` (sem baldeação), em ordem alfabética, com as linhas. */
export function destinationsFrom(net: MetroNet, originId: string | number): Destination[] {
  const found = new Map<string, Destination>();
  for (const p of net.patterns) {
    const i = p.stops.indexOf(String(originId));
    if (i < 0) continue;
    for (const id of p.stops.slice(i + 1)) {
      let f = found.get(id);
      if (!f) {
        const s = net.stops[id];
        f = { id, name: s?.[0] ?? '', zone: s?.[3] ?? '', routes: [] };
        found.set(id, f);
      }
      const short = net.routes[p.route]?.short || p.route;
      if (!f.routes.includes(short)) f.routes.push(short);
    }
  }
  return [...found.values()].sort((a, b) => norm(a.name).localeCompare(norm(b.name), 'pt'));
}

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface Departure {
  tripId: string;
  route: string;
  line: string;
  color: string;
  text: string;
  headsign: string;
  dir: number;
  depAt: number;
  fromId: string;
  nextId: string;
  nextName: string;
  date: string;
  arrAt?: number;
  rideMin?: number;
  stops?: number;
}

/**
 * Próximas partidas de uma estação, em ordem de horário.
 * `now` = ms desde 1970 (hora local do aparelho). `opts.dest` = id de uma estação: só viagens que passam nela depois da origem.
 * `stops` = quantas paradas até o destino. A viagem que termina na própria origem não sai de lá, então não entra.
 */
export function departures(
  net: MetroNet,
  originId: string | number,
  now: number,
  opts: { dest?: string | number | null; limit?: number } = {},
): Departure[] {
  const { dest = null, limit = 10 } = opts;
  const from = String(originId);
  const to = dest == null ? null : String(dest);
  if (!net.stops[from]) return [];
  const pat = net.patterns.map((p) => {
    const i = p.stops.indexOf(from);
    if (i < 0 || i === p.stops.length - 1) return null;
    const j = to == null ? -1 : p.stops.indexOf(to, i + 1);
    if (to != null && j < 0) return null;
    return { i, j };
  });
  const out: Departure[] = [];
  const today = new Date(now);
  for (let k = -SERVICE_DAYS_BACK; k <= SERVICE_DAYS_AHEAD; k++) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + k, 12);
    const on = activeServices(net, day);
    const date = ymd(day);
    const at = (m: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, Math.round(m)).getTime();
    for (const t of net.trips) {
      const x = pat[t[0]];
      const p = net.patterns[t[0]];
      const off = p?.variants[t[1]];
      if (!x || !p || !off || !on.has(t[3])) continue;
      const depAt = at(t[2] + (off[x.i] as number));
      if (depAt < now) continue;
      const r = net.routes[p.route];
      const nextId = p.stops[x.i + 1] as string;
      const row: Departure = {
        tripId: t[4],
        route: p.route,
        line: r?.short || p.route,
        color: r?.color || '',
        text: r?.text || '',
        headsign: p.headsign,
        dir: p.dir,
        depAt,
        fromId: from,
        nextId,
        nextName: net.stops[nextId]?.[0] ?? '',
        date,
      };
      if (to != null) {
        row.arrAt = at(t[2] + (off[x.j] as number));
        row.rideMin = Math.round((row.arrAt - depAt) / 60000);
        row.stops = x.j - x.i;
      }
      out.push(row);
    }
  }
  out.sort((a, b) => a.depAt - b.depAt || a.line.localeCompare(b.line, 'pt'));
  return out.slice(0, limit);
}
