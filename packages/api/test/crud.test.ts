import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

type H = ReturnType<typeof harness>;
const live = (h: H) => h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();
const fuel = { date: '2026-12-01', odometerKm: 1000, liters: 40.5, totalCents: 6000, full: true };

describe('gravação de Carro, Saúde, preferências e comerciantes', () => {
  it('modo espelho: 409 mirror_readonly; mcp não grava', async () => {
    const h = harness();
    const app = await h.addDevice('app');
    const mcp = await h.addDevice('mcp');
    const r = await h.req('/api/car/fuel', { method: 'POST', token: app.token, body: fuel });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('mirror_readonly');
    live(h);
    expect((await h.req('/api/car/fuel', { method: 'POST', token: mcp.token, body: fuel })).status).toBe(403);
  });

  it('abastecimento: cria, edita com rev, apaga com rev', async () => {
    const h = harness();
    live(h);
    const { token } = await h.addDevice('app');
    const c = await h.req('/api/car/fuel', { method: 'POST', token, body: fuel });
    expect(c.status).toBe(201);
    const { id } = (await c.json()) as { id: string };
    expect((await h.req('/api/car/fuel', { method: 'POST', token, body: { ...fuel, liters: 0 } })).status).toBe(400);
    const p = await h.req(`/api/car/fuel/${id}`, {
      method: 'PATCH',
      token,
      body: { rev: 1, full: false, station: 'Posto Exemplo' },
    });
    expect(await p.json()).toMatchObject({ ok: true, rev: 2 });
    expect(h.d.prepare('SELECT "full", station, liters, rev FROM car_fuel WHERE id = ?').get(id)).toMatchObject({
      full: 0,
      station: 'Posto Exemplo',
      liters: 40.5,
      rev: 2,
    });
    expect((await h.req(`/api/car/fuel/${id}`, { method: 'PATCH', token, body: { rev: 1, note: 'x' } })).status).toBe(
      409,
    );
    expect((await h.req(`/api/car/fuel/${id}?rev=1`, { method: 'DELETE', token })).status).toBe(409);
    expect((await h.req(`/api/car/fuel/${id}?rev=2`, { method: 'DELETE', token })).status).toBe(200);
    expect(h.d.prepare('SELECT count(*) AS n FROM car_fuel').get()).toEqual({ n: 0 });
    expect(h.d.prepare("SELECT count(*) AS n FROM audit_log WHERE entity = 'car_fuel'").get()).toEqual({ n: 3 });
  });

  it('manutenção e estado do carro', async () => {
    const h = harness();
    live(h);
    const { token } = await h.addDevice('app');
    expect(
      (
        await h.req('/api/car/service', {
          method: 'POST',
          token,
          body: { date: '2026-12-01', kind: 'Óleo', nextKm: 20000 },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await h.req('/api/car/status', {
          method: 'POST',
          token,
          body: { date: '2026-12-01', odometerKm: 1200, fuelLevelPct: 50 },
        })
      ).status,
    ).toBe(201);
    expect(
      (await h.req('/api/car/status', { method: 'POST', token, body: { date: '2026-13-01', odometerKm: 1 } })).status,
    ).toBe(400);
  });

  it('membros e medidas de saúde; medida repetida substitui', async () => {
    const h = harness();
    live(h);
    const { token } = await h.addDevice('app');
    const m = await h.req('/api/health/members', {
      method: 'POST',
      token,
      body: { name: 'Fulano Exemplo', kind: 'human' },
    });
    const { id } = (await m.json()) as { id: string };
    const meas = { memberId: id, metric: 'weight', value: 70, date: '2026-12-01' };
    expect((await h.req('/api/health/measures', { method: 'POST', token, body: meas })).status).toBe(201);
    expect((await h.req('/api/health/measures', { method: 'POST', token, body: { ...meas, value: 71 } })).status).toBe(
      201,
    );
    expect(h.d.prepare('SELECT value FROM health_measures').all()).toEqual([{ value: 71 }]);
    expect(
      (await h.req('/api/health/measures', { method: 'POST', token, body: { ...meas, memberId: 'nao-existe' } }))
        .status,
    ).toBe(404);
    const row = h.d.prepare('SELECT id FROM health_measures').get() as { id: string };
    expect((await h.req(`/api/health/measures/${row.id}`, { method: 'DELETE', token })).status).toBe(200);
  });

  it('apagar o membro apaga medidas, exames e resultados (cascata)', async () => {
    const h = harness();
    live(h);
    const { token } = await h.addDevice('app');
    const { id } = (await (
      await h.req('/api/health/members', { method: 'POST', token, body: { name: 'Fulano Exemplo', kind: 'human' } })
    ).json()) as { id: string };
    await h.req('/api/health/measures', {
      method: 'POST',
      token,
      body: { memberId: id, metric: 'weight', value: 70, date: '2026-12-01' },
    });
    h.d
      .prepare("INSERT INTO health_exams (id, member_id, date, updated_at) VALUES ('e1', ?, '2026-11-01', 'x')")
      .run(id);
    h.d
      .prepare(
        "INSERT INTO health_results (id, exam_id, member_id, test, date, value) VALUES ('r1', 'e1', ?, 'hba1c', '2026-11-01', 5.4)",
      )
      .run(id);
    expect((await h.req(`/api/health/members/${id}?rev=9`, { method: 'DELETE', token })).status).toBe(409);
    expect((await h.req(`/api/health/members/${id}?rev=1`, { method: 'DELETE', token })).status).toBe(200);
    for (const t of ['health_members', 'health_measures', 'health_exams', 'health_results'])
      expect(h.d.prepare(`SELECT count(*) AS n FROM ${t}`).get()).toEqual({ n: 0 });
  });

  it('preferências com rev e chave fechada', async () => {
    const h = harness();
    live(h);
    const { token } = await h.addDevice('app');
    expect(((await (await h.req('/api/prefs/card.plan', { token })).json()) as { rev: number }).rev).toBe(0);
    expect(
      (await h.req('/api/prefs/card.plan', { method: 'PUT', token, body: { rev: 0, value: { mode: 'x' } } })).status,
    ).toBe(200);
    expect(
      (await h.req('/api/prefs/card.plan', { method: 'PUT', token, body: { rev: 0, value: { mode: 'y' } } })).status,
    ).toBe(409);
    expect(await (await h.req('/api/prefs/card.plan', { token })).json()).toMatchObject({
      value: { mode: 'x' },
      rev: 1,
    });
    expect((await h.req('/api/prefs/outra', { method: 'PUT', token, body: { rev: 0, value: {} } })).status).toBe(404);
  });

  it('comerciantes: upsert por NIF e apaga', async () => {
    const h = harness();
    live(h);
    const { token } = await h.addDevice('app');
    expect(
      (await h.req('/api/merchants/123456789', { method: 'PUT', token, body: { name: 'Loja Exemplo' } })).status,
    ).toBe(200);
    expect(
      (
        await h.req('/api/merchants/123456789', {
          method: 'PUT',
          token,
          body: { name: 'Loja Nova', category: 'Mercado' },
        })
      ).status,
    ).toBe(200);
    expect(h.d.prepare('SELECT name, category FROM merchants').all()).toEqual([
      { name: 'Loja Nova', category: 'Mercado' },
    ]);
    expect((await h.req('/api/merchants/12', { method: 'PUT', token, body: {} })).status).toBe(400);
    expect((await h.req('/api/merchants/123456789', { method: 'DELETE', token })).status).toBe(200);
    expect((await h.req('/api/people/123456789', { method: 'DELETE', token })).status).toBe(404);
  });

  it('preço do combustível por posto e dia', async () => {
    const h = harness();
    live(h);
    const { token } = await h.addDevice('app');
    const body = { stationId: 'p1', date: '2026-12-01', priceMilli: 1659 };
    expect((await h.req('/api/car/prices', { method: 'POST', token, body })).status).toBe(201);
    expect(
      (await h.req('/api/car/prices', { method: 'POST', token, body: { ...body, priceMilli: 1700 } })).status,
    ).toBe(201);
    expect(h.d.prepare('SELECT price_milli FROM car_prices').all()).toEqual([{ price_milli: 1700 }]);
  });
});
