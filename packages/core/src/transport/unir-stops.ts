// Aba "Unir" dos ônibus: todos os ônibus de uma parada salva, por horário (não só os das viagens salvas).
// Lógica pura; a busca dos horários é feita por quem chama (createUnir.unirStop).
import type { UnirStop } from './bus-core.js';
import type { UnirLine } from './bus-net.js';
import type { BusSetup } from './home-bus.js';
import type { PlaceArrival } from './unir-net.js';

const hms = (t: unknown) => {
  const [h = 0, m = 0, s = 0] = String(t).split(':').map(Number);
  return h * 60 + m + s / 60;
};

const norm = (t: unknown) =>
  String(t || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Ids das paradas usadas nas linhas UNIR do setup, mais as avulsas em `unirStops`, sem repetir, na ordem em que aparecem. */
export function savedStops(setup: BusSetup | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (id: unknown) => {
    if (typeof id === 'string' && id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };
  for (const l of setup?.lines || []) {
    if (l.kind !== 'unir') continue;
    const u = l as UnirLine;
    for (const r of u.routes || []) {
      add(r.from);
      (r.to || []).forEach(add);
      (r.est || []).forEach(add);
    }
    add(u.target);
  }
  (setup?.unirStops || []).forEach(add); // paradas avulsas, sem viagem salva (setup.unirStops)
  return out;
}

/** Origens do dropdown: as paradas salvas menos as que só servem de destino (setup.unirOnlyDest). */
export function originStops(ids: string[], setup: BusSetup | null | undefined): string[] {
  const only = new Set(setup?.unirOnlyDest || []);
  return ids.filter((id) => !only.has(id));
}

/** Destinos possíveis a partir de `from`: as paradas salvas menos a própria e os percursos descartados (setup.unirSkip = ['vng:A>vng:B']). */
export function destStops(ids: string[], setup: BusSetup | null | undefined, from: string): string[] {
  const skip = new Set(setup?.unirSkip || []);
  return ids.filter((id) => id !== from && !skip.has(`${from}>${id}`));
}

/** Ônibus de um percurso: só os que chegam a `dest`; cada um ganha `arrival` (a chegada nesse destino). `rows` vem de multiDepartures. */
export function percursoRows<T extends { arrivals?: PlaceArrival[] }>(
  rows: T[],
  dest: string,
  limit = Number.POSITIVE_INFINITY,
): (T & { arrival: PlaceArrival })[] {
  const out: (T & { arrival: PlaceArrival })[] = [];
  for (const r of rows) {
    const arrival = (r.arrivals || []).find((a) => a.id === dest);
    if (arrival) out.push({ ...r, arrival });
    if (out.length >= limit) break;
  }
  return out;
}

/** Rótulo da parada: apelido, senão o nome oficial da UNIR, senão o id. */
export function stopLabel(id: string, names: Record<string, string> | null | undefined, official?: string | null) {
  const v = names?.[id];
  const a = typeof v === 'string' ? v.trim() : '';
  return a || String(official || '').trim() || id;
}

export interface DepartureRow {
  tripId: string;
  line: string;
  headsign: string;
  depAt: number;
  serves?: boolean;
  ends?: boolean;
  arrAt?: number;
  rideMin?: number;
}

/**
 * Todos os ônibus de uma parada (a origem) a partir de `now`, em ordem de horário.
 * `days` = [{ date: 'AAAA-MM-DD', stop }] com `stop` = resposta de get_horarios_prg (horarios[]).
 * Horas além de 24:00 pertencem ao dia de serviço anterior e entram na data certa.
 * Linhas repetidas no mesmo minuto (mesmo trip_id) aparecem uma só vez.
 *
 * `dest` (opcional) = o mesmo formato, para a parada de destino. Cada ônibus ganha:
 *   serves  = para no destino depois da origem (mesmo trip_id no mesmo dia de serviço);
 *   arrAt / rideMin = chegada ao destino e minutos de viagem;
 *   ends    = o destino é o fim da linha (só lista partidas, sem horário de chegada): serve, mas sem hora.
 * Quem não serve continua na lista (serves:false); a tela só o esmaece.
 */
export function stopDepartures(
  days: { date: string; stop?: Pick<UnirStop, 'horarios'> & Partial<UnirStop> }[],
  now: number,
  limit = 10,
  dest: { date: string; stop?: Pick<UnirStop, 'horarios'> & Partial<UnirStop> }[] | null = null,
): DepartureRow[] {
  const seen = new Set<string>();
  const rows: DepartureRow[] = [];
  const destAt = new Map<string, number>();
  const destName = norm(dest?.find((d) => d.stop?.designa)?.stop?.designa);
  for (const { date, stop } of dest || [])
    for (const x of stop?.horarios || []) destAt.set(`${date}|${x.trip_id}`, hms(x.chegada));
  for (const { date, stop } of days) {
    const [y = 0, mo = 1, d = 1] = date.split('-').map(Number);
    const base = new Date(y, mo - 1, d).getTime();
    for (const x of stop?.horarios || []) {
      const depAt = base + Math.round(hms(x.chegada) * 60000);
      if (depAt < now) continue;
      const k = `${x.trip_id}@${Math.round(depAt / 60000)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const row: DepartureRow = {
        tripId: x.trip_id,
        line: String(x.linha),
        headsign: String(x.destino || '').trim(),
        depAt,
      };
      if (dest) {
        const t = destAt.get(`${date}|${x.trip_id}`);
        if (t != null && t > hms(x.chegada))
          Object.assign(row, {
            serves: true,
            arrAt: base + Math.round(t * 60000),
            rideMin: Math.round(t - hms(x.chegada)),
          });
        else if (!destAt.has(`${date}|${x.trip_id}`) && destName && norm(x.destino) === destName)
          Object.assign(row, { serves: true, ends: true });
        else row.serves = false;
      }
      rows.push(row);
    }
  }
  rows.sort((a, b) => a.depAt - b.depAt || a.line.localeCompare(b.line, 'pt', { numeric: true }));
  return rows.slice(0, limit);
}
