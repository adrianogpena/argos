import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

type H = ReturnType<typeof harness>;

const live = (h: H) => h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();

const seed = (h: H) => {
  h.d.prepare("INSERT INTO categories (name, sort, builtin) VALUES ('Mercado', 1, 1), ('Casa', 2, 1)").run();
  h.d
    .prepare(
      "INSERT INTO expenses (id, date, amount_cents, category, need, source, auto, motivo, merchant_key, rev, created_at, updated_at) VALUES ('e1', '2026-12-01', 1000, 'Mercado', '', 'bank', 1, 'palpite', 'loja a', 1, 'x', 'x')",
    )
    .run();
};

const row = (h: H, id = 'e1') =>
  h.d.prepare('SELECT category, need, label, note, auto, motivo, rev FROM expenses WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;

describe('gravação de gastos', () => {
  it('em modo espelho todas as gravações dão 409 mirror_readonly', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('app');
    const calls = [
      h.req('/api/expenses', {
        method: 'POST',
        token,
        body: { date: '2026-12-01', amountCents: 100, category: 'Casa' },
      }),
      h.req('/api/expenses/e1', { method: 'PATCH', token, body: { rev: 1, category: 'Casa' } }),
      h.req('/api/expenses/e1?rev=1', { method: 'DELETE', token }),
      h.req('/api/rules/loja-a', { method: 'PUT', token, body: { rev: 0, category: 'Casa' } }),
    ];
    for (const r of await Promise.all(calls)) {
      expect(r.status).toBe(409);
      expect(((await r.json()) as { error: { code: string } }).error.code).toBe('mirror_readonly');
    }
    expect(row(h)).toMatchObject({ category: 'Mercado', rev: 1 });
  });

  it('só app e admin gravam', async () => {
    const h = harness();
    seed(h);
    live(h);
    for (const scope of ['mcp', 'cli']) {
      const { token } = await h.addDevice(scope);
      expect(
        (await h.req('/api/expenses/e1', { method: 'PATCH', token, body: { rev: 1, category: 'Casa' } })).status,
      ).toBe(403);
    }
    expect(
      (
        await h.req('/api/expenses/e1', {
          method: 'PATCH',
          token: (await h.addDevice('app')).token,
          body: { rev: 1, category: 'Casa' },
        })
      ).status,
    ).toBe(200);
  });

  it('cria lançamento manual, cria a categoria nova e registra auditoria', async () => {
    const h = harness();
    live(h);
    const { token } = await h.addDevice('app');
    const res = await h.req('/api/expenses', {
      method: 'POST',
      token,
      body: { date: '2026-12-03', amountCents: 1250, category: 'Pets', label: 'Ração', need: 'flexible' },
    });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(row(h, id)).toMatchObject({ category: 'Pets', label: 'Ração', need: 'flexible', auto: 0, rev: 1 });
    expect(h.d.prepare("SELECT count(*) AS n FROM categories WHERE name = 'Pets'").get()).toEqual({ n: 1 });
    expect(h.d.prepare('SELECT action, entity FROM audit_log WHERE entity_id = ?').get(id)).toEqual({
      action: 'insert',
      entity: 'expense',
    });
    for (const bad of [
      { date: '03/12', amountCents: 100, category: 'X' },
      { date: '2026-12-03', amountCents: -5, category: 'X' },
      { date: '2026-12-03', amountCents: 100, category: 'Sem categoria' },
    ])
      expect((await h.req('/api/expenses', { method: 'POST', token, body: bad })).status).toBe(400);
  });

  it('PATCH exige rev atual (409 com o rev vigente) e incrementa; confirm limpa o palpite', async () => {
    const h = harness();
    seed(h);
    live(h);
    const { token } = await h.addDevice('app');
    const stale = await h.req('/api/expenses/e1', { method: 'PATCH', token, body: { rev: 7, category: 'Casa' } });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: 'rev' }, current: 1 });
    const ok = await h.req('/api/expenses/e1', {
      method: 'PATCH',
      token,
      body: { rev: 1, category: 'Casa', need: 'essential', confirm: true },
    });
    expect(await ok.json()).toEqual({ ok: true, id: 'e1', rev: 2 });
    expect(row(h)).toMatchObject({ category: 'Casa', need: 'essential', auto: 0, motivo: null, rev: 2 });
    const a = h.d.prepare("SELECT before, after FROM audit_log WHERE entity_id = 'e1'").get() as {
      before: string;
      after: string;
    };
    expect(JSON.parse(a.before)).toMatchObject({ category: 'Mercado', auto: true });
    expect(JSON.parse(a.after)).toMatchObject({ category: 'Casa', auto: false });
    expect((await h.req('/api/expenses/nao-existe', { method: 'PATCH', token, body: { rev: 1 } })).status).toBe(404);
    expect((await h.req('/api/expenses/e1', { method: 'PATCH', token, body: { category: 'Casa' } })).status).toBe(400);
  });

  it('DELETE exige rev e guarda o registro na auditoria', async () => {
    const h = harness();
    seed(h);
    live(h);
    const { token } = await h.addDevice('admin');
    expect((await h.req('/api/expenses/e1', { method: 'DELETE', token })).status).toBe(409);
    expect((await h.req('/api/expenses/e1?rev=1', { method: 'DELETE', token })).status).toBe(200);
    expect(row(h)).toBeUndefined();
    const a = h.d.prepare("SELECT action, before FROM audit_log WHERE entity_id = 'e1'").get() as {
      action: string;
      before: string;
    };
    expect(a.action).toBe('delete');
    expect(JSON.parse(a.before)).toMatchObject({ id: 'e1', amountCents: 1000 });
  });

  it('PUT de regra cria com rev 0, atualiza com o rev vigente e recusa o velho', async () => {
    const h = harness();
    seed(h);
    live(h);
    const { token } = await h.addDevice('app');
    const put = (rev: number, category: string) =>
      h.req('/api/rules/loja-a', { method: 'PUT', token, body: { rev, category, need: 'essential' } });
    expect(await (await put(0, 'Casa')).json()).toEqual({ ok: true, key: 'loja-a', rev: 1 });
    expect((await put(0, 'Mercado')).status).toBe(409);
    expect(await (await put(1, 'Mercado')).json()).toEqual({ ok: true, key: 'loja-a', rev: 2 });
    expect(h.d.prepare("SELECT category, need, rev FROM expense_rules WHERE key = 'loja-a'").get()).toEqual({
      category: 'Mercado',
      need: 'essential',
      rev: 2,
    });
  });
});
