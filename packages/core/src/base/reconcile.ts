import { daysBetween } from './dates.js';
import type { Cents } from './money.js';
import { plain } from './text.js';

export type ReconDoc = { id: string; date: string; amountCents: Cents; issuerTokens?: string[] };
export type ReconTarget = {
  id: string;
  date: string;
  amountCents: Cents;
  category?: string;
  text?: string;
};
export type TieBreak = 'distance' | { preferCategory: string };
export type Profile = {
  name: string;
  amountTolCents: number;
  window: { minDays: number; maxDays: number; absolute?: boolean };
  wide?: { maxDays: number; requires: 'issuer_mention' };
  oneToOne: true;
  excludeTaken: boolean;
  tieBreak: TieBreak[];
  targetFilter?: (t: ReconTarget) => boolean;
};
export type Match = {
  docId: string;
  targetId: string;
  confidence: number;
  step: 'short' | 'wide';
};

const base = {
  oneToOne: true,
  excludeTaken: false,
  tieBreak: ['distance'] as TieBreak[],
} as const;

const receiptLike = {
  ...base,
  amountTolCents: 0,
  window: { minDays: 0, maxDays: 5, absolute: true },
  tieBreak: [{ preferCategory: 'Mercado' }, 'distance'] as TieBreak[],
};

const efaturaLike = {
  ...base,
  amountTolCents: 0,
  window: { minDays: -1, maxDays: 5 },
};

export const PROFILES = {
  receipt: { name: 'receipt', ...receiptLike } satisfies Profile,
  qr: { name: 'qr', ...receiptLike, excludeTaken: true } satisfies Profile,
  efatura: {
    name: 'efatura',
    ...efaturaLike,
    wide: { maxDays: 45, requires: 'issuer_mention' },
  } satisfies Profile,
  coverflex: { name: 'coverflex', ...efaturaLike } satisfies Profile,
  fuel: {
    name: 'fuel',
    ...base,
    amountTolCents: 1,
    window: { minDays: 0, maxDays: 5, absolute: true },
  } satisfies Profile,
  card_payment: {
    name: 'card_payment',
    ...base,
    amountTolCents: 0,
    window: { minDays: 0, maxDays: 7 },
  } satisfies Profile,
};

const mentions = (doc: ReconDoc, t: ReconTarget): boolean => {
  const text = plain(t.text);
  return (doc.issuerTokens ?? []).some((tok) => {
    const k = plain(tok).trim();
    return k !== '' && text.includes(k);
  });
};

export function reconcile(
  docs: ReconDoc[],
  targets: ReconTarget[],
  profile: Profile,
  taken: ReadonlySet<string> = new Set(),
): Match[] {
  const pool = profile.targetFilter ? targets.filter(profile.targetFilter) : targets;
  const used = new Set<string>(profile.excludeTaken ? taken : []);
  const matched = new Set<string>();
  const out: Match[] = [];
  const ordered = [...docs].sort((a, b) =>
    a.date === b.date ? a.id.localeCompare(b.id) : a.date.localeCompare(b.date),
  );

  const dist = (d: ReconDoc, t: ReconTarget) => {
    const diff = daysBetween(d.date, t.date);
    return profile.window.absolute ? Math.abs(diff) : diff;
  };

  const run = (step: 'short' | 'wide') => {
    for (const doc of ordered) {
      if (matched.has(doc.id)) continue;
      const cands = pool.filter((t) => {
        if (used.has(t.id)) return false;
        if (Math.abs(t.amountCents - doc.amountCents) > profile.amountTolCents) return false;
        const d = dist(doc, t);
        if (step === 'short') {
          return d >= profile.window.minDays && d <= profile.window.maxDays;
        }
        if (!profile.wide) return false;
        const lo = profile.window.maxDays + 1;
        return d >= lo && d <= profile.wide.maxDays && mentions(doc, t);
      });
      if (cands.length === 0) continue;
      const sorted = [...cands].sort((a, b) => {
        for (const rule of profile.tieBreak) {
          if (rule === 'distance') {
            const x = Math.abs(daysBetween(doc.date, a.date)) - Math.abs(daysBetween(doc.date, b.date));
            if (x !== 0) return x;
          } else {
            const x = Number(b.category === rule.preferCategory) - Number(a.category === rule.preferCategory);
            if (x !== 0) return x;
          }
        }
        return a.id.localeCompare(b.id);
      });
      const best = sorted[0] as ReconTarget;
      used.add(best.id);
      matched.add(doc.id);
      out.push({
        docId: doc.id,
        targetId: best.id,
        confidence: step === 'wide' ? 0.6 : cands.length === 1 ? 1 : 0.8,
        step,
      });
    }
  };

  run('short');
  if (profile.wide) run('wide');
  return out;
}
