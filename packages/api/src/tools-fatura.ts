import { reconcile } from '@argos/core/base';
import {
  FUEL_PROFILE,
  fuelLinks,
  type InvoiceLike,
  matchInvoices,
  parseReceipt,
  QR_PROFILE,
  RECEIPT_PROFILE,
  receiptRecords,
  toReconTarget,
} from '@argos/core/documents';
import { type Expense, isMonth } from '@argos/core/money';
import { z } from 'zod';
import type { D1, Stmt } from './d1.js';
import { loadExpenses } from './expenses.js';
import { receiptStmts } from './fatura-writes.js';
import { all } from './modules.js';
import { EXPENSE_COLS, type ExpenseRow, toExpense } from './rows.js';
import type { Tool } from './tools.js';
import { audit, isLive, updateClassification } from './write.js';

const month = z.string().refine(isMonth, 'use AAAA-MM');
const applyFlag = { apply: z.boolean().default(false) };
const tool = <S extends z.ZodType>(t: Tool<S>): Tool => t as unknown as Tool;
const MIRROR = 'mirror_readonly: banco em modo espelho; nada foi gravado';
const MAX_TEXT = 60_000;
const MAX_STMTS = 1500;
const LINK_SQL =
  'INSERT OR IGNORE INTO links (kind, doc_table, doc_id, target_table, target_id, rule, confidence, confirmed, created_at, created_by) VALUES (?,?,?,?,?,?,?,0,?,?)';

const expensesAround = async (db: D1, min: string, max: string, before: number, after: number): Promise<Expense[]> =>
  (
    await all<ExpenseRow>(
      db,
      `SELECT ${EXPENSE_COLS} FROM expenses WHERE date >= date(?, ?) AND date <= date(?, ?) AND amount_cents > 0 ORDER BY date`,
      min,
      `-${before} days`,
      max,
      `+${after} days`,
    )
  ).map(toExpense);

const takenTargets = async (db: D1, kind: string): Promise<Set<string>> =>
  new Set(
    (
      await all<{ target_id: string }>(
        db,
        "SELECT target_id FROM links WHERE kind = ? AND target_table = 'expenses'",
        kind,
      )
    ).map((r) => r.target_id),
  );

type BuiltOk = {
  file: string | null;
  source: 'pdf' | 'transcript';
  parsed: NonNullable<ReturnType<typeof parseReceipt>>;
  rec: ReturnType<typeof receiptRecords>;
};
type Built = BuiltOk | { file: string | null; error: string };

const requireLiveApply = async (db: D1, apply: boolean) => {
  if (apply && !(await isLive(db))) throw new Error(MIRROR);
};

const linkStmt = (
  db: D1,
  kind: string,
  docTable: string,
  docId: string,
  targetId: string,
  rule: string,
  confidence: number,
  at: string,
  deviceId: string,
): Stmt => db.prepare(LINK_SQL).bind(kind, docTable, docId, 'expenses', targetId, rule, confidence, at, deviceId);

export const FATURA_TOOLS: Tool[] = [
  tool({
    name: 'receipts_import',
    description:
      'Importa talões do mercado a partir do texto do `pdftotext -layout` (ou transcrição): até 20 por chamada. Devolve por talão: loja, total, se a soma confere e o vínculo proposto com o gasto (mesmo valor, 0 a 5 dias). Talões já gravados não são alterados. Por padrão só simula (apply:false); apply:true grava talão, linhas e vínculos (só em modo live).',
    schema: z.object({
      items: z
        .array(
          z.object({
            text: z.string().min(1).max(MAX_TEXT),
            file: z.string().max(200).optional(),
            source: z.enum(['pdf', 'transcript']).default('pdf'),
          }),
        )
        .min(1)
        .max(20),
      ...applyFlag,
    }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      await requireLiveApply(db, a.apply);
      const built = a.items.map((it): Built => {
        const parsed = parseReceipt(it.text);
        if (!parsed) return { file: it.file ?? null, error: 'parse: talão não reconhecido' };
        try {
          return { file: it.file ?? null, source: it.source, parsed, rec: receiptRecords(parsed) };
        } catch (e) {
          return { file: it.file ?? null, error: `parse: ${(e as Error).message}` };
        }
      });
      const good = built.filter((b): b is BuiltOk => 'rec' in b);
      const ids = [...new Set(good.map((b) => b.rec.receipt.id))];
      const have = new Set<string>();
      for (let i = 0; i < ids.length; i += 90) {
        const part = ids.slice(i, i + 90);
        for (const r of await all<{ id: string }>(
          db,
          `SELECT id FROM receipts WHERE id IN (${part.map(() => '?').join(',')})`,
          ...part,
        ))
          have.add(r.id);
      }
      const fresh = good.filter(
        (b, i) => !have.has(b.rec.receipt.id) && good.findIndex((g) => g.rec.receipt.id === b.rec.receipt.id) === i,
      );
      const matches = new Map<string, { targetId: string; confidence: number }>();
      if (fresh.length) {
        const dates = fresh.map((b) => b.rec.receipt.date).sort();
        const taken = await takenTargets(db, 'receipt');
        const targets = (await expensesAround(db, dates[0] as string, dates[dates.length - 1] as string, 5, 5))
          .filter((e) => !taken.has(e.id))
          .map(toReconTarget);
        for (const m of reconcile(
          fresh.map((b) => ({ id: b.rec.receipt.id, date: b.rec.receipt.date, amountCents: b.rec.receipt.paidCents })),
          targets,
          RECEIPT_PROFILE,
        ))
          matches.set(m.docId, { targetId: m.targetId, confidence: m.confidence });
      }
      const at = new Date(now()).toISOString();
      const stmts: Stmt[] = [];
      for (const b of fresh) {
        const id = b.rec.receipt.id;
        stmts.push(...receiptStmts(db, b.rec, b.source, null, b.file, at));
        const m = matches.get(id);
        if (m) stmts.push(linkStmt(db, 'receipt', 'receipts', id, m.targetId, 'receipt', m.confidence, at, deviceId));
        stmts.push(audit(db, at, deviceId, 'import', 'receipt', id, null, { lines: b.rec.lines.length }));
      }
      if (a.apply && stmts.length > MAX_STMTS)
        throw new Error(`limit: ${stmts.length} comandos; máximo ${MAX_STMTS} por chamada (envie menos talões)`);
      if (a.apply && stmts.length) await db.batch(stmts);
      return {
        applied: a.apply && stmts.length > 0,
        items: built.map((b) =>
          'rec' in b
            ? {
                file: b.file,
                id: b.rec.receipt.id,
                store: b.rec.receipt.store,
                date: b.rec.receipt.date,
                paidCents: b.rec.receipt.paidCents,
                lines: b.rec.lines.length,
                check: b.rec.receipt.check,
                existing: have.has(b.rec.receipt.id),
                link: matches.get(b.rec.receipt.id) ?? null,
                warnings: b.parsed.warnings.slice(0, 5),
              }
            : b,
        ),
      };
    },
  }),

  tool({
    name: 'receipts_lines',
    description:
      'Lista as linhas dos talões de um mês (data, loja, produto, categoria, tipo, valor líquido em centavos), com filtro opcional por categoria. Até 200 por chamada; use offset para paginar.',
    schema: z.object({
      month,
      category: z.string().max(60).optional(),
      limit: z.number().int().min(1).max(200).default(100),
      offset: z.number().int().min(0).default(0),
    }),
    readOnly: true,
    run: async (a, { db }) => {
      const rows = await all(
        db,
        `SELECT l.id, r.store, r.date, l.seq, l.kind, l.name, l.category, l.need, l.auto, l.net_cents AS netCents FROM receipt_lines l JOIN receipts r ON r.id = l.receipt_id WHERE r.month = ? ${a.category ? 'AND l.category = ?' : ''} ORDER BY r.date, r.id, l.seq LIMIT ? OFFSET ?`,
        a.month,
        ...(a.category ? [a.category] : []),
        a.limit,
        a.offset,
      );
      return { items: rows, next: rows.length === a.limit ? a.offset + a.limit : null };
    },
  }),

  tool({
    name: 'receipts_set_need',
    description:
      'Define o tipo (essential, flexible ou vazio) das linhas de talão de uma categoria; `match` restringe às linhas cujo nome contém o texto. As linhas alteradas ficam com auto:false. Por padrão só conta (apply:false); apply:true grava (só em modo live).',
    schema: z.object({
      category: z.string().min(1).max(60),
      need: z.enum(['essential', 'flexible', '']),
      match: z.string().min(1).max(80).optional(),
      ...applyFlag,
    }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      await requireLiveApply(db, a.apply);
      const where = `category = ? ${a.match ? 'AND instr(lower(name), lower(?)) > 0' : ''} AND (need <> ? OR auto = 1)`;
      const args = [a.category, ...(a.match ? [a.match] : []), a.need];
      const n =
        (
          await db
            .prepare(`SELECT count(*) AS n FROM receipt_lines WHERE ${where}`)
            .bind(...args)
            .first<{ n: number }>()
        )?.n ?? 0;
      if (a.apply && n > 0) {
        const at = new Date(now()).toISOString();
        await db.batch([
          db
            .prepare(`UPDATE receipt_lines SET need = ?, auto = 0, updated_at = ? WHERE ${where}`)
            .bind(a.need, at, ...args),
          audit(db, at, deviceId, 'update', 'receipt_lines', `${a.category}:${a.match ?? '*'}`, null, {
            need: a.need,
            lines: n,
          }),
        ]);
      }
      return { matched: n, applied: a.apply && n > 0 };
    },
  }),

  tool({
    name: 'reconcile_run',
    description:
      'Propõe vínculos entre documentos e gastos pelo motor de vínculos. profile: receipt (talões do mercado), qr (faturas lidas por QR) ou efatura (faturas do e-fatura). Só considera documentos ainda sem vínculo e gastos ainda livres na mesma família; month limita os documentos. Devolve os vínculos com confiança (1 = candidato único, 0.8 = vários, 0.6 = passo largo). Por padrão só simula (apply:false); apply:true grava em links, não confirmados (só em modo live).',
    schema: z.object({ profile: z.enum(['receipt', 'qr', 'efatura']), month: month.optional(), ...applyFlag }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      await requireLiveApply(db, a.apply);
      const isReceipt = a.profile === 'receipt';
      const docTable = isReceipt ? 'receipts' : 'fiscal_docs';
      const kind = isReceipt ? 'receipt' : 'fiscal_doc';
      const filter = isReceipt ? '' : a.profile === 'qr' ? 'AND d.from_qr = 1' : 'AND d.from_efatura = 1';
      const docs = await all<{
        id: string;
        date: string;
        cents: number;
        nif: string;
        name: string | null;
        cancelled: number;
        docType: string | null;
      }>(
        db,
        isReceipt
          ? `SELECT d.id, d.date, d.paid_cents AS cents, '' AS nif, d.store AS name, 0 AS cancelled, NULL AS docType FROM receipts d WHERE NOT EXISTS (SELECT 1 FROM links k WHERE k.doc_table = 'receipts' AND k.doc_id = d.id) ${a.month ? 'AND d.month = ?' : ''} ORDER BY d.date`
          : `SELECT d.id, d.date, d.total_cents AS cents, d.nif, d.issuer_name AS name, d.cancelled, d.doc_type AS docType FROM fiscal_docs d WHERE NOT EXISTS (SELECT 1 FROM links k WHERE k.doc_table = 'fiscal_docs' AND k.doc_id = d.id) ${filter} ${a.month ? 'AND d.month = ?' : ''} ORDER BY d.date`,
        ...(a.month ? [a.month] : []),
      );
      type Hit = { docId: string; targetId: string; confidence: number; rule: string };
      let hits: Hit[] = [];
      if (docs.length) {
        const taken = await takenTargets(db, kind);
        const min = (docs[0] as { date: string }).date;
        const max = (docs[docs.length - 1] as { date: string }).date;
        const exps = (await expensesAround(db, min, max, 7, a.profile === 'efatura' ? 46 : 7)).filter(
          (e) => !taken.has(e.id),
        );
        if (a.profile === 'efatura') {
          const invoices: InvoiceLike[] = docs.map((d) => ({
            id: d.id,
            nif: d.nif,
            name: d.name ?? '',
            date: d.date,
            totalCents: d.cents,
            sit: d.cancelled ? 'anulado' : '',
            tipo: d.docType ?? '',
          }));
          hits = [...matchInvoices(invoices, exps)].map(([docId, l]) => ({
            docId,
            targetId: l.xid,
            confidence: l.tag === 'p5' ? 1 : 0.6,
            rule: l.tag === 'p5' ? 'efatura' : 'efatura-wide',
          }));
        } else {
          hits = reconcile(
            docs.map((d) => ({ id: d.id, date: d.date, amountCents: d.cents })),
            exps.map(toReconTarget),
            isReceipt ? RECEIPT_PROFILE : QR_PROFILE,
            taken,
          ).map((m) => ({ docId: m.docId, targetId: m.targetId, confidence: m.confidence, rule: a.profile }));
        }
      }
      if (a.apply && hits.length) {
        const at = new Date(now()).toISOString();
        await db.batch([
          ...hits.map((h) => linkStmt(db, kind, docTable, h.docId, h.targetId, h.rule, h.confidence, at, deviceId)),
          audit(db, at, deviceId, 'import', 'links', `${a.profile}:${a.month ?? 'all'}`, null, { links: hits.length }),
        ]);
      }
      return {
        applied: a.apply && hits.length > 0,
        profile: a.profile,
        docs: docs.length,
        proposed: hits.length,
        unmatched: docs.length - hits.length,
        links: hits.slice(0, 100),
      };
    },
  }),

  tool({
    name: 'fuel_link',
    description:
      'Liga cada abastecimento do Carro ao gasto de mesmo valor (0 a 5 dias, ±1 centavo) e recategoriza o gasto como Transporte/Combustível (essencial). Útil para postos dentro de supermercado. Devolve ligados, já combustível e abastecimentos sem gasto. Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({ ...applyFlag }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      await requireLiveApply(db, a.apply);
      const fuels = await all<{ id: string; date: string; totalCents: number; station: string | null }>(
        db,
        'SELECT id, date, total_cents AS totalCents, station FROM car_fuel WHERE total_cents > 0 ORDER BY date',
      );
      const expenses = await loadExpenses(db, false);
      const r = fuelLinks(
        fuels.map((f) => ({ date: f.date, totalCents: f.totalCents, station: f.station ?? '' })),
        expenses,
      );
      const isFuel = (x: Expense) => x.category === 'Transporte' && x.label === 'Combustível';
      const byId = new Map(expenses.map((e) => [e.id, e]));
      const pairs = reconcile(
        fuels.map((f) => ({ id: f.id, date: f.date, amountCents: f.totalCents })),
        expenses.map((e) => ({
          id: e.id,
          date: e.date,
          amountCents: e.amountCents,
          category: isFuel(e) ? 'Combustível' : e.category,
        })),
        FUEL_PROFILE,
      );
      const updateIds = new Set(r.updates.map((u) => u.id));
      if (a.apply && (pairs.length || r.updates.length)) {
        const at = new Date(now()).toISOString();
        const stmts: Stmt[] = [
          ...r.updates.map((u) => updateClassification(db, at, u)),
          ...pairs.map((p) =>
            linkStmt(db, 'fuel', 'car_fuel', p.docId, p.targetId, 'fuel', p.confidence, at, deviceId),
          ),
          audit(db, at, deviceId, 'update', 'fuel_link', at, null, { updated: r.updates.length, linked: pairs.length }),
        ];
        if (stmts.length > MAX_STMTS) throw new Error(`limit: ${stmts.length} comandos; máximo ${MAX_STMTS}`);
        await db.batch(stmts);
      }
      return {
        applied: a.apply && (pairs.length > 0 || r.updates.length > 0),
        linked: pairs.length,
        recategorized: r.updates.map((u) => ({
          id: u.id,
          date: u.date,
          amountCents: u.amountCents,
          from: byId.get(u.id)?.category ?? '',
        })),
        alreadyFuel: r.already,
        missing: r.missing.slice(0, 50),
        unchangedLinks: pairs.filter((p) => !updateIds.has(p.targetId)).length,
      };
    },
  }),
];
