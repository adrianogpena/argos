import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

type H = ReturnType<typeof harness>;
const count = (h: H, t: string) => (h.d.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;

const lines = {
  stmt: '2026-11',
  file: 'ficticio.pdf',
  lines: [
    {
      account: 'Conta',
      date: '2026-11-03',
      desc: 'COMPRA LOJA EXEMPLO',
      amountCents: -1250,
      balanceCents: 100000,
      seq: 1,
    },
    {
      account: 'Conta',
      date: '2026-11-04',
      desc: 'COMPRA LOJA EXEMPLO',
      amountCents: -1250,
      balanceCents: 98750,
      seq: 2,
    },
  ],
};

describe('importação em lote', () => {
  it('app não importa; cli sim', async () => {
    const h = harness();
    const app = await h.addDevice('app');
    const r = await h.req('/api/import/bank-lines', { method: 'POST', token: app.token, body: lines });
    expect(r.status).toBe(403);
  });

  it('dryRun é o padrão e não grava', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    const r = await h.req('/api/import/bank-lines', { method: 'POST', token, body: lines });
    const j = (await r.json()) as { dryRun: boolean; applied: boolean; counts: Record<string, number> };
    expect(j).toMatchObject({ dryRun: true, applied: false, counts: { new: 2, repeated: 0 } });
    expect(count(h, 'bank_lines')).toBe(0);
  });

  it('grava extrato uma vez; repetir não duplica', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    const body = { ...lines, dryRun: false };
    const a = await h.req('/api/import/bank-lines', { method: 'POST', token, body });
    expect(((await a.json()) as { applied: boolean }).applied).toBe(true);
    expect(count(h, 'bank_lines')).toBe(2);
    const b = await h.req('/api/import/bank-lines', { method: 'POST', token, body });
    expect(((await b.json()) as { counts: Record<string, number> }).counts).toMatchObject({ new: 0, repeated: 2 });
    expect(count(h, 'bank_lines')).toBe(2);
  });

  it('gastos: regra aprendida vence, skip descarta, duplicado é pulado', async () => {
    const h = harness();
    h.d.prepare("INSERT INTO categories (name, sort, builtin) VALUES ('Mercado', 1, 1)").run();
    h.d
      .prepare(
        "INSERT INTO expense_rules (key, category, need, skip, rev, updated_at) VALUES ('loja-exemplo', 'Mercado', 'essential', 0, 1, 'x')",
      )
      .run();
    h.d.prepare("INSERT INTO expense_rules (key, skip, rev, updated_at) VALUES ('ignorar-isto', 1, 1, 'x')").run();
    const { token } = await h.addDevice('mcp');
    const body = {
      dryRun: false,
      entries: [
        { date: '2026-11-03', amountCents: 1250, desc: 'LOJA EXEMPLO' },
        { date: '2026-11-03', amountCents: 500, desc: 'IGNORAR ISTO' },
        { date: 'xx', amountCents: 1, desc: 'ruim' },
      ],
    };
    const r = await h.req('/api/import/expenses', { method: 'POST', token, body });
    const j = (await r.json()) as { counts: Record<string, number> };
    expect(j.counts).toMatchObject({ new: 1, skipped: 1, errors: 1 });
    expect(h.d.prepare('SELECT category, need, auto FROM expenses').get()).toMatchObject({
      category: 'Mercado',
      need: 'essential',
      auto: 0,
    });
    const again = await h.req('/api/import/expenses', { method: 'POST', token, body });
    expect(((await again.json()) as { counts: Record<string, number> }).counts).toMatchObject({
      new: 0,
      duplicates: 1,
    });
    expect(count(h, 'expenses')).toBe(1);
  });

  it('gastos: o do banco absorve o manual do mesmo valor (até 2 dias) e herda suas informações', async () => {
    const h = harness();
    h.d.prepare("INSERT INTO categories (name, sort, builtin) VALUES ('Lazer', 1, 1)").run();
    const ins = h.d.prepare(
      "INSERT INTO expenses (id, date, amount_cents, category, label, need, note, source, auto, rev, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 0, 1, 'x', 'x')",
    );
    ins.run('m1', '2026-11-02', 2000, 'Lazer', 'cinema', 'flexible', 'com amigos');
    ins.run('m2', '2026-11-03', 777, 'Lazer', null, '', null);
    ins.run('m3', '2026-11-10', 3000, 'Lazer', null, '', null);
    h.d
      .prepare(
        "INSERT INTO links (kind, doc_table, doc_id, target_table, target_id, rule, confidence, confirmed, created_at) VALUES ('fiscal_doc', 'fiscal_docs', 'f1', 'expenses', 'm1', 'manual', 1, 1, 'x')",
      )
      .run();
    const { token } = await h.addDevice('mcp');
    const body = {
      dryRun: false,
      entries: [
        { date: '2026-11-03', amountCents: 2000, desc: 'CINEMA EXEMPLO' },
        { date: '2026-11-03', amountCents: 3000, desc: 'OUTRA LOJA' },
      ],
    };
    const r = await h.req('/api/import/expenses', { method: 'POST', token, body });
    expect(((await r.json()) as { counts: Record<string, number> }).counts).toMatchObject({ new: 2, merged: 1 });
    const bank = h.d
      .prepare("SELECT category, label, need, note, auto FROM expenses WHERE source = 'bank' AND amount_cents = 2000")
      .get();
    expect(bank).toMatchObject({ category: 'Lazer', label: 'cinema', need: 'flexible', auto: 0 });
    expect((bank as { note: string }).note).toContain('com amigos');
    const ids = (
      h.d.prepare("SELECT id FROM expenses WHERE source = 'manual' ORDER BY id").all() as { id: string }[]
    ).map((x) => x.id);
    expect(ids).toEqual(['m2', 'm3']);
    const bankId = (
      h.d.prepare("SELECT id FROM expenses WHERE source = 'bank' AND amount_cents = 2000").get() as { id: string }
    ).id;
    expect(h.d.prepare('SELECT target_id FROM links').get()).toMatchObject({ target_id: bankId });
  });

  it('rejeita lote com mais de 500 itens e tabela fora da lista', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    const many = Array.from({ length: 501 }, (_, i) => ({ date: '2026-11-03', amountCents: i + 1, desc: `x${i}` }));
    const big = await h.req('/api/import/expenses', { method: 'POST', token, body: { entries: many } });
    expect(big.status).toBe(400);
    const bad = await h.req('/api/import/card', {
      method: 'POST',
      token,
      body: { dryRun: false, rows: [{ table: 'devices', row: { id: 'x' } }] },
    });
    expect(bad.status).toBe(400);
    expect(count(h, 'devices')).toBe(1);
  });

  it('cartão: grava linhas montadas e ignora repetidas', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    const body = {
      dryRun: false,
      rows: [
        { table: 'card_statements', row: { stmt: '2026-11', updated_at: 'x' } },
        {
          table: 'card_lines',
          row: { id: 'c1', stmt: '2026-11', description: 'LOJA', amount_cents: 100, credit: 0, kind: 'purchase' },
        },
      ],
    };
    const a = await h.req('/api/import/card', { method: 'POST', token, body });
    expect(a.status).toBe(200);
    const b = await h.req('/api/import/card', { method: 'POST', token, body });
    expect(((await b.json()) as { applied: boolean }).applied).toBe(false);
    expect(count(h, 'card_lines')).toBe(1);
  });
});
