import { describe, expect, it } from 'vitest';
import {
  apiLineKey,
  apiSeq,
  byMonth,
  type EbTransaction,
  maskBankPayload,
  type OpenLine,
  openLine,
  parseAmountCents,
  pickBalanceCents,
  shiftDay,
} from '../../src/money/index.js';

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

describe('chave da linha da API', () => {
  const line = (over: Partial<OpenLine> = {}): OpenLine => ({
    date: '2026-12-01',
    desc: 'LOJA',
    amountCents: -1250,
    ...over,
  });

  it('conta à ordem: a referência identifica, sem depender de data, valor ou descrição', () => {
    const a = apiLineKey('cash', '••1234', line({ ref: 'r1' }), new Map());
    const b = apiLineKey('cash', '••1234', line({ ref: 'r1', desc: 'OUTRA', amountCents: -1 }), new Map());
    expect(a).toBe(b);
    expect(apiLineKey('cash', '••9999', line({ ref: 'r1' }), new Map())).not.toBe(a);
  });

  it('cartão: ignora a referência (muda a cada consulta) e usa o conteúdo', () => {
    const a = apiLineKey('card', '••5678', line({ ref: 'r1' }), new Map());
    const b = apiLineKey('card', '••5678', line({ ref: 'r2' }), new Map());
    expect(a).toBe(b);
  });

  it('sem referência: lançamentos idênticos no mesmo dia ganham contador', () => {
    const seen = new Map<string, number>();
    const k1 = apiLineKey('cash', '••1234', line(), seen);
    const k2 = apiLineKey('cash', '••1234', line(), seen);
    expect(k1).not.toBe(k2);
    expect(apiLineKey('cash', '••1234', line(), new Map())).toBe(k1);
  });

  it('seq cresce com o dia e com a posição no dia', () => {
    expect(apiSeq('2026-12-02', 0)).toBeGreaterThan(apiSeq('2026-12-01', 999));
    expect(apiSeq('2026-12-01', 3)).toBeGreaterThan(apiSeq('2026-12-01', 2));
  });
});

describe('openLine por tipo de conta', () => {
  const card = {
    status: 'BOOK',
    booking_date: '2026-12-10',
    transaction_date: '2026-12-03',
    entry_reference: 'ref-1',
    transaction_amount: { amount: '8.00', currency: 'EUR' },
    credit_debit_indicator: 'DBIT',
    remittance_information: ['COMPRA EXEMPLO'],
  };
  it('cartão usa a data da compra; conta à ordem usa a do lançamento', () => {
    expect(openLine(card, 'card')?.date).toBe('2026-12-03');
    expect(openLine(card, 'cash')?.date).toBe('2026-12-10');
  });
  it('devolve a referência e aceita campos extras nulos', () => {
    expect(openLine(card)?.ref).toBe('ref-1');
    const nulls = { ...card, entry_reference: null, transaction_date: null, creditor: null, note: null };
    expect(openLine(nulls as EbTransaction, 'card')).toMatchObject({ date: '2026-12-10' });
    expect(openLine(nulls as EbTransaction)?.ref).toBeUndefined();
  });
});

describe('dados guardados do banco', () => {
  it('mascara o IBAN em qualquer nível e deixa o resto', () => {
    const out = maskBankPayload({
      a: { iban: 'PT50000000000000000001234' },
      l: ['x PT50000000000000000009999 y'],
      n: 5,
    });
    expect(JSON.stringify(out)).not.toContain('PT5000');
    expect(JSON.stringify(out)).toContain('••1234');
    expect(JSON.stringify(out)).toContain('••9999');
    expect((out as { n: number }).n).toBe(5);
  });
  it('lê o saldo pelo tipo e devolve null se faltar', () => {
    const b = {
      balances: [
        { balance_type: 'ITAV', balance_amount: { amount: '1.00' } },
        { balance_type: 'CLBD', balance_amount: { amount: '12.34' } },
      ],
    };
    expect(pickBalanceCents(b, 'CLBD')).toBe(1234);
    expect(pickBalanceCents(b, 'XPCD')).toBeNull();
    expect(pickBalanceCents(null, 'CLBD')).toBeNull();
    expect(pickBalanceCents({}, 'CLBD')).toBeNull();
  });
});
