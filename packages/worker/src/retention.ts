import { pruneObservability } from '../../api/src/observe.js';
import type { Job } from './scheduled.js';

/** M12: apaga a auditoria de gravações e os contadores diários com mais de 90 dias. */
export const retentionJob = (): Job => ({
  name: 'retention',
  run: async ({ env, now }) => {
    await pruneObservability(env.DB, now);
  },
});
