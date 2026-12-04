import { describe, expect, test } from 'vitest';
import { checkItems, editItem, ocrRecords, parseOcrItems } from '../../src/documents/qr-ocr.js';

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

describe('parseOcrItems', () => {
  test('talão completo: quantidade, peso, desconto e total impresso', () => {
    const r = parseOcrItems(talao);
    expect(r.items.map((i) => i.name)).toEqual([
      'LEITE MEIO GORDO 1L',
      'IOGURTE NATURAL',
      'BANANA',
      'PAO DE FORMA',
      'ESPONJA COZINHA',
    ]);
    expect([r.items[1]?.qty, r.items[1]?.unitCents, r.items[1]?.netCents]).toEqual([4, 45, 180]);
    expect([r.items[2]?.weightKg, r.items[2]?.qty]).toEqual([0.534, 1]);
    expect([r.items[3]?.discountCents, r.items[3]?.netCents]).toEqual([30, 99]);
    expect(r.items[4]?.flag).toBe('C');
    expect([r.printedTotalCents, r.sumCents]).toEqual([723, 723]);
    const c = checkItems(r.items, 723);
    expect([c.ok, c.diffCents]).toEqual([true, 0]);
  });

  test('OCR trocando letra por dígito e espaço na vírgula', () => {
    const r = parseOcrItems('LEITE O,89 A\nPAO 1 ,29 A\nTOTAL 2,18');
    expect(r.items.map((i) => i.netCents)).toEqual([89, 129]);
    expect(r.printedTotalCents).toBe(218);
  });

  test('quantidade e preço na própria linha do item', () => {
    const r = parseOcrItems('AGUA 1,5L 2 x 0,89 1,78 A\nTOTAL 1,78');
    expect([r.items[0]?.name, r.items[0]?.qty, r.items[0]?.netCents]).toEqual(['AGUA 1,5L', 2, 178]);
  });

  test('linha com conta errada fica marcada, e não fecha', () => {
    const r = parseOcrItems('ARROZ\n3 x 1,10 3,80 A\nTOTAL 3,80');
    expect(r.items[0]?.bad).toBe(true);
    const c = checkItems(r.items, 380);
    expect([c.ok, c.bad]).toEqual([false, [0]]);
  });

  test('não fecha: mostra qual linha vale exatamente a diferença', () => {
    const r = parseOcrItems('LEITE 0,89 A\nPAO 1,29 A\nPAO 1,29 A\nTOTAL 2,18');
    const c = checkItems(r.items, 218);
    expect([c.ok, c.diffCents, c.hint]).toEqual([false, 129, [1, 2]]);
  });

  test('sem itens: nunca ok', () => {
    expect(checkItems([], 0).ok).toBe(false);
    expect(parseOcrItems('').items).toEqual([]);
  });

  test('linha sem valor aparece em avisos, nunca vira item inventado', () => {
    const r = parseOcrItems('LEITE 0,89 A\nCAFE MOIDO\nTOTAL 0,89');
    expect(r.items).toHaveLength(1);
    expect(r.warnings.some((w) => /CAFE MOIDO/.test(w))).toBe(true);
  });

  test('letra do IVA com acento', () => {
    const r = parseOcrItems('PAO DE FORMA 1,29 À\nTOTAL 1,29');
    expect([r.items[0]?.name, r.items[0]?.flag, r.items[0]?.netCents]).toEqual(['PAO DE FORMA', 'A', 129]);
  });
});

describe('editItem e ocrRecords', () => {
  test('mudar quantidade recalcula o valor; corrigir o valor limpa o aviso', () => {
    let it = parseOcrItems('ARROZ\n3 x 1,10 3,80 A\nTOTAL 3,80').items[0] as ReturnType<
      typeof parseOcrItems
    >['items'][number];
    it = editItem(it, { grossCents: 330 });
    expect([it.bad, it.netCents]).toEqual([false, 330]);
    it = editItem(it, { qty: 2 });
    expect([it.grossCents, it.netCents]).toEqual([220, 220]);
  });

  test('registros: mesmas coleções das faturas digitais, sem foto nem texto do OCR', () => {
    const qr = { id: '500000000-ABC-1', nif: '500000000', date: '2026-01-15', number: 'FS 1/123', totalCents: 723 };
    const items = parseOcrItems(talao).items;
    const { receipt, lines } = ocrRecords(qr, 'Mercado Exemplo', items, 'e1');
    expect([receipt.store, receipt.paidCents, receipt.source]).toEqual(['Mercado Exemplo', 723, 'qr-ocr']);
    expect([receipt.qrId, receipt.expenseId, receipt.check.ok, receipt.nLines]).toEqual([qr.id, 'e1', true, 5]);
    expect(lines).toHaveLength(5);
    expect(lines.every((l) => l.rid === receipt.id && l.month === '2026-01' && l.auto === true)).toBe(true);
    expect(ocrRecords(qr, 'Mercado Exemplo', items).receipt.id).toBe(receipt.id);
    expect('expenseId' in ocrRecords(qr, 'X', items).receipt).toBe(false);
    expect(JSON.stringify(lines).length / lines.length).toBeLessThan(700);
  });
});
