import { describe, expect, test } from 'vitest';
import { homeSummary } from '../../src/home/home-core.js';

describe('home-core', () => {
  test('vazio não quebra', () => {
    const s = homeSummary({}, '2026-05-10');
    expect(s.totalCents).toBe(0);
    expect(s.reminders).toEqual([]);
    expect(s.fallback).toBe(false);
  });

  test('soma o mês só com os gastos lançados (o carro não entra)', () => {
    const s = homeSummary(
      {
        expenses: [
          { date: '2026-05-02', amountCents: 10000 },
          { date: '2026-04-02', amountCents: 5000 },
        ],
        fuels: [{ id: 'f', date: '2026-05-03', odometer: 1000, liters: 40, totalCents: 6000, full: true }],
      },
      '2026-05-10',
    );
    expect(s.totalCents).toBe(10000);
    expect(s.delta).toBe(1);
  });

  test('só lembretes vencidos ou próximos', () => {
    const s = homeSummary(
      {
        services: [
          { date: '2026-01-01', odometer: 500, kind: 'Óleo', costCents: 0, nextKm: 900, nextDate: '' },
          { date: '2026-01-01', odometer: 500, kind: 'Pneus', costCents: 0, nextKm: 90000, nextDate: '' },
        ],
      },
      '2026-05-10',
    );
    expect(s.reminders.map((r) => r.kind)).toEqual(['Óleo']);
    expect(s.reminders[0]?.state).toBe('soon');
  });

  test('leitura de odômetro avança os lembretes', () => {
    const s = homeSummary(
      {
        services: [{ date: '2026-01-01', odometer: 500, kind: 'Óleo', costCents: 0, nextKm: 900 }],
        statuses: [{ odometer: 950 }],
      },
      '2026-05-10',
    );
    expect(s.reminders[0]?.state).toBe('overdue');
  });

  test('mês corrente zerado usa o último mês com extrato de banco ou cartão', () => {
    const s = homeSummary(
      {
        expenses: [
          { date: '2026-03-02', amountCents: 4000, source: 'bank' },
          { date: '2026-04-02', amountCents: 6000, source: 'card' },
          { date: '2026-04-20', amountCents: 9999, source: 'manual' },
        ],
      },
      '2026-05-10',
    );
    expect(s.fallback).toBe(true);
    expect(s.month).toBe('2026-04');
    expect(s.totalCents).toBe(15999);
    expect(s.delta).toBeCloseTo(15999 / 4000 - 1);
  });
});
