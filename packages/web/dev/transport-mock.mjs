import { readFileSync } from 'node:fs';

const setup = JSON.parse(readFileSync(new URL('./fixtures/bus-setup.json', import.meta.url), 'utf8'));
const homeReport = JSON.parse(readFileSync(new URL('./fixtures/home-report.json', import.meta.url), 'utf8'));
const stcp = JSON.parse(readFileSync(new URL('./fixtures/stcp.json', import.meta.url), 'utf8'));
const stcpCalls = { n: 0 };
let pref = { value: setup, rev: 1 };

const reply = (send, res, status, body) => {
  send(res, status, body);
  return true;
};

/** Configuração dos ônibus (prefs bus.setup) e a rede UNIR (vazia: sem ≈ nem percursos além dos diretos). */
export const transport = (req, res, url, live, readBody, send) => {
  const p = url.pathname;
  if (p === '/api/reports/home') return reply(send, res, 200, homeReport);
  if (p === '/api/unir-net') return reply(send, res, 200, { records: [] });
  const s = /^\/api\/stcp\/(.*)$/.exec(p)?.[1];
  if (s !== undefined) {
    stcpCalls.n += 1;
    if (s === 'calls') return reply(send, res, 200, { n: stcpCalls.n });
    const rt = /^stops\/([A-Z0-9]+)\/realtime$/.exec(s);
    if (rt) {
      const idx = stcp.stops.findIndex((x) => x.stop_id === rt[1]);
      const { trip, nextIdx, minutesAtNext, step } = stcp.bus;
      const arrivals =
        idx >= nextIdx
          ? [
              {
                route_short_name: 'EX1',
                trip_id: trip,
                trip_headsign: 'Alameda Seis',
                arrival_minutes: minutesAtNext + (idx - nextIdx) * step,
                delay_minutes: idx === 5 ? 2.4 : null,
                estimated_arrival_time: null,
              },
            ]
          : [];
      return reply(send, res, 200, { stop_name: stcp.stops[idx]?.stop_name, data_source: 'realtime', arrivals });
    }
    if (/^stops\/[A-Z0-9]+\/routes$/.test(s)) return reply(send, res, 200, { dropdown_routes: stcp.routes });
    if (/^route\/9001\/stops\/direction$/.test(s)) {
      return reply(send, res, 200, url.searchParams.get('direction_id') === '0' ? { stops: stcp.stops } : []);
    }
    return reply(send, res, 404, { error: { code: 'not_found', message: 'path not allowed' } });
  }
  if (p === '/api/prefs/bus.setup') {
    if (req.method === 'GET')
      return reply(send, res, 200, { ok: true, key: 'bus.setup', value: pref.value, rev: pref.rev });
    if (live && req.method === 'PUT') {
      readBody(req).then((b) => {
        pref = { value: b.value, rev: pref.rev + 1 };
        send(res, 200, { ok: true, key: 'bus.setup', rev: pref.rev });
      });
      return true;
    }
    return reply(send, res, 409, { error: { code: 'mirror_readonly', message: 'mirror' } });
  }
  return false;
};
