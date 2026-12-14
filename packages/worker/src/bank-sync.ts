import { syncAll } from '../../api/src/open-banking.js';
import type { Job } from './scheduled.js';

/** Open Banking: busca as transações novas do banco e grava nos Gastos (mesmo caminho da importação por extrato). */
export const bankSyncJob = (): Job => ({
  name: 'bank-sync',
  run: ({ env, now, fetch: f }) => syncAll(env, f, now),
});
