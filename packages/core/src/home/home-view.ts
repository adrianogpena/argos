// Apresentação da Início (Argos): números prontos para os mostradores e o gráfico. Só dados, sem DOM.
import type { Cents } from '../base/index.js';
import { TANK_L } from '../car/car-core.js';

export const GAUGE_LEN = 220;
export { TANK_L };

/** Valor de stroke-dasharray do mostrador para uma fração 0..1 (fora da faixa ou inválida é limitada). */
export function gaugeDash(frac: number): string {
  const f = Number.isFinite(frac) ? Math.min(1, Math.max(0, frac)) : 0;
  return `${(f * GAUGE_LEN).toFixed(1)} ${GAUGE_LEN}`;
}

/** Quantos dias do mês entram no gráfico: até hoje no mês corrente, o mês inteiro nos passados. */
export function daysShown(month: string, today: string): number {
  if (today.slice(0, 7) === month) return Number(today.slice(8, 10));
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Gasto de cada dia do mês (índice 0 = dia 1), de 1 até `days`, em centavos. */
export function dailyTotals(
  items: readonly { date: string; amountCents: Cents }[],
  month: string,
  days: number,
): Cents[] {
  const out: Cents[] = new Array(days).fill(0);
  for (const x of items) {
    if (!x.date?.startsWith(month)) continue;
    const d = Number(x.date.slice(8, 10));
    if (d >= 1 && d <= days) out[d - 1] = (out[d - 1] as number) + x.amountCents;
  }
  return out;
}

/** Pontos do gráfico de linha (viewBox w x h, base em h - pad): polyline, polygon (área), máximo e último ponto. */
export function chartPoints(values: readonly number[], w = 400, h = 100, pad = 8) {
  const n = values.length;
  const max = Math.max(0, ...values);
  const base = h - pad;
  const top = pad;
  const pts: [number, number][] = values.map((v, i) => [
    n > 1 ? +((i / (n - 1)) * w).toFixed(1) : w / 2,
    +(base - (max ? v / max : 0) * (base - top)).toFixed(1),
  ]);
  const line = pts.map((p) => p.join(',')).join(' ');
  const first = pts[0];
  const last = pts[pts.length - 1];
  const area = first && last ? `${first[0]},${base} ${line} ${last[0]},${base}` : '';
  return { line, area, max, maxDay: max ? values.indexOf(max) + 1 : 0, last: last ?? null, base };
}

type TankReading = { date: string; fuelLevel?: number; dashRange?: number };

/** Última leitura do nível do tanque (abastecimento ou leitura do odômetro): { level, date, liters, range } ou null. */
export function lastTank(fuels: readonly TankReading[] = [], statuses: readonly TankReading[] = []) {
  const all = [...fuels.map((f) => ({ ...f, k: 0 })), ...statuses.map((s) => ({ ...s, k: 1 }))]
    .filter((x) => x.fuelLevel != null && x.fuelLevel >= 0 && x.fuelLevel <= 100 && x.date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.k - b.k);
  const r = all[all.length - 1];
  if (!r) return null;
  const level = r.fuelLevel as number;
  return { level, date: r.date, liters: (level / 100) * TANK_L, range: r.dashRange ?? null };
}

/** Gastos do banco/cartão com palpite ainda não confirmado (auto), para o aviso "para revisar". */
export const pendingReview = (items: readonly { auto?: boolean }[]): number => items.filter((x) => x.auto).length;
