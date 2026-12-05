import {
  ageText,
  type ExamRecord,
  type ExamResult,
  latest,
  METRICS,
  type MeasureRecord,
  type MemberRecord,
  type Metric,
  measureRecord,
  memberRecord,
  series,
} from '@argos/core/health';
import { dateBR } from './format.js';

export type MemberItem = Omit<MemberRecord, 'id'> & { id: string; rev: number };
export type MeasureItem = MeasureRecord;
export type ExamItem = Omit<ExamRecord, 'id' | 'member'> & { id: string; member: string; fileId?: string | null };

export const fmtMetric = (v: number, m: Metric): string =>
  v.toLocaleString('pt-BR', { maximumFractionDigits: METRICS[m].decimals });
export const withUnit = (v: number, m: Metric): string => `${fmtMetric(v, m)} ${METRICS[m].unit}`;
export const fmtN = (v: number, d = 1): string => v.toLocaleString('pt-BR', { maximumFractionDigits: d });

export const byName = (members: MemberItem[]): MemberItem[] =>
  [...members].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id));

export interface MeasureTile {
  k: string;
  v: string;
  u?: string;
  s?: string;
}
export const measureTiles = (m: MemberItem, measures: MeasureItem[], today: string): MeasureTile[] => {
  const w = latest(measures, m.id, 'weight');
  const h = latest(measures, m.id, 'height');
  const ageTxt = ageText(m.birth, today) || '–';
  const chg =
    w?.change == null || !w.since
      ? undefined
      : `${w.change > 0 ? '▲' : w.change < 0 ? '▼' : '='} ${fmtMetric(Math.abs(w.change), 'weight')} kg desde ${dateBR(w.since)}`;
  return [
    {
      k: 'Peso atual',
      v: w ? fmtMetric(w.value, 'weight') : '–',
      ...(w ? { u: 'kg' } : {}),
      ...(chg ? { s: chg } : {}),
    },
    {
      k: 'Altura atual',
      v: h ? fmtMetric(h.value, 'height') : '–',
      ...(h ? { u: 'cm', s: `em ${dateBR(h.date)}` } : {}),
    },
    {
      k: m.kind === 'pet' ? `Bicho${m.species ? ` · ${m.species}` : ''}` : 'Pessoa',
      v: ageTxt,
      ...(m.birth ? { s: `nasc. ${dateBR(m.birth)}` } : {}),
    },
  ];
};

export const measureSeries = (measures: MeasureItem[], member: string, metric: Metric): MeasureItem[] =>
  series(measures, member, metric);

const MEMBER_ERR = { name: 'o nome', birth: 'a data de nascimento' } as const;
export interface MemberForm {
  name: string;
  kind: string;
  birth: string;
  species: string;
  sex: string;
  notes: string;
}
export type Built<T> = { ok: true; body: T } | { ok: false; message: string };

export const buildMember = (f: MemberForm): Built<Record<string, unknown>> => {
  const r = memberRecord({ id: 'x', ...f });
  if (!r.ok) return { ok: false, message: `Confira ${MEMBER_ERR[r.error as keyof typeof MEMBER_ERR] ?? 'os campos'}.` };
  const x = r.rec;
  return {
    ok: true,
    body: {
      name: x.name,
      kind: x.kind,
      species: x.species || null,
      sex: x.sex || null,
      birth: x.birth || null,
      notes: x.notes || null,
    },
  };
};

const MEASURE_ERR = { metric: 'a medida', member: 'a pessoa', date: 'a data', value: 'o valor' } as const;
export const buildMeasure = (f: {
  member: string;
  metric: string;
  value: string;
  date: string;
}): Built<{ memberId: string; metric: Metric; value: number; date: string }> => {
  const r = measureRecord(f);
  if (!r.ok)
    return { ok: false, message: `Confira ${MEASURE_ERR[r.error as keyof typeof MEASURE_ERR] ?? 'os campos'}.` };
  return { ok: true, body: { memberId: r.rec.member, metric: r.rec.metric, value: r.rec.value, date: r.rec.date } };
};

export const examTitle = (e: ExamItem): string =>
  [e.lab, e.place, e.episode && `episódio ${e.episode}`].filter(Boolean).join(' · ');

export type { ExamResult };
export const TABS = [
  { id: 'medidas', label: 'Medidas' },
  { id: 'exames', label: 'Exames' },
];
