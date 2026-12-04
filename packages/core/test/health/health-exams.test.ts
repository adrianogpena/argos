import { describe, expect, it } from 'vitest';
import {
  type ExamResult,
  examId,
  examRecord,
  overview,
  refOf,
  resultId,
  resultRecord,
  shown,
  status,
  TESTS,
  testSeries,
} from '../../src/health/index.js';

const R = (o: Record<string, unknown> = {}) =>
  resultRecord({ member: 'm1', test: 'hba1c', date: '2026-01-01', value: '5,5', ...o });
const rec = (o: Record<string, unknown> = {}): ExamResult => {
  const r = R(o);
  if (!r.ok) throw new Error(r.error);
  return r.rec;
};
const err = (r: { ok: boolean }) => (r as { error?: string }).error;

describe('health-exams', () => {
  it('resultRecord validates, accepts comma, builds a stable id', () => {
    const r = rec();
    expect(r.value).toBe(5.5);
    expect(r.id).toBe(resultId('m1', 'hba1c', '2026-01-01'));
    expect(r.unit).toBe('%');
    expect(err(R({ test: 'nada' }))).toBe('test');
    expect(err(R({ member: '' }))).toBe('member');
    expect(err(R({ date: 'hoje' }))).toBe('date');
    expect(err(R({ value: '' }))).toBe('value');
    expect(err(R({ value: 'abc' }))).toBe('value');
    expect(err(R({ flag: 'x' }))).toBe('flag');
    expect(R({ value: '', text: 'Negativo' }).ok).toBe(true);
    expect(rec({ cmp: '<' }).cmp).toBe('<');
    expect(rec({ cmp: '=' }).cmp).toBeUndefined();
  });

  it('status: exclusive "<" limit, inclusive range, qualitative flag, no range', () => {
    expect(status(rec({ value: 5.7, high: 5.7, highExcl: true }))).toBe('high');
    expect(status(rec({ value: 5.6, high: 5.7, highExcl: true }))).toBe('ok');
    expect(status(rec({ value: 25, low: 3, high: 25 }))).toBe('ok');
    expect(status(rec({ value: 25.1, low: 3, high: 25 }))).toBe('high');
    expect(status(rec({ value: 2.9, low: 3, high: 25 }))).toBe('low');
    expect(status(rec({ value: '', text: 'Negativo', flag: 'ok' }))).toBe('ok');
    expect(status(rec({ value: 7 }))).toBeNull();
    expect(status(rec({ value: 0.3, cmp: '<', high: 1 }))).toBeNull();
    expect(status(null)).toBeNull();
  });

  it('series sorts by date and isolates member and test; refOf takes the newest printed range', () => {
    const rs = [
      rec({ date: '2026-03-01', value: 5.7, high: 5.7, highExcl: true }),
      rec({ date: '2025-01-01', value: 7 }),
      rec({ member: 'm2', value: 9 }),
      rec({ test: 'gme', value: 120 }),
    ];
    const s = testSeries(rs, 'm1', 'hba1c');
    expect(s.map((x) => x.value)).toEqual([7, 5.7]);
    expect(refOf(s)?.high).toBe(5.7);
    expect(refOf([s[0] as ExamResult])).toBeNull();
  });

  it('shown prints comparator, locale decimals, qualitative text', () => {
    expect(shown(rec({ value: 17.1, test: 'insulin' }))).toBe('17,1');
    expect(shown(rec({ value: 0.3, cmp: '<', test: 'albu' }))).toBe('<0,3');
    expect(shown(rec({ value: '', text: 'Negativo', test: 'ica' }))).toBe('Negativo');
  });

  it('overview: one row per test in catalogue order, change, status from the newest printed range', () => {
    const rs = [
      rec({ date: '2026-11-14', value: 5.7, high: 5.7, highExcl: true, refText: '<5.7' }),
      rec({ date: '2026-01-10', value: 7.1 }),
      rec({ test: 'acr', date: '2026-11-14', value: 2.3 }),
      rec({ test: 'acr', date: '2024-08-31', value: 2.5, cmp: '<' }),
    ];
    const o = overview(rs, 'm1');
    expect(o.map((x) => x.test)).toEqual(['hba1c', 'acr']);
    expect(o[0]?.change).toBe(-1.4);
    expect(o[0]?.status).toBe('high');
    expect(o[0]?.count).toBe(2);
    expect(o[1]?.change).toBeNull();
    expect(o[1]?.status).toBeNull();
    expect(overview(rs, 'm9')).toEqual([]);
    const old = [
      rec({ date: '2025-01-01', value: 5, high: 5.7, highExcl: true }),
      rec({ date: '2026-01-01', value: 5.4 }),
    ];
    expect(overview(old, 'm1')[0]?.status).toBe('ok');
  });

  it('examRecord validates and builds the id from member, date and episode', () => {
    const e = examRecord({ member: 'm1', date: '2026-11-14', issued: '2026-11-24', episode: '12-34', lab: 'Lab' });
    expect(e.ok && e.rec.id).toBe(examId('m1', '2026-11-14', '12-34'));
    expect(e.ok && e.rec.id).toBe('x-20261114-1234-m1');
    expect(err(examRecord({ member: '', date: '2026-11-14' }))).toBe('member');
    expect(err(examRecord({ member: 'm1', date: 'x' }))).toBe('date');
    expect(err(examRecord({ member: 'm1', date: '2026-11-14', issued: 'x' }))).toBe('issued');
  });

  it('every test has a unit field, a section and plain-language texts', () => {
    expect(Object.keys(TESTS).length).toBe(9);
    for (const d of Object.values(TESTS)) {
      expect(d.name && d.section && d.what && d.read).toBeTruthy();
      expect('unit' in d).toBe(true);
    }
  });
});
