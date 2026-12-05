import type { Env } from '../../api/src/d1.js';

/** Ambiente do Worker: o do API mais as variáveis usadas pelos jobs do Cron. */
export type WorkerEnv = Env & { SITE_URL?: string };

export type JobContext = { env: WorkerEnv; now: number; fetch: typeof fetch };
export type Job = { name: string; run: (ctx: JobContext) => Promise<void> };
export type JobResult = { name: string; ok: boolean; error?: string };

/**
 * Despachador do único Cron diário (o plano grátis limita os Crons; M2, M4 e M5 dividem este).
 * Cada job roda isolado: um que falha não impede os outros. Se algum falhar, a execução termina com erro
 * (aparece nos logs do Worker) depois de todos terem rodado.
 */
export const runJobs = async (jobs: Job[], ctx: JobContext): Promise<JobResult[]> => {
  const out: JobResult[] = [];
  for (const job of jobs) {
    try {
      await job.run(ctx);
      out.push({ name: job.name, ok: true });
    } catch (e) {
      out.push({ name: job.name, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
};

export const failures = (results: JobResult[]): JobResult[] => results.filter((r) => !r.ok);
