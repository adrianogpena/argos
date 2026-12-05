import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.js';
import { kvSet } from '../src/lib/kv.js';
import { enqueue, flushQueue, listQueue, type QueuedOp } from '../src/lib/queue.js';

beforeEach(async () => {
  await kvSet('queue', []);
});

const op = (entity: string, n = 1) => ({ entity, method: 'PATCH' as const, path: `/api/x/${entity}`, body: { n } });

describe('fila de escrita', () => {
  it('uma operação pendente por entidade: a nova substitui a anterior', async () => {
    await enqueue(op('a', 1));
    await enqueue(op('b', 1));
    await enqueue(op('a', 2));
    const q = await listQueue();
    expect(q.map((o) => [o.entity, (o.body as { n: number }).n])).toEqual([
      ['b', 1],
      ['a', 2],
    ]);
  });

  it('envia em ordem e esvazia', async () => {
    await enqueue(op('a'));
    await enqueue(op('b'));
    const send = vi.fn(async (_o: QueuedOp) => ({}));
    expect(await flushQueue(send)).toEqual({ sent: 2, dropped: [], pending: 0 });
    expect(send.mock.calls.map((c) => c[0].entity)).toEqual(['a', 'b']);
  });

  it('rede fora: para e mantém o resto', async () => {
    await enqueue(op('a'));
    await enqueue(op('b'));
    const send = vi.fn(async () => Promise.reject(new ApiError('network', 0, 'x')));
    expect(await flushQueue(send)).toMatchObject({ sent: 0, pending: 2 });
    expect(await listQueue()).toHaveLength(2);
  });

  it('espelho somente leitura: nada é descartado', async () => {
    await enqueue(op('a'));
    const send = vi.fn(async () => Promise.reject(new ApiError('mirror_readonly', 409, 'x')));
    expect(await flushQueue(send)).toMatchObject({ pending: 1, dropped: [] });
  });

  it('conflito: descarta a operação e segue com as outras', async () => {
    await enqueue(op('a'));
    await enqueue(op('b'));
    const send = vi.fn(async (o: { entity: string }) => {
      if (o.entity === 'a') throw new ApiError('conflict', 409, 'x');
      return {};
    });
    const r = await flushQueue(send);
    expect(r.sent).toBe(1);
    expect(r.dropped.map((d) => [d.op.entity, d.kind])).toEqual([['a', 'conflict']]);
    expect(r.pending).toBe(0);
  });
});
