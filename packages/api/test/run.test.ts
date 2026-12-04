import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { V1Record } from '../../migrate/src/engine.js';
import { parityMarkdown, runParity, runSync, type V2Client } from '../../migrate/src/run.js';
import { SAMPLES } from '../../migrate/test/samples.js';
import { createApp } from '../src/app.js';
import { d1, sqlite } from './d1.js';

const TOKEN = 'ag2_token-ficticio-admin';

const setup = () => {
  const d = sqlite();
  d.prepare('INSERT INTO devices (id,name,scope,token_hash,created_at) VALUES (?,?,?,?,?)').run(
    'a',
    'cli',
    'admin',
    createHash('sha256').update(TOKEN).digest('hex'),
    '2026-12-04T00:00:00.000Z',
  );
  const app = createApp();
  const env = { DB: d1(d) };
  const h = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
  const v2: V2Client = {
    hashes: async (c) =>
      (
        (await (
          await app.request(`/api/mirror/hashes?collection=${encodeURIComponent(c)}`, { headers: h }, env)
        ).json()) as { items: { legacyId: string; srcHash: string }[] }
      ).items,
    batch: async (b) => {
      const r = await app.request('/api/mirror/batch', { method: 'POST', headers: h, body: JSON.stringify(b) }, env);
      if (!r.ok) throw new Error(`batch ${b.collection}: ${r.status}`);
    },
  };
  return { d, v2 };
};
const data = () => structuredClone(SAMPLES) as Record<string, V1Record[]>;

describe('runSync / runParity', () => {
  it('dry-run plans without writing; apply writes; a second apply sends nothing', async () => {
    const { d, v2 } = setup();
    const dry = await runSync(data(), v2, { apply: false });
    expect(dry.applied).toBe(false);
    expect(dry.batches).toBeGreaterThan(0);
    expect((d.prepare('SELECT count(*) n FROM legacy_mirror').get() as { n: number }).n).toBe(0);
    const seen: string[] = [];
    const ap = await runSync(data(), v2, { apply: true, onBatch: (b) => seen.push(b.collection) });
    expect(seen[0]).toBe('$categories');
    expect(ap.summary.expenses).toMatchObject({ insert: 3, update: 0 });
    const again = await runSync(data(), v2, { apply: true });
    expect(again.batches).toBe(0);
  });

  it('only limits the batches sent and a later full sync completes the rest', async () => {
    const { d, v2 } = setup();
    const seen: string[] = [];
    await runSync(data(), v2, {
      apply: true,
      only: ['$categories', 'expenses'],
      onBatch: (b) => seen.push(b.collection),
    });
    expect(new Set(seen)).toEqual(new Set(['$categories', 'expenses']));
    const rest = await runSync(data(), v2, { apply: true });
    expect(rest.batches).toBeGreaterThan(0);
    expect((await runSync(data(), v2, { apply: true })).batches).toBe(0);
    expect((d.prepare('SELECT count(*) n FROM expenses').get() as { n: number }).n).toBeGreaterThan(0);
  });

  it('refuses to apply over the daily write budget', async () => {
    const { v2 } = setup();
    const big = data();
    big['bank-lines'] = Array.from({ length: 25000 }, (_, i) => ({
      id: `b${i}`,
      account: 'c',
      date: '2026-03-01',
      desc: 'x',
      amount: -1,
      stmt: '2026-03',
    }));
    await expect(runSync(big, v2, { apply: true })).rejects.toThrow(/limite/);
  });

  it('parity is green after sync, and detects missing, extra and divergent records', async () => {
    const { d, v2 } = setup();
    await runSync(data(), v2, { apply: true });
    expect((await runParity(data(), v2)).green).toBe(true);

    d.prepare("DELETE FROM legacy_mirror WHERE collection='income'").run();
    d.prepare("INSERT INTO legacy_mirror VALUES ('income','fantasma','income','fantasma','h',NULL,'x')").run();
    d.prepare("UPDATE legacy_mirror SET src_hash='z' WHERE collection='car-fuel'").run();
    const rep = await runParity(data(), v2);
    expect(rep.green).toBe(false);
    const by = Object.fromEntries(rep.rows.map((r) => [r.collection, r]));
    expect(by.income).toMatchObject({ missing: ['ib1'], extra: ['fantasma'] });
    expect(by['car-fuel']?.divergent).toEqual(['f1']);
    const md = parityMarkdown(rep, '2026-12-04');
    expect(md).toContain('NÃO VERDE');
    expect(md).toContain('fantasma');
  });

  it('parity is not green when the transform reports issues, and the report lists only field names', async () => {
    const { v2 } = setup();
    const d2 = data();
    (d2.income as V1Record[])[0] = { ...(d2.income as V1Record[])[0], segredo: 'valor-sensivel' } as V1Record;
    await runSync(d2, v2, { apply: true });
    const rep = await runParity(d2, v2);
    expect(rep.green).toBe(false);
    expect(rep.unmappedFields.income).toEqual(['segredo']);
    expect(parityMarkdown(rep, 'x')).not.toContain('valor-sensivel');
  });
});
