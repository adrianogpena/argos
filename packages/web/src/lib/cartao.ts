import type { ForecastStatement, Row5 } from '@argos/core/card';

export interface CardStatement extends ForecastStatement {
  n?: number | null;
  issue?: string | null;
  limitCents?: number | null;
  totalDueCents?: number | null;
  next: { total?: Row5 | null } | null;
  plans: { interestCents: number; stampCents: number }[];
  nLines?: number;
  check?: string | null;
  status?: string | null;
}

export interface CardPlanValue {
  extraCents: number;
  specialCents: number;
  buyCents: number;
}

export interface CardPlanPref {
  value: Partial<CardPlanValue> | null;
  rev: number;
}

export const DEFAULT_PLAN: CardPlanValue = { extraCents: 10000, specialCents: 100000, buyCents: 0 };
export const MAX_CENTS = 10_000_000;

export const readPlan = (v: Partial<CardPlanValue> | null | undefined): CardPlanValue => {
  const n = (x: unknown, d: number): number =>
    typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.min(Math.round(x), MAX_CENTS) : d;
  return {
    extraCents: n(v?.extraCents, DEFAULT_PLAN.extraCents),
    specialCents: n(v?.specialCents, DEFAULT_PLAN.specialCents),
    buyCents: n(v?.buyCents, DEFAULT_PLAN.buyCents),
  };
};

/** Duração em meses como texto: "2 anos e 3 m", "8 m". */
export const span = (n: number): string =>
  n >= 12 ? `${Math.floor(n / 12)} ano${n >= 24 ? 's' : ''}${n % 12 ? ` e ${n % 12} m` : ''}` : `${n} m`;

export const mmyyyy = (k: string): string => `${k.slice(5)}/${k.slice(0, 4)}`;
