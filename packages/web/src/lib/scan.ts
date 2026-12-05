// Leitura do QR pela câmera ou por foto. Só navegador; a lógica fica no core (`parseQr`).
type Source = CanvasImageSource;
interface BarcodeDetectorLike {
  detect(src: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type JsQr = (data: Uint8ClampedArray, w: number, h: number) => { data: string } | null;

const JSQR_URL = '/ocr/jsqr.js';
const FRAME_MS = 400;
const SAME_QR_MS = 4000;
const MAX_PHOTO = 1600;

let detector: BarcodeDetectorLike | null | undefined;
const makeDetector = (): BarcodeDetectorLike | null => {
  if (detector !== undefined) return detector;
  const Ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => BarcodeDetectorLike })
    .BarcodeDetector;
  try {
    detector = Ctor ? new Ctor({ formats: ['qr_code'] }) : null;
  } catch {
    detector = null;
  }
  return detector;
};

const loadJsQr = async (): Promise<JsQr> => {
  const w = window as unknown as { jsQR?: JsQr };
  if (w.jsQR) return w.jsQR;
  await new Promise<void>((ok, no) => {
    const s = document.createElement('script');
    s.src = JSQR_URL;
    s.onload = () => ok();
    s.onerror = () => no(new Error('Não foi possível carregar o leitor de QR.'));
    document.head.append(s);
  });
  if (!w.jsQR) throw new Error('Não foi possível carregar o leitor de QR.');
  return w.jsQR;
};

/** Texto do QR de uma imagem/quadro de vídeo, ou null. BarcodeDetector quando existe; senão jsQR (carregado sob demanda). */
export const decodeQr = async (src: Source, w: number, h: number): Promise<string | null> => {
  const d = makeDetector();
  if (d) {
    const r = await d.detect(src);
    if (r.length) return (r[0] as { rawValue: string }).rawValue;
    return null;
  }
  const jsQR = await loadJsQr();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  x.drawImage(src, 0, 0, w, h);
  const data = x.getImageData(0, 0, w, h);
  return jsQR(data.data, w, h)?.data ?? null;
};

/** Lê o QR de uma foto (reduzida a 1600 px; a foto fica só na memória). */
export const decodePhoto = async (file: Blob): Promise<string | null> => {
  const bmp = await createImageBitmap(file);
  try {
    const k = Math.min(1, MAX_PHOTO / Math.max(bmp.width, bmp.height));
    return await decodeQr(bmp, Math.round(bmp.width * k), Math.round(bmp.height * k));
  } finally {
    bmp.close?.();
  }
};

/** Ignora o mesmo QR por 4 s (ele continua no enquadramento) e nunca processa dois ao mesmo tempo. */
export const createDedupe = (windowMs = SAME_QR_MS) => {
  const recent = new Map<string, number>();
  let busy = false;
  return {
    take(text: string, now: number): boolean {
      if (busy || now - (recent.get(text) ?? Number.NEGATIVE_INFINITY) < windowMs) return false;
      busy = true;
      recent.set(text, now);
      return true;
    },
    done(): void {
      busy = false;
    },
    forget(text?: string): void {
      if (text === undefined) recent.clear();
      else recent.delete(text);
    },
  };
};

export interface Camera {
  stop(): void;
}

/** Abre a câmera traseira e chama `onText` com cada QR achado (varredura a cada 400 ms). */
export const startCamera = async (
  video: HTMLVideoElement,
  onText: (t: string) => void | Promise<void>,
): Promise<Camera> => {
  makeDetector();
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  video.srcObject = stream;
  await video.play();
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || !video.videoWidth) return;
    busy = true;
    try {
      const t = await decodeQr(video, video.videoWidth, video.videoHeight);
      if (t) await onText(t);
    } catch {
      // quadro ruim: tenta no próximo
    }
    busy = false;
  }, FRAME_MS);
  return {
    stop() {
      clearInterval(timer);
      for (const t of stream.getTracks()) t.stop();
      video.srcObject = null;
    },
  };
};

export const cameraErrorText = (e: unknown): string =>
  (e as { name?: string })?.name === 'NotAllowedError'
    ? 'Permissão da câmera negada.'
    : 'Câmera indisponível: use "Enviar foto".';
