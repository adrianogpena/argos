import type { BusResult } from '@argos/core/transport';
import { render, screen, waitFor } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import report from '../dev/fixtures/home-report.json';
import {
  busLine,
  consumptionText,
  dailySummary,
  deltaText,
  euroRound,
  minsText,
  spendFraction,
} from '../src/lib/home.js';

vi.mock('../src/lib/api.js', async (orig) => {
  const real = await orig<typeof import('../src/lib/api.js')>();
  return {
    ...real,
    request: async (path: string) => {
      if (path === '/api/reports/home') {
        return report;
      }
      return { value: null, rev: 0, ok: true };
    },
  };
});
const { default: Home } = await import('../src/routes/Home.svelte');
const hm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);

describe('Início › funções (I-01, I-04..I-06)', () => {
  it('gasto: fração contra o mês anterior, variação e euro inteiro', () => {
    expect(spendFraction({ totalCents: 7750, prevTotalCents: 20000 })).toBeCloseTo(0.3875);
    expect(spendFraction({ totalCents: 7750, prevTotalCents: 0 })).toBe(0);
    expect(deltaText(-0.6125)).toBe('▼ 61% contra o mês anterior');
    expect(deltaText(0.2)).toBe('▲ 20% contra o mês anterior');
    expect(deltaText(0)).toBe('0% contra o mês anterior');
    expect(deltaText(null)).toBe('sem mês anterior para comparar');
    expect(euroRound(7750)).toBe('€ 78');
  });

  it('carro e gasto por dia', () => {
    expect(consumptionText(6.24)).toBe('Consumo médio 6,2 L/100 km');
    expect(consumptionText(null)).toBe('Consumo ainda sem abastecimentos completos');
    expect(
      dailySummary({ days: 5, totals: [2500, 0, 1250, 4000, 0], avgCents: 1550, maxCents: 4000, daysWithSpend: 3 }),
    ).toBe('Média € 16 por dia · maior dia 4 (€ 40)');
    expect(minsText(59)).toBe('59');
    expect(minsText(65)).toBe('1 h 05');
  });

  it('próximo ônibus: STCP com os seguintes, UNIR com chegada, vazios por tipo e falha', () => {
    const t = new Date(2026, 5, 10, 9, 0).getTime();
    const stcp = { kind: 'stcp', label: 'EX1 → Fim', stop: 'Parada Exemplo', minutesList: [4, 11, 70] } as BusResult;
    expect(busLine(stcp, hm)).toEqual({
      label: 'EX1 → Fim',
      detail: 'Parada Exemplo · ao vivo · depois 11 · 1 h 10 min',
      minutes: 4,
    });
    const unir = {
      kind: 'unir',
      label: 'Casa',
      line: '7',
      depAt: t,
      to: 'Fim Exemplo',
      doneAt: t + 600000,
      est: true,
      minutes: 3,
    } as BusResult;
    expect(busLine(unir, hm)).toEqual({
      label: 'Casa',
      detail: 'linha 7 às 09:00 para Fim Exemplo · chega ≈09:10 · horário',
      minutes: 3,
    });
    expect(busLine({ kind: 'unir', label: 'U', empty: true }, hm).detail).toBe('Nenhum horário nos próximos 7 dias.');
    expect(busLine({ kind: 'stcp', label: 'S', empty: true }, hm).detail).toBe('Sem previsão agora.');
    expect(busLine({ kind: 'stcp', label: 'S', err: true }, hm)).toEqual({
      label: 'S',
      detail: 'Sem resposta agora.',
      minutes: null,
    });
  });
});

describe('Início › tela', () => {
  it('mostra os cards do relatório e o aviso de revisão', async () => {
    render(Home);
    expect(await screen.findByText('Gasto em dezembro')).toBeTruthy();
    expect(screen.getByText('de € 200 no mês anterior')).toBeTruthy();
    expect(screen.getByText('27 L · autonomia 380 km')).toBeTruthy();
    expect(screen.getByText('gastos para revisar')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Revisar' }).getAttribute('href')).toBe('/gastos/lancamentos');
    expect(screen.getByText('Revisão Exemplo')).toBeTruthy();
    expect(screen.getAllByRole('link').filter((a) => a.getAttribute('href') === '/transporte').length).toBeGreaterThan(
      0,
    );
  });

  it('mês sem gastos mostra o vazio, sem revisão, lembretes nem tanque', async () => {
    const empty = {
      ...report,
      daily: { ...report.daily, maxCents: 0, totals: [0, 0], avgCents: 0 },
      pendingReview: 0,
      reminders: [],
      tank: null,
    };
    Object.assign(report, empty);
    render(Home);
    expect(await screen.findByText('Sem gastos neste mês.')).toBeTruthy();
    expect(screen.queryByText('gastos para revisar')).toBeNull();
    await waitFor(() => expect(screen.queryByText('Tanque')).toBeNull());
  });
});
