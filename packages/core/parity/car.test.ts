import { describe, expect, it } from 'vitest';
import * as core from '../src/car/index.js';
import { norm, toCoreShape } from './adapt.js';
import { pad, Rng } from './gen.js';
import { loadV1 } from './v1.js';

const c1 = await loadV1('car-core');
const p1 = await loadV1('fuel-price');
const t1 = await loadV1('via-verde');

const cents = (euros: number) => Math.round(euros * 100);
const same = (a: unknown, b: unknown, extra: string[] = [], rename: Record<string, string> = {}) =>
  expect(norm(b)).toEqual(toCoreShape(a, extra, rename));

type Fuel = { id: string; date: string; odometer: number; liters: number; cents: number; full: boolean };

function genFuels(r: Rng, n: number): Fuel[] {
  let odo = 10000;
  const out: Fuel[] = [];
  for (let i = 0; i < n; i++) {
    odo += r.int(150, 900);
    out.push({
      id: `f${i}`,
      date: `${2024 + Math.floor(i / 20)}-${pad((i % 12) + 1)}-${pad(r.int(1, 28))}`,
      odometer: odo,
      liters: r.int(100, 450) / 10,
      cents: r.int(1500, 9000),
      full: r.chance(0.7),
    });
  }
  return out;
}
const fuelsV1 = (fs: Fuel[]) =>
  fs.map((f) => ({
    id: f.id,
    date: f.date,
    odometer: f.odometer,
    liters: f.liters,
    total: f.cents / 100,
    full: f.full,
  }));
const fuelsCore = (fs: Fuel[]) =>
  fs.map((f) => ({
    id: f.id,
    date: f.date,
    odometer: f.odometer,
    liters: f.liters,
    totalCents: f.cents,
    full: f.full,
  }));

describe('car-core', () => {
  it('fuelRecord over mixed valid and invalid inputs', () => {
    const r = new Rng(21);
    for (let i = 0; i < 300; i++) {
      const raw = {
        id: `x${i}`,
        date: r.chance(0.9) ? `2025-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}` : 'ontem',
        odometer: r.pick(['12345', '12345,5', '-4', '', 'abc', 15000]),
        liters: r.pick(['40,5', '0', '1000', '35.25', 'x', 20]),
        total: r.pick(['60,45', '0', '100000', '72', '12,5', 31.4]),
        fuelLevel: r.pick(['', '100', '55', '101', '-1', 'x']),
        full: r.pick([true, false, undefined]),
        station: ' Posto Exemplo  ',
        note: 'nota',
      };
      const a = c1.fuelRecord(raw);
      const b = core.fuelRecord(raw);
      expect(b.ok).toBe(a.ok);
      if (a.ok && b.ok) {
        const { pricePerL, ...rest } = a.rec;
        const { priceMilli, ...core1 } = b.rec;
        same(rest, core1, ['total']);
        expect(Math.abs(priceMilli - Math.round(pricePerL * 1000))).toBeLessThanOrEqual(1);
      } else if (!a.ok && !b.ok) expect(b.error).toBe(a.error);
    }
  });
  // v1 pricePerL is a float (0.32249999999999995 -> 322); core rounds the exact half up (323).
  it.fails('fuelRecord priceMilli on an exact half-milli: liters 56, total 18.06', () => {
    const raw = { date: '2025-01-01', odometer: 1, liters: '56', total: '18.06' };
    const a = c1.fuelRecord(raw);
    const b = core.fuelRecord(raw);
    expect(b.ok && b.rec.priceMilli).toBe(Math.round(a.rec.pricePerL * 1000));
  });
  it('consumption, summary, monthlySpend', () => {
    const fs = genFuels(new Rng(23), 120);
    const services = fs
      .filter((_, i) => i % 9 === 0)
      .map((f) => ({ date: f.date, odometer: f.odometer + 3, kind: 'Revisão', cost: 120.5, costCents: 12050 }));
    const sV1 = services.map(({ costCents, ...s }) => s);
    const sCore = services.map(({ cost, ...s }) => s);
    const a = c1.consumption(fuelsV1(fs));
    const b = core.consumption(fuelsCore(fs));
    expect(a.length).toBeGreaterThan(10);
    expect(b.length).toBe(a.length);
    a.forEach((x: Record<string, number>, i: number) => {
      const y = b[i] as unknown as Record<string, number>;
      expect(y.costCents).toBe(cents(x.cost as number));
      expect(y.costPerKmCents).toBeCloseTo((x.costPerKm as number) * 100, 6);
      for (const k of ['id', 'date', 'odometer', 'km', 'litres', 'kmPerL', 'lPer100']) expect(y[k]).toBe(x[k]);
    });
    const sa = c1.summary(fuelsV1(fs), sV1, [{ odometer: 99999 }]);
    const sb = core.summary(fuelsCore(fs), sCore, [{ odometer: 99999 }]);
    expect(sb.spentCents).toBe(cents(sa.spent));
    expect(sb.avgCostPerKmCents).toBeCloseTo(sa.avgCostPerKm * 100, 6);
    expect(sb.avgPriceMilli).toBe(Math.round(sa.avgPricePerL * 1000));
    for (const k of ['count', 'litres', 'lastOdo', 'avgKmPerL', 'avgLPer100', 'lastKmPerL'] as const)
      expect(sb[k]).toBe(sa[k]);
    expect(core.summary([]).avgKmPerL).toBe(c1.summary([]).avgKmPerL);
    same(c1.monthlySpend(fuelsV1(fs), sV1), core.monthlySpend(fuelsCore(fs), sCore));
  });
  it('reminders', () => {
    const r = new Rng(24);
    const kinds = ['Revisão', 'Pneus', 'Seguro', 'Inspeção', 'revisão'];
    const services = Array.from({ length: 40 }, (_, i) => ({
      date: `${2023 + (i % 3)}-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`,
      kind: r.pick(kinds),
      ...(r.chance(0.7) && { nextKm: r.int(10000, 30000) }),
      ...(r.chance(0.6) && { nextDate: `2026-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}` }),
    }));
    for (const [odo, today] of [
      [12000, '2026-06-15'],
      [28000, '2026-12-01'],
      [500, '2025-01-01'],
    ] as const)
      expect(core.reminders(services, odo, today)).toEqual(c1.reminders(services, odo, today));
  });
  it('serviceRecord and statusRecord', () => {
    const r = new Rng(25);
    for (let i = 0; i < 200; i++) {
      const s = {
        id: `s${i}`,
        date: r.chance(0.9) ? '2025-03-04' : 'x',
        odometer: r.pick(['1000', '', '-5', 'abc', '2500,5']),
        kind: r.pick(['Revisão', '', ' Pneus ']),
        cost: r.pick(['120,5', '', '-1', 99]),
        nextKm: r.pick(['', '20000', 'x']),
        nextDate: r.pick(['', '2027-01-01', 'amanhã']),
        note: 'n',
      };
      const a = c1.serviceRecord(s);
      const b = core.serviceRecord(s);
      expect(b.ok).toBe(a.ok);
      if (a.ok && b.ok) same(a.rec, b.rec, ['cost']);
      const st = {
        id: 'a',
        date: s.date,
        odometer: s.odometer,
        fuelLevel: r.pick(['', '50', '101']),
        dashRange: r.pick(['', '400', '9999']),
        dashAvg: r.pick(['', '5,6', '0']),
        note: 'x',
      };
      const sa = c1.statusRecord(st);
      const sb = core.statusRecord(st);
      expect(sb.ok).toBe(sa.ok);
      if (sa.ok && sb.ok) expect(sb.rec).toEqual(sa.rec);
    }
  });
  it('odoPoints, monthlyKm, kmPerDay, litersFromLevel', () => {
    const fs = genFuels(new Rng(26), 80);
    const services = fs.filter((_, i) => i % 7 === 0).map((f) => ({ date: f.date, odometer: f.odometer + 10 }));
    const statuses = fs.filter((_, i) => i % 11 === 0).map((f) => ({ date: f.date, odometer: f.odometer + 5 }));
    const pa = c1.odoPoints(fuelsV1(fs), services, statuses);
    const pb = core.odoPoints(fuelsCore(fs), services, statuses);
    expect(pb).toEqual(pa);
    expect(core.monthlyKm(pb)).toEqual(c1.monthlyKm(pa));
    expect(core.kmPerDay(pb)).toBe(c1.kmPerDay(pa));
    expect(core.monthlyKm(pb.slice(0, 1))).toEqual(c1.monthlyKm(pa.slice(0, 1)));
    for (const p of [0, 12.4, 55, 100, Number.NaN]) expect(core.litersFromLevel(p)).toBe(c1.litersFromLevel(p));
  });
  // v1 num() only swaps the comma ("1.234,5" -> NaN, error odometer); core parseNum drops the thousands dot and accepts it.
  it.fails('fuelRecord accepts a thousands separator in v1 too ("1.234,5")', () => {
    const raw = { date: '2025-01-01', odometer: '1.234,5', liters: '10', total: '10' };
    expect(core.fuelRecord(raw).ok).toBe(c1.fuelRecord(raw).ok);
  });
});

describe('fuel-price', () => {
  it('parseStationPrice, parseStations, searchStations, priceRecord, previousPrices', () => {
    const r = new Rng(31);
    for (let i = 0; i < 100; i++) {
      const price = `${r.int(1, 2)},${pad(r.int(0, 999), 3)} €/litro`;
      const json = {
        resultado: {
          Nome: ' Posto Exemplo ',
          Combustiveis: [
            { TipoCombustivel: 'Gasóleo especial', Preco: '2,100 €/litro' },
            { TipoCombustivel: 'Gasóleo simples', Preco: price, DataAtualizacao: '2030-01-10 08:00' },
          ],
        },
      };
      const a = p1.parseStationPrice(json);
      const b = core.parseStationPrice(json);
      expect(b?.priceMilli).toBe(Math.round(a.price * 1000));
      expect([b?.name, b?.updated]).toEqual([a.name, a.updated]);
    }
    expect(core.parseStationPrice(null)).toBe(p1.parseStationPrice(null));
    expect(core.parseStationPrice({ resultado: { Combustiveis: [] } })).toBe(
      p1.parseStationPrice({ resultado: { Combustiveis: [] } }),
    );
    const raw = (Id: number) => ({ Id, Nome: ` Posto Exemplo ${Id}`, Marca: 'MARCA', Municipio: 'Vila Éxemplo' });
    const j = { resultado: [raw(1), raw(2), raw(2), raw(3)] };
    expect(core.parseStations(j)).toEqual(p1.parseStations(j));
    for (const q of ['exemplo 2', '', 'vila exemplo', 'nada'])
      expect(core.searchStations(core.parseStations(j), q)).toEqual(p1.searchStations(p1.parseStations(j), q));
    expect(core.stationUrl('12')).toBe(p1.stationUrl('12'));
    expect(core.LIST_URL).toBe(p1.LIST_URL);
    const recs = [1.91, 1.95, 1.9, 1.93, 1.95].map(
      (p, i) => [p, `2030-01-${pad([25, 15, 1, 22, 8][i] as number)}`] as const,
    );
    const v1recs = recs.map(([price, updated]) => p1.priceRecord(1, { price, updated }));
    const crecs = recs.map(([price, updated]) =>
      core.priceRecord(1, { priceMilli: Math.round(price * 1000), updated }),
    );
    const pa = p1.previousPrices(v1recs, 1, '2030-01-25');
    const pb = core.previousPrices(crecs, 1, '2030-01-25');
    expect(pb.map((x) => [x.date, x.change])).toEqual(
      pa.map((x: { date: string; change: number | null }) => [
        x.date,
        x.change === null ? null : Math.round(x.change * 1000),
      ]),
    );
  });
});

const HEAD =
  'IDENTIFICADOR;MATRÍCULA;REFERÊNCIA MB;DATA ENTRADA;HORA ENTRADA;ENTRADA;DATA SAÍDA;HORA SAÍDA;SAÍDA;VALOR;VALOR DESCONTO;TAXA IVA;OPERADOR;SERVIÇO;DATA PAGAMENTO;CARTAO N.º;';

function genCsv(r: Rng, n: number): string {
  const rows: string[] = [];
  const services = [
    'Portagens',
    'Estacionamento em Parques',
    'Estacionamento de Rua Mobilidade',
    '31',
    'Transacção Via Verde',
    'Outro',
  ];
  for (let i = 0; i < n; i++) {
    const d = `2024-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`;
    const dd = d.split('-').reverse().join('-');
    const val = `${r.int(0, 20)},${pad(r.int(0, 99))}`;
    const kind = r.int(0, 3);
    const sv = r.pick(services);
    const op = sv.startsWith('Transac') ? 'VIA VERDE PORTUGAL (VV)' : 'Op (B1)';
    const h1 = `${pad(r.int(0, 22))}:${pad(r.int(0, 59))}`;
    const h2 = `${pad(r.int(0, 23))}:${pad(r.int(0, 59))}`;
    if (kind === 0)
      rows.push(`1;AA;1;${d};${h1};Praça ${i % 5};${d};${h2};Saída ${i % 4};${val};0,00;23;${op};${sv};${dd};1;`);
    else if (kind === 1) rows.push(`1;AA;1;;;;${d};${h2};Pórtico ${i % 3};${val};0,10;23;${op};${sv};${dd};1;`);
    else if (kind === 2) rows.push(`1;AA;1;--;;;--;${h2};Pórtico Sem Data;${val};0,00;23;${op};${sv};${dd};1;`);
    else rows.push(`1;AA;1;${dd};${h1};PQ Ex ${i % 3};${dd};${h2};;${val};0,00;23;${op};${sv};${dd};1;`);
  }
  rows.push('1;AA;1;;;;;;;abc;0;23;Op;Portagens;;1;');
  return `DOCUMENTO N.º;000000001\n\n${HEAD}\n${rows.join('\n')}\n`;
}

describe('via-verde', () => {
  const csv = genCsv(new Rng(41), 300);
  const a = t1.parseCsv(csv);
  const b = core.parseCsv(csv);
  it('parseCsv (rows, ids, skipped) over 300 generated lines', () => {
    expect(a.rows.length).toBeGreaterThan(250);
    expect(b.skipped).toEqual(a.skipped);
    same(a.rows, b.rows, ['amount', 'discount']);
    expect(core.parseCsv('nada')).toEqual(t1.parseCsv('nada'));
  });
  it('isoDate, kindOf, minutes, placeOf, KIND_LABEL', () => {
    for (const s of ['13-01-2024', '2024-01-13', '--', '', 'x']) expect(core.isoDate(s)).toBe(t1.isoDate(s));
    for (const [s, o] of [
      ['Portagens', ''],
      ['31', ''],
      ['Estacionamento em Parques', ''],
      ['Transacção Via Verde', 'VIA VERDE PORTUGAL (VV)'],
      ['x', ''],
    ] as const)
      expect(core.kindOf(s, o)).toBe(t1.kindOf(s, o));
    a.rows.forEach((x: Record<string, unknown>, i: number) => {
      const y = b.rows[i] as unknown as Record<string, unknown>;
      expect(core.minutes(y as never)).toBe(t1.minutes(x));
      expect(core.placeOf(y as never)).toBe(t1.placeOf(x));
    });
    expect(core.KIND_LABEL).toEqual(t1.KIND_LABEL);
  });
  it('tollId with several amounts', () => {
    const r = new Rng(42);
    for (let i = 0; i < 200; i++) {
      const amt = r.int(0, 5000) / 100;
      expect(core.tollId('2024-03-01', '10:15', 'Praça Á', 'Saída', cents(amt))).toBe(
        t1.tollId('2024-03-01', '10:15', 'Praça Á', 'Saída', amt),
      );
    }
  });
  it('summarize', () => {
    const kinds = ['toll', 'parking', 'street', 'fee', 'other'];
    same(
      t1.summarize(a.rows),
      core.summarize(b.rows),
      ['amount', 'discount', ...kinds],
      Object.fromEntries(kinds.map((k) => [k, k])),
    );
  });
});
