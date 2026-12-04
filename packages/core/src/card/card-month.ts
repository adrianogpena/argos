// Extrato do cartão de crédito: lê o texto do PDF (pdftotext -raw), confere os saldos e liga cada pagamento à linha da conta à ordem.
// Lógica pura. Dinheiro em centavos inteiros; TAN e opção de pagamento em pontos-base (16% = 1600).
import { bankId, type Cents, PROFILES, type Profile, type ReconTarget, reconcile, toCents } from '../base/index.js';
import { descKey, inferBranch, UNCAT } from '../money/classify.js';
import type { BankLine, Expense, ExpenseRule, Need } from '../money/types.js';

const NUM = String.raw`(?<![\d.])\d{1,3}(?: \d{3})*\.\d{2}(?!\d)`;
const N5 = `(${NUM}) (${NUM}) (${NUM}) (${NUM}) (${NUM})`;
const centsOf = (s: string | undefined): Cents => toCents(Number(String(s).replace(/\s/g, '')));
const iso = (s: string): string => String(s).replace(/\//g, '-');
const bp = (n: number): number => Math.round(n * 100);

export const CARD_CATEGORY = 'Cartão de crédito';
export const CARD_LABELS = {
  interest: 'Juros do cartão',
  stamp: 'Imposto do selo do cartão',
  fee: 'Taxas do cartão',
} as const;

export type CardKind = 'payment' | 'refund' | 'purchase' | 'interest' | 'stamp' | 'fee' | 'service';

export type Row5 = {
  capitalCents: Cents;
  interestCents: Cents;
  stampCents: Cents;
  feesCents: Cents;
  totalCents: Cents;
};

export type ParsedLine = {
  date: string;
  valueDate: string;
  desc: string;
  amountCents: Cents;
  credit: boolean;
};

export type CardPlan = {
  date: string;
  desc: string;
  amountCents: Cents;
  debtCents: Cents;
  tanBp: number;
  plan: string;
  capitalCents: Cents;
  interestCents: Cents;
  stampCents: Cents;
  installmentCents: Cents;
};

export type CardStatement = {
  id: string;
  stmt: string;
  n: string | null;
  from: string;
  to: string;
  prevIssue: string | null;
  payDate: string | null;
  issue: string | null;
  optionPctBp: number | null;
  tanBp: number | null;
  limitCents: Cents | null;
  totalDueCents: Cents | null;
  minDueCents: Cents | null;
  prevBalanceCents: Cents | null;
  creditsCents: Cents | null;
  debitsCents: Cents | null;
  balanceCents: Cents | null;
  paid: Row5 | null;
  paidFractioned: Row5 | null;
  debtDetail: { percent?: Cents; fractioned?: Cents; total?: Cents } | null;
  next: { total: Row5 | null; percent: Row5 | null; fractioned: Row5 | null };
  plans: CardPlan[];
  lines: ParsedLine[];
};

export type CardLine = ParsedLine & {
  id?: string;
  stmt?: string;
  seq?: number;
  kind?: CardKind;
};

export const isCreditDesc = (desc: string): boolean =>
  /^(>?PAGAMENTO CARTAO|CRED\.|CASHBACK|ESTORNO|DEVOL|ANULA|REGULARIZ|LIMITE EXCEDIDO NO CARTAO)/i.test(desc);

export function kindOf(desc: string): CardKind {
  const d = String(desc).trim();
  if (isCreditDesc(d)) return /^(>?PAGAMENTO CARTAO|LIMITE EXCEDIDO NO CARTAO)/i.test(d) ? 'payment' : 'refund';
  if (/^COMPRA /i.test(d)) return 'purchase';
  if (/^(DEBITO )?JUROS/i.test(d)) return 'interest';
  if (/SELO/i.test(d)) return 'stamp';
  if (/^(TAXA|COMISS|ANUIDADE|COM\.)/i.test(d)) return 'fee';
  return 'service';
}

const NOISE = [
  /^Banco ActivoBank/i,
  /^Capital Social/i,
  /^P.g\. ?\d/i,
  /^\+351/,
  /^Atendimento/i,
  /^www\./i,
  /^O custo das/i,
  /^(Data|Movimento|Mov\.|Valor)$/,
  /^Valor Descritivo/,
  /^Descritivo/,
  /^(VIS|MB|MC|VPAY|MAE)$/,
  /^#[SE]#$/,
];
const NETWORK = /\s+(VIS|MB|MC|VPAY|MAE)$/;

function parseMovements(block: string, endYear: string): ParsedLine[] {
  const out: ParsedLine[] = [];
  const endRe = new RegExp(`(${NUM})$`);
  const startRe = /^(\d{4}\/\d{2}\/\d{2}|\d{2}\/\d{2}) (\d{4}\/\d{2}\/\d{2}|\d{2}\/\d{2}) (.+)$/;
  const full = (d: string) => (d.length === 5 ? `${endYear}-${d.slice(0, 2)}-${d.slice(3)}` : iso(d));
  let cur: { date: string; valueDate: string; text: string } | null = null;
  for (const raw of block.split('\n')) {
    const line = raw.trim();
    if (!line || NOISE.some((re) => re.test(line))) continue;
    const s = line.match(startRe);
    if (s) cur = { date: full(s[1] as string), valueDate: full(s[2] as string), text: s[3] as string };
    else if (cur) cur.text += ` ${line}`;
    else continue;
    const a = cur.text.match(endRe);
    if (a) {
      const desc = cur.text.slice(0, a.index).trim().replace(NETWORK, '').replace(/\s+/g, ' ').trim().replace(/^>/, '');
      out.push({
        date: cur.date,
        valueDate: cur.valueDate,
        desc,
        amountCents: centsOf(a[1]),
        credit: isCreditDesc(desc),
      });
      cur = null;
    }
  }
  return out;
}

function parsePlans(text: string): CardPlan[] {
  const lines = text.split('\n').map((s) => s.trim());
  const plans: CardPlan[] = [];
  const re = new RegExp(`^(${NUM}) (${NUM}) (\\d+\\.\\d{3})% (\\d{5}/\\d+) (${NUM}) (${NUM}) (${NUM}) (${NUM})$`);
  for (let i = 0; i < lines.length - 1; i++) {
    const h = (lines[i] as string).match(/^(\d{4}\/\d{2}\/\d{2}) (COMPRA .+)$/);
    const m = h && (lines[i + 1] as string).match(re);
    if (h && m) {
      plans.push({
        date: iso(h[1] as string),
        desc: h[2] as string,
        amountCents: centsOf(m[1]),
        debtCents: centsOf(m[2]),
        tanBp: bp(Number(m[3])),
        plan: m[4] as string,
        capitalCents: centsOf(m[5]),
        interestCents: centsOf(m[6]),
        stampCents: centsOf(m[7]),
        installmentCents: centsOf(m[8]),
      });
    }
  }
  return plans;
}

const row5 = (m: RegExpMatchArray | null): Row5 | null =>
  m && {
    capitalCents: centsOf(m[1]),
    interestCents: centsOf(m[2]),
    stampCents: centsOf(m[3]),
    feesCents: centsOf(m[4]),
    totalCents: centsOf(m[5]),
  };

const DEBT_KEY: Record<string, 'percent' | 'fractioned' | 'total'> = {
  'Pagamento Percentual': 'percent',
  'Pagamentos Fracionados': 'fractioned',
  'Valor Total': 'total',
};

/** Lê o texto (saída do `pdftotext -raw`) de um ou mais extratos, na ordem do arquivo. */
export function parseCardText(text: string): CardStatement[] {
  const parts = String(text)
    .replace(/\r/g, '')
    .split(/(?=EXTRATO VISA CLASSIC)/)
    .filter((p) => /RESUMO DA CONTA/.test(p));
  const out: CardStatement[] = [];
  for (const p of parts) {
    const per = p.match(/Extrato de:\s*(\d{4})\/(\d{2})\/(\d{2}) a (\d{4})\/(\d{2})\/(\d{2})/);
    if (!per) continue;
    const sec = (a: RegExp, b: RegExp): string => {
      const i = p.search(a);
      if (i < 0) return '';
      const rest = p.slice(i);
      const j = rest.search(b);
      return j < 0 ? rest : rest.slice(0, j);
    };
    const first = (re: RegExp): string | null => {
      const m = p.match(re);
      return m ? (m[1] as string) : null;
    };
    const money = (re: RegExp): Cents | null => {
      const v = first(re);
      return v ? centsOf(v) : null;
    };
    const mv = p.search(/DETALHE DOS MOVIMENTOS/);
    const sum = p.match(new RegExp(`^(${NUM}) (${NUM}) (${NUM}) (${NUM})$`, 'm'));
    const imp = sec(/IMPUTA/, /DETALHE DE MONTANTES/);
    const nxt = sec(/INFORMA.{1,3}O SOBRE O PR.XIMO/, /Pagamento Percentual:/);
    const debt = sec(/DETALHE DE MONTANTES/, /INFORMA.{1,3}O SOBRE/);
    const debtLines = debt
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const li = debtLines.findIndex((l) => /Valor Total/.test(l));
    const labels =
      li >= 0 ? (debtLines[li] as string).match(/Pagamento Percentual|Pagamentos Fracionados|Valor Total/g) || [] : [];
    const vals = li >= 0 ? [...(debtLines[li + 1] || '').matchAll(new RegExp(NUM, 'g'))].map((m) => centsOf(m[0])) : [];
    const rowOf = (s: string, label: string) => row5(s.match(new RegExp(`^${label} ${N5}$`, 'm')));
    const dates = p.match(
      /Extrato Anterior:\s*((?:\d{4}\/\d{2}\/\d{2})?)\s*Data (?:Limite )?de Pagamento:\s*((?:\d{4}\/\d{2}\/\d{2})?)/,
    );
    const issue = p.match(/Extrato Atual:\s*(\d{4}\/\d{2}\/\d{2})\s+Op.{1,3}o de Pagamento:\s*(\d+(?:[.,]\d+)?)\s*%/);
    const tan = Number(first(/TAN Pagamento Percentual:\s*(\d+(?:\.\d+)?)\s*%/));
    const debtDetail: CardStatement['debtDetail'] =
      labels.length && vals.length === labels.length
        ? Object.fromEntries(labels.map((l, i) => [DEBT_KEY[l] as string, vals[i] as number]))
        : null;
    out.push({
      id: `${per[4]}-${per[5]}`,
      stmt: `${per[4]}-${per[5]}`,
      n: first(/N\. (\d{4}\/\d{3})/),
      from: `${per[1]}-${per[2]}-${per[3]}`,
      to: `${per[4]}-${per[5]}-${per[6]}`,
      prevIssue: dates?.[1] ? iso(dates[1]) : null,
      payDate: dates?.[2] ? iso(dates[2]) : null,
      issue: issue ? iso(issue[1] as string) : null,
      optionPctBp: issue ? bp(Number((issue[2] as string).replace(',', '.'))) : null,
      tanBp: tan ? bp(tan) : null,
      limitCents: money(new RegExp(`Limite de Cr.dito:\\s*(${NUM})`)),
      totalDueCents: money(new RegExp(`Total a Pagar:\\s*(${NUM})`)),
      minDueCents: money(new RegExp(`M.nimo a Pagar:\\s*(${NUM})`)),
      prevBalanceCents: sum ? centsOf(sum[1]) : null,
      creditsCents: sum ? centsOf(sum[2]) : null,
      debitsCents: sum ? centsOf(sum[3]) : null,
      balanceCents: sum ? centsOf(sum[4]) : null,
      paid: rowOf(imp, 'Pagamento Percentual'),
      paidFractioned: rowOf(imp, 'Pagamentos Fracionados'),
      debtDetail,
      next: {
        total: rowOf(nxt, 'Total a Pagar'),
        percent: rowOf(nxt, 'Pagamento Percentual'),
        fractioned: rowOf(nxt, 'Pagamentos Fracionados'),
      },
      plans: parsePlans(mv >= 0 ? p.slice(0, mv) : p),
      lines: mv >= 0 ? parseMovements(p.slice(mv), per[4] as string) : [],
    });
  }
  return out;
}

const sumBy = (lines: readonly ParsedLine[], fn: (l: ParsedLine) => boolean): Cents =>
  lines.filter(fn).reduce((s, l) => s + l.amountCents, 0);

export type StatementCheck = {
  ok: boolean;
  balance: boolean;
  lines: boolean;
  imputation: boolean;
  debitsFromLines: Cents;
  creditsFromLines: Cents;
  paymentsFromLines: Cents;
};

/** Conferências do extrato: saldo, soma das linhas, imputação do pagamento. `ok` só se tudo fecha. */
export function checkStatement(
  st: Pick<
    CardStatement,
    'prevBalanceCents' | 'balanceCents' | 'debitsCents' | 'creditsCents' | 'paid' | 'paidFractioned'
  > & { lines: readonly ParsedLine[] },
): StatementCheck {
  const deb = sumBy(st.lines, (l) => !l.credit);
  const cred = sumBy(st.lines, (l) => l.credit);
  const pay = sumBy(st.lines, (l) => l.credit && kindOf(l.desc) === 'payment');
  const have = st.prevBalanceCents != null && st.balanceCents != null;
  const balance =
    have && (st.prevBalanceCents as number) + (st.debitsCents ?? 0) - (st.creditsCents ?? 0) === st.balanceCents;
  const lines = have && Math.abs(deb - (st.debitsCents ?? 0)) <= 1 && Math.abs(cred - (st.creditsCents ?? 0)) <= 1;
  const parts = [st.paid, st.paidFractioned].filter((x): x is Row5 => !!x);
  const paidTotal = parts.reduce((a, p) => a + p.totalCents, 0);
  const imputation =
    !parts.length ||
    (Math.abs(paidTotal - pay) <= 1 &&
      parts.every((p) => Math.abs(p.capitalCents + p.interestCents + p.stampCents + p.feesCents - p.totalCents) <= 1));
  return {
    ok: !!(balance && lines && imputation),
    balance: !!balance,
    lines: !!lines,
    imputation,
    debitsFromLines: deb,
    creditsFromLines: cred,
    paymentsFromLines: pay,
  };
}

export type CardLineRecord = ParsedLine & {
  id: string;
  stmt: string;
  seq: number;
  kind: CardKind;
};

/** Linhas do cofre (`card-lines`): id estável (reimportar não duplica), com `kind`. */
export function lineRecords(st: Pick<CardStatement, 'stmt' | 'lines'>): CardLineRecord[] {
  const seen = new Map<string, number>();
  return st.lines.map((l, i) => ({
    id: `k${bankId(l.date, l.amountCents, `${st.stmt}|${l.valueDate}|${l.desc}`, seen).slice(1)}`,
    stmt: st.stmt,
    seq: i + 1,
    date: l.date,
    valueDate: l.valueDate,
    desc: l.desc,
    amountCents: l.amountCents,
    credit: l.credit,
    kind: kindOf(l.desc),
  }));
}

/** Registro do extrato para `card-statements`: tudo menos as linhas (que vão em card-lines). */
export function statementRecord(st: CardStatement, extra: Record<string, unknown> = {}) {
  const { lines, ...head } = st;
  const c = checkStatement(st);
  return {
    ...head,
    nLines: lines.length,
    check: { ok: c.ok, balance: c.balance, lines: c.lines, imputation: c.imputation },
    ...extra,
    updatedAt: Date.now(),
  };
}

export type CardPaymentPair = {
  cardLineId: string;
  bankLineId: string;
  amountCents: Cents;
  cardDate: string;
  bankDate: string;
  stmt: string | undefined;
};

/**
 * Perfil local: 0..7 dias de distância absoluta entre `valueDate` do cartão e a data do banco, valor igual,
 * só conta à ordem com descrição CARTAO.*CREDITO. `PROFILES.card_payment` de base exige banco depois do cartão
 * (janela sem `absolute`), o v1 aceitava os dois lados.
 */
export const cardPaymentProfile: Profile = {
  ...PROFILES.card_payment,
  window: { minDays: 0, maxDays: 7, absolute: true },
  targetFilter: (t) => t.category === 'SIMPLES' && /CARTAO.*CREDITO/i.test(t.text ?? ''),
};

const pad6 = (i: number): string => String(i).padStart(6, '0');

/**
 * Liga cada pagamento do cartão (linha `payment` com `valueDate`) à saída da conta à ordem com o mesmo valor, até 7 dias de diferença.
 * Usa o motor `reconcile`; os ids são trocados por índices na ordem do v1 (cartão por `valueDate`, banco por data e `seq`) para o desempate ficar igual.
 */
export function linkPayments(cardLines: readonly CardLineRecord[], bankLines: readonly BankLine[]) {
  const pays = cardLines.filter((l) => l.kind === 'payment').sort((a, b) => a.valueDate.localeCompare(b.valueDate));
  const banks = bankLines
    .filter((l) => l.account === 'SIMPLES' && l.amountCents < 0 && /CARTAO.*CREDITO/i.test(l.desc))
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  const docs = pays.map((c, i) => ({ id: pad6(i), date: c.valueDate, amountCents: c.amountCents }));
  const targets: ReconTarget[] = banks.map((b, i) => ({
    id: pad6(i),
    date: b.date,
    amountCents: -b.amountCents,
    category: b.account,
    text: b.desc,
  }));
  const matches = reconcile(docs, targets, cardPaymentProfile);
  const usedBank = new Set<number>();
  const usedCard = new Set<number>();
  const pairs: CardPaymentPair[] = [];
  for (const m of matches) {
    const ci = Number(m.docId);
    const bi = Number(m.targetId);
    const c = pays[ci] as CardLineRecord;
    const b = banks[bi] as BankLine;
    usedCard.add(ci);
    usedBank.add(bi);
    pairs.push({
      cardLineId: c.id,
      bankLineId: b.id as string,
      amountCents: c.amountCents,
      cardDate: c.valueDate,
      bankDate: b.date,
      stmt: c.stmt,
    });
  }
  pairs.sort((a, b) => a.cardDate.localeCompare(b.cardDate));
  return {
    pairs,
    unmatchedCard: pays.filter((_, i) => !usedCard.has(i)),
    unmatchedBank: banks.filter((_, i) => !usedBank.has(i)),
  };
}

export type CardEntry = {
  date: string;
  amountCents: Cents;
  desc: string;
  kind: CardKind;
  category?: string;
  need?: Need;
  label?: string;
  refunded?: Cents;
};

/**
 * Gastos que o extrato gera: compras e serviços na data da compra; juros, selo e taxas como itens próprios.
 * Estorno com compra do mesmo comerciante abate dela; o que não casa vai em `unmatchedRefunds`. Pagamento não é gasto.
 */
export function cardEntries(lines: readonly CardLine[]) {
  const kd = (l: CardLine): CardKind => l.kind || kindOf(l.desc);
  const entries: CardEntry[] = [];
  const unmatchedRefunds: CardLine[] = [];
  for (const l of lines) {
    const k = kd(l);
    if (k === 'purchase' || k === 'service') {
      entries.push({ date: l.date, amountCents: l.amountCents, desc: l.desc, kind: k });
    } else if (k === 'interest' || k === 'stamp' || k === 'fee') {
      const label =
        k === 'fee'
          ? /LIMITE EXCEDIDO/i.test(l.desc)
            ? 'Taxa de limite excedido'
            : /COMBUSTIVEL/i.test(l.desc)
              ? 'Taxa de posto de combustível'
              : CARD_LABELS.fee
          : CARD_LABELS[k];
      entries.push({
        date: l.date,
        amountCents: l.amountCents,
        desc: l.desc,
        kind: k,
        category: CARD_CATEGORY,
        need: 'essential',
        label,
      });
    }
  }
  for (const l of lines.filter((x) => kd(x) === 'refund')) {
    const key = descKey(l.desc.replace(/^CRED\./i, 'COMPRA'));
    const hit = entries.find(
      (e) =>
        (e.kind === 'purchase' || e.kind === 'service') && e.amountCents >= l.amountCents && descKey(e.desc) === key,
    );
    if (hit) {
      hit.amountCents -= l.amountCents;
      hit.refunded = (hit.refunded || 0) + l.amountCents;
    } else unmatchedRefunds.push(l);
  }
  return { entries: entries.filter((e) => e.amountCents > 0), unmatchedRefunds };
}

type Learned = Pick<ExpenseRule, 'category' | 'need' | 'tag' | 'skip'>;

/** Entradas -> registros de `expenses` (source 'card'). Regra aprendida vence o palpite; compras sem regra ficam `auto`. Id 'k...' estável. */
export function buildCardRecords(
  entries: readonly CardEntry[],
  existingIds: ReadonlySet<string> = new Set(),
  learned: ReadonlyMap<string, Learned> = new Map(),
) {
  const seen = new Map<string, number>();
  const records: Expense[] = [];
  let duplicates = 0;
  let skipped = 0;
  for (const e of entries) {
    const cents = e.amountCents;
    const desc = String(e.desc).replace(/\s+/g, ' ').trim();
    const key = descKey(desc);
    const id = `k${bankId(e.date, cents, desc, seen).slice(1)}`;
    const fixed = !!e.category;
    const l = fixed ? undefined : learned.get(key);
    if (l?.skip) {
      skipped++;
      continue;
    }
    if (existingIds.has(id)) {
      duplicates++;
      continue;
    }
    const guess = fixed ? null : inferBranch(desc, key);
    const category = (fixed ? e.category : l ? l.category : guess ? guess.category : UNCAT) as string;
    const need = (fixed ? e.need : l ? l.need || '' : guess ? guess.need : '') as Need | '';
    const label = fixed ? e.label : l ? l.tag : guess ? guess.label : '';
    const rec: Expense = {
      id,
      date: e.date,
      amountCents: cents,
      category: category.slice(0, 40),
      note: desc.slice(0, 120),
      need,
      source: 'card',
      card: true,
      auto: !fixed && !l,
      key,
    };
    if (e.kind === 'interest' || e.kind === 'stamp' || e.kind === 'fee') rec.ck = e.kind;
    if (label) rec.label = label;
    records.push(rec);
  }
  return { records, duplicates, skipped };
}

/** Chaves do banco que são só o pagamento do cartão: ficam fora de Gastos porque o extrato do cartão detalha o consumo. */
export const CARD_PAYMENT_KEYS = ['vis-credito', 'vis-limite-excedido'];
export const isCardPaymentBank = (l: Pick<BankLine, 'desc' | 'amountCents'>): boolean =>
  /CARTAO.*CREDITO/i.test(l.desc) && l.amountCents < 0;

type Links = ReturnType<typeof linkPayments>;

/** Relatório de um mês: conferências, totais por tipo, pagamentos ligados ao banco e o que já está em Gastos. */
export function cardReport(
  st: Pick<
    CardStatement,
    | 'stmt'
    | 'tanBp'
    | 'limitCents'
    | 'balanceCents'
    | 'prevBalanceCents'
    | 'debitsCents'
    | 'creditsCents'
    | 'paid'
    | 'paidFractioned'
  >,
  lines: readonly CardLineRecord[],
  expenses: readonly Expense[],
  links: Links,
  skipKeys: ReadonlySet<string> = new Set(),
) {
  const c = checkStatement({ ...st, lines });
  const by: Record<string, { n: number; totalCents: Cents }> = {};
  for (const l of lines) {
    const k = l.kind || kindOf(l.desc);
    const b = by[k] ?? { n: 0, totalCents: 0 };
    b.n++;
    b.totalCents += l.amountCents;
    by[k] = b;
  }
  const { entries: all, unmatchedRefunds } = cardEntries(lines);
  const entries = all.filter((e) => e.category || !skipKeys.has(descKey(e.desc)));
  const expectedCents = entries.reduce((s, e) => s + e.amountCents, 0);
  const skippedByRuleCents = all.reduce((s, e) => s + e.amountCents, 0) - expectedCents;
  const seen = new Map<string, number>();
  const want: string[] = [];
  for (const e of all) {
    const desc = String(e.desc).replace(/\s+/g, ' ').trim();
    const id = `k${bankId(e.date, e.amountCents, desc, seen).slice(1)}`;
    if (e.category || !skipKeys.has(descKey(desc))) want.push(id);
  }
  const byId = new Map(expenses.map((e) => [e.id, e]));
  const legacy = expenses.filter((e) => e.source === 'card' && e.id.startsWith('c') && e.date.slice(0, 7) === st.stmt);
  const found = legacy.length ? legacy : want.map((id) => byId.get(id)).filter((e): e is Expense => !!e);
  const inVault = {
    n: found.length,
    totalCents: found.reduce((s, e) => s + e.amountCents, 0),
    pending: found.filter((e) => e.auto).length,
    missing: legacy.length ? 0 : want.length - found.length,
  };
  const mine = links.pairs.filter((p) => p.stmt === st.stmt);
  const pays = lines.filter((l) => (l.kind || kindOf(l.desc)) === 'payment');
  return {
    stmt: st.stmt,
    check: c,
    byKind: by,
    expectedCents,
    expectedN: entries.length,
    skippedByRuleCents,
    inVault,
    unmatchedRefunds,
    payments: {
      cardN: pays.length,
      linked: mine.length,
      unlinked: pays.filter((p) => !mine.some((m) => m.cardLineId === p.id)),
    },
    tanBp: st.tanBp,
    limitCents: st.limitCents,
    balanceCents: st.balanceCents,
  };
}

/**
 * Taxa implícita nos juros cobrados: juros ÷ (saldo médio diário × dias ÷ 365). Compara com o TAN impresso.
 * `ratePct` em porcentagem (16.0 = 16%). Null sem juros ou em extrato do plano de parcelas.
 */
export function impliedTan(
  st: Pick<CardStatement, 'prevBalanceCents' | 'prevIssue' | 'issue' | 'from' | 'to'> & { plans?: readonly unknown[] },
  lines: readonly CardLine[],
) {
  const interestCents = lines
    .filter((l) => (l.kind || kindOf(l.desc)) === 'interest')
    .reduce((s, l) => s + l.amountCents, 0);
  if (!interestCents || st.plans?.length) return null;
  const day = (s: string) => Math.round(Date.parse(s) / 864e5);
  const a = day(st.prevIssue || st.from);
  const b = day(st.issue || st.to);
  const days = b - a;
  if (days <= 0) return null;
  const delta = new Map<number, number>();
  const add = (d: number, v: number) => delta.set(d, (delta.get(d) || 0) + v);
  for (const l of lines) {
    const k = l.kind || kindOf(l.desc);
    if (k === 'interest' || k === 'stamp') continue;
    if (l.credit) add(Math.max(day(l.valueDate), a), -l.amountCents);
  }
  let bal = st.prevBalanceCents ?? 0;
  let total = 0;
  for (let d = a; d < b; d++) {
    bal += delta.get(d) || 0;
    total += bal;
  }
  const avg = total / days;
  return avg > 0
    ? { ratePct: (interestCents / ((avg * days) / 365)) * 100, interestCents, avgCents: Math.round(avg), days }
    : null;
}
