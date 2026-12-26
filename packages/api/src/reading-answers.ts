import {
  ANSWERS,
  type Answer,
  type AnswerState,
  inProfile,
  isUnread,
  KINDS,
  type Kind,
  LINK_RULE,
  type MuSearchHit,
  type MuSeries,
  muData,
  muKind,
  nextAnswer,
  normTitle,
  SITUATIONS,
  sameWork,
  type WorkIds,
  workLink,
} from '@argos/core/reading';
import { z } from 'zod';
import type { D1, Stmt } from './d1.js';
import { all } from './modules.js';
import { HEADERS, MU_API, MuError, type MuFetch, PAUSE_MS, sleep } from './reading-mu.js';
import {
  type AnswerRow,
  anilistUrl,
  loadProfiles,
  loadThemes,
  loadWorks,
  pickProfile,
  type Work,
} from './reading-works.js';
import type { Tool } from './tools.js';
import { audit } from './write.js';

/** Obras por chamada que podem precisar do MangaUpdates (até 2 pedidos cada; o plano grátis limita 50 por invocação). */
const MAX_LOOKUPS = 10;
const MAX_TITLES = 60;

const itemSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    mediaId: z.number().int().positive().optional(),
    muId: z.number().int().positive().optional(),
    kind: z.enum(KINDS).optional(),
    answer: z.enum([...ANSWERS, 'undo']).optional(),
    situation: z.enum(SITUATIONS).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .refine((i) => i.title || i.mediaId || i.muId, 'informe title, mediaId ou muId')
  .refine((i) => i.answer || i.situation, 'informe answer ou situation');
type Item = z.infer<typeof itemSchema>;

/** A obra respondida, pronta para gravar. */
type Target = Omit<AnswerRow, 'id' | 'answer' | 'situation' | 'reason' | 'created_at' | 'updated_at'> & {
  work: Work | null;
  note?: string;
};
type Choice = { muId: number; mediaId?: number; link: string; type: string | null; year: string | null };
type Doubt = { error: string; candidates?: Choice[] };

const EMPTY = { genres: '[]', categories: '[]', recommendations: '[]' };

const fromWork = (w: Work): Target => ({
  mu_id: w.muId,
  media_id: w.mediaId,
  title: w.title,
  titles: JSON.stringify(w.titles.slice(0, MAX_TITLES)),
  url: w.row?.url ?? null,
  kind: w.kind,
  genres: w.row?.genres ?? '[]',
  categories: w.row?.categories ?? '[]',
  recommendations: w.row?.recommendations ?? '[]',
  work: w,
});

const resolver = (db: D1, works: Work[], fetcher: MuFetch, pause: (ms: number) => Promise<void>) => {
  let asked = 0;
  const ask = async <T>(path: string, body?: object): Promise<T> => {
    if (asked++) await pause(PAUSE_MS);
    const res = await fetcher(`${MU_API}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: HEADERS,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new MuError(res.status);
    return (await res.json()) as T;
  };

  const bySeries = async (muId: number, mediaId: number | null): Promise<Target> => {
    const s = await ask<MuSeries>(String(muId));
    const d = muData(s);
    const ids: WorkIds = {
      mediaId,
      muId: d.muId,
      kind: muKind(s.type),
      titles: [d.title, ...(s.associated ?? []).map((a) => a.title)].slice(0, MAX_TITLES),
    };
    const work = works.find((w) => sameWork(w, ids)) ?? null;
    if (work?.status) return { ...fromWork(work), mu_id: work.muId ?? d.muId };
    return {
      mu_id: d.muId,
      media_id: mediaId ?? work?.mediaId ?? null,
      title: d.title,
      titles: JSON.stringify(ids.titles),
      url: d.url,
      kind: ids.kind,
      genres: d.genres,
      categories: d.categories,
      recommendations: d.recommendations,
      work,
    };
  };

  /** Uma única obra de título igual serve; nenhuma ou mais de uma volta com as opções. */
  const search = async (title: string, fits: (k: Kind | null) => boolean): Promise<number | Choice[]> => {
    const { results } = await ask<{ results: MuSearchHit[] }>('search', { search: title, perpage: 10 });
    const hits = results.filter((h) => fits(muKind(h.record.type)));
    const key = normTitle(title);
    const exact = hits.filter((h) => [h.record.title, h.hit_title].some((t) => t && normTitle(t) === key));
    if (exact.length === 1 && exact[0]) return exact[0].record.series_id;
    return (exact.length ? exact : hits).slice(0, 5).map(({ record: r }) => ({
      muId: r.series_id,
      link: workLink(r.title, [r.url]),
      type: r.type ?? null,
      year: r.year ?? null,
    }));
  };

  return async (i: Item): Promise<Target | Doubt | 'later'> => {
    const known = works.find(
      (w) => (i.mediaId !== undefined && w.mediaId === i.mediaId) || (i.muId !== undefined && w.muId === i.muId),
    );
    const completes = known && !known.status && !known.muId && i.muId;
    if (known && !completes) {
      const t = fromWork(known);
      return known.status ? t : { ...t, media_id: t.media_id ?? i.mediaId ?? null };
    }
    if (!i.mediaId && !i.muId && i.title) {
      const key = normTitle(i.title);
      const same = works.filter((w) => (!i.kind || w.kind === i.kind) && w.titles.some((t) => normTitle(t) === key));
      if (same.length === 1 && same[0]) return fromWork(same[0]);
      if (same.length)
        return { error: `mais de uma obra com esse título: ${same.map((w) => `${w.link} (${w.kind})`).join(', ')}` };
    }
    if (asked >= MAX_LOOKUPS * 2 - 1) return 'later';
    if (i.muId) {
      const t = await bySeries(i.muId, i.mediaId ?? null);
      return known && !t.work?.status ? { ...t, work: known } : t;
    }
    if (i.mediaId) {
      const [rec] = await all<{ title: string; format: string | null }>(
        db,
        'SELECT title, format FROM reading_media_links WHERE other_id = ? AND title IS NOT NULL LIMIT 1',
        i.mediaId,
      );
      if (!rec) return { error: 'mediaId desconhecido: passe o title ou o muId' };
      const novel = rec.format === 'NOVEL';
      const found = await search(rec.title, (k) => (k === 'novel') === novel);
      if (typeof found === 'number') return bySeries(found, i.mediaId);
      return {
        mu_id: null,
        media_id: i.mediaId,
        title: rec.title.slice(0, 200),
        titles: JSON.stringify([rec.title]),
        url: null,
        kind: novel ? 'novel' : null,
        ...EMPTY,
        work: null,
        note: `sem ficha certa no MangaUpdates: não influencia as recomendações até ser ligada (repita com mediaId e muId)${
          found.length ? `; opções: ${found.map((c) => `${c.link} (${c.type}, muId ${c.muId})`).join(', ')}` : ''
        }`,
      };
    }
    const found = await search(i.title ?? '', (k) => !i.kind || k === i.kind);
    if (typeof found === 'number') return bySeries(found, null);
    return found.length
      ? { error: 'qual destas? repita com o muId', candidates: found }
      : { error: 'não achei no MangaUpdates: confira o título' };
  };
};

const ROW_COLS = [
  'id',
  'mu_id',
  'media_id',
  'title',
  'titles',
  'url',
  'kind',
  'answer',
  'situation',
  'reason',
  'genres',
  'categories',
  'recommendations',
  'created_at',
  'updated_at',
] as const;

/** Duas respostas podem se revelar a mesma obra quando o outro id aparece: fica só a que está sendo gravada. */
const dropTwins = (db: D1, rows: AnswerRow[]): Stmt =>
  db
    .prepare(
      `DELETE FROM reading_answers WHERE EXISTS (SELECT 1 FROM json_each(?) j
         WHERE json_extract(j.value, '$.id') <> reading_answers.id
           AND (json_extract(j.value, '$.mu_id') = reading_answers.mu_id
             OR json_extract(j.value, '$.media_id') = reading_answers.media_id))`,
    )
    .bind(JSON.stringify(rows.map(({ id, mu_id, media_id }) => ({ id, mu_id, media_id }))));

/** Num comando só: o D1 limita as consultas por chamada. */
const upsertAnswers = (db: D1, rows: AnswerRow[]): Stmt =>
  db
    .prepare(
      `INSERT INTO reading_answers (${ROW_COLS.join(', ')})
       SELECT ${ROW_COLS.map((c) => `json_extract(value, '$.${c}')`).join(', ')} FROM json_each(?) WHERE true
       ON CONFLICT(id) DO UPDATE SET ${ROW_COLS.filter((c) => c !== 'id' && c !== 'created_at')
         .map((c) => `${c} = excluded.${c}`)
         .join(', ')}`,
    )
    .bind(JSON.stringify(rows));

const state = (r: AnswerState | null) => (r ? { answer: r.answer, situation: r.situation } : null);

const SHOW = ['all', 'later', 'not_interested', 'rated', 'unrated'] as const;

const VALUES =
  'loved = gostou muito, liked = gostou, indifferent = indiferente, hated = odiou, forgot = leu e não lembra, later = ler depois, not_interested = não interessa';

export const answerTools = (fetcher: () => MuFetch, pause: (ms: number) => Promise<void> = sleep): Tool[] => [
  {
    name: 'reading_answer',
    description: `${LINK_RULE} Guarda o que o dono respondeu sobre obras (até 50 por vez), recomendadas ou não, da lista do AniList ou de fora: ${VALUES}; undo apaga a resposta. situation (opcional): reading = está lendo, finished = terminou, stopped = parou; sozinha (ex.: "comecei a ler") tira a obra de ler depois e mantém a avaliação que já houver. reason é o motivo, se ele disser. Só grave o que o dono disse; nunca deduza a avaliação. Identifique a obra por mediaId e muId (vêm de reading_profiles e reading_feedback; na candidata, passe os dois se houver) ou só pelo title, com kind se ele disser: title que não está na lista é procurado no MangaUpdates. Por padrão só simula (apply:false). Com mediaId ou muId, grave direto com apply:true. Só com title, simule antes, mostre ao dono o link achado e grave com o muId ou mediaId devolvido. O que voltar em doubts não foi gravado: mostre as opções com link e pergunte; o que voltar em pending ficou para outra chamada.`,
    schema: z.object({ items: z.array(itemSchema).min(1).max(50), apply: z.boolean().default(false) }),
    readOnly: false,
    run: async (args, { db, now, deviceId }) => {
      const { items, apply } = args as { items: Item[]; apply: boolean };
      const at = new Date(now()).toISOString();
      const works = await loadWorks(db, now());
      const resolve = resolver(db, works, fetcher(), pause);
      const saved: AnswerRow[] = [];
      const removed: string[] = [];
      const done: Record<string, unknown>[] = [];
      const doubts: Record<string, unknown>[] = [];
      const pending: Item[] = [];
      const seen = new Set<string>();
      let stopped: string | null = null;
      for (const i of items) {
        const asked = i.title ?? `${i.mediaId ? `mediaId ${i.mediaId}` : `muId ${i.muId}`}`;
        let t: Target | Doubt | 'later';
        try {
          t = stopped ? 'later' : await resolve(i);
        } catch (e) {
          if (!(e instanceof MuError)) throw e;
          if (e.status === 429 || e.status === 503) {
            stopped = e.message;
            t = 'later';
          } else t = { error: e.message };
        }
        if (t === 'later') {
          pending.push(i);
          continue;
        }
        if ('error' in t) {
          doubts.push({ asked, ...t });
          continue;
        }
        const { work, note, ...ids } = t;
        const old = work?.row ?? null;
        const id = old?.id ?? (ids.media_id ? `al-${ids.media_id}` : `mu-${ids.mu_id}`);
        const link = work?.link ?? workLink(ids.title, [ids.url, ids.media_id ? anilistUrl(ids.media_id) : null]);
        if (seen.has(id)) {
          doubts.push({ asked, error: `obra repetida no pedido: ${link}` });
          continue;
        }
        if (i.answer !== 'undo' && isUnread(i.answer ?? null) && work?.status && work.status !== 'planning') {
          doubts.push({
            asked,
            error: `${link} já foi lida ou começada (${work.status} no AniList): use uma avaliação`,
          });
          continue;
        }
        if (i.answer === 'undo' && !old) {
          doubts.push({ asked, error: `${link} não tem resposta para desfazer` });
          continue;
        }
        seen.add(id);
        const next: AnswerState | null =
          i.answer === 'undo' ? null : nextAnswer(old, { answer: i.answer, situation: i.situation });
        if (next)
          saved.push({
            ...ids,
            id,
            ...next,
            reason: i.reason ?? (next.answer === old?.answer ? (old?.reason ?? null) : null),
            created_at: old?.created_at ?? at,
            updated_at: at,
          });
        else removed.push(id);
        done.push({
          link,
          kind: ids.kind,
          mediaId: ids.media_id,
          muId: ids.mu_id,
          status: work?.status ?? null,
          before: state(old),
          after: next,
          ...(note ? { note } : {}),
        });
      }
      if (apply && done.length) {
        const drop = JSON.stringify(removed);
        await db.batch([
          ...(removed.length
            ? [db.prepare('DELETE FROM reading_answers WHERE id IN (SELECT value FROM json_each(?))').bind(drop)]
            : []),
          ...(saved.length ? [dropTwins(db, saved), upsertAnswers(db, saved)] : []),
          audit(
            db,
            at,
            deviceId,
            'update',
            'reading_answers',
            at,
            null,
            done.map(({ mediaId, muId, before, after }) => ({ mediaId, muId, before, after })),
          ),
        ]);
      }
      return {
        ok: true,
        rule: LINK_RULE,
        dryRun: !apply,
        applied: apply && done.length > 0,
        items: done,
        ...(doubts.length ? { doubts } : {}),
        ...(pending.length ? { pending } : {}),
        ...(stopped ? { stopped } : {}),
      };
    },
  },
  {
    name: 'reading_feedback',
    description: `${LINK_RULE} O que o dono já respondeu sobre as obras (${VALUES}), junto com a lista do AniList. show: later = para ler depois (inclui as "planning" do AniList; origin diz de onde veio), use quando ele pedir algo que já guardou; not_interested; rated = avaliadas; unrated = lidas ainda sem avaliação, das lidas há menos tempo para as mais antigas: para avaliar a lista aos poucos, mostre umas 10 por vez e grave com reading_answer; all = tudo. title procura por parte do título, inclusive os alternativos: use para saber se ele já leu ou já respondeu uma obra. profile e kind filtram. total é a contagem antes do limit.`,
    schema: z.object({
      show: z.enum(SHOW).default('all'),
      title: z.string().trim().min(1).max(200).optional(),
      profile: z.string().max(60).optional(),
      kind: z.enum(KINDS).optional(),
      limit: z.number().int().min(1).max(200).default(30),
    }),
    readOnly: true,
    run: async (args, { db, now }) => {
      const { show, title, profile, kind, limit } = args as {
        show: (typeof SHOW)[number];
        title?: string;
        profile?: string;
        kind?: Kind;
        limit: number;
      };
      const effective = (w: Work): Answer | null => w.answer ?? (w.status === 'planning' ? 'later' : null);
      const shows = (w: Work): boolean => {
        const a = effective(w);
        if (show === 'all') return true;
        if (show === 'unrated') return a === null;
        if (show === 'rated') return a !== null && !isUnread(a);
        return a === show;
      };
      const works = await loadWorks(db, now());
      let items = works.filter((w) => shows(w) && (!kind || w.kind === kind));
      if (title) {
        const key = normTitle(title);
        items = items.filter((w) => w.titles.some((t) => key && normTitle(t).includes(key)));
      }
      if (profile) {
        const p = pickProfile(await loadProfiles(db), profile);
        const have = await loadThemes(db, [...p.anyOf, ...p.twoOf], works);
        items = items.filter((w) => inProfile(p, w.key, have.get(w.key) ?? new Set()));
      }
      return {
        ok: true,
        rule: LINK_RULE,
        total: items.length,
        items: items.slice(0, limit).map((w) => ({
          link: w.link,
          mediaId: w.mediaId,
          muId: w.muId,
          kind: w.kind,
          answer: effective(w),
          origin: w.row && (w.answer || !w.status) ? 'argos' : 'anilist',
          situation: w.row?.situation ?? null,
          reason: w.row?.reason ?? null,
          status: w.status,
          progress: w.progress,
          score: w.score,
          lastReadAt: w.lastReadAt,
        })),
      };
    },
  },
];
