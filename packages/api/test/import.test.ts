import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

type H = ReturnType<typeof harness>;
const live = (h: H) => h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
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

  it('dryRun é o padrão e não grava; em espelho só simula', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    const r = await h.req('/api/import/bank-lines', { method: 'POST', token, body: lines });
    const j = (await r.json()) as { dryRun: boolean; applied: boolean; counts: Record<string, number> };
    expect(j).toMatchObject({ dryRun: true, applied: false, counts: { new: 2, repeated: 0 } });
    expect(count(h, 'bank_lines')).toBe(0);
    const w = await h.req('/api/import/bank-lines', { method: 'POST', token, body: { ...lines, dryRun: false } });
    expect(w.status).toBe(409);
  });

  it('grava extrato uma vez; repetir não duplica', async () => {
    const h = harness();
    await live(h);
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
    await live(h);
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

  it('rejeita lote com mais de 500 itens e tabela fora da lista', async () => {
    const h = harness();
    await live(h);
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
    await live(h);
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
