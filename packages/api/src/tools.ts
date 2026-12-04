import { applyDecisions, canonicalCategory, type Decision, type Expense, isMonth } from '@argos/core/money';
import { z } from 'zod';
import { listBankMonths, loadBankMonth, validateMonth } from './bank.js';
import type { D1 } from './d1.js';
import { listCategories, listRules, queryExpenses } from './expenses.js';
import {
  bankLinesSchema,
  expensesSchema,
  planBankLines,
  planExpenses,
  planTolls,
  runPlan,
  tollsSchema,
} from './import.js';
import { all, receiptsCompare, receiptsReport } from './modules.js';
import { loadStatus } from './system.js';
import { audit, classification, ensureCategory, isLive, updateClassification, upsertRule } from './write.js';

export type ToolCtx = { db: D1; now: () => number; deviceId: string };

export type Tool<S extends z.ZodType = z.ZodType> = {
  name: string;
  description: string;
  schema: S;
  readOnly: boolean;
  run: (args: z.infer<S>, ctx: ToolCtx) => Promise<unknown>;
};

const MAX_UPDATES = 300;

const allPending = async (db: D1): Promise<Expense[]> => {
  const out: Expense[] = [];
  let after = 0;
  for (let i = 0; i < 20; i++) {
    const r = await queryExpenses(db, { month: null, pending: true, after, limit: 200 });
    out.push(...r.items);
    if (r.next === null) break;
    after = r.next;
  }
  return out;
};

const need = z.enum(['essential', 'flexible', '']);
const month = z.string().refine(isMonth, 'use AAAA-MM');
const tool = <S extends z.ZodType>(t: Tool<S>): Tool => t as unknown as Tool;

export const decisionsSchema = z
  .array(
    z.object({
      key: z.string().min(1),
      keys: z.array(z.string()).optional(),
      category: z.string().min(1),
      need: need.optional(),
      label: z.string().optional(),
      confirm: z.boolean(),
      motivo: z.string().optional(),
    }),
  )
  .min(1)
  .max(100);

export const confirmDecisions = async (
  { db, now, deviceId }: ToolCtx,
  decisions: z.infer<typeof decisionsSchema>,
  apply: boolean,
) => {
  const pending = await allPending(db);
  const cats = (await listCategories(db)).map((c) => c.name);
  const r = applyDecisions(
    pending,
    decisions.map((d) => Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) as Decision),
    (c) => canonicalCategory(c, cats),
  );
  const plan = {
    confirmed: r.confirmed,
    doubtful: r.doubtful,
    byMotivo: r.byMotivo,
    errors: r.errors,
    warnings: r.warnings,
    updates: r.updates.length,
    rules: r.rules.length,
  };
  if (!apply) return { applied: false, ...plan };
  if (!(await isLive(db))) throw new Error('mirror_readonly: banco em modo espelho; nada foi gravado');
  if (r.errors.length) throw new Error(`decisões com erro, nada foi gravado: ${r.errors.join(' | ')}`);
  if (r.updates.length > MAX_UPDATES)
    throw new Error(`limit: ${r.updates.length} lançamentos; envie em lotes de até ${MAX_UPDATES}`);
  const at = new Date(now()).toISOString();
  const before = new Map(pending.map((e) => [e.id, e]));
  const cs = [
    ...new Set([...r.updates.map((e) => e.category), ...r.rules.map((x) => x.category ?? '')].filter(Boolean)),
  ];
  await db.batch([
    ...cs.map((c) => ensureCategory(db, c)),
    ...r.updates.flatMap((e) => [
      updateClassification(db, at, e),
      audit(
        db,
        at,
        deviceId,
        'update',
        'expense',
        e.id,
        before.get(e.id) ? classification(before.get(e.id) as Expense) : null,
        classification(e),
      ),
    ]),
    ...r.rules.map((x) => upsertRule(db, at, x)),
  ]);
  return { applied: true, ...plan };
};

const BASE_TOOLS: Tool[] = [
  tool({
    name: 'status',
    description: 'Modo do banco (mirror ou live), data da última sincronização e datas dos feeds.',
    schema: z.object({}),
    readOnly: true,
    run: (_a, { db }) => loadStatus(db),
  }),
  tool({
    name: 'rules_list',
    description: 'Regras de classificação de gastos (por comerciante) e as categorias existentes.',
    schema: z.object({}),
    readOnly: true,
    run: async (_a, { db }) => ({ rules: await listRules(db), categories: await listCategories(db) }),
  }),
  tool({
    name: 'expenses_review',
    description:
      'Gastos pendentes de revisão (classificados por palpite): lista e grupos por comerciante, do maior total para o menor. Use month para limitar a um mês.',
    schema: z.object({ month: month.optional(), limit: z.number().int().min(1).max(200).default(100) }),
    readOnly: true,
    run: async (a, { db }) => {
      const { items, next } = await queryExpenses(db, {
        month: a.month ?? null,
        pending: true,
        after: 0,
        limit: a.limit,
      });
      const groups = new Map<
        string,
        { key: string; n: number; totalCents: number; category: string; label: string; motivo: string; ids: string[] }
      >();
      for (const e of items) {
        const k = e.key ?? `id:${e.id}`;
        const g = groups.get(k) ?? {
          key: k,
          n: 0,
          totalCents: 0,
          category: e.category,
          label: e.label ?? '',
          motivo: e.motivo ?? '',
          ids: [],
        };
        g.n++;
        g.totalCents += e.amountCents;
        if (g.ids.length < 5) g.ids.push(e.id);
        groups.set(k, g);
      }
      return {
        truncated: next !== null,
        count: items.length,
        groups: [...groups.values()].sort((x, y) => y.totalCents - x.totalCents),
        items,
      };
    },
  }),
  tool({
    name: 'bank_months',
    description: 'Meses do extrato bancário com estado (pendente/validado/arquivado) e número de linhas.',
    schema: z.object({}),
    readOnly: true,
    run: (_a, { db }) => listBankMonths(db),
  }),
  tool({
    name: 'bank_month_report',
    description:
      'Relatório de conferência de um mês do extrato: contas e saldos, saídas que estão ou não em Gastos, entradas agrupadas. Com lines=true inclui cada saída.',
    schema: z.object({ month, lines: z.boolean().default(false) }),
    readOnly: true,
    run: async (a, { db }) => {
      const r = await loadBankMonth(db, a.month);
      if (!r) throw new Error('mês sem linhas no extrato');
      const { debitLines, ...report } = r.report;
      return { report: a.lines ? { ...report, debitLines } : report, state: r.state };
    },
  }),
  tool({
    name: 'bank_month_validate',
    description:
      'Valida um mês do extrato (guarda o relatório de conferência como snapshot) ou, com undo:true, volta a pendente. Por padrão só simula (apply:false); apply:true grava (só em modo live). Recusa se alguma conta não fecha o saldo.',
    schema: z.object({
      month,
      note: z.string().max(300).optional(),
      undo: z.boolean().optional(),
      apply: z.boolean().default(false),
    }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      const r = await loadBankMonth(db, a.month);
      if (!r) throw new Error(`not_found: mês ${a.month} sem linhas`);
      const unbalanced = r.report.accounts.filter((x) => !x.balanced).map((x) => x.account);
      const plan = {
        applied: false,
        from: r.state.status,
        to: a.undo ? 'pendente' : 'validado',
        unbalanced,
        pendingReview: r.report.pendingReview,
      };
      if (!a.apply) return plan;
      if (!(await isLive(db))) throw new Error('mirror_readonly: banco em modo espelho; nada foi gravado');
      const out = await validateMonth(db, new Date(now()).toISOString(), deviceId, a.month, {
        note: a.note,
        undo: a.undo,
      });
      if (!out.ok) throw new Error(`${out.code}: ${out.message}`);
      return { ...plan, applied: true, rev: out.rev };
    },
  }),
  tool({
    name: 'receipts_report',
    description: 'Talões (mercado): lojas, meses e categorias, de um mês AAAA-MM ou de todos.',
    schema: z.object({ month: month.optional() }),
    readOnly: true,
    run: (a, { db }) => receiptsReport(db, a.month),
  }),
  tool({
    name: 'receipts_compare',
    description:
      'Compara, por mês, o total dos talões com o das faturas fiscais (diferença e quantos talões estão ligados).',
    schema: z.object({ month: month.optional() }),
    readOnly: true,
    run: (a, { db }) => receiptsCompare(db, a.month),
  }),
  tool({
    name: 'health_list',
    description: 'Saúde: membros e, se member for dado, os exames e as medidas dele.',
    schema: z.object({ member: z.string().min(1).optional() }),
    readOnly: true,
    run: async (a, { db }) => {
      const members = await all(db, 'SELECT id, name, kind FROM health_members ORDER BY name, id');
      if (!a.member) return { members };
      const exams = await all(
        db,
        'SELECT id, date, issued, lab, place, episode FROM health_exams WHERE member_id = ? ORDER BY date DESC, id',
        a.member,
      );
      const measures = await all(
        db,
        'SELECT metric, value, date FROM health_measures WHERE member_id = ? ORDER BY date, metric',
        a.member,
      );
      return { members, exams, measures };
    },
  }),
  tool({
    name: 'expenses_confirm',
    description:
      'Aplica decisões sobre gastos pendentes (confirm:true vira regra; confirm:false mantém em revisão com motivo). Por padrão só simula (apply:false) e devolve o plano; apply:true grava (só em modo live).',
    schema: z.object({
      decisions: decisionsSchema,
      apply: z.boolean().default(false),
    }),
    readOnly: false,
    run: (a, ctx) => confirmDecisions(ctx, a.decisions, a.apply),
  }),
  tool({
    name: 'rule_set',
    description:
      'Cria ou altera a regra de classificação de um comerciante (chave crua). Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({
      key: z.string().min(1).max(60),
      category: z.string().min(1).optional(),
      need: need.optional(),
      tag: z.string().max(30).optional(),
      skip: z.boolean().optional(),
      apply: z.boolean().default(false),
    }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      const cur = (await listRules(db)).find((r) => r.key === a.key);
      const category = a.category ?? cur?.category ?? undefined;
      const tag = a.tag ?? cur?.tag ?? undefined;
      const next = {
        id: a.key,
        ...(category ? { category } : {}),
        need: (a.need ?? cur?.need ?? '') as 'essential' | 'flexible' | '',
        ...(tag ? { tag } : {}),
        ...(cur?.note ? { label: cur.note } : {}),
        skip: a.skip ?? cur?.skip ?? false,
      };
      const out = { applied: false, existed: !!cur, before: cur ?? null, after: next };
      if (!a.apply) return out;
      if (!(await isLive(db))) throw new Error('mirror_readonly: banco em modo espelho; nada foi gravado');
      const at = new Date(now()).toISOString();
      await db.batch([
        ...(next.category ? [ensureCategory(db, next.category)] : []),
        upsertRule(db, at, next),
        audit(db, at, deviceId, cur ? 'update' : 'insert', 'expense_rule', a.key, cur ?? null, next),
      ]);
      return { ...out, applied: true };
    },
  }),
];

const applyFlag = z.object({ apply: z.boolean().default(false) });
const importTool = <S extends z.ZodObject>(
  name: string,
  description: string,
  schema: S,
  plan: (db: D1, a: z.infer<S>, at: string, deviceId: string | null) => ReturnType<typeof planTolls>,
): Tool =>
  tool({
    name,
    description: `${description} Por padrão só simula (apply:false); apply:true grava (só em modo live).`,
    schema: schema.extend(applyFlag.shape),
    readOnly: false,
    run: async (args, { db, now, deviceId }) => {
      const a = args as z.infer<S> & { apply: boolean };
      if (a.apply && !(await isLive(db))) throw new Error('mirror_readonly: banco em modo espelho; nada foi gravado');
      const { apply, ...rest } = a;
      const r = await plan(db, rest as z.infer<S>, new Date(now()).toISOString(), deviceId);
      return runPlan(db, r, apply);
    },
  });

export const IMPORT_TOOLS: Tool[] = [
  importTool(
    'bank_import_lines',
    'Arquiva as linhas de um extrato bancário (mês stmt AAAA-MM) em bank_lines; repetidas são ignoradas. Até 500 linhas por chamada.',
    bankLinesSchema,
    planBankLines,
  ),
  importTool(
    'expenses_import',
    'Gera gastos a partir das entradas do extrato (data, valor em centavos, desc, categoria/tipo/rótulo opcionais), aplicando as regras aprendidas; regra com skip descarta, repetidos são pulados. Até 500 entradas.',
    expensesSchema,
    planExpenses,
  ),
  importTool(
    'tolls_import',
    'Importa o CSV da Via Verde (texto já decodificado) em car_tolls; repetidas são ignoradas. Até 500 passagens.',
    tollsSchema,
    planTolls,
  ),
];

export const TOOLS: Tool[] = [...BASE_TOOLS, ...IMPORT_TOOLS];
