import { normTitle } from './mangaupdates.js';
import type { Kind } from './reading-core.js';
import { type Theme, themeKey } from './reading-profiles.js';

/** O que o dono respondeu sobre uma obra: as duas primeiras são de obra não lida; o resto avalia uma lida. */
export const ANSWERS = ['not_interested', 'later', 'loved', 'liked', 'indifferent', 'hated', 'forgot'] as const;
export type Answer = (typeof ANSWERS)[number];
export const SITUATIONS = ['reading', 'finished', 'stopped'] as const;
export type Situation = (typeof SITUATIONS)[number];

export type Taste = 'loved' | 'liked' | 'indifferent' | 'hated' | 'stopped';

/** Quanto vale cada indicação de leitores que parte da obra. */
export const TASTE_WEIGHT: Record<Taste, number> = { loved: 2, liked: 1, indifferent: 0, stopped: 0, hated: -1 };

export const isUnread = (a: Answer | null): boolean => a === 'not_interested' || a === 'later';

/** A avaliação do dono manda; sem ela vale o que o status do AniList indica (`auto`). "Não lembro" não diz nada do gosto. */
export const tasteOf = (answer: Answer | null, auto: 'liked' | 'stopped' | null): Taste | null => {
  if (answer === 'forgot') return null;
  return answer === null || answer === 'later' || answer === 'not_interested' ? auto : answer;
};

export interface AnswerState {
  answer: Answer | null;
  situation: Situation | null;
}

/** Junta a resposta nova à anterior: só a situação mantém a avaliação, mas tira a obra de "ler depois" e "não me interessa". */
export const nextAnswer = (
  old: AnswerState | null,
  given: { answer?: Answer | undefined; situation?: Situation | undefined },
): AnswerState => {
  if (given.answer && isUnread(given.answer)) return { answer: given.answer, situation: null };
  const kept = old && !isUnread(old.answer) ? old.answer : null;
  return { answer: given.answer ?? kept, situation: given.situation ?? old?.situation ?? null };
};

export interface WorkIds {
  mediaId: number | null;
  muId: number | null;
  kind: Kind | null;
  titles: string[];
}

/** Mesma obra: id do AniList ou do MangaUpdates; sem id em comum para comparar, mesmo tipo e algum título igual. */
export const sameWork = (a: WorkIds, b: WorkIds): boolean => {
  if (a.mediaId !== null && b.mediaId !== null) return a.mediaId === b.mediaId;
  if (a.muId !== null && b.muId !== null) return a.muId === b.muId;
  if (!a.kind || a.kind !== b.kind) return false;
  const mine = new Set(a.titles.map(normTitle).filter(Boolean));
  return b.titles.some((t) => mine.has(normTitle(t)));
};

/** Temas de uma obra que só tem a ficha do MangaUpdates: as categorias e os gêneros de lá com o mesmo nome dos do AniList. */
export const muThemes = (
  wanted: Theme[],
  genres: string[],
  categories: { name: string; votes: number }[],
): Set<string> => {
  const g = new Set(genres.map((x) => x.toLowerCase()));
  const c = new Set(categories.filter((x) => x.votes > 0).map((x) => x.name));
  return new Set(
    wanted
      .filter((t) =>
        t.source === 'anilist_genre'
          ? g.has(t.name.toLowerCase())
          : t.source === 'mangaupdates_category' && c.has(t.name),
      )
      .map(themeKey),
  );
};
