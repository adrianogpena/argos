import { fireEvent, render } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import health from '../dev/fixtures/health.json';
import {
  buildMeasure,
  buildMember,
  byName,
  type ExamItem,
  type ExamResult,
  type MeasureItem,
  type MemberItem,
  measureTiles,
} from '../src/lib/saude.js';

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
const { default: Medidas } = await import('../src/routes/saude/Medidas.svelte');
const { default: Exames } = await import('../src/routes/saude/Exames.svelte');
const { default: MemberForm } = await import('../src/routes/saude/MemberForm.svelte');
const { default: MeasureForm } = await import('../src/routes/saude/MeasureForm.svelte');
const { session } = await import('../src/lib/session.svelte.js');

const members = health.members as MemberItem[];
const measures = health.measures as MeasureItem[];
const exams = health.exams as unknown as ExamItem[];
const results = health.results as unknown as ExamResult[];
const ana = members[0] as MemberItem;
const rex = members[1] as MemberItem;

beforeEach(() => {
  calls.length = 0;
  session.mode = 'live';
});

describe('Saúde › lógica (S-02, S-05, S-07)', () => {
  it('ordena pessoas e bichos por nome em pt-BR', () => {
    expect(byName([rex, ana, { ...ana, id: 'z', name: 'Álvaro' }]).map((m) => m.name)).toEqual([
      'Álvaro',
      'Ana Exemplo',
      'Rex Exemplo',
    ]);
  });

  it('tiles: peso com variação, altura com data, idade e espécie do bicho', () => {
    const t = measureTiles(ana, measures, '2026-12-05');
    expect(t[0]).toMatchObject({ k: 'Peso atual', v: '69,8', u: 'kg', s: '▼ 0,7 kg desde 01/10/2026' });
    expect(t[1]).toMatchObject({ k: 'Altura atual', v: '170', u: 'cm', s: 'em 01/01/2026' });
    expect(t[2]).toMatchObject({ k: 'Pessoa', v: '36 anos e 6 meses', s: 'nasc. 10/05/1990' });
    const p = measureTiles(rex, [], '2026-12-05');
    expect(p[0]).toMatchObject({ v: '–' });
    expect(p[2]).toMatchObject({ k: 'Bicho · Cão' });
    expect(measureTiles({ ...ana, birth: '' }, [], '2026-12-05')[2]?.v).toBe('–');
  });

  it('cadastro: nome obrigatório, nascimento válido, vazios viram null', () => {
    expect(buildMember({ name: '  ', kind: 'human', birth: '', species: '', sex: '', notes: '' })).toEqual({
      ok: false,
      message: 'Confira o nome.',
    });
    expect(buildMember({ name: 'A', kind: 'human', birth: '31/12/2000', species: '', sex: '', notes: '' })).toEqual({
      ok: false,
      message: 'Confira a data de nascimento.',
    });
    expect(buildMember({ name: 'Bia', kind: 'pet', birth: '', species: 'Gato', sex: '', notes: '' })).toEqual({
      ok: true,
      body: { name: 'Bia', kind: 'pet', species: 'Gato', sex: null, birth: null, notes: null },
    });
  });

  it('medida: peso 0,01–1000 com 3 casas, altura 1–300 com 1 casa; vírgula decimal', () => {
    const f = { member: 'm1', metric: 'weight', value: '70,1234', date: '2026-12-01' };
    expect(buildMeasure(f)).toEqual({
      ok: true,
      body: { memberId: 'm1', metric: 'weight', value: 70.123, date: '2026-12-01' },
    });
    expect(buildMeasure({ ...f, metric: 'height', value: '170,26' })).toMatchObject({ body: { value: 170.3 } });
    expect(buildMeasure({ ...f, value: '1000,5' })).toEqual({ ok: false, message: 'Confira o valor.' });
    expect(buildMeasure({ ...f, metric: 'height', value: '0,5' })).toEqual({ ok: false, message: 'Confira o valor.' });
    expect(buildMeasure({ ...f, date: '' })).toEqual({ ok: false, message: 'Confira a data.' });
    expect(buildMeasure({ ...f, metric: 'x' })).toEqual({ ok: false, message: 'Confira a medida.' });
  });
});

describe('Saúde › telas', () => {
  it('Medidas: gráfico, registros e alternância peso/altura; vazio explicativo', async () => {
    const mine = measures.filter((x) => x.member === 'm1');
    const { container, getByText } = render(Medidas, {
      member: ana,
      measures: mine,
      today: '2026-12-05',
      onedit: () => {},
      ondelete: () => {},
    });
    expect(container.querySelectorAll('.list li')).toHaveLength(2);
    expect(container.querySelector('svg.chart')?.getAttribute('aria-label')).toContain('2 registro(s), último 69,8 kg');
    await fireEvent.click(getByText('Altura'));
    expect(container.querySelectorAll('.list li')).toHaveLength(1);
    const e = render(Medidas, { member: rex, measures: [], today: '2026-12-05', onedit: () => {}, ondelete: () => {} });
    expect(e.getByText('Sem registros de peso.')).toBeTruthy();
  });

  it('Exames: selo Acima, variação, referência, detalhe com faixa e laudos', async () => {
    const { container, getAllByText, getByText } = render(Exames, {
      member: ana,
      exams,
      results: results.filter((r) => r.member === 'm1'),
    });
    const t = container.textContent ?? '';
    expect(t).toContain('Sangue');
    expect(t).toContain('Urina');
    expect(t).toContain('Acima');
    expect(t).toContain('▼ 0,3 desde 01/03/2026');
    expect(t).toContain('<0,3 mg/dL');
    expect(t).toContain('Laboratório Exemplo · emitido em 03/09/2026');
    expect(container.querySelectorAll('.band')).toHaveLength(1);
    await fireEvent.click(getAllByText('O que é')[1] as HTMLElement);
    expect(getByText('Albuminúria', { selector: 'h2' })).toBeTruthy();
    expect(getByText('O que mede')).toBeTruthy();
  });

  it('Exames sem resultados orienta a importar o laudo', () => {
    const { container } = render(Exames, { member: rex, exams: [], results: [] });
    expect(container.textContent).toContain('Nenhum exame deste cadastro ainda.');
    expect(container.textContent).toContain('Nenhum laudo.');
  });

  it('MemberForm: novo manda POST; edição manda PATCH com rev; apagar chama o pai', async () => {
    const done = vi.fn();
    const del = vi.fn();
    const n = render(MemberForm, { editing: null, ondone: done, oncancel: () => {}, ondelete: del });
    await fireEvent.submit(n.container.querySelector('form') as HTMLFormElement);
    await n.findByText('Confira o nome.');
    await fireEvent.input(n.container.querySelector('#mf-name') as HTMLInputElement, { target: { value: 'Bia' } });
    await fireEvent.submit(n.container.querySelector('form') as HTMLFormElement);
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith('done', 'novo'));
    expect(calls[0]).toMatchObject({
      path: '/api/health/members',
      method: 'POST',
      body: { name: 'Bia', kind: 'human' },
    });
    n.unmount();
    const e = render(MemberForm, { editing: { ...ana, rev: 3 }, ondone: done, oncancel: () => {}, ondelete: del });
    await fireEvent.submit(e.container.querySelector('form') as HTMLFormElement);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({
      path: '/api/health/members/m1',
      method: 'PATCH',
      body: { rev: 3, birth: '1990-05-10' },
    });
    await fireEvent.click(e.getByText('Apagar'));
    expect(del).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }));
  });

  it('MeasureForm: mesmo dia substitui (um POST); mudar a data apaga o antigo antes', async () => {
    const done = vi.fn();
    const w2 = measures[1] as MeasureItem;
    const a = render(MeasureForm, { member: 'm1', editing: w2, ondone: done, oncancel: () => {} });
    await fireEvent.submit(a.container.querySelector('form') as HTMLFormElement);
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(calls.map((c) => c.method)).toEqual(['POST']);
    expect(calls[0]).toMatchObject({
      path: '/api/health/measures',
      body: { memberId: 'm1', metric: 'weight', value: 69.8, date: '2026-11-01' },
    });
    a.unmount();
    calls.length = 0;
    const b = render(MeasureForm, { member: 'm1', editing: w2, ondone: done, oncancel: () => {} });
    await fireEvent.input(b.container.querySelector('#ms-date') as HTMLInputElement, {
      target: { value: '2026-11-02' },
    });
    await fireEvent.submit(b.container.querySelector('form') as HTMLFormElement);
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'DELETE /api/health/measures/w2',
      'POST /api/health/measures',
    ]);
  });
});
