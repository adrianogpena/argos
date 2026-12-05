import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { migrations } from '../../db/src/migrations.js';
import { ALL_TRANSFORMS, LOAD_ORDER } from '../src/all.js';
import { Ctx, type Out, type Row } from '../src/engine.js';
import { categoryRows } from '../src/expenses.js';
import { LEGACY_TABLES, planLegacy, type Tables, toLegacy } from '../src/legacy.js';
import { mergeFiscal } from '../src/receipts.js';
import { SAMPLES } from './samples.js';

const NOW = 1_800_000_000_000;

const load = () => {
  const d = new DatabaseSync(':memory:');
  d.exec('PRAGMA foreign_keys = ON');
  for (const m of migrations()) d.exec(m.sql);
  const outs: Out[] = [];
  for (const col of LOAD_ORDER) {
    const t = ALL_TRANSFORMS[col];
    for (const rec of SAMPLES[col] ?? []) outs.push(...(t as NonNullable<typeof t>)(rec, new Ctx(col, rec.id)));
  }
  const { outs: merged } = mergeFiscal(outs);
  const ins = (table: string, row: Record<string, unknown>) => {
    const cols = Object.keys(row);
    d.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(
      ...(Object.values(row) as never[]),
    );
  };
  for (const row of categoryRows(merged)) ins('categories', row);
  for (const o of merged) ins(o.table, o.row);
  return d;
};

const read = (d: DatabaseSync): Tables =>
  Object.fromEntries(LEGACY_TABLES.map((n) => [n, d.prepare(`SELECT * FROM ${n}`).all() as Row[]]));

describe('reversão v2 -> v1', () => {
  it('as amostras ida e volta não geram nenhuma diferença', () => {
    const plan = planLegacy(SAMPLES, read(load()), NOW);
    expect(plan.batches).toEqual([]);
    const total = Object.values(plan.summary).reduce((n, s) => n + s.same, 0);
    expect(total).toBe(Object.values(SAMPLES).reduce((n, l) => n + l.length, 0));
  });

  it('toda coleção com amostra volta com os mesmos ids', () => {
    const back = toLegacy(read(load()));
    for (const [col, recs] of Object.entries(SAMPLES)) {
      if (!ALL_TRANSFORMS[col]) continue;
      expect((back[col] ?? []).map((r) => r.id).sort(), col).toEqual(recs.map((r) => r.id).sort());
    }
  });

  it('um valor editado no v2 vira upsert com os campos do v1 preservados', () => {
    const d = load();
    const col = Object.keys(SAMPLES).find((c) => c === 'income' && (SAMPLES[c] ?? []).length > 0) as string;
    const first = (SAMPLES[col] ?? [])[0] as { id: string };
    d.prepare('UPDATE income SET amount_cents = amount_cents + 100 WHERE id = ?').run(first.id);
    const { batches } = planLegacy(SAMPLES, read(d), NOW);
    expect(batches).toHaveLength(1);
    const b = batches[0] as (typeof batches)[number];
    expect(b.collection).toBe('income');
    expect(b.remove).toEqual([]);
    expect(b.upsert.map((r) => r.id)).toEqual([first.id]);
    expect(b.upsert[0]?.updatedAt).toBe(NOW);
    expect(b.upsert[0]?.amount).toBe(((SAMPLES.income?.[0]?.amount as number) * 100 + 100) / 100);
  });

  it('um registro novo no v2 entra e um apagado no v2 sai', () => {
    const d = load();
    d.prepare(
      "INSERT INTO car_service (id, date, odometer_km, kind, rev, updated_at) VALUES ('novo1', '2026-04-01', 1000, 'revisão', 1, '2026-04-01T00:00:00.000Z')",
    ).run();
    const hm = SAMPLES['health-measures']?.[0];
    const phone = SAMPLES['qr-people']?.[0];
    if (phone) d.prepare('DELETE FROM people WHERE nif = ?').run(phone.id);
    const plan = planLegacy(SAMPLES, read(d), NOW);
    const byCol = Object.fromEntries(plan.batches.map((b) => [b.collection, b]));
    expect(byCol['car-service']?.upsert.map((r) => r.id)).toEqual(['novo1']);
    if (phone) expect(byCol['qr-people']?.remove).toEqual([phone.id]);
    expect(hm).toBeUndefined();
  });

  it('um vínculo confirmado no v2 volta como campo do registro v1', () => {
    const d = load();
    const exp = d
      .prepare(
        "SELECT id FROM expenses WHERE id NOT IN (SELECT target_id FROM links WHERE target_table = 'expenses') LIMIT 1",
      )
      .get() as { id: string } | undefined;
    const rec = d.prepare('SELECT id FROM receipts LIMIT 1').get() as { id: string } | undefined;
    if (!exp || !rec) return;
    d.prepare('DELETE FROM links WHERE doc_table = ? AND doc_id = ?').run('receipts', rec.id);
    d.prepare(
      "INSERT INTO links (kind, doc_table, doc_id, target_table, target_id, rule, confidence, confirmed, created_at) VALUES ('receipt','receipts',?,'expenses',?,'manual',1,1,'2026-04-01T00:00:00.000Z')",
    ).run(rec.id, exp.id);
    const { batches } = planLegacy(SAMPLES, read(d), NOW);
    const byCol = Object.fromEntries(batches.map((b) => [b.collection, b]));
    expect(byCol.receipts?.upsert.find((r) => r.id === rec.id)?.expenseId).toBe(exp.id);
    expect(byCol.expenses?.upsert.find((r) => r.id === exp.id)).toBeUndefined();
  });

  it('um gasto que já levava receiptId acompanha a mudança do vínculo', () => {
    const d = load();
    d.prepare("DELETE FROM links WHERE doc_table = 'receipts' AND doc_id = 'rc1'").run();
    const { batches } = planLegacy(SAMPLES, read(d), NOW);
    const byCol = Object.fromEntries(batches.map((b) => [b.collection, b]));
    expect(byCol.expenses?.upsert.find((r) => r.id === 'x1')?.receiptId).toBeUndefined();
    expect(byCol.receipts?.upsert.find((r) => r.id === 'rc1')?.expenseId).toBeUndefined();
  });
});
