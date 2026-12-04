import { describe, expect, it } from 'vitest';
import * as core from '../src/health/index.js';
import { pad, Rng } from './gen.js';
import { loadV1 } from './v1.js';

const h1 = await loadV1('health-core');
const e1 = await loadV1('health-exams');

const strip = (v: unknown) => JSON.parse(JSON.stringify(v ?? null));

describe('health-core', () => {
  it('memberRecord and measureRecord over mixed inputs', () => {
    const r = new Rng(51);
    for (let i = 0; i < 300; i++) {
      const m = {
        id: `m${i}`,
        name: r.pick(['Bolinha', ' ', 'Ana Exemplo']),
        kind: r.pick(['pet', 'human', '??', undefined]),
        birth: r.pick(['2024-01-31', 'ontem', '', '1990-05-05']),
        species: r.pick(['gato', '', undefined]),
        sex: r.pick(['f', 'm', 'x', undefined]),
        notes: 'n',
      };
      expect(strip(core.memberRecord(m))).toEqual(strip(h1.memberRecord(m)));
      const ms = {
        member: r.pick(['m1', '']),
        metric: r.pick(['weight', 'height', 'mood']),
        value: r.pick(['4,6', '0', '900', '60.55', 'x', 70.123]),
        date: r.pick(['2026-01-02', 'hoje']),
      };
      expect(strip(core.measureRecord(ms))).toEqual(strip(h1.measureRecord(ms)));
    }
    expect(core.measureId('a', 'weight', '2026-01-01')).toBe(h1.measureId('a', 'weight', '2026-01-01'));
    expect(core.METRICS).toEqual(h1.METRICS);
  });
  it('series, latest', () => {
    const r = new Rng(52);
    const ms = Array.from({ length: 60 }, () => ({
      member: r.pick(['a', 'b']),
      metric: r.pick(['weight', 'height']),
      value: r.int(10, 900) / 10,
      date: `2026-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`,
    }));
    for (const member of ['a', 'b', 'z'])
      for (const metric of ['weight', 'height'] as const) {
        expect(core.series(ms as never, member, metric)).toEqual(h1.series(ms, member, metric));
        expect(core.latest(ms as never, member, metric)).toEqual(h1.latest(ms, member, metric));
      }
  });
  it('age and ageText across boundaries', () => {
    const r = new Rng(53);
    const dates = ['2020-03-10', '2024-02-29', '2030-01-01', '', '2025-12-31'];
    for (let i = 0; i < 300; i++) {
      const birth = r.pick(dates);
      const today = `${r.int(2025, 2027)}-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`;
      expect(core.age(birth, today)).toEqual(h1.age(birth, today));
      expect(core.ageText(birth, today)).toBe(h1.ageText(birth, today));
    }
  });
  it('fromRows (a Supabase export): no fromRows in core health yet', () => {
    expect((core as Record<string, unknown>).fromRows).toBeUndefined();
  });
});

describe('health-exams', () => {
  const r = new Rng(61);
  const tests = Object.keys(e1.TESTS);
  const raws = Array.from({ length: 400 }, () => ({
    member: r.pick(['m1', 'm2', '']),
    test: r.pick([...tests, 'nada']),
    date: r.pick(['2026-01-01', '2025-06-15', '2024-08-31', 'hoje']),
    value: r.pick(['5,5', '17.1', '', 'abc', 0.3, 12]),
    text: r.pick(['', 'Negativo']),
    cmp: r.pick(['<', '>', '=', undefined]),
    low: r.pick([undefined, 3, '', 'x']),
    high: r.pick([undefined, 5.7, 25, '']),
    highExcl: r.pick([true, false, undefined]),
    flag: r.pick([undefined, undefined, 'ok', 'high', 'low', 'zz']),
    refText: r.pick(['', '<5.7']),
    unit: r.pick([undefined, 'mg']),
  }));
  it('TESTS catalogue, resultId, examId', () => {
    expect(core.TESTS).toEqual(e1.TESTS);
    expect(core.TEST_KEYS).toEqual(e1.TEST_KEYS);
    expect(core.SECTIONS).toEqual(e1.SECTIONS);
    expect(core.resultId('m1', 'hba1c', '2026-01-01')).toBe(e1.resultId('m1', 'hba1c', '2026-01-01'));
    expect(core.examId('m1', '2026-11-14', '12-34')).toBe(e1.examId('m1', '2026-11-14', '12-34'));
    expect(core.examId('m1', '2026-11-14', undefined)).toBe(e1.examId('m1', '2026-11-14', undefined));
  });
  it('resultRecord, status, shown', () => {
    const goods: unknown[] = [];
    for (const x of raws) {
      const a = e1.resultRecord(x);
      const b = core.resultRecord(x);
      expect(strip(b)).toEqual(strip(a));
      if (a.ok) {
        goods.push(a.rec);
        expect(core.status(b.ok ? b.rec : null)).toBe(e1.status(a.rec));
        expect(core.shown(b.ok ? b.rec : (null as never))).toBe(e1.shown(a.rec));
      }
    }
    expect(goods.length).toBeGreaterThan(50);
    expect(core.status(null)).toBe(e1.status(null));
  });
  it('examRecord', () => {
    for (let i = 0; i < 100; i++) {
      const e = {
        member: r.pick(['m1', '']),
        date: r.pick(['2026-11-14', 'x']),
        issued: r.pick(['', '2026-11-24', 'x']),
        episode: r.pick(['12-34', undefined, 'ABCDEFGHIJKLMN']),
        lab: 'Lab',
        place: 'Local',
        notes: 'n',
      };
      expect(strip(core.examRecord(e))).toEqual(strip(e1.examRecord(e)));
    }
  });
  it('testSeries, refOf, overview', () => {
    const recs = raws
      .map((x) => e1.resultRecord({ ...x, member: x.member || 'm1' }))
      .filter((x: { ok: boolean }) => x.ok)
      .map((x: { rec: unknown }) => x.rec);
    for (const m of ['m1', 'm2', 'm9']) {
      for (const t of tests) {
        const sa = e1.testSeries(recs, m, t);
        expect(core.testSeries(recs as never, m, t)).toEqual(sa);
        expect(core.refOf(sa)).toEqual(e1.refOf(sa));
      }
      expect(strip(core.overview(recs as never, m))).toEqual(strip(e1.overview(recs, m)));
    }
  });
});
