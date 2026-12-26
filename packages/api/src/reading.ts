import {
  type ActivityRecord,
  ANILIST_FAVOURITES_QUERY,
  ANILIST_QUERY,
  type AniListActivity,
  type AniListEntry,
  activityFromAniList,
  chaptersBehind,
  distinctChapters,
  fromAniList,
  isReadActivity,
  LINK_RULE,
  type MediaDetails,
  type MediaRecord,
  mediaFromAniList,
  type ReadingRecord,
  workLink,
} from '@argos/core/reading';
import { z } from 'zod';
import type { D1, Stmt } from './d1.js';
import { type ImportPlan, runPlan } from './import.js';
import { all } from './modules.js';
import { type MuRow, toMu } from './reading-mu.js';
import type { Tool } from './tools.js';
import { audit } from './write.js';

type Row = {
  id: string;
  rev: number;
  source: 'anilist' | 'manual';
  source_id: string | null;
  title: string;
  kind: string;
  status: string;
  progress: number;
  volumes: number | null;
  total_chapters: number | null;
  total_volumes: number | null;
  score: number | null;
  repeat: number;
  started: string | null;
  completed: string | null;
  url: string | null;
  notes: string | null;
  activity_at: string | null;
  score_raw: number | null;
  private: number;
  priority: number;
  favourite: number;
  listed_at: string | null;
  custom_lists: string | null;
  advanced_scores: string | null;
  progress_ratio: number | null;
};

const COLS =
  'id, rev, source, source_id, title, kind, status, progress, volumes, total_chapters, total_volumes, score, repeat, started, completed, url, notes, activity_at, score_raw, private, priority, favourite, listed_at, custom_lists, advanced_scores, progress_ratio';

export const toReading = (r: Row) => ({
  id: r.id,
  mediaId: r.source === 'anilist' ? Number(r.source_id) : null,
  rev: r.rev,
  source: r.source,
  title: r.title,
  kind: r.kind,
  status: r.status,
  progress: r.progress,
  volumes: r.volumes,
  totalChapters: r.total_chapters,
  totalVolumes: r.total_volumes,
  score: r.score,
  repeat: r.repeat,
  started: r.started,
  completed: r.completed,
  url: r.url,
  notes: r.notes,
  activityAt: r.activity_at,
  scoreRaw: r.score_raw,
  private: r.private,
  priority: r.priority,
  favourite: r.favourite,
  listedAt: r.listed_at,
  customLists: r.custom_lists,
  advancedScores: r.advanced_scores,
  progressRatio: r.progress_ratio,
});

/* ---------- Sincronização com o AniList ---------- */

const ANILIST_URL = 'https://graphql.anilist.co';
const CHUNK = 100;

export type Fetcher = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const MAX_PAGES = 40;

export const fetchAniList = async (user: string, fetcher: Fetcher): Promise<AniListEntry[]> => {
  const ask = async <T>(query: string, variables: Record<string, unknown>): Promise<T | undefined> => {
    const res = await fetcher(ANILIST_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': 'argos-reading-sync/1.0',
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`AniList respondeu ${res.status}`);
    return ((await res.json()) as { data?: T }).data;
  };
  const favourites = new Set<number>();
  for (let p = 1; p <= MAX_PAGES; p++) {
    const d = await ask<{
      User?: { favourites: { manga: { pageInfo: { hasNextPage: boolean }; nodes: { id: number }[] } } } | null;
    }>(ANILIST_FAVOURITES_QUERY, { u: user, p });
    const page = d?.User?.favourites.manga;
    for (const n of page?.nodes ?? []) favourites.add(n.id);
    if (!page?.pageInfo.hasNextPage) break;
  }
  const out = new Map<number, AniListEntry>();
  for (let c = 1; c <= MAX_PAGES; c++) {
    const d = await ask<{
      MediaListCollection?: { hasNextChunk?: boolean; lists: { entries: AniListEntry[] }[] } | null;
    }>(ANILIST_QUERY, { u: user, c });
    const page = d?.MediaListCollection;
    if (!page) throw new Error('AniList: usuário não encontrado ou lista privada');
    for (const e of page.lists.flatMap((l) => l.entries))
      if (!out.has(e.media.id)) out.set(e.media.id, { ...e, favourite: favourites.has(e.media.id) });
    if (!page.hasNextChunk) break;
  }
  return [...out.values()];
};

const FIELDS: (keyof ReadingRecord)[] = [
  'title',
  'kind',
  'status',
  'progress',
  'volumes',
  'totalChapters',
  'totalVolumes',
  'score',
  'repeat',
  'started',
  'completed',
  'url',
  'activityAt',
  'notes',
  'scoreRaw',
  'private',
  'priority',
  'favourite',
  'listedAt',
  'customLists',
  'advancedScores',
];
const COL_OF: Record<string, string> = {
  title: 'title',
  kind: 'kind',
  status: 'status',
  progress: 'progress',
  volumes: 'volumes',
  totalChapters: 'total_chapters',
  totalVolumes: 'total_volumes',
  score: 'score',
  repeat: 'repeat',
  started: 'started',
  completed: 'completed',
  url: 'url',
  activityAt: 'activity_at',
  notes: 'notes',
  scoreRaw: 'score_raw',
  private: 'private',
  priority: 'priority',
  favourite: 'favourite',
  listedAt: 'listed_at',
  customLists: 'custom_lists',
  advancedScores: 'advanced_scores',
};
const COL_LIST = FIELDS.map((f) => COL_OF[f] as string);

const upsert = (db: D1, at: string, chunk: { sourceId: string; record: ReadingRecord }[]): Stmt => {
  const payload = JSON.stringify(
    chunk.map((c) => ({ sid: c.sourceId, ...Object.fromEntries(FIELDS.map((f) => [f, c.record[f]])) })),
  );
  const pick = FIELDS.map((f) => `json_extract(value, '$.${f}')`).join(', ');
  const changed = COL_LIST.map((c) => `reading_items.${c} IS NOT excluded.${c}`).join(' OR ');
  return db
    .prepare(
      `INSERT INTO reading_items (id, source, source_id, ${COL_LIST.join(', ')}, rev, updated_at)
       SELECT 'anilist:' || json_extract(value, '$.sid'), 'anilist', json_extract(value, '$.sid'), ${pick}, 1, ?
       FROM json_each(?) WHERE true
       ON CONFLICT(source, source_id) DO UPDATE SET ${COL_LIST.map((c) => `${c} = excluded.${c}`).join(', ')},
         rev = reading_items.rev + 1, updated_at = excluded.updated_at WHERE ${changed}`,
    )
    .bind(at, payload);
};

type MediaItem = { media: MediaRecord; details: MediaDetails; hash: string; detailHash: string };

const MEDIA_COL: Record<keyof MediaRecord, string> = {
  id: 'id',
  malId: 'mal_id',
  titleRomaji: 'title_romaji',
  titleEnglish: 'title_english',
  titleNative: 'title_native',
  synonyms: 'synonyms',
  description: 'description',
  format: 'format',
  status: 'status',
  origin: 'origin',
  country: 'country',
  adult: 'adult',
  chapters: 'chapters',
  volumes: 'volumes',
  startDate: 'start_date',
  endDate: 'end_date',
  averageScore: 'average_score',
  meanScore: 'mean_score',
  popularity: 'popularity',
  favourites: 'favourites',
  trending: 'trending',
};

const sha1 = async (v: unknown): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(JSON.stringify(v))))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const picks = (fields: string[]): string => fields.map((f) => `json_extract(value, '$.${f}')`).join(', ');

const mediaUpsert = (db: D1, at: string, items: MediaItem[]): Stmt => {
  const fields = [...Object.keys(MEDIA_COL), 'hash', 'detailHash'];
  const cols = [...Object.values(MEDIA_COL), 'hash', 'detail_hash'];
  return db
    .prepare(
      `INSERT INTO reading_media (${cols.join(', ')}, updated_at)
       SELECT ${picks(fields)}, ? FROM json_each(?) WHERE true
       ON CONFLICT(id) DO UPDATE SET ${[...cols.slice(1), 'updated_at'].map((c) => `${c} = excluded.${c}`).join(', ')}`,
    )
    .bind(at, JSON.stringify(items.map((i) => ({ ...i.media, hash: i.hash, detailHash: i.detailHash }))));
};

/** Refaz tags, gêneros, equipe e ligações das obras dadas (apaga e insere de novo). */
const detailStmts = (db: D1, items: MediaItem[]): Stmt[] => {
  const ids = JSON.stringify(items.map((i) => i.media.id));
  const rows = <T extends object>(of: (d: MediaDetails) => T[]): string =>
    JSON.stringify(items.flatMap((i) => of(i.details).map((x) => ({ ...x, m: i.media.id }))));
  const insert = (table: string, cols: string, fields: string[], payload: string): Stmt =>
    db.prepare(`INSERT INTO ${table} (${cols}) SELECT ${picks(fields)} FROM json_each(?)`).bind(payload);
  const tags = [...new Map(items.flatMap((i) => i.details.tags).map((t) => [t.id, t])).values()];
  return [
    db
      .prepare(
        `INSERT INTO reading_tags (id, name, description, category, adult, general_spoiler)
         SELECT ${picks(['id', 'name', 'description', 'category', 'adult', 'generalSpoiler'])} FROM json_each(?) WHERE true
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
           category = excluded.category, adult = excluded.adult, general_spoiler = excluded.general_spoiler
         WHERE name IS NOT excluded.name OR description IS NOT excluded.description OR category IS NOT excluded.category
           OR adult IS NOT excluded.adult OR general_spoiler IS NOT excluded.general_spoiler`,
      )
      .bind(JSON.stringify(tags)),
    ...['reading_media_tags', 'reading_media_genres', 'reading_media_staff', 'reading_media_links'].map((t) =>
      db.prepare(`DELETE FROM ${t} WHERE media_id IN (SELECT value FROM json_each(?))`).bind(ids),
    ),
    insert(
      'reading_media_tags',
      'media_id, tag_id, rank, spoiler',
      ['m', 'id', 'rank', 'spoiler'],
      rows((d) => d.tags.map(({ id, rank, spoiler }) => ({ id, rank, spoiler }))),
    ),
    insert(
      'reading_media_genres',
      'media_id, genre',
      ['m', 'genre'],
      rows((d) => d.genres.map((genre) => ({ genre }))),
    ),
    insert(
      'reading_media_staff',
      'media_id, staff_id, name, role',
      ['m', 'id', 'name', 'role'],
      rows((d) => d.staff),
    ),
    insert(
      'reading_media_links',
      'media_id, relation, other_id, title, type, format, rating',
      ['m', 'relation', 'id', 'title', 'type', 'format', 'rating'],
      rows((d) => d.links),
    ),
  ];
};

const planMedia = async (
  db: D1,
  entries: AniListEntry[],
  at: string,
): Promise<{ stmts: Stmt[]; changed: number; without: number }> => {
  const items: MediaItem[] = [];
  for (const e of entries) {
    const x = mediaFromAniList(e);
    if (x) items.push({ ...x, hash: await sha1(x.media), detailHash: await sha1(x.details) });
  }
  const have = new Map(
    (
      await all<{ id: number; hash: string; detail_hash: string }>(
        db,
        'SELECT id, hash, detail_hash FROM reading_media',
      )
    ).map((r) => [r.id, r]),
  );
  const detail = items.filter((i) => have.get(i.media.id)?.detail_hash !== i.detailHash);
  const todo = items.filter((i) => have.get(i.media.id)?.hash !== i.hash || detail.includes(i));
  const stmts: Stmt[] = [];
  for (let i = 0; i < detail.length; i += CHUNK) stmts.push(...detailStmts(db, detail.slice(i, i + CHUNK)));
  for (let i = 0; i < todo.length; i += CHUNK) stmts.push(mediaUpsert(db, at, todo.slice(i, i + CHUNK)));
  return { stmts, changed: todo.length, without: entries.length - items.length };
};

const str = z.string().nullish();
const int = z.number().nullish();
const bool = z.boolean().nullish();
const fuzzy = z.object({ year: int, month: int, day: int }).nullish();
const title = z.object({ romaji: str, english: str, native: str });
const node = z.object({ id: z.number().int(), type: str, format: str, title: title.nullish() }).nullish();

export const readingEntriesSchema = z.object({
  /** Todos os ids do arquivo, quando ele vai em lotes: sem isso `missing` contaria as obras dos outros lotes. */
  ids: z.array(z.number().int()).max(5000).optional(),
  /** Só as obras mexidas (`argos reading update`): não dá para saber o que sumiu do AniList. */
  partial: z.boolean().optional(),
  entries: z
    .array(
      z.object({
        status: z.string(),
        score: int,
        scoreRaw: int,
        progress: int,
        progressVolumes: int,
        repeat: int,
        priority: int,
        private: bool,
        favourite: bool,
        notes: str,
        customLists: z.unknown().optional(),
        advancedScores: z.unknown().optional(),
        createdAt: int,
        updatedAt: int,
        startedAt: fuzzy,
        completedAt: fuzzy,
        media: z.object({
          id: z.number().int(),
          idMal: int,
          format: str,
          status: str,
          source: str,
          countryOfOrigin: str,
          isAdult: bool,
          chapters: int,
          volumes: int,
          siteUrl: str,
          title,
          synonyms: z.array(z.string()).nullish(),
          description: str,
          startDate: fuzzy,
          endDate: fuzzy,
          averageScore: int,
          meanScore: int,
          popularity: int,
          favourites: int,
          trending: int,
          genres: z.array(z.string()).nullish(),
          tags: z
            .array(
              z.object({
                id: z.number().int(),
                name: z.string(),
                description: str,
                category: str,
                rank: int,
                isGeneralSpoiler: bool,
                isMediaSpoiler: bool,
                isAdult: bool,
              }),
            )
            .nullish(),
          staff: z
            .object({
              edges: z.array(
                z.object({
                  role: str,
                  node: z.object({ id: z.number().int(), name: z.object({ full: str }).nullish() }).nullish(),
                }),
              ),
            })
            .nullish(),
          relations: z.object({ edges: z.array(z.object({ relationType: str, node })) }).nullish(),
          recommendations: z.object({ nodes: z.array(z.object({ rating: int, mediaRecommendation: node })) }).nullish(),
        }),
      }),
    )
    .min(1)
    .max(500),
});

export const readingActivitySchema = z.object({
  activities: z
    .array(
      z.object({
        id: z.number().int(),
        status: str,
        progress: str,
        createdAt: z.number().int(),
        media: z.object({ id: z.number().int() }).nullish(),
      }),
    )
    .min(1)
    .max(500),
});

/** Grava o histórico por id; um registro que o AniList ampliou (juntou capítulos) é atualizado. */
export const planReadingActivity = async (
  db: D1,
  activities: AniListActivity[],
  at: string,
  deviceId: string | null,
): Promise<ImportPlan & { stmts: Stmt[]; entity: string }> => {
  const mapped = new Map(
    activities
      .map(activityFromAniList)
      .filter((x): x is ActivityRecord => x !== null)
      .map((x) => [x.id, x]),
  );
  const have = new Map(
    (
      await all<ActivityRecord>(
        db,
        'SELECT id, media_id AS mediaId, at, status, ch_from AS "from", ch_to AS "to" FROM reading_activity WHERE id IN (SELECT value FROM json_each(?))',
        JSON.stringify([...mapped.keys()]),
      )
    ).map((r) => [r.id, r]),
  );
  const key = (r: ActivityRecord): string => JSON.stringify([r.mediaId, r.at, r.status, r.from, r.to]);
  const todo = [...mapped.values()].filter((r) => {
    const old = have.get(r.id);
    return !old || key(old) !== key(r);
  });
  const added = todo.filter((r) => !have.has(r.id)).length;
  const updated = todo.length - added;
  const stmts: Stmt[] = todo.length
    ? [
        db
          .prepare(
            `INSERT INTO reading_activity (id, media_id, at, status, ch_from, ch_to)
             SELECT ${picks(['id', 'mediaId', 'at', 'status', 'from', 'to'])} FROM json_each(?) WHERE true
             ON CONFLICT(id) DO UPDATE SET media_id = excluded.media_id, at = excluded.at, status = excluded.status,
               ch_from = excluded.ch_from, ch_to = excluded.ch_to`,
          )
          .bind(JSON.stringify(todo)),
        audit(db, at, deviceId, 'import', 'reading_activity', at, null, { added, updated }),
      ]
    : [];
  return {
    entity: 'reading_activity',
    stmts,
    counts: {
      received: activities.length,
      new: added,
      updated,
      unchanged: mapped.size - todo.length,
      skipped: activities.length - mapped.size,
    },
  };
};

/** Até onde o banco já tem os dados do AniList: o próximo `argos reading update` só pede o que veio depois. */
export const readingCursor = async (db: D1) => {
  const [r] = await all<{ activityAt: string | null; entryAt: string | null }>(
    db,
    `SELECT (SELECT max(at) FROM reading_activity) AS activityAt,
       (SELECT max(activity_at) FROM reading_items WHERE source = 'anilist') AS entryAt`,
  );
  const favourites = await all<{ id: number }>(
    db,
    "SELECT CAST(source_id AS INTEGER) AS id FROM reading_items WHERE source = 'anilist' AND favourite = 1",
  );
  return {
    activityAt: r?.activityAt ?? null,
    entryAt: r?.entryAt ?? null,
    favourites: favourites.map((f) => f.id),
  };
};

type Reads = { lastReadAt: string; chapters: number; days: number };

/** Última leitura, capítulos distintos e dias com leitura por obra, desde `since`. */
const readsByMedia = async (db: D1, since: string): Promise<Map<number, Reads>> => {
  const rows = await all<ActivityRecord>(
    db,
    'SELECT id, media_id AS mediaId, at, status, ch_from AS "from", ch_to AS "to" FROM reading_activity WHERE at >= ?',
    since,
  );
  const by = new Map<number, ActivityRecord[]>();
  for (const r of rows) if (isReadActivity(r.status)) by.set(r.mediaId, [...(by.get(r.mediaId) ?? []), r]);
  return new Map(
    [...by].map(([id, rs]) => [
      id,
      {
        lastReadAt:
          rs
            .map((r) => r.at)
            .sort()
            .at(-1) ?? '',
        chapters: distinctChapters(rs),
        days: new Set(rs.map((r) => r.at.slice(0, 10))).size,
      },
    ]),
  );
};

export const planReadingSync = async (
  db: D1,
  a: { user: string },
  at: string,
  deviceId: string | null,
  fetcher: Fetcher,
): Promise<ImportPlan & { stmts: Stmt[]; entity: string }> =>
  planReadingEntries(db, await fetchAniList(a.user, fetcher), at, deviceId);

export const planReadingEntries = async (
  db: D1,
  entries: AniListEntry[],
  at: string,
  deviceId: string | null,
  ids?: number[],
  partial = false,
): Promise<ImportPlan & { stmts: Stmt[]; entity: string }> => {
  const mapped = entries.map(fromAniList).filter((x): x is NonNullable<typeof x> => x !== null);
  const have = new Map(
    (await all<Row>(db, `SELECT ${COLS} FROM reading_items WHERE source = 'anilist'`)).map((r) => [r.source_id, r]),
  );
  const mine = new Set(ids ? ids.map(String) : mapped.map((m) => m.sourceId));
  const dbRecord = (r: Row): Record<string, unknown> => {
    const t = toReading(r) as Record<string, unknown>;
    return Object.fromEntries(FIELDS.map((f) => [f, t[f]]));
  };
  let added = 0;
  let updated = 0;
  const todo: typeof mapped = [];
  for (const m of mapped) {
    const row = have.get(m.sourceId);
    if (!row) added++;
    else if (JSON.stringify(dbRecord(row)) !== JSON.stringify(Object.fromEntries(FIELDS.map((f) => [f, m.record[f]]))))
      updated++;
    else continue;
    todo.push(m);
  }
  const stmts: Stmt[] = [];
  for (let i = 0; i < todo.length; i += CHUNK) stmts.push(upsert(db, at, todo.slice(i, i + CHUNK)));
  const media = await planMedia(db, entries, at);
  stmts.push(...media.stmts);
  if (stmts.length)
    stmts.push(audit(db, at, deviceId, 'import', 'reading_items', at, null, { added, updated, media: media.changed }));
  return {
    entity: 'reading_items',
    stmts,
    counts: {
      received: entries.length,
      new: added,
      updated,
      unchanged: mapped.length - added - updated,
      skipped: entries.length - mapped.length,
      ...(partial ? {} : { missing: [...have.keys()].filter((k) => k && !mine.has(k)).length }),
      mediaChanged: media.changed,
      withoutDetails: media.without,
    },
    sample: todo.slice(0, 5).map((m) => ({ title: m.record.title, status: m.record.status, kind: m.record.kind })),
  };
};

export const readingTools = (fetcher: () => Fetcher): Tool[] => [
  {
    name: 'reading_sync',
    description:
      'Sincroniza a lista de mangá/manhwa/manhua/novels de um usuário do AniList (lista pública) com reading_items: novos entram, mudanças de status, progresso e nota atualizam; nada é apagado (itens que sumiram do AniList só são contados em missing). Lançamentos manuais não são tocados. Por padrão só simula (apply:false); apply:true grava (só em modo live).',
    schema: z.object({ user: z.string().min(2).max(40), apply: z.boolean().default(false) }),
    readOnly: false,
    run: async (args, { db, now, deviceId }) => {
      const { user, apply } = args as { user: string; apply: boolean };
      const plan = await planReadingSync(db, { user }, new Date(now()).toISOString(), deviceId, fetcher());
      return runPlan(db, plan, apply);
    },
  },
];

const STATUS = z.enum(['reading', 'planning', 'completed', 'rereading', 'paused', 'dropped']);
const KIND = z.enum(['manga', 'manhwa', 'manhua', 'novel']);

export const readingListTool = (): Tool => ({
  name: 'reading_list',
  description: `${LINK_RULE} Lista as leituras guardadas (mangá, manhwa, manhua, novels) com status, progresso, progressRatio (progresso ÷ total de capítulos; null sem total), nota (décimos: 75 = 7,5), datas e favorito, para analisar o perfil de leitor e recomendar obras novas. Filtros opcionais por status, tipo, gênero e tag (nomes do AniList, em inglês); minRank é a relevância mínima da tag (0 a 100). lastReadAt é a última leitura no histórico do AniList (mais confiável que activityAt, que muda com qualquer edição). O progresso e o status vêm do AniList (é onde o dono atualiza o que lê). Do MangaUpdates vêm latestChapter (último capítulo traduzido), chaptersBehind (quantos saíram depois do progresso; a numeração pode divergir em obras com temporadas), muRating (0 a 10) e muUrl (cite o MangaUpdates com o link); category filtra pelas categorias de lá, em inglês. Com recentDays vêm só as obras lidas nesse período, da mais lida para a menos lida, com recentChapters (capítulos distintos) e recentReadDays (dias com leitura). A ficha completa de uma obra vem de reading_detail.`,
  schema: z.object({
    status: STATUS.optional(),
    kind: KIND.optional(),
    genre: z.string().max(60).optional(),
    tag: z.string().max(80).optional(),
    category: z.string().max(80).optional(),
    minRank: z.number().int().min(0).max(100).default(0),
    recentDays: z.number().int().min(1).max(3650).optional(),
    limit: z.number().int().min(1).max(500).default(300),
  }),
  readOnly: true,
  run: async (args, { db, now }) => {
    const { status, kind, genre, tag, category, minRank, recentDays, limit } = args as {
      category?: string;
      status?: string;
      kind?: string;
      genre?: string;
      tag?: string;
      minRank: number;
      recentDays?: number;
      limit: number;
    };
    const where: string[] = [];
    const binds: unknown[] = [];
    const add = (sql: string, ...v: unknown[]): void => {
      where.push(sql);
      binds.push(...v);
    };
    if (status) add('status = ?', status);
    if (kind) add('kind = ?', kind);
    const inMedia = "source = 'anilist' AND CAST(source_id AS INTEGER) IN";
    if (genre) add(`${inMedia} (SELECT media_id FROM reading_media_genres WHERE genre = ? COLLATE NOCASE)`, genre);
    if (tag)
      add(
        `${inMedia} (SELECT mt.media_id FROM reading_media_tags mt JOIN reading_tags t ON t.id = mt.tag_id WHERE t.name = ? COLLATE NOCASE AND coalesce(mt.rank, 0) >= ?)`,
        tag,
        minRank,
      );
    if (category)
      add(
        `${inMedia} (SELECT u.media_id FROM reading_mu u, json_each(u.categories) c WHERE json_extract(c.value, '$.name') = ? COLLATE NOCASE)`,
        category,
      );
    const rows = await all<Row>(
      db,
      `SELECT ${COLS} FROM reading_items ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY activity_at DESC, title`,
      ...binds,
    );
    const ever = await readsByMedia(db, '');
    const mu = new Map(
      (await all<MuRow>(db, 'SELECT media_id, url, latest_chapter, rating FROM reading_mu')).map((m) => [
        m.media_id,
        m,
      ]),
    );
    const items = rows.map(toReading).map((r) => {
      const m = mu.get(r.mediaId ?? -1);
      return {
        ...r,
        link: workLink(r.title, [m?.url, r.url]),
        lastReadAt: ever.get(r.mediaId ?? -1)?.lastReadAt ?? null,
        latestChapter: m?.latest_chapter ?? null,
        chaptersBehind: r.status === 'completed' ? null : chaptersBehind(m?.latest_chapter ?? null, r.progress),
        muRating: m?.rating ?? null,
        muUrl: m?.url ?? null,
      };
    });
    if (!recentDays) return { ok: true, rule: LINK_RULE, items: items.slice(0, limit) };
    const recent = await readsByMedia(db, new Date(now() - recentDays * 86_400_000).toISOString());
    return {
      ok: true,
      rule: LINK_RULE,
      items: items
        .flatMap((r) => {
          const x = recent.get(r.mediaId ?? -1);
          return x ? [{ ...r, recentChapters: x.chapters, recentReadDays: x.days }] : [];
        })
        .sort((a, b) => b.recentChapters - a.recentChapters || b.recentReadDays - a.recentReadDays)
        .slice(0, limit),
    };
  },
});

export const readingDetailTool = (): Tool => ({
  name: 'reading_detail',
  description: `${LINK_RULE} Ficha completa de até 20 leituras, pelo mediaId que reading_list devolve: a entrada do dono, a obra (descrição, sinônimos, formato, origem, médias, popularidade, datas), gêneros, tags (categoria, rank, spoiler), equipe, relações e recomendações do AniList; em mangaupdates, a ficha complementar de lá (último capítulo, nota, categorias com votos, recomendações; cite com o link).`,
  schema: z.object({ mediaIds: z.array(z.number().int()).min(1).max(20) }),
  readOnly: true,
  run: async (args, { db }) => {
    const ids = JSON.stringify((args as { mediaIds: number[] }).mediaIds);
    const IN = 'IN (SELECT value FROM json_each(?))';
    type Child = { media_id: number } & Record<string, unknown>;
    const items = await all<Row>(
      db,
      `SELECT ${COLS} FROM reading_items WHERE source = 'anilist' AND CAST(source_id AS INTEGER) ${IN}`,
      ids,
    );
    const media = await all<Record<string, unknown>>(
      db,
      `SELECT ${Object.values(MEDIA_COL).join(', ')} FROM reading_media WHERE id ${IN}`,
      ids,
    );
    const genres = await all<Child>(
      db,
      `SELECT media_id, genre FROM reading_media_genres WHERE media_id ${IN} ORDER BY genre`,
      ids,
    );
    const tags = await all<Child>(
      db,
      `SELECT mt.media_id, t.name, t.category, t.description, mt.rank, mt.spoiler FROM reading_media_tags mt JOIN reading_tags t ON t.id = mt.tag_id WHERE mt.media_id ${IN} ORDER BY mt.rank DESC, t.name`,
      ids,
    );
    const staff = await all<Child>(
      db,
      `SELECT media_id, name, role FROM reading_media_staff WHERE media_id ${IN} ORDER BY staff_id`,
      ids,
    );
    const links = await all<Child>(
      db,
      `SELECT media_id, relation, other_id, title, type, format, rating FROM reading_media_links WHERE media_id ${IN} ORDER BY relation, rating DESC`,
      ids,
    );
    const mu = await all<MuRow>(db, `SELECT * FROM reading_mu WHERE media_id ${IN}`, ids);
    const of = (xs: Child[], id: number | null) =>
      xs.filter((x) => x.media_id === id).map(({ media_id: _m, ...x }) => x);
    return {
      ok: true,
      rule: LINK_RULE,
      items: items.map(toReading).map((entry) => ({
        link: workLink(entry.title, [mu.find((m) => m.media_id === entry.mediaId)?.url, entry.url]),
        entry,
        media: media.find((m) => m.id === entry.mediaId) ?? null,
        genres: of(genres, entry.mediaId).map((g) => g.genre),
        tags: of(tags, entry.mediaId),
        staff: of(staff, entry.mediaId),
        links: of(links, entry.mediaId).map((l) => ({
          ...l,
          link: l.title
            ? workLink(String(l.title), [`https://anilist.co/${l.type === 'ANIME' ? 'anime' : 'manga'}/${l.other_id}`])
            : null,
        })),
        mangaupdates: mu.filter((m) => m.media_id === entry.mediaId).map(toMu)[0] ?? null,
      })),
    };
  },
});
