import { describe, expect, it } from 'vitest';
import { byMonth, openLine, parseAmountCents, shiftDay } from '../../src/money/index.js';

describe('parseAmountCents', () => {
  it('aceita ponto, vírgula e número', () => {
    expect(parseAmountCents('12.34')).toBe(1234);
    expect(parseAmountCents('12,3')).toBe(1230);
    expect(parseAmountCents(5)).toBe(500);
    expect(parseAmountCents('-0.05')).toBe(-5);
  });
  it('recusa lixo', () => {
    expect(parseAmountCents('abc')).toBeNull();
    expect(parseAmountCents('1.234')).toBeNull();
    expect(parseAmountCents(undefined)).toBeNull();
  });
});

describe('openLine', () => {
  const base = {
    status: 'BOOK',
    booking_date: '2026-11-03',
    transaction_amount: { amount: '12.50', currency: 'EUR' },
    credit_debit_indicator: 'DBIT',
    creditor: { name: 'Loja Exemplo' },
    remittance_information: ['COMPRA 1234'],
  };
  it('saída vira valor negativo com a descrição montada', () => {
    expect(openLine(base)).toEqual({ date: '2026-11-03', desc: 'Loja Exemplo COMPRA 1234', amountCents: -1250 });
  });
  it('entrada usa o nome de quem pagou e fica positiva', () => {
    const l = openLine({
      ...base,
      credit_debit_indicator: 'CRDT',
      debtor: { name: 'Empresa Exemplo' },
      creditor: null,
    });
    expect(l).toMatchObject({ amountCents: 1250, desc: 'Empresa Exemplo COMPRA 1234' });
  });
  it('pendente, cancelado, sem data, sem valor ou sem descrição são descartados', () => {
    expect(openLine({ ...base, status: 'PDNG' })).toBeNull();
    expect(openLine({ ...base, status: 'CNCL' })).toBeNull();
    expect(openLine({ ...base, booking_date: null })).toBeNull();
    expect(openLine({ ...base, transaction_amount: { amount: '0.00' } })).toBeNull();
    expect(openLine({ ...base, creditor: null, remittance_information: [] })).toBeNull();
  });
  it('usa value_date quando falta booking_date', () => {
    expect(openLine({ ...base, booking_date: null, value_date: '2026-11-05' })).toMatchObject({
      date: '2026-11-05',
      valueDate: '2026-11-05',
    });
  });
});

describe('datas', () => {
  it('shiftDay e byMonth', () => {
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    const m = byMonth([{ date: '2026-10-31' }, { date: '2026-11-01' }, { date: '2026-11-02' }]);
    expect([...m.keys()]).toEqual(['2026-10', '2026-11']);
    expect(m.get('2026-11')).toHaveLength(2);
  });
});
