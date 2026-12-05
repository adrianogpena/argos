import type { V1Record } from './engine.js';

export type Sum = { n: number; totalCents: number };
export type SumsRow = { what: string; group: string; v1: Sum; v2: Sum };
export type SumsReport = { rows: SumsRow[]; mismatches: SumsRow[]; green: boolean };

/** Lê uma tabela inteira do v2 (a CLI pagina `/api/export`) e a faixa de 12 meses de `/api/reports/expenses`. */
export type V2Reader = {
  table: (name: string) => Promise<Record<string, unknown>[]>;
  monthly: () => Promise<{ month: string; total: number }[]>;
};

const cents = (x: unknown): number => Math.round(Number(x) * 100);
const empty = (): Sum => ({ n: 0, totalCents: 0 });

const group = <T>(items: readonly T[], key: (x: T) => string, value: (x: T) => number): Map<string, Sum> => {
  const m = new Map<string, Sum>();
  for (const x of items) {
    const k = key(x);
    const s = m.get(k) ?? empty();
    s.n++;
    s.totalCents += value(x);
    m.set(k, s);
  }
  return m;
};

const compare = (what: string, a: Map<string, Sum>, b: Map<string, Sum>): SumsRow[] =>
  [...new Set([...a.keys(), ...b.keys()])]
    .sort()
    .map((g) => ({ what, group: g, v1: a.get(g) ?? empty(), v2: b.get(g) ?? empty() }));

const same = (r: SumsRow): boolean => r.v1.n === r.v2.n && r.v1.totalCents === r.v2.totalCents;

type Spec = {
  what: string;
  collection: string;
  table: string;
  v1Key: (x: Record<string, unknown>) => string;
  v2Key: (x: Record<string, unknown>) => string;
  v1Cents: (x: Record<string, unknown>) => number;
  v2Cents: (x: Record<string, unknown>) => number;
};

const v2Month = (x: Record<string, unknown>): string => String(x.month ?? String(x.date ?? '').slice(0, 7));
const zero = (): number => 0;

const specs = (month: (x: Record<string, unknown>) => string): Spec[] => [
  {
    what: 'card_lines por extrato',
    collection: 'card-lines',
    table: 'card_lines',
    v1Key: (x) => String(x.stmt ?? ''),
    v2Key: (x) => String(x.stmt ?? ''),
    v1Cents: (x) => cents(x.amount),
    v2Cents: (x) => Number(x.amount_cents),
  },
  {
    what: 'car_fuel por mês',
    collection: 'car-fuel',
    table: 'car_fuel',
    v1Key: month,
    v2Key: v2Month,
    v1Cents: (x) => cents(x.total),
    v2Cents: (x) => Number(x.total_cents),
  },
  {
    what: 'car_service por mês',
    collection: 'car-service',
    table: 'car_service',
    v1Key: month,
    v2Key: v2Month,
    v1Cents: (x) => cents(x.cost ?? 0),
    v2Cents: (x) => Number(x.cost_cents ?? 0),
  },
  {
    what: 'car_tolls por mês',
    collection: 'car-tolls',
    table: 'car_tolls',
    v1Key: month,
    v2Key: v2Month,
    v1Cents: (x) => cents(x.amount),
    v2Cents: (x) => Number(x.amount_cents),
  },
  {
    what: 'receipts por mês',
    collection: 'receipts',
    table: 'receipts',
    v1Key: month,
    v2Key: v2Month,
    v1Cents: (x) => cents(x.paid),
    v2Cents: (x) => Number(x.paid_cents),
  },
  {
    what: 'health_results por membro',
    collection: 'health-results',
    table: 'health_results',
    v1Key: (x) => String(x.member ?? ''),
    v2Key: (x) => String(x.member_id ?? ''),
    v1Cents: zero,
    v2Cents: zero,
  },
];

const moduleSums = async (
  data: (c: string) => readonly V1Record[],
  v2: V2Reader,
  month: (x: Record<string, unknown>) => string,
): Promise<SumsRow[]> => {
  const out: SumsRow[] = [];
  for (const s of specs(month)) {
    out.push(
      ...compare(
        s.what,
        group(data(s.collection), s.v1Key, s.v1Cents),
        group(await v2.table(s.table), s.v2Key, s.v2Cents),
      ),
    );
  }
  return out;
};

/** Compara somas e contagens do v1 com o que o v2 serve: gastos por mês, linhas do extrato por extrato, entradas por mês e o relatório. */
export const runSums = async (data: Record<string, readonly V1Record[]>, v2: V2Reader): Promise<SumsReport> => {
  const v1 = (c: string): readonly V1Record[] => data[c] ?? [];
  const month = (x: Record<string, unknown>): string => String(x.date ?? '').slice(0, 7);
  const rows: SumsRow[] = [
    ...compare(
      'expenses por mês',
      group(v1('expenses'), month, (x) => cents(x.amount)),
      group(
        await v2.table('expenses'),
        (x) => String(x.month ?? month(x)),
        (x) => Number(x.amount_cents),
      ),
    ),
    ...compare(
      'bank_lines por extrato',
      group(
        v1('bank-lines'),
        (x) => String(x.stmt ?? ''),
        (x) => cents(x.amount),
      ),
      group(
        await v2.table('bank_lines'),
        (x) => String(x.stmt ?? ''),
        (x) => Number(x.amount_cents),
      ),
    ),
    ...compare(
      'income por mês',
      group(v1('income'), month, (x) => cents(x.amount)),
      group(
        await v2.table('income'),
        (x) => String(x.month ?? month(x)),
        (x) => Number(x.amount_cents),
      ),
    ),
    ...(await moduleSums(v1, v2, month)),
  ];
  const reported = await v2.monthly();
  const expV1 = group(v1('expenses'), month, (x) => cents(x.amount));
  rows.push(
    ...reported.map((r) => ({
      what: 'relatório (12 meses)',
      group: r.month,
      v1: expV1.get(r.month) ?? empty(),
      v2: { n: expV1.get(r.month)?.n ?? 0, totalCents: r.total },
    })),
  );
  const mismatches = rows.filter((r) => !same(r));
  return { rows, mismatches, green: mismatches.length === 0 };
};

export const sumsMarkdown = (r: SumsReport, date: string): string => {
  const line = (x: SumsRow) =>
    `| ${x.what} | ${x.group} | ${x.v1.n} / ${x.v1.totalCents} | ${x.v2.n} / ${x.v2.totalCents} |`;
  return [
    `# Paridade de somas v1 × v2 — ${date}`,
    '',
    `Resultado: **${r.green ? 'VERDE' : 'NÃO VERDE'}** (${r.rows.length} comparações, ${r.mismatches.length} divergentes)`,
    '',
    '| O que | Grupo | v1 (n / centavos) | v2 (n / centavos) |',
    '|---|---|---|---|',
    ...(r.mismatches.length ? r.mismatches.map(line) : ['| — | — | — | — |']),
    '',
  ].join('\n');
};
