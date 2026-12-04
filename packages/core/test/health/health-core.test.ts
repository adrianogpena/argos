import { describe, expect, it } from 'vitest';
import { age, ageText, latest, measureRecord, memberRecord, series } from '../../src/health/index.js';

const err = (r: { ok: boolean }) => (r as { error?: string }).error;

describe('health-core', () => {
  it('memberRecord validates and defaults', () => {
    expect(err(memberRecord({ id: 'a', name: ' ' }))).toBe('name');
    expect(err(memberRecord({ id: 'a', name: 'Teste', birth: 'ontem' }))).toBe('birth');
    const r = memberRecord({ id: 'a', name: 'Bolinha', kind: 'pet', birth: '2024-01-31' });
    expect(r.ok && r.rec.kind).toBe('pet');
    const h = memberRecord({ id: 'b', name: 'X', kind: '??' });
    expect(h.ok && h.rec.kind).toBe('human');
  });

  it('measureRecord accepts comma, rounds, builds a stable id, rejects nonsense', () => {
    const r = measureRecord({ member: 'm1', metric: 'weight', value: '4,6', date: '2026-01-02' });
    expect(r.ok && r.rec.value).toBe(4.6);
    expect(r.ok && r.rec.id).toBe('m1-weight-2026-01-02');
    const round = measureRecord({ member: 'm1', metric: 'weight', value: '4,60049', date: '2026-01-02' });
    expect(round.ok && round.rec.value).toBe(4.6);
    expect(err(measureRecord({ member: 'm1', metric: 'weight', value: '0', date: '2026-01-02' }))).toBe('value');
    expect(err(measureRecord({ member: 'm1', metric: 'height', value: '900', date: '2026-01-02' }))).toBe('value');
    expect(err(measureRecord({ member: 'm1', metric: 'mood', value: '1', date: '2026-01-02' }))).toBe('metric');
    expect(err(measureRecord({ member: '', metric: 'weight', value: '1', date: '2026-01-02' }))).toBe('member');
    expect(err(measureRecord({ member: 'm1', metric: 'weight', value: '1', date: 'hoje' }))).toBe('date');
  });

  it('series isolates member and metric and sorts by date', () => {
    const ms = [
      { id: '1', member: 'a', metric: 'weight' as const, value: 3, date: '2026-03-01' },
      { id: '2', member: 'a', metric: 'weight' as const, value: 2, date: '2026-01-01' },
      { id: '3', member: 'b', metric: 'weight' as const, value: 99, date: '2026-02-01' },
      { id: '4', member: 'a', metric: 'height' as const, value: 50, date: '2026-02-01' },
    ];
    expect(series(ms, 'a', 'weight').map((x) => x.value)).toEqual([2, 3]);
  });

  it('latest gives value, change and the date compared; null when empty', () => {
    const ms = [
      { id: '1', member: 'a', metric: 'weight' as const, value: 2.1, date: '2026-01-01' },
      { id: '2', member: 'a', metric: 'weight' as const, value: 2.4, date: '2026-02-01' },
    ];
    expect(latest(ms, 'a', 'weight')).toEqual({ value: 2.4, date: '2026-02-01', change: 0.3, since: '2026-01-01' });
    expect(latest(ms.slice(0, 1), 'a', 'weight')?.change).toBeNull();
    expect(latest(ms, 'a', 'height')).toBeNull();
  });

  it('age handles month and year boundaries', () => {
    expect(age('2020-03-10', '2026-03-09')).toEqual({ years: 5, months: 11, total: 71 });
    expect(age('2020-03-10', '2026-03-10')?.years).toBe(6);
    expect(age('2030-01-01', '2026-01-01')).toBeNull();
    expect(age('', '2026-01-01')).toBeNull();
    expect(ageText('2026-01-15', '2026-03-20')).toBe('2 meses');
    expect(ageText('2024-01-10', '2026-03-20')).toBe('2 anos e 2 meses');
    expect(ageText('2025-03-20', '2026-03-20')).toBe('1 ano');
  });
});
