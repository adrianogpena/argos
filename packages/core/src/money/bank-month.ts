// Conferência de um mês do extrato: cruza `bank-lines` (tudo o que o banco lançou) com `expenses` (o que aparece em Gastos).
// Lógica pura, sem rede.
import { bankId, type Cents } from '../base/index.js';
import { descKey } from './classify.js';
import { OPEN_BANKING_FILE } from './open-banking.js';
import type { BankLine, Expense } from './types.js';

export const MONTH_STATUS = {
  archived: 'arquivado',
  open: 'aberto',
  /** Mês que já fechou, mas só tem as linhas da sincronização: falta o extrato em PDF. */
  awaiting: 'aguardando',
  pending: 'pendente',
  validated: 'validado',
} as const;

/**
 * O mês corrente (ou futuro) ainda recebe lançamentos: fica "aberto" até virar o mês; validado vale sempre.
 * Mês passado sem extrato em PDF (só linhas da sincronização) fica "aguardando" o extrato (sai nos primeiros 5 dias).
 */
export const effectiveMonthStatus = (
  month: string,
  stored: string | null | undefined,
  currentMonth: string,
  hasStatement = true,
): string => {
  if (stored === MONTH_STATUS.validated) return stored;
  if (month >= currentMonth) return MONTH_STATUS.open;
  return hasStatement ? (stored ?? MONTH_STATUS.pending) : MONTH_STATUS.awaiting;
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

/**
 * Separa as linhas da sincronização das do extrato: onde a conta já tem extrato em PDF, o extrato manda e as linhas
 * da API ficam de lado (`hidden`), só para a conferência. Sem extrato, valem as linhas da API.
 */
export function splitApiLines(lines: BankLine[]): { active: BankLine[]; hidden: BankLine[] } {
  const withStatement = new Set(lines.filter((l) => l.file !== OPEN_BANKING_FILE).map((l) => l.account));
  const active: BankLine[] = [];
  const hidden: BankLine[] = [];
  for (const l of lines) (l.file === OPEN_BANKING_FILE && withStatement.has(l.account) ? hidden : active).push(l);
  return { active, hidden };
}

const RECON_DAYS = 2;
type ReconItem = { date: string; amountCents: Cents; desc: string };

/**
 * Confere as linhas da API (`api`) com as do extrato (`pdf`) da mesma conta: valor igual e data até 2 dias de diferença
 * (o extrato usa a data contábil). O que sobra de cada lado precisa de olho. Linhas do extrato anteriores à primeira
 * linha da API não contam: a sincronização só começa depois do último extrato.
 */
export function reconcileApi(api: BankLine[], pdf: BankLine[]) {
  const from = api.map((l) => l.date).sort()[0] ?? '';
  const comparable = pdf.filter((l) => l.date >= from);
  const used = new Set<number>();
  const onlyApi: ReconItem[] = [];
  let matched = 0;
  for (const a of [...api].sort((x, y) => x.date.localeCompare(y.date) || x.seq - y.seq)) {
    let best = -1;
    let bestGap = RECON_DAYS + 1;
    comparable.forEach((p, i) => {
      if (used.has(i) || p.account !== a.account || p.amountCents !== a.amountCents) return;
      const gap = Math.abs(dayNum(p.date) - dayNum(a.date));
      if (gap < bestGap) {
        best = i;
        bestGap = gap;
      }
    });
    if (best < 0) onlyApi.push({ date: a.date, amountCents: a.amountCents, desc: a.desc });
    else {
      used.add(best);
      matched++;
    }
  }
  const onlyPdf = comparable
    .filter((_, i) => !used.has(i))
    .map((l) => ({ date: l.date, amountCents: l.amountCents, desc: l.desc }));
  return {
    api: api.length,
    pdf: comparable.length,
    matched,
    onlyApi,
    onlyPdf,
    ok: !onlyApi.length && !onlyPdf.length,
  };
}

const dayNum = (d: string): number => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

export type CardStatementRef = { stmt: string; payDate: string | null; totalDueCents: Cents };

const PAYMENT_RE = /PAGAMENTO CARTAO DE CREDITO/i;
const PAY_GAP_DAYS = 7;
const CARD_CREDIT_GAP_DAYS = 3;

/**
 * Confere cada pagamento do cartão debitado na conta à ordem com o extrato do cartão (valor igual e data de pagamento
 * até 7 dias de diferença) e com o crédito que a API mostra na conta do cartão. `diverge` = há extrato na data, mas com
 * outro valor; `semExtrato` = nenhum extrato do cartão perto da data (ainda não importado). `cardApi` é null quando o
 * mês não tem nenhuma linha de cartão da API.
 */
export function cardPaymentCheck(active: BankLine[], all: BankLine[], statements: CardStatementRef[]) {
  const credits = all.filter((l) => l.account !== 'SIMPLES' && l.amountCents > 0 && PAYMENT_RE.test(l.desc));
  const hasCardApi = all.some((l) => l.account !== 'SIMPLES' && l.file === OPEN_BANKING_FILE);
  return active
    .filter((l) => l.account === 'SIMPLES' && l.amountCents < 0 && PAYMENT_RE.test(l.desc))
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq)
    .map((l) => {
      const amountCents = -l.amountCents;
      const near = statements.filter((s) => s.payDate && Math.abs(dayNum(s.payDate) - dayNum(l.date)) <= PAY_GAP_DAYS);
      const hit = near.find((s) => s.totalDueCents === amountCents);
      const shown = hit ?? near[0] ?? null;
      const status = hit ? ('ok' as const) : shown ? ('diverge' as const) : ('semExtrato' as const);
      const cardApi = hasCardApi
        ? credits.some(
            (c) => c.amountCents === amountCents && Math.abs(dayNum(c.date) - dayNum(l.date)) <= CARD_CREDIT_GAP_DAYS,
          )
        : null;
      return {
        date: l.date,
        amountCents,
        status,
        statement: shown ? { stmt: shown.stmt, totalDueCents: shown.totalDueCents, payDate: shown.payDate } : null,
        cardApi,
      };
    });
}

export type MonthContext = {
  /** Extratos do cartão com data de pagamento perto do mês, para conferir o pagamento. */
  cardStatements?: CardStatementRef[];
  /** Saldo final do mês anterior segundo o extrato; null se o mês anterior ainda não tem extrato. */
  prevClosingCents?: Cents | null;
  /** Saldo atual da conta à ordem segundo o banco (`CLBD`); só faz sentido no mês corrente. */
  liveBalanceCents?: Cents | null;
};

/** Relatório de um mês (stmt = 'AAAA-MM'). `lines` = todas as bank-lines; `expenses` = todos os gastos do cofre. */
export function monthReport(stmt: string, lines: BankLine[], expenses: Expense[], ctx: MonthContext = {}) {
  const { active: mine, hidden } = splitApiLines(lines.filter((l) => l.stmt === stmt));
  const ids = new Set(expenses.map((e) => e.id));
  const accounts = [...new Set(mine.map((l) => l.account))].sort().map((account) => {
    const ls = mine.filter((l) => l.account === account).sort((a, b) => a.seq - b.seq);
    const first = ls[0] as BankLine;
    const last = ls[ls.length - 1] as BankLine;
    const credits = ls.filter((l) => l.amountCents > 0).reduce((s, l) => s + l.amountCents, 0);
    const debits = -ls.filter((l) => l.amountCents < 0).reduce((s, l) => s + l.amountCents, 0);
    // saldo só existe no extrato; linhas da API não trazem saldo: fica desconhecido, nunca 0
    const known = first.balanceCents !== null && last.balanceCents !== null;
    const openingCents = known ? (first.balanceCents as Cents) - first.amountCents : null;
    const closingCents = known ? (last.balanceCents as Cents) : null;
    return {
      account,
      source: ls.every((l) => l.file === OPEN_BANKING_FILE) ? ('api' as const) : ('extrato' as const),
      lines: ls.length,
      openingCents,
      closingCents,
      creditsCents: credits,
      debitsCents: debits,
      balanced: known ? (openingCents as Cents) + credits - debits === closingCents : null,
    };
  });
  const cash = accounts.find((a) => a.account === 'SIMPLES' && a.source === 'api');
  const prev = ctx.prevClosingCents ?? null;
  const live = ctx.liveBalanceCents ?? null;
  const expected = cash && prev !== null ? prev + cash.creditsCents - cash.debitsCents : null;
  const balanceCheck =
    expected === null || !cash
      ? null
      : {
          openingCents: prev as Cents,
          expectedCents: expected,
          liveCents: live,
          matches: live === null ? null : live === expected,
        };
  const recon = hidden.length
    ? reconcileApi(
        hidden,
        mine.filter((l) => hidden.some((h) => h.account === l.account)),
      )
    : null;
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
    hasStatement: accounts.some((a) => a.source === 'extrato'),
    balanceCheck,
    recon,
    cardPayments: cardPaymentCheck(
      mine,
      lines.filter((l) => l.stmt === stmt),
      ctx.cardStatements ?? [],
    ),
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
