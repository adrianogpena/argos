import { linkPayments } from '@argos/core/card';
import type { BankLine } from '@argos/core/money';
import { describe, expect, it } from 'vitest';
import { loadBankMonth, validateMonth } from '../src/bank.js';
import { bankLinesSchema, expensesSchema, planBankLines, planExpenses, runPlan } from '../src/import.js';
import { applyIncome, planIncome } from '../src/income-rebuild.js';
import { completeCallback, startConnect, syncAll } from '../src/open-banking.js';
import { toBankLine } from '../src/rows.js';
import { harness, T0 } from './helpers.js';

const DAY = 86_400_000;
const IBAN_CASH = 'PT50000000000000000001234';
const IBAN_CARD = 'PT50000000000000000005678';

const pem = async (): Promise<string> => {
  const k = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', k.privateKey));
  return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
};

type Tx = Record<string, unknown>;
type Bank = {
  uids: { cash: string; card: string };
  cash: Tx[];
  card: Tx[];
  details: boolean;
  balances: unknown;
};

/** Enable Banking de mentira: conta à ordem e cartão fictícios; cada teste muda `bank` entre as sincronizações. */
const fakeBank = (bank: Bank): typeof fetch =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
    if (url.includes('/aspsps')) return json({ aspsps: [{ name: 'Activo Bank (Portugal)' }] });
    if (url.endsWith('/auth')) return json({ url: 'https://banco.exemplo/autorizar' });
    if (url.endsWith('/sessions'))
      return json({
        session_id: `sess-${bank.uids.cash}`,
        access: { valid_until: '2027-06-01T00:00:00Z' },
        accounts: [
          { uid: bank.uids.cash, account_id: { iban: IBAN_CASH }, cash_account_type: 'CACC' },
          { uid: bank.uids.card, account_id: { iban: IBAN_CARD }, cash_account_type: 'CARD' },
        ],
      });
    if (url.includes(`/accounts/${bank.uids.cash}/transactions`)) return json({ transactions: bank.cash });
    if (url.includes(`/accounts/${bank.uids.card}/transactions`)) return json({ transactions: bank.card });
    if (url.includes('/details') && bank.details)
      return json({ uid: 'x', account_id: { iban: IBAN_CASH }, name: 'Conta Exemplo', cash_account_type: 'CACC' });
    if (url.includes('/balances') && bank.balances) return json(bank.balances);
    return new Response('nope', { status: 404 });
  }) as typeof fetch;

const tx = (ref: string | null, date: string, amount: string, desc: string, dbit = true, extra: Tx = {}): Tx => ({
  status: 'BOOK',
  entry_reference: ref,
  booking_date: date,
  value_date: date,
  transaction_amount: { amount, currency: 'EUR' },
  credit_debit_indicator: dbit ? 'DBIT' : 'CRDT',
  remittance_information: [desc],
  ...extra,
});

const newBank = (over: Partial<Bank> = {}): Bank => ({
  uids: { cash: 'acc-1', card: 'acc-2' },
  cash: [],
  card: [],
  details: true,
  balances: {
    balances: [
      { balance_type: 'CLBD', balance_amount: { amount: '2487.50', currency: 'EUR' } },
      { balance_type: 'ITAV', balance_amount: { amount: '2400.00', currency: 'EUR' } },
    ],
  },
  ...over,
});

const connect = async (h: ReturnType<typeof harness>, env: Env, f: typeof fetch, at: number, since: string) => {
  await startConnect(env, f, at, 'https://x.exemplo/', { since });
  const state = (h.d.prepare('SELECT state FROM bank_auth ORDER BY expires_at DESC').get() as { state: string }).state;
  return completeCallback(env, f, at, { code: 'c', state });
};

type Env = ReturnType<typeof harness>['env'] & {
  ENABLE_BANKING_APP_ID: string;
  ENABLE_BANKING_PRIVATE_KEY: string;
  SITE_URL: string;
};
const makeEnv = async (h: ReturnType<typeof harness>): Promise<Env> => ({
  ...h.env,
  ENABLE_BANKING_APP_ID: 'app-ficticio',
  ENABLE_BANKING_PRIVATE_KEY: await pem(),
  SITE_URL: 'https://site.exemplo',
});

const setup = async () => {
  const h = harness();
  return { h, env: await makeEnv(h) };
};

const n = (h: ReturnType<typeof harness>, sql: string): number =>
  (h.d.prepare(`SELECT count(*) AS n FROM ${sql}`).get() as { n: number }).n;

const T = (day: number): number => T0 + day * DAY;
const MONTH = new Date(T0).toISOString().slice(0, 7);
const dateOf = (day: number): string => new Date(T(day)).toISOString().slice(0, 10);

describe('linhas da API como conta corrente', () => {
  it('a conta à ordem entra como SIMPLES; crédito vira entrada e débitos aparecem no relatório do mês', async () => {
    const { h, env } = await setup();
    const d = dateOf(1);
    const bank = newBank({
      cash: [
        tx('r1', d, '12.50', 'LOJA EXEMPLO'),
        tx('r2', d, '3.00', 'CAFE EXEMPLO'),
        tx('r3', d, '1500.00', 'VENCIMENTO EMPRESA EXEMPLO', false),
      ],
    });
    const f = fakeBank(bank);
    await connect(h, env, f, T(0), dateOf(0));
    expect(await syncAll(env, f, T(2))).toBe('3 linhas, 2 gastos');

    expect(n(h, "bank_lines WHERE account = 'SIMPLES'")).toBe(3);
    const inc = h.d.prepare('SELECT amount_cents, kind, source FROM income').all() as {
      amount_cents: number;
      kind: string;
      source: string;
    }[];
    expect(inc).toEqual([{ amount_cents: 150000, kind: 'salary', source: 'bank' }]);

    const r = await loadBankMonth(env.DB, d.slice(0, 7), T(2));
    expect(r?.report.site).toMatchObject({ n: 2, totalCents: 1550 });
    expect(r?.report.outside.n).toBe(0);
    expect(r?.report.incomeGroups).toHaveLength(1);
  });

  it('o pagamento do cartão liga a uma linha da API', async () => {
    const { h, env } = await setup();
    const d = dateOf(1);
    const f = fakeBank(newBank({ cash: [tx('r1', d, '250.00', 'PAGAMENTO CARTAO CREDITO EXEMPLO')] }));
    await connect(h, env, f, T(0), dateOf(0));
    await syncAll(env, f, T(2));
    const rows = h.d
      .prepare(
        "SELECT id, account, stmt, file, seq, date, description, amount_cents, balance_cents FROM bank_lines_active WHERE account = 'SIMPLES' AND amount_cents < 0",
      )
      .all() as Parameters<typeof toBankLine>[0][];
    const pairs = linkPayments(
      [
        {
          id: 'c1',
          stmt: MONTH,
          kind: 'payment',
          valueDate: d,
          amountCents: 25000,
          date: d,
          desc: 'PAGAMENTO',
          seq: 0,
          credit: true,
        },
      ] as unknown as Parameters<typeof linkPayments>[0],
      rows.map(toBankLine) as BankLine[],
    ).pairs;
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.bankLineId).toBe(rows[0]?.id);
  });

  it('nova autorização com uid diferente e releitura não duplicam linhas nem gastos', async () => {
    const { h, env } = await setup();
    const d = dateOf(1);
    const bank = newBank({ cash: [tx('r1', d, '12.50', 'LOJA EXEMPLO'), tx('r2', d, '3.00', 'CAFE EXEMPLO')] });
    await connect(h, env, fakeBank(bank), T(0), dateOf(0));
    await syncAll(env, fakeBank(bank), T(2));
    expect(n(h, 'bank_lines')).toBe(2);

    const reauth = newBank({ ...bank, uids: { cash: 'acc-9', card: 'acc-8' } });
    await connect(h, env, fakeBank(reauth), T(3), dateOf(0));
    await syncAll(env, fakeBank(reauth), T(4));
    await syncAll(env, fakeBank(reauth), T(5));
    expect(n(h, 'bank_lines')).toBe(2);
    expect(n(h, 'expenses')).toBe(2);
    expect(n(h, 'bank_line_raw')).toBe(2);
  });

  it('várias sincronizações no mês mantêm a ordem por data', async () => {
    const { h, env } = await setup();
    const bank = newBank({ cash: [tx('r1', dateOf(2), '1.00', 'B DIA 2')] });
    const f = () => fakeBank(bank);
    await connect(h, env, f(), T(0), dateOf(0));
    await syncAll(env, f(), T(3));
    bank.cash = [
      tx('r0', dateOf(1), '2.00', 'A DIA 1'),
      tx('r1', dateOf(2), '1.00', 'B DIA 2'),
      tx('r3', dateOf(3), '3.00', 'C DIA 3'),
    ];
    await syncAll(env, f(), T(4));
    const order = (
      h.d.prepare("SELECT description FROM bank_lines WHERE account = 'SIMPLES' ORDER BY seq").all() as {
        description: string;
      }[]
    ).map((r) => r.description);
    expect(order).toEqual(['A DIA 1', 'B DIA 2', 'C DIA 3']);
  });

  it('cartão: usa a data da compra e não duplica quando a referência muda a cada consulta', async () => {
    const { h, env } = await setup();
    const card = (ref: string) => [
      tx(`${ref}a`, dateOf(5), '8.00', 'COMPRA CARTAO UM', true, { transaction_date: dateOf(1) }),
      tx(`${ref}b`, dateOf(5), '9.00', 'COMPRA CARTAO DOIS', true, { transaction_date: dateOf(2) }),
    ];
    const bank = newBank({ card: card('x') });
    await connect(h, env, fakeBank(bank), T(0), dateOf(0));
    await syncAll(env, fakeBank(bank), T(6));
    bank.card = card('y');
    await syncAll(env, fakeBank(bank), T(7));
    const rows = h.d.prepare("SELECT date, account FROM bank_lines WHERE account <> 'SIMPLES' ORDER BY date").all() as {
      date: string;
      account: string;
    }[];
    expect(rows.map((r) => r.date)).toEqual([dateOf(1), dateOf(2)]);
    expect(rows[0]?.account).toContain('••5678');
    expect(n(h, 'expenses')).toBe(0);
  });

  it('campos extras ausentes ou nulos, e detalhes e saldos indisponíveis, não quebram a sincronização', async () => {
    const { h, env } = await setup();
    const bank = newBank({
      details: false,
      balances: null,
      cash: [
        tx(null, dateOf(1), '5.00', 'SEM REFERENCIA', true, {
          creditor: null,
          debtor: null,
          note: null,
          bank_transaction_code: null,
          merchant_category_code: null,
          exchange_rate: null,
        }),
      ],
    });
    const f = fakeBank(bank);
    await connect(h, env, f, T(0), dateOf(0));
    expect(await syncAll(env, f, T(2))).toBe('1 linhas, 1 gastos');
    await syncAll(env, f, T(3));
    expect(n(h, 'bank_lines')).toBe(1);
    expect(n(h, 'bank_api_snapshots')).toBe(0);
  });
});

describe('dados da API guardados', () => {
  it('guarda a transação inteira, os dados da conta e os saldos, sem IBAN completo', async () => {
    const { h, env } = await setup();
    const bank = newBank({
      cash: [
        tx('r1', dateOf(1), '5.00', 'LOJA', true, {
          merchant_category_code: '5411',
          debtor_account: { iban: IBAN_CASH },
        }),
        tx('r2', dateOf(1), '9.99', 'PENDENTE', true, { status: 'PDNG' }),
      ],
    });
    const f = fakeBank(bank);
    await connect(h, env, f, T(0), dateOf(0));
    await syncAll(env, f, T(2));
    await syncAll(env, f, T(3));

    const raw = h.d.prepare('SELECT line_id, payload FROM bank_line_raw').all() as {
      line_id: string;
      payload: string;
    }[];
    expect(raw).toHaveLength(2); // a linha e a pendente, uma vez cada
    expect(raw.some((r) => r.payload.includes('"merchant_category_code":"5411"'))).toBe(true);
    expect(raw.some((r) => r.line_id.startsWith('x'))).toBe(true);
    const all = JSON.stringify([...raw, ...(h.d.prepare('SELECT payload FROM bank_api_snapshots').all() as unknown[])]);
    expect(all).not.toContain('PT5000');
    expect(all).toContain('••1234');

    const kinds = h.d
      .prepare(
        "SELECT kind, count(*) AS c FROM bank_api_snapshots WHERE account = 'SIMPLES' GROUP BY kind ORDER BY kind",
      )
      .all() as { kind: string; c: number }[];
    expect(kinds).toEqual([
      { kind: 'balances', c: 2 },
      { kind: 'details', c: 1 },
    ]);
  });
});

describe('mês aguardando o extrato e conferência', () => {
  const importPdf = async (
    env: Env,
    stmt: string,
    lines: { date: string; desc: string; amountCents: number; balanceCents: number }[],
  ) =>
    runPlan(
      env.DB,
      await planBankLines(
        env.DB,
        bankLinesSchema.parse({
          stmt,
          file: 'extrato.pdf',
          lines: lines.map((l, i) => ({ account: 'SIMPLES', seq: i, ...l })),
        }),
        new Date(T(10)).toISOString(),
        null,
      ),
      true,
    );

  it('mês passado só com API fica aguardando extrato, sem saldo inventado, e não valida', async () => {
    const { h, env } = await setup();
    const d = '2026-11-10';
    const bank = newBank({ cash: [tx('r1', d, '12.50', 'LOJA EXEMPLO')] });
    const f = fakeBank(bank);
    await connect(h, env, f, T(0), d);
    await syncAll(env, f, T(1));
    const r = await loadBankMonth(env.DB, '2026-11', T(1));
    expect(r?.state.status).toBe('aguardando');
    expect(r?.report.accounts[0]).toMatchObject({
      source: 'api',
      openingCents: null,
      closingCents: null,
      balanced: null,
    });
    const v = await validateMonth(env.DB, new Date(T(1)).toISOString(), null, '2026-11', {});
    expect(v).toMatchObject({ ok: false, code: 'validation' });
  });

  it('extrato do mês: a conferência mostra o que não bate e a validação é recusada', async () => {
    const { h, env } = await setup();
    const d1 = '2026-11-10';
    const bank = newBank({
      cash: [tx('r1', d1, '12.50', 'LOJA EXEMPLO'), tx('r2', '2026-11-11', '3.00', 'CAFE EXEMPLO')],
    });
    const f = fakeBank(bank);
    await connect(h, env, f, T(0), d1);
    await syncAll(env, f, T(1));
    await importPdf(env, '2026-11', [
      { date: d1, desc: 'COMPRA LOJA EXEMPLO', amountCents: -1250, balanceCents: 98750 },
      { date: '2026-11-20', desc: 'COMPRA EXTRA EXEMPLO', amountCents: -500, balanceCents: 98250 },
    ]);
    const r = await loadBankMonth(env.DB, '2026-11', T(1));
    expect(r?.state.status).toBe('pendente');
    expect(r?.report.accounts).toHaveLength(1);
    expect(r?.report.accounts[0]).toMatchObject({ source: 'extrato', balanced: true });
    expect(r?.report.recon).toMatchObject({ matched: 1, ok: false });
    expect(r?.report.recon?.onlyApi).toHaveLength(1);
    expect(r?.report.recon?.onlyPdf).toHaveLength(1);
    const v = await validateMonth(env.DB, new Date(T(1)).toISOString(), null, '2026-11', {});
    expect(v).toMatchObject({ ok: false, code: 'validation' });
  });

  it('o extrato absorve o gasto e a entrada criados pela API, sem duplicar', async () => {
    const { h, env } = await setup();
    const d = '2026-11-10';
    const bank = newBank({
      cash: [
        tx('r1', d, '12.50', 'LOJA EXEMPLO'),
        tx('r2', '2026-11-12', '1500.00', 'VENCIMENTO EMPRESA EXEMPLO', false),
      ],
    });
    const f = fakeBank(bank);
    await connect(h, env, f, T(0), d);
    await syncAll(env, f, T(1));
    h.d.exec("INSERT INTO categories (name, sort) VALUES ('Mercado', 1)");
    h.d.exec("UPDATE expenses SET category = 'Mercado', auto = 0, label = 'Loja' WHERE origin = 'api'");
    h.d.exec('UPDATE income SET skip = 1');
    const apiIncomeId = (h.d.prepare('SELECT id FROM income').get() as { id: string }).id;

    await importPdf(env, '2026-11', [
      { date: d, desc: 'COMPRA 9999 LOJA EXEMPLO', amountCents: -1250, balanceCents: 98750 },
      { date: '2026-11-13', desc: 'VENCIMENTO EMPRESA EXEMPLO LDA', amountCents: 150000, balanceCents: 248750 },
    ]);
    const at = new Date(T(10)).toISOString();
    await runPlan(
      env.DB,
      await planExpenses(
        env.DB,
        expensesSchema.parse({ entries: [{ date: d, amountCents: 1250, desc: 'COMPRA 9999 LOJA EXEMPLO' }] }),
        at,
        null,
      ),
      true,
    );
    await applyIncome(env.DB, at, null, await planIncome(env.DB, []));

    const exp = h.d.prepare('SELECT category, label, origin FROM expenses').all() as {
      category: string;
      label: string;
      origin: string | null;
    }[];
    expect(exp).toEqual([{ category: 'Mercado', label: 'Loja', origin: null }]);
    const inc = h.d.prepare('SELECT id, skip FROM income').all() as { id: string; skip: number }[];
    expect(inc).toHaveLength(1);
    expect(inc[0]?.id).not.toBe(apiIncomeId);
    expect(inc[0]?.skip).toBe(1);
  });

  it('o extrato de outro mês não esconde as linhas da API do mês corrente', async () => {
    const { h, env } = await setup();
    const bank = newBank({ cash: [tx('r1', dateOf(1), '12.50', 'LOJA EXEMPLO')] });
    const f = fakeBank(bank);
    await connect(h, env, f, T(0), dateOf(0));
    await syncAll(env, f, T(2));
    await importPdf(env, '2026-10', [{ date: '2026-10-05', desc: 'ANTIGA', amountCents: -100, balanceCents: 9900 }]);
    expect(n(h, "bank_lines_active WHERE file = 'open-banking'")).toBe(1);
    const r = await loadBankMonth(env.DB, dateOf(1).slice(0, 7), T(2));
    expect(r?.state.status).toBe('aberto');
  });

  it('saldo esperado do mês aberto usa o fechamento do extrato anterior e o saldo atual do banco', async () => {
    const { h, env } = await setup();
    const cur = MONTH;
    const prev = new Date(Date.UTC(Number(cur.slice(0, 4)), Number(cur.slice(5)) - 2, 15)).toISOString().slice(0, 7);
    const bank = newBank({
      cash: [tx('r1', dateOf(1), '12.50', 'LOJA EXEMPLO'), tx('r2', dateOf(1), '1500.00', 'SALARIO EXEMPLO', false)],
    });
    const f = fakeBank(bank);
    await connect(h, env, f, T(0), dateOf(0));
    await syncAll(env, f, T(2));
    await importPdf(env, prev, [{ date: `${prev}-15`, desc: 'ANTIGA', amountCents: -100, balanceCents: 100000 }]);
    const r = await loadBankMonth(env.DB, cur, T(2));
    expect(r?.report.balanceCheck).toEqual({
      openingCents: 100000,
      expectedCents: 248750,
      liveCents: 248750,
      matches: true,
    });
  });
});

describe('compatibilidade com as linhas gravadas antes', () => {
  it('linhas antigas da API (id "b…") são apagadas e relidas sem duplicar os gastos já criados', async () => {
    const { h, env } = await setup();
    const d = dateOf(1);
    const bank = newBank({ cash: [tx('r1', d, '12.50', 'LOJA EXEMPLO')] });
    const f = fakeBank(bank);
    await connect(h, env, f, T(0), dateOf(0));
    await syncAll(env, f, T(2));
    const before = h.d.prepare('SELECT id FROM expenses').all() as { id: string }[];
    h.d.exec(
      "INSERT INTO bank_lines (id, account, account_no, date, description, amount_cents, stmt, file, imported_at) VALUES ('bvelha1', 'ActivoBank ••1234', 'acc-1', '" +
        d +
        "', 'LOJA EXEMPLO REF', -1250, '" +
        d.slice(0, 7) +
        "', 'open-banking', 'x')",
    );
    await syncAll(env, f, T(3));
    expect(n(h, "bank_lines WHERE id LIKE 'b%'")).toBe(0);
    expect(n(h, 'bank_lines')).toBe(1);
    expect(h.d.prepare('SELECT id FROM expenses').all()).toEqual(before);
  });
});
