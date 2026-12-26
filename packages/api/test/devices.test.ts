import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

const pair = async (h: ReturnType<typeof harness>, token: string, scope: string, name = 'Claude') =>
  h.req('/api/devices/pair', { method: 'POST', token, body: { name, scope } });

describe('pareamento', () => {
  it('admin gera código, o novo aparelho troca por token e o token funciona', async () => {
    const h = harness();
    const admin = await h.addDevice('admin');
    const res = await pair(h, admin.token, 'mcp');
    expect(res.status).toBe(201);
    const { code, expiresAt } = (await res.json()) as { code: string; expiresAt: string };
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(expiresAt).toBe('2026-12-04T00:10:00.000Z');
    expect(h.d.prepare('SELECT count(*) AS n FROM pairing_codes WHERE code_hash = ?').get(code)?.n).toBe(0);

    const red = await h.req('/api/pair/redeem', { method: 'POST', body: { code: code.toLowerCase() } });
    expect(red.status).toBe(201);
    const { token, scope } = (await red.json()) as { token: string; scope: string };
    expect(scope).toBe('mcp');
    expect(token).toMatch(/^ag2_[0-9a-f]{64}$/);
    const me = (await (await h.req('/api/me', { token })).json()) as { device: { name: string } };
    expect(me.device.name).toBe('Claude');
  });

  it('o código vale uma vez só', async () => {
    const h = harness();
    const admin = await h.addDevice('admin');
    const { code } = (await (await pair(h, admin.token, 'cli')).json()) as { code: string };
    expect((await h.req('/api/pair/redeem', { method: 'POST', body: { code } })).status).toBe(201);
    expect((await h.req('/api/pair/redeem', { method: 'POST', body: { code } })).status).toBe(401);
    expect(h.d.prepare("SELECT count(*) AS n FROM devices WHERE scope = 'cli'").get()?.n).toBe(1);
  });

  it('o código expira em 10 minutos', async () => {
    const h = harness();
    const admin = await h.addDevice('admin');
    const { code } = (await (await pair(h, admin.token, 'app')).json()) as { code: string };
    h.advance(10 * 60_000 + 1);
    expect((await h.req('/api/pair/redeem', { method: 'POST', body: { code } })).status).toBe(401);
  });

  it('aparelho app só pareia escopo app; mcp e cli não pareiam', async () => {
    const h = harness();
    const app = await h.addDevice('app');
    expect((await pair(h, app.token, 'app')).status).toBe(201);
    expect((await pair(h, app.token, 'admin')).status).toBe(403);
    expect((await pair(h, (await h.addDevice('mcp')).token, 'app')).status).toBe(403);
  });

  it('escopo reading: só admin pareia; só alcança /mcp e as ferramentas de Leitura liberadas', async () => {
    const h = harness();
    const admin = await h.addDevice('admin');
    expect((await pair(h, (await h.addDevice('app')).token, 'reading')).status).toBe(403);
    const { code } = (await (await pair(h, admin.token, 'reading')).json()) as { code: string };
    const red = await h.req('/api/pair/redeem', { method: 'POST', body: { code } });
    const { token, scope } = (await red.json()) as { token: string; scope: string };
    expect(scope).toBe('reading');
    for (const path of ['/api/me', '/api/status', '/api/expenses', '/api/export', '/api/devices'])
      expect((await h.req(path, { token })).status).toBe(403);
    const rpc = async (method: string, params = {}) =>
      (await (
        await h.req('/mcp', { method: 'POST', token, body: { jsonrpc: '2.0', id: 1, method, params } })
      ).json()) as { result?: { tools?: { name: string }[]; isError?: boolean }; error?: { code: number } };
    expect((await rpc('tools/list')).result?.tools?.map((t) => t.name).sort()).toEqual([
      'reading_answer',
      'reading_detail',
      'reading_feedback',
      'reading_list',
      'reading_profiles',
    ]);
    const ok = await rpc('tools/call', { name: 'reading_profiles', arguments: {} });
    expect(ok.result?.isError).toBeUndefined();
    for (const name of ['health_list', 'bank_months', 'reading_link', 'reading_mu_sync', 'reading_sync'])
      expect((await rpc('tools/call', { name, arguments: {} })).error?.code).toBe(-32602);
  });

  it('valida o corpo do pareamento', async () => {
    const h = harness();
    const admin = await h.addDevice('admin');
    expect((await pair(h, admin.token, 'root')).status).toBe(400);
    expect((await pair(h, admin.token, 'app', '')).status).toBe(400);
  });

  it('a 6ª tentativa errada de resgate do mesmo IP recebe 429 com Retry-After', async () => {
    const h = harness();
    for (let i = 0; i < 5; i++)
      expect((await h.req('/api/pair/redeem', { method: 'POST', body: { code: 'ZZZZZZZZ' } })).status).toBe(401);
    const res = await h.req('/api/pair/redeem', { method: 'POST', body: { code: 'ZZZZZZZZ' } });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(
      (await h.req('/api/pair/redeem', { method: 'POST', body: { code: 'ZZZZZZZZ' }, ip: '9.9.9.9' })).status,
    ).toBe(401);
  });
});

describe('aparelhos', () => {
  it('admin lista sem token_hash; app recebe 403', async () => {
    const h = harness();
    const admin = await h.addDevice('admin');
    const list = (await (await h.req('/api/devices', { token: admin.token })).json()) as {
      items: Record<string, unknown>[];
    };
    expect(list.items).toHaveLength(1);
    expect(Object.keys(list.items[0] as object)).not.toContain('token_hash');
    expect((await h.req('/api/devices', { token: (await h.addDevice('app')).token })).status).toBe(403);
  });

  it('revoga outro aparelho (o token deixa de valer) mas não o atual', async () => {
    const h = harness();
    const admin = await h.addDevice('admin');
    const phone = await h.addDevice('app', 'celular');
    expect((await h.req(`/api/devices/${phone.id}`, { method: 'DELETE', token: admin.token })).status).toBe(200);
    expect((await h.req('/api/me', { token: phone.token })).status).toBe(401);
    expect((await h.req(`/api/devices/${admin.id}`, { method: 'DELETE', token: admin.token })).status).toBe(409);
    expect((await h.req('/api/devices/nao-existe', { method: 'DELETE', token: admin.token })).status).toBe(404);
    expect(
      h.d.prepare("SELECT count(*) AS n FROM audit_log WHERE entity = 'device' AND action = 'delete'").get()?.n,
    ).toBe(1);
  });
});
