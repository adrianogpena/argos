import {
  ANILIST_ACTIVITY_SINCE_QUERY,
  ANILIST_ENTRIES_QUERY,
  ANILIST_FAVOURITES_QUERY,
  ANILIST_RECENT_QUERY,
  type AniListActivity,
  type AniListEntry,
} from '@argos/core/reading';
import type { Send } from './device.js';
import { type PushReport, push } from './transfer.js';

const URL = 'https://graphql.anilist.co';
const PAGE = 25;
const TRIES = 4;
/** O AniList junta capítulos lidos em sequência no mesmo registro: relê os últimos dias para pegar os ampliados. */
const OVERLAP_S = 2 * 86_400;

export interface Cursor {
  activityAt: string | null;
  entryAt: string | null;
  favourites: number[];
}

export type AniFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null }; json(): Promise<unknown> }>;

export interface AniOptions {
  user: string;
  token?: string | undefined;
  fetch: AniFetch;
  pause?: (ms: number) => Promise<void>;
}

type Page = { pageInfo: { hasNextPage: boolean } };

const seconds = (iso: string): number => Math.floor(Date.parse(iso) / 1000);

/** Só o que mudou depois do cursor, do mais antigo ao mais novo: se o envio parar no meio, a próxima vez continua dali. */
export const fetchChanges = async (
  cursor: Cursor,
  o: AniOptions,
): Promise<{ entries: AniListEntry[]; activities: AniListActivity[]; requests: number }> => {
  const pause = o.pause ?? ((ms) => new Promise<void>((ok) => setTimeout(ok, ms)));
  let requests = 0;
  const ask = async <T>(query: string, variables: Record<string, unknown>): Promise<T> => {
    for (let n = 1; ; n++) {
      requests++;
      const res = await o.fetch(URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        },
        body: JSON.stringify({ query, variables }),
      });
      if (res.status === 429 && n < TRIES) {
        await pause((Number(res.headers.get('retry-after')) || 60) * 1000);
        continue;
      }
      if (res.status === 404) throw new Error('AniList: usuário não encontrado ou perfil privado');
      if (!res.ok) throw new Error(`AniList respondeu ${res.status}`);
      const { data } = (await res.json()) as { data?: T | null };
      if (!data) throw new Error('AniList respondeu sem dados');
      return data;
    }
  };

  const favourites = new Set<number>();
  let userId = 0;
  for (let p = 1; ; p++) {
    const { User } = await ask<{ User: { id: number; favourites: { manga: Page & { nodes: { id: number }[] } } } }>(
      ANILIST_FAVOURITES_QUERY,
      { u: o.user, p },
    );
    userId = User.id;
    for (const f of User.favourites.manga.nodes) favourites.add(f.id);
    if (!User.favourites.manga.pageInfo.hasNextPage) break;
  }

  const entries = new Map<number, AniListEntry>();
  const add = (e: AniListEntry): void => {
    entries.set(e.media.id, { ...e, favourite: favourites.has(e.media.id) });
  };
  const from = cursor.entryAt ? seconds(cursor.entryAt) : 0;
  for (let p = 1; ; p++) {
    const { Page: page } = await ask<{ Page: Page & { mediaList: AniListEntry[] } }>(ANILIST_RECENT_QUERY, {
      u: o.user,
      p,
    });
    const fresh = page.mediaList.filter((e) => (e.updatedAt ?? 0) >= from);
    for (const e of fresh) if (!entries.has(e.media.id)) add(e);
    if (fresh.length < page.mediaList.length || !page.pageInfo.hasNextPage) break;
  }

  const had = new Set(cursor.favourites);
  const flipped = [...favourites]
    .filter((id) => !had.has(id))
    .concat([...had].filter((id) => !favourites.has(id)))
    .filter((id) => !entries.has(id));
  for (let i = 0; i < flipped.length; i += PAGE) {
    const { Page: page } = await ask<{ Page: { mediaList: AniListEntry[] } }>(ANILIST_ENTRIES_QUERY, {
      u: o.user,
      m: flipped.slice(i, i + PAGE),
    });
    page.mediaList.forEach(add);
  }

  const activities: AniListActivity[] = [];
  const since = cursor.activityAt ? Math.max(0, seconds(cursor.activityAt) - OVERLAP_S) : 0;
  for (let p = 1; ; p++) {
    const { Page: page } = await ask<{ Page: Page & { activities: AniListActivity[] } }>(ANILIST_ACTIVITY_SINCE_QUERY, {
      i: userId,
      p,
      s: since,
    });
    activities.push(...page.activities.filter((a) => a.id));
    if (!page.pageInfo.hasNextPage) break;
  }

  return {
    entries: [...entries.values()].sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0)),
    activities: activities.sort((a, b) => a.id - b.id),
    requests,
  };
};

export const updateReading = async (send: Send, token: string, o: AniOptions & { apply: boolean; since?: string }) => {
  const res = await send('GET', '/api/import/reading-cursor', { token });
  if (!res.ok) throw new Error(`reading-cursor: ${res.status}`);
  const saved = (await res.json()) as Cursor;
  const cursor = o.since ? { ...saved, activityAt: o.since, entryAt: o.since } : saved;
  const changes = await fetchChanges(cursor, o);
  const upload = async (route: 'reading' | 'reading-activity', body: Record<string, unknown[] | boolean>, n: number) =>
    n ? push(send, token, route, JSON.stringify(body), o.apply) : null;
  const entries: PushReport | null = await upload(
    'reading',
    { partial: true, entries: changes.entries },
    changes.entries.length,
  );
  const activities = await upload('reading-activity', { activities: changes.activities }, changes.activities.length);
  return { cursor, requests: changes.requests, entries, activities };
};
