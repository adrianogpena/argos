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
  /** Obra da lista que levou à sugestão. */
  from: string;
  title: string;
  url: string;
  by: 'anilist' | 'mu_users' | 'mu_category';
  votes: number;
}

export interface Candidate {
  title: string;
  score: number;
  from: string[];
  urls: string[];
}

/** A recomendação por categoria do MangaUpdates é automática e repete a mesma obra em muitas: vale isto uma vez só, sem somar. */
const AUTO_SCORE = 0.25;

/** Junta as sugestões da mesma obra, tira as que já estão na lista e ordena por quantas obras levam a ela por indicação de leitores. */
export const rankSuggestions = (suggestions: Suggestion[], owned: Iterable<string>): Candidate[] => {
  const mine = new Set([...owned].map(normTitle));
  const by = new Map<string, { title: string; votes: number; from: Map<string, boolean>; urls: Set<string> }>();
  for (const s of suggestions) {
    const key = normTitle(s.title);
    if (!key || mine.has(key)) continue;
    const c = by.get(key) ?? { title: s.title, votes: 0, from: new Map(), urls: new Set() };
    c.from.set(s.from, c.from.get(s.from) || s.by !== 'mu_category');
    if (s.by === 'anilist') c.votes += s.votes;
    c.urls.add(s.url);
    by.set(key, c);
  }
  return [...by.values()]
    .map((c) => ({ ...c, score: [...c.from.values()].filter(Boolean).length || AUTO_SCORE }))
    .sort((a, b) => b.score - a.score || b.votes - a.votes || a.title.localeCompare(b.title))
    .map((c) => ({ title: c.title, score: c.score, from: [...c.from.keys()], urls: [...c.urls] }));
};
