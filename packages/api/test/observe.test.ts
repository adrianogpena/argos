import { describe, expect, it } from 'vitest';
import { maskPath } from '../src/observe.js';
import { harness, T0 } from './helpers.js';

const rows = (d: ReturnType<typeof harness>['d']) =>
  d.prepare('SELECT device_id, scope, method, path, status FROM write_audit ORDER BY id').all();
const stats = (d: ReturnType<typeof harness>['d']) =>
  d.prepare('SELECT requests, writes, errors4xx, errors5xx FROM daily_stats').all();

describe('auditoria de gravações (M12)', () => {
  it('registra só gravações aceitas, sem corpo nem query, com o aparelho', async () => {
    const { req, addDevice, d } = harness();
    d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    const app = await addDevice('app');
    const ok = await req('/api/car/prices?x=segredo', {
      method: 'POST',
      token: app.token,
      body: { stationId: '9', date: '2026-12-01', priceMilli: 1500 },
    });
    expect(ok.status).toBe(201);
    await req('/api/car/prices', { method: 'POST', token: app.token, body: { stationId: '' } });
    await req('/api/car/prices', { method: 'POST', body: {} });
    await req('/api/status', { token: app.token });
    expect(rows(d)).toEqual([
      { device_id: app.id, scope: 'app', method: 'POST', path: '/api/car/prices', status: 201 },
    ]);
    expect(JSON.stringify(d.prepare('SELECT * FROM write_audit').all())).not.toMatch(/segredo|1500/);
  });

  it('em modo espelho a gravação recusada (409) não entra na auditoria, só no contador de 4xx', async () => {
    const { req, addDevice, d } = harness();
    d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'mirror')").run();
    const app = await addDevice('app');
    const res = await req('/api/car/prices', {
      method: 'POST',
      token: app.token,
      body: { stationId: '9', date: '2026-12-01', priceMilli: 1500 },
    });
    expect(res.status).toBe(409);
    expect(rows(d)).toEqual([]);
    expect(stats(d)).toEqual([{ requests: 1, writes: 0, errors4xx: 1, errors5xx: 0 }]);
  });

  it('GET /api/audit só para admin e pagina do mais novo para o mais antigo', async () => {
    const { req, addDevice, d } = harness();
    d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    const admin = await addDevice('admin');
    const app = await addDevice('app');
    for (const date of ['2026-12-01', '2026-12-02', '2026-12-03'])
      await req('/api/car/prices', {
        method: 'POST',
        token: app.token,
        body: { stationId: '9', date, priceMilli: 1500 },
      });
    expect((await req('/api/audit', { token: app.token })).status).toBe(403);
    const p1 = (await (await req('/api/audit?limit=2', { token: admin.token })).json()) as {
      items: { id: number; path: string }[];
      next: number | null;
    };
    expect(p1.items).toHaveLength(2);
    expect(p1.next).toBe(p1.items[1]?.id);
    const p2 = (await (await req(`/api/audit?limit=2&before=${p1.next}`, { token: admin.token })).json()) as {
      items: unknown[];
      next: number | null;
    };
    expect(p2.items).toHaveLength(1);
    expect(p2.next).toBeNull();
    expect((await req('/api/audit?before=x', { token: admin.token })).status).toBe(400);
  });
});

describe('contadores do dia (M13)', () => {
  it('conta requisições, gravações e erros, e /api/status os devolve com os jobs', async () => {
    const { req, addDevice, d } = harness();
    d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
    d.prepare("INSERT INTO job_runs (job, at, ok, note) VALUES ('backup', 'x', 1, 'fora do dia do backup')").run();
    const app = await addDevice('app');
    await req('/api/ping');
    await req('/api/car/prices', {
      method: 'POST',
      token: app.token,
      body: { stationId: '9', date: '2026-12-01', priceMilli: 1500 },
    });
    await req('/api/car/prices', { method: 'POST', token: app.token, body: {} });
    await req('/api/car/prices', { method: 'POST', token: 'ag2_errado', body: {} });
    const body = (await (await req('/api/status', { token: app.token })).json()) as Record<string, unknown>;
    expect(body.day).toBe(new Date(T0).toISOString().slice(0, 10));
    expect(body.today).toEqual({ requests: 2, writes: 1, errors4xx: 1, errors5xx: 0 });
    expect(body.jobs).toEqual([{ job: 'backup', at: 'x', ok: true, note: 'fora do dia do backup' }]);
  });
});

describe('maskPath', () => {
  it('troca o identificador das rotas com NIF ou chave', () => {
    expect(maskPath('/api/merchants/999999990')).toBe('/api/merchants/:id');
    expect(maskPath('/api/prefs/card.plan')).toBe('/api/prefs/:id');
    expect(maskPath('/api/car/prices')).toBe('/api/car/prices');
  });
});
