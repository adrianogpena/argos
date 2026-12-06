import { parseStationPrice, stationUrl } from '@argos/core/car';
import type { Job, JobContext } from './scheduled.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Id do posto em `prefs car.favorite` (`{stationId, name}`); null se não houver favorito válido. */
export const favoriteStation = (value: string | undefined): number | null => {
  if (!value) return null;
  try {
    const id = Number((JSON.parse(value) as { stationId?: unknown } | null)?.stationId);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
};

/**
 * M4: grava em `car_prices` o preço do gasóleo do posto favorito (1 requisição à DGEG por dia).
 * A data é a que o posto comunicou à DGEG (a mesma que a tela Carro grava), então o preço só vira linha nova quando muda:
 * a chave (posto, data) torna o job idempotente. Grava direto no D1; `car_prices` é espelhada no modo espelho, mas o sync só
 * apaga o que ele mesmo gravou (legacy_mirror), então estas linhas (source 'cron') sobrevivem.
 */
export const dieselPriceJob = (): Job => ({
  name: 'diesel-price',
  run: async ({ env, now, fetch: f }: JobContext) => {
    const pref = await env.DB.prepare("SELECT value FROM prefs WHERE key = 'car.favorite'").first<{ value: string }>();
    const id = favoriteStation(pref?.value);
    if (!id) return 'sem posto favorito';
    const res = await f(stationUrl(id));
    if (!res.ok) throw new Error(`DGEG: HTTP ${res.status}`);
    const p = parseStationPrice((await res.json()) as never);
    if (!p || p.priceMilli > 10000) throw new Error('DGEG sem preço de gasóleo válido');
    const at = new Date(now).toISOString();
    const date = DATE.test(p.updated) ? p.updated : at.slice(0, 10);
    const r = (await env.DB.prepare(
      "INSERT INTO car_prices (station_id, date, price_milli, seen_at, source) VALUES (?, ?, ?, ?, 'cron') ON CONFLICT(station_id, date) DO NOTHING",
    )
      .bind(String(id), date, p.priceMilli, at)
      .run()) as { meta?: { changes?: number }; changes?: number };
    const changes = r.meta?.changes ?? r.changes ?? 0;
    return changes ? `gravado ${date}` : `já registrado ${date}`;
  },
});
