import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { MIRROR, pair } from './helpers.js';

const seed = (page: Page, value: unknown): Promise<void> =>
  page.evaluate(
    (v) =>
      new Promise<void>((ok) => {
        const r = indexedDB.open('argos');
        r.onsuccess = () => {
          const tx = r.result.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(v, 'bus.setup');
          tx.oncomplete = () => ok();
        };
      }),
    value,
  );

const setup = {
  v: 1,
  settings: { count: 2, interval: 30, maxBack: 15, ghost: 10, theme: 'auto' },
  activeLine: 'a',
  lines: [
    {
      key: 'a',
      kind: 'stcp',
      short: 'EX1',
      color: '#0066AA',
      activeDir: 0,
      dirs: [
        {
          id: 0,
          name: 'Alameda Seis',
          myStop: 'EXA6',
          stops: ['EXA1', 'EXA2', 'EXA3', 'EXA4', 'EXA5', 'EXA6'].map((c) => ({ id: c, code: c, name: `Parada ${c}` })),
        },
      ],
    },
    {
      key: 'u',
      kind: 'unir',
      short: 'U',
      name: 'Casa para Trabalho Exemplo',
      arrive: 'trabalho',
      routes: [{ from: 'vng:101', to: ['vng:102'] }],
    },
  ],
  unir: 2,
  metroFav: [],
  unirStops: ['vng:101', 'vng:102'],
  unirOnlyDest: [],
  unirSkip: [],
  stopNames: {},
};

test('espelho: início com gasto do mês, tanque, carro, gasto por dia, revisão, lembretes e módulos', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/`);
  await expect(page.getByRole('heading', { name: /Gasto em dezembro/ })).toBeVisible();
  await expect(page.getByRole('img', { name: /39% do gasto do mês anterior/ })).toBeVisible();
  await expect(page.getByText('de € 200 no mês anterior')).toBeVisible();
  await expect(page.getByText('▼ 61% contra o mês anterior')).toBeVisible();
  await expect(page.getByRole('img', { name: /Tanque 60%/ })).toBeVisible();
  await expect(page.getByText('27 L · autonomia 380 km')).toBeVisible();
  await expect(page.getByText('123.456')).toBeVisible();
  await expect(page.getByText('Consumo médio 6,2 L/100 km')).toBeVisible();
  await expect(page.locator('.chart-sum')).toHaveText('Média € 16 por dia · maior dia 4 (€ 40)');
  await expect(page.getByText('3', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('gastos para revisar')).toBeVisible();
  await expect(page.getByText('Revisão Exemplo')).toBeVisible();
  await expect(page.getByText('passou 300 km')).toBeVisible();
  await expect(page.getByText('vencido')).toBeVisible();
  await expect(page.getByText('em 12 dias')).toBeVisible();
  await expect(page.getByRole('link', { name: /Transporte/ }).first()).toBeVisible();
  await page.getByRole('link', { name: 'Revisar' }).click();
  await expect(page).toHaveURL(/\/gastos\/lancamentos$/);
});

test('espelho: início mostra o próximo ônibus (STCP ao vivo e UNIR por horário) e isola falhas', async ({ page }) => {
  await page.route('https://paragens.amp.pt/**', async (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).searchParams.get('id') ?? '');
    const horarios: unknown[] = [];
    for (let h = 0; h < 24; h++)
      for (const m of [0, 20, 40])
        horarios.push({
          trip_id: `t-${h}-${m}`,
          chegada: `${String(h).padStart(2, '0')}:${String(id === 'vng:101' ? m : m + 10).padStart(2, '0')}:00`,
          linha: '7',
          destino: 'Fim Exemplo',
          sentido: 'A',
        });
    await route.fulfill({ json: { prg: id, designa: 'Parada Exemplo', lat: 41.1, lon: -8.6, horarios } });
  });
  await pair(page, MIRROR);
  await seed(page, setup);
  await page.goto(`${MIRROR}/`);
  const card = page.locator('#bus-next');
  await expect(card).toContainText('Próximo ônibus');
  await expect(card).toContainText('EX1 → Alameda Seis');
  await expect(card).toContainText('Parada EXA6 · ao vivo');
  await expect(card.locator('li').first().locator('.am')).toContainText('11');
  await expect(card).toContainText('Casa para Trabalho Exemplo');
  await expect(card).toContainText('linha 7');
  await expect(card).toContainText('· horário');

  await page.route('**/api/stcp/**', (r) => r.fulfill({ status: 502, json: { error: { code: 'upstream', message: 'x' } } }));
  await page.reload();
  await expect(page.locator('#bus-next')).toContainText('Sem resposta agora.');
  await expect(page.locator('#bus-next')).toContainText('linha 7');
});

test('celular: a página não ganha rolagem horizontal e a barra de menu cobre a largura da tela', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/`);
  await expect(page.getByRole('img', { name: /Tanque 60%/ })).toBeVisible();
  const m = await page.evaluate(() => ({
    iw: window.innerWidth,
    sw: document.documentElement.scrollWidth,
    nav: document.querySelector('nav')?.getBoundingClientRect().width ?? 0,
  }));
  expect(m.sw).toBeLessThanOrEqual(m.iw);
  expect(m.nav).toBeGreaterThanOrEqual(m.iw - 20);
});
