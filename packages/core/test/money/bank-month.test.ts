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
