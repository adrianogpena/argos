import { normTitle } from './mangaupdates.js';
import type { Status } from './reading-core.js';

export const THEME_SOURCES = ['anilist_genre', 'anilist_tag', 'mangaupdates_category'] as const;
export interface Theme {
  source: (typeof THEME_SOURCES)[number];
  name: string;
}

export interface Profile {
  name: string;
  /** Basta um destes temas. */
  anyOf: Theme[];
  /** Destes, são precisos dois. */
  twoOf: Theme[];
  /** Obras vinculadas à mão. */
  mediaIds: number[];
}

/** Relevância mínima da tag do AniList para valer como tema da obra. */
export const MIN_TAG_RANK = 60;
const YEAR = 365 * 86_400_000;

export const themeKey = (t: Theme): string => `${t.source}:${t.name}`;

/** Gostou: concluída, relendo ou lida no último ano. Parou: largada, pausada ou "Reading" parada há mais de um ano. */
export const readingTaste = (status: Status, lastReadAt: string | null, now: number): 'liked' | 'stopped' | null => {
  if (status === 'planning') return null;
  if (status === 'completed' || status === 'rereading') return 'liked';
  if (status === 'reading' && lastReadAt && now - Date.parse(lastReadAt) <= YEAR) return 'liked';
  return 'stopped';
};

const count = (themes: Theme[], have: ReadonlySet<string>): number =>
  themes.filter((t) => have.has(themeKey(t))).length;

export const inProfile = (p: Profile, mediaId: number, have: ReadonlySet<string>): boolean =>
  p.mediaIds.includes(mediaId) || count(p.anyOf, have) > 0 || count(p.twoOf, have) > 1;

export const hasTag = (themes: Theme[], have: ReadonlySet<string>): boolean => count(themes, have) > 0;

export interface Suggestion {
  /** Obra lida que levou à sugestão. */
  from: string;
  title: string;
  url: string;
  by: 'anilist' | 'mu_users' | 'mu_category';
  votes: number;
  /** Peso da obra de origem (`TASTE_WEIGHT`): 2 gostou muito, 1 gostou, -1 odiou. */
  weight: number;
  mediaId: number | null;
  muId: number | null;
}

export interface Candidate {
  title: string;
  score: number;
  from: string[];
  /** Obras odiadas de onde leitores também a indicam. */
  against: string[];
  urls: string[];
  mediaId: number | null;
  muId: number | null;
}

/** A recomendação por categoria do MangaUpdates é automática e repete a mesma obra em muitas: vale isto uma vez só, sem somar. */
const AUTO_SCORE = 0.25;

const sum = (xs: Iterable<number>): number => [...xs].reduce((a, b) => a + b, 0);

/**
 * Junta as sugestões da mesma obra, tira as já respondidas ou da lista e ordena pela soma dos pesos das obras de onde
 * leitores a indicam. Obra odiada só desconta: sozinha não gera candidata, e a sugestão automática dela não conta.
 */
export const rankSuggestions = (suggestions: Suggestion[], owned: Iterable<string>): Candidate[] => {
  const mine = new Set([...owned].map(normTitle));
  type Entry = Pick<Candidate, 'title' | 'mediaId' | 'muId'> & {
    votes: number;
    /** Peso das indicações de leitores por obra de origem (0 = só sugestão automática). */
    from: Map<string, number>;
    against: Map<string, number>;
    urls: Set<string>;
  };
  const by = new Map<string, Entry>();
  for (const s of suggestions) {
    const key = normTitle(s.title);
    const direct = s.by !== 'mu_category';
    if (!key || mine.has(key) || !s.weight || (s.weight < 0 && !direct)) continue;
    const c: Entry = by.get(key) ?? {
      title: s.title,
      mediaId: null,
      muId: null,
      votes: 0,
      from: new Map(),
      against: new Map(),
      urls: new Set(),
    };
    if (s.weight < 0) c.against.set(s.from, s.weight);
    else {
      c.from.set(s.from, Math.max(c.from.get(s.from) ?? 0, direct ? s.weight : 0));
      if (s.by === 'anilist') c.votes += s.votes;
    }
    c.mediaId ??= s.mediaId;
    c.muId ??= s.muId;
    c.urls.add(s.url);
    by.set(key, c);
  }
  return [...by.values()]
    .filter((c) => c.from.size)
    .map((c) => ({ ...c, score: (sum(c.from.values()) || AUTO_SCORE) + sum(c.against.values()) }))
    .sort((a, b) => b.score - a.score || b.votes - a.votes || a.title.localeCompare(b.title))
    .map((c) => ({
      title: c.title,
      score: c.score,
      from: [...c.from.keys()],
      against: [...c.against.keys()],
      urls: [...c.urls],
      mediaId: c.mediaId,
      muId: c.muId,
    }));
};
