export const STATUSES = ['reading', 'planning', 'completed', 'rereading', 'paused', 'dropped'] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<Status, string> = {
  reading: 'Reading',
  planning: 'Planning',
  completed: 'Completed',
  rereading: 'Rereading',
  paused: 'Paused',
  dropped: 'Dropped',
};

export const KINDS = ['manga', 'manhwa', 'manhua', 'novel'] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_LABEL: Record<Kind, string> = {
  manga: 'Manga',
  manhwa: 'Manhwa',
  manhua: 'Manhua',
  novel: 'Novel',
};

export interface ReadingRecord {
  title: string;
  kind: Kind;
  status: Status;
  progress: number;
  volumes: number | null;
  totalChapters: number | null;
  totalVolumes: number | null;
  /** Nota em décimos (0 a 100): 7,5 vira 75. `null` sem nota. */
  score: number | null;
  repeat: number;
  started: string | null;
  completed: string | null;
  url: string | null;
  activityAt: string | null;
}

export interface ReadingItem extends ReadingRecord {
  id: string;
  rev: number;
  source: 'anilist' | 'manual';
  notes: string;
}

export interface AniListEntry {
  status: string;
  score?: number | null;
  progress?: number | null;
  progressVolumes?: number | null;
  repeat?: number | null;
  updatedAt?: number | null;
  startedAt?: { year?: number | null; month?: number | null; day?: number | null } | null;
  completedAt?: { year?: number | null; month?: number | null; day?: number | null } | null;
  media: {
    id: number;
    format?: string | null;
    countryOfOrigin?: string | null;
    chapters?: number | null;
    volumes?: number | null;
    siteUrl?: string | null;
    title: { romaji?: string | null; english?: string | null; native?: string | null };
  };
}

const ANILIST_STATUS: Record<string, Status> = {
  CURRENT: 'reading',
  PLANNING: 'planning',
  COMPLETED: 'completed',
  REPEATING: 'rereading',
  PAUSED: 'paused',
  DROPPED: 'dropped',
};

/** Novel pelo formato; senão pelo país de origem (KR manhwa, CN/TW/HK manhua, resto mangá). */
export const kindOf = (format: string | null | undefined, country: string | null | undefined): Kind => {
  if (format === 'NOVEL') return 'novel';
  if (country === 'KR') return 'manhwa';
  if (country === 'CN' || country === 'TW' || country === 'HK') return 'manhua';
  return 'manga';
};

const date = (d: AniListEntry['startedAt']): string | null =>
  d?.year && d.month && d.day
    ? `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`
    : null;

const pos = (n: number | null | undefined): number | null => (n && n > 0 ? n : null);

export const fromAniList = (e: AniListEntry): { sourceId: string; record: ReadingRecord } | null => {
  const status = ANILIST_STATUS[e.status];
  const t = e.media.title;
  const title = (t.romaji || t.english || t.native || '').trim().slice(0, 200);
  if (!status || !title) return null;
  return {
    sourceId: String(e.media.id),
    record: {
      title,
      kind: kindOf(e.media.format, e.media.countryOfOrigin),
      status,
      progress: Math.max(0, Math.trunc(e.progress ?? 0)),
      volumes: pos(e.progressVolumes),
      totalChapters: pos(e.media.chapters),
      totalVolumes: pos(e.media.volumes),
      score: e.score && e.score > 0 ? Math.min(100, Math.round(e.score * 10)) : null,
      repeat: Math.max(0, Math.trunc(e.repeat ?? 0)),
      started: date(e.startedAt),
      completed: date(e.completedAt),
      url: e.media.siteUrl?.startsWith('https://anilist.co/') ? e.media.siteUrl : null,
      activityAt: e.updatedAt ? new Date(e.updatedAt * 1000).toISOString() : null,
    },
  };
};

export const scoreText = (score: number | null): string =>
  score == null ? '' : (score / 10).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 });

export const progressText = (i: Pick<ReadingRecord, 'progress' | 'totalChapters'>): string =>
  i.totalChapters ? `cap. ${i.progress}/${i.totalChapters}` : `cap. ${i.progress}`;

export interface Filter {
  status?: Status | undefined;
  kind?: Kind | undefined;
  query?: string | undefined;
}

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const filterItems = <T extends Pick<ReadingRecord, 'title' | 'status' | 'kind'>>(items: T[], f: Filter): T[] => {
  const q = fold(f.query?.trim() ?? '');
  return items.filter(
    (i) => (!f.status || i.status === f.status) && (!f.kind || i.kind === f.kind) && (!q || fold(i.title).includes(q)),
  );
};

/** Mais recente primeiro (atividade no AniList ou edição); empate por título. */
export const sortItems = <T extends Pick<ReadingRecord, 'title' | 'activityAt'>>(items: T[]): T[] =>
  [...items].sort(
    (a, b) => (b.activityAt ?? '').localeCompare(a.activityAt ?? '') || a.title.localeCompare(b.title, 'pt-BR'),
  );

/** Contagem por status (todos os status aparecem, mesmo com zero) respeitando o filtro de tipo e a busca. */
export const countByStatus = <T extends Pick<ReadingRecord, 'title' | 'status' | 'kind'>>(
  items: T[],
  f: Omit<Filter, 'status'> = {},
): Record<Status, number> => {
  const out = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  for (const i of filterItems(items, f)) out[i.status]++;
  return out;
};

export const countByKind = <T extends Pick<ReadingRecord, 'title' | 'status' | 'kind'>>(
  items: T[],
  f: Omit<Filter, 'kind'> = {},
): Record<Kind, number> => {
  const out = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>;
  for (const i of filterItems(items, f)) out[i.kind]++;
  return out;
};
