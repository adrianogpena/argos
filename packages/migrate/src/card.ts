import { type Ctx, iso, num, type Out, type Row, str } from './engine.js';
import { link } from './expenses.js';
import type { Transform } from './simple.js';

const EPOCH = '1970-01-01T00:00:00.000Z';
const KINDS = new Set(['purchase', 'service', 'interest', 'stamp', 'fee', 'payment', 'refund']);
const json = (v: unknown): string | null => (v === undefined || v === null ? null : JSON.stringify(v));

export const cardStatements: Transform = (r, ctx: Ctx) => {
  ctx.unmapped(r, [
    'stmt',
    'n',
    'from',
    'to',
    'prevIssue',
    'payDate',
    'issue',
    'optionPct',
    'tan',
    'limit',
    'totalDue',
    'minDue',
    'prevBalance',
    'credits',
    'debits',
    'balance',
    'paid',
    'paidFractioned',
    'debtDetail',
    'next',
    'plans',
    'nLines',
    'check',
    'status',
    'validatedAt',
    'file',
    'note',
    'snapshot',
  ]);
  const row: Row = {
    stmt: String(r.stmt ?? r.id),
    n: str(r.n),
    period_from: str(r.from),
    period_to: str(r.to),
    prev_issue: str(r.prevIssue),
    issue: str(r.issue),
    pay_date: str(r.payDate),
    option_pct_bp: ctx.bp('optionPct', r.optionPct),
    tan_bp: ctx.bp('tan', r.tan),
    limit_cents: ctx.cents('limit', r.limit),
    total_due_cents: ctx.cents('totalDue', r.totalDue),
    min_due_cents: ctx.cents('minDue', r.minDue),
    prev_balance_cents: ctx.cents('prevBalance', r.prevBalance),
    credits_cents: ctx.cents('credits', r.credits),
    debits_cents: ctx.cents('debits', r.debits),
    balance_cents: ctx.cents('balance', r.balance),
    paid: json(r.paid),
    paid_fractioned: json(r.paidFractioned),
    debt_detail: json(r.debtDetail),
    next: json(r.next),
    plans: json(r.plans),
    n_lines: num(r.nLines),
    check_result: json(r.check),
    status: str(r.status),
    validated_at: str(r.validatedAt),
    file: str(r.file),
    note: str(r.note),
    snapshot: json(r.snapshot),
    updated_at: iso(r.updatedAt) ?? EPOCH,
  };
  return [{ table: 'card_statements', row }];
};

export const cardLines: Transform = (r, ctx: Ctx) => {
  ctx.unmapped(r, ['stmt', 'seq', 'date', 'valueDate', 'desc', 'amount', 'credit', 'kind', 'bankLineId', 'bankDate']);
  let kind = String(r.kind ?? '');
  if (!KINDS.has(kind)) {
    ctx.add('invalid', `kind: ${kind}`);
    kind = 'service';
  }
  const row: Row = {
    id: r.id,
    stmt: String(r.stmt ?? ''),
    seq: num(r.seq),
    date: str(r.date),
    value_date: str(r.valueDate),
    description: String(r.desc ?? ''),
    amount_cents: ctx.cents('amount', r.amount) ?? 0,
    credit: r.credit ? 1 : 0,
    kind,
  };
  const outs: Out[] = [{ table: 'card_lines', row }];
  if (r.bankLineId)
    outs.push(link('card_payment', 'card_lines', r.id, 'bank_lines', String(r.bankLineId), iso(r.updatedAt) ?? EPOCH));
  return outs;
};
