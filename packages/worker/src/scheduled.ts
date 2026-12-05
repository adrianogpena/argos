import type { Env } from '../../api/src/d1.js';

/** Parte do R2 que o backup usa (o teste implementa em memória). */
export type BackupBucket = {
  put(key: string, value: ArrayBuffer): Promise<unknown>;
  list(opts: { prefix: string; cursor?: string }): Promise<{
    objects: { key: string }[];
    truncated: boolean;
    cursor?: string;
  }>;
  delete(keys: string[]): Promise<void>;
};

/** Ambiente do Worker: o do API mais as variáveis e bindings usados pelos jobs do Cron. */
export type WorkerEnv = Env & { SITE_URL?: string; BACKUP?: BackupBucket };

export type JobContext = { env: WorkerEnv; now: number; fetch: typeof fetch };
/** O job pode devolver uma nota curta (por exemplo, o motivo de ter pulado); vai para `job_runs.note`. */
export type Job = { name: string; run: (ctx: JobContext) => Promise<undefined | string> };
export type JobResult = { name: string; ok: boolean; error?: string; note?: string };

/**
 * Despachador do único Cron diário (o plano grátis limita os Crons; M2, M4 e M5 dividem este).
 * Cada job roda isolado: um que falha não impede os outros. Se algum falhar, a execução termina com erro
 * (aparece nos logs do Worker) depois de todos terem rodado.
 */
export const runJobs = async (jobs: Job[], ctx: JobContext): Promise<JobResult[]> => {
  const out: JobResult[] = [];
  for (const job of jobs) {
    try {
      const note = await job.run(ctx);
      out.push({ name: job.name, ok: true, ...(note ? { note } : {}) });
    } catch (e) {
      out.push({ name: job.name, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
};

export const failures = (results: JobResult[]): JobResult[] => results.filter((r) => !r.ok);

/** Grava a última execução de cada job (tabela `job_runs`, lida por GET /api/status). Nunca derruba o Cron. */
export const recordRuns = async (db: Env['DB'], results: JobResult[], now: number): Promise<void> => {
  const at = new Date(now).toISOString();
  try {
    await db.batch(
      results.map((r) =>
        db
          .prepare(
            'INSERT INTO job_runs (job, at, ok, note) VALUES (?, ?, ?, ?) ON CONFLICT(job) DO UPDATE SET at = excluded.at, ok = excluded.ok, note = excluded.note',
          )
          .bind(r.name, at, r.ok ? 1 : 0, (r.ok ? r.note : r.error)?.slice(0, 200) ?? null),
      ),
    );
  } catch {
    // o status é só informação
  }
};
