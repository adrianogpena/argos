import { buildUnirNet, netRecords } from '@argos/core/transport';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySetup, exportSetup, importSetup, normalizeSetup } from '../src/lib/bus-setup.js';
import { kvDel, kvGet, kvKeys, kvSet } from '../src/lib/kv.js';
import { idbStorage, loadUnirNet, NET_KEY, NET_TTL } from '../src/lib/unir.js';

const calls: string[] = [];
let netRecordsOut: unknown[] = [];
let netFails = false;
vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string) => {
      calls.push(path);
      if (netFails) throw new real.ApiError('network', 0, 'sem rede');
      if (path === '/api/unir-net') return { records: netRecordsOut };
      return { ok: true };
    },
  };
});
const { default: Unir } = await import('../src/routes/transporte/Unir.svelte');

const dayStr = (k: number): string => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + k);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// Parada 101 → 102: a linha 7 sai de 101 a cada 20 min e chega em 102 dez minutos depois; a 9 sai de 101 e não passa em 102.
const stopData = (id: string) => {
  const horarios: unknown[] = [];
  for (let h = 0; h < 24; h++)
    for (const m of [0, 20, 40]) {
      const t = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
      const u = `${String(h).padStart(2, '0')}:${String(m + 10).padStart(2, '0')}:00`;
      if (id === 'vng:101') {
        horarios.push({ trip_id: `t7-${h}-${m}`, chegada: t, linha: '7', destino: 'Fim Exemplo', sentido: 'A' });
        if (m === 0)
          horarios.push({ trip_id: `t9-${h}`, chegada: t, linha: '9', destino: 'Outro Exemplo', sentido: 'A' });
      } else horarios.push({ trip_id: `t7-${h}-${m}`, chegada: u, linha: '7', destino: 'Fim Exemplo', sentido: 'A' });
    }
  return {
    prg: id,
    designa: id === 'vng:101' ? 'Largo Exemplo' : 'Rua Exemplo',
    lat: id === 'vng:101' ? 41.1 : 41.12,
    lon: -8.6,
    horarios,
  };
};
const okFetch = async (url: string) => {
  const id = decodeURIComponent(/id=([^&]+)/.exec(String(url))?.[1] ?? '');
  return new Response(JSON.stringify(stopData(id)));
};
const unirFetch = vi.fn(okFetch);

const setup = () => ({ ...emptySetup(), unirStops: ['vng:101', 'vng:102'], stopNames: { 'vng:101': 'Casa Exemplo' } });

beforeEach(async () => {
  for (const k of await kvKeys('')) await kvDel(k);
  calls.length = 0;
  netRecordsOut = [];
  netFails = false;
  unirFetch.mockReset();
  unirFetch.mockImplementation(okFetch);
  vi.stubGlobal('fetch', unirFetch);
});

describe('Transporte › configuração (T-01, T-25)', () => {
  it('normaliza valores fora da faixa e preserva paradas, apelidos e descartes', () => {
    const s = normalizeSetup({
      settings: { count: 99, interval: 1, theme: 'x' },
      unirStops: ['vng:1', 2],
      stopNames: { a: 'A', b: ' ' },
      lines: [{ short: '200' }, 5],
    });
    expect(s.settings).toMatchObject({ count: 5, interval: 30, theme: 'auto', maxBack: 15, ghost: 10 });
    expect(s.unirStops).toEqual(['vng:1', '2']);
    expect(s.stopNames).toEqual({ a: 'A' });
    expect(s.lines).toHaveLength(1);
  });

  it('colar exige v:1 e lines[]; copiar e colar devolve a mesma configuração', () => {
    expect(() => importSetup('{"v":2,"lines":[]}')).toThrow('Configuração inválida');
    expect(() => importSetup('{"v":1}')).toThrow('Configuração inválida');
    const s = setup();
    expect(importSetup(exportSetup(s))).toEqual(s);
  });
});

describe('Transporte › rede UNIR (T-18, T-29)', () => {
  it('guarda 24 h, usa o cache velho se o servidor falhar e devolve null sem nada', async () => {
    const recs = netRecords(
      buildUnirNet({ '101': stopData('vng:101') as never, '102': stopData('vng:102') as never }),
      '2026-12-07',
    );
    netRecordsOut = recs;
    expect(await loadUnirNet(1000)).not.toBeNull();
    expect(calls).toEqual(['/api/unir-net']);
    expect(await loadUnirNet(1000 + NET_TTL - 1)).not.toBeNull();
    expect(calls).toHaveLength(1);
    netFails = true;
    expect(await loadUnirNet(1000 + NET_TTL + 1)).not.toBeNull();
    expect(calls).toHaveLength(2);
    await kvSet(NET_KEY, undefined);
    expect(await loadUnirNet(5)).toBeNull();
  });

  it('armazenamento dos horários persiste por chave e remove', async () => {
    const st = await idbStorage();
    st.setItem('argos.unir.vng:1@2026-12-07', '{"a":1}');
    expect(st.getItem('argos.unir.vng:1@2026-12-07')).toBe('{"a":1}');
    await new Promise((r) => setTimeout(r, 20));
    expect(await kvGet('argos.unir.vng:1@2026-12-07')).toBe('{"a":1}');
    expect((await idbStorage()).keys()).toContain('argos.unir.vng:1@2026-12-07');
    st.removeItem('argos.unir.vng:1@2026-12-07');
    await new Promise((r) => setTimeout(r, 20));
    expect(await kvGet('argos.unir.vng:1@2026-12-07')).toBeUndefined();
  });
});

describe('Transporte › tela Unir (T-13..T-20)', () => {
  it('sem paradas salvas mostra o vazio', async () => {
    render(Unir, { setup: emptySetup() });
    expect(await screen.findByText('Nenhuma paragem UNIR salva ainda.')).toBeTruthy();
  });

  it('lista 10, mostra mais 10, usa o apelido, lê direto da UNIR e guarda o dia', async () => {
    render(Unir, { setup: setup() });
    await waitFor(() => expect(document.querySelectorAll('.bus')).toHaveLength(10));
    const stopSel = screen.getByLabelText('Paragem') as HTMLSelectElement;
    expect([...stopSel.options].map((o) => o.textContent)).toEqual(['Casa Exemplo', 'Rua Exemplo']);
    expect(stopSel.options[0]?.title).toBe('Largo Exemplo (vng:101)');
    expect(
      unirFetch.mock.calls.every(([u]) =>
        String(u).startsWith('https://paragens.amp.pt/acarto2/get_horarios_prg?dia='),
      ),
    ).toBe(true);
    expect(document.body.textContent).toContain('para Fim Exemplo');
    await fireEvent.click(screen.getByRole('button', { name: 'Mostrar mais 10' }));
    await waitFor(() => expect(document.querySelectorAll('.bus')).toHaveLength(20));
    expect(await kvGet(`argos.unir.vng:101@${dayStr(0)}`)).toBeTypeOf('string');
  });

  it('percurso mostra só quem chega ao destino e rótulo vem do apelido', async () => {
    render(Unir, { setup: setup() });
    await waitFor(() => expect(document.querySelectorAll('.bus')).toHaveLength(10));
    const routeSel = (await screen.findByLabelText('Percursos')) as HTMLSelectElement;
    await waitFor(() =>
      expect([...routeSel.options].map((o) => o.textContent)).toContain('Casa Exemplo > Rua Exemplo'),
    );
    await fireEvent.change(routeSel, { target: { value: 'vng:101>vng:102' } });
    await waitFor(() => expect(document.body.textContent).toContain('Ônibus do percurso'));
    await waitFor(() => expect(document.querySelectorAll('.bus').length).toBeGreaterThan(0));
    expect(document.body.textContent).not.toContain('para Outro Exemplo');
    expect(document.body.textContent).toMatch(/Rua Exemplo \d\d:\d\d 10 min/);
  });

  it('erro de rede mostra aviso e tentar de novo', async () => {
    unirFetch.mockImplementation(async () => new Response('x', { status: 500 }));
    render(Unir, { setup: setup() });
    expect(await screen.findByText('Não consegui carregar os horários da UNIR')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
  });
});

describe('Transporte › linha UNIR salva (T-13)', () => {
  it('lista as viagens do dia com viagem, chegada e apelido, e renomeia a paragem', async () => {
    const { default: LinhaUnir } = await import('../src/routes/transporte/LinhaUnir.svelte');
    const line = {
      key: 'u',
      kind: 'unir',
      short: 'U',
      name: 'Casa para Trabalho Exemplo',
      arrive: 'trabalho',
      routes: [{ from: 'vng:101', to: ['vng:102'] }],
    };
    const s = setup();
    const saved = vi.fn();
    render(LinhaUnir, { line: line as never, setup: s, interval: 30, onsave: saved, onremove: () => {} });
    await waitFor(() => expect(document.querySelectorAll('.bus').length).toBeGreaterThan(0));
    expect(document.body.textContent).toContain('10 min de viagem');
    expect(document.body.textContent).toMatch(/trabalho \d\d:\d\d/);
    expect(document.body.textContent).toContain('Casa para Trabalho Exemplo');
    await fireEvent.click(screen.getByRole('button', { name: 'Casa Exemplo' }));
    await fireEvent.input(screen.getByPlaceholderText('vazio = nome oficial da UNIR'), {
      target: { value: 'Minha rua' },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Salvar apelido' }));
    expect(s.stopNames['vng:101']).toBe('Minha rua');
    expect(saved).toHaveBeenCalled();
  });
});
