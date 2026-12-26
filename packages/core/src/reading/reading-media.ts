import { type AniListEntry, type AniListTitle, fuzzyDate } from './reading-core.js';

export interface MediaRecord {
  id: number;
  malId: number | null;
  titleRomaji: string | null;
  titleEnglish: string | null;
  titleNative: string | null;
  /** JSON (lista de textos) ou `null`. */
  synonyms: string | null;
  description: string | null;
  format: string | null;
  status: string | null;
  origin: string | null;
  country: string | null;
  adult: number;
  chapters: number | null;
  volumes: number | null;
  startDate: string | null;
  endDate: string | null;
  averageScore: number | null;
  meanScore: number | null;
  popularity: number | null;
  favourites: number | null;
  trending: number | null;
}

export interface MediaTag {
  id: number;
  name: string;
  description: string | null;
  category: string | null;
  adult: number;
  generalSpoiler: number;
  rank: number | null;
  spoiler: number;
}

export interface MediaDetails {
  tags: MediaTag[];
  genres: string[];
  staff: { id: number; name: string; role: string }[];
  links: {
    relation: string;
    id: number;
    title: string | null;
    type: string | null;
    format: string | null;
    rating: number | null;
  }[];
}

const text = (s: string | null | undefined): string | null => s?.trim() || null;
const flag = (b: boolean | null | undefined): number => (b ? 1 : 0);
const titleOf = (t: AniListTitle | null | undefined): string | null =>
  text(t?.romaji) ?? text(t?.english) ?? text(t?.native);

/** Sem repetidos e em ordem estável, para a comparação entre importações não depender da ordem do AniList. */
const stable = <T>(xs: T[], key: (x: T) => string): T[] =>
  [...new Map(xs.map((x) => [key(x), x])).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, x]) => x);

/** Ficha da obra; `null` quando a entrada veio sem os detalhes (arquivo só com os campos básicos). */
export const mediaFromAniList = (e: AniListEntry): { media: MediaRecord; details: MediaDetails } | null => {
  const m = e.media;
  if (!m.tags || !m.genres) return null;
  const synonyms = (m.synonyms ?? []).filter((s) => s.trim());
  return {
    media: {
      id: m.id,
      malId: m.idMal ?? null,
      titleRomaji: text(m.title.romaji),
      titleEnglish: text(m.title.english),
      titleNative: text(m.title.native),
      synonyms: synonyms.length ? JSON.stringify(synonyms) : null,
      description: text(m.description),
      format: m.format ?? null,
      status: m.status ?? null,
      origin: m.source ?? null,
      country: m.countryOfOrigin ?? null,
      adult: flag(m.isAdult),
      chapters: m.chapters ?? null,
      volumes: m.volumes ?? null,
      startDate: fuzzyDate(m.startDate),
      endDate: fuzzyDate(m.endDate),
      averageScore: m.averageScore ?? null,
      meanScore: m.meanScore ?? null,
      popularity: m.popularity ?? null,
      favourites: m.favourites ?? null,
      trending: m.trending ?? null,
    },
    details: {
      tags: stable(
        m.tags.map((t) => ({
          id: t.id,
          name: t.name,
          description: text(t.description),
          category: text(t.category),
          adult: flag(t.isAdult),
          generalSpoiler: flag(t.isGeneralSpoiler),
          rank: t.rank ?? null,
          spoiler: flag(t.isMediaSpoiler),
        })),
        (t) => String(t.id),
      ),
      genres: stable(m.genres, (g) => g),
      staff: stable(
        (m.staff?.edges ?? []).flatMap((s) =>
          s.node ? [{ id: s.node.id, name: text(s.node.name?.full) ?? '?', role: text(s.role) ?? '?' }] : [],
        ),
        (s) => `${s.id}|${s.role}`,
      ),
      links: stable(
        [
          ...(m.relations?.edges ?? []).map((r) => ({
            relation: r.relationType ?? 'OTHER',
            node: r.node,
            rating: null as number | null,
          })),
          ...(m.recommendations?.nodes ?? []).map((r) => ({
            relation: 'RECOMMENDATION',
            node: r.mediaRecommendation,
            rating: r.rating ?? null,
          })),
        ].flatMap(({ relation, node, rating }) =>
          node
            ? [
                {
                  relation,
                  id: node.id,
                  title: titleOf(node.title),
                  type: node.type ?? null,
                  format: node.format ?? null,
                  rating,
                },
              ]
            : [],
        ),
        (l) => `${l.relation}|${l.id}`,
      ),
    },
  };
};
