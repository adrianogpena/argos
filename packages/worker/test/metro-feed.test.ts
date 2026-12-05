import { describe, expect, it, vi } from 'vitest';
import { d1, sqlite } from '../../api/test/d1.js';
import { daysLeft, metroFeedJob, noticeFor, parseFeedEnd } from '../src/metro-feed.js';
import { failures, type Job, runJobs, type WorkerEnv } from '../src/scheduled.js';

const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);
const net = (end: string) => ({ ok: true, status: 200, json: async () => ({ feed: { start: '20260101', end } }) });

describe('feed.end', () => {
  it('lê o fim do feed e rejeita formato inválido', () => {
    expect(parseFeedEnd({ feed: { end: '20261231' } })).toBe('20261231');
    expect(parseFeedEnd({ feed: { end: '2026-12-31' } })).toBeNull();
    expect(parseFeedEnd({})).toBeNull();
    expect(parseFeedEnd(null)).toBeNull();
  });

  it('conta dias de calendário em UTC', () => {
    expect(daysLeft('20261205', NOW)).toBe(0);
    expect(daysLeft('20261231', NOW)).toBe(26);
    expect(daysLeft('20261204', NOW)).toBe(-1);
  });

  it('avisa a partir de 30 dias; antes disso não há aviso', () => {
    expect(noticeFor('20270105', NOW)).toBeNull();
    expect(noticeFor('20270104', NOW)).toMatchObject({ level: 'soon', daysLeft: 30 });
    expect(noticeFor('20261204', NOW)).toMatchObject({ level: 'expired', daysLeft: -1 });
  });
});

describe('job metro-feed', () => {
  const setup = (end: string) => {
    const db = sqlite();
    const env: WorkerEnv = { DB: d1(db), SITE_URL: 'https://site.example/' };
    const fetchFn = vi.fn(async () => net(end)) as unknown as typeof fetch;
    const notify = vi.fn(async () => {});
    const run = () => metroFeedJob(notify).run({ env, now: NOW, fetch: fetchFn });
    const row = () =>
      db.prepare("SELECT value FROM notices WHERE key = 'metro-feed'").get() as { value: string } | undefined;
    return { run, row, notify, fetchFn, env };
  };

  it('grava o aviso, chama o gancho uma vez e remove quando o feed é renovado', async () => {
    const s = setup('20261231');
    await s.run();
    expect(JSON.parse(s.row()?.value ?? '{}')).toMatchObject({ level: 'soon', end: '20261231', daysLeft: 26 });
    expect(s.fetchFn).toHaveBeenCalledWith('https://site.example/gtfs/metro/net.json');
    await s.run();
    expect(s.notify).toHaveBeenCalledTimes(1);

    const renewed = setup('20271231');
    await renewed.run();
    expect(renewed.row()).toBeUndefined();
    expect(renewed.notify).not.toHaveBeenCalled();
  });

  it('falha sem SITE_URL, com HTTP de erro e com feed ilegível', async () => {
    const s = setup('20261231');
    await expect(metroFeedJob().run({ env: { DB: s.env.DB }, now: NOW, fetch })).rejects.toThrow('SITE_URL');
    const bad = (async () => ({ ok: false, status: 404 })) as unknown as typeof fetch;
    await expect(metroFeedJob().run({ env: s.env, now: NOW, fetch: bad })).rejects.toThrow('HTTP 404');
    const junk = (async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch;
    await expect(metroFeedJob().run({ env: s.env, now: NOW, fetch: junk })).rejects.toThrow('feed.end');
  });
});

describe('despachador', () => {
  it('roda todos os jobs mesmo se um falhar e relata os que falharam', async () => {
    const seen: string[] = [];
    const jobs: Job[] = [
      { name: 'a', run: async () => void seen.push('a') },
      {
        name: 'b',
        run: async () => {
          throw new Error('quebrou');
        },
      },
      { name: 'c', run: async () => void seen.push('c') },
    ];
    const out = await runJobs(jobs, { env: { DB: sqlite() as never }, now: NOW, fetch });
    expect(seen).toEqual(['a', 'c']);
    expect(failures(out)).toEqual([{ name: 'b', ok: false, error: 'quebrou' }]);
  });
});
