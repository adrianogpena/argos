import { fireEvent, render } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { daysLeftLabel, needsRenewal, syncLabel } from '../src/lib/banco.js';
import { session } from '../src/lib/session.svelte.js';
import Banco from '../src/routes/gastos/Banco.svelte';

const state = vi.hoisted(() => ({
  link: { ok: true, configured: true, items: [] as unknown[] },
  calls: [] as string[],
}));

vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string, opts?: { method?: string }) => {
      state.calls.push(`${opts?.method ?? 'GET'} ${path}`);
      return path === '/api/bank/link' ? state.link : { ok: true, url: '#conectar' };
    },
  };
});

const item = (daysLeft: number, extra: object = {}) => ({
  bank: 'Banco Exemplo',
  accounts: ['Conta Exemplo'],
  validUntil: '2027-03-01T00:00:00Z',
  daysLeft,
  lastSyncAt: null,
  lastError: null,
  ...extra,
});

beforeEach(() => {
  state.calls = [];
  state.link = { ok: true, configured: true, items: [] };
  session.device = { id: 'd1', name: 'Aparelho de teste', scope: 'admin' };
});

describe('Banco (lógica)', () => {
  it('avisa com 14 dias ou menos', () => {
    expect(needsRenewal(item(14))).toBe(true);
    expect(needsRenewal(item(15))).toBe(false);
  });
  it('rótulos', () => {
    expect(daysLeftLabel(-1)).toBe('conexão expirada');
    expect(daysLeftLabel(1)).toBe('falta 1 dia');
    expect(daysLeftLabel(9)).toBe('faltam 9 dias');
    expect(syncLabel(null)).toBe('ainda não sincronizou');
  });
});

describe('Gastos › Banco', () => {
  it('sem conexão: mostra "Conectar banco" e chama a rota ao tocar', async () => {
    const { findByText } = render(Banco);
    await fireEvent.click(await findByText('Conectar banco'));
    expect(state.calls).toContain('POST /api/bank/connect');
  });

  it('conectado com 10 dias: mostra o aviso e "Renovar conexão"', async () => {
    state.link.items = [item(10, { lastError: 'falha de teste' })];
    const { findByText, getByText } = render(Banco);
    await findByText('Renovar conexão');
    expect(getByText('faltam 10 dias', { exact: false })).toBeTruthy();
    expect(getByText('A conexão está para expirar.', { exact: false })).toBeTruthy();
    expect(getByText('Último erro: falha de teste')).toBeTruthy();
  });

  it('conectado com folga: sem botão nem aviso', async () => {
    state.link.items = [item(60)];
    const { findByText, queryByText } = render(Banco);
    await findByText('faltam 60 dias', { exact: false });
    expect(queryByText('Renovar conexão')).toBeNull();
    expect(queryByText('Conectar banco')).toBeNull();
  });

  it('aparelho comum não vê o botão', async () => {
    session.device = { id: 'd2', name: 'Outro', scope: 'app' };
    const { findByText, queryByText } = render(Banco);
    await findByText('Só um aparelho administrador pode conectar o banco.');
    expect(queryByText('Conectar banco')).toBeNull();
  });
});
