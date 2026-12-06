import { expect, test } from '@playwright/test';
import { APP } from './helpers.js';

test('instalável: manifest com ícones, standalone e service worker ativo', async ({ page, request }) => {
  await page.goto(`${APP}/`);
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  expect(href).toBeTruthy();
  const m = await (await request.get(`${APP}${href}`)).json();
  expect(m.display).toBe('standalone');
  expect(m.start_url).toBe('/');
  const sizes = (m.icons as { sizes: string }[]).map((i) => i.sizes);
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
  for (const i of m.icons as { src: string }[]) expect((await request.get(`${APP}${i.src}`)).ok()).toBe(true);
  const ready = await page.evaluate(async () => !!(await navigator.serviceWorker.ready).active);
  expect(ready).toBe(true);
  await expect(page.locator('meta[name=theme-color]').first()).toHaveAttribute('content', /#/);
});
