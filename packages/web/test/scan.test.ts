import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type W = Window & { BarcodeDetector?: unknown; jsQR?: unknown; Tesseract?: unknown };
const w = window as unknown as W;

const fakeCanvas = () => {
  const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
  proto.getContext = () => ({
    drawImage: () => {},
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  });
};
const src = { width: 4, height: 4 } as unknown as CanvasImageSource;

const load = async () => {
  vi.resetModules();
  return import('../src/lib/scan.js');
};

beforeEach(() => {
  w.BarcodeDetector = undefined;
  w.jsQR = undefined;
  fakeCanvas();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('scan › decodificação do QR', () => {
  it('usa o BarcodeDetector quando existe', async () => {
    w.BarcodeDetector = class {
      detect = async () => [{ rawValue: 'texto-do-qr' }];
    };
    const { decodeQr } = await load();
    expect(await decodeQr(src, 4, 4)).toBe('texto-do-qr');
  });

  it('BarcodeDetector sem resultado devolve null', async () => {
    w.BarcodeDetector = class {
      detect = async () => [];
    };
    const { decodeQr } = await load();
    expect(await decodeQr(src, 4, 4)).toBeNull();
  });

  it('sem BarcodeDetector carrega o jsQR sob demanda (chunk separado) e lê o quadro', async () => {
    const appended: string[] = [];
    vi.spyOn(document.head, 'append').mockImplementation((...nodes: (string | Node)[]) => {
      const s = nodes[0] as HTMLScriptElement;
      appended.push(s.src);
      w.jsQR = () => ({ data: 'via-jsqr' });
      s.onload?.(new Event('load'));
    });
    const { decodeQr } = await load();
    expect(await decodeQr(src, 4, 4)).toBe('via-jsqr');
    expect(await decodeQr(src, 4, 4)).toBe('via-jsqr');
    expect(appended).toHaveLength(1);
    expect(appended[0]).toMatch(/\/ocr\/jsqr\.js$/);
  });

  it('jsQR que não acha QR devolve null; falha ao carregar o script vira erro claro', async () => {
    w.jsQR = () => null;
    const a = await load();
    expect(await a.decodeQr(src, 4, 4)).toBeNull();
    w.jsQR = undefined;
    vi.spyOn(document.head, 'append').mockImplementation((...nodes: (string | Node)[]) => {
      (nodes[0] as HTMLScriptElement).onerror?.(new Event('error'));
    });
    const b = await load();
    await expect(b.decodeQr(src, 4, 4)).rejects.toThrow('Não foi possível carregar o leitor de QR.');
  });

  it('decodePhoto reduz a foto a 1600 px e libera o bitmap', async () => {
    w.BarcodeDetector = class {
      detect = async () => [{ rawValue: 'da-foto' }];
    };
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', async () => ({ width: 3200, height: 1600, close }));
    const { decodePhoto } = await load();
    expect(await decodePhoto(new Blob(['x']))).toBe('da-foto');
    expect(close).toHaveBeenCalled();
  });
});

describe('scan › câmera', () => {
  const setup = (text: string | null) => {
    w.BarcodeDetector = class {
      detect = async () => (text ? [{ rawValue: text }] : []);
    };
    const stopTrack = vi.fn();
    const stream = { getTracks: () => [{ stop: stopTrack }] };
    const getUserMedia = vi.fn(async () => stream);
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
    const video = { srcObject: null as unknown, play: async () => {}, videoWidth: 640, videoHeight: 480 };
    return { getUserMedia, stopTrack, video: video as unknown as HTMLVideoElement };
  };

  it('abre a traseira, varre a cada 400 ms e fecha tudo ao parar', async () => {
    vi.useFakeTimers();
    const { getUserMedia, stopTrack, video } = setup('qr-lido');
    const { startCamera } = await load();
    const seen: string[] = [];
    const cam = await startCamera(video, (t) => void seen.push(t));
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' }, audio: false });
    await vi.advanceTimersByTimeAsync(1250);
    expect(seen).toEqual(['qr-lido', 'qr-lido', 'qr-lido']);
    cam.stop();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen).toHaveLength(3);
  });

  it('quadro sem QR ou com erro não chama o tratador e a varredura continua', async () => {
    vi.useFakeTimers();
    const { video } = setup(null);
    const { startCamera } = await load();
    const onText = vi.fn();
    const cam = await startCamera(video, onText);
    await vi.advanceTimersByTimeAsync(900);
    expect(onText).not.toHaveBeenCalled();
    cam.stop();
  });

  it('mensagens de erro da câmera', async () => {
    const { cameraErrorText } = await load();
    expect(cameraErrorText({ name: 'NotAllowedError' })).toBe('Permissão da câmera negada.');
    expect(cameraErrorText(new Error('x'))).toContain('Enviar foto');
  });
});

describe('ocr › carregamento do leitor', () => {
  it('carrega o leitor do próprio site uma vez e informa o andamento', async () => {
    const urls: string[] = [];
    vi.spyOn(document.head, 'append').mockImplementation((...nodes: (string | Node)[]) => {
      const s = nodes[0] as HTMLScriptElement;
      urls.push(new URL(s.src).pathname);
      w.Tesseract = {
        createWorker: async (_l: string, _o: number, opts: { logger: (m: unknown) => void }) => {
          opts.logger({ status: 'loading language traineddata', progress: 0.25 });
          opts.logger({ status: 'recognizing text', progress: 0.75 });
          return {
            setParameters: async () => {},
            recognize: async () => ({ data: { text: 'ok' } }),
            terminate: async () => {},
          };
        },
      };
      s.onload?.(new Event('load'));
    });
    vi.resetModules();
    const { readReceiptText } = await import('../src/lib/ocr.js');
    const steps: string[] = [];
    const text = await readReceiptText(
      new Blob(['x']),
      (t, p) => steps.push(`${t}|${p}`),
      async () => ({}),
    );
    expect(text).toBe('ok');
    expect(urls).toEqual(['/ocr/tesseract.min.js']);
    expect(steps).toContain('Lendo o talão…|0.75');
    expect(steps).toContain('Carregando o leitor (só na 1ª vez)…|0.25');
  });

  it('falha ao carregar o leitor vira erro claro', async () => {
    w.Tesseract = undefined;
    vi.spyOn(document.head, 'append').mockImplementation((...nodes: (string | Node)[]) => {
      (nodes[0] as HTMLScriptElement).onerror?.(new Event('error'));
    });
    vi.resetModules();
    const { readReceiptText } = await import('../src/lib/ocr.js');
    await expect(readReceiptText(new Blob(['x']), undefined, async () => ({}))).rejects.toThrow(
      'Não foi possível carregar o leitor de texto.',
    );
  });
});
