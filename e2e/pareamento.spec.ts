import { expect, test } from '@playwright/test';
import { APP, pair } from './helpers.js';

test('código errado é recusado e o certo pareia', async ({ page }) => {
  await page.goto(`${APP}/`);
  await page.getByLabel('Código').fill('ERRADO99');
  await page.getByRole('button', { name: 'Parear' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toBeVisible();
  await pair(page, APP);
  await expect(page.getByRole('heading', { name: 'Parear este aparelho' })).toHaveCount(0);
});

test('depois de visto, o mês abre sem rede com o dado salvo', async ({ page, context }) => {
  await pair(page, APP);
  await page.goto(`${APP}/gastos/visao`);
  await expect(page.getByText('Livre para outros gastos')).toBeVisible();
  await page.evaluate(async () => !!(await navigator.serviceWorker.ready).active);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Livre para outros gastos')).toBeVisible();
});
