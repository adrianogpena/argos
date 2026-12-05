import type { D1 } from './d1.js';

export const WINDOW_MS = 15 * 60_000;
export const MAX_AUTH_FAILS = 8;
export const MAX_REDEEM_FAILS = 5;

type Fail = { window_start: number; count: number } | null;

export const getFail = (db: D1, key: string): Promise<Fail> =>
  db.prepare('SELECT window_start, count FROM auth_failures WHERE ip = ?').bind(key).first<NonNullable<Fail>>();

export const isBlocked = (fail: Fail, t: number, max: number): boolean =>
  !!fail && t - fail.window_start < WINDOW_MS && fail.count >= max;

export const retryAfterSeconds = (fail: Fail, t: number): number =>
  fail ? Math.max(1, Math.ceil((fail.window_start + WINDOW_MS - t) / 1000)) : 1;

export const recordFailure = async (db: D1, key: string, t: number, fail: Fail): Promise<void> => {
  const fresh = !fail || t - fail.window_start >= WINDOW_MS;
  await db
    .prepare(
      'INSERT INTO auth_failures (ip, window_start, count) VALUES (?, ?, 1) ON CONFLICT(ip) DO UPDATE SET window_start = ?, count = ?',
    )
    .bind(
      key,
      t,
      fresh ? t : (fail as NonNullable<Fail>).window_start,
      fresh ? 1 : (fail as NonNullable<Fail>).count + 1,
    )
    .run();
};
