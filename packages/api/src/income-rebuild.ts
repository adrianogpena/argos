import { type Income, incomeRecords, type Topup } from '@argos/core/money';
import type { D1 } from './d1.js';
import { audit } from './write.js';

const rows = async <T>(db: D1, sql: string, ...args: unknown[]): Promise<T[]> =>
  (
    await db
      .prepare(sql)
      .bind(...args)
      .all<T>()
  ).results;

type OldIncome = {
  id: string;
  date: string;
  amount_cents: number;
  kind: string;
  merchant_key: string | null;
  ref: string | null;
  note: string | null;
  source: string | null;
  skip: number;
};

const SKIP_CARRY_DAYS = 3;
const dayNum = (d: string): number => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

export type IncomePlan = {
  changed: Income[];
  /** Entradas criadas a partir de linhas da API que o extrato em PDF substituiu: saem. */
  replaced: string[];
  existing: ReadonlySet<string>;
  counts: { generated: number; new: number; changed: number; stale: number; skipPreserved: number; replaced: number };
};

/**
 * Entradas de dinheiro a partir das linhas que valem (`bank_lines_active`): onde o extrato em PDF existe, as linhas da
 * API ficam de fora e as entradas que elas tinham criado são trocadas pelas do extrato (o `skip` marcado passa para a
 * entrada de mesmo valor e data até 3 dias de diferença).
 */
export const planIncome = async (db: D1, topups: Topup[]): Promise<IncomePlan> => {
  const lines = (
    await rows<{ id: string; account: string; date: string; description: string; amount_cents: number }>(
      db,
      "SELECT id, account, date, description, amount_cents FROM bank_lines_active WHERE account = 'SIMPLES' AND amount_cents > 0 ORDER BY date, id",
    )
  ).map((l) => ({ id: l.id, account: l.account, date: l.date, desc: l.description, amountCents: l.amount_cents }));
  const patterns = (
    await rows<{ pattern: string }>(db, "SELECT pattern FROM income_rules WHERE action = 'not_income'")
  ).map((r) => r.pattern);
  const skipKeys = new Set(
    (await rows<{ key: string }>(db, 'SELECT key FROM expense_rules WHERE skip = 1')).map((r) => r.key),
  );
  const old = await rows<OldIncome>(
    db,
    'SELECT id, date, amount_cents, kind, merchant_key, ref, note, source, skip FROM income',
  );
  const byId = new Map(old.map((o) => [o.id, o]));
  const hidden = new Set(
    (
      await rows<{ id: string }>(
        db,
        "SELECT id FROM bank_lines WHERE COALESCE(file, '') = 'open-banking' AND id NOT IN (SELECT id FROM bank_lines_active)",
      )
    ).map((r) => `i${r.id}`),
  );
  const replacedRows = old.filter((o) => hidden.has(o.id));
  const recs = incomeRecords(
    lines,
    skipKeys,
    topups,
    new Map(old.map((o) => [o.id, { skip: o.skip === 1 }])),
    patterns,
  );
  for (const gone of replacedRows.filter((g) => g.skip === 1)) {
    const twin = recs.find(
      (r) =>
        !r.skip &&
        r.amountCents === gone.amount_cents &&
        Math.abs(dayNum(r.date) - dayNum(gone.date)) <= SKIP_CARRY_DAYS,
    );
    if (twin) twin.skip = true;
  }
  const changed = recs.filter((r) => {
    const o = byId.get(r.id);
    return (
      !o ||
      o.date !== r.date ||
      o.amount_cents !== r.amountCents ||
      o.kind !== r.kind ||
      (o.merchant_key ?? '') !== (r.key ?? '') ||
      (o.ref ?? '') !== (r.ref ?? '') ||
      (o.note ?? '') !== (r.note ?? '') ||
      (o.source ?? '') !== (r.source ?? '') ||
      (o.skip === 1) !== !!r.skip
    );
  });
  const ids = new Set(recs.map((r) => r.id));
  return {
    changed,
    replaced: replacedRows.map((r) => r.id),
    existing: new Set(byId.keys()),
    counts: {
      generated: recs.length,
      new: changed.filter((r) => !byId.has(r.id)).length,
      changed: changed.filter((r) => byId.has(r.id)).length,
      stale: old.filter((o) => !ids.has(o.id) && !hidden.has(o.id)).length,
      skipPreserved: recs.filter((r) => r.skip).length,
      replaced: replacedRows.length,
    },
  };
};

/** Grava o plano (upsert das entradas novas ou alteradas; apaga as que o extrato substituiu). */
export const applyIncome = async (db: D1, at: string, deviceId: string | null, plan: IncomePlan): Promise<void> => {
  const upsert = (r: Income) =>
    db
      .prepare(
        `INSERT INTO income (id, date, amount_cents, kind, merchant_key, ref, note, source, skip, raw_id, rev, updated_at) VALUES (?,?,?,?,?,?,?,?,?,NULL,1,?)
         ON CONFLICT(id) DO UPDATE SET date = excluded.date, amount_cents = excluded.amount_cents, kind = excluded.kind,
           merchant_key = excluded.merchant_key, ref = excluded.ref, note = excluded.note, source = excluded.source,
           skip = excluded.skip, rev = rev + 1, updated_at = excluded.updated_at`,
      )
      .bind(
        r.id,
        r.date,
        r.amountCents,
        r.kind,
        r.key ?? null,
        r.ref ?? null,
        r.note || null,
        r.source ?? null,
        r.skip ? 1 : 0,
        at,
      );
  const stmts = [
    ...plan.changed.map(upsert),
    ...plan.replaced.map((id) => db.prepare('DELETE FROM income WHERE id = ?').bind(id)),
  ];
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
  if (stmts.length)
    await db.batch([
      audit(db, at, deviceId, 'import', 'income', at, null, {
        new: plan.counts.new,
        changed: plan.counts.changed,
        replaced: plan.counts.replaced,
      }),
    ]);
};
