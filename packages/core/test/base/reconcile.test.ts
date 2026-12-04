import { describe, expect, test } from 'vitest';
import { PROFILES, reconcile } from '../../src/base/reconcile.js';

const doc = (id: string, date: string, amountCents: number, issuerTokens?: string[]) => ({
  id,
  date,
  amountCents,
  ...(issuerTokens ? { issuerTokens } : {}),
});
const tgt = (id: string, date: string, amountCents: number, extra: { category?: string; text?: string } = {}) => ({
  id,
  date,
  amountCents,
  ...extra,
});

describe('reconcile', () => {
  test('um a um, candidato único = 1,0', () => {
    const m = reconcile([doc('d1', '2026-01-10', 500)], [tgt('t1', '2026-01-12', 500)], PROFILES.receipt, new Set());
    expect(m).toEqual([{ docId: 'd1', targetId: 't1', confidence: 1, step: 'short' }]);
  });
  test('um alvo só serve a um doc', () => {
    const m = reconcile(
      [doc('d1', '2026-01-10', 500), doc('d2', '2026-01-11', 500)],
      [tgt('t1', '2026-01-10', 500)],
      PROFILES.receipt,
    );
    expect(m).toHaveLength(1);
    expect(m[0]?.docId).toBe('d1');
  });
  test('desempate por distância, 0,8', () => {
    const m = reconcile(
      [doc('d1', '2026-01-10', 500)],
      [tgt('far', '2026-01-14', 500), tgt('near', '2026-01-11', 500)],
      PROFILES.fuel,
    );
    expect(m[0]).toMatchObject({ targetId: 'near', confidence: 0.8 });
  });
  test('prefere categoria Mercado antes da distância', () => {
    const m = reconcile(
      [doc('d1', '2026-01-10', 500)],
      [tgt('near', '2026-01-10', 500, { category: 'Lazer' }), tgt('shop', '2026-01-13', 500, { category: 'Mercado' })],
      PROFILES.receipt,
    );
    expect(m[0]?.targetId).toBe('shop');
  });
  test('excludeTaken respeita alvos já tomados; sem a flag ignora', () => {
    const d = [doc('d1', '2026-01-10', 500)];
    const t = [tgt('t1', '2026-01-10', 500)];
    expect(reconcile(d, t, PROFILES.qr, new Set(['t1']))).toEqual([]);
    expect(reconcile(d, t, PROFILES.receipt, new Set(['t1']))).toHaveLength(1);
  });
  test('janela assimétrica do efatura: -1..+5', () => {
    const d = [doc('d1', '2026-01-10', 500)];
    expect(reconcile(d, [tgt('a', '2026-01-09', 500)], PROFILES.efatura)).toHaveLength(1);
    expect(reconcile(d, [tgt('a', '2026-01-08', 500)], PROFILES.efatura)).toHaveLength(0);
    expect(reconcile(d, [tgt('a', '2026-01-15', 500)], PROFILES.efatura)).toHaveLength(1);
  });
  test('passo largo só com menção ao emitente, 0,6', () => {
    const t = [tgt('a', '2026-02-20', 500, { text: 'COMPRA Café Central 12' })];
    expect(reconcile([doc('d1', '2026-01-10', 500)], t, PROFILES.efatura)).toEqual([]);
    expect(reconcile([doc('d1', '2026-01-10', 500, ['cafe central'])], t, PROFILES.efatura)).toEqual([
      { docId: 'd1', targetId: 'a', confidence: 0.6, step: 'wide' },
    ]);
    expect(reconcile([doc('d1', '2026-01-10', 500, ['cafe central'])], t, PROFILES.coverflex)).toEqual([]);
  });
  test('tolerância de 1 cent no fuel e valor exato nos demais', () => {
    const d = [doc('d1', '2026-01-10', 500)];
    expect(reconcile(d, [tgt('a', '2026-01-10', 501)], PROFILES.fuel)).toHaveLength(1);
    expect(reconcile(d, [tgt('a', '2026-01-10', 501)], PROFILES.receipt)).toHaveLength(0);
  });
  test('card_payment 0..7 dias, só para frente', () => {
    const d = [doc('d1', '2026-01-10', 500)];
    expect(reconcile(d, [tgt('a', '2026-01-17', 500)], PROFILES.card_payment)).toHaveLength(1);
    expect(reconcile(d, [tgt('a', '2026-01-09', 500)], PROFILES.card_payment)).toHaveLength(0);
  });
  test('targetFilter', () => {
    const m = reconcile([doc('d1', '2026-01-10', 500)], [tgt('a', '2026-01-10', 500)], {
      ...PROFILES.receipt,
      targetFilter: () => false,
    });
    expect(m).toEqual([]);
  });
});
