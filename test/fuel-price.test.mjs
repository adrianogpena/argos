import assert from 'node:assert/strict';
import { stationUrl, parseStationPrice, parseStations, searchStations, priceRecord, previousPrices } from '../lib/fuel-price.js';

let n = 0;
const test = (name, fn) => { fn(); n++; };

test('preço do posto', () => {
  const json = { resultado: { Nome: 'Posto Exemplo', Combustiveis: [{ TipoCombustivel: 'Gasóleo especial', Preco: '2,100 €/litro' }, { TipoCombustivel: 'Gasóleo simples', Preco: '1,999 €/litro', DataAtualizacao: '2030-01-10 08:00' }] } };
  assert.deepEqual(parseStationPrice(json), { name: 'Posto Exemplo', price: 1.999, updated: '2030-01-10' });
  assert.equal(parseStationPrice({ resultado: { Combustiveis: [] } }), null);
  assert.equal(parseStationPrice(null), null);
  assert.ok(stationUrl('12').endsWith('GetDadosPosto?id=12'));
});

test('lista e busca', () => {
  const raw = Id => ({ Id, Nome: 'Posto Exemplo ' + Id, Marca: 'MARCA', Municipio: 'Vila Exemplo' });
  const list = parseStations({ resultado: [raw(1), raw(2), raw(2)] });
  assert.equal(list.length, 2);
  assert.deepEqual(searchStations(list, 'exemplo 2').map(s => s.id), [2]);
  assert.deepEqual(searchStations(list, ''), []);
});

test('histórico: 3 anteriores ao atual, com a variação', () => {
  const rec = (day, price, id = 1) => priceRecord(id, { price, updated: '2030-01-' + day });
  assert.deepEqual(rec('01', 1.9), { id: '1-2030-01-01', stationId: 1, date: '2030-01-01', price: 1.9 });
  const out = previousPrices([rec('25', 1.91), rec('15', 1.95), rec('01', 1.9), rec('22', 1.93), rec('08', 1.95), rec('20', 3, 2)], 1, '2030-01-25');
  assert.deepEqual(out.map(r => [r.date.slice(8), r.change]), [['22', -0.02], ['15', 0], ['08', 0.05]]);
  assert.equal(previousPrices([rec('01', 1.9)], 1, '2030-01-08')[0].change, null);
  assert.deepEqual(previousPrices([rec('01', 1.9)], 1, '2030-01-01'), []);
});

console.log(`ok - fuel-price (${n})`);
