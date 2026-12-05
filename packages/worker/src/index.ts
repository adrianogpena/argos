import { createApp } from '../../api/src/app.js';
import { metroFeedJob } from './metro-feed.js';
import { failures, type Job, runJobs, type WorkerEnv } from './scheduled.js';

const app = createApp();

/** Jobs do Cron diário. F9c pluga aqui o preço do gasóleo (M4) e o backup (M5). */
export const jobs: Job[] = [metroFeedJob()];

export default {
  fetch: app.fetch,
  scheduled: async (_event: unknown, env: WorkerEnv): Promise<void> => {
    const bad = failures(await runJobs(jobs, { env, now: Date.now(), fetch }));
    if (bad.length) throw new Error(bad.map((r) => `${r.name}: ${r.error}`).join('; '));
  },
};
