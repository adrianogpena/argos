// Conferência de um mês do extrato: cruza `bank-lines` (tudo o que o banco lançou) com `expenses` (o que aparece em Gastos).
// Lógica pura, sem rede.
import { bankId, type Cents } from '../base/index.js';
import { descKey } from './classify.js';
import type { BankLine, Expense } from './types.js';

export const MONTH_STATUS = {
  archived: 'arquivado',
  open: 'aberto',
  pending: 'pendente',
  validated: 'validado',
} as const;

/** O mês corrente (ou futuro) ainda recebe lançamentos: fica "aberto" até virar o mês; validado vale sempre. */
export const effectiveMonthStatus = (
  month: string,
  stored: string | null | undefined,
  currentMonth: string,
): string => {
  if (stored === MONTH_STATUS.validated) return stored;
  return month >= currentMonth ? MONTH_STATUS.open : (stored ?? MONTH_STATUS.pending);
};
export const isMonth = (s: unknown): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s));

export type DebitLink = BankLine & { expenseId: string; inExpenses: boolean };

/**
 * Liga cada saída da conta à vista (SIMPLES) ao id que o lançamento teria em `expenses` (mesma conta de id do push).
 * Devolve as saídas com `expenseId` e `inExpenses` (true se esse id existe em Gastos).
 */
export function linkDebits(lines: BankLine[], expenseIds: ReadonlySet<string>): DebitLink[] {
  const seen = new Map<string, number>();
  return [...lines]
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq)
    .filter((l) => l.account === 'SIMPLES' && l.amountCents < 0)
    .map((l) => {
      const id = bankId(l.date, -l.amountCents, l.desc, seen);
      return { ...l, expenseId: id, inExpenses: expenseIds.has(id) };
    });
}

type Group = { key: string; n: number; totalCents: Cents; example: string };

function addTo(map: Map<string, Group>, desc: string, cents: Cents): void {
  const k = descKey(desc);
  const v = map.get(k) || { key: k, n: 0, totalCents: 0, example: desc };
  v.n++;
  v.totalCents += cents;
  map.set(k, v);
}

/** Relatório de um mês (stmt = 'AAAA-MM'). `lines` = todas as bank-lines; `expenses` = todos os gastos do cofre. */
export function monthReport(stmt: string, lines: BankLine[], expenses: Expense[]) {
  const mine = lines.filter((l) => l.stmt === stmt);
  const ids = new Set(expenses.map((e) => e.id));
  const accounts = [...new Set(mine.map((l) => l.account))].sort().map((account) => {
    const ls = mine.filter((l) => l.account === account).sort((a, b) => a.seq - b.seq);
    const first = ls[0] as BankLine;
    const credits = ls.filter((l) => l.amountCents > 0).reduce((s, l) => s + l.amountCents, 0);
    const debits = -ls.filter((l) => l.amountCents < 0).reduce((s, l) => s + l.amountCents, 0);
    const openingCents = first.balanceCents - first.amountCents;
    const closingCents = (ls[ls.length - 1] as BankLine).balanceCents;
    return {
      account,
      lines: ls.length,
      openingCents,
      closingCents,
      creditsCents: credits,
      debitsCents: debits,
      balanced: openingCents + credits - debits === closingCents,
    };
  });
  const debits = linkDebits(mine, ids);
  const inSite = debits.filter((d) => d.inExpenses);
  const outSite = debits.filter((d) => !d.inExpenses);
  const siteTotal = inSite.reduce((s, d) => s - d.amountCents, 0);
  const outTotal = outSite.reduce((s, d) => s - d.amountCents, 0);
  const matched = new Set(inSite.map((d) => d.expenseId));
  const month = expenses.filter((e) => e.date && e.date.slice(0, 7) === stmt);
  const cardMonth = month.filter((e) => e.source === 'card');
  const fora = new Map<string, Group>();
  for (const d of outSite) addTo(fora, d.desc, -d.amountCents);
  const entradas = new Map<string, Group>();
  for (const l of mine.filter((l) => l.account === 'SIMPLES' && l.amountCents > 0))
    addTo(entradas, l.desc, l.amountCents);
  return {
    stmt,
    file: mine[0]?.file || '',
    accounts,
    bankDebitsCents: siteTotal + outTotal,
    site: { n: inSite.length, totalCents: siteTotal },
    outside: { n: outSite.length, totalCents: outTotal },
    outsideGroups: [...fora.values()].sort((a, b) => b.totalCents - a.totalCents),
    incomeGroups: [...entradas.values()].sort((a, b) => b.totalCents - a.totalCents),
    pendingReview: month.filter((e) => e.auto).length,
    card: { n: cardMonth.length, totalCents: cardMonth.reduce((s, e) => s + e.amountCents, 0) },
    siteNotInBank: month
      .filter((e) => e.source !== 'card' && e.source !== 'coverflex' && !matched.has(e.id))
      .map((e) => ({ id: e.id, date: e.date, amountCents: e.amountCents, note: e.note, source: e.source || 'manual' })),
    debitLines: debits,
  };
}
