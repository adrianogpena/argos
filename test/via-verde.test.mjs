// node test/via-verde.test.mjs  (dados fictícios)
import assert from 'node:assert/strict';
import { parseCsv, summarize, kindOf, isoDate, placeOf, minutes } from '../lib/via-verde.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

const HEAD = 'IDENTIFICADOR;MATRÍCULA;REFERÊNCIA MB;DATA ENTRADA;HORA ENTRADA;ENTRADA;DATA SAÍDA;HORA SAÍDA;SAÍDA;VALOR;VALOR DESCONTO;TAXA IVA;OPERADOR;SERVIÇO;DATA PAGAMENTO;CARTAO N.º;';
const CSV = `DOCUMENTO N.º;000000001
NIF;999999990

${HEAD}
1;00-AA-00;1;2024-01-13;09:56;Praça A;2024-01-13;10:18;Praça B;3,90;0,00;23;Op (B1);Portagens;2024-01-21;1;
1;00-AA-00;1;;;;2024-01-14;17:37;Pórtico Único;0,60;0,00;23;Op (B1);Portagens;2024-01-21;1;
1;00-AA-00;1;--;;;--;10:21;Pórtico Sem Data;0,70;0,00;23;Op (B1);Portagens;07-02-2024;1;
1;00-AA-00;1;12-02-2024;12:00;;12-02-2024;13:30;PQ Exemplo;1,80;0,00;23;Op (BN);Estacionamento em Parques;21-02-2024;1;
1;00-AA-00;1;2024-02-05;14:02;Z15 Exemplo;2024-02-05;14:17;Cidade;0,40;0,00;23;Op (PU);31;2024-02-14;1;
1;00-AA-00;1;25-09-2024;05:50;Anuidades;25-09-2024;05:50;Anuidades;13,35;0,00;23;VIA VERDE PORTUGAL (VV);Transacção Via Verde;02-10-2024;1;
`;

t('isoDate e kindOf', () => {
  assert.equal(isoDate('13-01-2024'), '2024-01-13'); assert.equal(isoDate('--'), '');
  assert.equal(kindOf('Portagens'), 'toll'); assert.equal(kindOf('Estacionamento em Parques'), 'parking'); assert.equal(kindOf('Parques de Estacionamento'), 'parking');
  assert.equal(kindOf('Estacionamento de Rua Mobilidade'), 'street'); assert.equal(kindOf('31'), 'street'); assert.equal(kindOf('Transacção Via Verde', 'VIA VERDE PORTUGAL (VV)'), 'fee');
});

t('parseCsv: passagens, pórtico sem entrada, sem data, datas dd-mm-aaaa', () => {
  const { rows, skipped } = parseCsv(CSV);
  assert.equal(rows.length, 6); assert.equal(skipped.length, 0);
  assert.equal(rows[0].kind, 'toll'); assert.equal(rows[0].amount, 3.9); assert.equal(rows[0].entry, 'Praça A'); assert.equal(minutes(rows[0]), 22);
  assert.equal(rows[1].date, '2024-01-14'); assert.equal(rows[1].time, '17:37'); assert.equal(placeOf(rows[1]), 'Pórtico Único'); assert.equal(minutes(rows[1]), null);
  assert.equal(rows[2].date, '2024-02-07'); assert.equal(rows[2].approx, true);
  assert.equal(rows[3].date, '2024-02-12'); assert.equal(rows[3].kind, 'parking'); assert.equal(rows[3].payDate, '2024-02-21'); assert.equal(minutes(rows[3]), 90);
  assert.equal(rows[4].kind, 'street'); assert.equal(rows[5].kind, 'fee');
});

t('parseCsv: id estável (mesma passagem em dois extratos não duplica); sem cabeçalho = vazio', () => {
  const a = parseCsv(CSV).rows, b = parseCsv(CSV).rows;
  assert.deepEqual(a.map(r => r.id), b.map(r => r.id)); assert.equal(new Set(a.map(r => r.id)).size, 6);
  assert.deepEqual(parseCsv('nada').rows, []);
});

t('summarize: totais por mês e tipo, maiores locais sem a anuidade', () => {
  const s = summarize(parseCsv(CSV).rows);
  assert.equal(s.n, 6); assert.equal(s.total, 20.75);
  assert.equal(s.months[0].month, '2024-09'); assert.equal(s.months[0].fee, 13.35);
  const jan = s.months.find(m => m.month === '2024-01'); assert.equal(jan.toll, 4.5); assert.equal(jan.n, 2);
  assert.ok(s.places.every(p => p.kind !== 'fee')); assert.equal(s.places[0].place, 'Praça A > Praça B');
});
console.log(`\n${n} grupos ok`);
