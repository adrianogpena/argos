// Liga cada abastecimento do Carro ao lançamento de Gastos de mesmo valor (0 a 5 dias, ±1 centavo) e o recategoriza como combustível.
// Serve para postos dentro de supermercado (o banco só traz o nome da loja). Não soma nada: o carro continua fora de Gastos.
import { type Cents, reconcile } from '../base/index.js';
import type { Expense } from '../money/index.js';
import { FUEL_CATEGORY, FUEL_PROFILE, withMaxDays } from './profiles.js';

export type FuelLike = { date: string; totalCents: Cents; station?: string };

const isFuel = (x: Expense): boolean => x.category === 'Transporte' && x.label === 'Combustível';

export function fuelLinks(
  fuels: FuelLike[],
  expenses: Expense[],
  maxDays = 5,
): { updates: Expense[]; already: number; missing: FuelLike[] } {
  const sorted = fuels.filter((f) => f.totalCents > 0 && f.date).sort((a, b) => (a.date < b.date ? -1 : 1));
  const pad = String(sorted.length).length;
  const idOf = (i: number): string => String(i).padStart(pad, '0');
  const matches = reconcile(
    sorted.map((f, i) => ({ id: idOf(i), date: f.date, amountCents: f.totalCents })),
    expenses.map((e) => ({
      id: e.id,
      date: e.date,
      amountCents: e.amountCents,
      category: isFuel(e) ? FUEL_CATEGORY : e.category,
    })),
    withMaxDays(FUEL_PROFILE, maxDays),
  );
  const byExp = new Map(expenses.map((e) => [e.id, e]));
  const hit = new Map(matches.map((m) => [m.docId, byExp.get(m.targetId) as Expense]));
  const updates: Expense[] = [];
  const missing: FuelLike[] = [];
  let already = 0;
  for (const [i, f] of sorted.entries()) {
    const e = hit.get(idOf(i));
    if (!e) {
      missing.push(f);
      continue;
    }
    if (isFuel(e)) {
      already++;
      continue;
    }
    const { auto: _auto, motivo: _motivo, ...rest } = e;
    updates.push({ ...rest, category: 'Transporte', need: 'essential', label: 'Combustível' });
  }
  return { updates, already, missing };
}

/** Abastecimentos do mês (AAAA-MM) ainda sem lançamento de combustível: `toLink` = achou lançamento de outra categoria (rode `fuel`); `missing` = sem lançamento de mesmo valor. */
export function fuelPending(fuels: FuelLike[], expenses: Expense[], month: string) {
  const { updates, missing } = fuelLinks(fuels, expenses);
  const byId = new Map(expenses.map((e) => [e.id, e]));
  return {
    toLink: updates
      .filter((u) => u.date.slice(0, 7) === month)
      .map((u) => ({
        date: u.date,
        amountCents: u.amountCents,
        note: u.note,
        category: byId.get(u.id)?.category ?? '',
      })),
    missing: missing
      .filter((f) => String(f.date || '').slice(0, 7) === month)
      .map((f) => ({ date: f.date, totalCents: f.totalCents, station: f.station || '' })),
  };
}
