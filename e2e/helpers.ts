import type { Page } from '@playwright/test';

export const APP = 'http://localhost:4173';
export const APP_RW = 'http://localhost:4174';

export const pair = async (page: Page, base: string): Promise<void> => {
  await page.goto(`${base}/`);
  await page.getByLabel('Código').fill('ABCD2345');
  await page.getByRole('button', { name: 'Parear' }).click();
  await page.getByRole('heading', { name: 'Parear este aparelho' }).waitFor({ state: 'detached' });
};
