import { describe, expect, it } from 'vitest';
import { fromCents, toCents } from '../../src/base/index.js';
import {
  consumption,
  fuelRecord,
  kmPerDay,
  litersFromLevel,
  monthlyKm,
  monthlySpend,
  odoPoints,
  reminders,
  serviceRecord,
  statusRecord,
  summary,
  TANK_L,
} from '../../src/car/index.js';

const F = (date: string, odometer: number, liters: number, euros: number, full = true) => ({
  id: date + odometer,
  date,
  odometer,
  liters,
  totalCents: toCents(euros),
  full,
});

describe('car-core', () => {
  it('fuelRecord accepts a decimal comma', () => {
    const r = fuelRecord({ id: 'x', date: '2026-05-01', odometer: '12000', liters: '40,0', total: '70,5' });
    expect(r.ok && r.rec.totalCents).toBe(7050);
    expect(r.ok && r.rec.liters).toBe(40);
  });

  it('fuelRecord validates and computes price per litre in milli-euros', () => {
    const r = fuelRecord({ id: 'x', date: '2026-05-01', odometer: '12000', liters: '40,0', total: '70' });
    expect(r.ok).toBe(true);
    expect(r.ok && r.rec.priceMilli).toBe(1750);
    for (const bad of [
      { date: 'x' },
      { date: '2026-05-01', odometer: -1 },
      { date: '2026-05-01', odometer: 1, liters: 0 },
    ]) {
      expect(fuelRecord(bad).ok).toBe(false);
    }
    expect(fuelRecord({ date: '2026-05-01', odometer: 1, liters: 1, total: 100000 }).ok).toBe(false);
  });

  it('consumption: full to full', () => {
    const c = consumption([
      F('2026-01-01', 1000, 40, 70),
      F('2026-01-15', 1500, 30, 54),
      F('2026-02-01', 2100, 36, 65),
    ]);
    expect(c.length).toBe(2);
    expect(c[0]?.km).toBe(500);
    expect(Math.round((c[0]?.kmPerL ?? 0) * 100) / 100).toBe(16.67);
    expect(c[1]?.km).toBe(600);
    expect(c[1]?.litres).toBe(36);
    expect(c[1]?.costCents).toBe(6500);
  });

  it('consumption: partial fills in between are added to the next full', () => {
    const c = consumption([
      F('2026-01-01', 1000, 40, 70),
      F('2026-01-10', 1300, 10, 18, false),
      F('2026-01-20', 1600, 20, 36),
    ]);
    expect(c.length).toBe(1);
    expect(c[0]?.litres).toBe(30);
    expect(c[0]?.km).toBe(600);
    expect(c[0]?.lPer100).toBe(5);
    expect(c[0]?.costCents).toBe(5400);
  });

  it('consumption: input order does not matter, one fill gives none', () => {
    expect(consumption([F('2026-01-01', 1000, 40, 70)]).length).toBe(0);
    expect(consumption([F('2026-02-01', 2100, 36, 65), F('2026-01-01', 1000, 40, 70)]).length).toBe(1);
  });

  it('summary totals and averages', () => {
    const s = summary([F('2026-01-01', 1000, 40, 70), F('2026-01-15', 1500, 30, 54)]);
    expect(s.count).toBe(2);
    expect(s.spentCents).toBe(12400);
    expect(s.lastOdo).toBe(1500);
    expect(Math.round(fromCents(s.avgCostPerKmCents ?? 0) * 1000) / 1000).toBe(0.108);
    expect(s.avgPriceMilli).toBe(1771);
    expect(summary([]).avgKmPerL).toBeNull();
  });

  it('monthlySpend merges fuel and services', () => {
    const m = monthlySpend(
      [F('2026-01-01', 1, 1, 50), F('2026-01-20', 2, 1, 25), F('2026-02-03', 3, 1, 10)],
      [{ date: '2026-02-10', costCents: 10000 }],
    );
    expect(m).toEqual([
      { month: '2026-01', totalCents: 7500 },
      { month: '2026-02', totalCents: 11000 },
    ]);
  });

  it('reminders: newest record per kind, overdue first', () => {
    const sv = [
      { kind: 'Oil', date: '2025-01-01', nextKm: 10000 },
      { kind: 'oil', date: '2026-01-01', nextKm: 20000 },
      { kind: 'Inspection', date: '2025-06-01', nextDate: '2026-06-01' },
      { kind: 'Tyres', date: '2026-01-01', nextKm: 60000 },
      { kind: 'Wash', date: '2026-01-01' },
    ];
    const r = reminders(sv, 19500, '2026-07-01');
    expect(r.map((x) => [x.kind.toLowerCase(), x.state])).toEqual([
      ['inspection', 'overdue'],
      ['oil', 'soon'],
      ['tyres', 'ok'],
    ]);
    expect(r[1]?.kmLeft).toBe(500);
    expect(r[0]?.daysLeft).toBe(-30);
  });

  it('serviceRecord needs a kind and a date', () => {
    expect(serviceRecord({ date: '2026-01-01', kind: '' }).ok).toBe(false);
    const r = serviceRecord({ id: 'a', date: '2026-01-01', kind: 'Oil', cost: '80,5', nextKm: '', nextDate: '' });
    expect(r.ok && r.rec.costCents).toBe(8050);
    expect(r.ok && 'nextKm' in r.rec).toBe(false);
  });

  it('statusRecord: only date and km are required, bad optionals are dropped', () => {
    const r = statusRecord({
      id: 's',
      date: '2026-03-01',
      odometer: '12345',
      fuelLevel: '50',
      dashRange: '420',
      dashAvg: '6,5',
      note: ' ok ',
    });
    expect(r.ok && r.rec.fuelLevel).toBe(50);
    expect(r.ok && r.rec.dashAvg).toBe(6.5);
    expect(r.ok && r.rec.note).toBe('ok');
    const m = statusRecord({ id: 's', date: '2026-03-01', odometer: 1, fuelLevel: '150', dashRange: '', dashAvg: '0' });
    expect(m.ok && ('fuelLevel' in m.rec || 'dashRange' in m.rec || 'dashAvg' in m.rec)).toBe(false);
    expect(
      !statusRecord({ date: '2026-03-01' }).ok && (statusRecord({ date: '2026-03-01' }) as { error: string }).error,
    ).toBe('odometer');
    expect((statusRecord({ odometer: 1 }) as { error: string }).error).toBe('date');
  });

  it('summary: a status reading raises the odometer', () => {
    expect(summary([F('2026-01-01', 1000, 40, 70)], [], [{ odometer: 1800 }]).lastOdo).toBe(1800);
  });

  it('odoPoints merges sources, one point per date', () => {
    const p = odoPoints(
      [F('2026-01-10', 1000, 40, 70)],
      [
        { date: '2026-01-10', odometer: 1005 },
        { date: '2026-01-05', odometer: 0 },
      ],
      [{ date: '2026-01-20', odometer: 1300 }],
    );
    expect(p).toEqual([
      { date: '2026-01-10', odometer: 1005 },
      { date: '2026-01-20', odometer: 1300 },
    ]);
  });

  it('monthlyKm interpolates between readings and kmPerDay averages', () => {
    const p = [
      { date: '2026-01-21', odometer: 1000 },
      { date: '2026-02-10', odometer: 1400 },
    ];
    expect(monthlyKm(p)).toEqual([
      { month: '2026-01', km: 220 },
      { month: '2026-02', km: 180 },
    ]);
    expect(kmPerDay(p)).toBe(20);
    expect(kmPerDay(p.slice(0, 1))).toBeNull();
    expect(monthlyKm(p.slice(0, 1))).toEqual([]);
  });

  it('litersFromLevel estimates litres from the gauge percentage', () => {
    expect(TANK_L).toBe(45);
    expect(litersFromLevel(50)).toBe(23);
    expect(litersFromLevel(100)).toBe(45);
    expect(litersFromLevel(0)).toBe(0);
    expect(litersFromLevel(undefined)).toBeNull();
    expect(litersFromLevel(50, 60)).toBe(30);
  });

  it('fuelRecord: tank level decides full or partial', () => {
    const base = { id: 'x', date: '2026-05-01', odometer: '1', liters: '10', total: '15' };
    const at = (level: number) => {
      const r = fuelRecord({ ...base, fuelLevel: level });
      if (!r.ok) throw new Error(r.error);
      return r.rec;
    };
    expect(at(100).full).toBe(true);
    expect(at(60).full).toBe(false);
    expect(at(60).fuelLevel).toBe(60);
    const plain = fuelRecord(base);
    expect(plain.ok && 'fuelLevel' in plain.rec).toBe(false);
  });
});
