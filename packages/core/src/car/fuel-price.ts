import { plain } from '../base/index.js';

const API = 'https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/';
export const stationUrl = (id: number | string): string => `${API}GetDadosPosto?id=${Number(id)}`;
/** National list (~1 MB): only to pick the favourite station. */
export const LIST_URL = `${API}PesquisarPostos?idsTiposComb=2101&qtdPorPagina=5000&pagina=1&orderDesc=0`;
const FUEL = 'Gasóleo simples';

// biome-ignore lint/suspicious/noExplicitAny: resposta JSON da DGEG sem schema, lida campo a campo com guardas
type Json = Record<string, any> | null | undefined;

export type StationPrice = { name: string; priceMilli: number; updated: string };
export type Station = { id: number; name: string; brand: string; town: string };
export type PriceRecord = { id: string; stationId: number; date: string; priceMilli: number };

/** GetDadosPosto response -> price in thousandths of a euro, or null. `updated` = when the station reported it to DGEG. */
export function parseStationPrice(json: Json): StationPrice | null {
  const r = json?.resultado;
  const f = r?.Combustiveis?.find((c: Record<string, unknown>) => c.TipoCombustivel === FUEL);
  const price = Number(
    String(f?.Preco || '')
      .split('€')[0]
      ?.trim()
      .replace(',', '.'),
  );
  if (!(price > 0)) return null;
  return {
    name: String(r.Nome || '').trim(),
    priceMilli: Math.round(price * 1000),
    updated: String(f.DataAtualizacao || '').slice(0, 10),
  };
}

/** PesquisarPostos response -> one entry per station. */
export function parseStations(json: Json): Station[] {
  const out = new Map<number, Station>();
  for (const s of json?.resultado || []) {
    out.set(s.Id, {
      id: s.Id,
      name: String(s.Nome || '').trim(),
      brand: String(s.Marca || '').trim(),
      town: String(s.Municipio || '').trim(),
    });
  }
  return [...out.values()];
}

/** History record (collection car-prices): one per station and reported date. */
export const priceRecord = (stationId: number, p: { updated: string; priceMilli: number }): PriceRecord => ({
  id: `${stationId}-${p.updated}`,
  stationId,
  date: p.updated,
  priceMilli: p.priceMilli,
});

/** Prices before `before`, newest first; `change` = difference to the previous record in thousandths (null for the first). */
export function previousPrices(
  records: readonly PriceRecord[],
  stationId: number,
  before: string,
  limit = 3,
): { date: string; priceMilli: number; change: number | null }[] {
  const list = records
    .filter((r) => r.stationId === stationId && r.date < before)
    .sort((a, b) => a.date.localeCompare(b.date));
  return list
    .map((r, i) => ({
      date: r.date,
      priceMilli: r.priceMilli,
      change: i ? r.priceMilli - (list[i - 1] as PriceRecord).priceMilli : null,
    }))
    .reverse()
    .slice(0, limit);
}

/** Search by name, brand or town (all words, accent-insensitive). */
export function searchStations(stations: readonly Station[], query: string, limit = 20): Station[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return stations
    .filter((s) => {
      const t = plain(`${s.name} ${s.brand} ${s.town}`);
      return words.every((w) => t.includes(w));
    })
    .slice(0, limit);
}
