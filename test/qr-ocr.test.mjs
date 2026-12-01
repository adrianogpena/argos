import assert from 'node:assert/strict';
import { parseOcrItems, checkItems, editItem, ocrRecords } from '../lib/qr-ocr.js';

// Talão fictício (nomes e valores inventados), no estilo de um supermercado: item com valor e letra do IVA, quantidade em linha própria, peso, desconto.
const talao = `
MERCADO EXEMPLO LDA
NIF 500000000
FATURA SIMPLIFICADA FS 1/123
2026-01-15 10:32
LEITE MEIO GORDO 1L 0,89 A
IOGURTE NATURAL
4 x 0,45 1,80 A
BANANA
0,534 kg x 1,99 1,06 A
PAO DE FORMA 1,29 A
Desconto -0,30
ESPONJA COZINHA 2,49 C
TOTAL 7,23
MULTIBANCO 7,23
TOTAL POUPANÇA 0,30
`;

let r = parseOcrItems(talao);
assert.deepEqual(r.items.map(i => i.name), ['LEITE MEIO GORDO 1L', 'IOGURTE NATURAL', 'BANANA', 'PAO DE FORMA', 'ESPONJA COZINHA']);
assert.equal(r.items[1].qty, 4); assert.equal(r.items[1].unit, 0.45); assert.equal(r.items[1].net, 1.8);
assert.equal(r.items[2].weightKg, 0.534); assert.equal(r.items[2].qty, 1);
assert.equal(r.items[3].discount, 0.3); assert.equal(r.items[3].net, 0.99);   // desconto logo abaixo abate o item de cima
assert.equal(r.items[4].flag, 'C');
assert.equal(r.printedTotal, 7.23); assert.equal(r.sum, 7.23);
let c = checkItems(r.items, 7.23); assert.equal(c.ok, true); assert.equal(c.diff, 0);

// OCR trocando letra por dígito e espaço na vírgula: "1 ,29" e "O,89"
r = parseOcrItems('LEITE O,89 A\nPAO 1 ,29 A\nTOTAL 2,18');
assert.deepEqual(r.items.map(i => i.net), [0.89, 1.29]); assert.equal(r.printedTotal, 2.18);

// quantidade e preço na própria linha do item: "AGUA 2 x 0,89 1,78"
r = parseOcrItems('AGUA 1,5L 2 x 0,89 1,78 A\nTOTAL 1,78');
assert.equal(r.items[0].name, 'AGUA 1,5L'); assert.equal(r.items[0].qty, 2); assert.equal(r.items[0].net, 1.78);

// linha com conta errada fica marcada, e não fecha
r = parseOcrItems('ARROZ\n3 x 1,10 3,80 A\nTOTAL 3,80');
assert.equal(r.items[0].bad, true);
c = checkItems(r.items, 3.8); assert.equal(c.ok, false); assert.deepEqual(c.bad, [0]);

// não fecha: mostra qual linha vale exatamente a diferença (sobra)
r = parseOcrItems('LEITE 0,89 A\nPAO 1,29 A\nPAO 1,29 A\nTOTAL 2,18');
c = checkItems(r.items, 2.18); assert.equal(c.ok, false); assert.equal(c.diff, 1.29); assert.deepEqual(c.hint, [1, 2]);

// sem itens: nunca "ok"
assert.equal(checkItems([], 0).ok, false);
assert.deepEqual(parseOcrItems('').items, []);

// linha sem valor aparece em avisos, nunca vira item inventado
r = parseOcrItems('LEITE 0,89 A\nCAFE MOIDO\nTOTAL 0,89');
assert.equal(r.items.length, 1); assert.ok(r.warnings.some(w => /CAFE MOIDO/.test(w)));

// edição: mudar quantidade recalcula o valor; corrigir o valor limpa o aviso
let it = parseOcrItems('ARROZ\n3 x 1,10 3,80 A\nTOTAL 3,80').items[0];
it = editItem(it, { gross: 3.3 }); assert.equal(it.bad, false); assert.equal(it.net, 3.3);
it = editItem(it, { qty: 2 }); assert.equal(it.gross, 2.2); assert.equal(it.net, 2.2);

// registros para o cofre: mesmas coleções das faturas digitais, sem foto nem texto do OCR
const qr = { id: '500000000-ABC-1', nif: '500000000', date: '2026-01-15', number: 'FS 1/123', total: 7.23 };
const items = parseOcrItems(talao).items;
const { receipt, lines } = ocrRecords(qr, 'Mercado Exemplo', items, 'e1');
assert.equal(receipt.store, 'Mercado Exemplo'); assert.equal(receipt.paid, 7.23); assert.equal(receipt.source, 'qr-ocr');
assert.equal(receipt.qrId, qr.id); assert.equal(receipt.expenseId, 'e1'); assert.equal(receipt.check.ok, true); assert.equal(receipt.nLines, 5);
assert.equal(lines.length, 5); assert.ok(lines.every(l => l.rid === receipt.id && l.month === '2026-01' && l.auto === true));
assert.equal(ocrRecords(qr, 'Mercado Exemplo', items).receipt.id, receipt.id);   // id estável: salvar de novo substitui
assert.ok(!('expenseId' in ocrRecords(qr, 'X', items).receipt));
assert.ok(JSON.stringify(lines).length / lines.length < 700);   // cada linha cabe folgada no limite de 8 KB do cofre

// letra do IVA com acento (o OCR leu "À")
r = parseOcrItems('PAO DE FORMA 1,29 À\nTOTAL 1,29');
assert.equal(r.items[0].name, 'PAO DE FORMA'); assert.equal(r.items[0].flag, 'A'); assert.equal(r.items[0].net, 1.29);

console.log('qr-ocr ok');
