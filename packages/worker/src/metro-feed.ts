import type { Job, JobContext } from './scheduled.js';

export const WARN_DAYS = 30;
export const NOTICE_KEY = 'metro-feed';

export type MetroFeedNotice = { level: 'soon' | 'expired'; end: string; daysLeft: number; checkedAt: string };

/** `feed.end` (AAAAMMDD) do net.json do Metro; null se o JSON não tiver a data no formato certo. */
export const parseFeedEnd = (json: unknown): string | null => {
  const end = (json as { feed?: { end?: unknown } } | null)?.feed?.end;
  return typeof end === 'string' && /^\d{8}$/.test(end) ? end : null;
};

/** Dias de calendário (UTC) até `end` (AAAAMMDD); negativo = já venceu. */
export const daysLeft = (end: string, now: number): number => {
  const e = Date.UTC(+end.slice(0, 4), +end.slice(4, 6) - 1, +end.slice(6, 8));
  const n = new Date(now);
  return Math.round((e - Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())) / 864e5);
};

/** Aviso a gravar: null quando faltam mais de 30 dias. */
export const noticeFor = (end: string, now: number): MetroFeedNotice | null => {
  const left = daysLeft(end, now);
  if (left > WARN_DAYS) return null;
  return { level: left < 0 ? 'expired' : 'soon', end, daysLeft: left, checkedAt: new Date(now).toISOString() };
};

/** Gancho do push (F9c/M-push): chamado só quando o aviso aparece ou muda de nível. Hoje não faz nada (sem VAPID). */
export type Notify = (notice: MetroFeedNotice) => Promise<void>;

/**
 * Lê o net.json publicado no site (o mesmo arquivo que a tela Transporte usa) e grava o aviso na tabela `notices`.
 * Grava direto no D1, não pela API: o modo espelho só bloqueia as rotas de escrita (409), e `notices` não é espelhada.
 */
export const metroFeedJob = (notify: Notify = async () => {}): Job => ({
  name: 'metro-feed',
  run: async ({ env, now, fetch: f }: JobContext) => {
    if (!env.SITE_URL) throw new Error('SITE_URL ausente');
    const res = await f(`${env.SITE_URL.replace(/\/$/, '')}/gtfs/metro/net.json`);
    if (!res.ok) throw new Error(`net.json do Metro: HTTP ${res.status}`);
    const end = parseFeedEnd(await res.json());
    if (!end) throw new Error('net.json do Metro sem feed.end válido');
    const notice = noticeFor(end, now);
    const prev = await env.DB.prepare('SELECT value FROM notices WHERE key = ?')
      .bind(NOTICE_KEY)
      .first<{ value: string }>();
    if (!notice) {
      if (prev) await env.DB.prepare('DELETE FROM notices WHERE key = ?').bind(NOTICE_KEY).run();
      return;
    }
    await env.DB.prepare(
      'INSERT INTO notices (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    )
      .bind(NOTICE_KEY, JSON.stringify(notice), notice.checkedAt)
      .run();
    const before = prev ? (JSON.parse(prev.value) as Partial<MetroFeedNotice>) : null;
    if (before?.level !== notice.level || before.end !== notice.end) await notify(notice);
  },
});
