import { describe, expect, test } from 'vitest';
import { linkPayments as linkPaymentsV1 } from '../../../../lib/card-month.js';
import { PROFILES } from '../../src/base/reconcile.js';
import {
  buildCardRecords,
  CARD_PAYMENT_KEYS,
  type CardLineRecord,
  cardEntries,
  cardPaymentProfile,
  cardReport,
  checkStatement,
  impliedTan,
  kindOf,
  lineRecords,
  linkPayments,
  parseCardText,
  statementRecord,
} from '../../src/card/card-month.js';
import { descKey } from '../../src/money/classify.js';
import type { BankLine } from '../../src/money/types.js';

const OLD = `EXTRATO VISA CLASSIC ACTIVOBANK N. 2030/001
RESUMO DA CONTA
Extrato de: 2030/03/01 a 2030/03/31 Moeda: EUR
Emissão do Extrato Anterior: 2030/02/28 Data de Pagamento: 2030/04/11
Emissão do Extrato Atual: 2030/03/30 Opção de Pagamento: 15 %
Conta Cartão: 000000-0000000-00-0 Total a Pagar: 50.00
Mínimo a Pagar: 10.00
Limite de Crédito: 1 500.00
TAN Pagamento Percentual: 16.000%
RESUMO DE MOVIMENTOS
Saldo em Dívida à Data do
Extrato Anterior
Créditos Débitos Saldo em Dívida à Data do
Extrato Atual
100.00 30.00 51.00 121.00
IMPUTAÇÃO DOS VALORES PAGOS NO PERÍODO EXTRATADO
Amortização
de Capital
Juros Imposto do Selo
/IVA
Comissões
/Despesas
Valor Total
Pagamento 30.00
Pagamento Percentual 28.50 1.20 0.30 0.00 30.00
DETALHE DE MONTANTES EM DÍVIDA
Pagamento Percentual Valor Total
121.00 121.00
INFORMAÇÃO SOBRE O PRÓXIMO PAGAMENTO
Amortização
de Capital
Juros Imposto do Selo
/IVA
Comissões
/Despesas
Valor Total
Total a Pagar 48.00 1.00 0.04 0.96 50.00
Pagamento Percentual 48.00 1.00 0.04 0.96 50.00
Pagamento Percentual: Até 8 dias antes da data do débito pode alterar a sua 'opção de pagamento'
DETALHE DOS MOVIMENTOS
Data
Movimento
Data
Valor Descritivo Rede Débito Crédito
2030/03/02 2030/03/03 COMPRA 1234 MERCADO EXEMPLO PORTO 40.00
VIS
2030/03/01 2030/03/10 >PAGAMENTO CARTAO DE CREDITO 30.00
2030/03/15 2030/03/15 PAGSERV AGUA EXEMPLO 12345/678 IFTH 9.00
2030/03/20 2030/03/20 TAXA LIMITE EXCEDIDO 0.96
2030/03/31 2030/03/30 DEBITO JUROS 1.00
2030/03/31 2030/03/30 IMPOSTO DO SELO S/CRED 863.08 0.04
Banco ActivoBank, S.A. - Sede: Rua Exemplo
`;
const NEW = `EXTRATO VISA CLASSIC ACTIVOBANK N. 2030/002
RESUMO DA CONTA
Extrato de: 2030/04/01 a 2030/04/30 Moeda: EUR
Emissão do Extrato Anterior: 2030/03/30 Data de Pagamento: 2030/05/11
Emissão do Extrato Atual: 2030/04/29 Opção de Pagamento: 15 %
Total a Pagar: 20.00
TAN Pagamento Percentual: 17.400%
RESUMO DE MOVIMENTOS
Créditos Débitos Saldo em Dívida à Data
do Extrato Atual
1 121.00 50.00 25.50 1 096.50
DETALHE DOS MOVIMENTOS
Data
Mov.
Data
Valor
Descritivo Rede Débito Crédito
04/02 04/03 COMPRA 1234 CAFE EXEMPLO
LISBOA
VIS 15.50
Banco ActivoBank, S.A. - Sede: Rua Exemplo
Pág. 4 / 5
DETALHE DOS MOVIMENTOS
Data
Mov.
Data
Valor
Descritivo Rede Débito Crédito
04/05 04/06 COMPRA 1234 TUI 1 TUI VIS 10.00
04/01 04/10 >PAGAMENTO CARTAO CREDITO 50.00
`;

const first = <T>(a: T[]): T => a[0] as T;

describe('card-month', () => {
  test('parse layout antigo: cabeçalho, imputação, próximo pagamento e linhas', () => {
    const s = first(parseCardText(OLD));
    expect(s.stmt).toBe('2030-03');
    expect(s.n).toBe('2030/001');
    expect(s.tanBp).toBe(1600);
    expect(s.limitCents).toBe(150000);
    expect(s.optionPctBp).toBe(1500);
    expect(s.payDate).toBe('2030-04-11');
    expect(s.issue).toBe('2030-03-30');
    expect(s.totalDueCents).toBe(5000);
    expect(s.minDueCents).toBe(1000);
    expect([s.prevBalanceCents, s.creditsCents, s.debitsCents, s.balanceCents]).toEqual([10000, 3000, 5100, 12100]);
    expect(s.paid).toEqual({ capitalCents: 2850, interestCents: 120, stampCents: 30, feesCents: 0, totalCents: 3000 });
    expect(s.next.total).toEqual({
      capitalCents: 4800,
      interestCents: 100,
      stampCents: 4,
      feesCents: 96,
      totalCents: 5000,
    });
    expect(s.debtDetail).toEqual({ percent: 12100, total: 12100 });
    expect(s.lines.map((l) => [l.desc, l.amountCents, l.credit])).toEqual([
      ['COMPRA 1234 MERCADO EXEMPLO PORTO', 4000, false],
      ['PAGAMENTO CARTAO DE CREDITO', 3000, true],
      ['PAGSERV AGUA EXEMPLO 12345/678 IFTH', 900, false],
      ['TAXA LIMITE EXCEDIDO', 96, false],
      ['DEBITO JUROS', 100, false],
      ['IMPOSTO DO SELO S/CRED 863.08', 4, false],
    ]);
    expect(s.lines[1]?.valueDate).toBe('2030-03-10');
  });

  test('parse layout novo: datas MM/DD, descrição em duas linhas, rodapé e cabeçalho repetidos', () => {
    const s = first(parseCardText(NEW));
    expect(s.tanBp).toBe(1740);
    expect([s.prevBalanceCents, s.creditsCents, s.debitsCents, s.balanceCents]).toEqual([112100, 5000, 2550, 109650]);
    expect(s.lines.map((l) => [l.date, l.desc, l.amountCents])).toEqual([
      ['2030-04-02', 'COMPRA 1234 CAFE EXEMPLO LISBOA', 1550],
      ['2030-04-05', 'COMPRA 1234 TUI 1 TUI', 1000],
      ['2030-04-01', 'PAGAMENTO CARTAO CREDITO', 5000],
    ]);
  });

  test('texto com dois extratos vira dois registros', () => {
    expect(parseCardText(OLD + NEW)).toHaveLength(2);
  });

  test('kindOf', () => {
    expect(
      [
        'COMPRA 1 X',
        'DEBITO JUROS',
        'JUROS PAG FRACIONADO',
        'IMPOSTO DO SELO - JUROS',
        'TAXAS POSTOS COMBUSTIVEL',
        'PAGAMENTO CARTAO DE CREDITO',
        'LIMITE EXCEDIDO NO CARTAO DE CREDITO',
        'CRED. 7565 LOJA',
        'CASHBACK CAMPANHA X',
        'PAG.IGCP -123',
      ].map(kindOf),
    ).toEqual([
      'purchase',
      'interest',
      'interest',
      'stamp',
      'fee',
      'payment',
      'payment',
      'refund',
      'refund',
      'service',
    ]);
  });

  test('checkStatement: saldo, soma das linhas e imputação fecham; linha perdida é detectada', () => {
    const s = first(parseCardText(OLD));
    const c = checkStatement(s);
    expect(c.ok && c.balance && c.lines && c.imputation).toBe(true);
    const c2 = checkStatement({ ...s, lines: s.lines.slice(0, 2) });
    expect(c2.ok).toBe(false);
    expect(c2.balance).toBe(true);
    expect(c2.lines).toBe(false);
    expect(checkStatement({ ...s, balanceCents: 12105 }).balance).toBe(false);
  });

  test('lineRecords: ids estáveis e kind; statementRecord não leva as linhas', () => {
    const s = first(parseCardText(OLD));
    const a = lineRecords(s);
    const b = lineRecords(s);
    expect(a.map((x) => x.id)).toEqual(b.map((x) => x.id));
    expect(new Set(a.map((x) => x.id)).size).toBe(a.length);
    expect(a.map((x) => x.kind)).toEqual(['purchase', 'payment', 'service', 'fee', 'interest', 'stamp']);
    const r = statementRecord(s, { file: 'x.pdf', status: 'arquivado' });
    expect((r as Record<string, unknown>).lines).toBeUndefined();
    expect(r.nLines).toBe(6);
    expect(r.check.ok).toBe(true);
    expect(r.id).toBe('2030-03');
    expect(r.tanBp).toBe(1600);
  });

  test('cardEntries: compra e serviço na data; juros/selo/taxa como itens próprios; pagamento não é gasto', () => {
    const { entries } = cardEntries(lineRecords(first(parseCardText(OLD))));
    expect(entries.map((e) => [e.kind, e.amountCents, e.label || ''])).toEqual([
      ['purchase', 4000, ''],
      ['service', 900, ''],
      ['fee', 96, 'Taxa de limite excedido'],
      ['interest', 100, 'Juros do cartão'],
      ['stamp', 4, 'Imposto do selo do cartão'],
    ]);
  });

  test('cardEntries: estorno abate a compra do mesmo comerciante; sem compra fica informativo', () => {
    const L = [
      {
        date: '2030-05-01',
        valueDate: '2030-05-01',
        desc: 'COMPRA 1 LOJA EXEMPLO',
        amountCents: 1200,
        kind: 'purchase' as const,
        credit: false,
      },
      {
        date: '2030-05-05',
        valueDate: '2030-05-05',
        desc: 'CRED. 1 LOJA EXEMPLO',
        amountCents: 500,
        kind: 'refund' as const,
        credit: true,
      },
      {
        date: '2030-05-06',
        valueDate: '2030-05-06',
        desc: 'CASHBACK CAMPANHA',
        amountCents: 200,
        kind: 'refund' as const,
        credit: true,
      },
    ];
    const r = cardEntries(L);
    expect(r.entries[0]?.amountCents).toBe(700);
    expect(r.unmatchedRefunds).toHaveLength(1);
  });

  test('buildCardRecords: fixos confirmados, compras auto, regra vence, skip e duplicados', () => {
    const { entries } = cardEntries(lineRecords(first(parseCardText(OLD))));
    const a = buildCardRecords(entries);
    expect(a.records).toHaveLength(5);
    expect(a.records.every((r) => r.source === 'card' && r.card && r.id.startsWith('k'))).toBe(true);
    expect(a.records.filter((r) => r.ck).map((r) => [r.ck, r.category, r.auto])).toEqual([
      ['fee', 'Cartão de crédito', false],
      ['interest', 'Cartão de crédito', false],
      ['stamp', 'Cartão de crédito', false],
    ]);
    expect(a.records.find((r) => r.amountCents === 4000)?.auto).toBe(true);
    const key = a.records.find((r) => r.amountCents === 4000)?.key as string;
    const rule = new Map([[key, { category: 'Mercado', need: 'essential' as const, tag: 'Supermercado' }]]);
    const b = buildCardRecords(entries, new Set([first(a.records).id]), rule);
    expect(b.duplicates).toBe(1);
    const c = buildCardRecords(entries, new Set(), rule);
    expect(c.records.find((r) => r.amountCents === 4000)).toMatchObject({
      category: 'Mercado',
      need: 'essential',
      label: 'Supermercado',
      auto: false,
    });
    expect(buildCardRecords(entries, new Set(), new Map([[key, { skip: true }]])).skipped).toBe(1);
  });

  const card = (id: string, amountCents: number, valueDate: string): CardLineRecord => ({
    id,
    kind: 'payment',
    amountCents,
    valueDate,
    date: valueDate,
    desc: 'PAGAMENTO CARTAO',
    credit: true,
    stmt: '2030-03',
    seq: 1,
  });
  const bank = (
    id: string,
    account: string,
    amountCents: number,
    date: string,
    desc: string,
    seq: number,
  ): BankLine => ({
    id,
    account,
    amountCents,
    date,
    desc,
    seq,
    stmt: '2030-03',
    file: 'x.pdf',
    balanceCents: 0,
  });

  test('linkPayments: liga por valor e data (até 7 dias), 1 para 1; pagamentos parciais no mês', () => {
    const cards = [card('k1', 3000, '2030-03-10'), card('k2', 3000, '2030-03-20'), card('k3', 9900, '2030-03-21')];
    const banks = [
      bank('b1', 'SIMPLES', -3000, '2030-03-12', 'VIS PAGAMENTO CARTAO DE CREDITO', 1),
      bank('b2', 'SIMPLES', -3000, '2030-03-20', 'VIS PAGAMENTO CARTAO CREDITO', 2),
      bank('b3', 'SIMPLES', -500, '2030-03-25', 'VIS LIMITE EXCEDIDO NO CARTAO DE CREDITO', 3),
      bank('b4', 'POUP', -9900, '2030-03-21', 'PAGAMENTO CARTAO CREDITO', 4),
    ];
    const r = linkPayments(cards, banks);
    expect(r.pairs.map((p) => [p.cardLineId, p.bankLineId])).toEqual([
      ['k1', 'b1'],
      ['k2', 'b2'],
    ]);
    expect(r.unmatchedCard.map((x) => x.id)).toEqual(['k3']);
    expect(r.unmatchedBank.map((x) => x.id)).toEqual(['b3']);
  });

  test('linkPayments: banco antes do cartão também liga (o v1 usava distância absoluta); 8 dias não', () => {
    const r = linkPayments(
      [card('k1', 3000, '2030-03-10'), card('k2', 3000, '2030-03-30')],
      [
        bank('b1', 'SIMPLES', -3000, '2030-03-07', 'VIS PAGAMENTO CARTAO DE CREDITO', 1),
        bank('b2', 'SIMPLES', -3000, '2030-04-07', 'VIS PAGAMENTO CARTAO DE CREDITO', 2),
      ],
    );
    expect(r.pairs.map((p) => [p.cardLineId, p.bankLineId])).toEqual([['k1', 'b1']]);
    expect(r.unmatchedCard.map((x) => x.id)).toEqual(['k2']);
  });

  test('linkPayments: empate de distância escolhe o primeiro por data e seq, como o v1', () => {
    const r = linkPayments(
      [card('k1', 3000, '2030-03-10')],
      [
        bank('bz', 'SIMPLES', -3000, '2030-03-11', 'VIS PAGAMENTO CARTAO CREDITO', 2),
        bank('ba', 'SIMPLES', -3000, '2030-03-09', 'VIS PAGAMENTO CARTAO CREDITO', 1),
      ],
    );
    expect(r.pairs.map((p) => p.bankLineId)).toEqual(['ba']);
  });

  test('equivalência com o linkPayments do v1 nos casos do teste v1 e nos de janela', () => {
    const cases: [CardLineRecord[], BankLine[]][] = [
      [
        [card('k1', 3000, '2030-03-10'), card('k2', 3000, '2030-03-20'), card('k3', 9900, '2030-03-21')],
        [
          bank('b1', 'SIMPLES', -3000, '2030-03-12', 'VIS PAGAMENTO CARTAO DE CREDITO', 1),
          bank('b2', 'SIMPLES', -3000, '2030-03-20', 'VIS PAGAMENTO CARTAO CREDITO', 2),
          bank('b3', 'SIMPLES', -500, '2030-03-25', 'VIS LIMITE EXCEDIDO NO CARTAO DE CREDITO', 3),
          bank('b4', 'POUP', -9900, '2030-03-21', 'PAGAMENTO CARTAO CREDITO', 4),
        ],
      ],
      [
        [card('k1', 3000, '2030-03-10'), card('k2', 3000, '2030-03-30')],
        [
          bank('b1', 'SIMPLES', -3000, '2030-03-07', 'VIS PAGAMENTO CARTAO DE CREDITO', 1),
          bank('b2', 'SIMPLES', -3000, '2030-04-07', 'VIS PAGAMENTO CARTAO DE CREDITO', 2),
        ],
      ],
      [
        [card('k1', 3000, '2030-03-10'), card('k2', 3000, '2030-03-10')],
        [
          bank('bz', 'SIMPLES', -3000, '2030-03-11', 'VIS PAGAMENTO CARTAO CREDITO', 2),
          bank('ba', 'SIMPLES', -3000, '2030-03-09', 'VIS PAGAMENTO CARTAO CREDITO', 1),
          bank('bc', 'SIMPLES', -3000, '2030-03-10', 'VIS PAGAMENTO CARTAO CREDITO', 3),
        ],
      ],
    ];
    for (const [c, b] of cases) {
      const v2 = linkPayments(c, b);
      const v1 = linkPaymentsV1(
        c.map((x) => ({ ...x, amount: x.amountCents / 100 })),
        b.map((x) => ({ ...x, amount: x.amountCents / 100 })),
      );
      expect(v2.pairs.map((p) => [p.cardLineId, p.bankLineId])).toEqual(
        v1.pairs.map((p: { cardLineId: string; bankLineId: string }) => [p.cardLineId, p.bankLineId]),
      );
      expect(v2.unmatchedCard.map((x) => x.id)).toEqual(v1.unmatchedCard.map((x: { id: string }) => x.id));
      expect(v2.unmatchedBank.map((x) => x.id)).toEqual(v1.unmatchedBank.map((x: { id: string }) => x.id));
    }
  });

  test('perfil local difere do de base só na janela absoluta e no filtro', () => {
    expect(PROFILES.card_payment.window).toEqual({ minDays: 0, maxDays: 7 });
    expect(cardPaymentProfile.window).toEqual({ minDays: 0, maxDays: 7, absolute: true });
    expect(cardPaymentProfile.amountTolCents).toBe(0);
  });

  test('CARD_PAYMENT_KEYS é a chave que o descKey gera para o pagamento no banco', () => {
    for (const d of [
      'VIS PAGAMENTO CARTAO DE CREDITO',
      'VIS PAGAMENTO CARTAO CREDITO',
      'VIS LIMITE EXCEDIDO NO CARTAO DE CREDITO',
    ]) {
      expect(CARD_PAYMENT_KEYS).toContain(descKey(d));
    }
  });

  test('cardReport: esperado x Gastos, pagamentos ligados', () => {
    const s = first(parseCardText(OLD));
    const lines = lineRecords(s);
    const { entries } = cardEntries(lines);
    const { records } = buildCardRecords(entries);
    const link = linkPayments(lines, [
      bank('b1', 'SIMPLES', -3000, '2030-03-11', 'VIS PAGAMENTO CARTAO DE CREDITO', 1),
    ]);
    const r = cardReport(s, lines, records, link);
    expect(r.check.ok).toBe(true);
    expect(r.expectedCents).toBe(5100);
    expect(r.inVault.totalCents).toBe(5100);
    expect(r.inVault.pending).toBe(2);
    expect(r.payments.linked).toBe(1);
    expect(r.byKind.purchase).toEqual({ n: 1, totalCents: 4000 });
  });

  test('impliedTan: juros ÷ saldo médio diário', () => {
    const s = {
      prevBalanceCents: 100000,
      prevIssue: '2030-01-01',
      issue: '2030-01-31',
      from: '2030-01-01',
      to: '2030-01-31',
      plans: [],
    };
    const r = impliedTan(s, [
      {
        kind: 'interest',
        amountCents: 1000,
        credit: false,
        date: '2030-01-30',
        valueDate: '2030-01-30',
        desc: 'DEBITO JUROS',
      },
    ]);
    expect(Math.abs((r?.ratePct ?? 0) - (1000 / ((100000 * 30) / 365)) * 100)).toBeLessThan(1e-9);
    expect(impliedTan({ ...s, plans: [{}] }, [])).toBeNull();
  });
});
