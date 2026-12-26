export interface AniListActivity {
  id: number;
  status?: string | null;
  progress?: string | null;
  createdAt: number;
  media?: { id: number } | null;
}

export interface ActivityRecord {
  id: number;
  mediaId: number;
  at: string;
  status: string;
  from: number | null;
  to: number | null;
}

/** `progress` vem como "12" ou "12 - 15"; vazio em mudanças de status. */
export const activityFromAniList = (a: AniListActivity): ActivityRecord | null => {
  if (!a.media || !a.status) return null;
  const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(a.progress?.trim() ?? '');
  const from = m ? Number(m[1]) : null;
  return {
    id: a.id,
    mediaId: a.media.id,
    at: new Date(a.createdAt * 1000).toISOString(),
    status: a.status,
    from,
    to: m?.[2] ? Number(m[2]) : from,
  };
};

/** Leitura de fato: capítulo lido, relido ou obra concluída (não "plans to read", "paused reading" nem "dropped"). */
export const isReadActivity = (status: string): boolean => /^(read |reread|completed$)/.test(status);

/** Capítulos distintos nos intervalos: registros repetidos ou sobrepostos contam uma vez. */
export const distinctChapters = (ranges: { from: number | null; to: number | null }[]): number => {
  const known = ranges
    .flatMap((r) =>
      r.from === null || r.to === null ? [] : [[Math.min(r.from, r.to), Math.max(r.from, r.to)] as const],
    )
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = Number.NEGATIVE_INFINITY;
  for (const [from, to] of known) {
    if (to <= end) continue;
    total += to - Math.max(from, end + 1) + 1;
    end = to;
  }
  return total;
};
