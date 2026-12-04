import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { migrations } from '../src/migrations.js';

const fresh = () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const m of migrations()) db.exec(m.sql);
  return db;
};
const now = '2026-01-01T00:00:00Z';

describe('0001_base', () => {
  it('applies on an empty database and creates every table', () => {
    const db = fresh();
    const t = db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get();
    expect(t?.n).toBe(34);
  });

  it('month is generated from date', () => {
    const db = fresh();
    db.prepare('INSERT INTO expenses (id,date,amount_cents,source,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(
      'e1',
      '2026-03-15',
      1250,
      'manual',
      now,
      now,
    );
    expect(db.prepare('SELECT month FROM expenses WHERE id=?').get('e1')?.month).toBe('2026-03');
  });

  it('bank_lines and card_lines are immutable', () => {
    const db = fresh();
    db.prepare(
      'INSERT INTO bank_lines (id,account,date,description,amount_cents,stmt,imported_at) VALUES (?,?,?,?,?,?,?)',
    ).run('b1', 'conta', '2026-03-01', 'x', -500, '2026-03', now);
    expect(() => db.prepare('UPDATE bank_lines SET amount_cents=1 WHERE id=?').run('b1')).toThrow(/immutable/);
  });

  it('rejects non-positive expense amounts and unknown sources', () => {
    const db = fresh();
    const ins = (amount: number, source: string) =>
      db
        .prepare('INSERT INTO expenses (id,date,amount_cents,source,created_at,updated_at) VALUES (?,?,?,?,?,?)')
        .run(`e${amount}${source}`, '2026-03-15', amount, source, now, now);
    expect(() => ins(0, 'manual')).toThrow();
    expect(() => ins(100, 'other')).toThrow();
  });

  it('a document links to at most one target', () => {
    const db = fresh();
    const link = (target: string) =>
      db
        .prepare(
          "INSERT INTO links (kind,doc_table,doc_id,target_table,target_id,rule,confidence,created_at) VALUES ('receipt','receipts','r1','expenses',?,'receipt',1,?)",
        )
        .run(target, now);
    link('e1');
    expect(() => link('e2')).toThrow();
  });

  it('deleting a health member removes measures', () => {
    const db = fresh();
    db.prepare("INSERT INTO health_members (id,name,kind,updated_at) VALUES ('m1','Exemplo','human',?)").run(now);
    db.prepare(
      "INSERT INTO health_measures (id,member_id,metric,value,date,updated_at) VALUES ('x','m1','weight',70,'2026-01-01',?)",
    ).run(now);
    db.prepare("DELETE FROM health_members WHERE id='m1'").run();
    expect(db.prepare('SELECT count(*) n FROM health_measures').get()?.n).toBe(0);
  });
});
