import type { Kind } from './reading-core.js';

export interface MuSearchHit {
  hit_title?: string | null;
  record: { series_id: number; title: string; type?: string | null; year?: string | null; url?: string | null };
}

export interface MuSeries {
  series_id: number;
  title: string;
  url?: string | null;
  type?: string | null;
  year?: string | null;
  associated?: { title: string }[] | null;
  authors?: { name: string }[] | null;
  genres?: { genre: string }[] | null;
  categories?: { category: string; votes_plus?: number; votes_minus?: number }[] | null;
  recommendations?: MuRec[] | null;
  category_recommendations?: MuRec[] | null;
  latest_chapter?: number | null;
  status?: string | null;
  completed?: boolean | null;
  licensed?: boolean | null;
  bayesian_rating?: number | null;
  rating_votes?: number | null;
}

interface MuRec {
  series_id: number;
  series_name: string;
  series_url?: string | null;
  weight?: number | null;
}

/** O que temos da obra (do AniList) para procurá-la no MangaUpdates. */
export interface MuWork {
  titles: string[];
  kind: Kind;
  year: number | null;
  authors: string[];
}

const TYPE: Record<Kind, string> = { manga: 'Manga', manhwa: 'Manhwa', manhua: 'Manhua', novel: 'Novel' };

/** Tipo do MangaUpdates (Manga, Manhwa...) no nosso; `null` para os que não temos (Artbook, Doujinshi...). */
export const muKind = (type: string | null | undefined): Kind | null =>
  (Object.keys(TYPE) as Kind[]).find((k) => TYPE[k] === type) ?? null;

export const normTitle = (s: string): string =>
  s
    .replace(/\((novel|manga|manhwa|manhua)\)\s*$/i, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/** "Eiichirou Oda" e "ODA Eiichiro" são a mesma pessoa: ignora ordem, caixa e vogal longa. */
const normName = (s: string): string =>
  s
    .toLowerCase()
    .replace(/ou|oo/g, 'o')
    .replace(/uu/g, 'u')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .sort()
    .join(' ');

const titleSet = (titles: (string | null | undefined)[]): Set<string> =>
  new Set(titles.flatMap((t) => (t ? [normTitle(t)] : [])).filter(Boolean));

/** Resultados da busca do mesmo tipo, os de título igual primeiro; no resto vale a ordem da busca. */
export const muCandidates = (work: MuWork, hits: MuSearchHit[]): MuSearchHit[] => {
  const mine = titleSet(work.titles);
  const same = hits.filter((h) => h.record.type === TYPE[work.kind]);
  const exact = (h: MuSearchHit): boolean => [...titleSet([h.record.title, h.hit_title])].some((t) => mine.has(t));
  return [...same.filter(exact), ...same.filter((h) => !exact(h))];
};

/** Confirma a ficha: mesmo tipo, algum título igual e ano (±1) ou autor em comum. */
export const muConfirms = (work: MuWork, s: MuSeries): boolean => {
  if (s.type !== TYPE[work.kind]) return false;
  const mine = titleSet(work.titles);
  if (![...titleSet([s.title, ...(s.associated ?? []).map((a) => a.title)])].some((t) => mine.has(t))) return false;
  const year = Number(s.year);
  if (work.year && year && Math.abs(work.year - year) <= 1) return true;
  const authors = new Set(work.authors.map(normName));
  return (s.authors ?? []).some((a) => authors.has(normName(a.name)));
};

export interface MuData {
  muId: number;
  title: string;
  url: string | null;
  latestChapter: number | null;
  statusText: string | null;
  scanlated: number | null;
  licensed: number | null;
  rating: number | null;
  ratingVotes: number | null;
  /** Listas em JSON, como vão para o banco. */
  genres: string;
  categories: string;
  recommendations: string;
}

const flagOrNull = (b: boolean | null | undefined): number | null => (b == null ? null : b ? 1 : 0);

export const muData = (s: MuSeries): MuData => {
  const rec = (by: 'users' | 'category') => (r: MuRec) => ({
    id: r.series_id,
    title: r.series_name,
    url: r.series_url ?? null,
    weight: r.weight ?? null,
    by,
  });
  return {
    muId: s.series_id,
    title: s.title,
    url: s.url ?? null,
    latestChapter: s.latest_chapter ?? null,
    statusText: s.status?.trim() || null,
    scanlated: flagOrNull(s.completed),
    licensed: flagOrNull(s.licensed),
    rating: s.bayesian_rating ?? null,
    ratingVotes: s.rating_votes ?? null,
    genres: JSON.stringify((s.genres ?? []).map((g) => g.genre)),
    categories: JSON.stringify(
      (s.categories ?? [])
        .map((c) => ({ name: c.category, votes: (c.votes_plus ?? 0) - (c.votes_minus ?? 0) }))
        .filter((c) => c.votes > 0)
        .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name)),
    ),
    recommendations: JSON.stringify([
      ...(s.recommendations ?? []).map(rec('users')),
      ...(s.category_recommendations ?? []).map(rec('category')),
    ]),
  };
};

/** Capítulos lançados depois do progresso do AniList; nulo sem o dado. */
export const chaptersBehind = (latest: number | null, progress: number): number | null =>
  latest == null ? null : Math.max(0, latest - progress);
