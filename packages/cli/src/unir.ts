import { buildUnirNet, type NetRecord, netRecords, type UnirStopData } from '@argos/core/transport';
import type { Send } from './device.js';

export const UNIR_BASE = 'https://paragens.amp.pt';
export const MAX_STOP_ID = 2600; // o maior id visto até hoje é 2084
export const BATCH = 100;

type Fetch = typeof fetch;

/** Horários de uma parada num dia (AAAA-MM-DD); null se a UNIR não conhece o id. 3 tentativas. */
export const fetchStop = async (
  id: number,
  date: string,
  fetchFn: Fetch = fetch,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<UnirStopData | null> => {
  for (let t = 1; t <= 3; t++) {
    try {
      const r = await fetchFn(`${UNIR_BASE}/acarto2/get_horarios_prg?dia=${date}&id=vng:${id}`, {
        signal: AbortSignal.timeout(20000),
      });
      if (!r.ok) return null;
      let j: unknown = await r.json();
      if (typeof j === 'string') j = JSON.parse(j);
      const o = j as UnirStopData | null;
      return o && o.lat != null && Array.isArray(o.horarios) ? o : null;
    } catch {
      await wait(500 * t);
    }
  }
  return null;
};

/** Lê as paradas 1..max com `parallel` pedidos de cada vez; devolve só as que existem. */
export const scan = async (
  date: string,
  opts: { max?: number; parallel?: number; fetchFn?: Fetch; onProgress?: (done: number, max: number) => void } = {},
): Promise<Record<string, UnirStopData>> => {
  const max = opts.max ?? MAX_STOP_ID;
  const out: Record<string, UnirStopData> = {};
  let next = 1;
  let done = 0;
  await Promise.all(
    Array.from({ length: opts.parallel ?? 8 }, async () => {
      for (;;) {
        const id = next++;
        if (id > max) return;
        const j = await fetchStop(id, date, opts.fetchFn);
        if (j) out[String(id)] = j;
        opts.onProgress?.(++done, max);
      }
    }),
  );
  return out;
};

export const toRecords = (stops: Record<string, UnirStopData>, built?: string): NetRecord[] =>
  netRecords(buildUnirNet(stops), built);

/** Envia os registros em lotes de 100 para `POST /api/import/unir-net` (simula sem apply). */
export const pushNet = async (
  send: Send,
  token: string,
  records: NetRecord[],
  apply: boolean,
): Promise<{ batches: number; applied: boolean; new: number; replaced: number }> => {
  const r = { batches: 0, applied: false, new: 0, replaced: 0 };
  for (let i = 0; i < records.length; i += BATCH) {
    const res = await send('POST', '/api/import/unir-net', {
      token,
      body: { records: records.slice(i, i + BATCH), dryRun: !apply },
    });
    const j = (await res.json().catch(() => ({}))) as {
      applied?: boolean;
      counts?: { new?: number; replaced?: number };
      error?: { code?: string };
    };
    if (!res.ok) throw new Error(`lote ${r.batches + 1}: ${res.status} ${j.error?.code ?? ''}`.trim());
    r.batches++;
    r.applied ||= !!j.applied;
    r.new += j.counts?.new ?? 0;
    r.replaced += j.counts?.replaced ?? 0;
  }
  return r;
};
