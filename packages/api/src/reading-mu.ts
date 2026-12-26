import {
  type Kind,
  type MuData,
  type MuSearchHit,
  type MuSeries,
  type MuWork,
  muCandidates,
  muConfirms,
  muData,
} from '@argos/core/reading';
import { z } from 'zod';
import type { D1, Stmt } from './d1.js';
import { all } from './modules.js';
import type { Tool } from './tools.js';
import { audit } from './write.js';

export const MU_API = 'https://api.mangaupdates.com/v1/series';
/** A política de uso da API pede um User-Agent com o nome do app e um contato. */
export const HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json',
  'user-agent': 'Argos/2.0 (+https://argos-ejb.pages.dev)',
};
/** Pedidos por execução (o plano grátis da Cloudflare limita 50 por invocação, divididos com os outros jobs). */
export const MU_MAX_REQUESTS = 20;
/** Buscas permitidas: cerca de 2 por segundo. */
export const PAUSE_MS = 600;
const DETAIL_TRIES = 3;
/** Títulos buscados (romanizado, inglês, original): a busca pelo romanizado sozinho perde muitas fichas. */
const SEARCH_TITLES = 3;
/** Fichas novas abertas por título depois do primeiro. */
const EXTRA_TRIES = 2;
/** Pior caso de pedidos para uma obra nunca ligada. */
const MAX_PER_WORK = SEARCH_TITLES + DETAIL_TRIES + (SEARCH_TITLES - 1) * EXTRA_TRIES;
const DAY = 86_400_000;
/** De quantos em quantos dias rever uma obra ligada e uma que não foi achada. */
const LINKED_DAYS = 7;
const UNLINKED_DAYS = 30;

export type MuFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type MuMatch = 'auto' | 'manual' | 'doubt' | 'none';
type Candidate = { id: number; title: string; year: string | null; url: string | null };
type Result = {
  mediaId: number;
  title: string;
  match: MuMatch;
  data: MuData | null;
  candidates: Candidate[] | null;
};

export class MuError extends Error {
  constructor(readonly status: number) {
    super(`MangaUpdates respondeu ${status}`);
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

type Work = MuWork & { mediaId: number; title: string; muId: number | null; match: MuMatch | null };

type WorkRow = {
  media_id: number;
  title: string;
  kind: Kind;
  status: string;
  title_romaji: string | null;
  title_english: string | null;
  title_native: string | null;
  synonyms: string | null;
  start_date: string | null;
  authors: string | null;
  mu_id: number | null;
  match: MuMatch | null;
  checked_at: string | null;
};

/** Obras por consultar: as nunca vistas primeiro (o que está sendo lido antes), depois as mais antigas. */
const dueWorks = async (db: D1, now: number): Promise<Work[]> => {
  const before = (days: number): string => new Date(now - days * DAY).toISOString();
  const rows = await all<WorkRow>(
    db,
    `SELECT m.id AS media_id, i.title, i.kind, i.status, m.title_romaji, m.title_english, m.title_native, m.synonyms,
       m.start_date, (SELECT json_group_array(name) FROM reading_media_staff s WHERE s.media_id = m.id) AS authors,
       u.mu_id, u.match, u.checked_at
     FROM reading_items i JOIN reading_media m ON m.id = CAST(i.source_id AS INTEGER)
       LEFT JOIN reading_mu u ON u.media_id = m.id
     WHERE i.source = 'anilist' AND (u.media_id IS NULL
       OR (u.mu_id IS NOT NULL AND u.checked_at < ?)
       OR (u.mu_id IS NULL AND u.match <> 'manual' AND u.checked_at < ?))
     ORDER BY u.checked_at IS NOT NULL, u.checked_at,
       CASE i.status WHEN 'reading' THEN 0 WHEN 'rereading' THEN 0 WHEN 'paused' THEN 1 WHEN 'planning' THEN 2
         WHEN 'dropped' THEN 3 ELSE 4 END, i.activity_at DESC`,
    before(LINKED_DAYS),
    before(UNLINKED_DAYS),
  );
  return rows.map((r) => ({
    mediaId: r.media_id,
    title: r.title,
    kind: r.kind,
    titles: [
      r.title_romaji ?? r.title,
      r.title_english,
      r.title_native,
      r.title,
      ...(r.synonyms ? (JSON.parse(r.synonyms) as string[]) : []),
    ].filter((t): t is string => !!t),
    year: r.start_date ? Number(r.start_date.slice(0, 4)) : null,
    authors: r.authors ? (JSON.parse(r.authors) as string[]) : [],
    muId: r.mu_id,
    match: r.match,
  }));
};

const upsertMu = (db: D1, at: string, r: Result): Stmt => {
  const d = r.data;
  const cols = {
    media_id: r.mediaId,
    mu_id: d?.muId ?? null,
    match: r.match,
    title: d?.title ?? null,
    url: d?.url ?? null,
    latest_chapter: d?.latestChapter ?? null,
    status_text: d?.statusText ?? null,
    scanlated: d?.scanlated ?? null,
    licensed: d?.licensed ?? null,
    rating: d?.rating ?? null,
    rating_votes: d?.ratingVotes ?? null,
    genres: d?.genres ?? null,
    categories: d?.categories ?? null,
    recommendations: d?.recommendations ?? null,
    candidates: r.candidates ? JSON.stringify(r.candidates) : null,
    checked_at: at,
  };
  const names = Object.keys(cols);
  return db
    .prepare(
      `INSERT INTO reading_mu (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})
       ON CONFLICT(media_id) DO UPDATE SET ${names
         .slice(1)
         .map((c) => `${c} = excluded.${c}`)
         .join(', ')}`,
    )
    .bind(...Object.values(cols));
};

export type MuOptions = {
  fetch: MuFetch;
  now: number;
  apply: boolean;
  maxRequests?: number;
  pause?: ((ms: number) => Promise<void>) | undefined;
};

/**
 * Completa as obras com o MangaUpdates (tabela reading_mu). Nunca toca em reading_items: o que o dono lê vem do AniList.
 * Para ao chegar no limite de pedidos ou quando a API pede para esperar (429/503).
 */
export const syncMu = async (db: D1, o: MuOptions, deviceId: string | null) => {
  const max = o.maxRequests ?? MU_MAX_REQUESTS;
  const pause = o.pause ?? sleep;
  let used = 0;
  // Solto de `o`: no Workers, chamar o fetch global como método dá "Illegal invocation".
  const { fetch } = o;
  const ask = async <T>(path: string, body?: object): Promise<T> => {
    if (used++) await pause(PAUSE_MS);
    const res = await fetch(`${MU_API}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: HEADERS,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new MuError(res.status);
    return (await res.json()) as T;
  };
  const find = async (w: Work): Promise<Result> => {
    const base = { mediaId: w.mediaId, title: w.title };
    const results: MuSearchHit[] = [];
    const tried = new Set<number>();
    let hits: MuSearchHit[] = [];
    for (const [i, title] of [...new Set(w.titles)].slice(0, SEARCH_TITLES).entries()) {
      const found = await ask<{ results: MuSearchHit[] }>('search', { search: title, perpage: 10 });
      results.push(...found.results);
      hits = [...new Map(muCandidates(w, results).map((h) => [h.record.series_id, h])).values()];
      const fresh = hits.filter((h) => !tried.has(h.record.series_id));
      for (const h of fresh.slice(0, i ? EXTRA_TRIES : DETAIL_TRIES)) {
        tried.add(h.record.series_id);
        const s = await ask<MuSeries>(String(h.record.series_id));
        if (muConfirms(w, s)) return { ...base, match: 'auto', data: muData(s), candidates: null };
      }
    }
    const candidates = hits.slice(0, 5).map(({ record: r }) => ({
      id: r.series_id,
      title: r.title,
      year: r.year ?? null,
      url: r.url ?? null,
    }));
    return { ...base, match: candidates.length ? 'doubt' : 'none', data: null, candidates };
  };

  const due = await dueWorks(db, o.now);
  const results: Result[] = [];
  let errors = 0;
  let stopped: string | null = null;
  let done = 0;
  for (const w of due) {
    if (used + (w.muId ? 1 : MAX_PER_WORK) > max) break;
    done++;
    try {
      results.push(
        w.muId
          ? {
              mediaId: w.mediaId,
              title: w.title,
              match: w.match === 'manual' ? 'manual' : 'auto',
              data: muData(await ask<MuSeries>(String(w.muId))),
              candidates: null,
            }
          : await find(w),
      );
    } catch (e) {
      errors++;
      if (e instanceof MuError && (e.status === 429 || e.status === 503)) {
        stopped = e.message;
        break;
      }
    }
  }

  const count = (m: MuMatch): number => results.filter((r) => r.match === m).length;
  const counts = {
    linked: count('auto') + count('manual'),
    doubt: count('doubt'),
    none: count('none'),
    errors,
    requests: used,
    remaining: due.length - done,
  };
  if (o.apply && results.length) {
    const at = new Date(o.now).toISOString();
    await db.batch([
      ...results.map((r) => upsertMu(db, at, r)),
      audit(db, at, deviceId, 'import', 'reading_mu', at, null, counts),
    ]);
  }
  return {
    ok: true,
    dryRun: !o.apply,
    applied: o.apply && results.length > 0,
    counts,
    ...(stopped ? { stopped } : {}),
    items: results.map((r) => ({
      mediaId: r.mediaId,
      title: r.title,
      match: r.match,
      found: r.data?.title ?? null,
      url: r.data?.url ?? null,
      latestChapter: r.data?.latestChapter ?? null,
      ...(r.match === 'doubt' ? { candidates: r.candidates } : {}),
    })),
  };
};

export type MuRow = {
  media_id: number;
  mu_id: number | null;
  match: MuMatch;
  title: string | null;
  url: string | null;
  latest_chapter: number | null;
  status_text: string | null;
  scanlated: number | null;
  licensed: number | null;
  rating: number | null;
  rating_votes: number | null;
  genres: string | null;
  categories: string | null;
  recommendations: string | null;
  candidates: string | null;
  checked_at: string;
};

const list = (s: string | null): unknown[] => (s ? (JSON.parse(s) as unknown[]) : []);

export const toMu = (r: MuRow) => ({
  muId: r.mu_id,
  match: r.match,
  title: r.title,
  url: r.url,
  latestChapter: r.latest_chapter,
  statusText: r.status_text,
  scanlated: r.scanlated,
  licensed: r.licensed,
  rating: r.rating,
  ratingVotes: r.rating_votes,
  genres: list(r.genres),
  categories: list(r.categories),
  recommendations: list(r.recommendations),
  candidates: list(r.candidates),
  checkedAt: r.checked_at,
});

export const muTools = (fetcher: () => MuFetch): Tool[] => [
  {
    name: 'reading_mu_sync',
    description:
      'Completa as obras com o MangaUpdates (último capítulo traduzido, nota, categorias e recomendações), um lote por vez: primeiro as nunca consultadas, depois as desatualizadas. Não altera a lista do AniList. As duvidosas voltam com candidatos para reading_link. counts.remaining diz quantas faltam: repita até zerar. O Cron diário já faz um lote por dia. Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({
      maxRequests: z.number().int().min(10).max(40).default(MU_MAX_REQUESTS),
      apply: z.boolean().default(false),
    }),
    readOnly: false,
    run: async (args, { db, now, deviceId }) => {
      const { apply, maxRequests } = args as { apply: boolean; maxRequests: number };
      return syncMu(db, { fetch: fetcher(), now: now(), apply, maxRequests }, deviceId);
    },
  },
  {
    name: 'reading_link',
    description:
      'Liga à mão uma obra (mediaId do reading_list) à ficha do MangaUpdates (muId = series_id, vindo dos candidatos de reading_mu_sync ou reading_detail). muId null marca que a obra não existe lá. Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({
      mediaId: z.number().int(),
      muId: z.number().int().positive().nullable(),
      apply: z.boolean().default(false),
    }),
    readOnly: false,
    run: async (args, { db, now, deviceId }) => {
      const { mediaId, muId, apply } = args as { mediaId: number; muId: number | null; apply: boolean };
      const [work] = await all<{ title: string }>(
        db,
        "SELECT title FROM reading_items WHERE source = 'anilist' AND source_id = ?",
        String(mediaId),
      );
      if (!work) return { ok: false, error: 'obra não encontrada' };
      let data: MuData | null = null;
      if (muId) {
        const res = await fetcher()(`${MU_API}/${muId}`, { method: 'GET', headers: HEADERS });
        if (!res.ok) return { ok: false, error: new MuError(res.status).message };
        data = muData((await res.json()) as MuSeries);
      }
      if (apply) {
        const at = new Date(now()).toISOString();
        await db.batch([
          upsertMu(db, at, { mediaId, title: work.title, match: 'manual', data, candidates: null }),
          audit(db, at, deviceId, 'update', 'reading_mu', String(mediaId), null, { muId }),
        ]);
      }
      return {
        ok: true,
        dryRun: !apply,
        applied: apply,
        title: work.title,
        found: data?.title ?? null,
        url: data?.url ?? null,
      };
    },
  },
];
