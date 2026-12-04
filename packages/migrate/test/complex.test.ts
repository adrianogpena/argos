import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { migrations } from '../../db/src/migrations.js';
import { ALL_TRANSFORMS, LOAD_ORDER } from '../src/all.js';
import { Ctx, type Out } from '../src/engine.js';
import { categoryRows } from '../src/expenses.js';
import { mergeFiscal } from '../src/receipts.js';
import { SAMPLES } from './samples.js';

const load = () => {
  const d = new DatabaseSync(':memory:');
  d.exec('PRAGMA foreign_keys = ON');
  for (const m of migrations()) d.exec(m.sql);
  const issues: unknown[] = [];
  const outs: Out[] = [];
  for (const col of LOAD_ORDER) {
    const t = ALL_TRANSFORMS[col];
    if (!t) throw new Error(col);
    for (const rec of SAMPLES[col] ?? []) {
      const ctx = new Ctx(col, rec.id);
      outs.push(...t(rec, ctx));
      issues.push(...ctx.issues);
    }
  }
  const { outs: merged, merged: ids } = mergeFiscal(outs);
  const ins = (table: string, row: Record<string, unknown>) => {
    const cols = Object.keys(row);
    d.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(
      ...(Object.values(row) as never[]),
    );
  };
  for (const row of categoryRows(merged)) ins('categories', row);
  for (const o of merged) ins(o.table, o.row);
  return { d, issues, ids };
};

describe('complex transforms', () => {
  const { d, issues, ids } = load();

  it('every transformed collection has a sample and loads in the real schema without issues', () => {
    expect(issues).toEqual([]);
    expect(Object.keys(ALL_TRANSFORMS).sort()).toEqual(
      [...LOAD_ORDER, 'bank-lines'].filter((v, i, a) => a.indexOf(v) === i).sort(),
    );
  });

  it('expenses: cents, installments, raw link, and links from receiptId/qrId', () => {
    const e = d.prepare("SELECT * FROM expenses WHERE id='k20260310-def1'").get() as Record<string, unknown>;
    expect(e).toMatchObject({
      amount_cents: 3340,
      charge_kind: 'interest',
      inst_of: 6,
      inst_n: 2,
      inst_left: 13356,
      inst_last: 1,
      source: 'card',
      raw_id: null,
    });
    const b = d.prepare("SELECT * FROM expenses WHERE id='b20260305-abc1'").get() as Record<string, unknown>;
    expect(b).toMatchObject({
      raw_table: 'bank_lines',
      raw_id: 'b20260305-abc1',
      auto: 1,
      merchant_key: 'mercado exemplo',
      motivo: 'palpite',
    });
    const x = d.prepare("SELECT source FROM expenses WHERE id='x1'").get() as { source: string };
    expect(x.source).toBe('manual');
  });

  it('categories: fixed list plus custom ones found in data', () => {
    const c = d.prepare("SELECT builtin FROM categories WHERE name='Categoria Nova'").get() as { builtin: number };
    expect(c.builtin).toBe(0);
    expect((d.prepare('SELECT count(*) n FROM categories WHERE builtin=1').get() as { n: number }).n).toBe(12);
  });

  it('card: bp, cents, JSON and payment link', () => {
    const s = d.prepare('SELECT * FROM card_statements').get() as Record<string, unknown>;
    expect(s).toMatchObject({ tan_bp: 1850, option_pct_bp: 1500, limit_cents: 100000, status: 'validado' });
    expect(JSON.parse(s.debt_detail as string)).toEqual({ percent: 1, fractioned: 2, total: 3 });
    const l = d.prepare("SELECT * FROM links WHERE kind='card_payment'").get() as Record<string, unknown>;
    expect(l).toMatchObject({ doc_id: 'k20260315-pay1', target_id: 'b20260305-abc1', confirmed: 1 });
  });

  it('fiscal docs: QR and e-fatura with the same id merge into one row, links deduplicated', () => {
    expect(ids).toEqual(['123456789-AAAA-1']);
    const f = d.prepare("SELECT * FROM fiscal_docs WHERE id='123456789-AAAA-1'").get() as Record<string, unknown>;
    expect(f).toMatchObject({
      from_qr: 1,
      from_efatura: 1,
      cancelled: 1,
      issuer_name: 'Mercado Exemplo',
      sector: 'Comércio',
      raw_qr: 'A:123456789*O:5.00',
      buyer_nif: '987654321',
      total_cents: 500,
    });
    expect((d.prepare('SELECT count(*) n FROM fiscal_docs').get() as { n: number }).n).toBe(2);
    const n = d
      .prepare("SELECT count(*) n FROM links WHERE doc_table='fiscal_docs' AND doc_id='123456789-AAAA-1'")
      .get() as { n: number };
    expect(n.n).toBe(1);
  });

  it('receipts: link to fiscal doc and expense; lines in cents with vat in bp', () => {
    const r = d.prepare("SELECT * FROM receipts WHERE id='rc1'").get() as Record<string, unknown>;
    expect(r).toMatchObject({
      fiscal_doc_id: '123456789-AAAA-1',
      source: 'qr-ocr',
      paid_cents: 500,
      card_last4: '1234',
    });
    const l = d.prepare("SELECT * FROM receipt_lines WHERE id='rc1-01'").get() as Record<string, unknown>;
    expect(l).toMatchObject({ vat_bp: 600, unit_cents: 50, net_cents: 100, auto: 1, receipt_id: 'rc1' });
    const k = d.prepare("SELECT target_id FROM links WHERE doc_table='receipts'").get() as { target_id: string };
    expect(k.target_id).toBe('x1');
  });

  it('health: exam and results map member and source', () => {
    const r = d.prepare("SELECT * FROM health_results WHERE id='r1'").get() as Record<string, unknown>;
    expect(r).toMatchObject({ exam_id: 'e1', member_id: 'm1', high_excl: 1, flag: 'ok' });
    const p = d.prepare("SELECT cmp, value FROM health_results WHERE id='r2'").get() as Record<string, unknown>;
    expect(p).toMatchObject({ cmp: '<', value: 0.5 });
  });

  it('prefs: car.favorite and bus.setup without settings.proxy', () => {
    const f = d.prepare("SELECT value FROM prefs WHERE key='car.favorite'").get() as { value: string };
    expect(JSON.parse(f.value)).toEqual({ stationId: '123', name: 'Posto Exemplo' });
    const b = d.prepare("SELECT value FROM prefs WHERE key='bus.setup'").get() as { value: string };
    expect(JSON.parse(b.value)).toEqual({ lines: ['L1'], settings: { theme: 'dark' } });
  });

  it('reports unknown fields, invalid enums and rounding', () => {
    const ctx = new Ctx('expenses', 'z');
    ALL_TRANSFORMS.expenses?.(
      { id: 'z', date: '2026-01-01', amount: 1.005, category: 'Outros', source: 'weird', extra: 1 },
      ctx,
    );
    expect(ctx.issues.map((i) => i.kind).sort()).toEqual(['invalid', 'rounding', 'unmapped_field']);
  });
});
