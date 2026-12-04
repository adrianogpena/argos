import { describe, expect, test } from 'vitest';
import { matchInvoices, parseRow } from '../../src/documents/efatura.js';
import { fuelLinks } from '../../src/documents/fuel-link.js';
import { linkQr } from '../../src/documents/qr-invoice.js';
import { linkExpenses, parseReceipt } from '../../src/documents/receipt.js';
import type { Expense } from '../../src/money/index.js';
import { CONTINENTE, CONTINENTE_ONLINE, INTER, LIDL, PINGO } from './samples.js';

const v1 = (file: string) => import(/* @vite-ignore */ new URL(`../../../../lib/${file}`, import.meta.url).href);

const days = [
  '2026-03-01',
  '2026-03-02',
  '2026-03-03',
  '2026-03-05',
  '2026-03-07',
  '2026-03-09',
  '2026-03-12',
  '2026-03-20',
];
const euros = [10, 10, 11.5, 12.3, 20, 3.6];
const cases = Array.from({ length: 40 }, (_, k) => {
  const docs = Array.from({ length: 4 }, (_, i) => ({
    id: `d${i}`,
    date: days[(k + i * 3) % days.length] as string,
    paid: euros[(k + i) % euros.length] as number,
  }));
  const exps = Array.from({ length: 5 }, (_, i) => ({
    id: `e${i}`,
    date: days[(k * 2 + i * 5 + 1) % days.length] as string,
    amount: euros[(k + i * 2) % euros.length] as number,
    category: (k + i) % 3 === 0 ? 'Mercado' : 'Outros',
  }));
  return { docs, exps };
});

describe('equivalência com o v1', () => {
  test('parseReceipt dá os mesmos itens e totais', async () => {
    const old = await v1('receipt.js');
    for (const txt of [PINGO, INTER, LIDL, CONTINENTE, CONTINENTE_ONLINE]) {
      const a = old.parseReceipt(txt);
      const b = parseReceipt(txt);
      expect(b?.paidCents).toBe(Math.round(a.paid * 100));
      expect(b?.check.ok).toBe(a.check.ok);
      expect(b?.items.map((i) => [i.kind, i.name, i.netCents, i.vat])).toEqual(
        a.items.map((i: { kind: string; name: string; net: number; vat?: number }) => [
          i.kind,
          i.name,
          Math.round(i.net * 100),
          i.vat,
        ]),
      );
    }
  });

  test('linkExpenses e linkQr ligam os mesmos pares', async () => {
    const old = await v1('receipt.js');
    const oldQr = await v1('qr-invoice.js');
    for (const { docs, exps } of cases) {
      const a = old
        .linkExpenses(docs, exps)
        .pairs.map((p: { receiptId: string; expenseId: string }) => [p.receiptId, p.expenseId])
        .sort();
      const b = linkExpenses(
        docs.map((d) => ({ id: d.id, date: d.date, paidCents: Math.round(d.paid * 100) })),
        exps.map((e) => ({ id: e.id, date: e.date, amountCents: Math.round(e.amount * 100), category: e.category })),
      )
        .pairs.map((p) => [p.receiptId, p.expenseId])
        .sort();
      expect(b).toEqual(a);
      const qa = [
        ...oldQr
          .linkQr(
            docs.map((d) => ({ id: d.id, date: d.date, total: d.paid })),
            exps,
            ['e0'],
          )
          .entries(),
      ]
        .map(([id, e]: [string, { id: string }]) => [id, e.id])
        .sort();
      const qb = [
        ...linkQr(
          docs.map((d) => ({ id: d.id, date: d.date, totalCents: Math.round(d.paid * 100) })),
          exps.map((e) => ({ id: e.id, date: e.date, amountCents: Math.round(e.amount * 100), category: e.category })),
          ['e0'],
        ).entries(),
      ]
        .map(([id, e]) => [id, e.id])
        .sort();
      expect(qb).toEqual(qa);
    }
  });

  test('matchInvoices liga as mesmas faturas', async () => {
    const old = await v1('efatura.js');
    const mk = (n: number, date: string, total: number) =>
      parseRow([
        '',
        '500000002 - Mercearia Exemplo, Lda',
        `FS 1/${n} / ZZ-${n}`,
        'Fatura simplificada',
        date,
        `${String(total).replace('.', ',')} €`,
        '0,00 €',
        '0,00 €',
        'Registado',
      ]);
    const invs = [
      mk(1, '2026-03-01', 10),
      mk(2, '2026-03-02', 20),
      mk(3, '2026-03-20', 30.5),
      mk(4, '2026-04-01', 7.77),
    ].filter((i): i is NonNullable<typeof i> => i !== null);
    const exps = [
      { id: 'a', date: '2026-03-02', amount: 10, note: 'COMPRA 5061 MERCEARIA EXEMPLO' },
      { id: 'b', date: '2026-03-03', amount: 20, note: 'COMPRA 5061 MERCEARIA EXEMPLO' },
      { id: 'c', date: '2026-04-10', amount: 30.5, note: 'DD MERCEARIA EXEMPLO 123' },
      { id: 'd', date: '2026-04-20', amount: 7.77, note: 'COMPRA 5061 UBER TRIP' },
    ];
    const a = old.matchInvoices(
      invs.map((i) => ({ ...i, total: i.totalCents / 100 })),
      exps,
    );
    const b = matchInvoices(
      invs,
      exps.map((e) => ({ id: e.id, date: e.date, amountCents: Math.round(e.amount * 100), note: e.note })),
    );
    const norm = (m: Map<string, { xid: string; d: number; tag: string }>) =>
      [...m].map(([id, l]) => [id, l.xid, l.d, l.tag]).sort();
    expect(norm(b)).toEqual(norm(a));
  });

  test('fuelLinks recategoriza os mesmos lançamentos', async () => {
    const old = await v1('fuel-link.js');
    for (const { docs, exps } of cases) {
      const a = old
        .fuelLinks(
          docs.map((d) => ({ date: d.date, total: d.paid })),
          exps,
        )
        .updates.map((u: { id: string }) => u.id)
        .sort();
      const expenses: Expense[] = exps.map((e) => ({
        id: e.id,
        date: e.date,
        amountCents: Math.round(e.amount * 100),
        category: e.category,
        note: '',
        need: '',
      }));
      const b = fuelLinks(
        docs.map((d) => ({ date: d.date, totalCents: Math.round(d.paid * 100) })),
        expenses,
      )
        .updates.map((u) => u.id)
        .sort();
      expect(b).toEqual(a);
    }
  });
});
