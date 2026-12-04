// Fictional transport data: GTFS feeds, UNIR stop timetables and STCP realtime scenarios.
import { pad, type Rng } from './gen.js';

const hm = (min: number): string => `${Math.floor(min / 60)}:${pad(min % 60)}:00`;

export function genGtfs(r: Rng): Record<string, string> {
  const nStations = r.int(5, 8);
  const stations = Array.from(
    { length: nStations },
    (_, i) =>
      `${i + 1},,Estação ${String.fromCharCode(65 + i)}${i % 3 === 0 ? ', Norte' : ''},,41.${10 + i},-8.${60 + i},Z${(i % 2) + 1},`,
  );
  const lines = ['X', 'Y', 'Z'].slice(0, r.int(2, 3));
  const tripRows: string[] = [];
  const timeRows: string[] = [];
  let tid = 0;
  for (const line of lines) {
    const route = Array.from({ length: nStations }, (_, i) => i + 1)
      .sort(() => r.next() - 0.5)
      .slice(0, r.int(3, 5));
    for (const [dir, seq] of [
      [0, route],
      [1, [...route].reverse()],
    ] as const) {
      for (const svc of ['XU', 'XS']) {
        const nTrips = r.int(2, 5);
        for (let k = 0; k < nTrips; k++) {
          const id = `${line}${svc}${dir}${tid++}`;
          const head = `Estação ${String.fromCharCode(64 + (seq[seq.length - 1] as number))}`;
          tripRows.push(`${line},${svc},${id},${head},${dir},,1,S`);
          let t = r.pick([r.int(300, 1400), r.int(1400, 1500)]);
          const step = r.pick([3, 4, 5]);
          seq.forEach((stop, i) => {
            if (i === seq.length - 1 && r.chance(0.1)) return;
            timeRows.push(`${id},${hm(t)},${hm(t)},${stop},${i},,,,`);
            t += step + r.int(0, 2);
          });
        }
      }
    }
  }
  return {
    'stops.txt': `\uFEFFstop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon,zone_id,stop_url\n${stations.join('\n')}\n`,
    'routes.txt': `route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_url,route_color,route_text_color\n${lines.map((l) => `${l},,${l}, - ,,1,,199FDA,FFFFFF`).join('\n')}\n`,
    'trips.txt': `route_id,service_id,trip_id,trip_headsign,direction_id,block_id,wheelchair_accessible,shape_id\n${tripRows.join('\n')}\n`,
    'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type,shape_dist_traveled\n${timeRows.join('\n')}\n`,
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nXU,1,1,1,1,1,0,0,20260907,20261231\nXS,0,0,0,0,0,1,1,20260907,20261231\n',
    'calendar_dates.txt': 'service_id,date,exception_type\nXU,20261208,2\nXS,20261208,1\nXD,20261209,1\n',
  };
}

export type UnirStops = Record<
  string,
  {
    designa: string;
    lat: number;
    lon: number;
    horarios: { trip_id: string; chegada: string; linha: string; sentido: string; destino: string; 'ordem:': number }[];
  }
>;

export function genUnirStops(r: Rng): UnirStops {
  const names = [
    'Praça Exemplo',
    'Rua Beta',
    'Largo Fim',
    'Feira Início',
    'Escola Exemplo',
    'Estação Velha',
    'Mercado Novo',
    'Parque Sul',
  ];
  const nStops = r.int(8, 12);
  const stops: UnirStops = {};
  for (let i = 1; i <= nStops; i++) {
    const sister = i > 3 && r.chance(0.35);
    const base = sister ? r.int(1, i - 1) : 0;
    const ref = sister ? stops[base] : undefined;
    stops[i] = {
      designa: ref ? ref.designa : names[(i - 1) % names.length] + (i > names.length ? ` ${i}` : ''),
      lat: ref ? ref.lat + 0.0001 : 41.1 + i * 0.01,
      lon: ref ? ref.lon + 0.0001 : -8.6 - i * 0.01,
      horarios: [],
    };
  }
  const ids = Object.keys(stops).map(Number);
  for (const line of ['X', 'Y', 'Z']) {
    for (const sentido of ['1', '2']) {
      const route = [...ids].sort(() => r.next() - 0.5).slice(0, r.int(3, 5));
      const nTrips = r.int(2, 5);
      for (let k = 0; k < nTrips; k++) {
        const start = r.int(300, 1380);
        const tripId = `${line}:${sentido}:${pad(Math.floor(start / 60))}${pad(start % 60)}`;
        let t = start;
        route.forEach((sid, ord) => {
          stops[sid]?.horarios.push({
            trip_id: tripId,
            chegada: `${pad(Math.floor(t / 60))}:${pad(t % 60)}:00`,
            linha: line,
            sentido,
            destino: 'Destino',
            'ordem:': ord + 1,
          });
          t += r.int(3, 12);
        });
      }
    }
  }
  return stops;
}

export type Arr = {
  route_short_name: string;
  trip_headsign: string;
  trip_id: string;
  arrival_minutes: number;
  estimated_arrival_time: string;
  delay_minutes: number;
  status: string;
  vehicle_id: null;
};
const arr = (route: string, trip: string, min: number, delay = 0): Arr => ({
  route_short_name: route,
  trip_headsign: route === '502' ? 'Matosinhos (Mercado)' : 'Other',
  trip_id: trip,
  arrival_minutes: min,
  estimated_arrival_time: `21:${pad(Math.abs(10 + min) % 60)}:00`,
  delay_minutes: delay,
  status: delay ? 'delayed' : 'on_time',
  vehicle_id: null,
});

export type StcpScenario = {
  stops: { id: string; code: string; name: string }[];
  myIdx: number;
  lists: Record<string, Arr[]>;
};

export function genStcp(r: Rng): StcpScenario {
  const n = 16;
  const stops = Array.from({ length: n }, (_, i) => ({ id: `S${i}`, code: `S${i}`, name: `Paragem ${i}` }));
  const myIdx = r.int(5, 12);
  const lists: Record<string, Arr[]> = {};
  const add = (i: number, a: Arr) => {
    const k = `S${i}`;
    const list = lists[k] ?? [];
    list.push(a);
    lists[k] = list;
  };
  const buses = r.int(2, 5);
  for (let b = 0; b < buses; b++) {
    const trip = `502_0_1|${300 + b}|D1|T${b}|N7`;
    const p = r.int(0, myIdx + 3);
    const delay = r.chance(0.3) ? r.int(1, 5) : 0;
    const off = r.int(0, 25);
    for (let i = Math.max(0, p - (r.chance(0.2) ? 0 : 0)); i < n; i++) {
      if (i > myIdx + 7 && r.chance(0.5)) continue;
      add(i, arr('502', trip, 1 + 2 * (i - p) + off, delay));
    }
    if (p > myIdx) add(myIdx, arr('502', trip, -1));
    if (r.chance(0.3)) add(Math.min(n - 1, p + 1), arr('502', trip, 3 + 2 * (p + 1 - p) + off + 4));
  }
  for (let i = 0; i < n; i++)
    for (let k = 0; k < r.int(0, 9); k++)
      add(i, arr(r.pick(['200', '201', '300']), `200_0_1|9|D1|T${i}${k}|N2`, r.int(0, 30)));
  return { stops, myIdx, lists };
}
