import { parseNum } from '../base/index.js';

type Raw = Record<string, unknown>;
export type Result<T> = { ok: true; rec: T } | { ok: false; error: string };
export type Metric = 'weight' | 'height';

export const METRICS: Record<Metric, { label: string; unit: string; min: number; max: number; decimals: number }> = {
  weight: { label: 'Peso', unit: 'kg', min: 0.01, max: 1000, decimals: 3 },
  height: { label: 'Altura', unit: 'cm', min: 1, max: 300, decimals: 1 },
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const round = (v: number, d: number): number => Math.round(v * 10 ** d) / 10 ** d;
const str = (v: unknown, max: number): string =>
  String(v ?? '')
    .trim()
    .slice(0, max);

export type MemberRecord = {
  id: string;
  name: string;
  kind: 'human' | 'pet';
  species: string;
  sex: string;
  birth: string;
  notes: string;
};
export type MeasureRecord = { id: string; member: string; metric: Metric; value: number; date: string };

export function memberRecord(m: Raw): Result<MemberRecord> {
  const rec: MemberRecord = {
    id: String(m.id ?? ''),
    name: str(m.name, 40),
    kind: m.kind === 'pet' ? 'pet' : 'human',
    species: str(m.species, 30),
    sex: str(m.sex, 10),
    birth: String(m.birth || ''),
    notes: str(m.notes, 300),
  };
  if (!rec.name) return { ok: false, error: 'name' };
  if (rec.birth && !DATE.test(rec.birth)) return { ok: false, error: 'birth' };
  return { ok: true, rec };
}

/** id is built from member + metric + date, so the same day replaces itself instead of duplicating. */
export const measureId = (member: string, metric: string, date: string): string => `${member}-${metric}-${date}`;

export function measureRecord(m: Raw): Result<MeasureRecord> {
  const metric = String(m.metric) as Metric;
  const spec = METRICS[metric];
  if (!spec) return { ok: false, error: 'metric' };
  const value = parseNum(m.value);
  const date = String(m.date || '');
  const member = String(m.member ?? '');
  if (!member) return { ok: false, error: 'member' };
  if (!DATE.test(date)) return { ok: false, error: 'date' };
  if (!(value >= spec.min && value <= spec.max)) return { ok: false, error: 'value' };
  return {
    ok: true,
    rec: { id: measureId(member, metric, date), member, metric, value: round(value, spec.decimals), date },
  };
}

/** Measurements of one member and metric, oldest first. */
export const series = (measures: readonly MeasureRecord[], member: string, metric: Metric): MeasureRecord[] =>
  measures.filter((x) => x.member === member && x.metric === metric).sort((a, b) => a.date.localeCompare(b.date));

/** Latest value, the previous one and the change between them; null when there is no data. */
export function latest(
  measures: readonly MeasureRecord[],
  member: string,
  metric: Metric,
): { value: number; date: string; change: number | null; since: string | null } | null {
  const s = series(measures, member, metric);
  const last = s[s.length - 1];
  if (!last) return null;
  const prev = s.length > 1 ? (s[s.length - 2] as MeasureRecord) : null;
  return {
    value: last.value,
    date: last.date,
    change: prev ? round(last.value - prev.value, METRICS[metric].decimals) : null,
    since: prev ? prev.date : null,
  };
}

/** Age in whole years and months at `today` ('YYYY-MM-DD'); null without a valid birth date. */
export function age(birth: string, today: string): { years: number; months: number; total: number } | null {
  if (!DATE.test(birth || '') || birth > today) return null;
  const [by, bm, bd] = birth.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  const months = (ty - by) * 12 + (tm - bm) - (td < bd ? 1 : 0);
  return { years: Math.floor(months / 12), months: months % 12, total: months };
}

export function ageText(birth: string, today: string): string {
  const a = age(birth, today);
  if (!a) return '';
  if (a.years < 1) return a.months === 1 ? '1 mês' : `${a.months} meses`;
  return (
    a.years +
    (a.years === 1 ? ' ano' : ' anos') +
    (a.months ? ` e ${a.months} ${a.months === 1 ? 'mês' : 'meses'}` : '')
  );
}
