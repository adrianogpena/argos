import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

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
const state = { mode: process.argv[3] === 'live' ? 'live' : 'mirror', paired: false };

const send = (res, status, body, extra = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...globalHeaders, ...extra });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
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
    if (url.pathname === '/api/status')
      return send(res, 200, { ok: true, mode: state.mode, lastSync: '2026-12-05T09:00:00.000Z', meta: {} });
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
    if (state.mode === 'live' && req.method !== 'GET' && /^\/api\/(expenses|rules|income)/.test(url.pathname))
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
