import {
  byOdometer,
  type CarSummary,
  type Consumption,
  consumption,
  type FuelRecord,
  fuelRecord,
  kmPerDay,
  litersFromLevel,
  monthlyKm,
  monthlySpend,
  odoPoints,
  type Reminder,
  reminders,
  type ServiceRecord,
  type StatusRecord,
  serviceRecord,
  statusRecord,
  summarize,
  summary,
  type TollRecord,
} from '@argos/core/car';
import { dateBR, dec, eur, eur3, km } from './format.js';

export type FuelItem = FuelRecord & { rev: number };
export type ServiceItem = ServiceRecord & { rev: number };
export type StatusItem = StatusRecord & { rev: number };
export type TollItem = Omit<TollRecord, 'vat'> & { vatCents: number };

export interface Tile {
  k: string;
  v: string;
  u?: string;
}
export interface Bar {
  label: string;
  value: number;
  text: string;
}
export interface Tank {
  date: string;
  pct: number;
  liters: number | null;
  rangeKm: number | null;
}
export interface CarView {
  tiles: Tile[];
  tank: Tank | null;
  reminders: Reminder[];
  consumption: Bar[];
  spend: Bar[];
  km: Bar[];
  lastOdo: number;
}

const short = (month: string): string => `${month.slice(5)}/${month.slice(2, 4)}`;

/** Quando o último odômetro com nível de tanque é mais recente que o último abastecimento, vale o nível dele. */
const tankOf = (fuels: FuelItem[], statuses: StatusItem[], tankL: number): Tank | null => {
  if (!fuels.length) return null;
  const last = [...statuses].sort((a, b) => a.date.localeCompare(b.date) || a.odometer - b.odometer).pop();
  if (!last || last.fuelLevel == null) return null;
  const pct = Math.max(0, Math.min(100, last.fuelLevel));
  return { date: last.date, pct, liters: litersFromLevel(pct, tankL), rangeKm: last.dashRange ?? null };
};

export const carView = (
  fuels: FuelItem[],
  services: ServiceItem[],
  statuses: StatusItem[],
  today: string,
  tankL: number,
): CarView => {
  const s: CarSummary = summary(fuels, services, statuses);
  const pts = odoPoints(fuels, services, statuses);
  const perDay = kmPerDay(pts);
  const spentAll = s.spentCents + services.reduce((a, x) => a + (x.costCents || 0), 0);
  const tiles: Tile[] = fuels.length
    ? [
        { k: 'Odômetro', v: km(s.lastOdo), u: 'km' },
        { k: 'Último consumo', v: dec(s.lastKmPerL), u: 'km/l' },
        { k: 'Média', v: dec(s.avgKmPerL), u: 'km/l' },
        { k: 'Custo por km', v: s.avgCostPerKmCents == null ? '–' : eur(s.avgCostPerKmCents) },
        { k: 'Preço médio/l', v: s.avgPriceMilli == null ? '–' : eur3(s.avgPriceMilli) },
        { k: 'Km por dia', v: perDay == null ? '–' : dec(perDay, 0), u: 'km' },
        { k: 'Total gasto', v: eur(spentAll) },
      ]
    : [];
  const cons: Consumption[] = consumption(fuels);
  return {
    tiles,
    tank: tankOf(fuels, statuses, tankL),
    reminders: reminders(services, s.lastOdo, today),
    consumption: cons.slice(-24).map((c) => ({
      label: dateBR(c.date).slice(0, 5),
      value: Math.round(c.kmPerL * 100) / 100,
      text: `${dec(c.kmPerL, 2)} km/l (${dec(c.lPer100, 1)} l/100 km, ${km(c.km)} km)`,
    })),
    spend: monthlySpend(fuels, services)
      .slice(-24)
      .map((m) => ({ label: short(m.month), value: m.totalCents / 100, text: eur(m.totalCents) })),
    km: monthlyKm(pts)
      .slice(-24)
      .map((m) => ({ label: short(m.month), value: m.km, text: `${km(m.km)} km` })),
    lastOdo: s.lastOdo,
  };
};

export const reminderText = (r: Reminder): string =>
  [
    r.kmLeft == null ? '' : r.kmLeft >= 0 ? `faltam ${km(r.kmLeft)} km` : `passou ${km(-r.kmLeft)} km`,
    r.daysLeft == null ? '' : r.daysLeft >= 0 ? `em ${r.daysLeft} dias` : `venceu há ${-r.daysLeft} dias`,
  ]
    .filter(Boolean)
    .join(' · ');

export const REMINDER_LABEL = { overdue: 'atrasado', soon: 'em breve', ok: 'ok' } as const;

export const tollSummary = (items: TollItem[]) => summarize(items.map((t) => ({ ...t, vat: t.vatCents / 100 })));

export const fuelSubtitle = (f: FuelItem): string =>
  `${dec(f.liters, 2)} l · ${eur(f.totalCents)} · ${eur3(f.priceMilli)}/l${f.full ? '' : ' · parcial'}${f.station ? ` · ${f.station}` : ''}${f.note ? ` · ${f.note}` : ''}`;

export const statusSubtitle = (x: StatusItem, tankL: number): string =>
  [
    x.fuelLevel != null ? `tanque ≈ ${litersFromLevel(x.fuelLevel, tankL)} l (${Math.round(x.fuelLevel)}%)` : '',
    x.dashRange != null ? `autonomia ${km(x.dashRange)} km` : '',
    x.dashAvg != null ? `painel ${dec(x.dashAvg, 1)} l/100 km` : '',
    x.note,
  ]
    .filter(Boolean)
    .join(' · ');

export const serviceSubtitle = (x: ServiceItem): string =>
  `${x.odometer ? `${km(x.odometer)} km · ` : ''}${eur(x.costCents || 0)}${x.nextKm ? ` · próxima ${km(x.nextKm)} km` : ''}${x.nextDate ? ` · até ${dateBR(x.nextDate)}` : ''}`;

/** Postos já usados, do mais frequente ao menos; o primeiro é o padrão do formulário. */
export const stationNames = (fuels: FuelItem[], current?: string): string[] => {
  const n = new Map<string, number>();
  for (const f of fuels) if (f.station) n.set(f.station, (n.get(f.station) ?? 0) + 1);
  const names = [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR')).map(([k]) => k);
  if (current && !names.includes(current)) names.push(current);
  return names;
};

export const sortedFuels = (fuels: FuelItem[]): FuelItem[] => [...fuels].sort(byOdometer).reverse();

const FUEL_ERR = { date: 'a data', odometer: 'o km', liters: 'os litros', total: 'o valor' } as const;

export type Built<T> = { ok: true; body: T } | { ok: false; message: string };

export interface FuelForm {
  date: string;
  odometer: string;
  liters: string;
  total: string;
  station: string;
  note: string;
  level: number;
}
export const buildFuel = (f: FuelForm): Built<Record<string, unknown>> => {
  const r = fuelRecord({
    id: 'x',
    date: f.date,
    odometer: f.odometer,
    liters: f.liters,
    total: f.total,
    fuelLevel: f.level,
    station: f.station,
    note: f.note,
  });
  if (!r.ok) return { ok: false, message: `Confira ${FUEL_ERR[r.error as keyof typeof FUEL_ERR] ?? 'os campos'}.` };
  const x = r.rec;
  return {
    ok: true,
    body: {
      date: x.date,
      odometerKm: Math.round(x.odometer),
      liters: x.liters,
      totalCents: x.totalCents,
      full: x.full,
      fuelLevelPct: x.fuelLevel ?? null,
      station: x.station || null,
      note: x.note || null,
    },
  };
};

export interface StatusForm {
  date: string;
  odometer: string;
  levelOn: boolean;
  level: number;
  dashRange: string;
  dashAvg: string;
  note: string;
}
export const buildStatus = (f: StatusForm): Built<Record<string, unknown>> => {
  const r = statusRecord({
    id: 'x',
    date: f.date,
    odometer: f.odometer,
    fuelLevel: f.levelOn ? f.level : '',
    dashRange: f.dashRange,
    dashAvg: f.dashAvg,
    note: f.note,
  });
  if (!r.ok) return { ok: false, message: r.error === 'date' ? 'Confira a data.' : 'Confira o km.' };
  const x = r.rec;
  return {
    ok: true,
    body: {
      date: x.date,
      odometerKm: Math.round(x.odometer),
      fuelLevelPct: x.fuelLevel == null ? null : Math.round(x.fuelLevel),
      dashRangeKm: x.dashRange == null ? null : Math.round(x.dashRange),
      dashAvgL100: x.dashAvg ?? null,
      note: x.note || null,
    },
  };
};

export interface ServiceForm {
  kind: string;
  date: string;
  odometer: string;
  cost: string;
  nextKm: string;
  nextDate: string;
}
export const buildService = (f: ServiceForm): Built<Record<string, unknown>> => {
  const r = serviceRecord({ ...f, id: 'x' });
  if (!r.ok) return { ok: false, message: r.error === 'kind' ? 'Diga o que foi feito.' : 'Confira a data.' };
  const x = r.rec;
  return {
    ok: true,
    body: {
      date: x.date,
      odometerKm: Math.round(x.odometer),
      kind: x.kind,
      costCents: x.costCents,
      nextKm: x.nextKm == null ? null : Math.round(x.nextKm),
      nextDate: x.nextDate ?? null,
    },
  };
};

export const VIEWS = [
  { id: 'resumo', label: 'Resumo' },
  { id: 'abastecimentos', label: 'Abastecimentos' },
  { id: 'registros', label: 'Registros' },
];
export const readVehicle = (v: unknown): { tankL: number } => {
  const n = Number((v as { tankL?: unknown } | null)?.tankL);
  return { tankL: Number.isFinite(n) && n >= 5 && n <= 300 ? Math.round(n) : 45 };
};
