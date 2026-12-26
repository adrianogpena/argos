import { createApp } from '../../api/src/app.js';
import { backupJob } from './backup.js';
import { bankSyncJob } from './bank-sync.js';
import { dieselPriceJob } from './diesel-price.js';
import { metroFeedJob } from './metro-feed.js';
import { readingMuJob } from './reading-mu.js';
import { retentionJob } from './retention.js';
import { failures, type Job, recordRuns, runJobs, type WorkerEnv } from './scheduled.js';

const app = createApp();

/** Jobs do Cron diário: aviso do Metro (M2), preço do gasóleo (M4), sincronização do banco, MangaUpdates, backup semanal (M5) e retenção da auditoria (M12). */
export const jobs: Job[] = [
  metroFeedJob(),
  dieselPriceJob(),
  bankSyncJob(),
  readingMuJob(),
  backupJob(),
  retentionJob(),
];

export default {
  fetch: app.fetch,
  scheduled: async (_event: unknown, env: WorkerEnv): Promise<void> => {
    const now = Date.now();
    const results = await runJobs(jobs, { env, now, fetch });
    await recordRuns(env.DB, results, now);
    const bad = failures(results);
    if (bad.length) throw new Error(bad.map((r) => `${r.name}: ${r.error}`).join('; '));
  },
};
