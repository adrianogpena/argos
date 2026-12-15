import { bankId } from '@argos/core/base';
import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

type H = ReturnType<typeof harness>;

const seed = (h: H) => {
  const { d } = h;
  d.prepare("INSERT INTO categories (name, sort, builtin) VALUES ('Mercado', 1, 1), ('Casa', 2, 1)").run();
  const exp = d.prepare(
    "INSERT INTO expenses (id, date, amount_cents, category, label, need, source, auto, motivo, merchant_key, inst_of, inst_n, inst_left, inst_last, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'x', 'x')",
  );
  exp.run('e1', '2026-11-05', 1000, 'Mercado', null, 'essential', 'bank', 0, null, 'loja a', null, null, null, null);
  exp.run('e2', '2026-11-20', 2500, 'Casa', 'Luz', 'essential', 'bank', 1, 'palpite', 'loja b', null, null, null, null);
  exp.run('e3', '2026-12-02', 4000, 'Mercado', null, '', 'card', 0, null, 'loja a', 3, 1, 8000, 0);
  exp.run('e4', '2026-12-03', 500, 'Mercado', null, 'flexible', 'manual', 0, null, null, null, null, null, null);
  d.prepare(
    "INSERT INTO expense_rules (key, category, need, skip, rev, updated_at) VALUES ('loja a', 'Mercado', 'essential', 0, 2, 'x')",
  ).run();
  const inc = d.prepare(
    "INSERT INTO income (id, date, amount_cents, kind, merchant_key, ref, skip, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'x')",
  );
  inc.run('i1', '2026-11-28', 150000, 'salary', 'emp', '2026-12', 0);
  inc.run('i2', '2026-12-01', 900, 'refund', null, null, 1);
  return d;
};

const get = async <T>(h: H, path: string, token: string): Promise<T> =>
  (await (await h.req(path, { token })).json()) as T;

describe('gastos', () => {
  it('lista com filtro de mês e pendentes e converte para o formato do core', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('app');
    const dec = await get<{ items: Record<string, unknown>[] }>(h, '/api/expenses?month=2026-12', token);
    expect(dec.items.map((x) => x.id)).toEqual(['e3', 'e4']);
    expect(dec.items[0]).toMatchObject({
      amountCents: 4000,
      card: true,
      key: 'loja a',
      inst: { of: 3, n: 1, leftCents: 8000 },
    });
    const pend = await get<{ items: { id: string; auto: boolean; motivo: string; label: string }[] }>(
      h,
      '/api/expenses?filter=pending',
      token,
    );
    expect(pend.items).toEqual([expect.objectContaining({ id: 'e2', auto: true, motivo: 'palpite', label: 'Luz' })]);
  });

  it('pagina por cursor e valida a consulta', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('app');
    const p1 = await get<{ items: { id: string }[]; next: number | null }>(h, '/api/expenses?limit=3', token);
    expect(p1.items).toHaveLength(3);
    const p2 = await get<{ items: { id: string }[]; next: number | null }>(
      h,
      `/api/expenses?limit=3&after=${p1.next}`,
      token,
    );
    expect(p2.items.map((x) => x.id)).toEqual(['e4']);
    expect(p2.next).toBeNull();
    expect((await h.req('/api/expenses?month=2026-13', { token })).status).toBe(400);
    expect((await h.req('/api/expenses?filter=x', { token })).status).toBe(400);
    expect((await h.req('/api/expenses?after=-1', { token })).status).toBe(400);
  });

  it('categorias, regras e entradas (pelo mês de referência, com skip)', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('app');
    expect((await get<{ items: { name: string }[] }>(h, '/api/categories', token)).items.map((x) => x.name)).toEqual([
      'Mercado',
      'Casa',
    ]);
    expect((await get<{ items: { key: string; skip: boolean; rev: number }[] }>(h, '/api/rules', token)).items).toEqual(
      [expect.objectContaining({ key: 'loja a', skip: false, rev: 2 })],
    );
    const dec = await get<{ items: { id: string; amountCents: number; skip?: boolean }[] }>(
      h,
      '/api/income?month=2026-12',
      token,
    );
    expect(dec.items.map((x) => x.id)).toEqual(['i1', 'i2']);
    expect(dec.items[1]).toMatchObject({ skip: true });
    expect((await get<{ items: unknown[] }>(h, '/api/income?month=2026-11', token)).items).toHaveLength(0);
  });
});

describe('extrato', () => {
  const bank = (h: H) => {
    const ins = h.d.prepare(
      "INSERT INTO bank_lines (id, account, date, description, amount_cents, balance_cents, seq, stmt, file, imported_at) VALUES (?, 'SIMPLES', ?, ?, ?, ?, ?, '2026-12', 'f.pdf', 'x')",
    );
    ins.run('b1', '2026-12-02', 'COMPRA LOJA A', -4000, 96000, 1);
    ins.run('b2', '2026-12-04', 'TRANSF DESCONHECIDA', -700, 95300, 2);
    ins.run('b0', '2026-12-01', 'EMPRESA VENCIMENTO', 100000, 100000, 0);
  };

  it('lista meses com estado e contagem de linhas', async () => {
    const h = harness();
    bank(h);
    h.d
      .prepare(
        "INSERT INTO bank_months (month, status, validated_at, note, rev, updated_at) VALUES ('2026-11', 'validado', '2026-12-01', 'ok', 3, 'x')",
      )
      .run();
    const { token } = await h.addDevice('app');
    const body = await get<{ items: Record<string, unknown>[] }>(h, '/api/bank/months', token);
    expect(body.items).toEqual([
      { month: '2026-12', status: 'aberto', validatedAt: null, note: null, rev: 0, lines: 3 },
      { month: '2026-11', status: 'validado', validatedAt: '2026-12-01', note: 'ok', rev: 3, lines: 0 },
    ]);
  });

  it('relatório do mês liga saídas aos gastos pelo id do extrato', async () => {
    const h = harness();
    bank(h);
    h.d.prepare("INSERT INTO categories (name, sort, builtin) VALUES ('Mercado', 1, 1)").run();
    h.d
      .prepare(
        "INSERT INTO expenses (id, date, amount_cents, category, need, source, created_at, updated_at) VALUES (?, '2026-12-02', 4000, 'Mercado', '', 'bank', 'x', 'x')",
      )
      .run(bankId('2026-12-02', 4000, 'COMPRA LOJA A'));
    const { token } = await h.addDevice('app');
    const body = await get<{
      report: { site: { n: number }; outside: { n: number; totalCents: number }; accounts: { balanced: boolean }[] };
      state: { status: string };
    }>(h, '/api/bank/months/2026-12', token);
    expect(body.report.site.n).toBe(1);
    expect(body.report.outside).toMatchObject({ n: 1, totalCents: 700 });
    expect(body.report.accounts[0]?.balanced).toBe(true);
    expect(body.state.status).toBe('aberto');
    expect((await h.req('/api/bank/months/2026-10', { token })).status).toBe(404);
    expect((await h.req('/api/bank/months/xx', { token })).status).toBe(400);
  });
});

describe('relatório de gastos', () => {
  it('agrega 12 meses, categorias, saldo e ritmo do mês', async () => {
    const h = harness();
    seed(h);
    h.advance(Date.parse('2026-12-04T12:00:00.000Z') - Date.parse('2026-12-04T00:00:00.000Z'));
    const { token } = await h.addDevice('app');
    const r = await get<{
      month: string;
      monthly: { month: string; total: number }[];
      byCategory: { category: string; amountCents: number }[];
      need: Record<string, number>;
      balance: { rows: { month: string; earnedCents: number; spentCents: number }[] };
      forecast: unknown;
      pace: { spentCents: number } | null;
      openMonth: { month: string; budget: unknown; curve: { current: number[] }; top: unknown[] } | null;
    }>(h, '/api/reports/expenses', token);
    expect(r.month).toBe('2026-12');
    expect(r.monthly).toHaveLength(12);
    expect(r.monthly.at(-1)).toEqual({ month: '2026-12', total: 4500 });
    expect(r.byCategory).toEqual([expect.objectContaining({ category: 'Mercado', amountCents: 4500 })]);
    expect(r.balance.rows.at(-1)).toMatchObject({ month: '2026-12', earnedCents: 150000, spentCents: 4500 });
    expect(r.forecast).toBeNull();
    expect(r.pace?.spentCents).toBe(4500);
    expect(r.openMonth?.month).toBe('2026-12');
    expect(r.openMonth?.curve.current.at(-1)).toBe(4500);
    expect(r.openMonth?.top).toHaveLength(2);
  });

  it('recusa mês inválido', async () => {
    const h = harness();
    const { token } = await h.addDevice('app');
    expect((await h.req('/api/reports/expenses?month=2026-00', { token })).status).toBe(400);
  });
});
