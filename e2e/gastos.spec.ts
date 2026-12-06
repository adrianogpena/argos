import { expect, test } from '@playwright/test';
import { APP, APP_RW, pair } from './helpers.js';

test('lista os lançamentos', async ({ page }) => {
  await pair(page, APP);
  await page.goto(`${APP}/gastos/lancamentos`);
  await expect(page.getByRole('button', { name: /Revisar \(3\)/ })).toBeVisible();
});

test('filtro Revisar, confirmar e editar com regra', async ({ page }) => {
  await pair(page, APP_RW);
  await page.goto(`${APP_RW}/gastos/lancamentos`);
  await page.getByRole('button', { name: /Revisar \(3\)/ }).click();
  await expect(page.getByText('Cinema Exemplo')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Confirmar/ })).toHaveCount(2);
  await page.getByRole('button', { name: /Confirmar/ }).first().click();
  await page.getByRole('button', { name: 'Editar' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByText(/Aplicar aos 1 lançamentos parecidos/)).toBeVisible();
  await page.getByLabel('Tipo de gasto').selectOption('flexible');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('formulário recusa valor vazio', async ({ page }) => {
  await pair(page, APP_RW);
  await page.goto(`${APP_RW}/gastos/lancamentos`);
  await page.getByRole('button', { name: '+ Novo gasto' }).click();
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Confira o valor.')).toBeVisible();
});
