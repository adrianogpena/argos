import { type MuFetch, syncMu } from '../../api/src/reading-mu.js';
import type { Job } from './scheduled.js';

/** Leitura: um lote por dia de obras completadas com o MangaUpdates (capítulo mais novo, categorias, recomendações). */
export const readingMuJob = (pause?: (ms: number) => Promise<void>): Job => ({
  name: 'reading-mu',
  run: async ({ env, now, fetch: f }) => {
    const r = await syncMu(env.DB, { fetch: f as unknown as MuFetch, now, apply: true, pause }, null);
    const c = r.counts;
    if (c.errors && !r.items.length) throw new Error(r.stopped ?? `MangaUpdates: ${c.errors} erros`);
    return r.items.length
      ? `${c.linked} ligadas, ${c.doubt} em dúvida, ${c.none} sem ficha, faltam ${c.remaining}`
      : undefined;
  },
});
