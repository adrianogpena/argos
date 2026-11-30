// Preço do gasóleo simples do posto favorito (DGEG). Sem DOM nem rede: testado por test/fuel-price.test.mjs.

const API = 'https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/';
export const stationUrl = id => API + 'GetDadosPosto?id=' + Number(id);
/** Lista nacional (~1 MB): só para escolher o posto favorito. */
export const LIST_URL = API + 'PesquisarPostos?idsTiposComb=2101&qtdPorPagina=5000&pagina=1&orderDesc=0';
const FUEL = 'Gasóleo simples';

/** Resposta de GetDadosPosto -> {name, price, updated} ou null. `updated` = quando o posto comunicou o preço à DGEG. */
export function parseStationPrice(json) {
  const r = json?.resultado, f = r?.Combustiveis?.find(c => c.TipoCombustivel === FUEL);
  const price = Number(String(f?.Preco || '').split('€')[0].trim().replace(',', '.'));
  return price > 0 ? { name: String(r.Nome || '').trim(), price, updated: String(f.DataAtualizacao || '').slice(0, 10) } : null;
}

/** Resposta de PesquisarPostos -> [{id, name, brand, town}], um por posto. */
export function parseStations(json) {
  const out = new Map();
  for (const s of json?.resultado || []) out.set(s.Id, { id: s.Id, name: String(s.Nome || '').trim(), brand: String(s.Marca || '').trim(), town: String(s.Municipio || '').trim() });
  return [...out.values()];
}

/** Registro de histórico (coleção car-prices): um por posto e por data comunicada. */
export const priceRecord = (stationId, p) => ({ id: stationId + '-' + p.updated, stationId, date: p.updated, price: p.price });

/** Os preços anteriores ao atual (data `before`), do mais novo ao mais antigo; `change` = diferença para o registro anterior (null no primeiro). */
export function previousPrices(records, stationId, before, limit = 3) {
  const list = records.filter(r => r.stationId === stationId && r.date < before).sort((a, b) => a.date.localeCompare(b.date));
  return list.map((r, i) => ({ date: r.date, price: r.price, change: i ? Math.round((r.price - list[i - 1].price) * 1000) / 1000 : null })).reverse().slice(0, limit);
}

const plain = t => String(t).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Busca por nome, marca ou município (todas as palavras, sem acentos). */
export function searchStations(stations, query, limit = 20) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return stations.filter(s => { const t = plain(`${s.name} ${s.brand} ${s.town}`); return words.every(w => t.includes(w)); }).slice(0, limit);
}
