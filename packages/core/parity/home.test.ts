import { describe, expect, it } from 'vitest';
import * as core from '../src/home/index.js';
import { norm, toCoreShape } from './adapt.js';
import { genExpenses, pad, Rng } from './gen.js';
import { loadV1 } from './v1.js';

const h1 = await loadV1('home-core');
const w1 = await loadV1('home-view');

const same = (a: unknown, b: unknown, extra: string[] = []) =>
  expect(norm(b)).toEqual(toCoreShape(a, extra, { total: 'totalCents' }));

const exps = genExpenses(new Rng(71), 500, '2024-01', '2026-12');
const v1e = exps.map((e) => ({ date: e.date, amount: e.cents / 100, source: e.source, auto: e.auto }));
const ce = exps.map((e) => ({ date: e.date, amountCents: e.cents, source: e.source, auto: e.auto }));
const services = [
  { date: '2025-05-01', odometer: 20000, kind: 'Revisão', nextKm: 30000, nextDate: '2026-12-20' },
  { date: '2025-06-01', odometer: 21000, kind: 'Pneus', nextKm: 21500 },
];
const fuels = [{ id: 'a', date: '2026-10-01', odometer: 31000, liters: 40, total: 60, full: true }];
const cfuels = [{ id: 'a', date: '2026-10-01', odometer: 31000, liters: 40, totalCents: 6000, full: true }];

describe('home-core', () => {
  it('homeSummary on months with expenses', () => {
    for (const today of ['2026-12-04', '2026-07-31', '2025-03-15', '2024-01-02']) {
      const a = h1.homeSummary({ expenses: v1e, fuels, services, statuses: [] }, today);
      const b = core.homeSummary({ expenses: ce, fuels: cfuels, services, statuses: [] }, today);
      const { fallback, ...rest } = b;
      expect(fallback).toBe(false);
      same(a, rest);
    }
  });
  it('homeSummary without any data', () => {
    same(h1.homeSummary({}, '2026-12-04'), { ...core.homeSummary({}, '2026-12-04'), fallback: undefined });
  });
  // I-04, decisão: com o mês atual vazio o core mostra o último mês de extrato (`fallback`); o v1 mostrava o mês zerado.
  it('homeSummary when the current month is empty: bank expense only in 2026-10, today 2026-12-04', () => {
    const e1 = [{ date: '2026-10-05', amount: 10, source: 'bank' }];
    const ec = [{ date: '2026-10-05', amountCents: 1000, source: 'bank' }];
    const a = h1.homeSummary({ expenses: e1 }, '2026-12-04');
    const b = core.homeSummary({ expenses: ec }, '2026-12-04');
    expect(b.fallback).toBe(true);
    expect(b.month).not.toBe(a.month);
  });
});

describe('home-view', () => {
  it('gaugeDash, daysShown, chartPoints, pendingReview', () => {
    for (const f of [-1, 0, 0.3333, 0.5, 1, 2, Number.NaN]) expect(core.gaugeDash(f)).toBe(w1.gaugeDash(f));
    for (const [m, t] of [
      ['2026-12', '2026-12-04'],
      ['2026-02', '2026-12-04'],
      ['2024-02', '2026-12-04'],
    ] as const)
      expect(core.daysShown(m, t)).toBe(w1.daysShown(m, t));
    const r = new Rng(72);
    for (let i = 0; i < 50; i++) {
      const values = Array.from({ length: r.int(0, 31) }, () => r.int(0, 50000));
      expect(core.chartPoints(values)).toEqual(w1.chartPoints(values));
      expect(core.chartPoints(values, 300, 80, 4)).toEqual(w1.chartPoints(values, 300, 80, 4));
    }
    expect(core.pendingReview(v1e as never)).toBe(w1.pendingReview(v1e));
    expect(core.GAUGE_LEN).toBe(w1.GAUGE_LEN);
    expect(core.TANK_L).toBe(w1.TANK_L);
  });
  it('dailyTotals (euros in v1, cents in core)', () => {
    for (const month of ['2025-03', '2026-12', '2024-02']) {
      const days = core.daysShown(month, '2026-12-04');
      const a = w1.dailyTotals(v1e, month, days);
      const b = core.dailyTotals(ce, month, days);
      expect(b).toEqual(a.map((x: number) => Math.round(x * 100)));
    }
  });
  it('lastTank', () => {
    const r = new Rng(73);
    const fs = Array.from({ length: 20 }, () => ({
      date: `2026-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`,
      fuelLevel: r.pick([undefined, 50, 100, 120, -1, 0]),
      dashRange: r.pick([undefined, 300]),
    }));
    const ss = Array.from({ length: 20 }, () => ({
      date: `2026-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`,
      fuelLevel: r.pick([undefined, 40, 80]),
      dashRange: r.pick([undefined, 250]),
    }));
    expect(core.lastTank(fs as never, ss as never)).toEqual(w1.lastTank(fs, ss));
    expect(core.lastTank([], [])).toEqual(w1.lastTank([], []));
  });
});
