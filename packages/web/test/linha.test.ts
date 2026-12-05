import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import stcp from '../dev/fixtures/stcp.json';
import { type BusLine, emptySetup } from '../src/lib/bus-setup.js';
import { clockOf, delayOf, loadFromStcp, markerLabel, whereText } from '../src/lib/linha.js';

const calls: string[] = [];
let failWith: 'network' | 'server' | null = null;
vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string) => {
      calls.push(path);
      if (failWith === 'network') throw new real.ApiError('network', 0, 'x');
      if (failWith === 'server') throw new real.ApiError('server', 502, 'x');
      if (/\/routes$/.test(path)) return { dropdown_routes: stcp.routes };
      if (/direction_id=0$/.test(path)) return { stops: stcp.stops };
      if (/direction_id=1$/.test(path)) return [];
      return { ok: true };
    },
  };
});
const { readQuota, resetQuota, stcpGet, StcpError, errorText } = await import('../src/lib/stcp.js');
const { default: AddLine } = await import('../src/routes/transporte/AddLine.svelte');
const { default: Config } = await import('../src/routes/transporte/Config.svelte');
const { default: LineOptions } = await import('../src/routes/transporte/LineOptions.svelte');

beforeEach(() => {
  calls.length = 0;
  failWith = null;
  resetQuota();
});

describe('Transporte › linha (T-06, T-07)', () => {
  it('atraso: fracionário arredonda; sem atraso usa o status; adiantado e no horário', () => {
    expect(delayOf({ delay: 11.2 })).toEqual({ tone: 'late', text: '11 min de atraso' });
    expect(delayOf({ delay: -2 })).toEqual({ tone: '', text: '2 min adiantado' });
    expect(delayOf({ delay: 0.4 })).toEqual({ tone: 'ok', text: 'no horário' });
    expect(delayOf({ delay: null, status: 'in_transit' })).toEqual({ tone: '', text: 'in transit' });
    expect(delayOf({ delay: null })).toBeNull();
  });

  it('hora: ISO, HH:MM ou agora + minutos', () => {
    const now = new Date(2026, 5, 10, 9, 0).getTime();
    expect(clockOf({ clock: '7:05:00', minutes: 3 }, now)).toBe('07:05');
    expect(clockOf({ clock: null, minutes: 12 }, now)).toBe('09:12');
    expect(clockOf({ clock: new Date(2026, 5, 10, 14, 30).toISOString(), minutes: 3 }, now)).toBe('14:30');
  });

  it('textos de posição, inclusive "chegando" que o v1 nunca mostrava', () => {
    const stops = stcp.stops.map((x) => ({ id: x.stop_id, code: x.stop_code, name: x.stop_name }));
    const base = { stopsAway: 3, nextName: 'Praça Três', nextMinutes: 2 };
    expect(whereText({ ...base, state: 'arriving' }, stops, 15)).toEqual(['Chegando agora', '']);
    expect(whereText({ ...base, state: 'moving' }, stops, 15)).toEqual([
      'a 3 paragens',
      'próxima: Praça Três em 2 min',
    ]);
    expect(whereText({ ...base, stopsAway: 1, state: 'moving' }, stops, 15)[0]).toBe('a 1 paragem');
    expect(whereText({ ...base, state: 'terminus' }, stops, 15)[1]).toBe('sai de Largo Um em 2 min');
    expect(whereText({ ...base, state: 'far', stopsAway: 15 }, stops, 15)).toEqual([
      'a 15+ paragens',
      'além das 15 paragens verificadas',
    ]);
    expect(whereText({ ...base, state: 'scheduled' }, stops, 15)[0]).toBe('Ainda não iniciou');
    expect(whereText({ ...base, state: 'unknown' }, stops, 15)[0]).toBe('Posição desconhecida');
    expect(markerLabel({ state: 'arriving', stopsAway: 0 })).toBe('chegando');
    expect(markerLabel({ state: 'moving', stopsAway: 1 })).toBe('1 paragem');
  });

  it('carrega os sentidos pela STCP: route_id e cor pela paragem-sonda; só o sentido 0 tem paragens', async () => {
    const r = await loadFromStcp({ short: 'ex1', probe: 'EXA1' });
    expect(r.rid).toBe('9001');
    expect(r.color).toBe('#0066AA');
    expect(r.dirs).toHaveLength(1);
    expect(r.dirs[0]).toMatchObject({ name: 'Alameda Seis', myStop: null });
    expect(calls[0]).toBe('/api/stcp/stops/EXA1/routes');
    await expect(loadFromStcp({ short: 'ZZ', probe: 'EXA1' })).rejects.toThrow(
      'A linha ZZ não foi encontrada na paragem EXA1',
    );
    await expect(loadFromStcp({ short: 'EX1' })).rejects.toThrow('Informe um código de paragem');
  });
});

describe('Transporte › API STCP (T-04) e cota', () => {
  it('conta cada chamada e erros mantêm os tipos do v1', async () => {
    await stcpGet('/api/stops/EXA1/realtime');
    await stcpGet('/api/stops/EXA2/realtime');
    expect(calls).toEqual(['/api/stcp/stops/EXA1/realtime', '/api/stcp/stops/EXA2/realtime']);
    expect((await readQuota()).count).toBe(2);
    failWith = 'network';
    await expect(stcpGet('/api/stops/X/realtime')).rejects.toMatchObject({ kind: 'offline' });
    failWith = 'server';
    await expect(stcpGet('/api/stops/X/realtime')).rejects.toMatchObject({ kind: 'http' });
    expect(errorText(new StcpError('timeout', 'demorou'))).toEqual({
      title: 'A STCP está demorando a responder',
      text: 'demorou',
    });
  });
});

describe('Transporte › adicionar linha (T-12)', () => {
  it('colar paragens: prévia, mínimo de 2 e monta a linha com minha paragem vazia', async () => {
    const added: BusLine[] = [];
    render(AddLine, { onadd: (l: BusLine) => added.push(l), oncancel: () => {} });
    await fireEvent.click(screen.getByRole('button', { name: 'Colar paragens' }));
    await fireEvent.input(screen.getByLabelText('Número da linha'), { target: { value: 'ex9' } });
    await fireEvent.input(screen.getByLabelText('Paragens em ordem, uma por linha'), {
      target: { value: 'EXA1 Largo Um' },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Adicionar linha' }));
    expect(await screen.findByText(/Cole pelo menos duas paragens/)).toBeTruthy();
    expect(added).toHaveLength(0);
    await fireEvent.input(screen.getByLabelText('Paragens em ordem, uma por linha'), {
      target: { value: 'EXA1 Largo Um\nEXA2 Rua Dois' },
    });
    expect(await screen.findByText(/2\. Rua Dois/)).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Adicionar linha' }));
    await waitFor(() => expect(added).toHaveLength(1));
    expect(added[0]).toMatchObject({ short: 'EX9', color: '#F5D24C', activeDir: 0 });
    expect(((added[0] as BusLine).dirs as { name: string; myStop: null; stops: unknown[] }[])[0]).toMatchObject({
      name: 'Rua Dois',
      myStop: null,
    });
  });

  it('da STCP: sem número pede o número; com dados usa route_id e cor da API', async () => {
    const added: BusLine[] = [];
    render(AddLine, { onadd: (l: BusLine) => added.push(l), oncancel: () => {} });
    await fireEvent.click(screen.getByRole('button', { name: 'Adicionar linha' }));
    expect(await screen.findByText('Informe o número da linha.')).toBeTruthy();
    await fireEvent.input(screen.getByLabelText('Número da linha'), { target: { value: 'EX1' } });
    await fireEvent.input(screen.getByLabelText('Um código de paragem desta linha'), { target: { value: 'exa1' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Adicionar linha' }));
    await waitFor(() => expect(added).toHaveLength(1));
    expect(added[0]).toMatchObject({ short: 'EX1', routeId: '9001', color: '#0066AA', probe: 'EXA1' });
  });
});

describe('Transporte › opções da linha e configurações (T-10, T-25, T-27)', () => {
  it('Recarregar da STCP preserva a minha paragem', async () => {
    const line = {
      key: 'k1',
      short: 'EX1',
      routeId: '9001',
      activeDir: 0,
      color: '#112233',
      dirs: [{ id: 0, name: 'Velho', stops: [{ id: 'EXA3', code: 'EXA3', name: 'Praça Três' }], myStop: 'EXA3' }],
    } as BusLine;
    const saved = vi.fn();
    render(LineOptions, { line, onsave: saved, onremove: () => {}, onclose: () => {} });
    await fireEvent.click(screen.getByRole('button', { name: 'Recarregar da STCP' }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    const d = (line.dirs as { name: string; myStop: string; stops: unknown[] }[])[0];
    expect(d).toMatchObject({ name: 'Alameda Seis', myStop: 'EXA3' });
    expect(d?.stops).toHaveLength(6);
    expect(line.color).toBe('#112233');
  });

  it('cor inválida não salva', async () => {
    const line = { key: 'k', short: 'EX1', color: '#112233', dirs: [] } as BusLine;
    const saved = vi.fn();
    render(LineOptions, { line, onsave: saved, onremove: () => {}, onclose: () => {} });
    await fireEvent.input(screen.getByLabelText('Cor da linha'), { target: { value: 'azul' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Use uma cor hexadecimal como #F5D24C.')).toBeTruthy();
    expect(saved).not.toHaveBeenCalled();
  });

  it('configurações: só contagem, intervalo, olhar para trás, não iniciado e tema; sem proxy nem Testar', async () => {
    const setup = emptySetup();
    const changed = vi.fn();
    render(Config, { setup, onchange: changed, onreplace: () => {}, onreset: () => {}, onclose: () => {} });
    expect(screen.queryByText(/Endereço da API/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Testar/ })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: '3' }));
    await fireEvent.click(screen.getByRole('button', { name: '2 min' }));
    await fireEvent.click(screen.getByRole('button', { name: '8 paragens' }));
    await fireEvent.click(screen.getByRole('button', { name: '15 min' }));
    expect(setup.settings).toMatchObject({ count: 3, interval: 120, maxBack: 8, ghost: 15 });
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it('colar configuração válida substitui; inválida mostra erro', async () => {
    const replaced = vi.fn();
    render(Config, {
      setup: emptySetup(),
      onchange: () => {},
      onreplace: replaced,
      onreset: () => {},
      onclose: () => {},
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Colar uma configuração' }));
    await fireEvent.input(screen.getByRole('textbox'), {
      target: { value: '{"v":1,"lines":[{"key":"a","short":"EX1"}]}' },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Usar esta configuração' }));
    expect(replaced).toHaveBeenCalledOnce();
    expect(replaced.mock.calls[0]?.[0].lines).toHaveLength(1);
    await fireEvent.click(screen.getByRole('button', { name: 'Colar uma configuração' }));
    await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'oi' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Usar esta configuração' }));
    expect(await screen.findByText('Isso não é uma configuração do Argos.')).toBeTruthy();
  });
});
