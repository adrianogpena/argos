import { describe, expect, test } from 'vitest';
import {
  balanceByMonth,
  balanceSummary,
  fundingMonth,
  incomeKind,
  incomeRecords,
  monthBalance,
} from '../../src/money/income.js';

const L = (id: string, date: string, euros: number, desc: string, account = 'SIMPLES') => ({
  id,
  date,
  amountCents: Math.round(euros * 100),
  desc,
  account,
});

describe('income', () => {
  const lines = [
    L('b1', '2026-01-28', 1500, 'TRANSFERENCIA - VENCIMENTO'),
    L('b2', '2026-01-10', 80, 'TRF MB WAY DE JOAO SILVA'),
    L('b3', '2026-01-11', 500, 'TRF DE PoupeUp - Moneybox'),
    L('b4', '2026-01-12', 1000, 'VENCIMENTO DEP PRAZO 123'),
    L('b5', '2026-01-13', 300, 'EMPRESTIMO PESSOAL NR. 1'),
    L('b6', '2026-01-14', 40, 'CRED. 5061 LOJA X'),
    L('b7', '2026-01-15', 200, '>PAGAMENTO CARTAO DE CREDITO', 'VISA'),
    L('b8', '2026-01-16', -50, 'COMPRA'),
    L('b9', '2026-01-17', 90, 'Fulano Exemplo'),
  ];

  test('income comes from the checking account credits, minus own moves and non-income credits', () => {
    const r = incomeRecords(lines, new Set(['trf-poupeup-moneybox']), [], new Map(), ['fulano-exemplo']);
    expect(r.map((x) => [x.id, x.kind])).toEqual([
      ['ib2', 'transfer'],
      ['ib6', 'refund'],
      ['ib1', 'salary'],
    ]);
  });

  test('own-name prefixes come only from the notIncome parameter', () => {
    const r = incomeRecords(lines, new Set(['trf-poupeup-moneybox']));
    expect(r.map((x) => x.id)).toContain('ib9');
  });

  test('coverflex top-ups become income; same-day top-ups keep distinct ids', () => {
    const r = incomeRecords([], new Set(), [
      { date: '2026-01-29', amountCents: 19200, kind: 'topup' },
      { date: '2026-01-29', amountCents: 1000, kind: 'topup' },
      { date: '2026-01-03', amountCents: 500, kind: 'purchase' },
    ]);
    expect(r.map((x) => [x.id, x.kind, x.source])).toEqual([
      ['ic20260129', 'coverflex', 'coverflex'],
      ['ic20260129-2', 'coverflex', 'coverflex'],
    ]);
  });

  test('skip marked by the owner survives a rebuild', () => {
    const r = incomeRecords(
      [L('b2', '2026-01-10', 80, 'TRF MB WAY DE JOAO SILVA')],
      new Set(),
      [],
      new Map([['ib2', { skip: true }]]),
    );
    expect(r[0]?.skip).toBe(true);
  });

  test('kinds', () => {
    expect(incomeKind('TRF. P/O REEMBOLSOS IRS AT - REEM')).toBe('tax');
    expect(incomeKind('JUROS DEPOSITO PRAZO 1')).toBe('interest');
  });

  test('funding month: paid from day 6 on pays next month; paid up to day 5 pays its own month', () => {
    expect(['2026-10-28', '2026-12-30', '2026-04-01', '2026-03-05', '2026-03-06'].map(fundingMonth)).toEqual([
      '2026-11',
      '2027-01',
      '2026-04',
      '2026-03',
      '2026-04',
    ]);
  });

  test('salary and coverflex carry ref = month they pay; other income keeps its own month', () => {
    const r = incomeRecords(
      [
        L('b1', '2026-04-01', 3000, 'TRANSFERENCIA - VENCIMENTO'),
        L('b2', '2026-04-28', 3000, 'TRANSFERENCIA - VENCIMENTO'),
        L('b3', '2026-04-20', 50, 'TRF MB WAY DE JOAO SILVA'),
      ],
      new Set(),
      [{ date: '2026-04-30', amountCents: 19000, kind: 'topup' }],
    );
    expect(r.map((x) => [x.kind, x.ref])).toEqual([
      ['salary', '2026-04'],
      ['transfer', '2026-04'],
      ['salary', '2026-05'],
      ['coverflex', '2026-05'],
    ]);
  });

  const inc = [
    { date: '2025-12-29', ref: '2026-01', amountCents: 150000, kind: 'salary' },
    { date: '2026-01-29', ref: '2026-02', amountCents: 20000, kind: 'coverflex' },
    { date: '2026-01-10', amountCents: 8000, kind: 'transfer', skip: true },
    { date: '2026-01-28', ref: '2026-02', amountCents: 150000, kind: 'salary' },
  ];
  const exp = [
    { date: '2026-01-05', amountCents: 120000 },
    { date: '2026-02-05', amountCents: 170000 },
  ];

  test('month balance: saved when income exceeds spending, over when it does not; skipped income ignored', () => {
    const j = monthBalance(inc, exp, '2026-01');
    const f = monthBalance(inc, exp, '2026-02');
    expect([j.earnedCents, j.spentCents, j.balanceCents]).toEqual([150000, 120000, 30000]);
    expect(Math.round((j.saved ?? 0) * 100)).toBe(20);
    expect([f.earnedCents, f.spentCents, f.balanceCents]).toEqual([170000, 170000, 0]);
    expect(f.kinds).toEqual([
      { kind: 'salary', amountCents: 150000 },
      { kind: 'coverflex', amountCents: 20000 },
    ]);
  });

  test('series and summary', () => {
    const rows = balanceByMonth(inc, exp, '2026-02', 3);
    expect(rows.map((r) => r.month)).toEqual(['2025-12', '2026-01', '2026-02']);
    expect(balanceSummary(rows)).toEqual({
      earnedCents: 320000,
      spentCents: 290000,
      balanceCents: 30000,
      saved: 2,
      over: 0,
    });
  });
});
