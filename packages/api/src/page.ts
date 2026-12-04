import type { Context } from 'hono';

const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

export const monthParam = (c: Context): string | null | undefined => {
  const m = c.req.query('month');
  if (m === undefined) return undefined;
  return isMonth(m) ? m : null;
};

/** Cursor por rowid: `after` é o último rowid recebido; `next` vem nulo na última página. */
export const pageParams = (c: Context, max = 200): { after: number; limit: number } | null => {
  const after = Number(c.req.query('after') ?? 0);
  const raw = Number(c.req.query('limit') ?? 100);
  if (!Number.isInteger(after) || after < 0 || !Number.isFinite(raw)) return null;
  return { after, limit: Math.max(1, Math.min(Math.trunc(raw) || 100, max)) };
};
