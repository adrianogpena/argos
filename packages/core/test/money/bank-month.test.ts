import { describe, expect, test } from 'vitest';
import { bankId } from '../../src/base/ids.js';
import { effectiveMonthStatus, isMonth, linkDebits, monthReport } from '../../src/money/bank-month.js';
import type { BankLine, Expense } from '../../src/money/types.js';

const mk = (
  seq: number,
  date: string,
  desc: string,
  amountCents: number,
  balanceCents: number,
  account = 'SIMPLES',
): BankLine => ({
  account,
  stmt: '2026-03',
  file: 'Ex.pdf',
  seq,
  date,
  desc,
  amountCents,
  balanceCents,
});
const L = [
  mk(0, '2026-03-02', 'SALARIO EXEMPLO', 100000, 110000),
  mk(1, '2026-03-03', 'COMPRA LOJA EXEMPLO', -2000, 108000),
  mk(2, '2026-03-03', 'COMPRA LOJA EXEMPLO', -2000, 106000),
  mk(3, '2026-03-05', 'CONSTIT DEP PRAZO 1', -50000, 56000),
  mk(4, '2026-03-06', 'TRF DE Poupanca', 5000, 5000, 'POUPEUP'),
];
const ex = (e: Partial<Expense> & Pick<Expense, 'id' | 'date' | 'amountCents'>): Expense => ({
  category: 'x',
  note: '',
  need: '',
  ...e,
});
const site: Expense[] = [
  ex({
    id: bankId('2026-03-03', 2000, 'COMPRA LOJA EXEMPLO', new Map()),
    date: '2026-03-03',
    amountCents: 2000,
    auto: true,
  }),
  ex({ id: 'manual1', date: '2026-03-09', amountCents: 700, source: 'manual' }),
];

describe('bank-month', () => {
  test('isMonth', () => {
    expect(isMonth('2026-03')).toBe(true);
    expect(isMonth('2026-13')).toBe(false);
    expect(isMonth('3_2026')).toBe(false);
  });

  test('linkDebits: idênticos ganham ids distintos; só um está em Gastos', () => {
    const d = linkDebits(L, new Set(site.map((s) => s.id)));
    expect(d.length).toBe(3);
    expect(new Set(d.map((x) => x.expenseId)).size).toBe(3);
    expect(d.map((x) => x.inExpenses)).toEqual([true, false, false]);
  });

  test('monthReport: saldos, totais, fora de Gastos e manuais', () => {
    const r = monthReport('2026-03', L, site);
    const s = r.accounts.find((a) => a.account === 'SIMPLES');
    expect(s?.openingCents).toBe(10000);
    expect(s?.closingCents).toBe(56000);
    expect(s?.creditsCents).toBe(100000);
    expect(s?.debitsCents).toBe(54000);
    expect(s?.balanced).toBe(true);
    expect(r.bankDebitsCents).toBe(54000);
    expect(r.site).toEqual({ n: 1, totalCents: 2000 });
    expect(r.outside).toEqual({ n: 2, totalCents: 52000 });
    expect(r.pendingReview).toBe(1);
    expect(r.siteNotInBank.map((x) => x.id)).toEqual(['manual1']);
    expect(r.incomeGroups[0]?.totalCents).toBe(100000);
  });

  test('gastos do cartão contam à parte e não aparecem como "sem linha do banco"', () => {
    const r = monthReport('2026-03', L, [
      ...site,
      ex({ id: 'c1', date: '2026-03-10', amountCents: 1050, source: 'card', card: true }),
      ex({ id: 'c2', date: '2026-03-20', amountCents: 400, source: 'card', card: true }),
    ]);
    expect(r.card).toEqual({ n: 2, totalCents: 1450 });
    expect(r.siteNotInBank.map((x) => x.id)).toEqual(['manual1']);
    expect(r.site).toEqual({ n: 1, totalCents: 2000 });
  });
});

describe('effectiveMonthStatus', () => {
  test('mês corrente fica aberto, mês passado segue o guardado, validado vale sempre', () => {
    expect(effectiveMonthStatus('2026-12', undefined, '2026-12')).toBe('aberto');
    expect(effectiveMonthStatus('2026-12', 'pendente', '2026-12')).toBe('aberto');
    expect(effectiveMonthStatus('2026-12', 'validado', '2026-12')).toBe('validado');
    expect(effectiveMonthStatus('2026-11', undefined, '2026-12')).toBe('pendente');
    expect(effectiveMonthStatus('2026-11', 'validado', '2026-12')).toBe('validado');
  });
});

describe('mês com linhas da sincronização', () => {
  const api = (seq: number, date: string, desc: string, amountCents: number, account = 'SIMPLES'): BankLine => ({
    account,
    stmt: '2026-12',
    file: 'open-banking',
    seq,
    date,
    desc,
    amountCents,
    balanceCents: null,
  });
  const pdf = (seq: number, date: string, desc: string, amountCents: number, balanceCents: number): BankLine => ({
    account: 'SIMPLES',
    stmt: '2026-12',
    file: 'Ex.pdf',
    seq,
    date,
    desc,
    amountCents,
    balanceCents,
  });

  test('estado: aberto no mês corrente, aguardando extrato depois, validado vale sempre', () => {
    expect(effectiveMonthStatus('2026-12', undefined, '2026-12', false)).toBe('aberto');
    expect(effectiveMonthStatus('2026-11', undefined, '2026-12', false)).toBe('aguardando');
    expect(effectiveMonthStatus('2026-11', undefined, '2026-12', true)).toBe('pendente');
    expect(effectiveMonthStatus('2026-11', 'validado', '2026-12', false)).toBe('validado');
  });

  test('saldo desconhecido não vira 0 nem reprova', () => {
    const r = monthReport(
      '2026-12',
      [api(1, '2026-12-01', 'LOJA', -1250), api(2, '2026-12-02', 'SALARIO', 150000)],
      [],
    );
    const a = r.accounts[0];
    expect(a).toMatchObject({
      account: 'SIMPLES',
      source: 'api',
      openingCents: null,
      closingCents: null,
      balanced: null,
    });
    expect(a?.creditsCents).toBe(150000);
    expect(r.hasStatement).toBe(false);
  });

  test('com saldos do extrato o mês fecha', () => {
    const r = monthReport(
      '2026-12',
      [pdf(1, '2026-12-01', 'LOJA', -1250, 98750), pdf(2, '2026-12-03', 'SALARIO', 150000, 248750)],
      [],
    );
    expect(r.accounts[0]).toMatchObject({
      source: 'extrato',
      openingCents: 100000,
      closingCents: 248750,
      balanced: true,
    });
    expect(r.hasStatement).toBe(true);
    expect(r.recon).toBeNull();
  });

  test('onde há extrato, as linhas da API ficam de lado e entram só na conferência', () => {
    const lines = [
      api(1, '2026-12-01', 'LOJA', -1250),
      api(2, '2026-12-02', 'CAFE', -300),
      api(3, '2026-12-03', 'SALARIO', 150000),
      pdf(1, '2026-12-01', 'COMPRA LOJA', -1250, 98750),
      pdf(2, '2026-12-04', 'SALARIO EMPRESA', 150000, 248750),
    ];
    const r = monthReport('2026-12', lines, []);
    expect(r.accounts).toHaveLength(1);
    expect(r.accounts[0]?.lines).toBe(2);
    expect(r.recon).toMatchObject({ api: 3, pdf: 2, matched: 2, ok: false });
    expect(r.recon?.onlyApi).toEqual([{ date: '2026-12-02', amountCents: -300, desc: 'CAFE' }]);
    expect(r.recon?.onlyPdf).toEqual([]);
  });

  test('conferência aponta o que só o extrato tem e ignora o que veio antes da API', () => {
    const lines = [
      api(1, '2026-12-10', 'LOJA', -1250),
      pdf(1, '2026-12-02', 'ANTES DA API', -500, 99500),
      pdf(2, '2026-12-10', 'LOJA', -1250, 98250),
      pdf(3, '2026-12-11', 'EXTRA NO EXTRATO', -700, 97550),
    ];
    const r = monthReport('2026-12', lines, []);
    expect(r.recon?.onlyPdf).toEqual([{ date: '2026-12-11', amountCents: -700, desc: 'EXTRA NO EXTRATO' }]);
    expect(r.recon?.matched).toBe(1);
  });

  test('valor diferente não casa mesmo na mesma data', () => {
    const r = monthReport(
      '2026-12',
      [api(1, '2026-12-01', 'LOJA', -1250), pdf(1, '2026-12-01', 'LOJA', -1260, 98740)],
      [],
    );
    expect(r.recon).toMatchObject({ matched: 0, ok: false });
    expect(r.recon?.onlyApi).toHaveLength(1);
    expect(r.recon?.onlyPdf).toHaveLength(1);
  });

  test('saldo esperado = fechamento do extrato anterior + linhas; compara com o saldo do banco', () => {
    const lines = [api(1, '2026-12-01', 'LOJA', -1250), api(2, '2026-12-02', 'SALARIO', 150000)];
    const ok = monthReport('2026-12', lines, [], { prevClosingCents: 100000, liveBalanceCents: 248750 });
    expect(ok.balanceCheck).toEqual({ openingCents: 100000, expectedCents: 248750, liveCents: 248750, matches: true });
    const off = monthReport('2026-12', lines, [], { prevClosingCents: 100000, liveBalanceCents: 1 });
    expect(off.balanceCheck?.matches).toBe(false);
    expect(monthReport('2026-12', lines, [], { prevClosingCents: 100000 }).balanceCheck?.matches).toBeNull();
    expect(monthReport('2026-12', lines, [], {}).balanceCheck).toBeNull();
  });

  test('pagamento do cartão: confere valor e data com o extrato do cartão e com o crédito da API', () => {
    const card = (seq: number, date: string, amountCents: number): BankLine => ({
      ...api(seq, date, 'PAGAMENTO CARTAO DE CREDITO', amountCents),
      account: 'Banco Exemplo 1',
    });
    const lines = [api(1, '2026-12-14', 'VIS PAGAMENTO CARTAO DE CREDITO', -61130), card(2, '2026-12-14', 61130)];
    const stmts = [{ stmt: '2026-11', payDate: '2026-12-11', totalDueCents: 61130 }];
    expect(monthReport('2026-12', lines, [], { cardStatements: stmts }).cardPayments).toEqual([
      {
        date: '2026-12-14',
        amountCents: 61130,
        status: 'ok',
        statement: { stmt: '2026-11', totalDueCents: 61130, payDate: '2026-12-11' },
        cardApi: true,
      },
    ]);
    const other = [{ stmt: '2026-11', payDate: '2026-12-11', totalDueCents: 60000 }];
    expect(monthReport('2026-12', lines, [], { cardStatements: other }).cardPayments[0]?.status).toBe('diverge');
    expect(monthReport('2026-12', lines, []).cardPayments[0]?.status).toBe('semExtrato');
    const noCredit = monthReport('2026-12', [lines[0] as BankLine], [], { cardStatements: stmts }).cardPayments[0];
    expect(noCredit?.cardApi).toBeNull();
    const wrong = [lines[0] as BankLine, card(2, '2026-12-14', 50000)];
    expect(monthReport('2026-12', wrong, [], { cardStatements: stmts }).cardPayments[0]?.cardApi).toBe(false);
  });

  test('a ordem das linhas segue seq mesmo com várias sincronizações no mês', () => {
    const r = monthReport(
      '2026-12',
      [
        api(20_000_000, '2026-12-05', 'C', -1),
        api(10_000_000, '2026-12-01', 'A', -2),
        api(10_000_001, '2026-12-01', 'B', -3),
      ],
      [],
    );
    expect(r.debitLines.map((l) => l.desc)).toEqual(['A', 'B', 'C']);
  });
});
