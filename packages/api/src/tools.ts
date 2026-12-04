import { isMonth } from '@argos/core/money';
import { z } from 'zod';
import { listBankMonths, loadBankMonth } from './bank.js';
import type { D1 } from './d1.js';
import { listCategories, listRules, queryExpenses } from './expenses.js';
import { loadStatus } from './system.js';

export type ToolCtx = { db: D1 };

export type Tool<S extends z.ZodType = z.ZodType> = {
  name: string;
  description: string;
  schema: S;
  readOnly: boolean;
  run: (args: z.infer<S>, ctx: ToolCtx) => Promise<unknown>;
};

const month = z.string().refine(isMonth, 'use AAAA-MM');
const tool = <S extends z.ZodType>(t: Tool<S>): Tool => t as unknown as Tool;

export const TOOLS: Tool[] = [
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
];
