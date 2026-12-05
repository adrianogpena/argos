import { describe, expect, it } from 'vitest';
import { backupName, collectBackup } from '../src/lib/backup.js';

describe('backup', () => {
  it('junta todas as páginas de cada tabela', async () => {
    const calls: string[] = [];
    const get = (async (path: string) => {
      calls.push(path);
      if (path === '/api/export')
        return {
          tables: [
            { name: 'expenses', rows: 3 },
            { name: 'income', rows: 1 },
          ],
        };
      if (path.includes('table=expenses') && path.includes('after=0'))
        return { items: [{ id: 'a' }, { id: 'b' }], next: 7 };
      if (path.includes('table=expenses')) return { items: [{ id: 'c' }], next: null };
      return { items: [{ id: 'i' }], next: null };
    }) as never;
    const out = await collectBackup(get);
    expect(out.expenses?.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(out.income).toHaveLength(1);
    expect(calls.some((c) => c.includes('after=7'))).toBe(true);
  });

  it('nome do arquivo leva a data', () => {
    expect(backupName(new Date('2026-12-05T10:00:00Z'))).toBe('argos-backup-2026-12-05.json');
  });
});
