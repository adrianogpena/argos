// Resumo da Início do Argos: puro, sem DOM.
import type { Cents } from '../base/index.js';
import {
  type FuelLike,
  type Reminder,
  reminders,
  type ServiceLike,
  type StatusLike,
  summary,
} from '../car/car-core.js';
import { delta, monthTotal } from '../money/expenses-core.js';

export type HomeExpense = { date: string; amountCents: Cents; source?: string };

export type HomeSummary = {
  month: string;
  totalCents: Cents;
  delta: number | null;
  fallback: boolean;
  reminders: Reminder[];
};

/** Último mês (até `upTo`) com lançamento vindo de extrato de banco ou cartão. */
function lastStatementMonth(items: readonly HomeExpense[], upTo: string): string | null {
  let best: string | null = null;
  for (const x of items) {
    if (x.source !== 'bank' && x.source !== 'card') continue;
    const m = x.date.slice(0, 7);
    if (m <= upTo && (best === null || m > best)) best = m;
  }
  return best;
}

/**
 * { month, totalCents, delta, fallback, reminders }. `today` é 'AAAA-MM-DD'.
 * Se o mês corrente está zerado, mostra o último mês com extrato de banco/cartão (`fallback: true`).
 */
export function homeSummary(
  {
    expenses = [],
    fuels = [],
    services = [],
    statuses = [],
  }: {
    expenses?: readonly HomeExpense[];
    fuels?: readonly FuelLike[];
    services?: readonly ServiceLike[];
    statuses?: readonly StatusLike[];
  },
  today: string,
): HomeSummary {
  const current = today.slice(0, 7);
  const items = [...expenses];
  let month = current;
  let fallback = false;
  if (monthTotal(items, current) === 0) {
    const last = lastStatementMonth(items, current);
    if (last && last !== current) {
      month = last;
      fallback = true;
    }
  }
  const odo = fuels.length || services.length || statuses.length ? summary(fuels, services, statuses).lastOdo : 0;
  const rem = reminders(services, odo, today).filter((r) => r.state !== 'ok');
  return { month, totalCents: monthTotal(items, month), delta: delta(items, month), fallback, reminders: rem };
}
