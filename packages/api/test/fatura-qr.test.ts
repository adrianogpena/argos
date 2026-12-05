import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

type H = ReturnType<typeof harness>;

const QR =
  'A:500000000*B:999999990*C:PT*D:FT*E:N*F:20261205*G:FT EXEMPLO/123*H:EXMP1234-123*I1:PT*I7:8.13*I8:1.87*N:1.87*O:10.00*Q:AbCd*R:1234';
const QR_ID = '500000000-EXMP1234-123';
const QR_DIFF = QR.replace('O:10.00', 'O:12.00').replace('H:EXMP1234-123', 'H:EXMP1234-124');

const live = (h: H) => h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
const count = (h: H, sql: string) => (h.d.prepare(sql).get() as { n: number }).n;
const expense = (h: H, id: string, date: string, cents: number) => {
  h.d.prepare("INSERT OR IGNORE INTO categories (name, sort, builtin) VALUES ('Mercado', 0, 1)").run();
  return h.d
    .prepare(
      "INSERT INTO expenses (id, date, amount_cents, category, source, auto, created_at, updated_at) VALUES (?, ?, ?, 'Mercado', 'bank', 1, 'x', 'x')",
    )
    .run(id, date, cents);
};
const setup = async () => {
  const h = harness();
  await live(h);
  const { token } = await h.addDevice('app');
  const send = (path: string, method: string, body?: unknown) => h.req(path, { method, token, body });
  const qr = (raw: string) => send('/api/fiscal-docs/qr', 'POST', { raw });
  return { h, token, send, qr };
};
const items = (...cents: number[]) =>
  cents.map((c, k) => ({ name: `ITEM EXEMPLO ${k + 1}`, unitCents: c, grossCents: c, netCents: c }));

describe('POST /api/fiscal-docs/qr', () => {
  it('lê o QR no servidor, confere os valores e liga ao gasto sem alterá-lo (decisão 10)', async () => {
    const { h, qr } = await setup();
    expense(h, 'e1', '2026-12-06', 1000);
    const before = h.d.prepare('SELECT * FROM expenses').all();
    const r = await qr(QR);
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ ok: true, id: QR_ID, check: 'ok', expenseId: 'e1' });
    expect(h.d.prepare('SELECT total_cents, check_result, from_qr, buyer_nif FROM fiscal_docs').get()).toMatchObject({
      total_cents: 1000,
      check_result: 'ok',
      from_qr: 1,
      buyer_nif: null,
    });
    expect(h.d.prepare('SELECT target_id, rule, confirmed FROM links').get()).toMatchObject({
      target_id: 'e1',
      rule: 'qr',
      confirmed: 0,
    });
    expect(h.d.prepare('SELECT * FROM expenses').all()).toEqual(before);
  });

  it('marca valores que não fecham e deixa sem gasto quando não há par', async () => {
    const { h, qr } = await setup();
    const r = await qr(QR_DIFF);
    expect(await r.json()).toMatchObject({ check: 'diff', expenseId: null });
    expect(count(h, 'SELECT count(*) AS n FROM links')).toBe(0);
  });

  it('recusa repetida e fatura já importada com itens (F-04)', async () => {
    const { h, send, qr } = await setup();
    expect((await qr(QR)).status).toBe(201);
    const dup = await qr(QR);
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ error: { details: { reason: 'duplicate' } } });
    h.d
      .prepare(
        "INSERT INTO receipts (id, store, date, paid_cents, source, updated_at) VALUES ('r9', 'Loja Exemplo', '2026-12-05', 2500, 'pdf', 'x')",
      )
      .run();
    const other = QR.replace('O:10.00', 'O:25.00').replace('H:EXMP1234-123', 'H:EXMP1234-200');
    const has = await qr(other);
    expect(has.status).toBe(409);
    expect(await has.json()).toMatchObject({ error: { details: { reason: 'has_receipt', store: 'Loja Exemplo' } } });
    expect(count(h, 'SELECT count(*) AS n FROM fiscal_docs')).toBe(1);
    expect((await send('/api/fiscal-docs/qr', 'POST', { raw: 'isto não é QR' })).status).toBe(400);
    expect((await send('/api/fiscal-docs/qr', 'POST', {})).status).toBe(400);
  });

  it('espelho recusa e o escopo cli não escreve', async () => {
    const h = harness();
    const app = await h.addDevice('app');
    const cli = await h.addDevice('cli');
    const post = (token: string) => h.req('/api/fiscal-docs/qr', { method: 'POST', token, body: { raw: QR } });
    expect((await post(app.token)).status).toBe(409);
    await live(h);
    expect((await post(cli.token)).status).toBe(403);
  });

  it('usa o nome do comerciante cadastrado como emitente', async () => {
    const { h, send, qr } = await setup();
    await send('/api/merchants/500000000', 'PUT', { name: 'Mercado Exemplo', category: 'Mercado' });
    await qr(QR);
    expect(h.d.prepare('SELECT issuer_name FROM fiscal_docs').get()).toMatchObject({ issuer_name: 'Mercado Exemplo' });
  });
});

describe('itens do talão (PUT refaz) e apagar', () => {
  it('grava, refaz com menos linhas e apaga tudo junto com a fatura (F-09, F-12)', async () => {
    const { h, send, qr } = await setup();
    await send('/api/merchants/500000000', 'PUT', { name: 'Mercado Exemplo', category: 'Mercado' });
    await qr(QR);
    const url = `/api/fiscal-docs/${QR_ID}/items`;
    const bad = await send(url, 'PUT', { items: items(400, 500) });
    expect(bad.status).toBe(422);
    const ok = await send(url, 'PUT', { items: items(400, 300, 300) });
    expect(ok.status).toBe(201);
    expect(count(h, 'SELECT count(*) AS n FROM receipt_lines')).toBe(3);
    expect(h.d.prepare('SELECT store, source, n_lines FROM receipts').get()).toMatchObject({
      store: 'Mercado Exemplo',
      source: 'qr-ocr',
      n_lines: 3,
    });
    const redo = await send(url, 'PUT', { items: items(600, 400) });
    expect(redo.status).toBe(200);
    expect(await redo.json()).toMatchObject({ replaced: true, lines: 2 });
    expect(count(h, 'SELECT count(*) AS n FROM receipts')).toBe(1);
    expect(count(h, 'SELECT count(*) AS n FROM receipt_lines')).toBe(2);
    expect((await send(url, 'POST', { items: items(600, 400) })).status).toBe(409);

    expect((await send(`/api/fiscal-docs/${QR_ID}`, 'DELETE')).status).toBe(200);
    expect(count(h, 'SELECT count(*) AS n FROM receipts')).toBe(0);
    expect(count(h, 'SELECT count(*) AS n FROM receipt_lines')).toBe(0);
    expect(count(h, 'SELECT count(*) AS n FROM links')).toBe(0);
  });

  it('aceita diferença de 1 centavo como o v1 e guarda talão de PDF ao apagar a fatura', async () => {
    const { h, send, qr } = await setup();
    await qr(QR);
    expect((await send(`/api/fiscal-docs/${QR_ID}/items`, 'PUT', { items: items(500, 501) })).status).toBe(201);
    h.d
      .prepare(
        "INSERT INTO receipts (id, store, date, paid_cents, source, fiscal_doc_id, updated_at) VALUES ('rp', 'Loja', '2026-12-05', 1, 'pdf', ?, 'x')",
      )
      .run(QR_ID);
    await send(`/api/fiscal-docs/${QR_ID}`, 'DELETE');
    expect(h.d.prepare('SELECT id, fiscal_doc_id FROM receipts').all()).toEqual([{ id: 'rp', fiscal_doc_id: null }]);
  });
});

describe('GET /api/fiscal-docs e relatórios do mercado', () => {
  it('lista com o gasto ligado e os itens', async () => {
    const { h, send, qr } = await setup();
    expense(h, 'e1', '2026-12-06', 1000);
    await qr(QR);
    await send(`/api/fiscal-docs/${QR_ID}/items`, 'PUT', { items: items(400, 600) });
    const r = (await (await send('/api/fiscal-docs?month=2026-12', 'GET')).json()) as {
      items: Record<string, unknown>[];
    };
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      id: QR_ID,
      totalCents: 1000,
      check: 'ok',
      expenseId: 'e1',
      expCategory: 'Mercado',
      expAuto: 1,
      nItems: 2,
    });
    expect(r.items[0]?.receiptId).toBeTruthy();
  });

  it('relatório traz essencial/flexível e talões sem gasto; preço × volume compara dois meses', async () => {
    const { h, send } = await setup();
    const rc = (id: string, month: string) =>
      h.d
        .prepare(
          "INSERT INTO receipts (id, store, date, paid_cents, source, updated_at) VALUES (?, 'Mercado Exemplo', ?, 0, 'pdf', 'x')",
        )
        .run(id, `${month}-10`);
    const line = (id: string, rid: string, net: number, qty: number, need: string) =>
      h.d
        .prepare(
          "INSERT INTO receipt_lines (id, receipt_id, seq, kind, name, pkey, qty, net_cents, need, updated_at) VALUES (?, ?, 1, 'item', 'LEITE EXEMPLO', 'leite exemplo', ?, ?, ?, 'x')",
        )
        .run(id, rid, qty, net, need);
    rc('ra', '2026-10');
    rc('rb', '2026-11');
    line('la', 'ra', 100, 1, 'essential');
    line('lb', 'rb', 240, 2, 'flexible');
    const rep = (await (await send('/api/reports/receipts?month=2026-11', 'GET')).json()) as {
      needs: { need: string; netCents: number }[];
      unlinked: number;
    };
    expect(rep.needs).toEqual([{ need: 'flexible', netCents: 240 }]);
    expect(rep.unlinked).toBe(1);
    const pv = (await (await send('/api/reports/receipts/price-volume?a=2026-10&b=2026-11', 'GET')).json()) as Record<
      string,
      unknown
    >;
    expect(pv).toMatchObject({ totalACents: 100, totalBCents: 240, diffCents: 140, priceCents: 40, volumeCents: 100 });
    expect((await send('/api/reports/receipts/price-volume?a=2026-10', 'GET')).status).toBe(400);
  });
});
