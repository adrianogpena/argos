import {
  hasTag,
  inProfile,
  LINK_RULE,
  MIN_TAG_RANK,
  type Profile,
  rankSuggestions,
  readingTaste,
  type Status,
  type Suggestion,
  THEME_SOURCES,
  type Theme,
  workLink,
} from '@argos/core/reading';
import { z } from 'zod';
import type { D1, Stmt } from './d1.js';
import { all } from './modules.js';
import type { Tool } from './tools.js';
import { audit } from './write.js';

const themes = z.array(z.object({ source: z.enum(THEME_SOURCES), name: z.string().min(1).max(80) })).max(100);
const name = z.string().trim().min(1).max(60);

export const readingProfilesSchema = z.object({
  profiles: z
    .array(
      z.object({
        name,
        anyOf: themes.min(1),
        twoOf: themes,
        mediaIds: z.array(z.number().int()).max(300),
        tags: z.array(z.object({ tag: name, kind: z.enum(['base', 'linked']) })).max(100),
      }),
    )
    .min(1)
    .max(20),
  tags: z.array(z.object({ name, themes: themes.min(1) })).max(200),
});

/** Troca todos os perfis e tags pelos do arquivo. */
export const planReadingProfiles = async (
  db: D1,
  a: z.infer<typeof readingProfilesSchema>,
  at: string,
  deviceId: string | null,
): Promise<{ entity: string; stmts: Stmt[]; counts: Record<string, number> } | { error: string }> => {
  const tags = new Set(a.tags.map((t) => t.name));
  if (tags.size !== a.tags.length || new Set(a.profiles.map((p) => p.name)).size !== a.profiles.length)
    return { error: 'nomes repetidos' };
  const links = a.profiles.flatMap((p) => p.tags.map((t, sort) => ({ profile: p.name, ...t, sort })));
  if (new Set(links.map((l) => JSON.stringify([l.profile, l.tag]))).size !== links.length)
    return { error: 'tag repetida no perfil' };
  const unknown = links.find((l) => !tags.has(l.tag));
  if (unknown) return { error: `tag sem definição: ${unknown.tag}` };
  const run = (sql: string, ...v: unknown[]): Stmt => db.prepare(sql).bind(...v);
  return {
    entity: 'reading_profiles',
    counts: { profiles: a.profiles.length, tags: a.tags.length, links: links.length },
    stmts: [
      run('DELETE FROM reading_profile_links'),
      run('DELETE FROM reading_profiles'),
      run('DELETE FROM reading_profile_tags'),
      ...a.profiles.map((p, sort) =>
        run(
          'INSERT INTO reading_profiles (name, sort, any_of, two_of, media_ids, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          p.name,
          sort,
          JSON.stringify(p.anyOf),
          JSON.stringify(p.twoOf),
          JSON.stringify(p.mediaIds),
          at,
        ),
      ),
      run(
        "INSERT INTO reading_profile_tags (name, themes) SELECT json_extract(value, '$.name'), json_extract(value, '$.themes') FROM json_each(?)",
        JSON.stringify(a.tags),
      ),
      run(
        "INSERT INTO reading_profile_links (profile, tag, kind, sort) SELECT json_extract(value, '$.profile'), json_extract(value, '$.tag'), json_extract(value, '$.kind'), json_extract(value, '$.sort') FROM json_each(?)",
        JSON.stringify(links),
      ),
      audit(db, at, deviceId, 'import', 'reading_profiles', at, null, {
        profiles: a.profiles.length,
        tags: a.tags.length,
      }),
    ],
  };
};

type Work = {
  mediaId: number;
  title: string;
  kind: string;
  status: Status;
  progress: number;
  url: string | null;
  muUrl: string | null;
  lastReadAt: string | null;
};
type ProfileRow = { name: string; any_of: string; two_of: string; media_ids: string };

const pct = (n: number, of: number): number | null => (of ? Math.round((n / of) * 100) : null);

/** Temas de cada obra, só entre os que os perfis e as tags usam. */
const loadThemes = async (db: D1, wanted: Theme[]): Promise<Map<number, Set<string>>> => {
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
  return by;
};

const loadSuggestions = async (db: D1, liked: Work[]): Promise<{ suggestions: Suggestion[]; owned: string[] }> => {
  const ids = JSON.stringify(liked.map((w) => w.mediaId));
  const titles = new Map(liked.map((w) => [w.mediaId, w.title]));
  const rows = await all<Omit<Suggestion, 'from'> & { media_id: number }>(
    db,
    `SELECT media_id, title, 'https://anilist.co/manga/' || other_id AS url, 'anilist' AS "by", rating AS votes
       FROM reading_media_links
       WHERE relation = 'RECOMMENDATION' AND type = 'MANGA' AND rating > 0 AND title IS NOT NULL
         AND media_id IN (SELECT value FROM json_each(?1))
         AND other_id NOT IN (SELECT CAST(source_id AS INTEGER) FROM reading_items WHERE source = 'anilist')
     UNION ALL
     SELECT u.media_id, json_extract(r.value, '$.title'), json_extract(r.value, '$.url'),
         CASE json_extract(r.value, '$.by') WHEN 'users' THEN 'mu_users' ELSE 'mu_category' END, 0
       FROM reading_mu u, json_each(u.recommendations) r
       WHERE u.media_id IN (SELECT value FROM json_each(?1)) AND json_extract(r.value, '$.url') IS NOT NULL
         AND json_extract(r.value, '$.id') NOT IN (SELECT mu_id FROM reading_mu WHERE mu_id IS NOT NULL)`,
    ids,
  );
  const owned = await all<{ t: string }>(
    db,
    `SELECT title AS t FROM reading_items
     UNION SELECT title_english FROM reading_media WHERE title_english IS NOT NULL
     UNION SELECT title FROM reading_mu WHERE title IS NOT NULL AND mu_id IS NOT NULL
     UNION SELECT s.value FROM reading_media m, json_each(m.synonyms) s`,
  );
  return {
    suggestions: rows.map(({ media_id, ...r }) => ({ ...r, from: titles.get(media_id) ?? '' })),
    owned: owned.map((o) => o.t),
  };
};

export const readingProfilesTool = (): Tool => ({
  name: 'reading_profiles',
  description: `${LINK_RULE} Perfis de leitor do dono: ponto de partida para recomendar mangá, manhwa, manhua ou novel. Sem profile, lista os perfis com os temas que os definem (os nomes de busca no AniList e no MangaUpdates), as tags vinculadas e os números. Com profile (o nome), traz também as obras do perfil e candidates: obras fora da lista que o AniList e o MangaUpdates sugerem a partir das obras gostadas dele (score = quantas levam a ela por indicação de leitores; 0.25 = só sugestão automática; cite as fontes com o link). liked = concluída, relendo ou lida no último ano; stopped = largada, pausada ou parada há mais de um ano. tags: kind base define o perfil, linked costuma aparecer nele (sharePct = % das gostadas do perfil; likedPct = % de gostadas entre todas as obras com a tag). Os temas das obras paradas não são o motivo de o dono ter parado: não os use para descartar obras. Antes de recomendar, confira a obra na web e, com reading_list, se ela já está na lista.`,
  schema: z.object({
    profile: z.string().max(60).optional(),
    limit: z.number().int().min(1).max(100).default(30),
  }),
  readOnly: true,
  run: async (args, { db, now }) => {
    const { profile, limit } = args as { profile?: string; limit: number };
    const profiles: Profile[] = (
      await all<ProfileRow>(db, 'SELECT name, any_of, two_of, media_ids FROM reading_profiles ORDER BY sort')
    ).map((r) => ({
      name: r.name,
      anyOf: JSON.parse(r.any_of),
      twoOf: JSON.parse(r.two_of),
      mediaIds: JSON.parse(r.media_ids),
    }));
    const asked = profile?.trim().toLowerCase();
    const chosen = asked ? profiles.filter((p) => p.name.toLowerCase() === asked) : profiles;
    if (asked && !chosen.length)
      throw new Error(`perfil não encontrado; os perfis são: ${profiles.map((p) => p.name).join(', ')}`);
    const tags = new Map(
      (await all<{ name: string; themes: string }>(db, 'SELECT name, themes FROM reading_profile_tags')).map((t) => [
        t.name,
        JSON.parse(t.themes) as Theme[],
      ]),
    );
    const links = await all<{ profile: string; tag: string; kind: string }>(
      db,
      'SELECT profile, tag, kind FROM reading_profile_links ORDER BY profile, sort',
    );
    const works = await all<Work>(
      db,
      `SELECT CAST(i.source_id AS INTEGER) AS mediaId, i.title, i.kind, i.status, i.progress, i.url, u.url AS muUrl, a.last AS lastReadAt
       FROM reading_items i LEFT JOIN reading_mu u ON u.media_id = CAST(i.source_id AS INTEGER)
       LEFT JOIN (SELECT media_id, max(at) AS last FROM reading_activity
         WHERE status LIKE 'read %' OR status LIKE 'reread%' OR status = 'completed' GROUP BY media_id) a
         ON a.media_id = CAST(i.source_id AS INTEGER)
       WHERE i.source = 'anilist' ORDER BY a.last DESC, i.title`,
    );
    const have = await loadThemes(db, [
      ...profiles.flatMap((p) => [...p.anyOf, ...p.twoOf]),
      ...[...tags.values()].flat(),
    ]);
    const none: ReadonlySet<string> = new Set();
    const of = (w: Work): ReadonlySet<string> => have.get(w.mediaId) ?? none;
    const t = now();
    const read = works.flatMap((w) => {
      const taste = readingTaste(w.status, w.lastReadAt, t);
      return taste ? [{ ...w, taste }] : [];
    });
    const tagRate = (themes: Theme[]): number | null => {
      const xs = read.filter((w) => hasTag(themes, of(w)));
      return pct(xs.filter((w) => w.taste === 'liked').length, xs.length);
    };
    const items = chosen.map((p) => {
      const mine = read.filter((w) => inProfile(p, w.mediaId, of(w)));
      const liked = mine.filter((w) => w.taste === 'liked');
      return {
        name: p.name,
        works: mine.length,
        liked: liked.length,
        stopped: mine.length - liked.length,
        anyOf: p.anyOf,
        twoOf: p.twoOf,
        tags: links
          .filter((l) => l.profile === p.name)
          .map((l) => {
            const themes = tags.get(l.tag) ?? [];
            return {
              tag: l.tag,
              kind: l.kind,
              sharePct: pct(liked.filter((w) => hasTag(themes, of(w))).length, liked.length),
              likedPct: tagRate(themes),
            };
          }),
        mine,
        likedWorks: liked,
      };
    });
    const strip = ({ mine: _m, likedWorks: _l, ...x }: (typeof items)[number]) => x;
    if (!asked)
      return {
        ok: true,
        rule: LINK_RULE,
        works: read.length,
        liked: read.filter((w) => w.taste === 'liked').length,
        withoutProfile: read.filter((w) => !profiles.some((p) => inProfile(p, w.mediaId, of(w)))).length,
        profiles: items.map(strip),
      };
    const one = items[0] as (typeof items)[number];
    const { suggestions, owned } = await loadSuggestions(db, one.likedWorks);
    const link = (w: Work): string => workLink(w.title, [w.muUrl, w.url, `https://anilist.co/manga/${w.mediaId}`]);
    const linkOf = new Map(one.likedWorks.map((w) => [w.title, link(w)]));
    return {
      ok: true,
      rule: LINK_RULE,
      profile: strip(one),
      items: one.mine.map((w) => ({
        mediaId: w.mediaId,
        link: link(w),
        kind: w.kind,
        status: w.status,
        progress: w.progress,
        lastReadAt: w.lastReadAt,
        taste: w.taste,
      })),
      candidates: rankSuggestions(suggestions, owned)
        .slice(0, limit)
        .map(({ title, score, from, urls }) => ({
          link: workLink(title, urls),
          score,
          from: from.map((f) => linkOf.get(f) ?? f),
          urls,
        })),
    };
  },
});
