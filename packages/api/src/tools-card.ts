import {
  buildCardRecords,
  type CardLineRecord,
  type CardStatement,
  cardEntries,
  cardReport,
  checkStatement,
  impliedTan,
  lineRecords,
  linkPayments,
  parseCardText,
} from '@argos/core/card';
import { type Expense, type ExpenseRule, incomeRecords, isMonth, MONTH_STATUS } from '@argos/core/money';
import { z } from 'zod';
import type { D1 } from './d1.js';
import { loadExpenses } from './expenses.js';
import { inChunks } from './import.js';
import { toStatement } from './modules.js';
import { BANK_COLS, type BankLineRow, toBankLine } from './rows.js';
import type { Tool } from './tools.js';
import { audit, ensureCategory, isLive } from './write.js';

const month = z.string().refine(isMonth, 'use AAAA-MM');
const applyFlag = { apply: z.boolean().default(false) };
const tool = <S extends z.ZodType>(t: Tool<S>): Tool => t as unknown as Tool;
const MAX_WRITES = 500;
const MAX_TEXT = 200_000;
const MIRROR = 'mirror_readonly: banco em modo espelho; nada foi gravado';

type StmtDb = Parameters<typeof toStatement>[0];
const STMT_COLS =
  'stmt, n, period_from, period_to, prev_issue, issue, pay_date, option_pct_bp, tan_bp, limit_cents, total_due_cents, min_due_cents, prev_balance_cents, credits_cents, debits_cents, balance_cents, paid, paid_fractioned, debt_detail, next, plans, n_lines, check_result, status, validated_at, file, note';

type CardLineDb = {
  id: string;
  stmt: string;
  seq: number | null;
  date: string | null;
  value_date: string | null;
  description: string;
  amount_cents: number;
  credit: number;
  kind: CardLineRecord['kind'];
};

const toCardLine = (r: CardLineDb): CardLineRecord => ({
  id: r.id,
  stmt: r.stmt,
  seq: r.seq ?? 0,
  date: r.date ?? '',
  valueDate: r.value_date ?? r.date ?? '',
  desc: r.description,
  amountCents: r.amount_cents,
  credit: r.credit === 1,
  kind: r.kind,
});

const all = async <T>(db: D1, sql: string, ...args: unknown[]): Promise<T[]> =>
  (
    await db
      .prepare(sql)
      .bind(...args)
      .all<T>()
  ).results;

const loadCard = async (db: D1, stmt: string) => {
  const row = await db.prepare(`SELECT ${STMT_COLS} FROM card_statements WHERE stmt = ?`).bind(stmt).first<StmtDb>();
  if (!row) return null;
  const lines = (
    await all<CardLineDb>(
      db,
      'SELECT id, stmt, seq, date, value_date, description, amount_cents, credit, kind FROM card_lines WHERE stmt = ? ORDER BY seq, id',
      stmt,
    )
  ).map(toCardLine);
  return { st: toStatement(row), lines };
};

const skipKeys = async (db: D1): Promise<Set<string>> =>
  new Set((await all<{ key: string }>(db, 'SELECT key FROM expense_rules WHERE skip = 1')).map((r) => r.key));

export const MONEY_TOOLS: Tool[] = [
  tool({
    name: 'card_months',
    description: 'Extratos do cartão: conferência, saldo, a pagar, data de pagamento, número de linhas e estado.',
    schema: z.object({}),
    readOnly: true,
    run: async (_a, { db }) => {
      const rows = await all<{
        stmt: string;
        status: string | null;
        validated_at: string | null;
        check_result: string | null;
        balance_cents: number | null;
        total_due_cents: number | null;
        pay_date: string | null;
        n_lines: number | null;
      }>(
        db,
        'SELECT stmt, status, validated_at, check_result, balance_cents, total_due_cents, pay_date, n_lines FROM card_statements ORDER BY stmt DESC',
      );
      return {
        items: rows.map((r) => ({
          stmt: r.stmt,
          status: r.status ?? 'pendente',
          validatedAt: r.validated_at,
          check: r.check_result ? JSON.parse(r.check_result) : null,
          balanceCents: r.balance_cents,
          totalDueCents: r.total_due_cents,
          payDate: r.pay_date,
          lines: r.n_lines,
        })),
      };
    },
  }),
  tool({
    name: 'card_month',
    description:
      'Relatório de conferência de um extrato do cartão: totais por tipo, gasto esperado × gravado, pagamentos ligados ao banco, estornos sem compra.',
    schema: z.object({ month }),
    readOnly: true,
    run: async (a, { db }) => {
      const c = await loadCard(db, a.month);
      if (!c) throw new Error(`not_found: extrato ${a.month} não existe`);
      const cardExp = await loadExpenses(db, false, null);
      const from = c.st.from ?? `${a.month}-01`;
      const to = c.st.to ?? `${a.month}-31`;
      const bank = (
        await all<BankLineRow>(
          db,
          `SELECT ${BANK_COLS} FROM bank_lines WHERE account = 'SIMPLES' AND amount_cents < 0 AND date >= date(?, '-7 days') AND date <= date(?, '+7 days')`,
          from,
          to,
        )
      ).map(toBankLine);
      const links = linkPayments(c.lines, bank);
      return cardReport(
        c.st as unknown as Parameters<typeof cardReport>[0],
        c.lines,
        cardExp.filter((e) => e.source === 'card'),
        links,
        await skipKeys(db),
      );
    },
  }),
  tool({
    name: 'card_tan',
    description: 'TAN impresso no extrato × taxa implícita nos juros cobrados, por extrato (ou só o do mês dado).',
    schema: z.object({ month: month.optional() }),
    readOnly: true,
    run: async (a, { db }) => {
      const stmts = a.month
        ? [a.month]
        : (await all<{ stmt: string }>(db, 'SELECT stmt FROM card_statements ORDER BY stmt')).map((r) => r.stmt);
      const items = [];
      for (const s of stmts) {
        const c = await loadCard(db, s);
        if (!c) continue;
        const r = impliedTan(c.st as unknown as Parameters<typeof impliedTan>[0], c.lines);
        items.push({ stmt: s, printedTanBp: c.st.tanBp ?? null, implied: r });
      }
      return { items };
    },
  }),
  tool({
    name: 'card_validate',
    description:
      'Valida um extrato do cartão (guarda a conferência) ou, com undo:true, volta a pendente. Recusa se alguma conferência falha. Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({
      month,
      note: z.string().max(300).optional(),
      undo: z.boolean().optional(),
      ...applyFlag,
    }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      const c = await loadCard(db, a.month);
      if (!c) throw new Error(`not_found: extrato ${a.month} não existe`);
      const check = checkStatement({ ...(c.st as unknown as CardStatement), lines: c.lines });
      const to = a.undo ? MONTH_STATUS.pending : MONTH_STATUS.validated;
      const plan = { applied: false, to, check };
      if (!a.apply) return plan;
      if (!(await isLive(db))) throw new Error(MIRROR);
      if (!a.undo && !check.ok) throw new Error('validation: as conferências do extrato não fecham; nada foi gravado');
      const at = new Date(now()).toISOString();
      await db.batch([
        db
          .prepare(
            'UPDATE card_statements SET status = ?, validated_at = ?, note = ?, snapshot = ?, updated_at = ? WHERE stmt = ?',
          )
          .bind(to, a.undo ? null : at, a.note ?? null, a.undo ? null : JSON.stringify(check), at, a.month),
        audit(db, at, deviceId, 'validate', 'card_statement', a.month, null, { status: to, note: a.note ?? null }),
      ]);
      return { ...plan, applied: true };
    },
  }),
  tool({
    name: 'card_import_statement',
    description:
      'Importa extratos do cartão a partir do texto do `pdftotext -raw` (um ou vários extratos): grava o cabeçalho (estado pendente), as linhas e liga os pagamentos às saídas do banco. Extratos e linhas já gravados não são alterados. Devolve só contagens e conferências. Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({ text: z.string().min(1).max(MAX_TEXT), file: z.string().max(200).optional(), ...applyFlag }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      const parsed = parseCardText(a.text);
      if (!parsed.length) throw new Error('parse: nenhum extrato do cartão encontrado no texto');
      const items = [];
      const stmts = [];
      let totalLines = 0;
      for (const st of parsed) {
        const lines = lineRecords(st);
        const check = checkStatement(st);
        const exists = !!(await db.prepare('SELECT 1 AS x FROM card_statements WHERE stmt = ?').bind(st.stmt).first());
        const have = new Set(
          (
            await inChunks<{ id: string }>(
              db,
              'SELECT id FROM card_lines WHERE id IN',
              lines.map((l) => l.id),
            )
          ).map((r) => r.id),
        );
        const from = st.from;
        const to = st.to;
        const bank = (
          await all<BankLineRow>(
            db,
            `SELECT ${BANK_COLS} FROM bank_lines WHERE account = 'SIMPLES' AND amount_cents < 0 AND date >= date(?, '-7 days') AND date <= date(?, '+7 days')`,
            from,
            to,
          )
        ).map(toBankLine);
        const pairs = linkPayments(lines, bank).pairs;
        totalLines += lines.filter((l) => !have.has(l.id)).length;
        stmts.push({ st, lines, check, exists, have, pairs });
        items.push({
          stmt: st.stmt,
          existing: exists,
          lines: lines.length,
          newLines: lines.filter((l) => !have.has(l.id)).length,
          check: { ok: check.ok, balance: check.balance, lines: check.lines, imputation: check.imputation },
          payments: pairs.length,
        });
      }
      const plan = { applied: false, items };
      if (!a.apply) return plan;
      if (!(await isLive(db))) throw new Error(MIRROR);
      if (totalLines > MAX_WRITES) throw new Error(`limit: ${totalLines} linhas; máximo ${MAX_WRITES} por chamada`);
      const at = new Date(now()).toISOString();
      const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v));
      const writes = stmts.flatMap(({ st, lines, check, have, pairs }) => [
        db
          .prepare(
            'INSERT OR IGNORE INTO card_statements (stmt, n, period_from, period_to, prev_issue, issue, pay_date, option_pct_bp, tan_bp, limit_cents, total_due_cents, min_due_cents, prev_balance_cents, credits_cents, debits_cents, balance_cents, paid, paid_fractioned, debt_detail, next, plans, n_lines, check_result, status, validated_at, file, note, snapshot, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,NULL,NULL,?)',
          )
          .bind(
            st.stmt,
            st.n,
            st.from,
            st.to,
            st.prevIssue,
            st.issue,
            st.payDate,
            st.optionPctBp,
            st.tanBp,
            st.limitCents,
            st.totalDueCents,
            st.minDueCents,
            st.prevBalanceCents,
            st.creditsCents,
            st.debitsCents,
            st.balanceCents,
            json(st.paid),
            json(st.paidFractioned),
            json(st.debtDetail),
            json(st.next),
            json(st.plans),
            lines.length,
            json({ ok: check.ok, balance: check.balance, lines: check.lines, imputation: check.imputation }),
            MONTH_STATUS.pending,
            a.file ?? null,
            at,
          ),
        ...lines
          .filter((l) => !have.has(l.id))
          .map((l) =>
            db
              .prepare(
                'INSERT OR IGNORE INTO card_lines (id, stmt, seq, date, value_date, description, amount_cents, credit, kind) VALUES (?,?,?,?,?,?,?,?,?)',
              )
              .bind(l.id, l.stmt, l.seq, l.date, l.valueDate, l.desc, l.amountCents, l.credit ? 1 : 0, l.kind),
          ),
        ...pairs.map((p) =>
          db
            .prepare(
              "INSERT OR IGNORE INTO links (kind, doc_table, doc_id, target_table, target_id, rule, confidence, confirmed, created_at, created_by) VALUES ('card_payment','card_lines',?,'bank_lines',?,'card_payment',1,1,?,?)",
            )
            .bind(p.cardLineId, p.bankLineId, at, deviceId),
        ),
        audit(db, at, deviceId, 'import', 'card_statement', st.stmt, null, { lines: lines.length }),
      ]);
      await db.batch(writes);
      return { ...plan, applied: true };
    },
  }),
  tool({
    name: 'card_expenses',
    description:
      'Gera os gastos do cartão (compras, serviços, juros, selo, taxas) a partir das linhas já gravadas de um extrato, aplicando as regras aprendidas; repetidos são pulados. Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({ month, ...applyFlag }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      const c = await loadCard(db, a.month);
      if (!c) throw new Error(`not_found: extrato ${a.month} não existe`);
      const rules = await all<{
        key: string;
        category: string | null;
        need: string | null;
        tag: string | null;
        skip: number;
      }>(db, 'SELECT key, category, need, tag, skip FROM expense_rules');
      const learned = new Map<string, Pick<ExpenseRule, 'category' | 'need' | 'tag' | 'skip'>>(
        rules.map((r) => [
          r.key,
          {
            ...(r.category ? { category: r.category } : {}),
            need: r.need === 'essential' || r.need === 'flexible' ? r.need : '',
            ...(r.tag ? { tag: r.tag } : {}),
            ...(r.skip ? { skip: true } : {}),
          },
        ]),
      );
      const { entries, unmatchedRefunds } = cardEntries(c.lines);
      const draft = buildCardRecords(entries, new Set(), learned);
      const have = new Set(
        (
          await inChunks<{ id: string }>(
            db,
            'SELECT id FROM expenses WHERE id IN',
            draft.records.map((r) => r.id),
          )
        ).map((r) => r.id),
      );
      const built = buildCardRecords(entries, have, learned);
      const plan = {
        applied: false,
        new: built.records.length,
        duplicates: built.duplicates,
        skipped: built.skipped,
        pendingReview: built.records.filter((r: Expense) => r.auto).length,
        totalCents: built.records.reduce((s: number, r: Expense) => s + r.amountCents, 0),
        unmatchedRefunds: unmatchedRefunds.length,
      };
      if (!a.apply || !built.records.length) return plan;
      if (!(await isLive(db))) throw new Error(MIRROR);
      if (built.records.length > MAX_WRITES)
        throw new Error(`limit: ${built.records.length} gastos; máximo ${MAX_WRITES} por chamada`);
      const at = new Date(now()).toISOString();
      const cats = [...new Set(built.records.map((r: Expense) => r.category))];
      await db.batch([
        ...cats.map((cat) => ensureCategory(db, cat)),
        ...built.records.map((e: Expense) =>
          db
            .prepare(
              "INSERT OR IGNORE INTO expenses (id, date, amount_cents, category, label, need, note, source, auto, motivo, merchant_key, charge_kind, rev, created_at, updated_at) VALUES (?,?,?,?,?,?,?,'card',?,NULL,?,?,1,?,?)",
            )
            .bind(
              e.id,
              e.date,
              e.amountCents,
              e.category,
              e.label ?? null,
              e.need,
              e.note || null,
              e.auto ? 1 : 0,
              e.key ?? null,
              e.ck ?? null,
              at,
              at,
            ),
        ),
        audit(db, at, deviceId, 'import', 'card_expenses', a.month, null, { added: built.records.length }),
      ]);
      return { ...plan, applied: true };
    },
  }),
  tool({
    name: 'income_rebuild',
    description:
      'Reconstrói as entradas de dinheiro (salário, transferências, devoluções, Coverflex) a partir das linhas do banco, das regras "não é gasto" e de income_rules; preserva o skip marcado. topups = cargas da Coverflex [{date, amountCents, kind:"topup"}]. Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({
      topups: z
        .array(z.object({ date: z.string(), amountCents: z.number().int().positive(), kind: z.string() }))
        .max(200)
        .default([]),
      ...applyFlag,
    }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      const lines = (
        await all<{ id: string; account: string; date: string; description: string; amount_cents: number }>(
          db,
          "SELECT id, account, date, description, amount_cents FROM bank_lines WHERE account = 'SIMPLES' AND amount_cents > 0 ORDER BY date, id",
        )
      ).map((l) => ({ id: l.id, account: l.account, date: l.date, desc: l.description, amountCents: l.amount_cents }));
      const patterns = (
        await all<{ pattern: string }>(db, "SELECT pattern FROM income_rules WHERE action = 'not_income'")
      ).map((r) => r.pattern);
      const old = await all<{
        id: string;
        date: string;
        amount_cents: number;
        kind: string;
        merchant_key: string | null;
        ref: string | null;
        note: string | null;
        source: string | null;
        skip: number;
      }>(db, 'SELECT id, date, amount_cents, kind, merchant_key, ref, note, source, skip FROM income');
      const existing = new Map(old.map((o) => [o.id, { skip: o.skip === 1, o }]));
      const recs = incomeRecords(
        lines,
        await skipKeys(db),
        a.topups,
        new Map([...existing].map(([k, v]) => [k, { skip: v.skip }])),
        patterns,
      );
      const changed = recs.filter((r) => {
        const o = existing.get(r.id)?.o;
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
      const plan = {
        applied: false,
        generated: recs.length,
        new: changed.filter((r) => !existing.has(r.id)).length,
        changed: changed.filter((r) => existing.has(r.id)).length,
        stale: old.filter((o) => !ids.has(o.id)).length,
        skipPreserved: recs.filter((r) => r.skip).length,
      };
      if (!a.apply || !changed.length) return plan;
      if (!(await isLive(db))) throw new Error(MIRROR);
      if (changed.length > MAX_WRITES)
        throw new Error(`limit: ${changed.length} entradas; máximo ${MAX_WRITES} por chamada (repita para o restante)`);
      const at = new Date(now()).toISOString();
      await db.batch([
        ...changed.map((r) =>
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
            ),
        ),
        audit(db, at, deviceId, 'import', 'income', at, null, { new: plan.new, changed: plan.changed }),
      ]);
      return { ...plan, applied: true };
    },
  }),
];
