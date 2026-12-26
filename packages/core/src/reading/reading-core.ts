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
