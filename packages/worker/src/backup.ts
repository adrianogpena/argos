import { exportTables } from '../../api/src/system.js';
import type { Job, JobContext } from './scheduled.js';

export const BACKUP_PREFIX = 'backup/';
export const BACKUP_KEEP = 8;
/** Dia da semana UTC do backup (0 = domingo). */
export const BACKUP_DAY = 0;
const PAGE = 1000;
/** Teto do gzip em memória (o Worker tem 128 MB); acima disso o job falha em vez de estourar. */
export const MAX_GZIP_BYTES = 24 * 1024 * 1024;

type Db = JobContext['env']['DB'];

/**
 * Despeja o D1 como JSON `{"tabela":[linhas...]}` (a mesma forma do `argos export`, sem `devices` nem outras tabelas
 * privadas) em pedaços: uma tabela por vez, 1000 linhas por consulta (cursor por rowid). Só o gzip final fica na memória.
 */
export const dumpStream = (db: Db): ReadableStream<Uint8Array> => {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(ctrl) {
      try {
        let first = true;
        ctrl.enqueue(enc.encode('{'));
        for (const table of await exportTables(db)) {
          ctrl.enqueue(enc.encode(`${first ? '' : ','}${JSON.stringify(table)}:[`));
          first = false;
          let after = 0;
          let sep = '';
          for (;;) {
            const { results } = await db
              .prepare(`SELECT rowid AS _rowid, * FROM "${table}" WHERE rowid > ? ORDER BY rowid LIMIT ?`)
              .bind(after, PAGE)
              .all<Record<string, unknown> & { _rowid: number }>();
            if (results.length) {
              ctrl.enqueue(enc.encode(sep + results.map(({ _rowid, ...row }) => JSON.stringify(row)).join(',')));
              sep = ',';
            }
            if (results.length < PAGE) break;
            after = (results[results.length - 1] as { _rowid: number })._rowid;
          }
          ctrl.enqueue(enc.encode(']'));
        }
        ctrl.enqueue(enc.encode('}'));
        ctrl.close();
      } catch (e) {
        ctrl.error(e);
      }
    },
  });
};

export const gzipDump = async (db: Db): Promise<ArrayBuffer> => {
  const gz = dumpStream(db).pipeThrough(
    new CompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
  );
  const reader = gz.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_GZIP_BYTES) throw new Error('backup acima do limite de memória; exporte com `npx argos export`');
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out.buffer;
};

/** M5: uma vez por semana, grava `backup/AAAA-MM-DD.json.gz` no R2 e mantém só os `BACKUP_KEEP` mais novos. */
export const backupJob = (day = BACKUP_DAY): Job => ({
  name: 'backup',
  run: async ({ env, now }: JobContext) => {
    if (new Date(now).getUTCDay() !== day) return 'fora do dia do backup';
    if (!env.BACKUP) return 'sem R2 (binding BACKUP)';
    const key = `${BACKUP_PREFIX}${new Date(now).toISOString().slice(0, 10)}.json.gz`;
    const body = await gzipDump(env.DB);
    await env.BACKUP.put(key, body);
    const keys: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await env.BACKUP.list({ prefix: BACKUP_PREFIX, ...(cursor ? { cursor } : {}) });
      keys.push(...page.objects.map((o) => o.key));
      if (!page.truncated) break;
      cursor = page.cursor;
    }
    const old = keys.sort().slice(0, -BACKUP_KEEP);
    if (old.length) await env.BACKUP.delete(old);
    return `${key} (${body.byteLength} bytes)`;
  },
});
