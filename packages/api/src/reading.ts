import { type AniListEntry, fromAniList, type ReadingRecord } from '@argos/core/reading';
import { z } from 'zod';
import type { D1, Stmt } from './d1.js';
import { type ImportPlan, runPlan } from './import.js';
import { all } from './modules.js';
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
};

const COLS =
  'id, rev, source, source_id, title, kind, status, progress, volumes, total_chapters, total_volumes, score, repeat, started, completed, url, notes, activity_at';

export const toReading = (r: Row) => ({
  id: r.id,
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
  notes: r.notes ?? '',
  activityAt: r.activity_at,
});

/* ---------- Sincronização com o AniList ---------- */

const ANILIST_URL = 'https://graphql.anilist.co';
const QUERY = `query($u:String){MediaListCollection(userName:$u,type:MANGA){lists{entries{status score(format:POINT_10_DECIMAL) progress progressVolumes repeat updatedAt startedAt{year month day} completedAt{year month day} media{id format countryOfOrigin chapters volumes siteUrl title{romaji english native}}}}}}`;
const CHUNK = 100;

export type Fetcher = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export const fetchAniList = async (user: string, fetcher: Fetcher): Promise<AniListEntry[]> => {
  const res = await fetcher(ANILIST_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'argos-reading-sync/1.0' },
    body: JSON.stringify({ query: QUERY, variables: { u: user } }),
  });
  if (!res.ok) throw new Error(`AniList respondeu ${res.status}`);
  const j = (await res.json()) as { data?: { MediaListCollection?: { lists: { entries: AniListEntry[] }[] } | null } };
  const lists = j.data?.MediaListCollection?.lists;
  if (!lists) throw new Error('AniList: usuário não encontrado ou lista privada');
  const seen = new Set<number>();
  const out: AniListEntry[] = [];
  for (const e of lists.flatMap((l) => l.entries)) {
    if (seen.has(e.media.id)) continue;
    seen.add(e.media.id);
    out.push(e);
  }
  return out;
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

export const readingEntriesSchema = z.object({
  entries: z
    .array(
      z.object({
        status: z.string(),
        score: z.number().nullish(),
        progress: z.number().nullish(),
        progressVolumes: z.number().nullish(),
        repeat: z.number().nullish(),
        updatedAt: z.number().nullish(),
        startedAt: z
          .object({ year: z.number().nullish(), month: z.number().nullish(), day: z.number().nullish() })
          .nullish(),
        completedAt: z
          .object({ year: z.number().nullish(), month: z.number().nullish(), day: z.number().nullish() })
          .nullish(),
        media: z.object({
          id: z.number().int(),
          format: z.string().nullish(),
          countryOfOrigin: z.string().nullish(),
          chapters: z.number().nullish(),
          volumes: z.number().nullish(),
          siteUrl: z.string().nullish(),
          title: z.object({
            romaji: z.string().nullish(),
            english: z.string().nullish(),
            native: z.string().nullish(),
          }),
        }),
      }),
    )
    .min(1)
    .max(500),
});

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
): Promise<ImportPlan & { stmts: Stmt[]; entity: string }> => {
  const mapped = entries.map(fromAniList).filter((x): x is NonNullable<typeof x> => x !== null);
  const have = new Map(
    (await all<Row>(db, `SELECT ${COLS} FROM reading_items WHERE source = 'anilist'`)).map((r) => [r.source_id, r]),
  );
  const mine = new Set(mapped.map((m) => m.sourceId));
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
  if (stmts.length) stmts.push(audit(db, at, deviceId, 'import', 'reading_items', at, null, { added, updated }));
  return {
    entity: 'reading_items',
    stmts,
    counts: {
      received: entries.length,
      new: added,
      updated,
      unchanged: mapped.length - added - updated,
      skipped: entries.length - mapped.length,
      missing: [...have.keys()].filter((k) => k && !mine.has(k)).length,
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

export const readingListTool = (): Tool => ({
  name: 'reading_list',
  description:
    'Lista as leituras guardadas (mangá, manhwa, manhua, novels) com status, progresso, nota (décimos: 75 = 7,5) e datas, para analisar o perfil de leitor e recomendar obras novas. Filtros opcionais por status e tipo.',
  schema: z.object({
    status: z.enum(['reading', 'planning', 'completed', 'rereading', 'paused', 'dropped']).optional(),
    kind: z.enum(['manga', 'manhwa', 'manhua', 'novel']).optional(),
    limit: z.number().int().min(1).max(500).default(300),
  }),
  readOnly: true,
  run: async (args, { db }) => {
    const { status, kind, limit } = args as { status?: string; kind?: string; limit: number };
    const where = [status ? 'status = ?' : '', kind ? 'kind = ?' : ''].filter(Boolean).join(' AND ');
    const rows = await all<Row>(
      db,
      `SELECT ${COLS} FROM reading_items ${where ? `WHERE ${where}` : ''} ORDER BY activity_at DESC, title LIMIT ?`,
      ...[status, kind].filter(Boolean),
      limit,
    );
    return { ok: true, items: rows.map(toReading) };
  },
});
