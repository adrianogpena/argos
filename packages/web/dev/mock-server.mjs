import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { carHealth } from './car-health-mock.mjs';
import { transport } from './transport-mock.mjs';

const dist = new URL('../dist/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const port = Number(process.argv[2] ?? 4173);
const TOKEN = 'ag2_ficticio';
const headersFile = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
const globalHeaders = Object.fromEntries(
  headersFile
    .split('/index.html')[0]
    .split('/sw.js')[0]
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.includes(': '))
    .map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]),
);
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
};
const expensesReport = JSON.parse(readFileSync(new URL('./fixtures/expenses-report.json', import.meta.url), 'utf8'));
const cardStatements = JSON.parse(readFileSync(new URL('./fixtures/card-statements.json', import.meta.url), 'utf8'));
const expenses = JSON.parse(readFileSync(new URL('./fixtures/expenses.json', import.meta.url), 'utf8'));
const metroNet = JSON.parse(readFileSync(new URL('./fixtures/metro-net.json', import.meta.url), 'utf8'));
const merchants = [{ nif: '500000002', name: 'Mercado Exemplo', category: 'Mercado' }];
const people = [];
const savedDocs = [];
const removedSeeds = new Set();
const seedDocs = (month) =>
  [
    {
      id: '500000002-SEED-1',
      nif: '500000002',
      buyerNif: null,
      date: `${month}-02`,
      docType: 'FT',
      number: 'FT EXEMPLO/1',
      totalCents: 1250,
      check: 'ok',
      cancelled: 0,
      fromQr: 1,
      fromEfatura: 0,
      expenseId: 'e1',
      expCategory: 'Mercado',
      expLabel: null,
      expAuto: 1,
      expNote: 'Compra Exemplo',
      receiptId: 'r1',
      nItems: 5,
    },
    {
      id: '500000002-SEED-2',
      nif: '500000002',
      buyerNif: '123456789',
      date: `${month}-03`,
      docType: 'FT',
      number: 'FT EXEMPLO/2',
      totalCents: 4000,
      check: 'diff',
      cancelled: 0,
      fromQr: 1,
      fromEfatura: 0,
      expenseId: null,
      expCategory: null,
      expLabel: null,
      expAuto: null,
      expNote: null,
      receiptId: null,
      nItems: null,
    },
    {
      id: '500000002-SEED-3',
      nif: '500000002',
      buyerNif: null,
      date: `${month}-04`,
      docType: 'FR',
      number: 'FR EXEMPLO/3',
      totalCents: 800,
      check: null,
      cancelled: 0,
      fromQr: 0,
      fromEfatura: 1,
      expenseId: 'e2',
      expCategory: 'Mercado',
      expLabel: null,
      expAuto: 0,
      expNote: null,
      receiptId: null,
      nItems: null,
    },
  ].filter((d) => !removedSeeds.has(d.id));
const receiptsReport = {
  ok: true,
  month: null,
  stores: [{ store: 'Mercado Exemplo', n: 3, paidCents: 9000, savingsCents: 300 }],
  months: [],
  categories: [
    { category: 'Mercearia', netCents: 6000 },
    { category: 'Doces', netCents: 3000 },
  ],
  needs: [
    { need: 'essential', netCents: 6000 },
    { need: 'flexible', netCents: 2000 },
    { need: '', netCents: 1000 },
  ],
  unlinked: 1,
};
const readBody = (req) =>
  new Promise((ok) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => ok(raw ? JSON.parse(raw) : {}));
  });
const qrField = (raw, k) => new RegExp(`(?:^|\\*)${k}:([^*]*)`).exec(raw)?.[1] ?? '';

let bankLinks = [];
const send = (res, status, body, extra = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...globalHeaders, ...extra });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/gtfs/metro/net.json') return send(res, 200, metroNet);
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/ping') return send(res, 200, { ok: true });
    if (url.pathname === '/api/pair/redeem' && req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => (raw += c));
      return req.on('end', () => {
        const code = String(JSON.parse(raw || '{}').code ?? '').toUpperCase();
        if (code !== 'ABCD2345') return send(res, 401, { error: { code: 'auth', message: 'invalid or expired code' } });
        send(res, 201, { ok: true, deviceId: 'd1', scope: 'admin', token: TOKEN });
      });
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`)
      return send(res, 401, { error: { code: 'auth', message: 'unauthorized' } });
    if (url.pathname === '/api/me')
      return send(res, 200, { ok: true, device: { id: 'd1', name: 'Celular de teste', scope: 'admin' } });
    if (url.pathname === '/api/bank/link')
      return send(res, 200, { ok: true, configured: true, items: bankLinks });
    if (url.pathname === '/api/bank/connect' && req.method === 'POST') {
      bankLinks = [
        {
          bank: 'Banco Exemplo',
          accounts: ['Conta Exemplo'],
          validUntil: '2027-03-01T00:00:00Z',
          daysLeft: 10,
          lastSyncAt: null,
          lastError: null,
        },
      ];
      return send(res, 200, { ok: true, url: '/gastos/visao' });
    }
    if (url.pathname === '/api/status')
      return send(res, 200, { ok: true, meta: {} });
    if (url.pathname === '/api/reports/expenses') {
      const month = url.searchParams.get('month') ?? expensesReport.month;
      return send(
        res,
        200,
        month === expensesReport.month
          ? expensesReport
          : { ...expensesReport, month, forecast: null, byCategory: expensesReport.byCategory },
      );
    }
    if (url.pathname === '/api/expenses' && req.method === 'GET') return send(res, 200, expenses);
    if (url.pathname === '/api/categories')
      return send(res, 200, {
        ok: true,
        items: ['Mercado', 'Lazer', 'Saúde'].map((name, sort) => ({ name, sort, builtin: true })),
      });
    if (url.pathname === '/api/rules') return send(res, 200, { ok: true, items: [] });
    if (url.pathname === '/api/income')
      return send(res, 200, {
        ok: true,
        items: [{ id: 'i1', date: '2026-12-01', amountCents: 150000, kind: 'salary', note: 'Salário Exemplo', rev: 1 }],
      });
    if (url.pathname === '/api/fiscal-docs' && req.method === 'GET') {
      const month = url.searchParams.get('month') ?? '';
      const items = [...seedDocs(month), ...savedDocs.filter((d) => d.date.startsWith(month))];
      return send(res, 200, { ok: true, items, next: null });
    }
    if (url.pathname === '/api/merchants' && req.method === 'GET')
      return send(res, 200, { ok: true, items: merchants });
    if (url.pathname === '/api/people' && req.method === 'GET') return send(res, 200, { ok: true, items: people });
    if (url.pathname === '/api/reports/receipts')
      return send(res, 200, { ...receiptsReport, month: url.searchParams.get('month') });
    if (url.pathname === '/api/reports/receipts/price-volume')
      return send(res, 200, {
        ok: true,
        a: url.searchParams.get('a'),
        b: url.searchParams.get('b'),
        totalACents: 8000,
        totalBCents: 9000,
        diffCents: 1000,
        priceCents: 400,
        volumeCents: 500,
        newProductsCents: 300,
        droppedCents: -200,
        common: [{ key: 'k', name: 'LEITE EXEMPLO', priceEffectCents: 120, volumeEffectCents: 40 }],
      });
    if (carHealth(req, res, url, readBody, send)) return;
    if (transport(req, res, url, readBody, send)) return;
    if (req.method !== 'GET') {
      const m = /^\/api\/(merchants|people)\/(\d{9})$/.exec(url.pathname);
      if (m && req.method === 'PUT')
        return readBody(req).then((b) => {
          const list = m[1] === 'merchants' ? merchants : people;
          const row = { nif: m[2], ...b };
          const i = list.findIndex((x) => x.nif === m[2]);
          if (i >= 0) list[i] = row;
          else list.push(row);
          send(res, 200, { ok: true });
        });
      if (url.pathname === '/api/fiscal-docs/qr' && req.method === 'POST')
        return readBody(req).then(({ raw }) => {
          const id = `${qrField(raw, 'A')}-${qrField(raw, 'H')}`;
          if (savedDocs.some((d) => d.id === id))
            return send(res, 409, {
              error: { code: 'conflict', message: 'Esta fatura já estava salva.', details: { reason: 'duplicate' } },
            });
          const f = qrField(raw, 'F');
          savedDocs.push({
            id,
            nif: qrField(raw, 'A'),
            buyerNif: null,
            date: `${f.slice(0, 4)}-${f.slice(4, 6)}-${f.slice(6, 8)}`,
            docType: qrField(raw, 'D'),
            number: qrField(raw, 'G'),
            totalCents: Math.round(Number(qrField(raw, 'O')) * 100),
            check: 'ok',
            cancelled: 0,
            fromQr: 1,
            fromEfatura: 0,
            expenseId: null,
            expCategory: null,
            expLabel: null,
            expAuto: null,
            expNote: null,
            receiptId: null,
            nItems: null,
          });
          send(res, 201, { ok: true, id, check: 'ok', expenseId: null });
        });
      const fd = /^\/api\/fiscal-docs\/([^/]+)(\/items)?$/.exec(url.pathname);
      if (fd && !fd[2] && req.method === 'DELETE') {
        const id = decodeURIComponent(fd[1]);
        const i = savedDocs.findIndex((d) => d.id === id);
        if (i >= 0) savedDocs.splice(i, 1);
        else removedSeeds.add(id);
        return send(res, 200, { ok: true });
      }
      if (fd?.[2] && req.method === 'PUT')
        return readBody(req).then((b) => {
          const d = savedDocs.find((x) => x.id === decodeURIComponent(fd[1]));
          if (d) Object.assign(d, { receiptId: 'rx', nItems: b.items.length, receiptSource: 'qr-ocr' });
          send(res, 201, { ok: true, receiptId: 'rx', lines: b.items.length });
        });
    }
    if (req.method !== 'GET' && /^\/api\/(expenses|rules|income)/.test(url.pathname))
      return send(res, 200, { ok: true, rev: 2 });
    if (url.pathname === '/api/card/statements') return send(res, 200, cardStatements);
    if (url.pathname === '/api/prefs/card.plan') {
      if (req.method === 'PUT') return send(res, 200, { ok: true, key: 'card.plan', rev: 1 });
      return send(res, 200, { ok: true, key: 'card.plan', value: null, rev: 0 });
    }
    if (url.pathname === '/api/devices' && req.method === 'GET')
      return send(res, 200, {
        ok: true,
        items: [
          {
            id: 'd1',
            name: 'Celular de teste',
            scope: 'admin',
            createdAt: '2026-12-05T08:00:00Z',
            lastSeenAt: null,
            revokedAt: null,
          },
          {
            id: 'd2',
            name: 'Claude',
            scope: 'mcp',
            createdAt: '2026-12-05T08:30:00Z',
            lastSeenAt: null,
            revokedAt: null,
          },
        ],
      });
    if (url.pathname === '/api/devices/pair' && req.method === 'POST')
      return send(res, 201, { ok: true, code: 'WXYZ6789', expiresAt: new Date(Date.now() + 600000).toISOString() });
    return send(res, 404, { error: { code: 'not_found', message: 'not found' } });
  }
  let file = normalize(join(dist, url.pathname));
  if (!file.startsWith(normalize(dist)) || !existsSync(file) || statSync(file).isDirectory())
    file = join(dist, 'index.html');
  const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', ...globalHeaders };
  if (file.endsWith('sw.js') || file.endsWith('index.html')) headers['Cache-Control'] = 'no-cache';
  res.writeHead(200, headers);
  res.end(readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`mock em http://127.0.0.1:${port} (código de pareamento: ABCD2345)`));
