import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { LIVE, MIRROR, pair } from './helpers.js';

const dgeg = JSON.parse(readFileSync(join(process.cwd(), 'packages/web/dev/fixtures/car.json'), 'utf8')).dgeg as {
  station: unknown;
  list: unknown;
};

const mockDgeg = async (page: Page): Promise<void> => {
  await page.route('https://precoscombustiveis.dgeg.gov.pt/**', (route) => {
    const body = route.request().url().includes('GetDadosPosto') ? dgeg.station : dgeg.list;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(body),
    });
  });
};

test('espelho: Resumo com lembretes, tanque, números, gasóleo, portagens e sem botões de escrita', async ({ page }) => {
  await mockDgeg(page);
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/carro`);
  await expect(page).toHaveURL(/\/carro\/resumo$/);
  await expect(page.getByRole('button', { name: '+ Abastecer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Editar' })).toHaveCount(0);

  const reminders = page.locator('.panel', { has: page.getByRole('heading', { name: 'Lembretes' }) });
  await expect(reminders.getByText('Seguro')).toBeVisible();
  await expect(reminders.getByText('atrasado')).toBeVisible();
  await expect(reminders.getByText('faltam 200 km')).toBeVisible();

  await expect(page.getByRole('heading', { name: /Tanque em 01\/11/ })).toBeVisible();
  await expect(page.getByRole('img', { name: /Tanque em 60%, cerca de 27 litros/ })).toBeVisible();
  const tiles = page.locator('.tiles');
  await expect(tiles).toContainText('Odômetro');
  await expect(tiles).toContainText('11.800');
  await expect(tiles).toContainText('Total gasto');

  await expect(page.getByText('1,699 €/l')).toBeVisible();
  await expect(page.getByText('▲ subiu 0,079')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Preços anteriores do posto' }).getByText('▼ desceu 0,030')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Trocar posto' })).toHaveCount(0);

  await expect(page.getByRole('heading', { name: 'Portagens e estacionamento' })).toBeVisible();
  await expect(page.getByText('Entrada Exemplo > Saída Exemplo')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Consumo por abastecimento' })).toBeVisible();
});

test('espelho: abas lembram a última e mostram as listas', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/carro`);
  await page.getByRole('tab', { name: 'Abastecimentos' }).click();
  await expect(page).toHaveURL(/\/carro\/abastecimentos$/);
  await expect(page.locator('.list li')).toHaveCount(4);
  await expect(page.getByText('25,00 l · € 42,50 · € 1,700/l').first()).toBeVisible();
  await expect(page.getByText('30,00 l · € 48,00 · € 1,600/l · parcial · Posto Outro')).toBeVisible();
  await page.goto(`${MIRROR}/carro`);
  await expect(page).toHaveURL(/\/carro\/abastecimentos$/);
  await page.getByRole('tab', { name: 'Registros' }).click();
  await expect(page.getByText('Troca de óleo · 01/06/2026')).toBeVisible();
  await expect(page.getByText('tanque ≈ 27 l (60%) · autonomia 300 km · painel 6,2 l/100 km')).toBeVisible();
});

test('ao vivo: abastecer, validar, editar e apagar', async ({ page }) => {
  await mockDgeg(page);
  await pair(page, LIVE);
  await page.goto(`${LIVE}/carro/abastecimentos`);
  await page.getByRole('button', { name: '+ Abastecer' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByLabel('Km do odômetro')).toHaveValue('11800');
  await expect(dlg.getByRole('combobox', { name: 'Posto', exact: true })).toHaveValue('Posto Exemplo');
  await dlg.getByLabel('Litros').fill('0');
  await dlg.getByLabel('Valor total (€)').fill('50');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg.getByText('Confira os litros.')).toBeVisible();

  await dlg.getByLabel('Litros').fill('40,5');
  await dlg.getByLabel('Km do odômetro').fill('12100');
  await dlg.getByRole('combobox', { name: 'Posto', exact: true }).selectOption('__new__');
  await dlg.getByLabel('Nome do novo posto').fill('Posto Novo');
  await dlg.getByLabel('Posição do ponteiro').fill('60');
  await expect(dlg.getByText('≈ 27 l de 45 l')).toBeVisible();
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('.list li')).toHaveCount(5);
  await expect(page.getByText('12.100 km')).toBeVisible();
  await expect(page.getByText(/parcial · Posto Novo/)).toBeVisible();

  const row = page.locator('.list li', { hasText: '12.100 km' });
  await row.getByRole('button', { name: 'Editar' }).click();
  await expect(dlg.getByLabel('Litros')).toHaveValue('40,5');
  await dlg.getByLabel('Observação (opcional)').fill('depois da viagem');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText(/depois da viagem/)).toBeVisible();

  page.once('dialog', (d) => void d.accept());
  await page.locator('.list li', { hasText: '12.100 km' }).getByRole('button', { name: 'Apagar' }).click();
  await expect(page.locator('.list li')).toHaveCount(4);
});

test('ao vivo: odômetro com nível e manutenção com lembrete', async ({ page }) => {
  await pair(page, LIVE);
  await page.goto(`${LIVE}/carro/registros`);
  await page.getByRole('button', { name: '+ Odômetro' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Km do odômetro').fill('');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg.getByText('Confira o km.')).toBeVisible();
  await dlg.getByLabel('Km do odômetro').fill('12000');
  await dlg.getByLabel('Informar o nível do tanque').check();
  await dlg.getByLabel('Posição do ponteiro').fill('100');
  await expect(dlg.getByText('Cheio (≈ 45 l)')).toBeVisible();
  await dlg.getByLabel('Autonomia no painel (km)').fill('550');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText('tanque ≈ 45 l (100%) · autonomia 550 km')).toBeVisible();

  await page.getByRole('button', { name: '+ Manutenção' }).click();
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg.getByText('Diga o que foi feito.')).toBeVisible();
  await dlg.getByLabel('O que foi feito').fill('Pneus');
  await dlg.getByLabel('Custo (€)').fill('320,50');
  await dlg.getByLabel('Próxima aos (km)').fill('50000');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText('Pneus ·')).toBeVisible();
  await expect(page.getByText(/€\s320,50 · próxima 50\.000 km/)).toBeVisible();
  await page.getByRole('tab', { name: 'Resumo' }).click();
  await expect(page.locator('.panel', { has: page.getByRole('heading', { name: 'Lembretes' }) }).getByText('Pneus')).toBeVisible();
});

test('ao vivo: trocar o posto favorito pela lista da DGEG e capacidade do tanque', async ({ page }) => {
  await mockDgeg(page);
  await pair(page, LIVE);
  await page.goto(`${LIVE}/carro/resumo`);
  await page.getByRole('button', { name: 'Trocar posto' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel(/Procurar posto/).fill('cidade exemplo');
  await expect(dlg.getByRole('option')).toHaveCount(1);
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg).toBeHidden();
  await page.reload();
  await expect(page.getByText('Posto Exemplo').first()).toBeVisible();

  await page.getByRole('tab', { name: 'Registros' }).click();
  await page.getByLabel(/Capacidade do tanque/).fill('50');
  await page.getByRole('button', { name: 'Salvar capacidade' }).click();
  await expect(page.getByText('Capacidade salva.')).toBeVisible();
});

test('DGEG fora do ar: aviso sem quebrar a tela', async ({ page }) => {
  await page.route('https://precoscombustiveis.dgeg.gov.pt/**', (route) => route.abort());
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/carro/resumo`);
  await expect(page.getByText('Não consegui consultar o preço agora.')).toBeVisible();
  await expect(page.locator('.tiles')).toContainText('Odômetro');
});

test('espelho: o Resumo aparece mesmo quando preços e portagens não respondem', async ({ page }) => {
  await mockDgeg(page);
  await pair(page, MIRROR);
  await page.route('**/api/car/prices**', () => new Promise(() => undefined));
  await page.route('**/api/car/tolls**', () => new Promise(() => undefined));
  await page.goto(`${MIRROR}/carro`);
  await expect(page.locator('.tiles')).toContainText('Odômetro');
  await expect(page.getByText('Carregando…')).toHaveCount(0);
});
