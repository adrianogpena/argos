import { describe, expect, test } from 'vitest';
import {
  invoiceRecord,
  isVoid,
  matchInvoices,
  merchantRecords,
  merchantSuggestions,
  parseMoney,
  parseRow,
} from '../../src/documents/efatura.js';

const row = [
  'Saúde',
  '500000001 - Farmácia Exemplo, Lda',
  'FR A1/55 / ABCD1234-55',
  'Fatura-recibo',
  '2026-03-10',
  '12,50 €',
  '2,34 €',
  '10,16 €',
  'Registado',
  'X',
  '',
];

const mk = (n: number, date: string, total: number, name = 'Mercearia Exemplo, Lda', nif = '500000002') => {
  const inv = parseRow([
    '',
    `${nif} - ${name}`,
    `FS 1/${n} / ZZ-${n}`,
    'Fatura simplificada',
    date,
    `${String(total).replace('.', ',')} €`,
    '0,00 €',
    '0,00 €',
    'Registado',
  ]);
  if (!inv) throw new Error('linha inválida');
  return inv;
};

const invs = [mk(1, '2026-03-01', 10), mk(2, '2026-03-02', 20), mk(3, '2026-03-20', 30.5), mk(4, '2026-04-01', 7.77)];
const exps = [
  {
    id: 'a',
    date: '2026-03-02',
    amountCents: 1000,
    category: 'Mercado',
    label: 'Supermercado',
    note: 'COMPRA 5061 MERCEARIA EXEMPLO',
  },
  {
    id: 'b',
    date: '2026-03-03',
    amountCents: 2000,
    category: 'Mercado',
    label: 'Supermercado',
    note: 'COMPRA 5061 MERCEARIA EXEMPLO',
  },
  {
    id: 'c',
    date: '2026-04-10',
    amountCents: 3050,
    category: 'Mercado',
    label: 'Supermercado',
    note: 'DD MERCEARIA EXEMPLO 123',
  },
  {
    id: 'd',
    date: '2026-04-20',
    amountCents: 777,
    category: 'Transporte',
    label: 'Táxi',
    note: 'COMPRA 5061 UBER TRIP',
  },
];

describe('parse', () => {
  test('parseMoney devolve centavos', () => {
    expect(parseMoney('1234,50 €')).toBe(123450);
    expect(parseMoney('127,23 €')).toBe(12723);
    expect(parseMoney('abc')).toBeNaN();
  });

  test('parseRow e isVoid', () => {
    const inv = parseRow(row);
    expect(inv).toEqual({
      id: '500000001-ABCD1234-55',
      nif: '500000001',
      name: 'Farmácia Exemplo, Lda',
      setor: 'Saúde',
      num: 'FR A1/55',
      atcud: 'ABCD1234-55',
      tipo: 'Fatura-recibo',
      date: '2026-03-10',
      totalCents: 1250,
      vatCents: 234,
      baseCents: 1016,
      sit: 'Registado',
    });
    const old = parseRow([...row.slice(0, 2), 'FS 203/703440', ...row.slice(3)]);
    expect([old?.id, old?.atcud, old?.num]).toEqual(['500000001-FS_203_703440', '', 'FS 203/703440']);
    expect(parseRow(['x'])).toBeNull();
    expect(parseRow([...row.slice(0, 1), 'sem nif', ...row.slice(2)])).toBeNull();
    const i = inv as NonNullable<typeof inv>;
    expect(isVoid({ ...i, sit: 'Documento Anulado pelo Emitente' })).toBe(true);
    expect(isVoid({ ...i, tipo: 'Nota de crédito' })).toBe(true);
    expect(isVoid(i)).toBe(false);
  });
});

describe('matchInvoices e sugestões', () => {
  const link = matchInvoices(invs, exps);

  test('passo curto, passo largo com o emitente citado, sem casamento ao acaso', () => {
    expect(link.get(invs[0]?.id as string)?.xid).toBe('a');
    expect(link.get(invs[1]?.id as string)?.xid).toBe('b');
    expect(link.get(invs[2]?.id as string)?.tag).toBe('wide');
    expect(link.has(invs[3]?.id as string)).toBe(false);
  });

  test('anuladas são ignoradas', () => {
    const voided = { ...(invs[0] as (typeof invs)[number]), sit: 'Documento Anulado pelo Emitente' };
    expect(matchInvoices([voided], exps).size).toBe(0);
  });

  test('merchantSuggestions e merchantRecords', () => {
    const sug = merchantSuggestions(invs, link, exps);
    expect(sug).toHaveLength(1);
    const s = sug[0] as NonNullable<(typeof sug)[number]>;
    expect({ nif: s.nif, lk: s.lk, n: s.n, category: s.category, label: s.label, conf: s.conf }).toEqual({
      nif: '500000002',
      lk: 3,
      n: 4,
      category: 'Mercado',
      label: 'Supermercado',
      conf: 'alta',
    });
    expect(merchantRecords(sug, [])).toEqual([
      { id: '500000002', name: 'Mercearia Exemplo, Lda', category: 'Mercado' },
    ]);
    expect(merchantRecords(sug, ['500000002'])).toEqual([]);
    expect(merchantRecords([{ ...s, generic: true }], [])).toEqual([]);
  });

  test('invoiceRecord só leva expenseId com vínculo', () => {
    expect(invoiceRecord(invs[0] as (typeof invs)[number], link.get(invs[0]?.id as string)).expenseId).toBe('a');
    expect('expenseId' in invoiceRecord(invs[3] as (typeof invs)[number], undefined)).toBe(false);
  });
});
