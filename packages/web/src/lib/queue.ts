import { ApiError, request } from './api.js';
import { kvGet, kvSet } from './kv.js';

export interface QueuedOp {
  opId: string;
  entity: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  baseRev?: number;
}

const KEY = 'queue';

export const listQueue = async (): Promise<QueuedOp[]> => (await kvGet<QueuedOp[]>(KEY)) ?? [];

/** Uma operação pendente por entidade: a nova substitui a anterior (como no v1). */
export const enqueue = async (op: Omit<QueuedOp, 'opId'>): Promise<QueuedOp> => {
  const full: QueuedOp = { ...op, opId: crypto.randomUUID() };
  const rest = (await listQueue()).filter((o) => o.entity !== op.entity);
  await kvSet(KEY, [...rest, full]);
  return full;
};

export interface FlushResult {
  sent: number;
  dropped: { op: QueuedOp; kind: string }[];
  pending: number;
}

type Send = (op: QueuedOp) => Promise<unknown>;

const defaultSend: Send = (op) => {
  const body = op.baseRev === undefined ? op.body : { ...(op.body as object), rev: op.baseRev };
  return request(op.path, { method: op.method, body, headers: { 'X-Op-Id': op.opId } });
};

/**
 * Envia a fila em ordem. Rede fora ou espelho somente leitura: para e mantém o resto.
 * Conflito, validação ou autorização: descarta a operação e informa.
 */
export const flushQueue = async (send: Send = defaultSend): Promise<FlushResult> => {
  const queue = await listQueue();
  const dropped: FlushResult['dropped'] = [];
  let sent = 0;
  let i = 0;
  for (; i < queue.length; i++) {
    const op = queue[i] as QueuedOp;
    try {
      await send(op);
      sent++;
    } catch (e) {
      if (
        e instanceof ApiError &&
        (e.kind === 'network' || e.kind === 'mirror_readonly' || e.kind === 'server' || e.kind === 'rate_limited')
      )
        break;
      dropped.push({ op, kind: e instanceof ApiError ? e.kind : 'server' });
    }
  }
  const rest = queue.slice(i);
  await kvSet(KEY, rest);
  return { sent, dropped, pending: rest.length };
};
