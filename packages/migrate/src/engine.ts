import { createHash } from 'node:crypto';

export type V1Record = { id: string; updatedAt?: number } & Record<string, unknown>;
export type Row = Record<string, string | number | null>;
export type Issue = { collection: string; id: string; kind: 'unmapped_field' | 'rounding' | 'invalid'; detail: string };
export type Out = { table: string; row: Row };

/** Coleta o que a transformação não consegue mapear sem perder dado: vai para o relatório, nunca some em silêncio. */
export class Ctx {
  readonly issues: Issue[] = [];
  constructor(
    readonly collection: string,
    readonly id: string,
  ) {}
  add(kind: Issue['kind'], detail: string): void {
    this.issues.push({ collection: this.collection, id: this.id, kind, detail });
  }
  /** Euros -> centavos inteiros; registra quando `round(x*100)/100 !== x`. */
  cents(field: string, x: unknown): number | null {
    if (x === null || x === undefined || x === '') return null;
    if (typeof x !== 'number' || !Number.isFinite(x)) {
      this.add('invalid', `${field}: not a number`);
      return null;
    }
    const c = Math.round(x * 100);
    if (Math.abs(c / 100 - x) > 1e-9) this.add('rounding', `${field}: ${x} is not whole cents`);
    return c;
  }
  /** Preço por litro: milésimos de euro. */
  milli(field: string, x: unknown): number | null {
    if (typeof x !== 'number' || !Number.isFinite(x)) {
      if (x !== null && x !== undefined) this.add('invalid', `${field}: not a number`);
      return null;
    }
    const m = Math.round(x * 1000);
    if (Math.abs(m / 1000 - x) > 1e-9) this.add('rounding', `${field}: ${x} has more than 3 decimals`);
    return m;
  }
  /** Taxa em pontos-base (15% -> 1500). */
  bp(field: string, x: unknown): number | null {
    if (typeof x !== 'number' || !Number.isFinite(x)) {
      if (x !== null && x !== undefined) this.add('invalid', `${field}: not a number`);
      return null;
    }
    return Math.round(x * 100);
  }
  /** Campos do registro v1 que a transformação não leu. */
  unmapped(rec: V1Record, known: readonly string[]): void {
    const k = new Set([...known, 'id', 'updatedAt']);
    for (const f of Object.keys(rec)) if (!k.has(f)) this.add('unmapped_field', f);
  }
}

export const bool = (x: unknown): number => (x ? 1 : 0);
export const str = (x: unknown): string | null => (x === null || x === undefined || x === '' ? null : String(x));
export const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export const iso = (ms: number | undefined): string | null => (ms === undefined ? null : new Date(ms).toISOString());

const canon = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([, x]) => x !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, canon(x)]),
    );
  return v;
};

/** SHA-256 do JSON canônico (chaves ordenadas) do registro v1, sem `updatedAt`. */
export const srcHash = (rec: V1Record): string => {
  const { updatedAt: _u, ...rest } = rec;
  return createHash('sha256')
    .update(JSON.stringify(canon(rest)))
    .digest('hex');
};

export type MirrorEntry = { legacyId: string; srcHash: string };
export type Plan = { insert: string[]; update: string[]; remove: string[]; same: number };

/** Compara os registros v1 com o espelho (`legacy_mirror`): só o que mudou vai para o D1; o que sumiu do v1 é apagado. */
export const planSync = (items: readonly V1Record[], mirror: readonly MirrorEntry[]): Plan => {
  const m = new Map(mirror.map((e) => [e.legacyId, e.srcHash]));
  const plan: Plan = { insert: [], update: [], remove: [], same: 0 };
  const seen = new Set<string>();
  for (const r of items) {
    seen.add(r.id);
    const old = m.get(r.id);
    if (old === undefined) plan.insert.push(r.id);
    else if (old !== srcHash(r)) plan.update.push(r.id);
    else plan.same++;
  }
  for (const id of m.keys()) if (!seen.has(id)) plan.remove.push(id);
  return plan;
};

/** Gravações estimadas no D1: cada linha conta 1 mais 1 por índice, e o espelho grava mais 1 linha por registro. */
export const estimateWrites = (rows: number, indexes: number): number => rows * (1 + indexes) + rows;

export const MAX_DAILY_WRITES = 60_000;
