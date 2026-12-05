import { fireEvent, render } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FiscalDoc } from '../src/lib/faturas.js';
import Itens from '../src/routes/faturas/Itens.svelte';
import Mercado from '../src/routes/faturas/Mercado.svelte';

const OCR_TEXT =
  'MERCADO EXEMPLO\nDescricao Valor\nLEITE EXEMPLO 1,40 A\nARROZ EXEMPLO 2,60 A\nCAFE EXEMPLO 6,00 B\nTOTAL 10,00';

const h = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body: unknown }[],
  report: null as unknown,
  text: '',
}));

vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string, opts: { method?: string; body?: unknown } = {}) => {
      h.calls.push({ path, method: opts.method ?? 'GET', body: opts.body });
      if (path.startsWith('/api/reports/receipts/price-volume'))
        return {
          ok: true,
          a: '2026-11',
          b: '2026-12',
          totalACents: 8000,
          totalBCents: 9000,
          diffCents: 1000,
          priceCents: 400,
          volumeCents: 500,
          newProductsCents: 300,
          droppedCents: -200,
          common: [{ key: 'k', name: 'LEITE EXEMPLO', priceEffectCents: 120, volumeEffectCents: 40 }],
        };
      if (path.startsWith('/api/reports/receipts')) return h.report;
      return { ok: true };
    },
  };
});
vi.mock('../src/lib/ocr.js', () => ({
  readReceiptText: vi.fn(async (_f: Blob, onProgress: (t: string, p: number) => void) => {
    onProgress('Lendo o talão…', 0.5);
    return h.text;
  }),
}));

const doc: FiscalDoc = {
  id: '500000000-EXMP1234-123',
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
};
const photo = () => new File(['x'], 'talao.png', { type: 'image/png' });

describe('Faturas › itens do talão (F-10 a F-12)', () => {
  beforeEach(() => {
    h.calls.length = 0;
    h.text = OCR_TEXT;
  });

  const open = async (onsaved = vi.fn()) => {
    const r = render(Itens, { open: true, doc, store: 'Mercado Exemplo', onsaved });
    const input = document.querySelector('#fat-photo') as HTMLInputElement;
    await fireEvent.change(input, { target: { files: [photo()] } });
    await r.findByText(/3 linhas lidas/);
    return { ...r, onsaved };
  };

  it('lê o texto, soma os itens e só deixa salvar quando fecha com o total', async () => {
    const { findByText, getByText, getAllByLabelText, onsaved } = await open();
    await findByText(/= total da fatura/);
    const save = getByText('Salvar itens') as HTMLButtonElement;
    expect(save.disabled).toBe(false);

    await fireEvent.change(getAllByLabelText('Valor')[2] as HTMLElement, { target: { value: '5,00' } });
    await findByText(/faltam/);
    expect((getByText('Salvar itens') as HTMLButtonElement).disabled).toBe(true);

    await fireEvent.change(getAllByLabelText('Valor')[2] as HTMLElement, { target: { value: '6,00' } });
    await findByText(/= total da fatura/);
    await fireEvent.click(getByText('Salvar itens'));
    await vi.waitFor(() => expect(onsaved).toHaveBeenCalledWith(3));
    const put = h.calls.find((c) => c.method === 'PUT');
    expect(put?.path).toBe('/api/fiscal-docs/500000000-EXMP1234-123/items');
    expect((put as { body: { items: unknown[] } }).body.items).toHaveLength(3);
  });

  it('edita quantidade e preço, remove e adiciona linha; conta errada fica marcada', async () => {
    const { findByText, getByText, getAllByLabelText, container } = await open();
    await fireEvent.change(getAllByLabelText('Quantidade')[0] as HTMLElement, { target: { value: '2' } });
    await findByText(/sobram/);
    await fireEvent.change(getAllByLabelText('Preço unitário')[0] as HTMLElement, { target: { value: '0,70' } });
    await findByText(/= total da fatura/);
    await fireEvent.change(getAllByLabelText('Valor')[0] as HTMLElement, { target: { value: '1,00' } });
    await findByText(/faltam/);
    expect(container.ownerDocument.querySelectorAll('li.it.sus').length).toBeGreaterThan(0);
    await fireEvent.change(getAllByLabelText('Valor')[0] as HTMLElement, { target: { value: '1,40' } });
    await fireEvent.change(getAllByLabelText('Produto')[0] as HTMLElement, {
      target: { value: '  Leite   Exemplo  ' },
    });
    expect((getAllByLabelText('Produto')[0] as HTMLInputElement).value).toBe('Leite Exemplo');
    await fireEvent.change(getAllByLabelText('Valor')[0] as HTMLElement, { target: { value: 'abc' } });
    expect((getAllByLabelText('Valor')[0] as HTMLInputElement).value).toBe('1,40');
    await fireEvent.click(getAllByLabelText('Remover linha')[0] as HTMLElement);
    await findByText(/faltam/);
    await fireEvent.click(getByText('+ Linha'));
    expect(getAllByLabelText('Produto')).toHaveLength(3);
  });

  it('foto sem itens: avisa e nada é salvo', async () => {
    h.text = 'foto borrada sem preço';
    const r = render(Itens, { open: true, doc, store: 'Mercado Exemplo', onsaved: vi.fn() });
    await fireEvent.change(document.querySelector('#fat-photo') as HTMLInputElement, {
      target: { files: [photo()] },
    });
    await r.findByText(/Não achei itens na foto/);
    expect((r.getByText('Salvar itens') as HTMLButtonElement).disabled).toBe(true);
    expect(h.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });
});

describe('Faturas › Mercado (F-17, tela nova opcional)', () => {
  beforeEach(() => {
    h.calls.length = 0;
  });

  it('mostra pago, essencial/flexível, categorias, lojas e preço × quantidade', async () => {
    h.report = {
      ok: true,
      month: '2026-12',
      stores: [{ store: 'Mercado Exemplo', n: 3, paidCents: 9000, savingsCents: 300 }],
      months: [],
      categories: [{ category: 'Mercearia', netCents: 6000 }],
      needs: [
        { need: 'essential', netCents: 6000 },
        { need: 'flexible', netCents: 2000 },
        { need: '', netCents: 2000 },
      ],
      unlinked: 2,
    };
    const { findByText, getByText } = render(Mercado, { month: '2026-12' });
    await findByText('Mercado em Dezembro de 2026');
    expect(getByText('3 talões')).toBeTruthy();
    expect(getByText('60%')).toBeTruthy();
    expect(getByText('Mercearia')).toBeTruthy();
    expect(getByText(/poupou/)).toBeTruthy();
    expect(getByText('2 talão(ões) sem gasto ligado em Gastos.')).toBeTruthy();
    await findByText('LEITE EXEMPLO');
  });

  it('mês sem talões mostra o vazio', async () => {
    h.report = { ok: true, month: '2026-12', stores: [], months: [], categories: [], needs: [], unlinked: 0 };
    const { findByText } = render(Mercado, { month: '2026-12' });
    await findByText('Sem talões neste mês.');
  });
});
