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
  notes: string | null;
  /** Nota como o AniList devolve, na escala escolhida pelo usuário; `null` sem nota. */
  scoreRaw: number | null;
  private: number;
  priority: number;
  favourite: number;
  /** Quando a obra entrou na lista. */
  listedAt: string | null;
  /** JSON: nomes das listas personalizadas em que a obra está. */
  customLists: string | null;
  /** JSON: nota por critério. */
  advancedScores: string | null;
}

export type FuzzyDate = { year?: number | null; month?: number | null; day?: number | null };
export type AniListTitle = { romaji?: string | null; english?: string | null; native?: string | null };
type AniListNode = { id: number; type?: string | null; format?: string | null; title?: AniListTitle | null };

export interface AniListEntry {
  status: string;
  score?: number | null;
  progress?: number | null;
  progressVolumes?: number | null;
  repeat?: number | null;
  updatedAt?: number | null;
  createdAt?: number | null;
  startedAt?: FuzzyDate | null;
  completedAt?: FuzzyDate | null;
  scoreRaw?: number | null;
  notes?: string | null;
  private?: boolean | null;
  priority?: number | null;
  customLists?: unknown;
  advancedScores?: unknown;
  /** Não vem na entrada: quem baixa a lista marca pelos favoritos do usuário. */
  favourite?: boolean | null;
  media: {
    id: number;
    format?: string | null;
    countryOfOrigin?: string | null;
    chapters?: number | null;
    volumes?: number | null;
    siteUrl?: string | null;
    title: AniListTitle;
    idMal?: number | null;
    status?: string | null;
    source?: string | null;
    isAdult?: boolean | null;
    synonyms?: string[] | null;
    description?: string | null;
    startDate?: FuzzyDate | null;
    endDate?: FuzzyDate | null;
    averageScore?: number | null;
    meanScore?: number | null;
    popularity?: number | null;
    favourites?: number | null;
    trending?: number | null;
    genres?: string[] | null;
    tags?:
      | {
          id: number;
          name: string;
          description?: string | null;
          category?: string | null;
          rank?: number | null;
          isGeneralSpoiler?: boolean | null;
          isMediaSpoiler?: boolean | null;
          isAdult?: boolean | null;
        }[]
      | null;
    staff?: {
      edges: { role?: string | null; node?: { id: number; name?: { full?: string | null } | null } | null }[];
    } | null;
    relations?: { edges: { relationType?: string | null; node?: AniListNode | null }[] } | null;
    recommendations?: { nodes: { rating?: number | null; mediaRecommendation?: AniListNode | null }[] } | null;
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

const two = (n: number): string => String(n).padStart(2, '0');

/** Data como foi informada: AAAA, AAAA-MM ou AAAA-MM-DD; `null` sem o ano. */
export const fuzzyDate = (d: FuzzyDate | null | undefined): string | null => {
  if (!d?.year) return null;
  const year = String(d.year).padStart(4, '0');
  if (!d.month) return year;
  return d.day ? `${year}-${two(d.month)}-${two(d.day)}` : `${year}-${two(d.month)}`;
};

const instant = (s: number | null | undefined): string | null => (s ? new Date(s * 1000).toISOString() : null);

/** O AniList manda `{nome: true|false}`, uma lista de nomes, ou nada. */
const listNames = (v: unknown): string | null => {
  if (!v || typeof v !== 'object') return null;
  const names = Array.isArray(v) ? v.map(String) : Object.keys(v).filter((k) => (v as Record<string, unknown>)[k]);
  return names.length ? JSON.stringify(names.sort()) : null;
};

const scoresJson = (v: unknown): string | null =>
  v && typeof v === 'object' && Object.values(v).some((n) => n) ? JSON.stringify(v) : null;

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
      started: fuzzyDate(e.startedAt),
      completed: fuzzyDate(e.completedAt),
      url: e.media.siteUrl?.startsWith('https://anilist.co/') ? e.media.siteUrl : null,
      activityAt: instant(e.updatedAt),
      notes: e.notes?.trim() || null,
      scoreRaw: e.scoreRaw || null,
      private: e.private ? 1 : 0,
      priority: Math.max(0, Math.trunc(e.priority ?? 0)),
      favourite: e.favourite ? 1 : 0,
      listedAt: instant(e.createdAt),
      customLists: listNames(e.customLists),
      advancedScores: scoresJson(e.advancedScores),
    },
  };
};
