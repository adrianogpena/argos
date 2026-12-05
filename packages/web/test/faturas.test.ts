import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.js';
import {
  buyerText,
  byOrigin,
  expenseText,
  type FiscalDoc,
  issuerText,
  monthTotals,
  saveErrorText,
  sortDocs,
} from '../src/lib/faturas.js';
import { saveItems } from '../src/lib/faturas-write.js';
import { readReceiptText } from '../src/lib/ocr.js';
import { createDedupe } from '../src/lib/scan.js';
import { session } from '../src/lib/session.svelte.js';
import Lista from '../src/routes/faturas/Lista.svelte';

const h = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body: unknown }[],
  saved: [] as unknown[],
  onText: undefined as undefined | ((t: string) => void | Promise<void>),
  stop: vi.fn(),
}));

vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string, opts: { method?: string; body?: unknown } = {}) => {
      const method = opts.method ?? 'GET';
      h.calls.push({ path, method, body: opts.body });
      if (path.startsWith('/api/fiscal-docs?')) return { ok: true, items: h.saved, next: null };
      if (path === '/api/fiscal-docs/qr') {
        const id = '500000000-EXMP1234-123';
        if (h.saved.some((d) => (d as { id: string }).id === id))
          throw new real.ApiError('conflict', 409, 'x', undefined, { reason: 'duplicate' });
        h.saved.push({
          id,
          nif: '500000000',
          buyerNif: null,
          date: '2026-12-05',
          docType: 'FT',
          number: 'FT EXEMPLO/123',
          totalCents: 1000,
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
        return { ok: true, id, check: 'ok', expenseId: null };
      }
      if (path === '/api/merchants' || path === '/api/people' || path === '/api/categories')
        return { ok: true, items: path === '/api/categories' ? [{ name: 'Mercado' }] : [] };
      return { ok: true };
    },
  };
});
vi.mock('../src/lib/scan.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/scan.js')>();
  return {
    ...real,
    startCamera: vi.fn(async (_v: unknown, cb: (t: string) => void) => {
      h.onText = cb;
      return { stop: h.stop };
    }),
  };
});

const QR =
  'A:500000000*B:999999990*C:PT*D:FT*E:N*F:20261205*G:FT EXEMPLO/123*H:EXMP1234-123*I1:PT*I7:8.13*I8:1.87*N:1.87*O:10.00*Q:AbCd*R:1234';

const doc = (o: Partial<FiscalDoc> = {}): FiscalDoc => ({
  id: 'd1',
  nif: '500000000',
  buyerNif: null,
  date: '2026-12-05',
  docType: 'FT',
  number: 'FT EXEMPLO/1',
  totalCents: 1000,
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
  ...o,
});

describe('Faturas › lógica da tela', () => {
  it('texto do emitente, do comprador e do gasto ligado', () => {
    const merchants = [{ nif: '500000000', name: 'Mercado Exemplo', category: 'Mercado' }];
    expect(issuerText(doc(), merchants)).toBe('Mercado Exemplo');
    expect(issuerText(doc({ nif: '500000009' }), merchants)).toBe('NIF 500000009');
    expect(buyerText(doc(), [])).toBe('sem NIF (consumidor final)');
    expect(buyerText(doc({ buyerNif: '123456789' }), [])).toBe('NIF 123456789');
    expect(buyerText(doc({ buyerNif: '123456789' }), [{ nif: '123456789', name: 'Pessoa Exemplo' }])).toBe(
      'Pessoa Exemplo',
    );
    expect(expenseText(doc())).toBe('sem lançamento em Gastos');
    expect(
      expenseText(doc({ expenseId: 'e1', expCategory: 'Mercado', expLabel: 'Semana', expAuto: 1, expNote: 'Compra' })),
    ).toBe('Mercado › Semana (a confirmar) · Compra');
  });

  it('ordena do mais novo, filtra por origem e soma sem as anuladas', () => {
    const docs = [
      doc({ id: 'a', date: '2026-12-01' }),
      doc({ id: 'b', date: '2026-12-09', fromQr: 0, fromEfatura: 1, totalCents: 500 }),
      doc({ id: 'c', date: '2026-12-09', cancelled: 1, totalCents: 300 }),
    ];
    expect(sortDocs(docs).map((d) => d.id)).toEqual(['c', 'b', 'a']);
    expect(byOrigin(docs, 'efatura').map((d) => d.id)).toEqual(['b']);
    expect(byOrigin(docs, 'qr').map((d) => d.id)).toEqual(['a', 'c']);
    expect(byOrigin(docs, 'all')).toHaveLength(3);
    expect(monthTotals(docs)).toEqual({ count: 2, totalCents: 1500 });
  });

  it('mensagens de erro ao salvar: repetida, já com itens, espelho', () => {
    const conflict = (reason: string, store?: string) =>
      new ApiError('conflict', 409, 'x', undefined, { reason, ...(store ? { store } : {}) });
    expect(saveErrorText(conflict('duplicate'))).toBe('Esta fatura já estava salva.');
    expect(saveErrorText(conflict('has_receipt', 'Loja Exemplo'))).toBe(
      'Já importada com itens (Loja Exemplo): não salvei.',
    );
    expect(saveErrorText(new ApiError('mirror_readonly', 409, 'x'))).toContain('somente leitura');
    expect(saveErrorText(new ApiError('validation', 400, 'Falta o campo obrigatório A'))).toBe(
      'Falta o campo obrigatório A',
    );
  });

  it('ignora o mesmo QR por 4 s e nunca processa dois ao mesmo tempo (F-03)', () => {
    const d = createDedupe();
    expect(d.take('x', 0)).toBe(true);
    expect(d.take('y', 10)).toBe(false);
    d.done();
    expect(d.take('x', 3999)).toBe(false);
    expect(d.take('x', 4001)).toBe(true);
    d.done();
    d.forget('x');
    expect(d.take('x', 4002)).toBe(true);
  });
});

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules' || f === 'dist') return [];
    return statSync(p).isDirectory() ? sources(p) : /\.(ts|svelte|mjs)$/.test(f) ? [p] : [];
  });

describe('Decisão 7: a foto do talão nunca sai do aparelho', () => {
  beforeEach(() => {
    (window as unknown as { Tesseract: unknown }).Tesseract = undefined;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    (window as unknown as { Tesseract: unknown }).Tesseract = undefined;
  });

  it('o OCR só usa arquivos do próprio site, entrega a imagem ao leitor local e não faz requisição', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const seen: { lang?: string; opts?: Record<string, unknown>; img?: unknown } = {};
    const canvas = { tag: 'canvas-na-memoria', width: 10, height: 10 };
    (window as unknown as { Tesseract: unknown }).Tesseract = {
      createWorker: async (lang: string, _oem: number, opts: Record<string, unknown>) => {
        seen.lang = lang;
        seen.opts = opts;
        return {
          setParameters: async () => {},
          recognize: async (img: unknown) => {
            seen.img = img;
            return { data: { text: 'LEITE EXEMPLO 1,40 A' } };
          },
          terminate: async () => {},
        };
      },
    };
    const photo = new Blob(['bytes-da-foto'], { type: 'image/png' });
    const text = await readReceiptText(
      photo,
      () => {},
      async () => canvas,
    );
    expect(text).toBe('LEITE EXEMPLO 1,40 A');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(seen.img).toBe(canvas);
    expect(seen.lang).toBe('por');
    for (const k of ['workerPath', 'corePath', 'langPath']) expect(String(seen.opts?.[k])).toMatch(/^\/ocr(\/|$)/);
    expect(canvas.width).toBe(0);
  });

  it('o código do OCR não tem como enviar a imagem (sem fetch, XHR, beacon nem WebSocket)', () => {
    const src = readFileSync(join(__dirname, '../src/lib/ocr.ts'), 'utf8');
    expect(src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|FormData|\.toDataURL|\.toBlob/);
  });

  it('só os itens conferidos vão ao servidor, sem a foto nem o texto do OCR', async () => {
    h.calls.length = 0;
    await saveItems('500000000-A-1', [
      {
        kind: 'item',
        name: 'LEITE EXEMPLO',
        section: '',
        flag: 'A',
        qty: 1,
        unitCents: 140,
        grossCents: 140,
        discountCents: 0,
        netCents: 140,
        bad: false,
      },
    ]);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.method).toBe('PUT');
    const body = h.calls[0]?.body as { items: Record<string, unknown>[] };
    expect(Object.keys(body)).toEqual(['items']);
    expect(body.items[0]).not.toHaveProperty('bad');
  });
});

describe('Decisão 8: Lidl só pelo app, sem contornar a API', () => {
  it('nenhum código chama endereço da Lidl (só o parser do PDF/transcrição existe)', () => {
    const root = join(__dirname, '../..');
    const files = ['web', 'api', 'cli', 'migrate', 'core', 'worker'].flatMap((p) => sources(join(root, p, 'src')));
    expect(files.length).toBeGreaterThan(50);
    const hits = files.filter((f) => /(https?:)?\/\/[^\s'"`]*lidl/i.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});

describe('Decisão 10: faturas não alteram Gastos, só detalham', () => {
  it('as escritas das faturas só tocam /api/fiscal-docs, /api/merchants e /api/people', () => {
    const src = readFileSync(join(__dirname, '../src/lib/faturas-write.ts'), 'utf8');
    const paths = [...src.matchAll(/\/api\/[a-z-]+/g)].map((m) => m[0]);
    expect(new Set(paths)).toEqual(new Set(['/api/fiscal-docs', '/api/merchants', '/api/people']));
    for (const f of sources(join(__dirname, '../src/routes/faturas')))
      expect(readFileSync(f, 'utf8')).not.toMatch(/\/api\/(expenses|income|rules)/);
  });
});

describe('Faturas › tela da lista (decisão 9: uma fatura por vez)', () => {
  beforeEach(() => {
    h.calls.length = 0;
    h.saved.length = 0;
    h.stop.mockClear();
    h.onText = undefined;
    session.mode = 'live';
  });
  afterEach(() => {
    session.mode = 'mirror';
  });

  const open = async () => {
    const r = render(Lista, { month: '2026-12' });
    await fireEvent.click(r.getByText('Abrir câmera'));
    await vi.waitFor(() => expect(h.onText).not.toBeUndefined());
    const send = (t: string) => (h.onText as (t: string) => Promise<void>)(t);
    return { ...r, send };
  };

  it('salva o QR lido, fecha a câmera e pergunta quem é o comerciante', async () => {
    const { findByText, findAllByText, getByText, queryByText, send } = await open();
    await send(QR);
    await findAllByText(/Salva ✓/);
    expect(h.stop).toHaveBeenCalledTimes(1);
    expect(getByText('Abrir câmera')).toBeTruthy();
    await findByText('Quem é este comerciante?');
    const writes = h.calls.filter((c) => c.method !== 'GET');
    expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /api/fiscal-docs/qr']);
    expect((writes[0] as { body: { raw: string } }).body.raw).toBe(QR);
    expect(queryByText('Nenhuma fatura salva.')).toBeNull();
  });

  it('repetida: recusa com o aviso e não duplica', async () => {
    const { findAllByText, send } = await open();
    await send(QR);
    await findAllByText(/Salva ✓/);
    await send(`${QR}*S:1`);
    await findAllByText(/Esta fatura já estava salva./);
    expect(h.saved).toHaveLength(1);
  });

  it('comprador com NIF: pergunta o comerciante e depois de quem é o NIF (F-07)', async () => {
    const { findByText, getByLabelText, getByText, send } = await open();
    await send(QR.replace('B:999999990', 'B:123456789'));
    await findByText('Quem é este comerciante?');
    await fireEvent.input(getByLabelText('Nome'), { target: { value: 'Padaria Exemplo' } });
    await fireEvent.click(getByText('Salvar'));
    await findByText('De quem é este NIF?');
    await fireEvent.input(getByLabelText('Nome'), { target: { value: 'Pessoa Exemplo' } });
    await fireEvent.click(getByText('Salvar'));
    await vi.waitFor(() =>
      expect(h.calls.filter((c) => c.method === 'PUT').map((c) => c.path)).toEqual([
        '/api/merchants/500000000',
        '/api/people/123456789',
      ]),
    );
  });

  it('QR que não é fiscal: avisa e não envia nada', async () => {
    const { findAllByText, send } = await open();
    await send('https://exemplo.pt/isto-nao-e-fatura');
    await findAllByText(/QR encontrado, mas não serve/);
    expect(h.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    expect(h.stop).not.toHaveBeenCalled();
  });
});
