import { describe, expect, it } from 'vitest';
import * as core from '../src/card/index.js';
import { diffsBeyond, norm, toCoreShape } from './adapt.js';
import { genCardText, Rng } from './gen.js';
import { loadV1 } from './v1.js';

const m1 = await loadV1('card-month');
const f1 = await loadV1('card-forecast');

const CARD_KEYS = [
  'skippedByRule',
  'refunded',
  'charges',
  'limit',
  'totalDue',
  'minDue',
  'prevBalance',
  'credits',
  'debits',
  'balance',
  'capital',
  'interest',
  'stamp',
  'fees',
  'total',
  'percent',
  'fractioned',
  'debt',
  'installment',
  'tan',
  'optionPct',
];
const CARD_RENAME = {
  tan: 'tanBp',
  optionPct: 'optionPctBp',
  refunded: 'refunded',
  skippedByRule: 'skippedByRuleCents',
};
const SAME = ['creditsFromLines', 'debitsFromLines', 'paymentsFromLines'];
const sameName = Object.fromEntries(SAME.map((k) => [k, k]));

// Deliberate shape changes in the core port, applied to the v1 side: v1 writes ck:'' on records that are not
// card charges (core omits the field), and debtDetail and next keep unsuffixed names for their direct cents values in core.
function fix(v: unknown, inDebt = false): unknown {
  if (Array.isArray(v)) return v.map((x) => fix(x));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k0, x] of Object.entries(v as Record<string, unknown>)) {
      if (k0 === 'ck' && x === '') continue;
      const k = inDebt && (x === null || typeof x !== 'object') ? k0.replace(/Cents$/, '') : k0;
      out[k] = fix(x, k0 === 'debtDetail' || k0 === 'next');
    }
    return out;
  }
  return v;
}
const same = (a: unknown, b: unknown, extra: string[] = [], rename: Record<string, string> = {}) =>
  expect(norm(b)).toEqual(
    fix(toCoreShape(a, [...CARD_KEYS, ...SAME, ...extra], { ...CARD_RENAME, ...sameName, ...rename })),
  );

const texts = Array.from({ length: 24 }, (_, i) =>
  genCardText(new Rng(100 + i), 2030, (i % 12) + 1, i % 3 === 0 ? 'new' : 'old'),
);
const v1s = texts.map((t) => m1.parseCardText(t)[0]);
const cs = texts.map((t) => core.parseCardText(t)[0] as core.CardStatement);

describe('card-month', () => {
  it('parseCardText: 24 generated statements (old and new layout)', () => {
    expect(v1s.every(Boolean)).toBe(true);
    texts.forEach((t, i) => {
      const a = m1.parseCardText(t);
      const b = core.parseCardText(t);
      expect(b.length).toBe(a.length);
      same(a[0], b[0]);
      void i;
    });
    const two = `${texts[0]}${texts[1]}`;
    expect(core.parseCardText(two).length).toBe(m1.parseCardText(two).length);
  });
  it('kindOf, isCreditDesc, constants', () => {
    const ds = [
      'COMPRA 1 X',
      'DEBITO JUROS',
      'JUROS PAG FRACIONADO',
      'IMPOSTO DO SELO - JUROS',
      'TAXAS POSTOS COMBUSTIVEL',
      'PAGAMENTO CARTAO DE CREDITO',
      'LIMITE EXCEDIDO NO CARTAO DE CREDITO',
      'CRED. 7565 LOJA',
      'CASHBACK CAMPANHA X',
      'PAG.IGCP -123',
      '>PAGAMENTO CARTAO X',
    ];
    for (const d of ds) {
      expect(core.kindOf(d)).toBe(m1.kindOf(d));
      expect(core.isCreditDesc(d)).toBe(m1.isCreditDesc(d));
    }
    expect(core.CARD_CATEGORY).toBe(m1.CARD_CATEGORY);
    expect(core.CARD_LABELS).toEqual(m1.CARD_LABELS);
    expect(core.CARD_PAYMENT_KEYS).toEqual(m1.CARD_PAYMENT_KEYS);
  });
  it('checkStatement', () => {
    for (let i = 0; i < cs.length; i++) {
      same(m1.checkStatement(v1s[i]), core.checkStatement(cs[i] as core.CardStatement));
      const lost = { ...v1s[i], lines: v1s[i].lines.slice(0, 2) };
      const lostC = { ...(cs[i] as core.CardStatement), lines: (cs[i] as core.CardStatement).lines.slice(0, 2) };
      same(m1.checkStatement(lost), core.checkStatement(lostC));
      same(
        m1.checkStatement({ ...v1s[i], balance: v1s[i].balance + 0.05 }),
        core.checkStatement({
          ...(cs[i] as core.CardStatement),
          balanceCents: ((cs[i] as core.CardStatement).balanceCents ?? 0) + 5,
        }),
      );
    }
  });
  it('lineRecords and statementRecord', () => {
    for (let i = 0; i < cs.length; i++) {
      same(m1.lineRecords(v1s[i]), core.lineRecords(cs[i] as core.CardStatement));
      const sa = m1.statementRecord(v1s[i], { file: 'x.pdf', status: 'arquivado' });
      const sb = core.statementRecord(cs[i] as core.CardStatement, { file: 'x.pdf', status: 'arquivado' });
      const { updatedAt: ua, ...saRest } = sa;
      const { updatedAt: ub, ...sbRest } = sb;
      expect(typeof ub).toBe(typeof ua);
      same(saRest, sbRest);
    }
  });
  it('cardEntries and buildCardRecords', () => {
    for (let i = 0; i < cs.length; i++) {
      const la = m1.lineRecords(v1s[i]);
      const lb = core.lineRecords(cs[i] as core.CardStatement);
      const ea = m1.cardEntries(la);
      const eb = core.cardEntries(lb);
      same(ea, eb);
      same(m1.buildCardRecords(ea.entries), core.buildCardRecords(eb.entries, new Set(), new Map()));
      const first = m1.buildCardRecords(ea.entries).records;
      const key = first.find((x: { ck?: string }) => !x.ck)?.key;
      const learned = new Map([[key, { category: 'Mercado', need: 'essential', tag: 'Supermercado' }]]);
      const ids = new Set([first[0]?.id]);
      same(m1.buildCardRecords(ea.entries, ids, learned), core.buildCardRecords(eb.entries, ids, learned as never));
      same(
        m1.buildCardRecords(ea.entries, new Set(), new Map([[key, { skip: true }]])),
        core.buildCardRecords(eb.entries, new Set(), new Map([[key, { skip: true }]])),
      );
    }
    const L = [
      { date: '2030-05-01', desc: 'COMPRA 1 LOJA EXEMPLO', amount: 12, kind: 'purchase' },
      { date: '2030-05-05', desc: 'CRED. 1 LOJA EXEMPLO', amount: 5, kind: 'refund', credit: true },
      { date: '2030-05-06', desc: 'CASHBACK CAMPANHA', amount: 2, kind: 'refund', credit: true },
    ];
    same(
      m1.cardEntries(L),
      core.cardEntries(L.map(({ amount, ...l }) => ({ ...l, amountCents: amount * 100 })) as never),
    );
  });
  it('linkPayments (card lines x bank lines) and isCardPaymentBank', () => {
    const r = new Rng(7);
    const cardV1 = Array.from({ length: 12 }, (_, i) => ({
      id: `k${i}`,
      kind: 'payment',
      amount: r.int(1, 5) * 10,
      valueDate: `2030-03-${String(r.int(1, 12)).padStart(2, '0')}`,
      stmt: '2030-03',
    }));
    const bankV1 = Array.from({ length: 16 }, (_, i) => ({
      id: `b${i}`,
      account: r.pick(['SIMPLES', 'SIMPLES', 'POUP']),
      amount: -r.int(1, 5) * 10,
      date: `2030-03-${String(r.int(1, 15)).padStart(2, '0')}`,
      desc: r.pick([
        'VIS PAGAMENTO CARTAO DE CREDITO',
        'VIS PAGAMENTO CARTAO CREDITO',
        'VIS LIMITE EXCEDIDO NO CARTAO DE CREDITO',
        'COMPRA MERCADO',
      ]),
      seq: i,
    }));
    const a = m1.linkPayments(cardV1, bankV1);
    const b = core.linkPayments(
      cardV1.map(({ amount, ...c }) => ({ ...c, amountCents: amount * 100 })) as never,
      bankV1.map(({ amount, ...c }) => ({ ...c, amountCents: amount * 100 })) as never,
    );
    expect(a.pairs.length).toBeGreaterThan(0);
    same(a, b);
    for (const l of bankV1)
      expect(core.isCardPaymentBank({ desc: l.desc, amountCents: l.amount * 100 })).toBe(m1.isCardPaymentBank(l));
  });
  it('cardReport and impliedTan', () => {
    for (let i = 0; i < cs.length; i++) {
      const la = m1.lineRecords(v1s[i]);
      const lb = core.lineRecords(cs[i] as core.CardStatement);
      const recA = m1.buildCardRecords(m1.cardEntries(la).entries).records;
      const recB = core.buildCardRecords(core.cardEntries(lb).entries, new Set(), new Map()).records;
      const linkA = m1.linkPayments(la, [
        {
          id: 'b1',
          account: 'SIMPLES',
          amount: -30,
          date: '2030-03-11',
          desc: 'VIS PAGAMENTO CARTAO DE CREDITO',
          seq: 1,
        },
      ]);
      const linkB = core.linkPayments(lb, [
        {
          id: 'b1',
          account: 'SIMPLES',
          amountCents: -3000,
          date: '2030-03-11',
          desc: 'VIS PAGAMENTO CARTAO DE CREDITO',
          seq: 1,
        } as never,
      ]);
      same(
        m1.cardReport(v1s[i], la, recA, linkA),
        core.cardReport(cs[i] as core.CardStatement, lb, recB, linkB, new Set()),
        ['expected', 'avg'],
      );
      const ia = m1.impliedTan(v1s[i], la);
      const ib = core.impliedTan(cs[i] as core.CardStatement, lb);
      if (ia === null) expect(ib).toBeNull();
      else {
        expect(ib?.ratePct).toBeCloseTo(ia.rate, 9);
        expect(ib?.days).toBe(ia.days);
        expect(ib?.interestCents).toBe(Math.round(ia.interest * 100));
        expect(ib?.avgCents).toBeCloseTo(ia.avg * 100, 6);
      }
    }
  });
});

describe('card-forecast', () => {
  const stm = (i: number) => ({ v1: v1s[i], core: cs[i] as core.CardStatement });
  it('installment and stampRatio', () => {
    const r = new Rng(9);
    for (let i = 0; i < 500; i++) {
      const bal = r.int(100, 900000);
      const pct = r.pick([5, 10, 15, 20]);
      for (const mode of ['percent', 'min'] as const)
        expect(
          Math.abs(core.installment(bal, pct * 100, mode) - Math.round(f1.installment(bal / 100, pct, mode) * 100)),
        ).toBeLessThanOrEqual(1);
    }
    const ch = Array.from({ length: 10 }, () => ({
      stmt: 'x',
      interest: r.int(0, 3000) / 100,
      stamp: r.int(0, 400) / 100,
    }));
    expect(
      core.stampRatio(
        ch.map((c) => ({ interestCents: Math.round(c.interest * 100), stampCents: Math.round(c.stamp * 100) })),
      ),
    ).toBeCloseTo(f1.stampRatio(ch), 9);
    expect(core.stampRatio([])).toBe(f1.stampRatio([]));
    expect(core.FLOOR).toBe(f1.FLOOR * 100);
    expect(core.STAMP_RATIO).toBe(f1.STAMP_RATIO);
    expect(core.MODES).toEqual(f1.MODES);
    expect(core.monthsBetween('2030-01', '2031-03')).toBe(f1.monthsBetween('2030-01', '2031-03'));
  });
  // v1 rounds 3972.90 * 15 / 100 = 595.935 in float euros to 595.93; core rounds the exact 59593.5 cents up to 59594.
  it.fails('installment on an exact half cent: balance 3972.90, 15%', () => {
    expect(core.installment(397290, 1500)).toBe(Math.round(f1.installment(3972.9, 15) * 100));
  });
  // v1 float euros vs core integer cents: the half-cent installment above shifts later rows; bulk compare allows 25 cents (480-month capped runs accumulate it).
  it.fails('simulate on an exact half-cent installment: balance 3972.90, 15%, first payment', () => {
    const st = { stmt: '2030-01', balance: 3972.9, optionPct: 15, tan: 16, payDate: '2030-02-11' };
    const a = f1.simulate(st);
    const b = core.simulate({
      stmt: '2030-01',
      balanceCents: 397290,
      optionPctBp: 1500,
      tanBp: 1600,
      payDate: '2030-02-11',
    });
    expect(b?.rows[0]?.paymentCents).toBe(Math.round(a.rows[0].payment * 100));
  });
  it('simulate: percent and min modes, with plans', () => {
    const opts = [
      {},
      { mode: 'min' },
      { extra: 50, special: 200 },
      { mode: 'min', extra: 20, purchases: 100 },
      { stamp: 0.1, maxMonths: 24 },
    ];
    let withRows = 0;
    for (let i = 0; i < cs.length; i++) {
      const { v1, core: c } = stm(i);
      for (const o of opts) {
        const a = f1.simulate(v1, o);
        const co = { ...o } as Record<string, unknown>;
        for (const k of ['extra', 'special', 'purchases']) if (k in co) co[`${k}Cents`] = (co[k] as number) * 100;
        for (const k of ['extra', 'special', 'purchases']) delete co[k];
        const b = core.simulate(c as never, co as never);
        if (a === null) expect(b).toBeNull();
        else {
          withRows++;
          expect(
            diffsBeyond(
              norm(b),
              fix(
                toCoreShape(
                  a,
                  [
                    ...CARD_KEYS,
                    ...SAME,
                    'payment',
                    'auto',
                    'extra',
                    'balanceAfter',
                    'totalPaid',
                    'futureCharges',
                    'bought',
                  ],
                  CARD_RENAME,
                ),
              ),
              25,
            ),
          ).toEqual([]);
        }
      }
    }
    expect(withRows).toBeGreaterThan(50);
  });
  it('paidMode and compare', () => {
    expect(core.paidMode(cs as never)).toBe(f1.paidMode(v1s));
    for (let k = 2; k < cs.length; k += 3)
      expect(core.paidMode(cs.slice(0, k) as never)).toBe(f1.paidMode(v1s.slice(0, k)));
    const sa = [...v1s].sort((a, b) => a.stmt.localeCompare(b.stmt));
    const detailV1 = Object.fromEntries(sa.map((s, i) => [s.stmt, { purchases: 100 + i, charges: 10 + i }]));
    const detailC = Object.fromEntries(
      sa.map((s, i) => [s.stmt, { purchasesCents: (100 + i) * 100, chargesCents: (10 + i) * 100 }]),
    );
    for (const mode of ['percent', 'min'] as const)
      expect(
        diffsBeyond(
          norm(core.compare(cs as never, { mode, detail: detailC })),
          fix(
            toCoreShape(
              f1.compare(v1s, { mode, detail: detailV1 }),
              [...CARD_KEYS, ...SAME, 'purchases', 'charges', 'parcela', 'parcelaDelta', 'net'],
              { ...CARD_RENAME, parcela: 'parcelaCents', parcelaDelta: 'parcelaDeltaCents', net: 'netCents' },
            ),
          ),
          25,
        ),
      ).toEqual([]);
  });
});
