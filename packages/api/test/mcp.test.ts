import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

type H = ReturnType<typeof harness>;
type Rpc = { jsonrpc: string; id?: number; result?: Record<string, unknown>; error?: { code: number } };

const rpc = async (h: H, token: string, method: string, params?: unknown, id = 1): Promise<Rpc> =>
  (await (
    await h.req('/mcp', { method: 'POST', token, body: { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) } })
  ).json()) as Rpc;

const call = async (h: H, token: string, name: string, args: unknown = {}) => {
  const r = (await rpc(h, token, 'tools/call', { name, arguments: args })).result as {
    isError?: boolean;
    content: { text: string }[];
  };
  const body = (r.content[0] as { text: string }).text;
  return { isError: !!r.isError, data: r.isError ? body : JSON.parse(body) };
};

const seed = (h: H) => {
  const { d } = h;
  d.prepare("INSERT INTO categories (name, sort, builtin) VALUES ('Mercado', 1, 1), ('Casa', 2, 1)").run();
  const exp = d.prepare(
    "INSERT INTO expenses (id, date, amount_cents, category, need, source, auto, motivo, merchant_key, created_at, updated_at) VALUES (?, ?, ?, ?, '', 'bank', 1, 'palpite', ?, 'x', 'x')",
  );
  exp.run('p1', '2026-12-01', 1000, 'Mercado', 'loja a');
  exp.run('p2', '2026-12-02', 2000, 'Mercado', 'loja a');
  exp.run('p3', '2026-11-02', 5000, 'Casa', 'loja b');
  d.prepare(
    "INSERT INTO bank_lines (id, account, date, description, amount_cents, balance_cents, seq, stmt, imported_at) VALUES ('b1', 'SIMPLES', '2026-12-02', 'COMPRA X', -700, 9300, 1, '2026-12', 'x')",
  ).run();
};

describe('/mcp: protocolo e acesso', () => {
  it('só escopo mcp e admin; sem token 401; Origin de fora 403; GET 405', async () => {
    const h = harness();
    const body = { jsonrpc: '2.0', id: 1, method: 'ping' };
    expect((await h.req('/mcp', { method: 'POST', body })).status).toBe(401);
    expect((await h.req('/mcp', { method: 'POST', token: (await h.addDevice('app')).token, body })).status).toBe(403);
    expect((await h.req('/mcp', { method: 'POST', token: (await h.addDevice('cli')).token, body })).status).toBe(403);
    const { token } = await h.addDevice('mcp');
    expect((await h.req('/mcp', { method: 'POST', token, body })).status).toBe(200);
    expect(
      (await h.req('/mcp', { method: 'POST', token, body, headers: { origin: 'https://x.example' } })).status,
    ).toBe(403);
    expect((await h.req('/mcp', { token })).status).toBe(405);
    expect((await h.req('/mcp', { method: 'POST', token: (await h.addDevice('admin')).token, body })).status).toBe(200);
  });

  it('initialize negocia a versão, notificação devolve 202 e método desconhecido dá -32601', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    const init = await rpc(h, token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    });
    expect(init.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'argos' },
    });
    expect((await rpc(h, token, 'initialize', { protocolVersion: '1999-01-01' })).result?.protocolVersion).toBe(
      '2025-11-25',
    );
    const note = await h.req('/mcp', {
      method: 'POST',
      token,
      body: { jsonrpc: '2.0', method: 'notifications/initialized' },
    });
    expect(note.status).toBe(202);
    expect((await rpc(h, token, 'resources/list')).error?.code).toBe(-32601);
    const bad = await h.req('/mcp', { method: 'POST', token, body: { nope: true } });
    expect(bad.status).toBe(400);
  });

  it('tools/list traz as ferramentas; só as de leitura são readOnly', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    const { tools } = (await rpc(h, token, 'tools/list')).result as {
      tools: { name: string; inputSchema: { type: string }; annotations: { readOnlyHint: boolean } }[];
    };
    expect(tools.map((t) => t.name).sort()).toEqual([
      'bank_import_lines',
      'bank_month_report',
      'bank_month_validate',
      'bank_months',
      'card_expenses',
      'card_import_statement',
      'card_month',
      'card_months',
      'card_tan',
      'card_validate',
      'expenses_confirm',
      'expenses_drop',
      'expenses_groups',
      'expenses_import',
      'expenses_label',
      'expenses_review',
      'fuel_link',
      'health_import_exam',
      'health_list',
      'income_rebuild',
      'receipts_compare',
      'receipts_import',
      'receipts_lines',
      'receipts_report',
      'receipts_set_need',
      'reconcile_run',
      'rule_set',
      'rules_list',
      'status',
      'tolls_import',
    ]);
    expect(tools.every((t) => t.inputSchema.type === 'object')).toBe(true);
    expect(
      tools
        .filter((t) => !t.annotations.readOnlyHint)
        .map((t) => t.name)
        .sort(),
    ).toEqual([
      'bank_import_lines',
      'bank_month_validate',
      'card_expenses',
      'card_import_statement',
      'card_validate',
      'expenses_confirm',
      'expenses_drop',
      'expenses_import',
      'expenses_label',
      'fuel_link',
      'health_import_exam',
      'income_rebuild',
      'receipts_import',
      'receipts_set_need',
      'reconcile_run',
      'rule_set',
      'tolls_import',
    ]);
  });

  it('aceita lote de mensagens', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    const res = await h.req('/mcp', {
      method: 'POST',
      token,
      body: [
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'ping' },
      ],
    });
    expect(((await res.json()) as Rpc[]).map((r) => r.id)).toEqual([1, 2]);
  });
});

describe('/mcp: ferramentas', () => {
  it('status e rules_list', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'mirror')").run();
    expect((await call(h, token, 'status')).data).toMatchObject({ mode: 'mirror', lastSync: null });
    expect((await call(h, token, 'rules_list')).data.categories.map((c: { name: string }) => c.name)).toEqual([
      'Mercado',
      'Casa',
    ]);
  });

  it('expenses_review agrupa por comerciante, maior total primeiro, e filtra por mês', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    const all = (await call(h, token, 'expenses_review')).data;
    expect(all.count).toBe(3);
    expect(all.groups.map((g: { key: string; n: number; totalCents: number }) => [g.key, g.n, g.totalCents])).toEqual([
      ['loja b', 1, 5000],
      ['loja a', 2, 3000],
    ]);
    const dec = (await call(h, token, 'expenses_review', { month: '2026-12', limit: 1 })).data;
    expect(dec).toMatchObject({ count: 1, truncated: true });
  });

  it('bank_months e bank_month_report (linhas só com lines=true)', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    expect((await call(h, token, 'bank_months')).data).toEqual([
      expect.objectContaining({ month: '2026-12', lines: 1 }),
    ]);
    const short = (await call(h, token, 'bank_month_report', { month: '2026-12' })).data;
    expect(short.report.debitLines).toBeUndefined();
    expect(short.report.outside.n).toBe(1);
    expect(
      (await call(h, token, 'bank_month_report', { month: '2026-12', lines: true })).data.report.debitLines,
    ).toHaveLength(1);
  });

  it('erros viram resultado isError, e ferramenta desconhecida vira erro de protocolo', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    expect((await call(h, token, 'bank_month_report', { month: '2026-13' })).isError).toBe(true);
    expect((await call(h, token, 'bank_month_report', { month: '2026-01' })).isError).toBe(true);
    expect((await call(h, token, 'expenses_review', { limit: 9999 })).isError).toBe(true);
    expect((await rpc(h, token, 'tools/call', { name: 'rm_rf' })).error?.code).toBe(-32602);
  });
});

describe('/mcp: ferramentas de escrita', () => {
  const decision = { decisions: [{ key: 'loja a', category: 'Mercado', need: 'essential', confirm: true }] };
  const row = (h: H, id: string) =>
    h.d.prepare('SELECT auto, motivo, need, rev FROM expenses WHERE id = ?').get(id) as Record<string, unknown>;

  it('expenses_confirm sem apply só devolve o plano, mesmo em modo espelho', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    const r = (await call(h, token, 'expenses_confirm', decision)).data;
    expect(r).toMatchObject({ applied: false, confirmed: 2, updates: 2, rules: 1, errors: [] });
    expect(row(h, 'p1')).toMatchObject({ auto: 1, rev: 1 });
    expect(h.d.prepare('SELECT count(*) AS n FROM expense_rules').get()).toEqual({ n: 0 });
  });

  it('apply em modo espelho recusa e não grava nada', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    const r = await call(h, token, 'expenses_confirm', { ...decision, apply: true });
    expect(r.isError).toBe(true);
    expect(r.data).toContain('mirror_readonly');
    expect(row(h, 'p1')).toMatchObject({ auto: 1 });
  });

  it('apply em modo live confirma os lançamentos, grava a regra e a auditoria', async () => {
    const h = harness();
    seed(h);
    h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    const { token } = await h.addDevice('mcp');
    const r = await call(h, token, 'expenses_confirm', { ...decision, apply: true });
    expect(r.data).toMatchObject({ applied: true, confirmed: 2 });
    expect(row(h, 'p1')).toMatchObject({ auto: 0, motivo: null, need: 'essential', rev: 2 });
    expect(row(h, 'p3')).toMatchObject({ auto: 1, rev: 1 });
    expect(h.d.prepare("SELECT category, need, rev FROM expense_rules WHERE key = 'loja a'").get()).toEqual({
      category: 'Mercado',
      need: 'essential',
      rev: 1,
    });
    expect(h.d.prepare("SELECT count(*) AS n FROM audit_log WHERE entity = 'expense'").get()).toEqual({ n: 2 });
  });

  it('decisão inválida bloqueia o lote inteiro', async () => {
    const h = harness();
    seed(h);
    h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    const { token } = await h.addDevice('mcp');
    const bad = {
      decisions: [...decision.decisions, { key: 'nao-existe', category: 'Casa', confirm: true }],
      apply: true,
    };
    const r = await call(h, token, 'expenses_confirm', bad);
    expect(r.isError).toBe(true);
    expect(row(h, 'p1')).toMatchObject({ auto: 1 });
  });

  it('rule_set simula, recusa em espelho e grava em live', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    const dry = (await call(h, token, 'rule_set', { key: 'loja a', category: 'Casa', tag: 'Luz' })).data;
    expect(dry).toMatchObject({ applied: false, existed: false, after: { category: 'Casa', tag: 'Luz' } });
    expect((await call(h, token, 'rule_set', { key: 'loja a', category: 'Casa', apply: true })).isError).toBe(true);
    h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    expect((await call(h, token, 'rule_set', { key: 'loja a', category: 'Casa', apply: true })).data.applied).toBe(
      true,
    );
    expect((await call(h, token, 'rule_set', { key: 'loja a', skip: true, apply: true })).data).toMatchObject({
      existed: true,
      before: { category: 'Casa' },
    });
    expect(h.d.prepare("SELECT category, skip, rev FROM expense_rules WHERE key = 'loja a'").get()).toEqual({
      category: 'Casa',
      skip: 1,
      rev: 2,
    });
  });
});

describe('/mcp: ferramentas de importação', () => {
  const linhas = {
    stmt: '2026-11',
    lines: [{ account: 'Conta', date: '2026-11-03', desc: 'COMPRA LOJA EXEMPLO', amountCents: -1250, seq: 1 }],
  };

  it('simulam por padrão; apply grava em modo live e recusa em espelho', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    const sim = await call(h, token, 'bank_import_lines', linhas);
    expect(sim.data).toMatchObject({ dryRun: true, applied: false, counts: { new: 1 } });
    const esp = await call(h, token, 'bank_import_lines', { ...linhas, apply: true });
    expect(esp.isError).toBe(true);
    h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    const ok = await call(h, token, 'bank_import_lines', { ...linhas, apply: true });
    expect(ok.data).toMatchObject({ applied: true });
    const exp = await call(h, token, 'expenses_import', {
      entries: [{ date: '2026-11-03', amountCents: 1250, desc: 'LOJA EXEMPLO', category: 'Casa' }],
      apply: true,
    });
    expect(exp.data).toMatchObject({ applied: true, counts: { new: 1 } });
    expect((h.d.prepare('SELECT count(*) AS n FROM expenses').get() as { n: number }).n).toBe(1);
  });
});

describe('/mcp: Saúde, talões e validação de mês', () => {
  it('health_import_exam simula por padrão, grava com apply e ignora repetidos', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    h.d
      .prepare(
        "INSERT INTO health_members (id, name, kind, rev, updated_at) VALUES ('m1', 'Fulano Exemplo', 'human', 1, 'x')",
      )
      .run();
    const laudo = {
      member: 'm1',
      exam: { date: '2026-11-10', lab: 'Lab Exemplo', episode: 'ep1' },
      results: [
        { test: 'hba1c', value: '5,4', low: 4, high: 5.6 },
        { test: 'acr', text: 'Negativo', flag: 'ok' },
      ],
    };
    const n = (t: string) => (h.d.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
    const dry = await call(h, token, 'health_import_exam', laudo);
    expect(dry.data).toMatchObject({ dryRun: true, applied: false });
    expect(n('health_results')).toBe(0);
    const ok = await call(h, token, 'health_import_exam', { ...laudo, apply: true });
    expect(ok.data).toMatchObject({ applied: true });
    expect(n('health_exams')).toBe(1);
    expect(n('health_results')).toBe(2);
    const again = await call(h, token, 'health_import_exam', { ...laudo, apply: true });
    expect(again.data).toMatchObject({ applied: false, counts: { 'health_results:repeated': 2 } });
    expect(n('health_results')).toBe(2);
    const bad = await call(h, token, 'health_import_exam', { ...laudo, results: [{ test: 'xyz', value: 1 }] });
    expect(bad.isError).toBe(true);
    const nomember = await call(h, token, 'health_import_exam', { ...laudo, member: 'zz' });
    expect(nomember.isError).toBe(true);
  });

  it('tolls_import simula por padrão, grava com apply e ignora repetidas (C-20)', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    const head =
      'IDENTIFICADOR;MATRÍCULA;REFERÊNCIA MB;DATA ENTRADA;HORA ENTRADA;ENTRADA;DATA SAÍDA;HORA SAÍDA;SAÍDA;VALOR;VALOR DESCONTO;TAXA IVA;OPERADOR;SERVIÇO;DATA PAGAMENTO;CARTAO N.º;';
    const csv = [
      'DOCUMENTO N.º;000000001',
      '',
      head,
      '1;00-AA-00;1;2024-01-13;09:56;Praça A;2024-01-13;10:18;Praça B;3,90;0,00;23;Op (B1);Portagens;2024-01-21;1;',
      '1;00-AA-00;1;12-02-2024;12:00;;12-02-2024;13:30;PQ Exemplo;1,80;0,00;23;Op (BN);Estacionamento em Parques;21-02-2024;1;',
      '',
    ].join('\n');
    const n = () => (h.d.prepare('SELECT count(*) AS n FROM car_tolls').get() as { n: number }).n;
    const dry = await call(h, token, 'tolls_import', { csv });
    expect(dry.data).toMatchObject({ dryRun: true, applied: false });
    expect(n()).toBe(0);
    const ok = await call(h, token, 'tolls_import', { csv, apply: true });
    expect(ok.data).toMatchObject({ applied: true });
    expect(n()).toBe(2);
    expect(h.d.prepare('SELECT kind, amount_cents FROM car_tolls ORDER BY date').all()).toEqual([
      { kind: 'toll', amount_cents: 390 },
      { kind: 'parking', amount_cents: 180 },
    ]);
    await call(h, token, 'tolls_import', { csv, apply: true });
    expect(n()).toBe(2);
  });

  it('health_list, receipts_report e receipts_compare leem sem gravar', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    h.d
      .prepare(
        "INSERT INTO health_members (id, name, kind, rev, updated_at) VALUES ('m1', 'Fulano Exemplo', 'human', 1, 'x')",
      )
      .run();
    h.d
      .prepare(
        "INSERT INTO health_measures (id, member_id, metric, value, date, updated_at) VALUES ('a', 'm1', 'weight', 70, '2026-12-01', 'x')",
      )
      .run();
    h.d
      .prepare(
        "INSERT INTO receipts (id, store, date, paid_cents, source, updated_at) VALUES ('r1', 'Loja Exemplo', '2026-12-01', 1500, 'pdf', 'x')",
      )
      .run();
    const list = await call(h, token, 'health_list', { member: 'm1' });
    expect(list.data).toMatchObject({
      members: [{ id: 'm1' }],
      exams: [],
      measures: [{ metric: 'weight', value: 70 }],
    });
    expect((await call(h, token, 'receipts_report', { month: '2026-12' })).data).toMatchObject({
      stores: [{ store: 'Loja Exemplo', paidCents: 1500 }],
    });
    expect((await call(h, token, 'receipts_compare')).data).toMatchObject({
      items: [{ month: '2026-12', receipts: { n: 1 }, diffCents: 1500 }],
    });
  });

  it('bank_month_validate: simula por padrão; apply em modo espelho recusa; live grava', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    h.d
      .prepare(
        "INSERT INTO bank_lines (id, account, date, description, amount_cents, balance_cents, seq, stmt, imported_at) VALUES ('b1', 'SIMPLES', '2026-11-05', 'X', -1000, 9000, 1, '2026-11', 'x')",
      )
      .run();
    expect((await call(h, token, 'bank_month_validate', { month: '2026-11' })).data).toMatchObject({
      applied: false,
      to: 'validado',
      unbalanced: [],
    });
    expect((await call(h, token, 'bank_month_validate', { month: '2026-11', apply: true })).isError).toBe(true);
    expect(h.d.prepare('SELECT count(*) AS n FROM bank_months').get()).toEqual({ n: 0 });
    h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    expect((await call(h, token, 'bank_month_validate', { month: '2026-11', apply: true })).data).toMatchObject({
      applied: true,
    });
    expect(h.d.prepare('SELECT status FROM bank_months').get()).toEqual({ status: 'validado' });
    expect((await call(h, token, 'bank_month_validate', { month: '2030-01' })).isError).toBe(true);
  });
});

describe('/mcp: grupos, rótulos e apagar', () => {
  const live = (h: H) => h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
  const lbl = (h: H, id: string) => h.d.prepare('SELECT label, auto, category FROM expenses WHERE id = ?').get(id);

  it('expenses_groups agrupa por comerciante e filtra mês e pendentes', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    const all = (await call(h, token, 'expenses_groups')).data;
    expect(all).toMatchObject({
      total: 2,
      expenses: 3,
      groups: [
        { key: 'loja b', n: 1 },
        { key: 'loja a', n: 2, totalCents: 3000 },
      ],
    });
    const nov = (await call(h, token, 'expenses_groups', { month: '2026-11' })).data;
    expect(nov).toMatchObject({ total: 1, groups: [{ key: 'loja b' }] });
  });

  it('expenses_label simula, recusa em espelho e em live só muda o rótulo', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    const labels = [{ key: 'loja a', label: 'Supermercado' }];
    expect((await call(h, token, 'expenses_label', { labels })).data).toMatchObject({ applied: false, labeled: 2 });
    expect((await call(h, token, 'expenses_label', { labels, apply: true })).isError).toBe(true);
    expect(lbl(h, 'p1')).toMatchObject({ label: null });
    live(h);
    expect((await call(h, token, 'expenses_label', { labels, apply: true })).data).toMatchObject({ applied: true });
    expect(lbl(h, 'p1')).toEqual({ label: 'Supermercado', auto: 1, category: 'Mercado' });
    expect(
      (await call(h, token, 'expenses_label', { labels: [{ key: 'nao-existe', label: 'x' }], apply: true })).isError,
    ).toBe(true);
    expect((await call(h, token, 'expenses_label', { labels: [{ label: 'x' }] })).isError).toBe(true);
  });

  it('expenses_drop: confirm repete a chave, só extrato do banco, só em live', async () => {
    const h = harness();
    seed(h);
    const { token } = await h.addDevice('mcp');
    const args = { key: 'loja a', from: '2026-12', to: '2026-12' };
    expect((await call(h, token, 'expenses_drop', args)).data).toMatchObject({
      applied: false,
      count: 2,
      totalCents: 3000,
    });
    expect((await call(h, token, 'expenses_drop', { ...args, apply: true, confirm: 'loja a' })).isError).toBe(true);
    live(h);
    expect((await call(h, token, 'expenses_drop', { ...args, apply: true })).isError).toBe(true);
    expect((await call(h, token, 'expenses_drop', { ...args, apply: true, confirm: 'outra' })).isError).toBe(true);
    expect(h.d.prepare('SELECT count(*) AS n FROM expenses').get()).toEqual({ n: 3 });
    expect((await call(h, token, 'expenses_drop', { ...args, apply: true, confirm: 'loja a' })).data).toMatchObject({
      applied: true,
      count: 2,
    });
    expect(h.d.prepare('SELECT count(*) AS n FROM expenses').get()).toEqual({ n: 1 });
    expect(h.d.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'delete'").get()).toEqual({ n: 2 });
  });
});
