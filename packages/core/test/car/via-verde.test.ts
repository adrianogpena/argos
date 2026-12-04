import { describe, expect, it } from 'vitest';
import { isoDate, kindOf, minutes, parseCsv, placeOf, summarize } from '../../src/car/index.js';

const HEAD =
  'IDENTIFICADOR;MATRÍCULA;REFERÊNCIA MB;DATA ENTRADA;HORA ENTRADA;ENTRADA;DATA SAÍDA;HORA SAÍDA;SAÍDA;VALOR;VALOR DESCONTO;TAXA IVA;OPERADOR;SERVIÇO;DATA PAGAMENTO;CARTAO N.º;';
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

describe('via-verde', () => {
  it('isoDate and kindOf', () => {
    expect(isoDate('13-01-2024')).toBe('2024-01-13');
    expect(isoDate('--')).toBe('');
    expect(kindOf('Portagens')).toBe('toll');
    expect(kindOf('Estacionamento em Parques')).toBe('parking');
    expect(kindOf('Parques de Estacionamento')).toBe('parking');
    expect(kindOf('Estacionamento de Rua Mobilidade')).toBe('street');
    expect(kindOf('31')).toBe('street');
    expect(kindOf('Transacção Via Verde', 'VIA VERDE PORTUGAL (VV)')).toBe('fee');
  });

  it('parseCsv: passages, single gantry, no date, dd-mm-yyyy dates', () => {
    const { rows, skipped } = parseCsv(CSV);
    expect(rows.length).toBe(6);
    expect(skipped.length).toBe(0);
    const r = rows as NonNullable<(typeof rows)[number]>[];
    expect(r[0]?.kind).toBe('toll');
    expect(r[0]?.amountCents).toBe(390);
    expect(r[0]?.entry).toBe('Praça A');
    expect(minutes(r[0] as (typeof r)[number])).toBe(22);
    expect(r[1]?.date).toBe('2024-01-14');
    expect(r[1]?.time).toBe('17:37');
    expect(placeOf(r[1] as (typeof r)[number])).toBe('Pórtico Único');
    expect(minutes(r[1] as (typeof r)[number])).toBeNull();
    expect(r[2]?.date).toBe('2024-02-07');
    expect(r[2]?.approx).toBe(true);
    expect(r[3]?.date).toBe('2024-02-12');
    expect(r[3]?.kind).toBe('parking');
    expect(r[3]?.payDate).toBe('2024-02-21');
    expect(minutes(r[3] as (typeof r)[number])).toBe(90);
    expect(r[4]?.kind).toBe('street');
    expect(r[5]?.kind).toBe('fee');
  });

  it('parseCsv: stable id; no header gives empty', () => {
    const a = parseCsv(CSV).rows;
    const b = parseCsv(CSV).rows;
    expect(a.map((r) => r.id)).toEqual(b.map((r) => r.id));
    expect(new Set(a.map((r) => r.id)).size).toBe(6);
    expect(parseCsv('nada').rows).toEqual([]);
    expect(a[0]?.id).toMatch(/^vv-2024-01-13-0956-[0-9a-z]+$/);
  });

  it('ids equal the v1 ids', async () => {
    const v1 = await import(new URL('../../../../lib/via-verde.js', import.meta.url).href);
    expect(parseCsv(CSV).rows.map((r) => r.id)).toEqual(v1.parseCsv(CSV).rows.map((r: { id: string }) => r.id));
  });

  it('summarize: totals per month and kind, top places without the annual fee', () => {
    const s = summarize(parseCsv(CSV).rows);
    expect(s.n).toBe(6);
    expect(s.totalCents).toBe(2075);
    expect(s.months[0]?.month).toBe('2024-09');
    expect(s.months[0]?.fee).toBe(1335);
    const jan = s.months.find((m) => m.month === '2024-01');
    expect(jan?.toll).toBe(450);
    expect(jan?.n).toBe(2);
    expect(s.places.every((p) => p.kind !== 'fee')).toBe(true);
    expect(s.places[0]?.place).toBe('Praça A > Praça B');
  });
});
