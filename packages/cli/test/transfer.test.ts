import { describe, expect, it } from 'vitest';
import { harness } from '../../api/test/helpers.js';
import type { Send } from '../src/device.js';
import { exportAll, push, splitBodies } from '../src/transfer.js';

const sendFor =
  (h: ReturnType<typeof harness>): Send =>
  (method, path, init) =>
    h.req(path, {
      method,
      ...(init?.token ? { token: init.token } : {}),
      ...(init?.body === undefined ? {} : { body: init.body }),
    });

const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    account: 'Conta',
    date: '2026-11-03',
    desc: `LOJA ${i}`,
    amountCents: -(i + 1),
  }));

describe('argos push/export', () => {
  it('divide em lotes de 500 repetindo stmt e file', () => {
    const b = splitBodies('bank-lines', JSON.stringify({ stmt: '2026-11', file: 'a.pdf', lines: lines(1001) }));
    expect(b.map((x) => (x.lines as unknown[]).length)).toEqual([500, 500, 1]);
    expect(b.every((x) => x.stmt === '2026-11' && x.file === 'a.pdf')).toBe(true);
  });

  it('leitura: lotes de 50 com os ids do arquivo inteiro', () => {
    const entries = Array.from({ length: 51 }, (_, i) => ({ media: { id: i + 1 } }));
    const b = splitBodies('reading', JSON.stringify({ entries }));
    expect(b.map((x) => (x.entries as unknown[]).length)).toEqual([50, 1]);
    expect(b.every((x) => (x.ids as unknown[]).length === 51)).toBe(true);
  });

  it('CSV da Via Verde: cada lote leva o cabeçalho', () => {
    const csv = ['lixo', 'IDENTIFICADOR;DATA', ...Array.from({ length: 501 }, (_, i) => `x${i};d`)].join('\n');
    const b = splitBodies('tolls', csv);
    expect(b).toHaveLength(2);
    expect(String(b[1]?.csv).startsWith('lixo\nIDENTIFICADOR;DATA\nx500')).toBe(true);
  });

  it('simula por padrão e grava com apply; exporta tudo', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    const send = sendFor(h);
    const text = JSON.stringify({ stmt: '2026-11', lines: lines(700) });
    const sim = await push(send, token, 'bank-lines', text, false);
    expect(sim).toMatchObject({ batches: 2, applied: false, counts: { new: 700 } });
    expect((h.d.prepare('SELECT count(*) AS n FROM bank_lines').get() as { n: number }).n).toBe(0);
    const real = await push(send, token, 'bank-lines', text, true);
    expect(real.applied).toBe(true);
    const all = await exportAll(send, token);
    expect(all.bank_lines).toHaveLength(700);
  });

  it('erro de lote mostra status e código', async () => {
    const h = harness();
    const { token } = await h.addDevice('cli');
    await expect(
      push(sendFor(h), token, 'bank-lines', JSON.stringify({ stmt: 'x', lines: lines(1) }), true),
    ).rejects.toThrow('lote 1/1: 400 validation');
  });
});
