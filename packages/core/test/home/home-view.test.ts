import { describe, expect, test } from 'vitest';
import { chartPoints, dailyTotals, daysShown, gaugeDash, lastTank, pendingReview } from '../../src/home/home-view.js';

describe('home-view', () => {
  test('mostrador: fração x 220, limitada', () => {
    expect(gaugeDash(0.88)).toBe('193.6 220');
    expect(gaugeDash(2)).toBe('220.0 220');
    expect(gaugeDash(-1)).toBe('0.0 220');
    expect(gaugeDash(Number.NaN)).toBe('0.0 220');
  });

  test('dias mostrados: até hoje no mês corrente, mês inteiro no passado', () => {
    expect(daysShown('2026-11', '2026-11-23')).toBe(23);
    expect(daysShown('2026-02', '2026-11-23')).toBe(28);
  });

  test('total por dia soma o mesmo dia e ignora outros meses', () => {
    const v = dailyTotals(
      [
        { date: '2026-11-02', amountCents: 1000 },
        { date: '2026-11-02', amountCents: 500 },
        { date: '2026-10-02', amountCents: 9900 },
        { date: '2026-11-30', amountCents: 700 },
      ],
      '2026-11',
      5,
    );
    expect(v).toEqual([0, 1500, 0, 0, 0]);
  });

  test('pontos do gráfico: máximo no topo, zero na base, dia do pico', () => {
    const c = chartPoints([0, 10, 5], 400, 100, 8);
    expect(c.line).toBe('0,92 200,8 400,50');
    expect(c.maxDay).toBe(2);
    expect(c.last).toEqual([400, 50]);
    expect(chartPoints([0, 0]).maxDay).toBe(0);
    expect(chartPoints([]).line).toBe('');
  });

  test('tanque: leitura mais recente, leitura do painel vence abastecimento do mesmo dia', () => {
    const r = lastTank(
      [{ date: '2026-11-01', fuelLevel: 100 }],
      [{ date: '2026-11-10', fuelLevel: 40, dashRange: 200 }, { date: '2026-11-10' }],
    );
    expect(r?.level).toBe(40);
    expect(r?.range).toBe(200);
    expect(r?.liters).toBe(18);
    expect(lastTank([], [])).toBeNull();
  });

  test('conta os gastos com palpite pendente', () => {
    expect(pendingReview([{ auto: true }, {}, { auto: true }])).toBe(2);
  });
});
