import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { LIVE, MIRROR, pair } from './helpers.js';

const unirStub = async (page: Page): Promise<void> => {
  await page.route('https://paragens.amp.pt/**', async (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).searchParams.get('id') ?? '');
    const horarios: unknown[] = [];
    for (let h = 0; h < 24; h++)
      for (const m of [0, 20, 40]) {
        const hh = String(h).padStart(2, '0');
        const at = (min: number) => `${hh}:${String(min).padStart(2, '0')}:00`;
        horarios.push({ trip_id: `t-${h}-${m}`, chegada: id === 'vng:101' ? at(m) : at(m + 10), linha: '7', destino: 'Fim Exemplo', sentido: 'A' });
      }
    await route.fulfill({
      json: { prg: id, designa: id === 'vng:101' ? 'Largo Exemplo' : 'Rua Exemplo', lat: 41.1, lon: -8.6, horarios },
    });
  });
};

test('espelho: Metro com estação, destino, favorita e persistência no aparelho', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/transporte/metro`);
  await expect(page.getByText('Escolha uma estação.')).toBeVisible();
  await page.getByLabel('Estação', { exact: true }).selectOption('A');
  await expect(page.locator('.bus').first()).toContainText('para Praça Exemplo');
  await page.getByLabel('Destino', { exact: true }).selectOption('C');
  await expect(page.locator('.bus').first()).toContainText('Estação C');
  await expect(page.locator('.bus').first()).toContainText('2 paradas');
  await page.getByRole('button', { name: '☆ Favoritar' }).click();
  await expect(page.getByRole('button', { name: '★ Favorita' })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Estação', { exact: true })).toHaveValue('A');
  await expect(page.getByLabel('Destino', { exact: true })).toHaveValue('C');
  await expect(page.getByLabel('Estação', { exact: true }).locator('optgroup').first()).toHaveAttribute('label', 'Favoritas');

  await page.getByRole('button', { name: 'Mostrar mais 10' }).click();
  await expect(page.locator('.bus').count()).resolves.toBeGreaterThan(10);
});

test('espelho: Metro avisa feed vencido', async ({ page }) => {
  await pair(page, MIRROR);
  await page.route('**/gtfs/metro/net.json', async (route) => {
    const r = await route.fetch();
    const j = await r.json();
    await route.fulfill({ json: { ...j, feed: { start: '20200101', end: '20200102', version: '' } } });
  });
  await page.goto(`${MIRROR}/transporte/metro`);
  await expect(page.getByText('Horário do Metro vencido')).toBeVisible();
});

test('espelho: Metro avisa feed perto de vencer (30 dias) e não avisa com folga', async ({ page }) => {
  const feedEnd = (days: number): string => {
    const d = new Date(Date.now() + days * 864e5);
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  };
  let end = feedEnd(10);
  await pair(page, MIRROR);
  await page.route('**/gtfs/metro/net.json', async (route) => {
    const j = await (await route.fetch()).json();
    await route.fulfill({ json: { ...j, feed: { start: '20200101', end, version: '' } } });
  });
  await page.goto(`${MIRROR}/transporte/metro`);
  await expect(page.getByText('Horário do Metro perto de vencer')).toBeVisible();
  await expect(page.getByText('Horário do Metro vencido')).toHaveCount(0);
  end = feedEnd(60);
  await page.reload();
  await expect(page.getByText('Escolha uma estação.')).toBeVisible();
  await expect(page.getByText('perto de vencer')).toHaveCount(0);
});

test('espelho: Unir semeada pelo espelho, apelido, 10 por vez, percurso e cache no aparelho', async ({ page }) => {
  await unirStub(page);
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/transporte`);
  await expect(page).toHaveURL(/\/transporte\/unir$/);
  await expect(page.locator('.bus')).toHaveCount(10);
  await expect(page.getByLabel('Paragem', { exact: true }).locator('option').first()).toHaveText('Casa Exemplo');
  await page.getByRole('button', { name: 'Mostrar mais 10' }).click();
  await expect(page.locator('.bus')).toHaveCount(20);

  await expect(page.getByLabel('Percursos', { exact: true }).locator('option', { hasText: 'Casa Exemplo > Rua Exemplo' })).toHaveCount(1);
  await page.getByLabel('Percursos', { exact: true }).selectOption('vng:101>vng:102');
  await expect(page.getByText('Ônibus do percurso')).toBeVisible();
  await expect(page.locator('.bus').first()).toContainText('Rua Exemplo');
  await expect(page.locator('.bus').first()).toContainText('10 min');

  await page.reload();
  await expect(page.getByLabel('Percursos', { exact: true })).toHaveValue('vng:101>vng:102');
  const days = await page.evaluate(
    () =>
      new Promise<number>((ok) => {
        const r = indexedDB.open('argos');
        r.onsuccess = () => {
          const q = r.result.transaction('kv').objectStore('kv').getAllKeys();
          q.onsuccess = () => ok((q.result as string[]).filter((k) => k.startsWith('argos.unir.')).length);
        };
      }),
  );
  expect(days).toBeGreaterThan(2);
});

test('ao vivo: favorita do Metro grava em prefs bus.setup e aparece em outro aparelho', async ({ page, browser }) => {
  await pair(page, LIVE);
  await page.goto(`${LIVE}/transporte/metro`);
  await page.getByLabel('Estação', { exact: true }).selectOption('B');
  await page.getByRole('button', { name: '☆ Favoritar' }).click();
  await expect(page.getByRole('button', { name: '★ Favorita' })).toBeVisible();
  const other = await browser.newPage({ viewport: { width: 412, height: 915 } });
  await pair(other, LIVE);
  await expect(async () => {
    await other.goto(`${LIVE}/transporte/metro`);
    await expect(other.getByLabel('Estação', { exact: true }).locator('optgroup').first()).toHaveAttribute('label', 'Favoritas', {
      timeout: 1500,
    });
  }).toPass();
});

test('espelho: adicionar linha STCP, minha paragem, rastreio ao vivo, configurações e persistência', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/transporte/unir`);
  await page.getByRole('button', { name: '+ Adicionar linha' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Adicionar linha' }).click();
  await expect(dlg.getByText('Informe o número da linha.')).toBeVisible();
  await dlg.getByLabel('Número da linha').fill('EX1');
  await dlg.getByLabel('Um código de paragem desta linha').fill('EXA1');
  await dlg.getByRole('button', { name: 'Adicionar linha' }).click();
  await expect(dlg).toBeHidden();
  await expect(page).toHaveURL(/\/transporte\/l[a-z0-9]+$/);
  await expect(page.getByText('Alameda Seis', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Toque numa paragem abaixo')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Um sentido' })).toBeDisabled();

  await page.getByRole('button', { name: /Alameda Seis EXA6/ }).click();
  await page.getByRole('button', { name: 'Definir como minha paragem' }).click();
  const panel = page.locator('section.panel[aria-live]');
  await expect(panel).toContainText('Minha paragem');
  await expect(panel.locator('.bus').first()).toContainText('11min');
  await expect(panel.locator('.bus').first()).toContainText('a 3 paragens');
  await expect(panel.locator('.bus').first()).toContainText('próxima: Praça Três em 2 min');
  await expect(panel.locator('.bus').first()).toContainText('2 min de atraso');
  await expect(panel.locator('.bus').first()).toContainText('para Alameda Seis');
  await expect(page.locator('.tl .marker').first()).toContainText('Próximo');
  await expect(page.locator('.tl .stop.mine')).toContainText('MINHA PARAGEM');
  await expect(panel).toContainText(/Atualizado \d\d:\d\d:\d\d · \d+s/);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Linha EX1 para Alameda Seis' })).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('section.panel[aria-live] .bus').first()).toContainText('a 3 paragens');

  await page.getByRole('button', { name: 'Configurações' }).click();
  await expect(dlg).toContainText(/Hoje neste aparelho: \d+ requisições à STCP em \d+ atualizações/);
  await dlg.getByRole('group', { name: 'Atualizar a cada' }).getByRole('button', { name: '60 s' }).click();
  await expect(dlg.getByRole('group', { name: 'Atualizar a cada' }).getByRole('button', { name: '60 s' })).toHaveAttribute('aria-pressed', 'true');
  await dlg.getByRole('button', { name: 'Colar uma configuração' }).click();
  await dlg.getByLabel('Configuração').fill('{"v":2}');
  await dlg.getByRole('button', { name: 'Usar esta configuração' }).click();
  await expect(dlg.getByText('Isso não é uma configuração do Argos.')).toBeVisible();
  await dlg.getByRole('button', { name: 'Pronto' }).click();

  await page.getByRole('button', { name: '⋯ Linha' }).click();
  page.once('dialog', (d) => void d.accept());
  await dlg.getByRole('button', { name: 'Remover linha' }).click();
  await expect(page).toHaveURL(/\/transporte\/unir$/);
  await expect(page.getByRole('button', { name: /Linha EX1/ })).toHaveCount(0);
});
