import { describe, expect, test } from 'vitest';
import { addMonths, daysBetween, monthOf, nowLisbonParts, todayLisbon } from '../../src/base/dates.js';
import { bankId, fnv1a36, newId } from '../../src/base/ids.js';
import { formatEUR, fromCents, parseCents, parseNum, toCents } from '../../src/base/money.js';
import { plain } from '../../src/base/text.js';

describe('money', () => {
  test('cents', () => {
    expect(toCents(12.34)).toBe(1234);
    expect(toCents((1.005 * 100) / 100)).toBe(Math.round(1.005 * 100));
    expect(fromCents(1234)).toBe(12.34);
    expect(formatEUR(123456).replace(/\s/g, ' ')).toMatch(/1\.234,56/);
  });
  test('parseNum', () => {
    expect(parseNum('1.234,56')).toBe(1234.56);
    expect(parseNum('1234,56')).toBe(1234.56);
    expect(parseNum('1234.56')).toBe(1234.56);
    expect(parseNum('')).toBeNaN();
    expect(parseNum('abc')).toBeNaN();
    expect(parseCents('12,5')).toBe(1250);
  });
});

test('plain', () => {
  expect(plain('Ação Çafé ÉÀ')).toBe('acao cafe ea');
});

describe('ids', () => {
  test('fnv1a36 estável', () => {
    expect(fnv1a36('')).toBe((0x811c9dc5).toString(36));
    expect(fnv1a36('a')).toBe(fnv1a36('a'));
  });
  test('newId', () => {
    expect(newId()).not.toBe(newId());
  });
  test('bankId igual ao v1', async () => {
    const v1 = (await import(new URL('../../../../lib/classify.js', import.meta.url).href)) as {
      bankId: (d: string, a: number, s: string, m?: Map<string, number>) => string;
    };
    const words = ['Pingo Doce', 'Compra Câmara', 'Ação  Café', 'MB WAY joão', 'Pagamento Serviços', 'Intermarché 123'];
    const seenA = new Map<string, number>();
    const seenB = new Map<string, number>();
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    };
    for (let i = 0; i < 200; i++) {
      const date = `2026-${String(1 + (rnd() % 12)).padStart(2, '0')}-${String(1 + (rnd() % 28)).padStart(2, '0')}`;
      const cents = (rnd() % 20000) - 5000;
      const desc = `${words[rnd() % words.length]} ${rnd() % 3}`;
      expect(bankId(date, cents, desc, seenA)).toBe(v1.bankId(date, cents / 100, desc, seenB));
    }
  });
});

describe('dates', () => {
  test('todayLisbon verão: 23:30 UTC já é dia seguinte', () => {
    expect(todayLisbon(new Date('2026-07-10T23:30:00Z'))).toBe('2026-07-11');
    expect(todayLisbon(new Date('2026-07-10T22:30:00Z'))).toBe('2026-07-10');
  });
  test('todayLisbon inverno: 23:30 UTC ainda é o mesmo dia', () => {
    expect(todayLisbon(new Date('2026-12-10T23:30:00Z'))).toBe('2026-12-10');
    expect(nowLisbonParts(new Date('2026-12-10T00:05:00Z')).hour).toBe(0);
  });
  test('months and days', () => {
    expect(monthOf('2026-03-09')).toBe('2026-03');
    expect(addMonths('2026-11', 3)).toBe('2027-02');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(daysBetween('2026-02-27', '2026-03-02')).toBe(3);
    expect(daysBetween('2026-03-02', '2026-02-27')).toBe(-3);
  });
});
