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
const count = (h: H, sql: string) => (h.d.prepare(sql).get() as { n: number }).n;
const expense = (
  h: H,
  id: string,
  date: string,
  cents: number,
  category: string | null = null,
  label: string | null = null,
) =>
  h.d
    .prepare(
      "INSERT INTO expenses (id, date, amount_cents, category, label, source, auto, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'bank', 1, 'x', 'x')",
    )
    .run(id, date, cents, category, label);

const PINGO = `EXEMPLO
Artigos
MERCEARIA + PET FOOD
E ARROZ EXEMPLO 1KG 1,50
Poupança Imediata (0,30)
LEITE
C LT UHT EXEMPLO PD 6 5,40
TALHO
C FRANGO EXEMPLO PD 0,500 X 6,00 3,00
PADARIA/PASTELARIA
E PÃO DE QUEIJO UN 3 X 0,30 0,90
BEBIDAS
E ºCOLA ZERO LATA 33 0,90
DEPÓSITO VOLTA
I ºVALOR DEPÓSITO 0,10
-------------------------------------------------
ºTotal Depósito Volta = 0,10
-------------------------------------------------
Resumo
TOTAL 11,80
TOTAL POUPANÇA (0,30)
TOTAL A PAGAR 11,50
Pagamentos
TOTAL PAGO 11,50
Multibanco 11,50
Resumo IVA
Taxa Valor s/IVA Valor IVA Valor c/IVA
C 6% 7,92 0,48 8,40
E 23% 2,27 0,52 2,79
I 0% 0,10 0,00 0,10
003304 2026-03-05 18:10 0765 0065 0730
-------------------------------------------------
PINGO DOCE
730-EXEMPLO
Terminal Pagamento Automático: 00000000
26-03-05 18:09:53 Per074 Tr005 Msg996
CARTAO: ****1234 TC:AAAA
Visa Credit
Fatura Simplificada FS 07300652603050929/000001`;

const doc = {
  nif: '500000000',
  date: '2026-11-05',
  atcud: 'ABC-1',
  totalCents: 1000,
  issuerName: 'Mercado Exemplo',
  fromQr: true,
};
const items = [
  { name: 'ARROZ EXEMPLO', unitCents: 400, grossCents: 400, netCents: 400 },
  { name: 'LEITE EXEMPLO', unitCents: 600, grossCents: 600, netCents: 600 },
];

describe('rotas fiscal-docs', () => {
  it('em espelho recusa gravar; cli não escreve', async () => {
    const h = harness();
    const app = await h.addDevice('app');
    const cli = await h.addDevice('cli');
    expect((await h.req('/api/fiscal-docs', { method: 'POST', token: app.token, body: doc })).status).toBe(409);
    await live(h);
    expect((await h.req('/api/fiscal-docs', { method: 'POST', token: cli.token, body: doc })).status).toBe(403);
  });

  it('cria, recusa repetido, grava itens só se a soma fecha e apaga', async () => {
    const h = harness();
    await live(h);
    const { token } = await h.addDevice('app');
    const post = (path: string, body: unknown) => h.req(path, { method: 'POST', token, body });
    const r = await post('/api/fiscal-docs', doc);
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: string };
    expect(id).toBe('500000000-ABC-1');
    expect((await post('/api/fiscal-docs', doc)).status).toBe(409);
    expect((await post('/api/fiscal-docs', { ...doc, atcud: undefined })).status).toBe(400);

    const bad = await post(`/api/fiscal-docs/${id}/items`, { items: [items[0]] });
    expect(bad.status).toBe(422);
    expect(await bad.json()).toMatchObject({ sumCents: 400, totalCents: 1000 });
    expect(count(h, 'SELECT count(*) AS n FROM receipts')).toBe(0);

    const ok = await post(`/api/fiscal-docs/${id}/items`, { items });
    expect(ok.status).toBe(201);
    expect(count(h, 'SELECT count(*) AS n FROM receipt_lines')).toBe(2);
    expect(h.d.prepare('SELECT source, fiscal_doc_id AS f FROM receipts').get()).toMatchObject({
      source: 'qr-ocr',
      f: id,
    });
    expect((await post(`/api/fiscal-docs/${id}/items`, { items })).status).toBe(409);
    expect((await post('/api/fiscal-docs/nao-existe/items', { items })).status).toBe(404);

    expect((await h.req(`/api/fiscal-docs/${id}`, { method: 'DELETE', token })).status).toBe(200);
    expect(count(h, 'SELECT count(*) AS n FROM fiscal_docs')).toBe(0);
    expect(count(h, 'SELECT count(*) AS n FROM receipts')).toBe(0);
    expect(count(h, 'SELECT count(*) AS n FROM receipt_lines')).toBe(0);
    expect((await h.req(`/api/fiscal-docs/${id}`, { method: 'DELETE', token })).status).toBe(404);
  });
});

describe('vínculo talão↔nota', () => {
  it('liga talões a notas, ignora os já ligados e protege o talão de PDF ao refazer itens', async () => {
    const h = harness();
    await live(h);
    const { token } = await h.addDevice('app');
    const post = (path: string, body: unknown) => h.req(path, { method: 'POST', token, body });
    const { id } = (await (await post('/api/fiscal-docs', doc)).json()) as { id: string };
    h.d
      .prepare(
        "INSERT INTO receipts (id, store, date, paid_cents, source, updated_at) VALUES ('rp', 'Loja', '2026-12-05', 1000, 'pdf', 'x')",
      )
      .run();
    h.d
      .prepare(
        "INSERT INTO receipts (id, store, date, paid_cents, source, updated_at) VALUES ('rq', 'Loja', '2026-12-05', 1000, 'pdf', 'x')",
      )
      .run();
    const r = await post('/api/receipts/fiscal-links', {
      links: [
        { receiptId: 'rp', docId: id },
        { receiptId: 'rq', docId: id },
        { receiptId: 'nao', docId: id },
      ],
    });
    expect(await r.json()).toMatchObject({
      linked: 1,
      skipped: [
        { receiptId: 'rq', reason: 'doc_taken' },
        { receiptId: 'nao', reason: 'receipt_not_found' },
      ],
    });
    expect((await post('/api/receipts/fiscal-links', { links: [{ receiptId: 'rp', docId: id }] })).status).toBe(200);
    expect(count(h, 'SELECT count(*) AS n FROM receipts WHERE fiscal_doc_id IS NOT NULL')).toBe(1);
    const put = await h.req(`/api/fiscal-docs/${id}/items`, { method: 'PUT', token, body: { items } });
    expect(put.status).toBe(409);
    expect(count(h, "SELECT count(*) AS n FROM receipts WHERE id = 'rp'")).toBe(1);
  });
});

describe('ferramentas de faturas', () => {
  it('receipts_import simula, grava com vínculo e não duplica', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    expense(h, 'b1', '2026-03-07', 1150);
    expense(h, 'b2', '2026-03-05', 999);
    const args = { items: [{ text: PINGO, file: 'ficticio.pdf' }, { text: 'lixo' }] };
    const dry = await call(h, token, 'receipts_import', args);
    expect(dry.data.applied).toBe(false);
    expect(dry.data.items[0]).toMatchObject({ store: 'Pingo Doce', paidCents: 1150, lines: 6, existing: false });
    expect(dry.data.items[0].check.ok).toBe(true);
    expect(dry.data.items[0].link).toMatchObject({ targetId: 'b1' });
    expect(dry.data.items[1].error).toMatch(/parse/);
    expect((await call(h, token, 'receipts_import', { ...args, apply: true })).isError).toBe(true);

    await live(h);
    const w = await call(h, token, 'receipts_import', { ...args, apply: true });
    expect(w.data.applied).toBe(true);
    expect(count(h, 'SELECT count(*) AS n FROM receipts')).toBe(1);
    expect(count(h, 'SELECT count(*) AS n FROM receipt_lines')).toBe(6);
    expect(h.d.prepare('SELECT target_id AS t, rule FROM links').get()).toMatchObject({ t: 'b1', rule: 'receipt' });
    const again = await call(h, token, 'receipts_import', { ...args, apply: true });
    expect(again.data.items[0].existing).toBe(true);
    expect(again.data.applied).toBe(false);
    expect(count(h, 'SELECT count(*) AS n FROM receipts')).toBe(1);
  });

  it('receipts_lines lista e receipts_set_need altera só com apply', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    await live(h);
    await call(h, token, 'receipts_import', { items: [{ text: PINGO }], apply: true });
    const lines = await call(h, token, 'receipts_lines', { month: '2026-03' });
    expect(lines.data.items).toHaveLength(6);
    const cat = lines.data.items[0].category as string;
    const dry = await call(h, token, 'receipts_set_need', { category: cat, need: 'essential', match: 'arroz' });
    expect(dry.data).toMatchObject({ applied: false });
    expect(dry.data.matched).toBeGreaterThan(0);
    await call(h, token, 'receipts_set_need', { category: cat, need: 'essential', match: 'arroz', apply: true });
    const row = h.d
      .prepare("SELECT need, auto FROM receipt_lines WHERE category = ? AND lower(name) LIKE '%arroz%'")
      .get(cat);
    expect(row).toMatchObject({ need: 'essential', auto: 0 });
    const again = await call(h, token, 'receipts_set_need', { category: cat, need: 'essential', match: 'arroz' });
    expect(again.data.matched).toBe(0);
  });

  it('reconcile_run liga talões livres ao gasto de mesmo valor e não repete', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    await live(h);
    h.d
      .prepare(
        "INSERT INTO receipts (id, store, date, paid_cents, source, updated_at) VALUES ('r1', 'Mercado Exemplo', '2026-11-05', 1200, 'pdf', 'x'), ('r2', 'Mercado Exemplo', '2026-11-06', 1300, 'pdf', 'x')",
      )
      .run();
    expense(h, 'e1', '2026-11-07', 1200);
    const dry = await call(h, token, 'reconcile_run', { profile: 'receipt', month: '2026-11' });
    expect(dry.data).toMatchObject({ applied: false, docs: 2, proposed: 1, unmatched: 1 });
    expect(count(h, 'SELECT count(*) AS n FROM links')).toBe(0);
    const w = await call(h, token, 'reconcile_run', { profile: 'receipt', apply: true });
    expect(w.data.applied).toBe(true);
    expect(h.d.prepare('SELECT doc_id AS d, target_id AS t, confirmed FROM links').get()).toMatchObject({
      d: 'r1',
      t: 'e1',
      confirmed: 0,
    });
    expect((await call(h, token, 'reconcile_run', { profile: 'receipt' })).data).toMatchObject({
      docs: 1,
      proposed: 0,
    });
  });

  it('reconcile_run qr liga documentos fiscais; receipt e fiscal_doc não disputam o gasto', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    await live(h);
    h.d
      .prepare(
        "INSERT INTO fiscal_docs (id, nif, date, total_cents, from_qr, updated_at) VALUES ('d1', '500000000', '2026-11-05', 1200, 1, 'x')",
      )
      .run();
    h.d
      .prepare(
        "INSERT INTO receipts (id, store, date, paid_cents, source, updated_at) VALUES ('r1', 'M', '2026-11-05', 1200, 'pdf', 'x')",
      )
      .run();
    expense(h, 'e1', '2026-11-06', 1200);
    await call(h, token, 'reconcile_run', { profile: 'receipt', apply: true });
    const q = await call(h, token, 'reconcile_run', { profile: 'qr', apply: true });
    expect(q.data).toMatchObject({ proposed: 1 });
    expect(count(h, "SELECT count(*) AS n FROM links WHERE target_id = 'e1'")).toBe(2);
  });

  it('fuel_link recategoriza o gasto do posto e liga o abastecimento', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    await live(h);
    h.d
      .prepare("INSERT OR IGNORE INTO categories (name, sort, builtin) VALUES ('Transporte', 1, 0), ('Mercado', 2, 0)")
      .run();
    h.d
      .prepare(
        "INSERT INTO car_fuel (id, date, odometer_km, liters, total_cents, \"full\", updated_at) VALUES ('f1', '2026-11-01', 1000, 40, 6000, 1, 'x')",
      )
      .run();
    expense(h, 'e1', '2026-11-02', 6000, 'Mercado');
    const dry = await call(h, token, 'fuel_link');
    expect(dry.data).toMatchObject({ applied: false, linked: 1 });
    expect(dry.data.recategorized).toHaveLength(1);
    await call(h, token, 'fuel_link', { apply: true });
    expect(h.d.prepare("SELECT category, label, need, auto FROM expenses WHERE id = 'e1'").get()).toMatchObject({
      category: 'Transporte',
      label: 'Combustível',
      need: 'essential',
      auto: 0,
    });
    expect(h.d.prepare('SELECT kind, doc_id AS d, target_id AS t FROM links').get()).toMatchObject({
      kind: 'fuel',
      d: 'f1',
      t: 'e1',
    });
    expect((await call(h, token, 'fuel_link')).data).toMatchObject({ alreadyFuel: 1, recategorized: [] });
  });
});

describe('F-21: expenses_review mostra o NIF da fatura ligada', () => {
  it('inclui o documento ligado em cada gasto pendente e os NIFs de cada grupo', async () => {
    const h = harness();
    const { token } = await h.addDevice('mcp');
    h.d.prepare("INSERT INTO categories (name, sort, builtin) VALUES ('Mercado', 0, 1)").run();
    expense(h, 'e1', '2026-11-07', 1200, 'Mercado', null);
    expense(h, 'e2', '2026-11-08', 900, 'Mercado', null);
    h.d.prepare("INSERT INTO merchants (nif, name, updated_at) VALUES ('500000000', 'Mercado Exemplo', 'x')").run();
    h.d
      .prepare(
        "INSERT INTO fiscal_docs (id, nif, date, total_cents, from_qr, updated_at) VALUES ('d1', '500000000', '2026-11-05', 1200, 1, 'x')",
      )
      .run();
    h.d
      .prepare(
        "INSERT INTO links (kind, doc_table, doc_id, target_table, target_id, rule, confidence, created_at) VALUES ('fiscal_doc', 'fiscal_docs', 'd1', 'expenses', 'e1', 'qr', 1, 'x')",
      )
      .run();
    const r = (await call(h, token, 'expenses_review', { month: '2026-11' })).data;
    const byId = Object.fromEntries(r.items.map((e: { id: string }) => [e.id, e]));
    expect(byId.e1.doc).toEqual({ nif: '500000000', name: 'Mercado Exemplo', docId: 'd1' });
    expect(byId.e2.doc).toBeUndefined();
    expect(r.groups.flatMap((g: { nifs: string[] }) => g.nifs)).toEqual(['500000000']);
  });
});
