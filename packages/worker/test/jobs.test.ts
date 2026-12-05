import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { d1, sqlite } from '../../api/test/d1.js';
import { BACKUP_KEEP, backupJob } from '../src/backup.js';
import { dieselPriceJob, favoriteStation } from '../src/diesel-price.js';
import { retentionJob } from '../src/retention.js';
import { type BackupBucket, recordRuns, runJobs, type WorkerEnv } from '../src/scheduled.js';

const SUNDAY = Date.UTC(2026, 11, 6, 6, 30);
const MONDAY = Date.UTC(2026, 11, 7, 6, 30);

const station = (price: string, updated = '2026-12-04 09:10') => ({
  ok: true,
  status: 200,
  json: async () => ({
    resultado: {
      Nome: 'Posto Exemplo',
      Combustiveis: [{ TipoCombustivel: 'Gasóleo simples', Preco: price, DataAtualizacao: updated }],
    },
  }),
});

describe('job diesel-price', () => {
  const setup = (fav: unknown, reply: unknown = station('1,589 €/litro')) => {
    const db = sqlite();
    if (fav !== undefined)
      db.prepare("INSERT INTO prefs (key, value, rev, updated_at) VALUES ('car.favorite', ?, 1, 'x')").run(
        JSON.stringify(fav),
      );
    const env: WorkerEnv = { DB: d1(db) };
    const fetchFn = vi.fn(async () => reply) as unknown as typeof fetch;
    const run = () => dieselPriceJob().run({ env, now: SUNDAY, fetch: fetchFn });
    const rows = () => db.prepare('SELECT station_id, date, price_milli, source FROM car_prices').all();
    return { run, rows, fetchFn };
  };

  it('lê o id do favorito e rejeita lixo', () => {
    expect(favoriteStation('{"stationId":123,"name":"X"}')).toBe(123);
    expect(favoriteStation('{"stationId":"abc"}')).toBeNull();
    expect(favoriteStation('não é json')).toBeNull();
    expect(favoriteStation(undefined)).toBeNull();
  });

  it('grava o preço em milésimos, uma vez por data, e chama a DGEG uma vez por execução', async () => {
    const s = setup({ stationId: 4242, name: 'Posto Exemplo' });
    expect(await s.run()).toBe('gravado 2026-12-04');
    expect(await s.run()).toBe('já registrado 2026-12-04');
    expect(s.rows()).toEqual([{ station_id: '4242', date: '2026-12-04', price_milli: 1589, source: 'cron' }]);
    expect(s.fetchFn).toHaveBeenCalledTimes(2);
    expect((s.fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toContain('GetDadosPosto?id=4242');
  });

  it('sem posto favorito pula sem chamar a DGEG e sem erro', async () => {
    const s = setup(undefined);
    expect(await s.run()).toBe('sem posto favorito');
    expect(s.fetchFn).not.toHaveBeenCalled();
    expect(s.rows()).toEqual([]);
  });

  it('falha com HTTP de erro ou sem preço de gasóleo', async () => {
    await expect(setup({ stationId: 1 }, { ok: false, status: 503 }).run()).rejects.toThrow('HTTP 503');
    await expect(setup({ stationId: 1 }, { ok: true, status: 200, json: async () => ({}) }).run()).rejects.toThrow(
      'sem preço',
    );
  });
});

describe('job backup', () => {
  const bucket = (existing: string[] = []) => {
    const store = new Map<string, ArrayBuffer>(existing.map((k) => [k, new ArrayBuffer(1)]));
    const b: BackupBucket = {
      put: async (k, v) => void store.set(k, v),
      list: async ({ prefix }) => ({
        objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })),
        truncated: false,
      }),
      delete: async (keys) => {
        for (const k of keys) store.delete(k);
      },
    };
    return { b, store };
  };

  it('exporta as tabelas (sem as privadas) em gzip, na chave da data, e mantém só as 8 últimas', async () => {
    const db = sqlite();
    db.prepare("INSERT INTO prefs (key, value, rev, updated_at) VALUES ('k', '{\"a\":1}', 1, 'x')").run();
    db.prepare(
      "INSERT INTO devices (id, name, scope, token_hash, created_at) VALUES ('d', 'n', 'admin', 'HASH-FICTICIO', 'x')",
    ).run();
    for (let i = 0; i < 1500; i++)
      db.prepare(
        "INSERT INTO car_prices (station_id, date, price_milli, seen_at, source) VALUES ('1', ?, 1500, 'x', 'app')",
      ).run(`d${i}`);
    const old = Array.from({ length: 9 }, (_, i) => `backup/2026-10-0${i + 1}.json.gz`);
    const { b, store } = bucket(old);
    const note = await backupJob().run({ env: { DB: d1(db), BACKUP: b }, now: SUNDAY, fetch });
    expect(note).toContain('backup/2026-12-06.json.gz');
    const keys = [...store.keys()].sort();
    expect(keys).toHaveLength(BACKUP_KEEP);
    expect(keys.at(-1)).toBe('backup/2026-12-06.json.gz');
    expect(keys).not.toContain('backup/2026-10-01.json.gz');
    const text = gunzipSync(Buffer.from(store.get('backup/2026-12-06.json.gz') as ArrayBuffer)).toString();
    const dump = JSON.parse(text) as Record<string, unknown[]>;
    expect(dump.prefs).toEqual([{ key: 'k', value: '{"a":1}', rev: 1, updated_at: 'x' }]);
    expect(dump.car_prices).toHaveLength(1500);
    expect(dump.devices).toBeUndefined();
    expect(text).not.toContain('HASH-FICTICIO');
  });

  it('pula fora do domingo e sem o binding R2', async () => {
    const db = sqlite();
    const { b, store } = bucket();
    expect(await backupJob().run({ env: { DB: d1(db), BACKUP: b }, now: MONDAY, fetch })).toBe('fora do dia do backup');
    expect(await backupJob().run({ env: { DB: d1(db) }, now: SUNDAY, fetch })).toBe('sem R2 (binding BACKUP)');
    expect(store.size).toBe(0);
  });
});

describe('retenção, job_runs', () => {
  it('apaga auditoria e contadores com mais de 90 dias', async () => {
    const db = sqlite();
    const ins = db.prepare("INSERT INTO write_audit (at, method, path, status) VALUES (?, 'POST', '/api/x', 201)");
    ins.run('2026-08-01T00:00:00.000Z');
    ins.run('2026-12-01T00:00:00.000Z');
    db.prepare('INSERT INTO daily_stats (day) VALUES (?)').run('2026-08-01');
    db.prepare('INSERT INTO daily_stats (day) VALUES (?)').run('2026-12-01');
    await retentionJob().run({ env: { DB: d1(db) }, now: SUNDAY, fetch });
    expect(db.prepare('SELECT count(*) AS n FROM write_audit').get()).toEqual({ n: 1 });
    expect(db.prepare('SELECT day FROM daily_stats').all()).toEqual([{ day: '2026-12-01' }]);
  });

  it('grava o resultado de cada job e sobrescreve na execução seguinte', async () => {
    const db = sqlite();
    const ok = { name: 'a', run: async () => 'nota' };
    const bad = {
      name: 'b',
      run: async () => {
        throw new Error('quebrou');
      },
    };
    const env = { DB: d1(db) };
    await recordRuns(env.DB, await runJobs([ok, bad], { env, now: SUNDAY, fetch }), SUNDAY);
    await recordRuns(env.DB, await runJobs([ok], { env, now: MONDAY, fetch }), MONDAY);
    expect(db.prepare('SELECT job, ok, note, at FROM job_runs ORDER BY job').all()).toEqual([
      { job: 'a', ok: 1, note: 'nota', at: new Date(MONDAY).toISOString() },
      { job: 'b', ok: 0, note: 'quebrou', at: new Date(SUNDAY).toISOString() },
    ]);
  });
});
