// Entradas de dinheiro (coleção `income`) e o saldo do mês: receita menos gasto. Puro.
import { addMonths, type Cents } from '../base/index.js';
import { descKey } from './classify.js';
import type { BankLine, Income } from './types.js';

export const INCOME_KINDS = {
  salary: 'Salário',
  coverflex: 'Vale refeição',
  transfer: 'Transferência',
  refund: 'Devolução',
  tax: 'Reembolso de impostos',
  interest: 'Juros',
  other: 'Outros',
};

/** Dia do mês até o qual um pagamento de salário ainda é do mês anterior. */
export const PAY_SLIP_DAYS = 5;

/**
 * Mês que o salário (e a carga da Coverflex) PAGA: recebido no dia 6 em diante → paga o mês seguinte;
 * recebido até o dia 5 → paga o próprio mês.
 */
export function fundingMonth(date: string): string {
  const d = Number(date.slice(8, 10));
  if (d <= PAY_SLIP_DAYS) return date.slice(0, 7);
  return addMonths(date.slice(0, 7), 1);
}

/**
 * Prefixos de chave (descKey) de entradas da conta à vista que NÃO são dinheiro novo e valem para qualquer pessoa:
 * capital de depósito a prazo, crédito/empréstimo concedido, abertura de conta. Transferências entre contas do
 * próprio dono entram pelo parâmetro `notIncome` (tabela `income_rules`, fora do git).
 */
export const GENERIC_NOT_INCOME: readonly string[] = [
  'vencimento-dep-prazo',
  'emprestimo-pessoal',
  'concess-credito',
  'dev-com-abrt',
  'trf-abertura-conta',
];

export function incomeKind(desc: string): string {
  if (/VENCIMENTO/i.test(desc) && !/DEP PRAZO/i.test(desc)) return 'salary';
  if (/REEMBOLSOS IRS|RESTITUICOES|\bAT - REEM/i.test(desc)) return 'tax';
  if (/^(CRED\.|DEVOL\.|REEMB |TRANSF .* DEVOL|CASHBACK|CRÉDITO CASHBACK)/i.test(desc) || /DEVOL/i.test(desc))
    return 'refund';
  if (/^JUROS/i.test(desc)) return 'interest';
  if (/^TRF/i.test(desc)) return 'transfer';
  return 'other';
}

export type IncomeLine = Pick<BankLine, 'account' | 'date' | 'desc' | 'amountCents'> & { id: string };
export type Topup = { date: string; amountCents: Cents; kind: string };

/** Mês que a entrada paga: salário paga o mês seguinte; o resto conta no mês em que caiu. */
const refOf = (kind: string, date: string): string => (kind === 'salary' ? fundingMonth(date) : date.slice(0, 7));
export const refMonth = (x: { ref?: string; date: string }): string => x.ref || x.date.slice(0, 7);
const keep = (rec: Income, existing: ReadonlyMap<string, { skip?: boolean }>): Income =>
  existing.get(rec.id)?.skip ? { ...rec, skip: true } : rec;

/**
 * Registros de `income` a partir das linhas do extrato, das regras "não é gasto" (`skipKeys`), das cargas da Coverflex
 * e de `notIncome` (prefixos de chave extras, além de GENERIC_NOT_INCOME). Id estável: reimportar sobrescreve.
 * `existing` (id → registro) preserva `skip` marcado pelo dono.
 */
export function incomeRecords(
  lines: IncomeLine[],
  skipKeys: ReadonlySet<string> = new Set(),
  topups: Topup[] = [],
  existing: ReadonlyMap<string, { skip?: boolean }> = new Map(),
  notIncome: readonly string[] = [],
): Income[] {
  const prefixes = [...GENERIC_NOT_INCOME, ...notIncome];
  const out: Income[] = [];
  for (const l of lines) {
    if (l.account !== 'SIMPLES' || !(l.amountCents > 0)) continue;
    const key = descKey(l.desc);
    if (skipKeys.has(key) || prefixes.some((p) => key.startsWith(p))) continue;
    const kind = incomeKind(l.desc);
    out.push(
      keep(
        {
          id: `i${l.id}`,
          date: l.date,
          amountCents: l.amountCents,
          kind,
          key,
          ref: refOf(kind, l.date),
          note: String(l.desc).slice(0, 120),
          source: 'bank',
        },
        existing,
      ),
    );
  }
  const seen = new Map<string, number>();
  for (const t of topups.filter((t) => t.kind === 'topup' && t.amountCents > 0)) {
    const n = (seen.get(t.date) || 0) + 1;
    seen.set(t.date, n);
    out.push(
      keep(
        {
          id: `ic${t.date.replace(/-/g, '')}${n > 1 ? `-${n}` : ''}`,
          date: t.date,
          amountCents: t.amountCents,
          kind: 'coverflex',
          key: 'coverflex',
          ref: fundingMonth(t.date),
          note: 'Coverflex: carga do vale refeição',
          source: 'coverflex',
        },
        existing,
      ),
    );
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

type IncomeLike = { date: string; ref?: string; amountCents: Cents; kind: string; skip?: boolean };

const counted = <T extends { skip?: boolean }>(income: T[]): T[] => income.filter((x) => !x.skip);

export type MonthBalance = {
  month: string;
  earnedCents: Cents;
  spentCents: Cents;
  balanceCents: Cents;
  saved: number | null;
  kinds: { kind: string; amountCents: Cents }[];
};

/** Receita, gasto e saldo (positivo = guardou, negativo = gastou a mais) de um mês. */
export function monthBalance(
  income: IncomeLike[],
  expenses: { date: string; amountCents: Cents }[],
  month: string,
): MonthBalance {
  const inc = counted(income).filter((x) => refMonth(x) === month);
  const exp = expenses.filter((x) => x.date.startsWith(month));
  const earned = inc.reduce((s, x) => s + x.amountCents, 0);
  const spent = exp.reduce((s, x) => s + x.amountCents, 0);
  const by = new Map<string, Cents>();
  for (const x of inc) by.set(x.kind, (by.get(x.kind) || 0) + x.amountCents);
  return {
    month,
    earnedCents: earned,
    spentCents: spent,
    balanceCents: earned - spent,
    saved: earned > 0 ? (earned - spent) / earned : null,
    kinds: [...by].map(([kind, amountCents]) => ({ kind, amountCents })).sort((a, b) => b.amountCents - a.amountCents),
  };
}

/** Os `n` meses terminando em `end` (inclusive), do mais antigo ao mais novo. */
export function balanceByMonth(
  income: IncomeLike[],
  expenses: { date: string; amountCents: Cents }[],
  end: string,
  n = 12,
): MonthBalance[] {
  const out: MonthBalance[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(monthBalance(income, expenses, addMonths(end, -i)));
  return out;
}

/** Total do período e quantos meses guardaram / gastaram a mais (só meses com alguma entrada ou gasto). */
export function balanceSummary(rows: MonthBalance[]) {
  const used = rows.filter((r) => r.earnedCents || r.spentCents);
  const sum = (f: (r: MonthBalance) => number) => used.reduce((s, r) => s + f(r), 0);
  return {
    earnedCents: sum((r) => r.earnedCents),
    spentCents: sum((r) => r.spentCents),
    balanceCents: sum((r) => r.balanceCents),
    saved: used.filter((r) => r.balanceCents >= 0).length,
    over: used.filter((r) => r.balanceCents < 0).length,
  };
}
