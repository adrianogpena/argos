import { readFileSync } from 'node:fs';

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const car = load('car');
const health = load('health');
const prefs = structuredClone(car.prefs);
const ids = { n: 0 };
const newId = (p) => `${p}-${++ids.n}`;

const reply = (send, res, status, body) => {
  send(res, status, body);
  return true;
};
const ok = (send, res, body, status = 200) => reply(send, res, status, { ok: true, ...body });
const notFound = (send, res) => reply(send, res, 404, { error: { code: 'not_found', message: 'not found' } });
const stale = (send, res, rev) =>
  reply(send, res, 409, { error: { code: 'rev', message: 'changed; reload' }, current: rev });

/** Lê o corpo, responde depois e já avisa que o pedido foi tratado. */
const later = (readBody, req, fn) => {
  readBody(req).then(fn);
  return true;
};

const fuelOf = (b) => ({
  date: b.date,
  odometer: b.odometerKm,
  liters: b.liters,
  totalCents: b.totalCents,
  full: b.full,
  ...(b.fuelLevelPct != null ? { fuelLevel: b.fuelLevelPct } : {}),
  station: b.station ?? '',
  note: b.note ?? '',
  priceMilli: Math.round((b.totalCents * 10) / b.liters),
});
const serviceOf = (b) => ({
  date: b.date,
  odometer: b.odometerKm ?? 0,
  kind: b.kind,
  costCents: b.costCents ?? 0,
  ...(b.nextKm != null ? { nextKm: b.nextKm } : {}),
  ...(b.nextDate ? { nextDate: b.nextDate } : {}),
  note: b.note ?? '',
});
const statusOf = (b) => ({
  date: b.date,
  odometer: b.odometerKm,
  ...(b.fuelLevelPct != null ? { fuelLevel: b.fuelLevelPct } : {}),
  ...(b.dashRangeKm != null ? { dashRange: b.dashRangeKm } : {}),
  ...(b.dashAvgL100 != null ? { dashAvg: b.dashAvgL100 } : {}),
  note: b.note ?? '',
});
const memberOf = (b) => ({
  name: b.name,
  kind: b.kind,
  species: b.species ?? '',
  sex: b.sex ?? '',
  birth: b.birth ?? '',
  notes: b.notes ?? '',
});

const ENTITIES = {
  '/api/car/fuel': [car.fuel, fuelOf],
  '/api/car/service': [car.service, serviceOf],
  '/api/car/status': [car.status, statusOf],
  '/api/health/members': [health.members, memberOf],
};

/** Responde as rotas de Carro e Saúde do mock. Devolve `true` quando tratou o pedido. */
export const carHealth = (req, res, url, live, readBody, send) => {
  const p = url.pathname;
  const get = req.method === 'GET';
  for (const [base, [list, map]] of Object.entries(ENTITIES)) {
    if (get && p === base) return ok(send, res, { items: list });
    if (!live) continue;
    if (req.method === 'POST' && p === base)
      return later(readBody, req, (b) => {
        const row = { id: newId(base.split('/').pop()), rev: 1, ...map(b) };
        list.push(row);
        ok(send, res, { id: row.id, rev: 1 }, 201);
      });
    const m = p.startsWith(`${base}/`) ? p.slice(base.length + 1) : null;
    if (m && req.method === 'PATCH')
      return later(readBody, req, (b) => {
        const row = list.find((x) => x.id === m);
        if (!row) return notFound(send, res);
        if (b.rev !== undefined && b.rev !== row.rev) return stale(send, res, row.rev);
        const { rev: _r, ...rest } = b;
        Object.assign(row, map({ ...row, odometerKm: row.odometer, ...rest }), { rev: row.rev + 1 });
        ok(send, res, { id: row.id, rev: row.rev });
      });
    if (m && req.method === 'DELETE') {
      const i = list.findIndex((x) => x.id === m);
      if (i < 0) return notFound(send, res);
      if (list[i].rev !== Number(url.searchParams.get('rev'))) return stale(send, res, list[i].rev);
      list.splice(i, 1);
      if (base === '/api/health/members') {
        health.measures = health.measures.filter((x) => x.member !== m);
      }
      return ok(send, res, {});
    }
  }
  if (get && p === '/api/car/tolls') return ok(send, res, { from: '2026-06', items: car.tolls, totals: [] });
  if (get && p === '/api/car/prices') return ok(send, res, { items: car.prices, next: null });
  if (p === '/api/car/prices' && live && req.method === 'POST')
    return later(readBody, req, (b) => {
      car.prices.unshift({ stationId: b.stationId, date: b.date, priceMilli: b.priceMilli, source: 'app' });
      ok(send, res, {}, 201);
    });
  const pref = /^\/api\/prefs\/(car\.(?:favorite|vehicle))$/.exec(p);
  if (pref) {
    const key = pref[1];
    if (get)
      return reply(send, res, 200, { ok: true, key, value: prefs[key]?.value ?? null, rev: prefs[key]?.rev ?? 0 });
    if (live && req.method === 'PUT')
      return later(readBody, req, (b) => {
        prefs[key] = { value: b.value, rev: (prefs[key]?.rev ?? 0) + 1 };
        ok(send, res, { key, rev: prefs[key].rev });
      });
  }
  if (get && p === '/api/health/measures') {
    const m = url.searchParams.get('member');
    return ok(send, res, { items: health.measures.filter((x) => !m || x.member === m) });
  }
  if (live && p === '/api/health/measures' && req.method === 'POST')
    return later(readBody, req, (b) => {
      const i = health.measures.findIndex((x) => x.member === b.memberId && x.metric === b.metric && x.date === b.date);
      const row = {
        id: i >= 0 ? health.measures[i].id : newId('meas'),
        member: b.memberId,
        metric: b.metric,
        value: b.value,
        date: b.date,
      };
      if (i >= 0) health.measures[i] = row;
      else health.measures.push(row);
      ok(send, res, {}, 201);
    });
  const meas = /^\/api\/health\/measures\/([^/]+)$/.exec(p);
  if (live && meas && req.method === 'DELETE') {
    health.measures = health.measures.filter((x) => x.id !== meas[1]);
    return ok(send, res, {});
  }
  if (get && p === '/api/health/exams') return ok(send, res, { items: health.exams });
  if (get && p === '/api/health/results') {
    const m = url.searchParams.get('member');
    if (!m) return reply(send, res, 400, { error: { code: 'validation', message: 'member required' } });
    return ok(send, res, { items: health.results.filter((x) => x.member === m), overview: [] });
  }
  return false;
};

export const dgeg = car.dgeg;
