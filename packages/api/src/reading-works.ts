import {
  type Answer,
  isUnread,
  type Kind,
  MIN_TAG_RANK,
  muThemes,
  type Profile,
  readingTaste,
  type Situation,
  type Status,
  sameWork,
  type Taste,
  THEME_SOURCES,
  type Theme,
  tasteOf,
  type WorkIds,
  workLink,
} from '@argos/core/reading';
import type { D1 } from './d1.js';
import { all } from './modules.js';

export type AnswerRow = {
  id: string;
  mu_id: number | null;
  media_id: number | null;
  title: string;
  titles: string;
  url: string | null;
  kind: Kind | null;
  answer: Answer | null;
  situation: Situation | null;
  reason: string | null;
  genres: string;
  categories: string;
  recommendations: string;
  created_at: string;
  updated_at: string;
};

/** Obra da lista do AniList (com a resposta do dono, se houver) ou só respondida (status nulo). */
export type Work = WorkIds & {
  /** Chave interna dos temas: o id do AniList ou, na falta, o do MangaUpdates negativo. */
  key: number;
  title: string;
  status: Status | null;
  progress: number | null;
  score: number | null;
  lastReadAt: string | null;
  link: string;
  /** Resposta que vale: "ler depois" e "não me interessa" caducam quando o AniList mostra que a obra foi lida. */
  answer: Answer | null;
  taste: Taste | null;
  row: AnswerRow | null;
};

type ListRow = {
  mediaId: number;
  title: string;
  kind: Kind;
  status: Status;
  progress: number;
  score: number | null;
  url: string | null;
  english: string | null;
  native: string | null;
  synonyms: string | null;
  muId: number | null;
  muTitle: string | null;
  muUrl: string | null;
  lastReadAt: string | null;
};

export const anilistUrl = (id: number): string => `https://anilist.co/manga/${id}`;

export const loadWorks = async (db: D1, now: number): Promise<Work[]> => {
  const rows = await all<ListRow>(
    db,
    `SELECT CAST(i.source_id AS INTEGER) AS mediaId, i.title, i.kind, i.status, i.progress, i.score, i.url,
       m.title_english AS english, m.title_native AS native, m.synonyms, u.mu_id AS muId, u.title AS muTitle, u.url AS muUrl,
       a.last AS lastReadAt
     FROM reading_items i LEFT JOIN reading_media m ON m.id = CAST(i.source_id AS INTEGER)
       LEFT JOIN reading_mu u ON u.media_id = CAST(i.source_id AS INTEGER)
       LEFT JOIN (SELECT media_id, max(at) AS last FROM reading_activity
         WHERE status LIKE 'read %' OR status LIKE 'reread%' OR status = 'completed' GROUP BY media_id) a
         ON a.media_id = CAST(i.source_id AS INTEGER)
     WHERE i.source = 'anilist' ORDER BY a.last DESC, i.title`,
  );
  const answers = (await all<AnswerRow>(db, 'SELECT * FROM reading_answers ORDER BY updated_at DESC, title')).map(
    (row) => ({
      row,
      ids: {
        mediaId: row.media_id,
        muId: row.mu_id,
        kind: row.kind,
        titles: [row.title, ...(JSON.parse(row.titles) as string[])],
      },
    }),
  );
  const used = new Set<string>();
  const listed = rows.map((r): Work => {
    const ids: WorkIds = {
      mediaId: r.mediaId,
      muId: r.muId,
      kind: r.kind,
      titles: [r.title, r.english, r.native, r.muTitle, ...(JSON.parse(r.synonyms ?? '[]') as string[])].filter(
        (t): t is string => !!t,
      ),
    };
    const row = answers.find((a) => !used.has(a.row.id) && sameWork(ids, a.ids))?.row ?? null;
    if (row) used.add(row.id);
    const answer = row && !(isUnread(row.answer) && r.status !== 'planning') ? row.answer : null;
    return {
      ...ids,
      muId: r.muId ?? row?.mu_id ?? null,
      key: r.mediaId,
      title: r.title,
      status: r.status,
      progress: r.progress,
      score: r.score,
      lastReadAt: r.lastReadAt,
      link: workLink(r.title, [r.muUrl, r.url, anilistUrl(r.mediaId)]),
      answer,
      taste: tasteOf(answer, readingTaste(r.status, r.lastReadAt, now)),
      row,
    };
  });
  const outside = answers
    .filter((a) => !used.has(a.row.id))
    .map(
      ({ row, ids }): Work => ({
        ...ids,
        key: ids.mediaId ?? -(ids.muId ?? 0),
        title: row.title,
        status: null,
        progress: null,
        score: null,
        lastReadAt: null,
        link: workLink(row.title, [row.url, ids.mediaId ? anilistUrl(ids.mediaId) : null]),
        answer: row.answer,
        taste: tasteOf(row.answer, null),
        row,
      }),
    );
  return [...listed, ...outside];
};

export const loadProfiles = async (db: D1): Promise<Profile[]> =>
  (
    await all<{ name: string; any_of: string; two_of: string; media_ids: string }>(
      db,
      'SELECT name, any_of, two_of, media_ids FROM reading_profiles ORDER BY sort',
    )
  ).map((r) => ({
    name: r.name,
    anyOf: JSON.parse(r.any_of),
    twoOf: JSON.parse(r.two_of),
    mediaIds: JSON.parse(r.media_ids),
  }));

export const pickProfile = (profiles: Profile[], asked: string): Profile => {
  const p = profiles.find((x) => x.name.toLowerCase() === asked.trim().toLowerCase());
  if (!p) throw new Error(`perfil não encontrado; os perfis são: ${profiles.map((x) => x.name).join(', ')}`);
  return p;
};

/** Temas de cada obra (por `Work.key`), só entre os que os perfis e as tags usam. */
export const loadThemes = async (db: D1, wanted: Theme[], works: Work[]): Promise<Map<number, Set<string>>> => {
  const list = (source: Theme['source']): string =>
    JSON.stringify([...new Set(wanted.filter((t) => t.source === source).map((t) => t.name))]);
  const rows = await all<{ media_id: number; k: string }>(
    db,
    `SELECT media_id, 'anilist_genre:' || genre AS k FROM reading_media_genres WHERE genre IN (SELECT value FROM json_each(?))
     UNION ALL
     SELECT mt.media_id, 'anilist_tag:' || t.name FROM reading_media_tags mt JOIN reading_tags t ON t.id = mt.tag_id
       WHERE mt.rank >= ${MIN_TAG_RANK} AND t.name IN (SELECT value FROM json_each(?))
     UNION ALL
     SELECT u.media_id, 'mangaupdates_category:' || json_extract(c.value, '$.name') FROM reading_mu u, json_each(u.categories) c
       WHERE json_extract(c.value, '$.votes') > 0 AND json_extract(c.value, '$.name') IN (SELECT value FROM json_each(?))`,
    ...THEME_SOURCES.map(list),
  );
  const by = new Map<number, Set<string>>();
  for (const r of rows) by.set(r.media_id, (by.get(r.media_id) ?? new Set()).add(r.k));
  for (const w of works)
    if (w.row && !w.status) by.set(w.key, muThemes(wanted, JSON.parse(w.row.genres), JSON.parse(w.row.categories)));
  return by;
};
