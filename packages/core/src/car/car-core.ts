import { addMonths, type Cents, daysBetween, parseNum, toCents } from '../base/index.js';

type Raw = Record<string, unknown>;
export type Result<T> = { ok: true; rec: T } | { ok: false; error: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown, max: number): string =>
  String(v ?? '')
    .trim()
    .slice(0, max);

export const TANK_L = 45;

export type FuelRecord = {
  id: string;
  date: string;
  odometer: number;
  liters: number;
  totalCents: Cents;
  full: boolean;
  fuelLevel?: number;
  station: string;
  note: string;
  priceMilli: number;
};

export type ServiceRecord = {
  id: string;
  date: string;
  odometer: number;
  kind: string;
  costCents: Cents;
  nextKm?: number;
  nextDate?: string;
  note: string;
};

export type StatusRecord = {
  id: string;
  date: string;
  odometer: number;
  fuelLevel?: number;
  dashRange?: number;
  dashAvg?: number;
  note: string;
};

export type FuelLike = Pick<FuelRecord, 'id' | 'date' | 'odometer' | 'liters' | 'totalCents' | 'full'>;
export type ServiceLike = {
  date: string;
  odometer?: number;
  kind?: string;
  costCents?: Cents;
  nextKm?: number;
  nextDate?: string;
};
export type StatusLike = { odometer?: number };

/** Validate and normalise a fuel record from form input. */
export function fuelRecord(f: Raw): Result<FuelRecord> {
  const date = String(f.date || '');
  const odometer = parseNum(f.odometer);
  const liters = parseNum(f.liters);
  const totalEuros = parseNum(f.total);
  const level = parseNum(f.fuelLevel);
  if (!DATE.test(date)) return { ok: false, error: 'date' };
  if (!(odometer >= 0)) return { ok: false, error: 'odometer' };
  if (!(liters > 0 && liters < 1000)) return { ok: false, error: 'liters' };
  if (!(totalEuros >= 0 && totalEuros < 100000)) return { ok: false, error: 'total' };
  const totalCents = toCents(totalEuros);
  const rec: FuelRecord = {
    id: String(f.id ?? ''),
    date,
    odometer,
    liters,
    totalCents,
    full: f.full !== false,
    station: str(f.station, 60),
    note: str(f.note, 200),
    priceMilli: Math.round((totalCents * 10) / liters),
  };
  if (level >= 0 && level <= 100) {
    rec.fuelLevel = level;
    rec.full = level >= 100;
  }
  return { ok: true, rec };
}

export const byOdometer = (a: { odometer: number; date: string }, b: { odometer: number; date: string }): number =>
  a.odometer - b.odometer || a.date.localeCompare(b.date);

export type Consumption = {
  id: string;
  date: string;
  odometer: number;
  km: number;
  litres: number;
  costCents: Cents;
  kmPerL: number;
  lPer100: number;
  costPerKmCents: number;
};

/** Full-tank method: litres since the previous full fill-up (partials included) over the km driven. */
export function consumption(fuels: readonly FuelLike[]): Consumption[] {
  const list = [...fuels].sort(byOdometer);
  const out: Consumption[] = [];
  let prev: FuelLike | null = null;
  let litres = 0;
  let costCents = 0;
  for (const f of list) {
    if (prev) {
      litres += f.liters;
      costCents += f.totalCents;
    }
    if (f.full) {
      if (prev && f.odometer > prev.odometer) {
        const km = f.odometer - prev.odometer;
        out.push({
          id: f.id,
          date: f.date,
          odometer: f.odometer,
          km,
          litres,
          costCents,
          kmPerL: km / litres,
          lPer100: (litres / km) * 100,
          costPerKmCents: costCents / km,
        });
      }
      prev = f;
      litres = 0;
      costCents = 0;
    }
  }
  return out;
}

export type CarSummary = {
  count: number;
  spentCents: Cents;
  litres: number;
  lastOdo: number;
  avgKmPerL: number | null;
  avgLPer100: number | null;
  avgCostPerKmCents: number | null;
  lastKmPerL: number | null;
  avgPriceMilli: number | null;
};

export function summary(
  fuels: readonly FuelLike[],
  services: readonly ServiceLike[] = [],
  statuses: readonly StatusLike[] = [],
): CarSummary {
  const list = [...fuels].sort(byOdometer);
  const cons = consumption(list);
  const spentCents = list.reduce((s, f) => s + f.totalCents, 0);
  const litres = list.reduce((s, f) => s + f.liters, 0);
  const lastOdo = Math.max(
    0,
    ...list.map((f) => f.odometer),
    ...services.map((s) => s.odometer || 0),
    ...statuses.map((s) => s.odometer || 0),
  );
  const kmCovered = cons.reduce((s, c) => s + c.km, 0);
  const consL = cons.reduce((s, c) => s + c.litres, 0);
  const consCost = cons.reduce((s, c) => s + c.costCents, 0);
  const last = cons[cons.length - 1];
  return {
    count: list.length,
    spentCents,
    litres,
    lastOdo,
    avgKmPerL: consL ? kmCovered / consL : null,
    avgLPer100: kmCovered ? (consL / kmCovered) * 100 : null,
    avgCostPerKmCents: kmCovered ? consCost / kmCovered : null,
    lastKmPerL: last ? last.kmPerL : null,
    avgPriceMilli: litres ? Math.round((spentCents * 10) / litres) : null,
  };
}

/** Money spent per calendar month (fuel + services), oldest first. */
export function monthlySpend(
  fuels: readonly Pick<FuelLike, 'date' | 'totalCents'>[],
  services: readonly Pick<ServiceLike, 'date' | 'costCents'>[] = [],
): { month: string; totalCents: Cents }[] {
  const m = new Map<string, number>();
  const rows = [
    ...fuels.map((f) => ({ date: f.date, v: f.totalCents })),
    ...services.map((s) => ({ date: s.date, v: s.costCents || 0 })),
  ];
  for (const r of rows) {
    const k = r.date.slice(0, 7);
    m.set(k, (m.get(k) || 0) + r.v);
  }
  return [...m.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, totalCents]) => ({ month, totalCents }));
}

export type ReminderState = 'overdue' | 'soon' | 'ok';
export type Reminder = { kind: string; kmLeft: number | null; daysLeft: number | null; state: ReminderState };

/** Reminders from service records with nextKm and/or nextDate; newest record per kind wins; overdue first. */
export function reminders(
  services: readonly Pick<ServiceLike, 'date' | 'kind' | 'nextKm' | 'nextDate'>[],
  odometerKm: number,
  today: string,
): Reminder[] {
  const latest = new Map<string, (typeof services)[number]>();
  for (const s of [...services].sort((a, b) => a.date.localeCompare(b.date))) {
    latest.set(String(s.kind ?? '').toLowerCase(), s);
  }
  const out: Reminder[] = [];
  for (const s of latest.values()) {
    const left = s.nextKm !== undefined && Number.isFinite(s.nextKm) ? s.nextKm - odometerKm : null;
    const days = s.nextDate ? daysBetween(today, s.nextDate) : null;
    if (left === null && days === null) continue;
    const overdue = (left !== null && left < 0) || (days !== null && days < 0);
    const soon = (left !== null && left <= 1000) || (days !== null && days <= 30);
    out.push({ kind: s.kind ?? '', kmLeft: left, daysLeft: days, state: overdue ? 'overdue' : soon ? 'soon' : 'ok' });
  }
  const rank: Record<ReminderState, number> = { overdue: 0, soon: 1, ok: 2 };
  return out.sort((a, b) => rank[a.state] - rank[b.state]);
}

export function serviceRecord(s: Raw): Result<ServiceRecord> {
  const date = String(s.date || '');
  const kind = str(s.kind, 60);
  if (!DATE.test(date)) return { ok: false, error: 'date' };
  if (!kind) return { ok: false, error: 'kind' };
  const odometer = parseNum(s.odometer);
  const cost = parseNum(s.cost);
  const nextKm = parseNum(s.nextKm);
  const nextDate = String(s.nextDate || '');
  const rec: ServiceRecord = {
    id: String(s.id ?? ''),
    date,
    // biome-ignore lint/complexity/useMathMinMax: NaN deve virar 0 (Math.max devolveria NaN)
    odometer: odometer >= 0 ? odometer : 0,
    kind,
    costCents: cost >= 0 ? toCents(cost) : 0,
    note: str(s.note, 200),
  };
  if (Number.isFinite(nextKm)) rec.nextKm = nextKm;
  if (DATE.test(nextDate)) rec.nextDate = nextDate;
  return { ok: true, rec };
}

/** Odometer reading not tied to a fill-up. Optional: fuelLevel (% of tank), dashRange (km), dashAvg (l/100 km). */
export function statusRecord(s: Raw): Result<StatusRecord> {
  const date = String(s.date || '');
  const odometer = parseNum(s.odometer);
  const fuelLevel = parseNum(s.fuelLevel);
  const dashRange = parseNum(s.dashRange);
  const dashAvg = parseNum(s.dashAvg);
  if (!DATE.test(date)) return { ok: false, error: 'date' };
  if (!(odometer >= 0)) return { ok: false, error: 'odometer' };
  const rec: StatusRecord = { id: String(s.id ?? ''), date, odometer, note: str(s.note, 200) };
  if (fuelLevel >= 0 && fuelLevel <= 100) rec.fuelLevel = fuelLevel;
  if (dashRange >= 0 && dashRange < 5000) rec.dashRange = dashRange;
  if (dashAvg > 0 && dashAvg < 100) rec.dashAvg = dashAvg;
  return { ok: true, rec };
}

export type OdoPoint = { date: string; odometer: number };

/** Every dated odometer reading (fill-ups, services, statuses), oldest first, one per date (highest km wins). */
export function odoPoints(
  fuels: readonly { date: string; odometer: number }[] = [],
  services: readonly { date: string; odometer?: number }[] = [],
  statuses: readonly { date: string; odometer?: number }[] = [],
): OdoPoint[] {
  const m = new Map<string, number>();
  for (const r of [...fuels, ...services, ...statuses]) {
    const odo = r.odometer ?? 0;
    if (!(odo > 0) || !r.date) continue;
    m.set(r.date, Math.max(m.get(r.date) || 0, odo));
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, odometer]) => ({ date, odometer }));
}

const dayNum = (d: string): number => daysBetween('1970-01-01', d);
const nextMonth = (ym: string): string => addMonths(ym, 1);

/** Km per calendar month, interpolating the odometer linearly between readings. */
export function monthlyKm(points: readonly OdoPoint[]): { month: string; km: number }[] {
  const first = points[0];
  const lastPoint = points[points.length - 1];
  if (points.length < 2 || !first || !lastPoint) return [];
  const at = (d: string): number => {
    const t = dayNum(d);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1] as OdoPoint;
      const b = points[i] as OdoPoint;
      const ta = dayNum(a.date);
      const tb = dayNum(b.date);
      if (t <= tb) return t <= ta ? a.odometer : a.odometer + ((b.odometer - a.odometer) * (t - ta)) / (tb - ta);
    }
    return lastPoint.odometer;
  };
  const out: { month: string; km: number }[] = [];
  const firstM = first.date.slice(0, 7);
  const lastM = lastPoint.date.slice(0, 7);
  for (let ym = firstM; ym <= lastM; ym = nextMonth(ym)) {
    const from = ym === firstM ? first.date : `${ym}-01`;
    const to = ym === lastM ? lastPoint.date : `${nextMonth(ym)}-01`;
    const km = at(to) - at(from);
    if (km > 0 || from !== to) out.push({ month: ym, km: Math.max(0, Math.round(km)) });
  }
  return out;
}

/** Average km per day over the span of the readings; null with fewer than two readings or no time elapsed. */
export function kmPerDay(points: readonly OdoPoint[]): number | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (points.length < 2 || !first || !last) return null;
  const days = dayNum(last.date) - dayNum(first.date);
  return days > 0 ? (last.odometer - first.odometer) / days : null;
}

/** Litres estimated from the gauge percentage (the needle is not linear). */
export const litersFromLevel = (pct: number | undefined, tankL: number = TANK_L): number | null =>
  pct !== undefined && Number.isFinite(pct) ? Math.round((pct / 100) * tankL) : null;
