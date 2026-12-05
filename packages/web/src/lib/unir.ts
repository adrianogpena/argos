import { createUnir, type KeyStorage, type NetRecord, netFromRecords, type UnirNet } from '@argos/core/transport';
import { request } from './api.js';
import { kvDel, kvGet, kvKeys, kvSet } from './kv.js';

const UNIR_PREFIX = 'argos.unir.';
export const NET_KEY = 'unir.net';
export const NET_TTL = 864e5; // T-18: cópia local por 24 h

/** Armazenamento síncrono para o `createUnir`, espelhado no IndexedDB (T-29): carrega as chaves no início e grava por trás. */
export const idbStorage = async (): Promise<KeyStorage> => {
  const mem = new Map<string, string>();
  for (const k of await kvKeys(UNIR_PREFIX).catch(() => [] as string[])) {
    const v = await kvGet<string>(k).catch(() => undefined);
    if (typeof v === 'string') mem.set(k, v);
  }
  return {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => {
      mem.set(k, v);
      void kvSet(k, v).catch(() => undefined);
    },
    removeItem: (k) => {
      mem.delete(k);
      void kvDel(k).catch(() => undefined);
    },
    keys: () => [...mem.keys()],
  };
};

/** GET direto no navegador: a UNIR libera CORS e o horário de um dia não precisa passar pelo Worker (T-29). */
export const unirJSON = async (base: string, path: string): Promise<unknown> => {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(base + path, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
};

interface NetCache {
  at: number;
  items: NetRecord[];
}

/**
 * Rede da UNIR (duração das viagens e paradas do mesmo lugar): cópia local de 24 h; cai no cache velho se o servidor falhar;
 * sem nada, devolve null (somem os ≈ e os percursos).
 */
export const loadUnirNet = async (now: number = Date.now()): Promise<UnirNet | null> => {
  const cache = await kvGet<NetCache>(NET_KEY).catch(() => undefined);
  if (cache && now - cache.at < NET_TTL && Array.isArray(cache.items)) return netFromRecords(cache.items);
  try {
    const { records } = await request<{ records: NetRecord[] }>('/api/unir-net');
    if (records.length) {
      await kvSet(NET_KEY, { at: now, items: records } satisfies NetCache).catch(() => undefined);
      return netFromRecords(records);
    }
  } catch {
    /* usa o cache velho */
  }
  return cache?.items ? netFromRecords(cache.items) : null;
};

export const makeUnir = async (names: () => Record<string, string>) =>
  createUnir({ getJSON: unirJSON as never, storage: await idbStorage(), getNames: names });
