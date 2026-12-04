import { describe, expect, it } from 'vitest';
import * as core from '../src/money/index.js';
import { norm, toCoreShape } from './adapt.js';
import { genBankLines, genDesc, genExpenses, genRecurringExpenses, Rng } from './gen.js';
import { loadV1 } from './v1.js';

const c1 = await loadV1('classify');
const r1 = await loadV1('expenses-report');
const i1 = await loadV1('income');
const b1 = await loadV1('bank-month');
const x1 = await loadV1('expenses-core');

const toV1 = (e: ReturnType<typeof genExpenses>[number]) => ({
  id: e.id,
  date: e.date,
  amount: e.cents / 100,
  category: e.category,
  note: e.note,
  need: e.need,
  source: e.source,
  ...(e.key && { key: e.key }),
  ...(e.label && { label: e.label }),
  ...(e.auto && { auto: true }),
});
const toCore = (e: ReturnType<typeof genExpenses>[number]) => {
  const v = toV1(e);
  const { amount, ...rest } = v;
  return { ...rest, amountCents: e.cents };
};
const same = (a: unknown, b: unknown, extra: string[] = [], rename: Record<string, string> = {}) =>
  expect(norm(b)).toEqual(toCoreShape(a, extra, rename));
const cents = (euros: number) => Math.round(euros * 100);

describe('classify', () => {
  it('bankId over 1000 cases (with repeated ids)', () => {
    const r = new Rng(1);
    const seen1 = new Map();
    const seen2 = new Map();
    for (let i = 0; i < 1000; i++) {
      const date = `${r.int(2024, 2026)}-${String(r.int(1, 12)).padStart(2, '0')}-${String(r.int(1, 28)).padStart(2, '0')}`;
      const cents = r.chance(0.2) ? 1234 : r.int(1, 200000);
      const desc = r.chance(0.2) ? 'COMPRA MERCADO EXEMPLO' : genDesc(r);
      expect(core.bankId(date, cents, desc, seen2)).toBe(c1.bankId(date, cents / 100, desc, seen1));
    }
  });
  it('descKey over generated descriptions and accented text', () => {
    const r = new Rng(2);
    const extra = ['', 'ÁÉÍ Çãõ 123', '730-CARVALHOS 2238 -V N', 'a b c', 'TRF 12 34'];
    for (const d of [...extra, ...Array.from({ length: 500 }, () => genDesc(r))])
      expect(core.descKey(d)).toBe(c1.descKey(d));
  });
  it('buildRecords', () => {
    const r = new Rng(3);
    const entries = Array.from({ length: 300 }, (_, i) => ({
      date: i % 50 === 0 ? 'x' : `2025-0${r.int(1, 9)}-1${r.int(0, 9)}`,
      cents: i % 40 === 0 ? 0 : r.int(1, 90000),
      desc: i % 60 === 0 ? '' : genDesc(r),
      category: r.pick(['Mercado', '', 'Lazer']),
      need: r.pick(['essential', 'flexible', 'x']),
      label: r.pick(['', ' Café  forte ', 'Combustível']),
    }));
    const v1e = entries.map((e) => ({ ...e, amount: e.cents / 100 }));
    const learned = new Map([
      ['mercado-exemplo', { category: 'Mercado', need: 'essential', tag: 'Compras' }],
      ['cafe-acoriano', { skip: true }],
    ]);
    const existing = new Set<string>();
    const seen = new Map();
    for (const e of v1e.slice(0, 20))
      if (e.amount > 0 && e.desc) existing.add(c1.bankId(e.date, e.amount, e.desc, seen));
    same(
      c1.buildRecords(v1e, existing, learned),
      core.buildRecords(
        entries.map((e) => ({ ...e, amountCents: e.cents })),
        existing,
        learned as never,
      ),
    );
  });
});

describe('expenses-core', () => {
  it('expenseRecord', () => {
    const r = new Rng(4);
    for (let i = 0; i < 200; i++) {
      const e = genExpenses(r, 1)[0] as ReturnType<typeof genExpenses>[number];
      const v = {
        ...toV1(e),
        card: r.chance(0.3),
        ck: r.pick(['interest', 'x', undefined]),
        inst: r.chance(0.4) ? { of: 6, n: 2, left: 12.5, last: true } : undefined,
      };
      const cv = { ...toCore(e), card: v.card, ck: v.ck, inst: v.inst && { of: 6, n: 2, leftCents: 1250, last: true } };
      const a = x1.expenseRecord(v);
      const b = core.expenseRecord(cv as never);
      expect(b.ok).toBe(a.ok);
      if (a.ok) same(a.rec, b.ok && b.rec, ['left']);
    }
  });
  it('needSplit, monthly, byCategory, monthTotal, delta, byLabel', () => {
    const items = genExpenses(new Rng(5), 800);
    const v = items.map(toV1);
    const c = items.map(toCore);
    const now = new Date(2026, 8, 15);
    for (const m of ['2024-03', '2025-07', '2026-12']) {
      same(x1.needSplit(v, m), core.needSplit(c as never, m));
      same(x1.byCategory(v, m), core.byCategory(c as never, m));
      expect(core.monthTotal(c as never, m)).toBe(cents(x1.monthTotal(v, m)));
      expect(core.delta(c as never, m)).toBeCloseTo(x1.delta(v, m) ?? 0, 9);
      same(x1.byLabel(v, m), core.byLabel(c as never, m));
    }
    same(x1.byCategory(v, null), core.byCategory(c as never, null));
    same(x1.monthly(v, 12, now), core.monthly(c as never, 12, now), [], { total: 'total' });
    expect(core.categoryOptions(c, ['A'])).toEqual(x1.categoryOptions(v, ['A']));
    expect(core.labelOptions(c, 'Mercado')).toEqual(x1.labelOptions(v, 'Mercado'));
    expect(core.canonicalCategory('mercado', core.categoryOptions(c))).toBe(
      x1.canonicalCategory('mercado', x1.categoryOptions(v)),
    );
  });
});

describe('expenses-report over 3 generated years', () => {
  const items = genRecurringExpenses(new Rng(6));
  const v = items.map(toV1);
  const c = items.map(toCore);
  const lines = genBankLines(new Rng(7), ['2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10']);
  const v1Lines = lines.map((l) => ({
    ...l,
    amount: l.cents / 100,
    balance: l.balanceCents / 100,
    cents: undefined,
    balanceCents: undefined,
  }));
  const pays = [
    ...['2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'].map(
      (m, i) => ({
        date: `${m}-2${i % 3}`,
        desc: 'VENCIMENTO EMPRESA EXEMPLO',
        cents: (m.endsWith('-06') || m.endsWith('-11') ? 400000 : 200000) + i,
      }),
    ),
  ];
  const v1Pays = pays.map((p) => ({ date: p.date, desc: p.desc, amount: p.cents / 100 }));
  const cPays = pays.map((p) => ({ date: p.date, desc: p.desc, amountCents: p.cents }));
  const nows = [new Date(2026, 5, 15), new Date(2026, 9, 3), new Date(2025, 11, 28)];

  it('salaryPlan / expectedIncome / receivedIncome', () => {
    const p1 = r1.salaryPlan(v1Pays);
    const p2 = core.salaryPlan(cPays);
    same(p1, p2);
    expect(core.salaryPlan([])).toBeNull();
    for (const m of ['2026-03', '2026-07', '2026-12']) {
      same(r1.expectedIncome(p1, m), core.expectedIncome(p2, m));
      expect(core.receivedIncome(p2, m)).toBe(cents(r1.receivedIncome(p1, m)));
    }
    expect(r1.salaryPlan(v1Lines.filter((l) => l.amount > 0))?.base).toBeDefined();
  });
  it('recurring and variableAverage', () => {
    for (const now of nows) {
      expect(r1.recurring(v, now).length).toBeGreaterThan(1);
      same(r1.recurring(v, now), core.recurring(c as never, now));
      const f1 = r1.recurring(v, now);
      const f2 = core.recurring(c as never, now);
      expect(core.variableAverage(c as never, f2, now)).toBe(cents(r1.variableAverage(v, f1, now)));
    }
  });
  it('forecast', () => {
    const p1 = r1.salaryPlan(v1Pays);
    const p2 = core.salaryPlan(cPays);
    for (const now of nows)
      for (const m of ['2026-06', '2026-10', '2027-01']) {
        same(r1.forecast(v, p1, m, now), core.forecast(c as never, p2, m, now));
        same(r1.forecast(v, p1, m, now, { future: true }), core.forecast(c as never, p2, m, now, { future: true }));
      }
  });
  it('projection, topMerchants, categoryVsAverage, needByMonth', () => {
    for (const now of nows) {
      expect(r1.projection(v, now)).not.toBeNull();
      same(r1.projection(v, now), core.projection(c as never, now));
      same(r1.topMerchants(v, '2025-01', '2026-12', 8), core.topMerchants(c as never, '2025-01', '2026-12', 8));
      for (const m of ['2025-09', '2026-06', '2026-10'])
        same(r1.categoryVsAverage(v, m, now), core.categoryVsAverage(c as never, m, now));
      same(r1.needByMonth(v, 14, '2026-10'), core.needByMonth(c as never, 14, '2026-10'));
    }
  });
});

describe('income', () => {
  const lines = genBankLines(new Rng(8), ['2025-01', '2025-02', '2025-03']).map((l, i) => ({
    ...l,
    id: `L${i}`,
    desc: i % 7 === 0 ? 'EMPRESTIMO PESSOAL 123' : i % 11 === 0 ? 'CRED. REEMB 55' : l.desc,
  }));
  const v1Lines = lines.map((l) => ({
    id: l.id,
    account: l.account,
    date: l.date,
    desc: l.desc,
    amount: l.cents / 100,
  }));
  const cLines = lines.map((l) => ({ id: l.id, account: l.account, date: l.date, desc: l.desc, amountCents: l.cents }));
  it('fundingMonth and incomeKind', () => {
    for (const d of ['2025-12-31', '2026-01-05', '2026-01-06', '2024-02-29'] as const)
      expect(core.fundingMonth(d)).toBe(i1.fundingMonth(d));
    for (const l of lines) expect(core.incomeKind(l.desc)).toBe(i1.incomeKind(l.desc));
  });
  it('incomeRecords + balances', () => {
    const topups = [
      { date: '2025-01-02', amount: 100.5, kind: 'topup' },
      { date: '2025-01-02', amount: 40, kind: 'topup' },
      { date: '2025-02-03', amount: 9, kind: 'x' },
    ];
    const cTop = topups.map((t) => ({ date: t.date, amountCents: Math.round(t.amount * 100), kind: t.kind }));
    const skip = new Set(['jurosx']);
    const a = i1.incomeRecords(v1Lines, skip, topups, new Map([['iL3', { skip: true }]]));
    const b = core.incomeRecords(cLines as never, skip, cTop, new Map([['iL3', { skip: true }]]));
    expect(a.length).toBeGreaterThan(5);
    same(a, b);
    const exp1 = genExpenses(new Rng(9), 200, '2025-01', '2025-03');
    const incs = a;
    const cinc = b;
    same(
      i1.monthBalance(incs, exp1.map(toV1), '2025-02'),
      core.monthBalance(cinc, exp1.map(toCore) as never, '2025-02'),
    );
    const rows1 = i1.balanceByMonth(incs, exp1.map(toV1), '2025-03', 6);
    const rows2 = core.balanceByMonth(cinc, exp1.map(toCore) as never, '2025-03', 6);
    same(rows1, rows2);
    same(i1.balanceSummary(rows1), core.balanceSummary(rows2));
  });
});

describe('bank-month', () => {
  const months = ['2025-04', '2025-05'];
  const lines = genBankLines(new Rng(10), months);
  const v1Lines = lines.map((l) => ({ ...l, amount: l.cents / 100, balance: l.balanceCents / 100 }));
  const cLines = lines.map((l) => ({ ...l, amountCents: l.cents }));
  const seen = new Map();
  const expenses = [...v1Lines]
    .filter((l) => l.amount < 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq)
    .map((l) => ({
      id: core.bankId(l.date, Math.round(-l.amount * 100), l.desc, seen),
      date: l.date,
      amount: -l.amount,
      note: l.desc,
      source: 'bank',
      auto: l.seq % 4 === 0,
    }))
    .filter((_, i) => i % 3 !== 0);
  expenses.push({ id: 'zz', date: '2025-04-10', amount: 12.34, note: 'manual', source: 'manual', auto: false });
  const cExp = expenses.map(({ amount, ...e }) => ({
    ...e,
    amountCents: Math.round(amount * 100),
    category: 'x',
    need: '',
  }));
  it('linkDebits and monthReport', () => {
    const ids = new Set(expenses.map((e) => e.id));
    const d1 = b1.linkDebits(v1Lines, ids);
    const d2 = core.linkDebits(cLines as never, ids);
    same(
      d1.map((d: { expenseId: string; inExpenses: boolean }) => ({ id: d.expenseId, i: d.inExpenses })),
      d2.map((d) => ({ id: d.expenseId, i: d.inExpenses })),
    );
    for (const m of months) {
      const strip = (r: { debitLines: unknown[] }) => ({ ...r, debitLines: r.debitLines.length });
      same(
        strip(b1.monthReport(m, v1Lines, expenses)),
        strip(core.monthReport(m, cLines as never, cExp as never) as never),
      );
    }
    expect(core.isMonth('2025-13')).toBe(b1.isMonth('2025-13'));
    expect(core.MONTH_STATUS).toEqual(b1.MONTH_STATUS);
  });
});

describe('classify: groups, decisions and labels', () => {
  const r = new Rng(11);
  const items = genExpenses(r, 600, '2025-01', '2026-06');
  const v = items.map(toV1);
  const c = items.map(toCore);
  it('keyGroups, merchantGroups, pendingGroups, recurrenceHint', () => {
    const keys = [...new Set(items.map((e) => e.key ?? core.descKey(e.note)))].concat([
      'expoente-pedros',
      'expoente-contactless',
      'google-play',
      'google-one',
      'pingo-doce-nv',
      'pingo-doce-carvalhos',
    ]);
    expect([...core.keyGroups(keys)]).toEqual([...c1.keyGroups(keys)]);
    for (const [onlyAuto, opts] of [
      [false, {}],
      [true, {}],
      [false, { merge: true }],
      [true, { merge: true, month: '2025-06' }],
      [false, { month: '2026-01' }],
    ] as const) {
      const a = c1.merchantGroups(v, onlyAuto, opts);
      const b = core.merchantGroups(c as never, onlyAuto, opts);
      expect(a.length).toBeGreaterThan(0);
      same(a, b);
    }
    same(c1.pendingGroups(v, { merge: true }), core.pendingGroups(c as never, { merge: true }));
    for (const g of c1.merchantGroups(v, false))
      expect(core.recurrenceHint({ n: g.n, avgCents: Math.round(g.avg * 100) })).toBe(c1.recurrenceHint(g));
  });
  it('canonMotivo, isIntermediary, displayName, searchUrl, inferBranch', () => {
    for (const m of ['pessoa', 'Pessoa ', 'intermediario', 'homónimos', 'x', ''])
      expect(core.canonMotivo(m)).toBe(c1.canonMotivo(m));
    for (const k of ['hipay-sa', 'paypal', 'mercado-exemplo', 'x-stripe-y'])
      expect(core.isIntermediary(k)).toBe(c1.isIntermediary(k));
    const notes = [
      ...items.map((e) => e.note),
      'PAG SERV 123/45 AGUA',
      'TRF P/ JOAO 5061-12',
      'COMPRA RESTAURANTE EXEMPLO CONTACTLESS',
      'COMPRA SUPERMERCADO X',
      'FARMACIA Z',
      'IMPOSTO DO SELO',
      'COMPRA HIPAY 123',
      '',
      undefined,
    ];
    for (const n of notes) {
      expect(core.displayName(n)).toBe(c1.displayName(n));
      expect(core.inferBranch(n)).toEqual(c1.inferBranch(n));
    }
    for (const n of ['Mercado Exemplo', 'Café & Pão', '']) expect(core.searchUrl(n)).toBe(c1.searchUrl(n));
    expect(core.GENERIC_KEYS).toEqual(c1.GENERIC_KEYS);
    expect(core.MOTIVOS).toEqual(c1.MOTIVOS);
  });
  it('applyDecisions', () => {
    const keys = c1.merchantGroups(v, true).map((g: { key: string }) => g.key);
    expect(keys.length).toBeGreaterThan(3);
    const decisions = keys.slice(0, 12).map((key: string, i: number) => ({
      key,
      category: r.pick(['Mercado', 'Outros', 'Lazer', '', 'Sem categoria']),
      need: r.pick(['essential', 'flexible', '', undefined]),
      label: r.pick([undefined, 'Café ', '']),
      confirm: i % 3 !== 0,
      motivo: r.pick([undefined, '', 'pessoa', 'xx']),
    }));
    decisions.push(
      { key: 'sem-descricao', category: 'Outros', confirm: true },
      { key: 'hipay', category: 'Mercado', confirm: true },
      { key: 'nao-existe', category: 'Mercado', confirm: true },
    );
    const a = c1.applyDecisions(v, decisions);
    const b = core.applyDecisions(c as never, decisions as never);
    expect(a.updates.length).toBeGreaterThan(0);
    same(a, b);
    const canon = (x: string) => x.toUpperCase();
    same(c1.applyDecisions(v, decisions, canon), core.applyDecisions(c as never, decisions as never, canon));
  });
  it('applyLabels', () => {
    const confirmed = c.map((e, i) => ({ ...e, auto: i % 4 === 0 ? true : undefined }));
    const confirmedV = v.map((e, i) => ({ ...e, auto: i % 4 === 0 ? true : undefined }));
    const keys = c1.merchantGroups(v, false).map((g: { key: string }) => g.key);
    const decisions = [
      ...keys.slice(0, 8).map((key: string) => ({ key, label: r.pick(['Café', '', 'Almoço']) })),
      { id: 'e3', label: 'Um só' },
      { key: 'x' },
      { key: 'nao-existe', label: 'a' },
    ];
    const rules = new Map([
      [keys[0], { id: keys[0], category: 'Mercado', need: 'essential', tag: 'Velho' }],
      [keys[1], { id: keys[1], skip: true }],
    ]);
    same(
      c1.applyLabels(confirmedV, decisions, rules),
      core.applyLabels(confirmed as never, decisions as never, rules as never),
    );
    same(c1.applyLabels(confirmedV, decisions), core.applyLabels(confirmed as never, decisions as never));
  });
});
