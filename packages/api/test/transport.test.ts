import { afterEach, describe, expect, it, vi } from 'vitest';
import { harness } from './helpers.js';

const live = (h: ReturnType<typeof harness>) =>
  h.d.prepare("INSERT INTO app_meta (key, value) VALUES ('mode', 'live')").run();

afterEach(() => vi.unstubAllGlobals());

describe('unir-net', () => {
  it('importa por dryRun, aplica, substitui e lista', async () => {
    const h = harness();
    live(h);
    const cli = await h.addDevice('cli');
    const app = await h.addDevice('app');
    const records = [
      { id: 'meta', built: '2026-12-01', lines: 1, groups: 0 },
      { id: 'line-100-0', line: '100', trips: { t1: [1, 2] } },
    ];
    const dry = await h.req('/api/import/unir-net', { method: 'POST', token: cli.token, body: { records } });
    expect(((await dry.json()) as { counts: { new: number } }).counts.new).toBe(2);
    expect((await (await h.req('/api/unir-net', { token: app.token })).json()) as unknown).toEqual({
      records: [],
    });
    await h.req('/api/import/unir-net', { method: 'POST', token: cli.token, body: { records, dryRun: false } });
    const again = await h.req('/api/import/unir-net', {
      method: 'POST',
      token: cli.token,
      body: { records: [{ id: 'meta', built: '2026-12-02' }], dryRun: false },
    });
    expect(((await again.json()) as { counts: { replaced: number } }).counts.replaced).toBe(1);
    const got = (await (await h.req('/api/unir-net', { token: app.token })).json()) as {
      records: { id: string; built?: string }[];
    };
    expect(got.records.map((r) => r.id)).toEqual(['line-100-0', 'meta']);
    expect(got.records[1]?.built).toBe('2026-12-02');
  });

  it('grava mesmo em modo espelho (dado público fora do espelho), mas as outras rotas continuam bloqueadas', async () => {
    const h = harness();
    const cli = await h.addDevice('cli');
    const ok = await h.req('/api/import/unir-net', {
      method: 'POST',
      token: cli.token,
      body: { records: [{ id: 'meta', built: '2026-12-05' }], dryRun: false },
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { applied: boolean }).applied).toBe(true);
    const other = await h.req('/api/import/expenses', {
      method: 'POST',
      token: cli.token,
      body: { entries: [], dryRun: false },
    });
    expect(other.status).toBe(409);
  });

  it('rejeita ids repetidos e exige login', async () => {
    const h = harness();
    const cli = await h.addDevice('cli');
    const r = await h.req('/api/import/unir-net', {
      method: 'POST',
      token: cli.token,
      body: { records: [{ id: 'a' }, { id: 'a' }] },
    });
    expect(r.status).toBe(400);
    expect((await h.req('/api/unir-net')).status).toBe(401);
  });
});

describe('proxy STCP', () => {
  it('repassa caminhos permitidos e bloqueia o resto', async () => {
    const h = harness();
    const app = await h.addDevice('app');
    const f = vi.fn(async () => new Response('[{"a":1}]', { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', f);
    const ok = await h.req('/api/stcp/stops/PRC1/realtime', { token: app.token });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe('https://stcp.pt/api/stops/PRC1/realtime');
    const dir = await h.req('/api/stcp/route/200/stops/direction?direction_id=1', { token: app.token });
    expect(dir.status).toBe(200);
    expect(String((f.mock.calls[1] as unknown[])[0])).toBe(
      'https://stcp.pt/api/route/200/stops/direction?direction_id=1',
    );
    expect((await h.req('/api/stcp/route/200/stops/direction?direction_id=7', { token: app.token })).status).toBe(400);
    expect((await h.req('/api/stcp/admin/x', { token: app.token })).status).toBe(404);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('502 se o upstream cai', async () => {
    const h = harness();
    const app = await h.addDevice('app');
    vi.stubGlobal('fetch', async () => {
      throw new Error('x');
    });
    expect((await h.req('/api/stcp/stops/PRC1', { token: app.token })).status).toBe(502);
  });
});
