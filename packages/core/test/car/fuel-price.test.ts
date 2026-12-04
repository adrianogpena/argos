import { describe, expect, it } from 'vitest';
import {
  parseStationPrice,
  parseStations,
  previousPrices,
  priceRecord,
  searchStations,
  stationUrl,
} from '../../src/car/index.js';

describe('fuel-price', () => {
  it('station price', () => {
    const json = {
      resultado: {
        Nome: 'Posto Exemplo',
        Combustiveis: [
          { TipoCombustivel: 'Gasóleo especial', Preco: '2,100 €/litro' },
          { TipoCombustivel: 'Gasóleo simples', Preco: '1,999 €/litro', DataAtualizacao: '2030-01-10 08:00' },
        ],
      },
    };
    expect(parseStationPrice(json)).toEqual({ name: 'Posto Exemplo', priceMilli: 1999, updated: '2030-01-10' });
    expect(parseStationPrice({ resultado: { Combustiveis: [] } })).toBeNull();
    expect(parseStationPrice(null)).toBeNull();
    expect(stationUrl('12').endsWith('GetDadosPosto?id=12')).toBe(true);
  });

  it('list and search', () => {
    const raw = (Id: number) => ({ Id, Nome: `Posto Exemplo ${Id}`, Marca: 'MARCA', Municipio: 'Vila Exemplo' });
    const list = parseStations({ resultado: [raw(1), raw(2), raw(2)] });
    expect(list.length).toBe(2);
    expect(searchStations(list, 'exemplo 2').map((s) => s.id)).toEqual([2]);
    expect(searchStations(list, '')).toEqual([]);
  });

  it('history: 3 before the current, with the change', () => {
    const rec = (day: string, price: number, id = 1) =>
      priceRecord(id, { priceMilli: price, updated: `2030-01-${day}` });
    expect(rec('01', 1900)).toEqual({ id: '1-2030-01-01', stationId: 1, date: '2030-01-01', priceMilli: 1900 });
    const out = previousPrices(
      [rec('25', 1910), rec('15', 1950), rec('01', 1900), rec('22', 1930), rec('08', 1950), rec('20', 3000, 2)],
      1,
      '2030-01-25',
    );
    expect(out.map((r) => [r.date.slice(8), r.change])).toEqual([
      ['22', -20],
      ['15', 0],
      ['08', 50],
    ]);
    expect(previousPrices([rec('01', 1900)], 1, '2030-01-08')[0]?.change).toBeNull();
    expect(previousPrices([rec('01', 1900)], 1, '2030-01-01')).toEqual([]);
  });
});
