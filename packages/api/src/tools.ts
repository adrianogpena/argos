import {
  applyDecisions,
  applyLabels,
  canonicalCategory,
  type Decision,
  descKey,
  type Expense,
  type ExpenseRule,
  expenseRecord,
  isMonth,
  merchantGroups,
} from '@argos/core/money';
import { z } from 'zod';
import { listBankMonths, loadBankMonth, validateMonth } from './bank.js';
import type { D1 } from './d1.js';
import { listCategories, listRules, loadExpenses, queryExpenses } from './expenses.js';
import { linkedDocs } from './fatura-link.js';
import {
  bankLinesSchema,
  expensesSchema,
  healthExamSchema,
  planBankLines,
  planExpenses,
  planHealthExam,
  planTolls,
  runPlan,
  tollsSchema,
} from './import.js';
import { all, receiptsCompare, receiptsReport } from './modules.js';
import { type Fetcher, readingDetailTool, readingListTool, readingTools } from './reading.js';
import { answerTools } from './reading-answers.js';
import { type MuFetch, muTools } from './reading-mu.js';
import { readingProfilesTool } from './reading-profiles.js';
import { loadStatus } from './system.js';
import { MONEY_TOOLS } from './tools-card.js';
import { FATURA_TOOLS } from './tools-fatura.js';
import { audit, classification, ensureCategory, updateClassification, upsertRule } from './write.js';

export type ToolCtx = { db: D1; now: () => number; deviceId: string };

export type Tool<S extends z.ZodType = z.ZodType> = {
  name: string;
  description: string;
  schema: S;
  readOnly: boolean;
  run: (args: z.infer<S>, ctx: ToolCtx) => Promise<unknown>;
};

const MAX_UPDATES = 300;

const allPending = (db: D1): Promise<Expense[]> => loadExpenses(db, true);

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
    description: 'Atividade do dia, últimas execuções dos jobs e datas dos feeds.',
    schema: z.object({}),
    readOnly: true,
    run: (_a, { db, now }) => loadStatus(db, now()),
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
        {
          key: string;
          n: number;
          totalCents: number;
          category: string;
          label: string;
          motivo: string;
          ids: string[];
          nifs: string[];
        }
      >();
      const docs = await linkedDocs(
        db,
        items.map((e) => e.id),
      );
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
          nifs: [],
        };
        g.n++;
        g.totalCents += e.amountCents;
        if (g.ids.length < 5) g.ids.push(e.id);
        const d = docs.get(e.id);
        if (d && !g.nifs.includes(d.nif)) g.nifs.push(d.nif);
        groups.set(k, g);
      }
      return {
        truncated: next !== null,
        count: items.length,
        groups: [...groups.values()].sort((x, y) => y.totalCents - x.totalCents),
        items: items.map((e) => (docs.has(e.id) ? { ...e, doc: docs.get(e.id) } : e)),
      };
    },
  }),
  tool({
    name: 'bank_months',
    description:
      'Meses do extrato bancário com estado (aberto = mês corrente; aguardando = mês passado só com linhas da sincronização, falta o extrato em PDF; pendente = extrato importado, falta validar; validado; arquivado) e número de linhas.',
    schema: z.object({}),
    readOnly: true,
    run: (_a, { db, now }) => listBankMonths(db, now()),
  }),
  tool({
    name: 'bank_month_report',
    description:
      'Relatório de conferência de um mês do extrato: contas e saldos (saldo null = desconhecido, linhas só da API), conferência API × extrato (recon: o que só um dos lados tem), saldo esperado do mês aberto (balanceCheck), pagamento do cartão conferido com o extrato do cartão e a API (cardPayments), saídas que estão ou não em Gastos, entradas agrupadas. Com lines=true inclui cada saída.',
    schema: z.object({ month, lines: z.boolean().default(false) }),
    readOnly: true,
    run: async (a, { db, now }) => {
      const r = await loadBankMonth(db, a.month, now());
      if (!r) throw new Error('mês sem linhas no extrato');
      const { debitLines, ...report } = r.report;
      return { report: a.lines ? { ...report, debitLines } : report, state: r.state };
    },
  }),
  tool({
    name: 'bank_month_validate',
    description:
      'Valida um mês do extrato (guarda o relatório de conferência como snapshot) ou, com undo:true, volta a pendente. Por padrão só simula (apply:false); apply:true grava (só em modo live). Recusa se alguma conta não fecha o saldo ou se o mês ainda não tem extrato em PDF.',
    schema: z.object({
      month,
      note: z.string().max(300).optional(),
      undo: z.boolean().optional(),
      apply: z.boolean().default(false),
    }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      const r = await loadBankMonth(db, a.month, now());
      if (!r) throw new Error(`not_found: mês ${a.month} sem linhas`);
      const unbalanced = r.report.accounts.filter((x) => x.balanced === false).map((x) => x.account);
      const plan = {
        applied: false,
        from: r.state.status,
        to: a.undo ? 'pendente' : 'validado',
        unbalanced,
        hasStatement: r.report.hasStatement,
        pendingReview: r.report.pendingReview,
      };
      if (!a.apply) return plan;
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
    name: 'expenses_groups',
    description:
      'Gastos agrupados por comerciante (chave, quantidade, total, categoria, tipo, rótulo, exemplo), maiores primeiro. month filtra por AAAA-MM; pending:true só os pendentes; merge:true junta chaves parecidas.',
    schema: z.object({
      month: month.optional(),
      pending: z.boolean().default(false),
      merge: z.boolean().default(false),
      limit: z.number().int().min(1).max(500).default(200),
    }),
    readOnly: true,
    run: async (a, { db }) => {
      const items = await loadExpenses(db, a.pending, a.month ?? null);
      const groups = merchantGroups(items, a.pending, { merge: a.merge });
      return { total: groups.length, expenses: items.length, groups: groups.slice(0, a.limit) };
    },
  }),
  tool({
    name: 'expenses_label',
    description:
      'Rotula gastos já gravados, por comerciante (key) ou por lançamento (id); label vazio remove. Não muda categoria, tipo nem revisão. Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({
      labels: z
        .array(
          z
            .object({ key: z.string().min(1).optional(), id: z.string().min(1).optional(), label: z.string().max(60) })
            .refine((l) => !!l.key !== !!l.id, 'informe key ou id'),
        )
        .min(1)
        .max(100),
      apply: z.boolean().default(false),
    }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      const [items, rules] = await Promise.all([loadExpenses(db, false), listRules(db)]);
      const ruleMap = new Map<string, ExpenseRule>(
        rules.map((r) => [
          r.key,
          {
            id: r.key,
            ...(r.category ? { category: r.category } : {}),
            need: (r.need ?? '') as '' | 'essential' | 'flexible',
            ...(r.note ? { label: r.note } : {}),
            ...(r.tag ? { tag: r.tag } : {}),
            skip: r.skip,
          },
        ]),
      );
      const out = applyLabels(
        items,
        a.labels.map((l) => ({ label: l.label, ...(l.key ? { key: l.key } : {}), ...(l.id ? { id: l.id } : {}) })),
        ruleMap,
      );
      const plan = { applied: false, labeled: out.labeled, rules: out.rules.length, errors: out.errors };
      if (!a.apply) return plan;
      if (out.errors.length) throw new Error(`rótulos com erro, nada foi gravado: ${out.errors.join(' | ')}`);
      if (out.updates.length > MAX_UPDATES)
        throw new Error(`limit: ${out.updates.length} lançamentos; envie em lotes de até ${MAX_UPDATES}`);
      if (out.updates.some((u) => !expenseRecord(u).ok))
        throw new Error('validation: lançamento inválido; nada foi gravado');
      const at = new Date(now()).toISOString();
      const before = new Map(items.map((e) => [e.id, e]));
      await db.batch([
        ...out.updates.flatMap((e) => [
          updateClassification(db, at, e),
          audit(
            db,
            at,
            deviceId,
            'update',
            'expense',
            e.id,
            { label: before.get(e.id)?.label ?? null },
            { label: e.label ?? null },
          ),
        ]),
        ...out.rules.map((r) => upsertRule(db, at, r)),
      ]);
      return { ...plan, applied: true };
    },
  }),
  tool({
    name: 'expenses_drop',
    description:
      'Apaga os gastos do extrato do banco com a chave dada entre dois meses (ex.: o pagamento único do cartão que foi detalhado). Destrutiva: confirm deve repetir a chave. Por padrão só simula (apply:false); apply:true apaga (só em modo live).',
    schema: z.object({
      key: z.string().min(1),
      from: month,
      to: month,
      confirm: z.string().optional(),
      apply: z.boolean().default(false),
    }),
    readOnly: false,
    run: async (a, { db, now, deviceId }) => {
      const hit = (await loadExpenses(db, false)).filter(
        (x) =>
          x.source === 'bank' &&
          (x.key || descKey(x.note)) === a.key &&
          x.date.slice(0, 7) >= a.from &&
          x.date.slice(0, 7) <= a.to,
      );
      const plan = {
        applied: false,
        count: hit.length,
        totalCents: hit.reduce((s, x) => s + x.amountCents, 0),
        items: hit.slice(0, 50).map((x) => ({ id: x.id, date: x.date, amountCents: x.amountCents, note: x.note })),
      };
      if (!a.apply) return plan;
      if (a.confirm !== a.key) throw new Error('confirm: repita a chave em confirm para apagar');
      if (hit.length > MAX_UPDATES)
        throw new Error(`limit: ${hit.length} lançamentos; estreite o intervalo (máx. ${MAX_UPDATES})`);
      const at = new Date(now()).toISOString();
      await db.batch(
        hit.flatMap((x) => [
          db.prepare('DELETE FROM expenses WHERE id = ?').bind(x.id),
          audit(db, at, deviceId, 'delete', 'expense', x.id, x, null),
        ]),
      );
      return { ...plan, applied: true };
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
  importTool(
    'health_import_exam',
    'Importa um laudo de exames ({member, exam:{date,issued,lab,place,episode,notes}, results:[{test,value|text,cmp,unit,low,high,highExcl,refText,flag}]}) em health_exams e health_results; ids derivados, repetidos são ignorados. O membro precisa existir; resultado inválido aborta tudo.',
    healthExamSchema,
    planHealthExam,
  ),
];

export const TOOLS: Tool[] = [
  ...BASE_TOOLS,
  ...IMPORT_TOOLS,
  ...MONEY_TOOLS,
  ...FATURA_TOOLS,
  ...readingTools(() => globalThis.fetch as unknown as Fetcher),
  readingListTool(),
  readingDetailTool(),
  readingProfilesTool(),
  ...answerTools(() => globalThis.fetch as unknown as MuFetch),
  ...muTools(() => globalThis.fetch as unknown as MuFetch),
];
