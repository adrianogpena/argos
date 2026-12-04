import { describe, expect, test } from 'vitest';
import {
  categorize,
  linkExpenses,
  type PriceLine,
  parseReceipt,
  priceVolume,
  productKey,
  receiptRecords,
  summarize,
  UNCAT,
} from '../../src/documents/receipt.js';
import { CONTINENTE, CONTINENTE_ONLINE, INTER, LIDL, PINGO } from './samples.js';

const parse = (text: string) => {
  const r = parseReceipt(text);
  if (!r) throw new Error('fatura não lida');
  return r;
};

describe('receipt parsers', () => {
  test('Pingo Doce: itens, quantidade, peso, desconto, depósito e conferência do total', () => {
    const r = parse(PINGO);
    expect([r.store, r.branch, r.date, r.time]).toEqual(['Pingo Doce', 'Exemplo', '2026-03-05', '18:10']);
    expect(r.doc).toBe('07300652603050929/000001');
    expect([r.paidCents, r.grossCents, r.savingsCents]).toEqual([1150, 1180, 30]);
    expect([r.card, r.cardType, r.payment]).toEqual(['1234', 'Credit', 'Multibanco']);
    expect(r.items).toHaveLength(6);
    expect(r.check.ok).toBe(true);
    expect(r.warnings).toEqual([]);
    const [arroz, leite, frango, pao, cola, dep] = r.items as NonNullable<(typeof r.items)[number]>[];
    expect([arroz?.discountCents, arroz?.netCents, arroz?.vat]).toEqual([30, 120, 23]);
    expect([leite?.name, leite?.vat]).toEqual(['LT UHT EXEMPLO PD 6', 6]);
    expect([frango?.weightKg, frango?.unitCents]).toEqual([0.5, 600]);
    expect([pao?.qty, pao?.unitCents]).toEqual([3, 30]);
    expect([cola?.name, dep?.kind, dep?.vat]).toEqual(['COLA ZERO LATA 33', 'deposit', 0]);
  });

  test('Intermarché: peso, depósito, data com zeros omitidos e conferência', () => {
    const r = parse(INTER);
    expect([r.store, r.branch, r.date, r.time]).toEqual(['Intermarché', 'Exemplo', '2026-03-07', '09:11']);
    expect([r.doc, r.paidCents, r.payment, r.card, r.cardType]).toEqual([
      '0X0000000/0001',
      360,
      'Multibanco',
      '1234',
      'Debit',
    ]);
    expect(r.items).toHaveLength(4);
    expect(r.check.ok).toBe(true);
    const it = r.items[0];
    expect([it?.name, it?.weightKg, it?.unitCents, it?.netCents]).toEqual(['MACA EXEMPLO KG', 0.5, 200, 100]);
    expect([r.items[3]?.kind, r.items[1]?.vat]).toEqual(['deposit', 6]);
  });

  test('fatura que não fecha é marcada; texto vazio ou de outra loja vira null', () => {
    const r = parse(PINGO.replace('TOTAL PAGO 11,50', 'TOTAL PAGO 12,50'));
    expect(r.check.ok).toBe(false);
    expect(r.check.diffCents).toBe(-100);
    expect(parseReceipt('')).toBeNull();
    expect(parseReceipt('outra loja\nArtigos')).toBeNull();
  });

  test('desconto extra de refeição abate o total', () => {
    const txt =
      'Artigos\nRESTAURAÇÃO\nD PRATO EXEMPLO 5,00\nD SOBREMESA EXEMPLO 2,00\nDescontos Extra\nACOMPANHAMENTO (1,50)\nResumo\nTOTAL 7,00\nTOTAL PAGO 5,50\nPINGO DOCE\n1-X\n26-03-05 12:00:00 Per1\n003 2026-03-05 12:00 0\nFS 1/1';
    const r = parse(txt);
    expect(r.check.ok).toBe(true);
    expect([r.items[2]?.kind, r.items[2]?.netCents]).toEqual(['discount', -150]);
  });

  test('desconto "Exclusivo POUPA Shaker" abate o item anterior', () => {
    const txt =
      'Artigos\nMERCEARIA + PET FOOD\nE MAIO EXEMPLO 416G 4,84\nExclusivo POUPA Shaker (2,42)\nResumo\nTOTAL 4,84\nTOTAL PAGO 2,42\nPINGO DOCE\n1-X\n26-03-05 12:00:00 Per1\n003 2026-03-05 12:00 0\nFS 1/1';
    const r = parse(txt);
    expect(r.check.ok).toBe(true);
    expect([r.items[0]?.discountCents, r.items[0]?.netCents]).toEqual([242, 242]);
  });

  test('Lidl: promoções, peso, quantidade em 5 linhas, vale depósito e troco', () => {
    const r = parse(LIDL);
    expect([r.store, r.branch, r.date, r.time, r.doc]).toEqual([
      'Lidl',
      'Exemplo - Centro',
      '2026-03-07',
      '10:15',
      '025600000/000001',
    ]);
    expect(r.items).toHaveLength(4);
    expect(r.check.ok).toBe(true);
    expect(r.warnings).toEqual([]);
    expect([r.checkTotalCents, r.paidCents, r.payment, r.grossCents, r.savingsCents]).toEqual([
      295,
      275,
      'Numerário',
      314,
      19,
    ]);
    const [arroz, limao, pao, dep] = r.items as NonNullable<(typeof r.items)[number]>[];
    expect([arroz?.discountCents, arroz?.netCents]).toEqual([19, 100]);
    expect([limao?.weightKg, limao?.unitCents]).toEqual([0.5, 200]);
    expect([pao?.qty, pao?.unitCents, pao?.netCents, dep?.kind, dep?.vat, arroz?.vat]).toEqual([
      3,
      25,
      75,
      'deposit',
      0,
      6,
    ]);
    const { receipt, lines } = receiptRecords(r);
    expect([receipt.paidCents, receipt.store, lines.length]).toEqual([275, 'Lidl', 4]);
    expect(parse(LIDL.replace('Total 2,95', 'Total 3,95')).check.ok).toBe(false);
  });

  test('Lidl: quantidade na mesma linha, com o nome em cima ou colado antes', () => {
    const txt = LIDL.replace(
      /EUR\nARROZ[\s\S]*?Total 2,95/,
      'EUR\nBolachas Exemplo\n1,99 x 2 3,98 A\nPIZZA EXEMPLO1,49 x 3 4,47 A\nPAO TIGRE 0,55 B\n------------\nTotal 8,99',
    ).replace('DEPOSITO 0,20\nDINHEIRO 5,00\nTROCO -2,25', 'MULTIBANCO 8,99');
    const r = parse(txt);
    expect(r.warnings).toEqual([]);
    expect(r.check.ok).toBe(true);
    expect(r.items).toHaveLength(3);
    const pick = (i: number) => [r.items[i]?.name, r.items[i]?.qty, r.items[i]?.unitCents, r.items[i]?.grossCents];
    expect(pick(0)).toEqual(['Bolachas Exemplo', 2, 199, 398]);
    expect(pick(1)).toEqual(['PIZZA EXEMPLO', 3, 149, 447]);
  });

  test('Lidl: quantidade depois do total ("x" e "2 1,99")', () => {
    const txt = LIDL.replace(
      /EUR\nARROZ[\s\S]*?Total 2,95/,
      'EUR\nBolachas Exemplo 3,98 A\nx\n2 1,99\nPAO TIGRE 0,55 B\n------------\nTotal 4,53',
    ).replace('DEPOSITO 0,20\nDINHEIRO 5,00\nTROCO -2,25', 'MULTIBANCO 4,53');
    const r = parse(txt);
    expect(r.warnings).toEqual([]);
    expect(r.check.ok).toBe(true);
    expect(r.items).toHaveLength(2);
    expect([r.items[0]?.name, r.items[0]?.qty, r.items[0]?.unitCents, r.items[0]?.grossCents]).toEqual([
      'Bolachas Exemplo',
      2,
      199,
      398,
    ]);
  });

  test('Lidl: fatura com NIF ("VD"), desconto percentual e "Anulacao" (talão lido da tela do app)', () => {
    const txt = LIDL.replace('FATURA SIMPLIFICADA', 'FATURA')
      .replace('Original Data de Venda', 'Data de Venda')
      .replace('FS 025600000/000001', 'VD 025600000/000002')
      .replace(
        /EUR\nARROZ[\s\S]*?Total 2,95/,
        'EUR\nCARNE EXEMPLO 6,83 B\nkg x\n1,043 6,55 EUR/kg\nDESCONTO 30% -2,06\nCartas Exemplo 0,02 A\n2 x 0,01\nAnulacao Cartas EUR -0,02\n------------\nTotal 4,77',
      )
      .replace('DEPOSITO 0,20\nDINHEIRO 5,00\nTROCO -2,25', 'MULTIBANCO 4,77');
    const r = parse(txt);
    expect(r.warnings).toEqual([]);
    expect(r.check.ok).toBe(true);
    expect([r.doc, r.items.length]).toEqual(['025600000/000002', 2]);
    expect([r.items[0]?.weightKg, r.items[0]?.discountCents, r.items[0]?.netCents]).toEqual([1.043, 206, 477]);
    expect([r.items[1]?.qty, r.items[1]?.discountCents, r.items[1]?.netCents]).toEqual([2, 2, 0]);
  });

  test('Continente: itens, peso, quantidade, desconto do cartão, vale e conferência', () => {
    const r = parse(CONTINENTE);
    expect([r.store, r.date, r.time, r.doc]).toEqual(['Continente', '2024-09-11', '08:52', 'AAA001/123456']);
    expect(r.items).toHaveLength(5);
    expect(r.check.ok).toBe(true);
    expect([r.items[1]?.qty, r.items[2]?.weightKg, r.items[4]?.kind]).toEqual([2, 0.35, 'discount']);
    expect([r.paidCents, r.savingsCents, r.vat.A]).toEqual([373, 80, 6]);
    expect(parse(CONTINENTE.replace('1,19', '1,29')).check.ok).toBe(false);
  });

  test('Continente online e depósito NS: fatura recibo, desconto só informativo, depósito, entrega', () => {
    const r = parse(CONTINENTE_ONLINE);
    expect([r.date, r.check.ok, r.items.length]).toEqual(['2026-10-29', true, 4]);
    expect(r.items.filter((i) => i.kind === 'deposit')).toHaveLength(2);
    expect([r.items[1]?.qty, r.savingsCents]).toEqual([4, 0]);
    expect(categorize('SERVICO DE ENTREGA', 'Entregas Domicilio').category).toBe('Entregas e taxas');
  });

  test('Intermarché: quantidade em linha própria mantém o nome', () => {
    const txt =
      'ARTIGO(S)\nINTERMARCHE\n*PAO DE QUEIJO 300G\n5 X Eur2,69 Eur13,45 B\nCOM TOTAL DE Eur13,45\nINTERMARCHE EXEMPLO';
    const r = parse(txt);
    expect([r.items[0]?.name, r.items[0]?.qty]).toEqual(['PAO DE QUEIJO 300G', 5]);
  });
});

describe('categorize', () => {
  test('ordem das regras e seção da loja', () => {
    expect(categorize('PHALAENOPSIS 1 HASTE').category).toBe('Casa e bazar');
    const c = (name: string, sec = '') => categorize(name, sec).category;
    expect(c('PAO DE QUEIJO UN')).toBe('Pastelaria e salgados');
    expect(c('PAO DE LEITE 8 UNID.')).toBe('Pão');
    expect(c('BRASILEIRO 100G', 'PADARIA/PASTELARIA')).toBe('Pão');
    expect(c('MANTEIGA COM SAL 250')).toBe('Lácteos e ovos');
    expect(c('COCA-COLA ZERO 33CL', 'RESTAURAÇÃO')).toBe('Refeições na loja');
    expect(c('VINAGRE VINHO 500ML')).toBe('Mercearia');
    expect(c('TAB.CHOC. LEITE 200G')).toBe('Doces e snacks');
    expect(c('JOGO QUALQUER')).toBe('Lazer e brinquedos');
    expect(c('PIZZA ATUM PD 350G')).toBe('Refeições prontas');
    expect(c('XPTO DESCONHECIDO')).toBe(UNCAT);
    expect(c('XPTO DESCONHECIDO', 'BAZAR')).toBe('Casa e bazar');
    for (const [n, k] of [
      ['NOODLES GALINHA 61G', 'Mercearia'],
      ['SUSPIROS 70G', 'Doces e snacks'],
      ["LAY'S 3'DS 136G", 'Doces e snacks'],
      ['AIR FRY CHEESY CHIPS', 'Doces e snacks'],
      ['CACETINHO DE TRIGO 8', 'Pão'],
      ['NATA UHT LIGHT 200ML', 'Lácteos e ovos'],
      ['REF.C/GAS GUARLATA 0', 'Refrigerantes'],
      ['BL WC AUTOCLISMO AGU', 'Higiene e limpeza'],
      ['DET.MAQ.LOICA CLASSI', 'Higiene e limpeza'],
      ['SUCULENTO AIRFRYER C', 'Carnes e charcutaria'],
      ['SANDALIA HOMEM 369/4', 'Casa e bazar'],
      ['GENGIBRE KG', 'Frutas e vegetais'],
    ] as const)
      expect(c(n)).toBe(k);
    expect(categorize('ARROZ AGULHA 1KG').need).toBe('essential');
    expect(categorize('COLA ZERO LATA 33').need).toBe('flexible');
    expect(categorize('XPTO').need).toBe('');
  });

  test('nomes do Lidl de 2024 (doces, higiene, vinho, carnes)', () => {
    for (const [n, k] of [
      ['TWIX SINGLE 50G', 'Doces e snacks'],
      ['CANDYCAT BOMBONS CREME', 'Doces e snacks'],
      ['BLOCO SANITARIO EXEMPLO', 'Higiene e limpeza'],
      ['SANDUICHES GOURMET CLUB', 'Refeições prontas'],
      ['MACARRONETE', 'Mercearia'],
      ['COTOVELINHOS', 'Mercearia'],
      ['Cartas MatchAttax Euro 2024', 'Lazer e brinquedos'],
      ['LIMAS', 'Frutas e vegetais'],
      ['MANGA MATURADA', 'Frutas e vegetais'],
      ['MONTE VILA QUEIJ FLAM P FAM', 'Lácteos e ovos'],
      ['MAMINHABOVINO UK/ESCOCIA/IR', 'Carnes e charcutaria'],
      ['REAL LAVRADOR BRANCO SELECT', 'Bebidas'],
    ] as const)
      expect(categorize(n).category).toBe(k);
    expect(categorize('REAL LAVRADOR BRANCO SELECT').need).toBe('flexible');
  });

  test('produtos do Lidl (bazar com código, animais, higiene)', () => {
    expect(categorize('Cama Animal Tam S Cast-0514713').category).toBe('Animais');
    expect(categorize('Tabua Cortar Peq 2U-0490572').category).toBe('Casa e bazar');
    expect(categorize('Evax Cottonlike Pensos Abas').category).toBe('Higiene e limpeza');
    expect(categorize('BOLO DO CACO 0,55 x 2').category).toBe('Pão');
    expect(categorize('ENTRECOSTO ASSADO').need).toBe('essential');
    for (const [n, k] of [
      ['KINDER BUENO WHITE 2UN', 'Doces e snacks'],
      ['COLGATE TRIPLE ACTION', 'Higiene e limpeza'],
      ['MOZZARELLA MINI', 'Lácteos e ovos'],
      ['PAIO YORK FATIADO', 'Carnes e charcutaria'],
      ['ESPECIARIAS CEBOLINHO', 'Mercearia'],
      ['CEBOLINHO', 'Frutas e vegetais'],
      ['TAGLIATELLE', 'Mercearia'],
      ['SALADA CESAR', 'Frutas e vegetais'],
      ['BIMBO FAMILIAR', 'Pão'],
      ['ISQUEIRO ELECTRONICO', 'Casa e bazar'],
      ['CARIL EM PO', 'Mercearia'],
      ['CREME DE LEGUMES', 'Mercearia'],
      ['ARGOLAS COM COBERTURA', 'Doces e snacks'],
    ] as const)
      expect(categorize(n).category).toBe(k);
  });
});

describe('receipt records e relatórios', () => {
  test('receiptRecords: ids estáveis, linhas com tudo e soma das linhas = total pago', () => {
    const a = receiptRecords(parse(PINGO));
    const b = receiptRecords(parse(PINGO));
    expect(a.receipt.id).toBe(b.receipt.id);
    expect(a.lines.map((l) => l.id)).toEqual(b.lines.map((l) => l.id));
    expect(new Set(a.lines.map((l) => l.id)).size).toBe(6);
    expect(a.receipt.month).toBe('2026-03');
    expect(a.lines[0]?.rid).toBe(a.receipt.id);
    expect(a.lines[2]?.weightKg).toBe(0.5);
    expect(a.lines.every((l) => l.auto === true)).toBe(true);
    const s = summarize(a.lines);
    expect(s.totalCents).toBe(1150);
    expect((s.need.essential ?? 0) + (s.need.flexible ?? 0) + (s.need[''] ?? 0)).toBe(1150);
    expect(a.receipt.id).not.toBe(receiptRecords(parse(INTER)).receipt.id);
  });

  test('linkExpenses: mesmo valor até 5 dias, um gasto por fatura, prefere o mesmo dia', () => {
    const rc = [
      { id: 'r1', date: '2026-03-05', paidCents: 1150 },
      { id: 'r2', date: '2026-03-07', paidCents: 1150 },
      { id: 'r3', date: '2026-03-09', paidCents: 360 },
    ];
    const ex = [
      { id: 'e1', date: '2026-03-06', amountCents: 1150, category: 'Mercado' },
      { id: 'e2', date: '2026-03-07', amountCents: 1150, category: 'Mercado' },
      { id: 'e3', date: '2026-03-20', amountCents: 360 },
    ];
    const k = linkExpenses(rc, ex);
    expect(k.pairs.map((p) => [p.receiptId, p.expenseId])).toEqual([
      ['r1', 'e1'],
      ['r2', 'e2'],
    ]);
    expect(k.unmatched.map((r) => r.id)).toEqual(['r3']);
  });

  test('priceVolume: preço + quantidade + novos − deixados = diferença', () => {
    const L = (name: string, qty: number, netCents: number, kind = 'item'): PriceLine => ({
      kind,
      store: 'X',
      pkey: productKey(name),
      name,
      qty,
      netCents,
    });
    const A = [L('Leite', 2, 400), L('Pão', 1, 100), L('Doce', 1, 200)];
    const B = [L('Leite', 3, 750), L('Pão', 1, 100), L('Chocolate', 1, 100), L('Arroz', 0, 500, 'deposit')];
    const r = priceVolume(A, B);
    expect([r.totalACents, r.totalBCents, r.diffCents]).toEqual([700, 950, 250]);
    expect([r.priceCents, r.volumeCents, r.newProductsCents, r.droppedCents]).toEqual([150, 200, 100, -200]);
    expect(r.priceCents + r.volumeCents + r.newProductsCents + r.droppedCents).toBe(r.diffCents);
    expect(r.common[0]?.name).toBe('Leite');
  });
});
