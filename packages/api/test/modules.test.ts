import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

type H = ReturnType<typeof harness>;
const get = async <T>(h: H, path: string, token: string): Promise<T> =>
  (await (await h.req(path, { token })).json()) as T;

const seed = (h: H) => {
  const { d } = h;
  d.prepare(
    "INSERT INTO card_statements (stmt, balance_cents, prev_balance_cents, option_pct_bp, tan_bp, pay_date, next, plans, updated_at) VALUES ('2026-11', 100000, 90000, 1500, 2000, '2026-12-10', '{\"total\":null}', '[]', 'x')",
  ).run();
  d.prepare(
    "INSERT INTO card_lines (id, stmt, seq, date, description, amount_cents, credit, kind) VALUES ('l1', '2026-11', 1, '2026-11-03', 'Loja Exemplo', 5000, 0, 'purchase')",
  ).run();
  const fuel = d.prepare(
    'INSERT INTO car_fuel (id, date, odometer_km, liters, total_cents, "full", updated_at) VALUES (?, ?, ?, ?, ?, 1, \'x\')',
  );
  fuel.run('f1', '2026-10-01', 1000, 40, 6000);
  fuel.run('f2', '2026-11-01', 1500, 30, 4500);
  d.prepare(
    "INSERT INTO car_service (id, date, odometer_km, kind, cost_cents, updated_at) VALUES ('s1', '2026-10-15', 1200, 'revisão', 20000, 'x')",
  ).run();
  const toll = d.prepare("INSERT INTO car_tolls (id, date, kind, amount_cents) VALUES (?, ?, 'toll', ?)");
  toll.run('t1', '2026-06-10', 300);
  toll.run('t2', '2026-12-01', 500);
  d.prepare("INSERT INTO health_members (id, name, kind, updated_at) VALUES ('m1', 'Fulano', 'human', 'x')").run();
  d.prepare(
    "INSERT INTO health_measures (id, member_id, metric, value, date, updated_at) VALUES ('w1', 'm1', 'weight', 70.5, '2026-11-01', 'x')",
  ).run();
  d.prepare("INSERT INTO health_exams (id, member_id, date, updated_at) VALUES ('x1', 'm1', '2026-11-02', 'x')").run();
  d.prepare(
    "INSERT INTO health_results (id, exam_id, member_id, test, date, value, unit, flag) VALUES ('r1', 'x1', 'm1', 'hba1c', '2026-11-02', 5.4, '%', 'ok')",
  ).run();
  d.prepare(
    "INSERT INTO fiscal_docs (id, nif, date, total_cents, updated_at) VALUES ('d1', '123456789', '2026-11-05', 1200, 'x')",
  ).run();
  d.prepare(
    "INSERT INTO receipts (id, store, date, paid_cents, source, fiscal_doc_id, updated_at) VALUES ('rc1', 'Mercado Exemplo', '2026-11-05', 1200, 'pdf', 'd1', 'x')",
  ).run();
  d.prepare(
    "INSERT INTO receipt_lines (id, receipt_id, seq, kind, name, net_cents, category, updated_at) VALUES ('rl1', 'rc1', 1, 'item', 'Leite', 1200, 'Mercado', 'x')",
  ).run();
};

describe('módulos: leitura e relatórios', () => {
  it('cartão: extratos, linhas e previsão', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('app');
    const list = await get<{ items: { stmt: string; balanceCents: number }[] }>(h, '/api/card/statements', token);
    expect(list.items).toEqual([expect.objectContaining({ stmt: '2026-11', balanceCents: 100000 })]);
    const one = await get<{ lines: { amountCents: number }[] }>(h, '/api/card/statements/2026-11', token);
    expect(one.lines).toEqual([expect.objectContaining({ amountCents: 5000 })]);
    expect((await h.req('/api/card/statements/1999-01', { token })).status).toBe(404);
    const f = await get<{ simulation: { rows: unknown[]; mode: string } }>(
      h,
      '/api/card/forecast?mode=min&extra=1000',
      token,
    );
    expect(f.simulation.mode).toBe('min');
    expect(f.simulation.rows.length).toBeGreaterThan(0);
    expect((await h.req('/api/card/forecast?mode=x', { token })).status).toBe(400);
  });

  it('carro: listas, resumo, preços e pedágios por janela de meses', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('app');
    const fuel = await get<{ items: { priceMilli: number; full: boolean }[] }>(h, '/api/car/fuel', token);
    expect(fuel.items[0]).toMatchObject({ priceMilli: 1500, full: true, rev: 1 });
    for (const path of ['service', 'status']) {
      const r = await get<{ items: { rev: number }[] }>(h, `/api/car/${path}`, token);
      for (const x of r.items) expect(x.rev).toBe(1);
    }
    const s = await get<{ summary: { count: number; spentCents: number }; monthly: { month: string }[] }>(
      h,
      '/api/car/summary',
      token,
    );
    expect(s.summary).toMatchObject({ count: 2, spentCents: 10500 });
    expect(s.monthly.map((m) => m.month)).toEqual(['2026-10', '2026-11']);
    const t = await get<{ items: { id: string }[] }>(h, '/api/car/tolls?months=2', token);
    expect(t.items.map((x) => x.id)).toEqual(['t2']);
    const all = await get<{ items: { id: string }[] }>(h, '/api/car/tolls?months=7', token);
    expect(all.items.map((x) => x.id)).toEqual(['t1', 't2']);
    expect((await h.req('/api/car/tolls?months=0', { token })).status).toBe(400);
  });

  it('saúde: membros, medidas, exames e resultados com visão geral', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('app');
    const members = await get<{ items: { id: string; rev: number }[] }>(h, '/api/health/members', token);
    expect(members.items).toHaveLength(1);
    expect(members.items[0]).toMatchObject({ id: 'm1', rev: 1 });
    expect(
      (await get<{ items: { value: number }[] }>(h, '/api/health/measures?member=m1', token)).items[0],
    ).toMatchObject({
      value: 70.5,
    });
    expect((await get<{ items: unknown[] }>(h, '/api/health/exams', token)).items).toHaveLength(1);
    const r = await get<{ items: { test: string }[]; overview: unknown[] }>(h, '/api/health/results?member=m1', token);
    expect(r.items[0]).toMatchObject({ test: 'hba1c', value: 5.4, flag: 'ok' });
    expect(Array.isArray(r.overview)).toBe(true);
    expect((await h.req('/api/health/results', { token })).status).toBe(400);
  });

  it('faturas: documentos, recibos e relatórios', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('app');
    const docs = await get<{ items: { totalCents: number }[] }>(h, '/api/fiscal-docs?month=2026-11', token);
    expect(docs.items).toEqual([expect.objectContaining({ totalCents: 1200 })]);
    const rc = await get<{ items: { fiscalDocId: string }[] }>(h, '/api/receipts?month=2026-11', token);
    expect(rc.items[0]).toMatchObject({ fiscalDocId: 'd1' });
    expect((await h.req('/api/receipts?month=2026-13', { token })).status).toBe(400);
    const rep = await get<{ stores: { store: string; paidCents: number }[]; categories: { category: string }[] }>(
      h,
      '/api/reports/receipts?month=2026-11',
      token,
    );
    expect(rep.stores).toEqual([expect.objectContaining({ store: 'Mercado Exemplo', paidCents: 1200 })]);
    expect(rep.categories).toEqual([expect.objectContaining({ category: 'Mercado' })]);
    const cmp = await get<{ items: { diffCents: number; receipts: { linked: number } }[] }>(
      h,
      '/api/reports/receipts/compare',
      token,
    );
    expect(cmp.items).toEqual([
      expect.objectContaining({ diffCents: 0, receipts: { n: 1, totalCents: 1200, linked: 1 } }),
    ]);
  });
});
