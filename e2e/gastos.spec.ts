import { expect, test } from '@playwright/test';
import { LIVE, MIRROR, pair } from './helpers.js';

test('espelho: lista os lançamentos sem botões de edição', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/gastos/lancamentos`);
  await expect(page.getByRole('button', { name: /Revisar \(3\)/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Editar' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ Novo gasto' })).toHaveCount(0);
});

test('ao vivo: filtro Revisar, confirmar e editar com regra', async ({ page }) => {
  await pair(page, LIVE);
  await page.goto(`${LIVE}/gastos/lancamentos`);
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
  await pair(page, LIVE);
  await page.goto(`${LIVE}/gastos/lancamentos`);
  await page.getByRole('button', { name: '+ Novo gasto' }).click();
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Confira o valor.')).toBeVisible();
});
