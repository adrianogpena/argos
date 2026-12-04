// Gastos pagos com o cartão de vale refeição Coverflex. Puro. Valores em centavos.
// Entrada: linhas lidas da tela Atividade da Coverflex ({date, amountCents, desc, kind, category, need, detail}); só as compras viram gasto.
// As cargas (kind 'topup') são o vale que a empresa deposita: não são gasto e não passam pelo banco.
import { bankId, type Cents, PROFILES, reconcile } from '../base/index.js';
import { descKey, type Expense, expenseRecord } from '../money/index.js';
import { type InvoiceLike, isVoid } from './efatura.js';

export type CoverflexRow = {
  date: string;
  amountCents: Cents;
  desc: string;
  kind: string;
  category?: string;
  need?: string;
  detail?: string;
};

/** Registros de `expenses` (source 'coverflex', coverflex: true; label = rótulo do comerciante). Id estável: reimportar sobrescreve o mesmo. */
export function coverflexRecords(rows: CoverflexRow[]): { records: Expense[]; errors: string[] } {
  const seen = new Map<string, number>();
  const records: Expense[] = [];
  const errors: string[] = [];
  for (const [i, e] of rows.filter((r) => r.kind === 'purchase').entries()) {
    const cents = Math.round(Number(e.amountCents));
    const desc = String(e.desc || '')
      .replace(/\s+/g, ' ')
      .trim();
    const r = expenseRecord({
      id: `v${bankId(e.date, cents, desc, seen).slice(1)}`,
      date: e.date,
      amountCents: cents,
      category: e.category,
      need: e.need,
      label: e.detail,
      note: desc,
      source: 'coverflex',
      coverflex: true,
      key: descKey(desc),
    });
    if (r.ok) records.push(r.rec);
    else errors.push(`entrada ${i + 1} (${e.date} ${desc}): ${r.error}`);
  }
  return { records, errors };
}

type EfaturaItem = InvoiceLike & { expenseId?: string };
type PlanItems = Record<string, unknown[]>;
type CoverflexTarget = { id: string; date: string; amountCents: Cents };

/**
 * Última parte do plano: liga ao gasto da Coverflex as faturas do e-fatura que ainda não têm `expenseId`
 * (mesmo valor, 1 dia antes a 5 depois; só o passo curto, perfil `coverflex` do motor, sem a regra larga de 45 dias).
 * Fatura ainda não enviada ganha o `expenseId` no próprio registro de `efatura`; fatura já enviada entra de novo, completa,
 * em `efatura+link` (mesma coleção `efatura`, controle de envio à parte; o envio posta em `efatura`). Idempotente.
 * plan = { colecao: itens[] }, state = { sent: { colecao: [ids] } }. Retorna { plan, direct, resend }.
 */
export function linkCoverflex<P extends PlanItems>(
  plan: P,
  state: { sent?: Record<string, string[]> },
  cfRecords: CoverflexTarget[],
): { plan: P & { 'efatura+link'?: unknown[] }; direct: EfaturaItem[]; resend: EfaturaItem[] } {
  const sentEf = new Set(state.sent?.efatura || []);
  const efaturaAll = (plan.efatura || []) as EfaturaItem[];
  const link0 = (plan['efatura+link'] || []) as EfaturaItem[];
  const already = new Set(link0.map((x) => x.id));
  const open = efaturaAll.filter((r) => !r.expenseId && !already.has(r.id) && !isVoid(r));
  const matches = reconcile(
    open.map((r) => ({ id: r.id, date: r.date, amountCents: r.totalCents })),
    cfRecords.filter((x) => x.amountCents > 0),
    PROFILES.coverflex,
  );
  const links = new Map(matches.map((m) => [m.docId, m.targetId]));
  const direct: EfaturaItem[] = [];
  const resend: EfaturaItem[] = [];
  const efatura = efaturaAll.map((r) => {
    const xid = links.get(r.id);
    if (!xid) return r;
    const rec: EfaturaItem = { ...r, expenseId: xid };
    (sentEf.has(r.id) ? resend : direct).push(rec);
    return sentEf.has(r.id) ? r : rec;
  });
  const link = [...link0, ...resend];
  const out: P & { 'efatura+link'?: unknown[] } = { ...plan, efatura };
  if (link.length) out['efatura+link'] = link;
  return { plan: out, direct, resend };
}
