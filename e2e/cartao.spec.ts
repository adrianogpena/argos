import { expect, test } from '@playwright/test';
import { MIRROR, pair } from './helpers.js';

test('Cartão: alterna os modos e abre Meu plano e Histórico', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/cartao/situacao`);
  const chips = page.getByRole('group', { name: 'Quanto pagar por mês' }).getByRole('button');
  await expect(chips).toHaveCount(2);
  await chips.nth(1).click();
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Meu plano' }).click();
  await expect(page).toHaveURL(/\/cartao\/plano/);
  await page.getByRole('tab', { name: 'Histórico' }).click();
  await expect(page).toHaveURL(/\/cartao\/historico/);
});
