import { describe, expect, test } from 'vitest';
import {
  findReceipt,
  linkQr,
  merchantOf,
  merchantRecord,
  parseQr,
  personOf,
  QrError,
} from '../../src/documents/qr-invoice.js';

const normal =
  'A:500000000*B:123456789*C:PT*D:FT*E:N*F:20260115*G:FT 2026A/123*H:ABCD1234-123*I1:PT*I2:0.00*I7:10.00*I8:2.30*N:2.30*O:12.30*Q:AbCd*R:1234';
const multi =
  'A:500000000*B:123456789*C:PT*D:FS*E:N*F:20261231*G:FS 1/9*H:XYZ-9*I1:PT*I2:5.00*I3:10.00*I4:0.60*I5:20.00*I6:1.20*I7:30.00*I8:6.90*N:8.70*O:73.70*Q:Zz9x*R:99';
const nBases =
  'A:500000000*B:999999990*C:PT*D:FT*E:N*F:20261121*G:FT R1/9*H:ZZ-9*I1:PT*I5:43.81*I6:5.69*I7:8.94*I8:2.06*N:52.75*O:60.50*Q:abcd*R:1';
const consumer = 'A:500000000*B:999999990*C:PT*D:FR*E:N*F:20260301*G:FR 1/2*H:0-2*N:0*O:5.50*Q:abcd*R:1';
const minimal = 'A:500000000*F:20260115*G:X 1*H:Z-1*O:3.00';

describe('parseQr', () => {
  test('QR normal', () => {
    const rec = parseQr(normal);
    expect({ ...rec, raw: undefined }).toEqual({
      id: '500000000-ABCD1234-123',
      nif: '500000000',
      date: '2026-01-15',
      type: 'FT',
      number: 'FT 2026A/123',
      atcud: 'ABCD1234-123',
      totalNetCents: 1000,
      totalVatCents: 230,
      totalCents: 1230,
      check: 'ok',
      buyer: '123456789',
      raw: undefined,
    });
    expect(rec.raw).toBe(normal);
  });

  test('IVA = soma dos campos por taxa', () => {
    const rec = parseQr(multi);
    expect([rec.totalCents, rec.totalVatCents, rec.totalNetCents, rec.date]).toEqual([7370, 870, 6500, '2026-12-31']);
  });

  test('emitente que põe em N a soma das bases', () => {
    const rec = parseQr(nBases);
    expect([rec.totalVatCents, rec.totalNetCents, rec.totalCents]).toEqual([775, 5275, 6050]);
  });

  test('consumidor final e QR mínimo', () => {
    const rec = parseQr(consumer);
    expect([rec.totalCents, rec.totalNetCents, rec.type]).toEqual([550, 550, 'FR']);
    const min = parseQr(minimal);
    expect([min.totalVatCents, min.totalNetCents, min.type]).toEqual([null, null, null]);
  });

  test('erros claros', () => {
    const bad = (s: string, re: RegExp) =>
      expect(() => parseQr(s)).toThrow(expect.objectContaining({ message: expect.stringMatching(re) }));
    bad('', /vazio/);
    bad('https://exemplo.pt/x', /Campo desconhecido/);
    bad('texto solto', /Não é um QR/);
    bad(`${normal}*Z:1`, /desconhecido/);
    bad(normal.replace('*H:ABCD1234-123', ''), /obrigatório H/);
    bad(normal.replace('O:12.30', 'O:12,30'), /inválido em O/);
    bad(normal.replace('F:20260115', 'F:20260230'), /Data inválida/);
    bad(normal.replace('A:500000000', 'A:5000'), /NIF/);
    bad(`${normal}*A:500000000`, /repetido/);
    expect(() => parseQr('')).toThrow(QrError);
  });

  test('conferência das bases e nota de crédito negativa', () => {
    expect(parseQr(nBases).check).toBe('ok');
    expect(parseQr(nBases.replace('I8:2.06', 'I8:9.06')).check).toBe('diff');
    expect(parseQr(minimal).check).toBeNull();
    const nc = parseQr(nBases.replace('D:FT', 'D:NC'));
    expect([nc.totalCents, nc.totalVatCents, nc.totalNetCents]).toEqual([-6050, -775, -5275]);
    expect(parseQr(nBases.replace('D:FT', 'D:NC').replace('O:60.50', 'O:-60.50')).totalCents).toBe(-6050);
  });

  test('comprador', () => {
    expect(parseQr(nBases).buyer).toBeNull();
    expect(parseQr(nBases.replace('B:999999990', 'B:123456789')).buyer).toBe('123456789');
    expect(parseQr(minimal).buyer).toBeNull();
  });
});

describe('linkQr', () => {
  const q = (id: string, date: string, totalCents: number, extra: { expenseId?: string } = {}) => ({
    id,
    date,
    totalCents,
    ...extra,
  });
  const ex = (id: string, date: string, amountCents: number) => ({ id, date, amountCents, category: 'Mercado' });

  test('um gasto por fatura, o mais próximo', () => {
    const m = linkQr(
      [q('a', '2026-01-10', 1230), q('b', '2026-01-10', 1230)],
      [ex('e1', '2026-01-12', 1230), ex('e2', '2026-01-20', 1230)],
    );
    expect(m.get('a')?.id).toBe('e1');
    expect(m.has('b')).toBe(false);
  });

  test('mantém o vínculo existente e liga o outro ao próximo livre', () => {
    const m = linkQr(
      [q('a', '2026-01-10', 1230, { expenseId: 'e1' }), q('b', '2026-01-10', 1230)],
      [ex('e1', '2026-01-10', 1230), ex('e3', '2026-01-11', 1230)],
    );
    expect(m.get('a')?.id).toBe('e1');
    expect(m.get('b')?.id).toBe('e3');
  });

  test('exclui lançamentos já tomados e nota de crédito não liga', () => {
    expect(linkQr([q('a', '2026-01-10', 1230)], [ex('e1', '2026-01-10', 1230)], ['e1']).size).toBe(0);
    const nc = parseQr(nBases.replace('D:FT', 'D:NC'));
    expect(linkQr([nc], [ex('e1', '2026-11-21', 6050)]).size).toBe(0);
  });
});

describe('extras', () => {
  test('findReceipt: mesma data e mesmo valor pago', () => {
    const qr = parseQr(nBases);
    expect(findReceipt(qr, [{ id: 'r', date: '2026-11-21', paidCents: 6050 }])?.id).toBe('r');
    expect(findReceipt(qr, [{ id: 'r', date: '2026-11-20', paidCents: 6050 }])).toBeNull();
    expect(
      findReceipt(parseQr(nBases.replace('D:FT', 'D:NC')), [{ id: 'r', date: '2026-11-21', paidCents: 6050 }]),
    ).toBeNull();
  });

  test('comerciante e pessoa por NIF', () => {
    expect(merchantOf([{ id: '500000000', name: 'X' }], '500000000')?.name).toBe('X');
    expect(merchantOf([], '1')).toBeNull();
    const ok = merchantRecord({ nif: '500000000', name: '  Loja   Exemplo ', category: 'Mercado' });
    expect(ok.ok && ok.rec.name).toBe('Loja Exemplo');
    expect(merchantRecord({ nif: '5', name: 'x', category: '' })).toEqual({ ok: false, error: 'nif' });
    expect(merchantRecord({ nif: '500000000', name: ' ', category: '' })).toEqual({ ok: false, error: 'name' });
    expect(personOf([{ id: '123456789', name: 'P' }], '123456789')?.name).toBe('P');
    expect(personOf([], '1')).toBeNull();
  });
});
