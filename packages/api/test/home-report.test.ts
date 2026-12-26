import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

describe('GET /api/reports/home', () => {
  it('resume o mês corrente, revisão pendente, tanque e lembretes', async () => {
    const h = harness();
    const { token } = await h.addDevice('app');
    h.d.prepare("INSERT INTO categories (name, sort, builtin) VALUES ('Mercado', 1, 1)").run();
    const ins = h.d.prepare(
      "INSERT INTO expenses (id, date, amount_cents, category, need, source, auto, rev, created_at, updated_at) VALUES (?, ?, ?, 'Mercado', '', 'bank', ?, 1, 'x', 'x')",
    );
    ins.run('a', '2026-12-01', 1000, 1);
    ins.run('b', '2026-12-03', 2000, 0);
    ins.run('c', '2026-11-10', 3000, 0);
    h.d
      .prepare(
        "INSERT INTO car_status (id, date, odometer_km, fuel_level_pct, dash_range_km, rev, updated_at) VALUES ('s1', '2026-12-02', 1000, 50, 300, 1, 'x')",
      )
      .run();
    const r = await h.req('/api/reports/home', { token });
    const j = (await r.json()) as { daily: { days: number; totals: number[] } } & Record<string, unknown>;
    expect(r.status).toBe(200);
    expect(j).toMatchObject({ ok: true, month: '2026-12', totalCents: 3000, fallback: false, pendingReview: 1 });
    expect(j.daily.days).toBe(4);
    expect(j.daily.totals).toEqual([1000, 0, 2000, 0]);
    expect(j.tank).toMatchObject({ level: 50, range: 300 });
    expect(j.prevTotalCents).toBe(3000);
    expect(j.car).toMatchObject({ lastOdo: 1000, avgLPer100: null });
  });

  it('sem dados devolve zeros', async () => {
    const h = harness();
    const { token } = await h.addDevice('app');
    const j = (await (await h.req('/api/reports/home', { token })).json()) as Record<string, unknown>;
    expect(j).toMatchObject({ ok: true, totalCents: 0, pendingReview: 0, tank: null });
  });
});
