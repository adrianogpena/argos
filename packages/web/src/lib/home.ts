import type { BusResult } from '@argos/core/transport';
import { dec, eur0, km } from './format.js';

export interface HomeReport {
  month: string;
  totalCents: number;
  prevTotalCents: number;
  delta: number | null;
  fallback: boolean;
  reminders: { kind: string; state: 'overdue' | 'soon' | 'ok'; kmLeft: number | null; daysLeft: number | null }[];
  pendingReview: number;
  daily: { days: number; totals: number[]; avgCents: number; maxCents: number; daysWithSpend: number };
  tank: { level: number; date: string; liters: number; range: number | null } | null;
  car: { lastOdo: number; avgLPer100: number | null; lastConsumption: unknown };
}

/** Euros inteiros com o símbolo na frente, como o v1 (€ 78). */
export const euroRound = (cents: number): string => `€ ${eur0(cents)}`;

/** Fração do mostrador do gasto: o mês contra o anterior (0 sem mês anterior). */
export const spendFraction = (r: Pick<HomeReport, 'totalCents' | 'prevTotalCents'>): number =>
  r.prevTotalCents ? r.totalCents / r.prevTotalCents : 0;

export const deltaText = (delta: number | null): string =>
  delta == null
    ? 'sem mês anterior para comparar'
    : `${delta > 0 ? '▲ ' : delta < 0 ? '▼ ' : ''}${Math.abs(Math.round(delta * 100))}% contra o mês anterior`;

export const consumptionText = (avg: number | null): string =>
  avg == null ? 'Consumo ainda sem abastecimentos completos' : `Consumo médio ${dec(avg, 1)} L/100 km`;

export const dailySummary = (d: HomeReport['daily']): string =>
  `Média ${euroRound(d.avgCents)} por dia · maior dia ${d.totals.indexOf(d.maxCents) + 1} (${euroRound(d.maxCents)})`;

/** Tempo até o ônibus: "12 min" ou "1 h 05". */
export const minsText = (m: number): string =>
  m < 60 ? `${m}` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;

export const kmText = km;

/** Texto de uma linha de "Próximo ônibus" (I-01). */
export const busLine = (
  r: BusResult,
  hm: (ms: number) => string,
): { label: string; detail: string; minutes: number | null } => {
  if (r.err) return { label: r.label, detail: 'Sem resposta agora.', minutes: null };
  if (r.empty)
    return {
      label: r.label,
      detail: r.kind === 'unir' ? 'Nenhum horário nos próximos 7 dias.' : 'Sem previsão agora.',
      minutes: null,
    };
  if (r.kind === 'stcp') {
    const [first, ...rest] = r.minutesList ?? [];
    return {
      label: r.label,
      detail: `${r.stop} · ao vivo${rest.length ? ` · depois ${rest.map(minsText).join(' · ')} min` : ''}`,
      minutes: first ?? null,
    };
  }
  return {
    label: r.label,
    detail: `linha ${r.line} às ${hm(r.depAt as number)} para ${r.to} · chega ${r.est ? '≈' : ''}${hm(r.doneAt as number)} · horário`,
    minutes: r.minutes ?? null,
  };
};
