import { expect, test } from '@playwright/test';
import { LIVE, MIRROR, pair } from './helpers.js';

test('espelho: chips, tiles, gráfico e registros sem botões de escrita', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/saude`);
  await expect(page).toHaveURL(/\/saude\/m1\/medidas$/);
  await expect(page.getByRole('button', { name: 'Ana Exemplo' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Rex Exemplo' })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Medida' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Editar' })).toHaveCount(0);

  const tiles = page.locator('.tiles');
  await expect(tiles).toContainText('Peso atual');
  await expect(tiles).toContainText('69,8');
  await expect(tiles).toContainText('▼ 0,7 kg desde 01/10/2026');
  await expect(tiles).toContainText('170');
  await expect(tiles).toContainText('nasc. 10/05/1990');
  await expect(page.getByRole('group', { name: /Peso ao longo do tempo: 2 registro/ })).toBeVisible();
  await expect(page.locator('.list li')).toHaveCount(2);

  await page.getByRole('button', { name: 'Altura' }).click();
  await expect(page.locator('.list li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Rex Exemplo' }).click();
  await expect(page).toHaveURL(/\/saude\/m2\/medidas$/);
  await expect(page.getByText('Sem registros de altura.')).toBeVisible();
  await expect(page.locator('.tiles')).toContainText('Bicho · Cão');
});

test('espelho: exames com selo, detalhe com faixa de referência e laudos', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/saude/m1/exames`);
  await expect(page.getByRole('heading', { name: 'Sangue' })).toBeVisible();
  const hb = page.locator('.list li', { hasText: 'HbA1c' }).first();
  await expect(hb).toContainText('5,8 %');
  await expect(hb).toContainText('Acima');
  await expect(hb).toContainText('▼ 0,3 desde 01/03/2026');
  await expect(hb).toContainText('ref. < 5,7');
  const albu = page.locator('.list li', { hasText: 'Albuminúria' });
  await expect(albu).toContainText('<0,3 mg/dL');
  await albu.getByRole('button', { name: 'O que é' }).click();
  await expect(page.getByRole('heading', { name: 'Albuminúria', exact: true })).toBeVisible();
  await expect(page.getByText('Como ler')).toBeVisible();
  await hb.getByRole('button', { name: 'O que é' }).click();
  await expect(page.locator('.band')).toHaveCount(1);
  await expect(page.getByRole('group', { name: /HbA1c: 2 registro/ })).toBeVisible();
  await expect(page.getByText('Laboratório Exemplo · emitido em 03/09/2026')).toBeVisible();
});

test('ao vivo: cadastrar, medir, substituir no mesmo dia, mudar a data e apagar', async ({ page }) => {
  await pair(page, LIVE);
  await page.goto(`${LIVE}/saude/m1/medidas`);
  await page.getByRole('button', { name: '+ Medida' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Valor').fill('0');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg.getByText('Confira o valor.')).toBeVisible();
  await dlg.getByLabel('Valor').fill('68,2');
  await dlg.getByLabel('Data').fill('2026-12-01');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('.list li')).toHaveCount(3);
  await expect(page.locator('.tiles')).toContainText('68,2');

  await page.getByRole('button', { name: '+ Medida' }).click();
  await dlg.getByLabel('Valor').fill('68,0');
  await dlg.getByLabel('Data').fill('2026-12-01');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.locator('.list li')).toHaveCount(3);
  await expect(page.locator('.tiles')).toContainText('68');

  await page.locator('.list li', { hasText: '01/12/2026' }).getByRole('button', { name: 'Editar' }).click();
  await dlg.getByLabel('Data').fill('2026-12-02');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.locator('.list li')).toHaveCount(3);
  await expect(page.locator('.list').getByText('02/12/2026')).toBeVisible();
  await expect(page.locator('.list').getByText('01/12/2026')).toHaveCount(0);

  page.once('dialog', (d) => void d.accept());
  await page.locator('.list li', { hasText: '02/12/2026' }).getByRole('button', { name: 'Apagar' }).click();
  await expect(page.locator('.list li')).toHaveCount(2);
});

test('ao vivo: novo cadastro e apagar com contagem de registros', async ({ page }) => {
  await pair(page, LIVE);
  await page.goto(`${LIVE}/saude/m1/medidas`);
  await page.getByRole('button', { name: '+ Pessoa ou bicho' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg.getByText('Confira o nome.')).toBeVisible();
  await dlg.getByLabel('Nome').fill('Bia Exemplo');
  await dlg.getByLabel('Tipo').selectOption('pet');
  await dlg.getByLabel('Espécie (bicho)').fill('Gato');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole('button', { name: 'Bia Exemplo' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.tiles')).toContainText('Bicho · Gato');

  await page.getByRole('button', { name: 'Editar cadastro' }).click();
  let msg = '';
  page.once('dialog', (d) => {
    msg = d.message();
    void d.accept();
  });
  await dlg.getByRole('button', { name: 'Apagar' }).click();
  await expect(page.getByRole('button', { name: 'Bia Exemplo' })).toHaveCount(0);
  expect(msg).toBe('Apagar Bia Exemplo e 0 registro(s)? Isso não pode ser desfeito.');
});
