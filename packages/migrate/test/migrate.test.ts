import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { migrations } from '../../db/src/migrations.js';
import { Ctx, estimateWrites, planSync, srcHash, type V1Record } from '../src/engine.js';
import { TRANSFORMS } from '../src/simple.js';

const db = () => {
  const d = new DatabaseSync(':memory:');
  d.exec('PRAGMA foreign_keys = ON');
  for (const m of migrations()) d.exec(m.sql);
  return d;
};

const T = 1767225600000;
const SAMPLES: Record<string, V1Record> = {
  'bank-lines': {
    id: 'b1',
    account: 'conta',
    accountNo: '0001',
    date: '2026-03-01',
    valueDate: '2026-03-01',
    desc: 'Compra Exemplo',
    amount: -12.5,
    balance: 100.25,
    seq: 1,
    stmt: '2026-03',
    file: 'x.csv',
    updatedAt: T,
  },
  'bank-months': { id: '2026-03', status: 'pendente', snapshot: { spent: 10 }, updatedAt: T },
  'expense-rules': {
    id: 'mercado exemplo',
    category: 'Mercado',
    need: 'essential',
    label: 'nota',
    tag: 'Mercado › Super',
    updatedAt: T,
  },
  income: {
    id: 'ib1',
    date: '2026-03-02',
    amount: 1000,
    kind: 'salary',
    key: 'empresa',
    ref: '2026-03',
    note: 'x',
    source: 'bank',
    updatedAt: T,
  },
  'car-fuel': {
    id: 'f1',
    date: '2026-03-03',
    odometer: 1000,
    liters: 40,
    total: 60,
    full: true,
    fuelLevel: 100,
    station: 'Posto Exemplo',
    note: '',
    pricePerL: 1.5,
    updatedAt: T,
  },
  'car-service': {
    id: 's1',
    date: '2026-03-04',
    odometer: 1000,
    kind: 'Revisão',
    cost: 120.5,
    nextKm: 2000,
    nextDate: '2027-03-04',
    note: '',
    updatedAt: T,
  },
  'car-status': {
    id: 'st1',
    date: '2026-03-05',
    odometer: 1100,
    fuelLevel: 50,
    dashRange: 400,
    dashAvg: 5.5,
    note: '',
    updatedAt: T,
  },
  'car-prices': { id: '123-2026-03-05', stationId: 123, date: '2026-03-05', price: 1.649, updatedAt: T },
  'car-tolls': {
    id: 'vv-1',
    date: '2026-03-06',
    time: '10:00',
    kind: 'toll',
    entry: 'A',
    exit: 'B',
    exitDate: '2026-03-06',
    exitTime: '10:30',
    amount: 3.4,
    discount: 0,
    vat: 0.64,
    operator: 'Op',
    payDate: '2026-04-01',
    month: '2026-03',
    single: true,
    updatedAt: T,
  },
  'health-members': {
    id: 'm1',
    name: 'Exemplo',
    kind: 'human',
    species: '',
    sex: '',
    birth: '1990-01-01',
    notes: '',
    updatedAt: T,
  },
  'health-measures': {
    id: 'm1-weight-2026-03-01',
    member: 'm1',
    metric: 'weight',
    value: 70.5,
    date: '2026-03-01',
    updatedAt: T,
  },
  'qr-merchants': { id: '123456789', name: 'Mercado Exemplo', category: 'Mercado', updatedAt: T },
  'qr-people': { id: '123456789', name: 'Pessoa Exemplo', updatedAt: T },
};

describe('simple transforms', () => {
  it('has a sample for every transform', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(Object.keys(TRANSFORMS).sort());
  });

  it('every sample loads into the D1 schema without issues', () => {
    const d = db();
    d.exec("INSERT INTO categories (name, sort) VALUES ('Mercado', 1)");
    const order = ['health-members', ...Object.keys(TRANSFORMS).filter((c) => c !== 'health-members')];
    for (const col of order) {
      const rec = SAMPLES[col] as V1Record;
      const ctx = new Ctx(col, rec.id);
      const outs = (TRANSFORMS[col] as NonNullable<(typeof TRANSFORMS)[string]>)(rec, ctx);
      expect(ctx.issues, col).toEqual([]);
      for (const { table, row } of outs) {
        const cols = Object.keys(row);
        d.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(
          ...Object.values(row),
        );
      }
    }
    expect(d.prepare('SELECT amount_cents c FROM bank_lines').get()?.c).toBe(-1250);
    expect(d.prepare('SELECT price_milli p FROM car_prices').get()?.p).toBe(1649);
    expect(d.prepare('SELECT month m FROM car_tolls').get()?.m).toBe('2026-03');
  });

  it('reports unmapped fields and rounding instead of dropping them silently', () => {
    const ctx = new Ctx('income', 'x');
    TRANSFORMS.income?.({ id: 'x', date: '2026-01-01', amount: 10.005, kind: 'weird', extra: 1 }, ctx);
    expect(ctx.issues.map((i) => i.kind).sort()).toEqual(['invalid', 'rounding', 'unmapped_field']);
  });

  it('flags a stored pricePerL that differs from the recomputed one', () => {
    const ctx = new Ctx('car-fuel', 'f');
    TRANSFORMS['car-fuel']?.({ id: 'f', date: '2026-01-01', odometer: 1, liters: 40, total: 60, pricePerL: 1.6 }, ctx);
    expect(ctx.issues.map((i) => i.kind)).toEqual(['rounding']);
  });
});

describe('engine', () => {
  it('hash ignores key order and updatedAt', () => {
    expect(srcHash({ id: 'a', x: 1, y: [1, { b: 2, a: 1 }], updatedAt: 1 })).toBe(
      srcHash({ y: [1, { a: 1, b: 2 }], x: 1, id: 'a', updatedAt: 2 }),
    );
    expect(srcHash({ id: 'a', x: 1 })).not.toBe(srcHash({ id: 'a', x: 2 }));
  });

  it('plans inserts, updates, removals; a second run plans nothing', () => {
    const items: V1Record[] = [
      { id: 'a', v: 1 },
      { id: 'b', v: 2 },
      { id: 'c', v: 3 },
    ];
    const mirror = [
      { legacyId: 'a', srcHash: srcHash({ id: 'a', v: 1 }) },
      { legacyId: 'b', srcHash: srcHash({ id: 'b', v: 99 }) },
      { legacyId: 'z', srcHash: 'h' },
    ];
    expect(planSync(items, mirror)).toEqual({ insert: ['c'], update: ['b'], remove: ['z'], same: 1 });
    const synced = items.map((r) => ({ legacyId: r.id, srcHash: srcHash(r) }));
    expect(planSync(items, synced)).toEqual({ insert: [], update: [], remove: [], same: 3 });
  });

  it('estimates writes with indexes and the mirror row', () => {
    expect(estimateWrites(100, 2)).toBe(400);
  });
});
