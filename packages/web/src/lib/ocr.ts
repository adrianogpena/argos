// OCR local do talão (Tesseract.js em /ocr/): roda no navegador, a foto só existe na memória e nunca é enviada nem guardada
// (decisão 7). Este arquivo não faz nenhuma requisição com a imagem: só carrega o leitor do próprio site.
const DIR = '/ocr/';
const SIMD = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

interface TesseractWorker {
  setParameters(p: Record<string, string>): Promise<unknown>;
  recognize(img: unknown): Promise<{ data: { text: string } }>;
  terminate(): Promise<unknown>;
}
interface TesseractApi {
  createWorker(lang: string, oem: number, opts: Record<string, unknown>): Promise<TesseractWorker>;
}

const loadScript = (src: string): Promise<void> =>
  new Promise((ok, no) => {
    if ((window as unknown as { Tesseract?: TesseractApi }).Tesseract) return ok();
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => ok();
    s.onerror = () => no(new Error('Não foi possível carregar o leitor de texto.'));
    document.head.append(s);
  });

/** Foto -> canvas em tons de cinza com contraste reforçado, lado maior até 2200 px (papel térmico é fraco). */
export const prepare = async (file: Blob, maxSide = 2200): Promise<HTMLCanvasElement> => {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const x = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  x.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const d = x.getImageData(0, 0, c.width, c.height);
  const p = d.data;
  const n = c.width * c.height;
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const g = ((p[i * 4] as number) * 0.299 + (p[i * 4 + 1] as number) * 0.587 + (p[i * 4 + 2] as number) * 0.114) | 0;
    p[i * 4] = g;
    hist[g] = (hist[g] as number) + 1;
  }
  let lo = 0;
  let hi = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v] as number;
    if (acc >= n * 0.02) {
      lo = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v] as number;
    if (acc >= n * 0.02) {
      hi = v;
      break;
    }
  }
  const span = Math.max(40, hi - lo);
  for (let i = 0; i < n; i++) {
    const g = Math.max(0, Math.min(255, (((p[i * 4] as number) - lo) * 255) / span)) | 0;
    p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = g;
    p[i * 4 + 3] = 255;
  }
  x.putImageData(d, 0, 0);
  return c;
};

export type Progress = (text: string, fraction: number) => void;

/** Lê o texto de uma foto de talão. O leitor é criado e destruído a cada chamada (libera memória do celular). */
export const readReceiptText = async (
  file: Blob,
  onProgress: Progress = () => {},
  prep: (f: Blob) => Promise<unknown> = prepare,
): Promise<string> => {
  onProgress('Preparando a foto…', 0);
  const img = await prep(file);
  await loadScript(`${DIR}tesseract.min.js`);
  const T = (window as unknown as { Tesseract: TesseractApi }).Tesseract;
  const simd = WebAssembly.validate(SIMD);
  const worker = await T.createWorker('por', 1, {
    workerPath: `${DIR}worker.min.js`,
    corePath: `${DIR}${simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'}`,
    langPath: DIR.replace(/\/$/, ''),
    gzip: true,
    cacheMethod: 'none',
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status === 'recognizing text') onProgress('Lendo o talão…', m.progress ?? 0);
      else if (/loading/.test(m.status ?? '')) onProgress('Carregando o leitor (só na 1ª vez)…', m.progress ?? 0);
    },
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    const { data } = await worker.recognize(img);
    return data.text;
  } finally {
    await worker.terminate();
    const c = img as { width?: number; height?: number };
    if (c && typeof c === 'object' && 'width' in c) {
      c.width = 0;
      c.height = 0;
    }
  }
};
