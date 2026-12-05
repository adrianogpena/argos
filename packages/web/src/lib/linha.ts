import { Core } from '@argos/core/transport';
import { stcpGet } from './stcp.js';

export interface Stop {
  id: string;
  code: string;
  name: string;
}
export interface Dir {
  id: number | string;
  name: string;
  stops: Stop[];
  myStop: string | null;
}

/** Hora de chegada exibida: `clock` da STCP (ISO ou HH:MM), senão agora + minutos. */
export const clockOf = (b: { clock: string | null; minutes: number }, now: number = Date.now()): string => {
  const c = b.clock;
  if (c && /T/.test(c)) {
    const d = new Date(c);
    if (!Number.isNaN(d.getTime())) return d.toTimeString().slice(0, 5);
  }
  if (c && /^\d{1,2}:\d{2}/.test(c)) return c.replace(/^(\d):/, '0$1:').slice(0, 5);
  return new Date(now + b.minutes * 60000).toTimeString().slice(0, 5);
};

export type Delay = { tone: 'late' | 'ok' | ''; text: string } | null;
/** Pílula de atraso (a STCP manda minutos fracionados, ex. 11.2). */
export const delayOf = (b: { delay: number | string | null; status?: string | null }): Delay => {
  const d = Math.round(Number(b.delay));
  if (b.delay === null || b.delay === undefined || b.delay === '' || !Number.isFinite(d))
    return b.status ? { tone: '', text: String(b.status).replace(/_/g, ' ') } : null;
  if (d >= 1) return { tone: 'late', text: `${d} min de atraso` };
  if (d <= -1) return { tone: '', text: `${-d} min adiantado` };
  return { tone: 'ok', text: 'no horário' };
};

export const whereText = (
  b: { state: string; stopsAway: number; nextName: string; nextMinutes: number },
  stops: Stop[],
  maxBack: number,
): [string, string] => {
  switch (b.state) {
    case 'arriving': // o core chama 'arriving'; o v1 comparava 'chegando' e nunca mostrava este texto
      return ['Chegando agora', ''];
    case 'terminus':
      return ['Na primeira paragem', `sai de ${stops[0]?.name ?? ''} em ${b.nextMinutes} min`];
    case 'scheduled':
      return ['Ainda não iniciou', 'estimativa do horário, nenhum ônibus a caminho'];
    case 'far':
      return [`a ${b.stopsAway}+ paragens`, `além das ${maxBack} paragens verificadas`];
    case 'unknown':
      return ['Posição desconhecida', 'sem trip_id da STCP'];
    default:
      return [
        `a ${b.stopsAway} ${b.stopsAway === 1 ? 'paragem' : 'paragens'}`,
        `próxima: ${b.nextName} em ${b.nextMinutes} min`,
      ];
  }
};

export const markerLabel = (b: { state: string; stopsAway: number }): string =>
  b.state === 'terminus'
    ? 'na primeira paragem'
    : b.state === 'far'
      ? `${b.stopsAway}+ paragens`
      : b.state === 'arriving'
        ? 'chegando'
        : `${b.stopsAway} ${b.stopsAway === 1 ? 'paragem' : 'paragens'}`;

export interface LoadedLine {
  rid: string;
  color: string | null;
  dirs: Dir[];
}
/** Carrega os sentidos de uma linha pela API da STCP (T-12). */
export const loadFromStcp = async ({
  short,
  probe,
  routeId,
}: {
  short: string;
  probe?: string;
  routeId?: string | null;
}): Promise<LoadedLine> => {
  let color: string | null = null;
  let rid = routeId ? String(routeId).trim() : '';
  if (!rid) {
    if (!probe) throw new Error('Informe um código de paragem da linha ou o route_id.');
    const r = Core.findRoute(await stcpGet(`/api/stops/${encodeURIComponent(probe)}/routes`), short);
    if (!r) throw new Error(`A linha ${short} não foi encontrada na paragem ${probe}. Confira os dois.`);
    rid = r.routeId;
    color = r.color;
  } else if (probe) {
    try {
      const r = Core.findRoute(await stcpGet(`/api/stops/${encodeURIComponent(probe)}/routes`), short);
      if (r) color = r.color;
    } catch {
      /* a cor é opcional */
    }
  }
  const dirs: Dir[] = [];
  for (const di of [0, 1]) {
    try {
      const stops = Core.normaliseRouteStops(
        await stcpGet(`/api/route/${encodeURIComponent(rid)}/stops/direction?direction_id=${di}`),
      );
      if (stops.length) dirs.push({ id: di, name: stops[stops.length - 1]?.name ?? '', stops, myStop: null });
    } catch (e) {
      if (di === 0) throw e;
    }
  }
  if (!dirs.length) throw new Error(`O route_id ${rid} não devolveu paragens.`);
  return { rid, color, dirs };
};
