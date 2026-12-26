import { render } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { balanceWarning, cardPaymentLabel, linesLabel, statusLabel } from '../src/lib/banco.js';
import { router } from '../src/lib/router.svelte.js';
import MesBanco from '../src/routes/gastos/MesBanco.svelte';
import MesesBanco from '../src/routes/gastos/MesesBanco.svelte';

const state = vi.hoisted(() => ({ months: [] as unknown[], detail: {} as unknown }));

vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string) => (path === '/api/bank/months' ? { ok: true, items: state.months } : state.detail),
  };
});

const detail = (report: object, status = 'pendente') => ({
  ok: true,
  report: {
    stmt: '2026-10',
    hasStatement: true,
    balanceCheck: null,
    recon: null,
    cardPayments: [],
    outside: { n: 0, totalCents: 0 },
    outsideGroups: [],
    ...report,
  },
  state: { status, validatedAt: null, note: null, rev: 0 },
});

beforeEach(() => {
  router.params = { month: '2026-10' };
});

describe('Banco › meses (lógica)', () => {
  it('rótulos', () => {
    expect(statusLabel('aguardando')).toBe('Aguardando extrato');
    expect(linesLabel(1)).toBe('1 linha');
    expect(linesLabel(5)).toBe('5 linhas');
  });
  it('saldo divergente é aviso, não erro', () => {
    const w = balanceWarning({ openingCents: 1, expectedCents: 2, liveCents: 3, matches: false });
    expect(w).toContain('atraso do banco');
    expect(balanceWarning({ openingCents: 1, expectedCents: 2, liveCents: 2, matches: true })).toBeNull();
  });
  it('pagamento do cartão', () => {
    const p = { date: '2026-10-01', amountCents: 1, status: 'diverge', statement: null, cardApi: false } as const;
    expect(cardPaymentLabel(p)).toContain('outro valor');
    expect(cardPaymentLabel({ ...p, status: 'semExtrato', cardApi: null })).toBe(
      'extrato do cartão ainda não importado',
    );
  });
});

describe('Gastos › Banco › meses', () => {
  it('lista os meses com estado e número de linhas', async () => {
    state.months = [
      { month: '2026-12', status: 'aberto', validatedAt: null, note: null, rev: 0, lines: 41 },
      { month: '2026-10', status: 'validado', validatedAt: null, note: null, rev: 1, lines: 1 },
    ];
    const { findByText, getByText } = render(MesesBanco);
    await findByText('Aberto');
    expect(getByText('41 linhas')).toBeTruthy();
    expect(getByText('Validado')).toBeTruthy();
    expect(getByText('1 linha')).toBeTruthy();
  });

  it('detalhe mostra saldo (aviso), recon, cartão e fora de Gastos', async () => {
    state.detail = detail(
      {
        balanceCheck: { openingCents: 100000, expectedCents: 90000, liveCents: 89000, matches: false },
        recon: {
          api: 2,
          pdf: 2,
          matched: 1,
          onlyApi: [{ date: '2026-10-05', amountCents: -1500, desc: 'Café Exemplo' }],
          onlyPdf: [],
          ok: false,
        },
        cardPayments: [
          { date: '2026-10-08', amountCents: 30000, status: 'semExtrato', statement: null, cardApi: null },
        ],
        outside: { n: 1, totalCents: 20000 },
        outsideGroups: [{ key: 'renda', n: 1, totalCents: 20000, example: 'Renda Exemplo' }],
      },
      'aberto',
    );
    const { findByText, getByText } = render(MesBanco);
    await findByText('Aviso:', { exact: false });
    expect(getByText('Só na API')).toBeTruthy();
    expect(getByText('Café Exemplo', { exact: false })).toBeTruthy();
    expect(getByText('sem extrato')).toBeTruthy();
    expect(getByText('Renda Exemplo', { exact: false })).toBeTruthy();
    expect(getByText('O mês corrente', { exact: false })).toBeTruthy();
  });
});
