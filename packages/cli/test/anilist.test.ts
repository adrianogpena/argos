import { describe, expect, it, vi } from 'vitest';
import { harness } from '../../api/test/helpers.js';
import { type AniFetch, updateReading } from '../src/anilist.js';
import type { Send } from '../src/device.js';

const T = Date.UTC(2026, 10, 1) / 1000;
const DAY = 86_400;

const entry = (id: number, updatedAt: number, progress = 1) => ({
  status: 'CURRENT',
  progress,
  updatedAt,
  media: { id, format: 'MANGA', countryOfOrigin: 'JP', title: { romaji: `Obra ${id}` }, genres: [], tags: [] },
});
const activity = (id: number, createdAt: number, progress: string) => ({
  id,
  status: 'read chapter',
  progress,
  createdAt,
  media: { id: 1 },
});

const setup = async () => {
  const h = harness();
  const { token } = await h.addDevice('cli');
  const send: Send = (method, path, init) =>
    h.req(path, {
      method,
      ...(init?.token ? { token: init.token } : {}),
      ...(init?.body === undefined ? {} : { body: init.body }),
    });
  const site = {
    favourites: [] as number[],
    entries: [entry(1, T), entry(2, T - DAY), entry(3, T - 2 * DAY)],
    activities: [activity(10, T, '1')],
  };
  const page = <X>(xs: X[], p: number, size: number) => ({
    pageInfo: { hasNextPage: p * size < xs.length },
    items: xs.slice((p - 1) * size, p * size),
  });
  const fetch = vi.fn<AniFetch>(async (_url, init) => {
    const { query, variables: v } = JSON.parse(init.body);
    let data: unknown;
    if (query.includes('favourites{manga'))
      data = {
        User: {
          id: 7,
          favourites: { manga: { pageInfo: { hasNextPage: false }, nodes: site.favourites.map((id) => ({ id })) } },
        },
      };
    else if (query.includes('mediaId_in'))
      data = { Page: { mediaList: site.entries.filter((e) => v.m.includes(e.media.id)) } };
    else if (query.includes('mediaList')) {
      const p = page(
        [...site.entries].sort((a, b) => b.updatedAt - a.updatedAt),
        v.p,
        2,
      );
      data = { Page: { pageInfo: p.pageInfo, mediaList: p.items } };
    } else {
      const p = page(
        site.activities.filter((a) => a.createdAt > v.s),
        v.p,
        50,
      );
      data = { Page: { pageInfo: p.pageInfo, activities: p.items } };
    }
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data }) };
  });
  const pause = vi.fn(async () => {});
  const run = (more: object = {}) =>
    updateReading(send, token, { user: 'ficticio', fetch, pause, apply: true, ...more });
  return { h, site, fetch, pause, run };
};

describe('argos reading update', () => {
  it('a primeira vez traz tudo; depois só o que mudou, parando na página já conhecida', async () => {
    const s = await setup();
    const first = await s.run();
    expect(first.entries?.counts).toMatchObject({ new: 3 });
    expect(first.entries?.counts).not.toHaveProperty('missing');
    expect(first.activities?.counts).toMatchObject({ new: 1 });

    s.site.entries = [entry(1, T), entry(2, T - DAY), entry(3, T + DAY, 9)];
    s.site.activities = [activity(11, T + DAY, '9'), { ...activity(10, T, '1 - 3') }];
    const next = await s.run();
    expect(next.requests).toBe(4);
    expect(next.entries?.counts).toMatchObject({ received: 2, updated: 1, unchanged: 1 });
    expect(next.activities?.counts).toMatchObject({ new: 1, updated: 1 });
    expect((await s.run()).entries?.counts).toMatchObject({ new: 0, updated: 0 });
  });

  it('simula sem mover o cursor; favorito novo numa obra antiga também entra', async () => {
    const s = await setup();
    expect((await s.run({ apply: false })).entries?.applied).toBe(false);
    expect((await s.run()).cursor.entryAt).toBeNull();
    s.site.favourites = [3, 99];
    expect((await s.run()).entries?.counts).toMatchObject({ received: 2, updated: 1 });
    expect(s.h.d.prepare('SELECT source_id FROM reading_items WHERE favourite = 1').all()).toEqual([
      { source_id: '3' },
    ]);
    expect((await s.run({ since: '2026-01-01' })).entries?.counts).toMatchObject({ received: 3 });
  });

  it('espera no 429 e tenta de novo', async () => {
    const s = await setup();
    s.fetch.mockResolvedValueOnce({ ok: false, status: 429, headers: { get: () => '5' }, json: async () => ({}) });
    expect((await s.run()).entries?.counts).toMatchObject({ new: 3 });
    expect(s.pause).toHaveBeenCalledWith(5000);
  });
});
