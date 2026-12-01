// OCR local do talão (Tesseract.js, copiado em lib/ocr/): roda no navegador, offline, e a foto só existe na memória.
// Só navegador (usa DOM e Worker); a lógica de interpretar o texto fica em lib/qr-ocr.js.
const DIR = new URL('./ocr/', import.meta.url).href;
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

function loadScript(src) {
  return new Promise((ok, no) => {
    if (window.Tesseract) return ok();
    const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Não foi possível carregar o leitor de texto.')); document.head.append(s);
  });
}

/** Foto (File/Blob) -> canvas em tons de cinza com contraste reforçado, lado maior até 2200 px (talão térmico é fraco; isso ajuda o OCR). */
export async function prepare(file, maxSide = 2200) {
  const bmp = await createImageBitmap(file), k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  const d = x.getImageData(0, 0, c.width, c.height), p = d.data, n = c.width * c.height, hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) { const g = (p[i * 4] * 0.299 + p[i * 4 + 1] * 0.587 + p[i * 4 + 2] * 0.114) | 0; p[i * 4] = g; hist[g]++; }
  // estica o histograma entre os percentis 2% e 98% (papel claro vira branco, tinta fica escura)
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.02) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.02) { hi = v; break; } }
  const span = Math.max(40, hi - lo);
  for (let i = 0; i < n; i++) { const g = Math.max(0, Math.min(255, ((p[i * 4] - lo) * 255) / span)) | 0; p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = g; p[i * 4 + 3] = 255; }
  x.putImageData(d, 0, 0);
  return c;
}

/**
 * Lê o texto de uma foto de talão. `onProgress(texto, 0..1)` informa o andamento. O leitor é criado e destruído a cada chamada
 * (libera a memória do celular). Devolve o texto; nada é guardado.
 */
export async function readReceiptText(file, onProgress = () => {}) {
  onProgress('Preparando a foto…', 0);
  const img = await prepare(file);
  await loadScript(DIR + 'tesseract.min.js');
  const simd = WebAssembly.validate(SIMD);
  const worker = await window.Tesseract.createWorker('por', 1, {
    workerPath: DIR + 'worker.min.js',
    corePath: DIR + (simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'),
    langPath: DIR.replace(/\/$/, ''),
    gzip: true, cacheMethod: 'none',
    logger: m => { if (m.status === 'recognizing text') onProgress('Lendo o talão…', m.progress); else if (/loading/.test(m.status || '')) onProgress('Carregando o leitor (só na 1ª vez)…', m.progress || 0); },
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    const { data } = await worker.recognize(img);
    return data.text;
  } finally { await worker.terminate(); img.width = img.height = 0; }
}
