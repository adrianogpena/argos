// Adapters between the v1 shapes (euros, plain names) and the core shapes (integer cents, `...Cents` names).
export type Obj = Record<string, unknown>;

const MONEY = (x: number): number => Math.round(x * 100);

/** Euros -> cents for the listed keys, recursively; the key `k` becomes `kCents` (or its entry in `rename`). */
export function v1ToCore(value: unknown, moneyKeys: ReadonlySet<string>, rename: Record<string, string> = {}): unknown {
  if (Array.isArray(value)) return value.map((x) => v1ToCore(x, moneyKeys, rename));
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [k, v1ToCore(v, moneyKeys, rename)]));
  if (value instanceof Set) return value;
  if (value && typeof value === 'object') {
    const out: Obj = {};
    for (const [k, v] of Object.entries(value as Obj)) {
      if (moneyKeys.has(k) && (typeof v === 'number' || v === null))
        out[rename[k] ?? `${k}Cents`] = v === null ? null : MONEY(v);
      else if (rename[k]) out[rename[k] as string] = v1ToCore(v, moneyKeys, rename);
      else out[k] = v1ToCore(v, moneyKeys, rename);
    }
    return out;
  }
  return value;
}

/** Core input (cents) -> v1 input (euros): the reverse direction, for building inputs from one generated list. */
export function coreToV1(value: unknown, moneyKeys: ReadonlySet<string>, rename: Record<string, string> = {}): unknown {
  const back = Object.fromEntries(Object.entries(rename).map(([a, b]) => [b, a]));
  if (Array.isArray(value)) return value.map((x) => coreToV1(x, moneyKeys, rename));
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [k, coreToV1(v, moneyKeys, rename)]));
  if (value instanceof Set) return value;
  if (value && typeof value === 'object') {
    const out: Obj = {};
    for (const [k, v] of Object.entries(value as Obj)) {
      const base = back[k] ?? (k.endsWith('Cents') ? k.slice(0, -5) : k);
      if ((moneyKeys.has(base) || back[k]) && typeof v === 'number') out[base] = v / 100;
      else out[k] = coreToV1(v, moneyKeys, rename);
    }
    return out;
  }
  return value;
}

/** Removes keys whose value is undefined, so `toEqual`-style comparisons ignore optional fields on either side. */
export const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T;

export const MONEY_KEYS: ReadonlySet<string> = new Set([
  'amount',
  'total',
  'avg',
  'diff',
  'base',
  'free',
  'variable',
  'afterVariable',
  'incomePending',
  'received',
  'fixedTotal',
  'earned',
  'spent',
  'balance',
  'projected',
  'varSoFar',
  'prevSameDay',
  'prevTotal',
  'essential',
  'flexible',
  'none',
  'debits',
  'credits',
  'opening',
  'closing',
  'balanceAfter',
  'bankDebits',
]);

/** Compare a v1 result with a core result: v1 euros -> core cents under the given key set, then deep-equal. */
const SAME_NAME: Record<string, string> = { essential: 'essential', flexible: 'flexible', none: 'none' };

const round9 = (v: unknown): unknown => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : Math.round(v * 1e9) / 1e9;
  if (Array.isArray(v)) return v.map(round9);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Obj).map(([k, x]) => [k, round9(x)]));
  return v;
};

/** Normalised copy: JSON-clean, floats rounded to 9 decimals (ratios differ in the last bits between euros and cents). */
export const norm = <T>(v: T): unknown => round9(clean(v));

/** v1 result (euros) in the core shape (cents), ready to compare with `norm(coreResult)`. */
export function toCoreShape(
  v1Out: unknown,
  extraKeys: readonly string[] = [],
  rename: Record<string, string> = {},
): unknown {
  const keys = new Set([...MONEY_KEYS, ...extraKeys]);
  return norm(v1ToCore(v1Out, keys, { ...SAME_NAME, ...rename }));
}

/** Deep compare where numeric fields named `...Cents` may differ by up to `tol` cents; everything else must be equal. */
export function diffsBeyond(actual: unknown, expected: unknown, tol: number, path = ''): string[] {
  if (typeof actual === 'number' && typeof expected === 'number') {
    const money = /Cents$/.test(path);
    return (money ? Math.abs(actual - expected) <= tol : actual === expected)
      ? []
      : [`${path}: ${actual} != ${expected}`];
  }
  if (Array.isArray(actual) && Array.isArray(expected)) {
    if (actual.length !== expected.length) return [`${path}.length: ${actual.length} != ${expected.length}`];
    return actual.flatMap((x, i) => diffsBeyond(x, expected[i], tol, `${path}[${i}]`));
  }
  if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
    return [...keys].flatMap((k) =>
      diffsBeyond((actual as Obj)[k], (expected as Obj)[k], tol, path === '' ? k : `${path}.${k}`).map((s) => s),
    );
  }
  return actual === expected ? [] : [`${path}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`];
}
