import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { srcHash, type V1Record } from '../../migrate/src/engine.js';
import { type Batch, buildSync, planBatches } from '../../migrate/src/sync.js';
import { SAMPLES } from '../../migrate/test/samples.js';
import { createApp } from '../src/app.js';
import { d1, sqlite } from './d1.js';

const TOKEN = 'ag2_token-ficticio-admin';
const APP_TOKEN = 'ag2_token-ficticio-app';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const setup = () => {
  const d = sqlite();
  const at = '2026-12-04T00:00:00.000Z';
  d.prepare('INSERT INTO devices (id,name,scope,token_hash,created_at) VALUES (?,?,?,?,?)').run(
    'a',
    'cli',
    'admin',
    sha(TOKEN),
    at,
  );
  d.prepare('INSERT INTO devices (id,name,scope,token_hash,created_at) VALUES (?,?,?,?,?)').run(
    'p',
    'app',
    'app',
    sha(APP_TOKEN),
    at,
  );
  const app = createApp(() => Date.parse(at));
  const env = { DB: d1(d) };
  const call = (path: string, init: RequestInit = {}, token: string | null = TOKEN, ip = '1.1.1.1') =>
    app.request(
      path,
      {
        ...init,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          'cf-connecting-ip': ip,
          ...(init.headers ?? {}),
        },
      },
      env,
    );
  const send = async (b: Batch) => call('/api/mirror/batch', { method: 'POST', body: JSON.stringify(b) });
  const mirrorOf = (d2: DatabaseSync) => {
    const out: Record<string, { legacyId: string; srcHash: string }[]> = {};
    for (const r of d2.prepare('SELECT collection c, legacy_id l, src_hash h FROM legacy_mirror').all() as {
      c: string;
      l: string;
      h: string;
    }[]) {
      const list = out[r.c] ?? [];
      list.push({ legacyId: r.l, srcHash: r.h });
      out[r.c] = list;
    }
    return out;
  };
  return { d, call, send, mirrorOf };
};

const data = (): Record<string, V1Record[]> => structuredClone(SAMPLES) as Record<string, V1Record[]>;

describe('auth', () => {
  it('ping is open; 401 without token; 403 for a non-admin device on mirror', async () => {
    const { call } = setup();
    expect((await call('/api/ping', {}, null)).status).toBe(200);
    expect((await call('/api/mirror/hashes?collection=x', {}, null)).status).toBe(401);
    expect((await call('/api/mirror/hashes?collection=x', {}, APP_TOKEN)).status).toBe(403);
  });
  it('blocks the IP after 8 wrong tokens with 429', async () => {
    const { call } = setup();
    for (let i = 0; i < 8; i++)
      expect((await call('/api/mirror/hashes?collection=x', {}, 'errado', '9.9.9.9')).status).toBe(401);
    expect((await call('/api/mirror/hashes?collection=x', {}, TOKEN, '9.9.9.9')).status).toBe(429);
    expect((await call('/api/mirror/hashes?collection=x', {}, TOKEN, '8.8.8.8')).status).toBe(200);
  });
});

describe('mirror batch', () => {
  it('rejects bad payloads, unknown tables, foreign link owners and non-mirror mode', async () => {
    const { call, send, d } = setup();
    expect((await call('/api/mirror/batch', { method: 'POST', body: 'x' })).status).toBe(400);
    const h = 'a'.repeat(64);
    const bad = await send({
      collection: 'c',
      remove: [],
      upsert: [{ legacyId: '1', srcHash: h, rows: [{ table: 'devices', row: { id: 'x' } }] }],
    } as unknown as Batch);
    expect(bad.status).toBe(400);
    const link = await send({
      collection: 'c',
      remove: [],
      upsert: [
        {
          legacyId: '1',
          srcHash: h,
          rows: [
            { table: 'merchants', row: { nif: '123456789', updated_at: 'x' } },
            { table: 'links', row: { created_by: 'outro' } },
          ],
        },
      ],
    } as unknown as Batch);
    expect(link.status).toBe(400);
    expect((d.prepare('SELECT count(*) n FROM merchants').get() as { n: number }).n).toBe(0);
    d.prepare("INSERT INTO app_meta VALUES ('mode','live')").run();
    expect((await send({ collection: 'c', upsert: [], remove: [] })).status).toBe(409);
  });

  it('syncs the whole fictitious export, is idempotent, and parity of hashes holds', async () => {
    const { d, send, mirrorOf } = setup();
    const built = buildSync(data());
    expect(built.issues).toEqual([]);
    const first = planBatches(built, {});
    for (const b of first.batches) expect((await send(b)).status, b.collection).toBe(200);
    expect((d.prepare('SELECT count(*) n FROM expenses').get() as { n: number }).n).toBe(3);
    expect((d.prepare('SELECT count(*) n FROM fiscal_docs').get() as { n: number }).n).toBe(2);
    expect((d.prepare('SELECT count(*) n FROM links').get() as { n: number }).n).toBeGreaterThan(0);
    expect(planBatches(built, mirrorOf(d)).batches).toEqual([]);
  });

  it('updates a changed record, removes a deleted one, keeps children on update', async () => {
    const { d, send, mirrorOf } = setup();
    for (const b of planBatches(buildSync(data()), {}).batches) await send(b);
    const n = (sql: string) => (d.prepare(sql).get() as { n: number }).n;
    const lines = n('SELECT count(*) n FROM receipt_lines');
    const next = data();
    (next.receipts as V1Record[])[0] = { ...(next.receipts as V1Record[])[0], paid: 6 } as V1Record;
    (next['bank-lines'] as V1Record[])[0] = { ...(next['bank-lines'] as V1Record[])[0], desc: 'Outro' } as V1Record;
    next['car-prefs'] = [];
    const plan = planBatches(buildSync(next), mirrorOf(d));
    expect(plan.summary.receipts).toMatchObject({ update: 1, insert: 0 });
    for (const b of plan.batches) expect((await send(b)).status, b.collection).toBe(200);
    expect((d.prepare("SELECT paid_cents p FROM receipts WHERE id='rc1'").get() as { p: number }).p).toBe(600);
    expect(n('SELECT count(*) n FROM receipt_lines')).toBe(lines);
    expect((d.prepare('SELECT description x FROM bank_lines').get() as { x: string }).x).toBe('Outro');
    expect(n("SELECT count(*) n FROM prefs WHERE key='car.favorite'")).toBe(0);
    expect(planBatches(buildSync(next), mirrorOf(d)).batches).toEqual([]);
  });

  it('removing one side of a merged fiscal doc keeps the row; removing both deletes it and its links', async () => {
    const { d, send, mirrorOf } = setup();
    for (const b of planBatches(buildSync(data()), {}).batches) await send(b);
    const n = (sql: string) => (d.prepare(sql).get() as { n: number }).n;
    const a = data();
    a.efatura = (a.efatura as V1Record[]).filter((x) => x.id !== '123456789-AAAA-1');
    for (const b of planBatches(buildSync(a), mirrorOf(d)).batches) expect((await send(b)).status).toBe(200);
    expect(n("SELECT count(*) n FROM fiscal_docs WHERE id='123456789-AAAA-1'")).toBe(1);
    expect(
      (d.prepare("SELECT from_efatura f FROM fiscal_docs WHERE id='123456789-AAAA-1'").get() as { f: number }).f,
    ).toBe(0);
    a['receipt-qr'] = [];
    a.receipts = [];
    a['receipt-lines'] = [];
    for (const b of planBatches(buildSync(a), mirrorOf(d)).batches) expect((await send(b)).status).toBe(200);
    expect(n("SELECT count(*) n FROM fiscal_docs WHERE id='123456789-AAAA-1'")).toBe(0);
    expect(
      n(
        "SELECT count(*) n FROM links WHERE created_by LIKE 'migrate:receipt-qr:%' OR created_by LIKE 'migrate:efatura:%'",
      ),
    ).toBe(0);
  });

  it('hashes route lists what the mirror holds', async () => {
    const { call, send } = setup();
    for (const b of planBatches(buildSync(data()), {}).batches) await send(b);
    const r = (await (await call('/api/mirror/hashes?collection=expenses')).json()) as {
      items: { legacyId: string; srcHash: string }[];
    };
    expect(r.items.map((i) => i.legacyId).sort()).toEqual(['b20260305-abc1', 'k20260310-def1', 'x1']);
    expect(r.items.find((i) => i.legacyId === 'x1')?.srcHash).toBe(
      srcHash((data().expenses as V1Record[])[2] as V1Record),
    );
  });
});
