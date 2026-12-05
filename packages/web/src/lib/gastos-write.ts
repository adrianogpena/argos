import { ApiError, request } from './api.js';
import type { ExpenseItem } from './gastos.js';
import { enqueue } from './queue.js';
import { session } from './session.svelte.js';

export type WriteResult = 'done' | 'queued';

/** Envia uma escrita; sem rede, guarda na fila (uma por entidade) e segue. */
export const write = async (
  entity: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  baseRev?: number,
): Promise<WriteResult> => {
  try {
    const payload = baseRev === undefined || body === undefined ? body : { ...(body as object), rev: baseRev };
    await request(path, { method, body: payload, headers: { 'X-Op-Id': crypto.randomUUID() } });
    return 'done';
  } catch (e) {
    if (!(e instanceof ApiError) || e.kind !== 'network') throw e;
    await enqueue({
      entity,
      method,
      path,
      ...(body === undefined ? {} : { body }),
      ...(baseRev === undefined ? {} : { baseRev }),
    });
    session.pending += 1;
    return 'queued';
  }
};

export interface ExpenseForm {
  date: string;
  amountCents: number;
  category: string;
  note: string;
  need: 'essential' | 'flexible' | '';
  label: string;
}

export const saveExpense = (x: ExpenseItem | null, f: ExpenseForm): Promise<WriteResult> =>
  x
    ? write(`expense:${x.id}`, 'PATCH', `/api/expenses/${x.id}`, { ...f, confirm: true }, x.rev)
    : write(`expense:new:${f.date}:${f.amountCents}`, 'POST', '/api/expenses', f);

export const removeExpense = (x: ExpenseItem): Promise<WriteResult> =>
  write(`expense:${x.id}`, 'DELETE', `/api/expenses/${x.id}?rev=${x.rev}`);

export const confirmExpense = (x: ExpenseItem): Promise<WriteResult> =>
  write(`expense:${x.id}`, 'POST', `/api/expenses/${x.id}/confirm`, {}, x.rev);

/** Guarda a decisão como regra do comerciante e, se pedido, confirma os parecidos pendentes. */
export const learn = async (
  key: string,
  f: Pick<ExpenseForm, 'category' | 'need' | 'note' | 'label'>,
  ruleRev: number,
  applySimilar: boolean,
): Promise<void> => {
  await write(
    `rule:${key}`,
    'PUT',
    `/api/rules/${encodeURIComponent(key)}`,
    {
      category: f.category,
      need: f.need,
      note: f.note ? f.note.slice(0, 60) : null,
      tag: f.label ? f.label.slice(0, 30) : null,
      skip: false,
    },
    ruleRev,
  );
  if (!applySimilar) return;
  await write(`apply:${key}`, 'POST', '/api/expenses/apply-rule', {
    dryRun: false,
    decisions: [
      {
        key,
        category: f.category,
        confirm: true,
        ...(f.need ? { need: f.need } : {}),
        ...(f.label ? { label: f.label } : {}),
      },
    ],
  });
};

export const skipIncome = (id: string, rev: number, skip: boolean): Promise<WriteResult> =>
  write(`income:${id}`, 'PATCH', `/api/income/${id}`, { skip }, rev);
