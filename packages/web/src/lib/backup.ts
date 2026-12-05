import { request } from './api.js';

export type Backup = Record<string, Record<string, unknown>[]>;

/** Lê todas as tabelas exportáveis (só admin) e junta num objeto { tabela: linhas }. */
export const collectBackup = async (get: typeof request = request): Promise<Backup> => {
  const { tables } = await get<{ tables: { name: string; rows: number }[] }>('/api/export');
  const out: Backup = {};
  for (const t of tables) {
    const rows: Record<string, unknown>[] = [];
    let after = 0;
    for (let i = 0; i < 1000; i++) {
      const r = await get<{ items: Record<string, unknown>[]; next: number | null }>(
        `/api/export?table=${encodeURIComponent(t.name)}&after=${after}&limit=1000`,
      );
      rows.push(...r.items);
      if (r.next === null) break;
      after = r.next;
    }
    out[t.name] = rows;
  }
  return out;
};

export const backupName = (d: Date = new Date()): string => `argos-backup-${d.toISOString().slice(0, 10)}.json`;

export const downloadBackup = async (): Promise<void> => {
  const data = await collectBackup();
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = backupName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
