import {
  LIST_URL,
  type PriceRecord,
  parseStationPrice,
  parseStations,
  previousPrices,
  type Station,
  type StationPrice,
  stationUrl,
} from '@argos/core/car';
import { ApiError, request } from './api.js';
import { kvGet, kvSet } from './kv.js';

export const PRICE_TTL = 3 * 3_600_000;
const KEY = 'carro.diesel';

export interface CachedPrice extends StationPrice {
  id: number;
  at: number;
}
export interface Favorite {
  stationId: number;
  name: string;
}
export interface ApiPrice {
  stationId: string;
  date: string;
  priceMilli: number;
}

export const readFavorite = (v: unknown): Favorite | null => {
  const f = v as { stationId?: unknown; name?: unknown } | null;
  const id = Number(f?.stationId);
  return Number.isInteger(id) && id > 0 ? { stationId: id, name: typeof f?.name === 'string' ? f.name : '' } : null;
};

const getJson = async (url: string): Promise<unknown> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
};

/** Preço do posto favorito: cache de 3 h por posto; devolve `null` quando a DGEG não responde ou não há preço. */
export const loadPrice = async (id: number, now = Date.now()): Promise<CachedPrice | null> => {
  const cached = await kvGet<CachedPrice>(KEY).catch(() => undefined);
  if (cached && cached.id === id && now - cached.at < PRICE_TTL) return cached;
  try {
    const p = parseStationPrice((await getJson(stationUrl(id))) as never);
    if (!p) return null;
    const fresh: CachedPrice = { id, at: now, ...p };
    await kvSet(KEY, fresh).catch(() => undefined);
    return fresh;
  } catch {
    return null;
  }
};

export const loadStations = async (): Promise<Station[]> => parseStations((await getJson(LIST_URL)) as never);

const asRecords = (items: ApiPrice[]): PriceRecord[] =>
  items.map((r) => ({
    id: `${r.stationId}-${r.date}`,
    stationId: Number(r.stationId),
    date: r.date,
    priceMilli: r.priceMilli,
  }));

/** Até 3 preços anteriores ao atual, com a variação em milésimos. */
export const history = (items: ApiPrice[], price: CachedPrice) =>
  previousPrices(asRecords(items), price.id, price.updated);

/** Variação do preço atual em relação ao registro anterior (milésimos de euro). */
export const change = (items: ApiPrice[], price: CachedPrice): number | null => {
  const prev = previousPrices(asRecords(items), price.id, price.updated, 1)[0];
  return prev ? price.priceMilli - prev.priceMilli : null;
};

export const alreadyRecorded = (items: ApiPrice[], price: CachedPrice): boolean =>
  items.some((r) => Number(r.stationId) === price.id && r.date === price.updated && r.priceMilli === price.priceMilli);

/** Grava o preço novo visto. Em espelho (409) ou sem rede, segue sem registrar: o histórico não é crítico. */
export const recordPrice = async (price: CachedPrice): Promise<boolean> => {
  try {
    await request('/api/car/prices', {
      method: 'POST',
      body: { stationId: String(price.id), date: price.updated, priceMilli: price.priceMilli },
    });
    return true;
  } catch (e) {
    if (e instanceof ApiError) return false;
    throw e;
  }
};
