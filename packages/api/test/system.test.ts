import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

describe('proteções gerais', () => {
  it('recusa Origin diferente com 403 e aceita a mesma origem', async () => {
    const { req, addDevice } = harness();
    const { token } = await addDevice('app');
    expect((await req('/api/me', { token, headers: { origin: 'https://outro.example' } })).status).toBe(403);
    expect((await req('/api/me', { token, headers: { origin: 'http://localhost' } })).status).toBe(200);
    expect((await req('/api/me', { token })).status).toBe(200);
  });

  it('responde sem cache e sem token com 401', async () => {
    const { req, addDevice } = harness();
    const { token } = await addDevice('app');
    expect((await req('/api/me', { token })).headers.get('cache-control')).toBe('no-store');
    expect((await req('/api/me')).status).toBe(401);
    expect((await req('/api/ping')).status).toBe(200);
  });

  it('grava last_seen_at no máximo uma vez por hora', async () => {
    const { req, addDevice, d, advance } = harness();
    const { id, token } = await addDevice('app');
    await req('/api/me', { token });
    const first = d.prepare('SELECT last_seen_at AS s FROM devices WHERE id = ?').get(id)?.s;
    expect(first).toBe('2026-12-04T00:00:00.000Z');
    advance(30 * 60_000);
    await req('/api/me', { token });
    expect(d.prepare('SELECT last_seen_at AS s FROM devices WHERE id = ?').get(id)?.s).toBe(first);
    advance(31 * 60_000);
    await req('/api/me', { token });
    expect(d.prepare('SELECT last_seen_at AS s FROM devices WHERE id = ?').get(id)?.s).not.toBe(first);
  });
});

describe('/api/me e /api/status', () => {
  it('devolve o aparelho atual', async () => {
    const { req, addDevice } = harness();
    const { token } = await addDevice('mcp', 'claude');
    const body = (await (await req('/api/me', { token })).json()) as { device: { name: string; scope: string } };
    expect(body.device).toMatchObject({ name: 'claude', scope: 'mcp' });
  });

  it('status mostra modo, última sincronização e datas de feeds', async () => {
    const { req, addDevice, d } = harness();
    const { token } = await addDevice('app');
    d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'mirror'), ('feed.metro', '2026-12-01')").run();
    d.prepare(
      "INSERT INTO sync_runs (started_at, finished_at, mode) VALUES ('a', '2026-12-03T10:00:00.000Z', 'mirror')",
    ).run();
    const body = (await (await req('/api/status', { token })).json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      mode: 'mirror',
      lastSync: '2026-12-03T10:00:00.000Z',
      meta: { 'feed.metro': '2026-12-01' },
    });
  });
});

describe('/api/export', () => {
  const seed = (d: ReturnType<typeof harness>['d']) => {
    for (const n of [1, 2, 3])
      d.prepare("INSERT INTO prefs (key, value, rev, updated_at) VALUES (?, '{}', 1, 'x')").run(`k${n}`);
  };

  it('só admin e cli; app recebe 403', async () => {
    const { req, addDevice } = harness();
    expect((await req('/api/export', { token: (await addDevice('app')).token })).status).toBe(403);
    expect((await req('/api/export', { token: (await addDevice('mcp')).token })).status).toBe(403);
    expect((await req('/api/export', { token: (await addDevice('cli')).token })).status).toBe(200);
    expect((await req('/api/export', { token: (await addDevice('admin')).token })).status).toBe(200);
  });

  it('lista tabelas sem expor devices, pairing_codes e auth_failures', async () => {
    const { req, addDevice, d } = harness();
    seed(d);
    const { token } = await addDevice('admin');
    const body = (await (await req('/api/export', { token })).json()) as { tables: { name: string; rows: number }[] };
    const names = body.tables.map((t) => t.name);
    expect(names).toContain('prefs');
    expect(names).not.toContain('devices');
    expect(names).not.toContain('pairing_codes');
    expect(names).not.toContain('auth_failures');
    expect(body.tables.find((t) => t.name === 'prefs')?.rows).toBe(3);
  });

  it('pagina por cursor e recusa tabela desconhecida ou privada', async () => {
    const { req, addDevice, d } = harness();
    seed(d);
    const { token } = await addDevice('admin');
    const p1 = (await (await req('/api/export?table=prefs&limit=2', { token })).json()) as {
      items: { key: string }[];
      next: number | null;
    };
    expect(p1.items.map((i) => i.key)).toEqual(['k1', 'k2']);
    expect(p1.next).not.toBeNull();
    const p2 = (await (await req(`/api/export?table=prefs&limit=2&after=${p1.next}`, { token })).json()) as {
      items: { key: string }[];
      next: number | null;
    };
    expect(p2.items.map((i) => i.key)).toEqual(['k3']);
    expect(p2.next).toBeNull();
    expect((await req('/api/export?table=devices', { token })).status).toBe(400);
    expect((await req('/api/export?table=x"%20OR%201', { token })).status).toBe(400);
  });
});
