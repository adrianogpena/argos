import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

type H = ReturnType<typeof harness>;
type Rpc = { result?: { isError?: boolean; content: { text: string }[] } };

const call = async (h: H, token: string, name: string, args: unknown = {}) => {
  const res = (await (
    await h.req('/mcp', {
      method: 'POST',
      token,
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    })
  ).json()) as Rpc;
  const r = res.result as NonNullable<Rpc['result']>;
  const text = (r.content[0] as { text: string }).text;
  return { isError: !!r.isError, data: r.isError ? text : JSON.parse(text) };
};

const live = (h: H) => h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();

const seedCard = (h: H, balanced = true) => {
  h.d
    .prepare(
      "INSERT INTO card_statements (stmt, period_from, period_to, prev_issue, issue, pay_date, prev_balance_cents, debits_cents, credits_cents, balance_cents, n_lines, updated_at) VALUES ('2026-11', '2026-10-20', '2026-11-19', '2026-10-19', '2026-11-19', '2026-12-05', 0, 5000, 0, ?, 3, 'x')",
    )
    .run(balanced ? 5000 : 4999);
  const ins = h.d.prepare(
    'INSERT INTO card_lines (id, stmt, seq, date, value_date, description, amount_cents, credit, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  ins.run('k1', '2026-11', 1, '2026-11-02', '2026-11-03', 'COMPRA LOJA EXEMPLO', 4000, 0, 'purchase');
  ins.run('k2', '2026-11', 2, '2026-11-10', '2026-11-11', 'COMPRA OUTRA LOJA', 900, 0, 'purchase');
  ins.run('k3', '2026-11', 3, '2026-11-19', '2026-11-19', 'JUROS', 100, 0, 'interest');
};

describe('/mcp: cartão', () => {
  it('card_months e card_month leem sem gravar', async () => {
    const h = harness();
    seedCard(h);
    const { token } = await h.addDevice('mcp');
    expect((await call(h, token, 'card_months')).data).toMatchObject({
      items: [{ stmt: '2026-11', status: 'pendente', lines: 3 }],
    });
    const m = (await call(h, token, 'card_month', { month: '2026-11' })).data;
    expect(m).toMatchObject({ stmt: '2026-11', expectedN: 3, check: { ok: true } });
    expect((await call(h, token, 'card_month', { month: '2020-01' })).isError).toBe(true);
    expect((await call(h, token, 'card_tan', { month: '2026-11' })).data).toMatchObject({
      items: [{ stmt: '2026-11' }],
    });
  });

  it('card_validate: simula; recusa conferência que não fecha; live grava e desfaz', async () => {
    const h = harness();
    seedCard(h, false);
    const { token } = await h.addDevice('mcp');
    expect((await call(h, token, 'card_validate', { month: '2026-11' })).data).toMatchObject({
      applied: false,
      check: { ok: false },
    });
    live(h);
    expect((await call(h, token, 'card_validate', { month: '2026-11', apply: true })).isError).toBe(true);
    h.d.prepare('UPDATE card_statements SET balance_cents = 5000').run();
    expect((await call(h, token, 'card_validate', { month: '2026-11', apply: true, note: 'ok' })).data).toMatchObject({
      applied: true,
    });
    expect(h.d.prepare('SELECT status, note FROM card_statements').get()).toEqual({ status: 'validado', note: 'ok' });
    await call(h, token, 'card_validate', { month: '2026-11', apply: true, undo: true });
    expect(h.d.prepare('SELECT status, validated_at FROM card_statements').get()).toEqual({
      status: 'pendente',
      validated_at: null,
    });
  });

  it('card_expenses gera os gastos; repetir não duplica; espelho recusa', async () => {
    const h = harness();
    seedCard(h);
    const { token } = await h.addDevice('mcp');
    const plan = (await call(h, token, 'card_expenses', { month: '2026-11' })).data;
    expect(plan).toMatchObject({ applied: false, new: 3, duplicates: 0, totalCents: 5000 });
    expect((await call(h, token, 'card_expenses', { month: '2026-11', apply: true })).isError).toBe(true);
    live(h);
    expect((await call(h, token, 'card_expenses', { month: '2026-11', apply: true })).data).toMatchObject({
      applied: true,
      new: 3,
    });
    expect(
      h.d.prepare("SELECT count(*) AS n, sum(amount_cents) AS t FROM expenses WHERE source = 'card'").get(),
    ).toEqual({
      n: 3,
      t: 5000,
    });
    expect(h.d.prepare("SELECT category, charge_kind FROM expenses WHERE charge_kind = 'interest'").get()).toEqual({
      category: 'Cartão de crédito',
      charge_kind: 'interest',
    });
    expect((await call(h, token, 'card_expenses', { month: '2026-11', apply: true })).data).toMatchObject({
      new: 0,
      duplicates: 3,
    });
    expect(h.d.prepare("SELECT count(*) AS n FROM expenses WHERE source = 'card'").get()).toEqual({ n: 3 });
  });
});

describe('/mcp: income_rebuild', () => {
  const seed = (h: H) => {
    const ins = h.d.prepare(
      "INSERT INTO bank_lines (id, account, date, description, amount_cents, balance_cents, seq, stmt, imported_at) VALUES (?, 'SIMPLES', ?, ?, ?, 0, ?, '2026-11', 'x')",
    );
    ins.run('b1', '2026-11-25', 'TRF DE EMPRESA EXEMPLO VENCIMENTO', 200000, 1);
    ins.run('b2', '2026-11-26', 'TRF DE AMIGO EXEMPLO', 5000, 2);
    ins.run('b3', '2026-11-27', 'COMPRA LOJA', -1000, 3);
  };

  it('gera entradas só de créditos, preserva skip e é idempotente', async () => {
    const h = harness();
    seed(h);
    live(h);
    const { token } = await h.addDevice('mcp');
    const plan = (await call(h, token, 'income_rebuild')).data;
    expect(plan).toMatchObject({ applied: false, generated: 2, new: 2 });
    expect(h.d.prepare('SELECT count(*) AS n FROM income').get()).toEqual({ n: 0 });
    expect((await call(h, token, 'income_rebuild', { apply: true })).data).toMatchObject({ applied: true, new: 2 });
    expect(h.d.prepare('SELECT count(*) AS n FROM income').get()).toEqual({ n: 2 });
    h.d.prepare("UPDATE income SET skip = 1 WHERE id = 'ib2'").run();
    const again = (await call(h, token, 'income_rebuild', { apply: true })).data;
    expect(again).toMatchObject({ new: 0, changed: 0, skipPreserved: 1 });
    expect(h.d.prepare("SELECT skip FROM income WHERE id = 'ib2'").get()).toEqual({ skip: 1 });
  });

  it('cargas da Coverflex entram como coverflex; espelho recusa gravar', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    const topups = [{ date: '2026-11-05', amountCents: 15000, kind: 'topup' }];
    expect((await call(h, token, 'income_rebuild', { topups, apply: true })).isError).toBe(true);
    live(h);
    await call(h, token, 'income_rebuild', { topups, apply: true });
    expect(h.d.prepare("SELECT kind, amount_cents FROM income WHERE source = 'coverflex'").get()).toEqual({
      kind: 'coverflex',
      amount_cents: 15000,
    });
  });
});

const STATEMENT = `EXTRATO VISA CLASSIC ACTIVOBANK N. 2030/002
RESUMO DA CONTA
Extrato de: 2030/04/01 a 2030/04/30 Moeda: EUR
Emissão do Extrato Anterior: 2030/03/30 Data de Pagamento: 2030/05/11
Emissão do Extrato Atual: 2030/04/29 Opção de Pagamento: 15 %
Total a Pagar: 20.00
TAN Pagamento Percentual: 17.400%
RESUMO DE MOVIMENTOS
Créditos Débitos Saldo em Dívida à Data
do Extrato Atual
1 121.00 50.00 25.50 1 096.50
DETALHE DOS MOVIMENTOS
Data
Mov.
Data
Valor
Descritivo Rede Débito Crédito
04/05 04/06 COMPRA 1234 TUI 1 TUI VIS 25.50
04/01 04/10 >PAGAMENTO CARTAO CREDITO 50.00
`;

describe('/mcp: card_import_statement', () => {
  it('simula, grava em live, liga o pagamento ao banco e reimportar não duplica', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    h.d
      .prepare(
        "INSERT INTO bank_lines (id, account, date, description, amount_cents, balance_cents, seq, stmt, imported_at) VALUES ('b1', 'SIMPLES', '2030-04-10', 'CARTAO CREDITO', -5000, 100, 1, '2030-04', 'x')",
      )
      .run();
    const plan = (await call(h, token, 'card_import_statement', { text: STATEMENT })).data;
    expect(plan).toMatchObject({
      applied: false,
      items: [{ stmt: '2030-04', existing: false, lines: 2, newLines: 2, payments: 1 }],
    });
    expect(h.d.prepare('SELECT COUNT(*) AS n FROM card_statements').get()).toEqual({ n: 0 });
    expect((await call(h, token, 'card_import_statement', { text: STATEMENT, apply: true })).isError).toBe(true);
    live(h);
    expect(
      (await call(h, token, 'card_import_statement', { text: STATEMENT, apply: true, file: 'x.pdf' })).data,
    ).toMatchObject({
      applied: true,
    });
    expect(h.d.prepare('SELECT stmt, status, n_lines, file FROM card_statements').get()).toEqual({
      stmt: '2030-04',
      status: 'pendente',
      n_lines: 2,
      file: 'x.pdf',
    });
    expect(h.d.prepare('SELECT COUNT(*) AS n FROM card_lines').get()).toEqual({ n: 2 });
    expect(h.d.prepare("SELECT target_id FROM links WHERE kind = 'card_payment'").all()).toEqual([{ target_id: 'b1' }]);
    const again = (await call(h, token, 'card_import_statement', { text: STATEMENT, apply: true })).data;
    expect(again).toMatchObject({ items: [{ existing: true, newLines: 0 }] });
    expect(h.d.prepare('SELECT COUNT(*) AS n FROM card_lines').get()).toEqual({ n: 2 });
    expect((await call(h, token, 'card_import_statement', { text: 'nada' })).isError).toBe(true);
  });
});
