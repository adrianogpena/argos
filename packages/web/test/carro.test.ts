import { fireEvent, render } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import car from '../dev/fixtures/car.json';
import {
  buildFuel,
  buildService,
  buildStatus,
  carView,
  type FuelItem,
  fuelSubtitle,
  readVehicle,
  reminderText,
  type ServiceItem,
  type StatusItem,
  stationNames,
  type TollItem,
  tollSummary,
} from '../src/lib/carro.js';

const calls: { path: string; method?: string; body?: unknown }[] = [];
vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string, o: { method?: string; body?: unknown } = {}) => {
      calls.push({ path, ...o });
      return { ok: true, id: 'novo' };
    },
  };
});
const { default: FuelForm } = await import('../src/routes/carro/FuelForm.svelte');
const { default: ServiceForm } = await import('../src/routes/carro/ServiceForm.svelte');
const { default: StatusForm } = await import('../src/routes/carro/StatusForm.svelte');
const { default: Resumo } = await import('../src/routes/carro/Resumo.svelte');
const { default: Abastecimentos } = await import('../src/routes/carro/Abastecimentos.svelte');
const { default: Registros } = await import('../src/routes/carro/Registros.svelte');
const { session } = await import('../src/lib/session.svelte.js');

const fuels = car.fuel as unknown as FuelItem[];
const services = car.service as unknown as ServiceItem[];
const statuses = car.status as unknown as StatusItem[];
const tolls = car.tolls as unknown as TollItem[];
const TODAY = '2026-12-05';

beforeEach(() => {
  calls.length = 0;
  session.mode = 'live';
});

describe('Carro › visão (C-03 a C-07)', () => {
  const v = carView(fuels, services, statuses, TODAY, 45);

  it('7 tiles: odômetro, consumo, média, custo/km, preço médio (3 casas), km/dia, total com manutenção', () => {
    const t = Object.fromEntries(v.tiles.map((x) => [x.k, x.v]));
    expect(v.tiles).toHaveLength(7);
    expect(t.Odômetro).toBe('11.800');
    expect(t['Último consumo']).toBe('18,2');
    expect(t.Média).toBe('16,7');
    expect(t['Preço médio/l']).toMatch(/1,562/);
    expect(t['Total gasto']).toMatch(/613,00/);
  });

  it('sem abastecimento não há tiles nem tanque', () => {
    const e = carView([], services, statuses, TODAY, 45);
    expect(e.tiles).toEqual([]);
    expect(e.tank).toBeNull();
  });

  it('tanque: última leitura com nível, litros pela capacidade do veículo', () => {
    expect(v.tank).toMatchObject({ date: '2026-11-01', pct: 60, liters: 27, rangeKm: 300 });
    expect(carView(fuels, services, statuses, TODAY, 50).tank?.liters).toBe(30);
    expect(
      carView(fuels, services, [{ ...statuses[0], fuelLevel: undefined } as unknown as StatusItem], TODAY, 45).tank,
    ).toBeNull();
  });

  it('lembretes: o mais recente por tipo, atrasado, em breve e ok, nessa ordem', () => {
    expect(v.reminders.map((r) => [r.kind, r.state])).toEqual([
      ['Seguro', 'overdue'],
      ['Troca de óleo', 'soon'],
      ['Inspeção', 'ok'],
    ]);
    expect(reminderText(v.reminders[1] as never)).toBe('faltam 200 km');
    expect(reminderText(v.reminders[0] as never)).toMatch(/^venceu há \d+ dias$/);
    expect(reminderText({ kind: 'x', kmLeft: -50, daysLeft: null, state: 'overdue' })).toBe('passou 50 km');
  });

  it('gráficos: consumo só com tanque cheio, gasto por mês e km por mês', () => {
    expect(v.consumption.map((c) => c.label)).toEqual(['01/09', '20/10']);
    expect(v.spend.at(-1)).toMatchObject({ label: '10/26', value: 90.5 });
    expect(v.km.length).toBeGreaterThan(0);
    expect(v.km.every((m) => m.value >= 0)).toBe(true);
  });

  it('portagens: seis meses por tipo e locais mais caros', () => {
    const s = tollSummary(tolls);
    expect(s.months.map((m) => m.month)).toEqual(['2026-11', '2026-10']);
    expect(s.places[0]).toMatchObject({ place: 'Entrada Exemplo > Saída Exemplo', n: 2, totalCents: 500 });
    expect(s.months[0]).toMatchObject({ toll: 250, parking: 400, totalCents: 650 });
  });

  it('postos mais usados primeiro e o do registro em edição sempre presente', () => {
    expect(stationNames(fuels)).toEqual(['Posto Exemplo', 'Posto Outro']);
    expect(stationNames(fuels, 'Posto Velho')).toEqual(['Posto Exemplo', 'Posto Outro', 'Posto Velho']);
    expect(stationNames([])).toEqual([]);
    expect(readVehicle({ tankL: 52 }).tankL).toBe(52);
    expect(readVehicle({ tankL: 2 }).tankL).toBe(45);
    expect(readVehicle(null).tankL).toBe(45);
    expect(fuelSubtitle(fuels[2] as FuelItem)).toContain('parcial');
  });
});

describe('Carro › formulários (C-13 a C-16)', () => {
  const base = {
    date: '2026-12-01',
    odometer: '12000',
    liters: '40,5',
    total: '60,75',
    station: 'Posto X',
    note: '',
    level: 100,
  };

  it('abastecimento: centavos inteiros, cheio quando o nível é 100, parcial abaixo', () => {
    expect(buildFuel(base)).toEqual({
      ok: true,
      body: {
        date: '2026-12-01',
        odometerKm: 12000,
        liters: 40.5,
        totalCents: 6075,
        full: true,
        fuelLevelPct: 100,
        station: 'Posto X',
        note: null,
      },
    });
    expect(buildFuel({ ...base, level: 60 })).toMatchObject({ body: { full: false, fuelLevelPct: 60 } });
  });

  it.each([
    [{ date: '' }, 'Confira a data.'],
    [{ odometer: '-1' }, 'Confira o km.'],
    [{ liters: '0' }, 'Confira os litros.'],
    [{ liters: '1000' }, 'Confira os litros.'],
    [{ total: '100000' }, 'Confira o valor.'],
    [{ total: '' }, 'Confira o valor.'],
  ])('abastecimento inválido %j', (patch, message) => {
    expect(buildFuel({ ...base, ...patch })).toEqual({ ok: false, message });
  });

  it('odômetro: nível opcional, autonomia 0 a 5000, consumo do painel 0 a 100', () => {
    const f = {
      date: '2026-12-01',
      odometer: '12000',
      levelOn: false,
      level: 50,
      dashRange: '',
      dashAvg: '',
      note: '',
    };
    expect(buildStatus(f)).toMatchObject({
      ok: true,
      body: { fuelLevelPct: null, dashRangeKm: null, dashAvgL100: null },
    });
    expect(buildStatus({ ...f, levelOn: true, dashRange: '550', dashAvg: '6,3' })).toMatchObject({
      body: { fuelLevelPct: 50, dashRangeKm: 550, dashAvgL100: 6.3 },
    });
    expect(buildStatus({ ...f, dashRange: '9999', dashAvg: '150' })).toMatchObject({
      body: { dashRangeKm: null, dashAvgL100: null },
    });
    expect(buildStatus({ ...f, date: 'x' })).toEqual({ ok: false, message: 'Confira a data.' });
    expect(buildStatus({ ...f, odometer: '' })).toEqual({ ok: false, message: 'Confira o km.' });
  });

  it('manutenção: o quê e data obrigatórios; próxima por km ou por data', () => {
    const f = { kind: 'Pneus', date: '2026-12-01', odometer: '', cost: '320,50', nextKm: '50000', nextDate: '' };
    expect(buildService(f)).toEqual({
      ok: true,
      body: { date: '2026-12-01', odometerKm: 0, kind: 'Pneus', costCents: 32050, nextKm: 50000, nextDate: null },
    });
    expect(buildService({ ...f, nextKm: '', nextDate: '2027-01-01' })).toMatchObject({
      body: { nextKm: null, nextDate: '2027-01-01' },
    });
    expect(buildService({ ...f, kind: ' ' })).toEqual({ ok: false, message: 'Diga o que foi feito.' });
    expect(buildService({ ...f, date: '' })).toEqual({ ok: false, message: 'Confira a data.' });
  });

  const submit = async (container: HTMLElement) => {
    const form = container.querySelector('form') as HTMLFormElement;
    await fireEvent.submit(form);
  };
  const type = async (c: HTMLElement, id: string, value: string) =>
    fireEvent.input(c.querySelector(`#${id}`) as HTMLInputElement, { target: { value } });

  it('FuelForm novo manda POST; erro de validação não manda nada', async () => {
    const done = vi.fn();
    const { container, findByText } = render(FuelForm, {
      editing: null,
      lastOdo: 11800,
      stations: ['Posto Exemplo'],
      tankL: 45,
      ondone: done,
      oncancel: () => {},
    });
    expect((container.querySelector('#cf-odo') as HTMLInputElement).value).toBe('11800');
    expect((container.querySelector('#cf-station') as HTMLSelectElement).value).toBe('Posto Exemplo');
    await submit(container);
    await findByText('Confira os litros.');
    expect(calls).toEqual([]);
    await type(container, 'cf-liters', '40,5');
    await type(container, 'cf-total', '60,75');
    await submit(container);
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith('done'));
    expect(calls[0]).toMatchObject({
      path: '/api/car/fuel',
      method: 'POST',
      body: { odometerKm: 11800, liters: 40.5, totalCents: 6075, full: true, station: 'Posto Exemplo' },
    });
  });

  it('FuelForm em edição manda PATCH com o rev do registro', async () => {
    const done = vi.fn();
    const f = { ...(fuels[0] as FuelItem), rev: 4 };
    const { container } = render(FuelForm, {
      editing: f,
      lastOdo: 0,
      stations: ['Posto Exemplo'],
      tankL: 45,
      ondone: done,
      oncancel: () => {},
    });
    expect((container.querySelector('#cf-liters') as HTMLInputElement).value).toBe('40');
    await submit(container);
    await vi.waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls[0]).toMatchObject({ path: '/api/car/fuel/f1', method: 'PATCH', body: { rev: 4, liters: 40 } });
  });

  it('StatusForm e ServiceForm gravam nos caminhos certos', async () => {
    const done = vi.fn();
    const s = render(StatusForm, { editing: null, lastOdo: 12000, tankL: 45, ondone: done, oncancel: () => {} });
    await submit(s.container);
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(calls[0]).toMatchObject({
      path: '/api/car/status',
      method: 'POST',
      body: { odometerKm: 12000, fuelLevelPct: null },
    });
    s.unmount();
    const v = render(ServiceForm, {
      editing: services[0] as ServiceItem,
      lastOdo: 12000,
      ondone: done,
      oncancel: () => {},
    });
    await submit(v.container);
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(calls[1]).toMatchObject({
      path: '/api/car/service/v1',
      method: 'PATCH',
      body: { kind: 'Troca de óleo', costCents: 8000, nextKm: 12000 },
    });
  });
});

describe('Carro › telas', () => {
  it('Resumo mostra lembretes, tanque, tiles, portagens e os três gráficos', () => {
    const view = carView(fuels, services, statuses, TODAY, 45);
    const { container } = render(Resumo, {
      view,
      tolls,
      favorite: null,
      favRev: 0,
      prices: [],
      onchanged: () => {},
    });
    const t = container.textContent ?? '';
    expect(t).toContain('Lembretes');
    expect(t).toContain('atrasado');
    expect(t).toContain('em breve');
    expect(t).toContain('Tanque em 01/11');
    expect(t).toContain('autonomia 300 km');
    expect(t).toContain('Escolha o seu posto favorito.');
    expect(t).toContain('Portagens e estacionamento');
    expect(t).toContain('Onde mais gasta');
    expect(container.querySelectorAll('.charts .panel')).toHaveLength(3);
  });

  it('Resumo sem dados: vazios explicativos e sem portagens', () => {
    const view = carView([], [], [], TODAY, 45);
    const { container } = render(Resumo, {
      view,
      tolls: [],
      favorite: null,
      favRev: 0,
      prices: [],
      onchanged: () => {},
    });
    const t = container.textContent ?? '';
    expect(t).toContain('Registre o primeiro abastecimento');
    expect(t).toContain('Precisa de dois abastecimentos com tanque cheio.');
    expect(t).toContain('Sem gastos ainda.');
    expect(t).toContain('Precisa de duas leituras de odômetro em datas diferentes.');
    expect(t).not.toContain('Portagens');
  });

  it('Abastecimentos: km decrescente, Editar/Apagar só ao vivo e vazio', async () => {
    const onedit = vi.fn();
    const ondelete = vi.fn();
    const { container, getAllByText } = render(Abastecimentos, { fuels, onedit, ondelete });
    const rows = [...container.querySelectorAll('li .num')].map((n) => n.textContent);
    expect(rows).toEqual(['11.500 km', '11.000 km', '10.500 km', '10.000 km']);
    await fireEvent.click(getAllByText('Editar')[0] as HTMLElement);
    await fireEvent.click(getAllByText('Apagar')[1] as HTMLElement);
    expect(onedit).toHaveBeenCalledWith(expect.objectContaining({ id: 'f4' }));
    expect(ondelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'f3' }));
    session.mode = 'mirror';
    const m = render(Abastecimentos, { fuels, onedit, ondelete });
    expect(m.queryAllByText('Editar')).toHaveLength(0);
    const e = render(Abastecimentos, { fuels: [], onedit, ondelete });
    expect(e.getByText('Nenhum abastecimento.')).toBeTruthy();
  });

  it('Registros: manutenções, leituras e capacidade do tanque gravada como preferência', async () => {
    const { container, getByLabelText, getByText } = render(Registros, {
      services,
      statuses,
      tankL: 45,
      vehicleRev: 2,
      onedit: () => {},
      ondelete: () => {},
      onchanged: () => {},
    });
    expect(container.textContent).toContain('Troca de óleo · 01/06/2026');
    expect(container.textContent).toContain('tanque ≈ 27 l (60%)');
    await fireEvent.input(getByLabelText(/Capacidade do tanque/), { target: { value: '50' } });
    await fireEvent.click(getByText('Salvar capacidade'));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      path: '/api/prefs/car.vehicle',
      method: 'PUT',
      body: { value: { tankL: 50 }, rev: 2 },
    });
  });
});
