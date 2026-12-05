import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { LIVE, MIRROR, pair } from './helpers.js';

const QR_FILE = join(process.cwd(), 'e2e', 'fixtures', 'qr-fiscal.png');
const QR_B64 = readFileSync(QR_FILE).toString('base64');
const OCR_TEXT = 'MERCADO EXEMPLO\nDescricao Valor\nLEITE EXEMPLO 1,40 A\nARROZ EXEMPLO 2,60 A\nCAFE EXEMPLO 6,00 B\nTOTAL 10,00';

// getUserMedia falso: desenha a imagem de teste (QR fictício) numa tela e a entrega como vídeo.
const FAKE_CAMERA = `(() => {
  const img = new Image();
  img.src = 'data:image/png;base64,${QR_B64}';
  window.__cam = { opens: 0, stops: 0 };
  navigator.mediaDevices.getUserMedia = async () => {
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const x = c.getContext('2d');
    const draw = () => {
      x.fillStyle = '#fff';
      x.fillRect(0, 0, 640, 480);
      const k = Math.min(440 / img.height, 440 / img.width);
      x.drawImage(img, (640 - img.width * k) / 2, (480 - img.height * k) / 2, img.width * k, img.height * k);
    };
    draw();
    const timer = setInterval(draw, 100);
    const stream = c.captureStream(15);
    window.__cam.opens++;
    for (const t of stream.getTracks()) {
      const stop = t.stop.bind(t);
      t.stop = () => {
        clearInterval(timer);
        window.__cam.stops++;
        stop();
      };
    }
    return stream;
  };
})();`;

// Leitor de texto falso: o e2e não baixa os 9 MB do Tesseract; só confere o que o app lhe entrega.
const FAKE_TESSERACT = `window.Tesseract = {
  createWorker: async (lang, oem, opts) => {
    window.__ocr = { lang, opts: { workerPath: opts.workerPath, corePath: opts.corePath, langPath: opts.langPath }, img: null };
    return {
      setParameters: async () => {},
      recognize: async (img) => {
        window.__ocr.img = img && img.constructor ? img.constructor.name : typeof img;
        return { data: { text: ${JSON.stringify(OCR_TEXT)} } };
      },
      terminate: async () => {},
    };
  },
};`;

interface Seen {
  url: string;
  method: string;
  post: string | null;
}
const watch = (page: Page): Seen[] => {
  const seen: Seen[] = [];
  page.on('request', (r) => seen.push({ url: r.url(), method: r.method(), post: r.postData() }));
  return seen;
};

// O service worker atende /ocr/ antes do page.route: bloqueado para o leitor falso valer.
test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-05T10:00:00'));
});

test('espelho: lista as faturas do mês sem câmera nem botões de escrita', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/faturas`);
  await expect(page.getByRole('heading', { name: 'Faturas', level: 1 })).toBeVisible();
  await expect(page.getByText('valores do QR não fecham')).toBeVisible();
  await expect(page.getByText('5 itens')).toBeVisible();
  await expect(page.getByText('palpite: Mercado')).toBeVisible();
  await expect(page.getByText('Comprador: NIF 123456789')).toBeVisible();
  const nav = page.getByRole('group', { name: 'Dinheiro' });
  await expect(nav.getByRole('link', { name: 'Resumo' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Faturas' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Faturas', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('sem NIF (consumidor final)').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir câmera' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Apagar' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Ler itens/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'e-fatura' }).click();
  await expect(page.getByText('FR EXEMPLO/3')).toBeVisible();
  await expect(page.getByText('FT EXEMPLO/1')).toHaveCount(0);
});

test('espelho: aba Mercado mostra o relatório do mês', async ({ page }) => {
  await pair(page, MIRROR);
  await page.goto(`${MIRROR}/faturas/mercado`);
  await expect(page.getByRole('heading', { name: /Mercado em Dezembro/ })).toBeVisible();
  await expect(page.getByText('3 talões').first()).toBeVisible();
  await expect(page.getByText('1 talão(ões) sem gasto ligado em Gastos.')).toBeVisible();
  await expect(page.getByText('Mercearia')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Preço × quantidade/ })).toBeVisible();
});

test.describe('ao vivo, em sequência', () => {
  test.describe.configure({ mode: 'serial' });

  test('câmera falsa lê o QR, salva, fecha a câmera e não altera Gastos (decisões 9 e 10)', async ({ page }) => {
    await page.addInitScript(FAKE_CAMERA);
    const seen = watch(page);
    await pair(page, LIVE);
    await page.goto(`${LIVE}/faturas`);
    await page.getByRole('button', { name: 'Abrir câmera' }).click();
    await expect(page.locator('p.msg', { hasText: 'Salva ✓' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Abrir câmera' })).toBeVisible();
    await expect(page.locator('.scan')).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Última lida' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __cam: { opens: number; stops: number } }).__cam)).toEqual({
      opens: 1,
      stops: 1,
    });
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as { __cam: { opens: number } }).__cam.opens)).toBe(1);

    await expect(page.getByRole('heading', { name: 'Quem é este comerciante?' })).toBeVisible();
    await page.getByLabel('Nome').fill('Padaria Exemplo');
    await page.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText('Padaria Exemplo').first()).toBeVisible();

    const writes = seen.filter((s) => s.method !== 'GET').map((s) => new URL(s.url).pathname);
    expect(writes).toContain('/api/fiscal-docs/qr');
    expect(writes.filter((p) => /^\/api\/(expenses|income|rules)/.test(p))).toEqual([]);
  });

  test('a mesma fatura por foto é recusada como repetida', async ({ page }) => {
    await pair(page, LIVE);
    await page.goto(`${LIVE}/faturas`);
    await page.locator('#fat-file').setInputFiles(QR_FILE);
    await expect(page.locator('p.msg', { hasText: 'Esta fatura já estava salva.' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('Ler itens: a foto fica no aparelho e só os itens conferidos são enviados (decisão 7)', async ({ page }) => {
    await page.route('**/ocr/tesseract.min.js', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_TESSERACT }));
    await pair(page, LIVE);
    await page.goto(`${LIVE}/faturas`);
    const seen = watch(page);
    const card = page.locator('li', { hasText: 'Padaria Exemplo' });
    await card.getByRole('button', { name: 'Ler itens' }).click();
    await expect(page.getByRole('heading', { name: 'Itens da fatura' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Salvar itens' })).toBeDisabled();
    await page.locator('#fat-photo').setInputFiles(QR_FILE);
    await expect(page.getByText(/3 linhas lidas/)).toBeVisible();
    await expect(page.getByText(/= total da fatura/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Salvar itens' })).toBeEnabled();

    await page.getByLabel('Valor').nth(2).fill('5,00');
    await page.getByLabel('Valor').nth(2).blur();
    await expect(page.getByText(/faltam/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Salvar itens' })).toBeDisabled();
    await page.getByLabel('Valor').nth(2).fill('6,00');
    await page.getByLabel('Valor').nth(2).blur();
    await expect(page.getByRole('button', { name: 'Salvar itens' })).toBeEnabled();
    await page.getByRole('button', { name: 'Salvar itens' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText('Itens salvos ✓ 3 linhas')).toBeVisible();
    await expect(card.getByText('3 itens')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Refazer itens' })).toBeVisible();

    const ocr = await page.evaluate(
      () => (window as unknown as { __ocr: { lang: string; img: string; opts: Record<string, string> } }).__ocr,
    );
    expect(ocr.img).toBe('HTMLCanvasElement');
    expect(Object.values(ocr.opts).every((v) => v.startsWith('/ocr'))).toBe(true);

    const origin = new URL(LIVE).origin;
    expect(seen.every((s) => new URL(s.url).origin === origin)).toBe(true);
    const sent = seen.filter((s) => s.method !== 'GET');
    expect(sent.map((s) => `${s.method} ${new URL(s.url).pathname}`)).toEqual([
      'PUT /api/fiscal-docs/500000000-EXMP1234-123/items',
    ]);
    const body = sent[0]?.post ?? '';
    expect(body).not.toMatch(/iVBOR|data:image|blob:/);
    expect(Object.keys(JSON.parse(body))).toEqual(['items']);
    expect(body.length).toBeLessThan(2000);
  });

  test('apagar pede confirmação e tira a fatura da lista', async ({ page }) => {
    await pair(page, LIVE);
    await page.goto(`${LIVE}/faturas`);
    const card = page.locator('li', { hasText: 'Padaria Exemplo' });
    let asked = '';
    page.once('dialog', (d) => {
      asked = d.message();
      void d.accept();
    });
    await card.getByRole('button', { name: 'Apagar' }).click();
    await expect(page.locator('li', { hasText: 'Padaria Exemplo' })).toHaveCount(0);
    expect(asked).toContain('e os itens lidos');
  });
});
