import { describe, expect, it } from 'vitest';
import * as core from '../src/documents/index.js';
import { diffsBeyond, norm, toCoreShape } from './adapt.js';
import { genExpenses, MERCHANTS, pad, Rng } from './gen.js';
import { genContinente, genInter, genLidl, genPingo, genReceipt } from './gen-docs.js';
import { loadV1 } from './v1.js';

const r1 = await loadV1('receipt');
const q1 = await loadV1('qr-invoice');
const o1 = await loadV1('qr-ocr');
const e1 = await loadV1('efatura');
const c1 = await loadV1('coverflex');
const f1 = await loadV1('fuel-link');

const DOC_KEYS = [
  'unit',
  'gross',
  'discount',
  'net',
  'paid',
  'savings',
  'checkTotal',
  'savingsLines',
  'sum',
  'diff',
  'amount',
  'total',
  'totalNet',
  'totalVat',
];
const same = (a: unknown, b: unknown, extra: string[] = [], rename: Record<string, string> = {}) =>
  expect(norm(b)).toEqual(toCoreShape(a, [...DOC_KEYS, ...extra], rename));

const STR_DEFAULTS = ['date', 'time', 'doc', 'branch', 'payment', 'card', 'cardType'];
/** v1 leaves date/time/doc/branch/payment/card/cardType undefined when absent; core uses ''. */
function prepReceipt(v: Record<string, unknown> | null): unknown {
  if (!v) return v;
  const out: Record<string, unknown> = { ...v };
  for (const k of STR_DEFAULTS) if (out[k] === undefined) out[k] = '';
  return out;
}
const sameReceipt = (a: Record<string, unknown> | null, b: unknown) => {
  if (a === null) return expect(b).toBeNull();
  expect(norm(b)).toEqual(toCoreShape(prepReceipt(a), DOC_KEYS));
};

const texts: [string, string][] = [];
{
  const r = new Rng(81);
  for (let i = 0; i < 40; i++)
    texts.push(
      ['pingo', genPingo(r, 2026, r.int(1, 12), r.int(1, 28))],
      ['inter', genInter(r)],
      ['lidl', genLidl(r)],
      ['continente', genContinente(r)],
    );
}

describe('receipt parsers', () => {
  for (const store of ['pingo', 'inter', 'lidl', 'continente']) {
    it(`parseReceipt ${store}: 40 generated receipts`, () => {
      let ok = 0;
      for (const [s, t] of texts.filter(([s]) => s === store)) {
        const a = r1.parseReceipt(t);
        const b = core.parseReceipt(t);
        expect(a, `${s} v1 parse`).not.toBeNull();
        sameReceipt(a, b);
        if (a.check.ok) ok++;
      }
      expect(ok).toBeGreaterThan(30);
    });
  }
  it('parseReceipt: broken totals, empty and foreign text', () => {
    const r = new Rng(82);
    for (let i = 0; i < 30; i++) {
      const t = genPingo(r).replace(/TOTAL PAGO (\d+),/, 'TOTAL PAGO 9$1,');
      sameReceipt(r1.parseReceipt(t), core.parseReceipt(t));
    }
    for (const t of ['', 'outra loja\nArtigos', 'lixo']) expect(core.parseReceipt(t)).toBe(r1.parseReceipt(t));
    const extra = `Artigos\nRESTAURAÇÃO\nD PRATO EXEMPLO 5,00\nD SOBREMESA EXEMPLO 2,00\nDescontos Extra\nACOMPANHAMENTO (1,50)\nResumo\nTOTAL 7,00\nTOTAL PAGO 5,50\nPINGO DOCE\n1-X\n26-03-05 12:00:00 Per1\n003 2026-03-05 12:00 0\nFS 1/1`;
    sameReceipt(r1.parseReceipt(extra), core.parseReceipt(extra));
    const shaker = `Artigos\nMERCEARIA + PET FOOD\nE MAIO EXEMPLO 416G 4,84\nExclusivo POUPA Shaker (2,42)\nResumo\nTOTAL 4,84\nTOTAL PAGO 2,42\nPINGO DOCE\n1-X\n26-03-05 12:00:00 Per1\n003 2026-03-05 12:00 0\nFS 1/1`;
    sameReceipt(r1.parseReceipt(shaker), core.parseReceipt(shaker));
  });
  it('categorize and productKey over generated names and sections', () => {
    const names = [
      ...texts.flatMap(([, t]) =>
        (r1.parseReceipt(t)?.items ?? []).map((i: { name: string; section: string }) => [i.name, i.section] as const),
      ),
      ['XPTO DESCONHECIDO', 'BAZAR'],
      ['TAB.CHOC. LEITE 200G', ''],
      ['COCA-COLA ZERO 33CL', 'RESTAURAÇÃO'],
      ['Cama Animal Tam S Cast-0514713', ''],
      ['ENTRECOSTO ASSADO', ''],
    ] as const;
    expect(names.length).toBeGreaterThan(300);
    for (const [n, s] of names) {
      expect(core.categorize(n, s)).toEqual(r1.categorize(n, s));
      expect(core.productKey(n)).toBe(r1.productKey(n));
    }
    expect(core.UNCAT).toBe(r1.UNCAT);
    expect(core.NEED_OF).toEqual(r1.NEED_OF);
  });
  it('receiptRecords (updatedAt aside) and summarize', () => {
    for (const [, t] of texts.slice(0, 80)) {
      const pa = r1.parseReceipt(t);
      const pb = core.parseReceipt(t);
      const a = r1.receiptRecords(pa);
      const b = core.receiptRecords(pb as never);
      const strip = (o: { updatedAt?: number }) => ({ ...o, updatedAt: 0 });
      same(strip(a.receipt), strip(b.receipt as never), [], {});
      same(
        a.lines.map(strip),
        b.lines.map((l) => strip(l)),
      );
      same(r1.summarize(a.lines), core.summarize(b.lines as never), ['net'], {
        net: 'netCents',
        discount: 'discountCents',
        need: 'need',
        total: 'totalCents',
      });
    }
  });
  it('linkExpenses', () => {
    const r = new Rng(83);
    const rc = Array.from({ length: 60 }, (_, i) => ({
      id: `r${pad(i, 3)}`,
      date: `2026-03-${pad(r.int(1, 20))}`,
      paidCents: r.int(1, 8) * 150,
    })).sort((x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id));
    const ex = Array.from({ length: 70 }, (_, i) => ({
      id: `e${pad(i, 3)}`,
      date: `2026-03-${pad(r.int(1, 28))}`,
      amountCents: r.int(1, 8) * 150,
      category: r.pick(['Mercado', 'Lazer', 'mercado']),
    }));
    const a = r1.linkExpenses(
      rc.map((x) => ({ id: x.id, date: x.date, paid: x.paidCents / 100 })),
      ex.map((x) => ({ ...x, amount: x.amountCents / 100 })),
    );
    const b = core.linkExpenses(rc, ex);
    expect(a.pairs.length).toBeGreaterThan(10);
    const byRid = (ps: { receiptId: string }[]) => [...ps].sort((x, y) => x.receiptId.localeCompare(y.receiptId));
    expect(byRid(b.pairs)).toEqual(byRid(a.pairs));
    expect(b.unmatched.map((x) => x.id).sort()).toEqual(a.unmatched.map((x: { id: string }) => x.id).sort());
  });
  // Empate de data: vale a ordem de entrada, como no v1 (o core ordenava por id textual, 'r10' antes de 'r3').
  it('linkExpenses keeps input order for receipts on the same date: r3 then r10', () => {
    const rc = [
      { id: 'r3', date: '2026-03-05', paid: 5 },
      { id: 'r10', date: '2026-03-05', paid: 6 },
    ];
    const ex = [
      { id: 'e1', date: '2026-03-05', amount: 5, category: 'Mercado' },
      { id: 'e2', date: '2026-03-05', amount: 6, category: 'Mercado' },
    ];
    const a = r1.linkExpenses(rc, ex);
    const b = core.linkExpenses(
      rc.map((x) => ({ id: x.id, date: x.date, paidCents: x.paid * 100 })),
      ex.map((x) => ({ ...x, amountCents: x.amount * 100 })),
    );
    expect(b.pairs.map((p) => p.receiptId)).toEqual(a.pairs.map((p: { receiptId: string }) => p.receiptId));
  });
  // Mesmo empate, lado dos lançamentos: vale o primeiro na ordem de entrada.
  it('linkExpenses picks the first expense in input order on a tie: e3 then e10', () => {
    const rc = [{ id: 'r1', date: '2026-03-05', paid: 5 }];
    const ex = [
      { id: 'e3', date: '2026-03-05', amount: 5, category: 'Mercado' },
      { id: 'e10', date: '2026-03-05', amount: 5, category: 'Mercado' },
    ];
    const a = r1.linkExpenses(rc, ex);
    const b = core.linkExpenses(
      rc.map((x) => ({ id: x.id, date: x.date, paidCents: x.paid * 100 })),
      ex.map((x) => ({ ...x, amountCents: x.amount * 100 })),
    );
    expect(b.pairs[0]?.expenseId).toBe(a.pairs[0].expenseId);
  });
  it('priceVolume', () => {
    const r = new Rng(84);
    const mk = (n: number) =>
      Array.from({ length: n }, () => {
        const name = r.pick(['LEITE', 'PAO', 'ARROZ', 'DOCE', 'CAFE', 'MACA', 'QUEIJO', 'AGUA']);
        const w = r.chance(0.3);
        const qty = r.int(1, 5);
        return {
          kind: r.pick(['item', 'item', 'item', 'deposit']),
          store: r.pick(['X', 'Y']),
          pkey: name.toLowerCase(),
          name,
          qty,
          ...(w && { weightKg: r.int(100, 2000) / 1000 }),
          net: r.int(10, 900) / 100,
        };
      });
    for (let i = 0; i < 20; i++) {
      const A = mk(25);
      const B = mk(25);
      const cv = (ls: ReturnType<typeof mk>) => ls.map(({ net, ...l }) => ({ ...l, netCents: Math.round(net * 100) }));
      const byKey = (o: { common: { key: string }[] }) => ({
        ...o,
        common: [...o.common].sort((x, y) => x.key.localeCompare(y.key)),
      });
      const exp = toCoreShape(
        byKey(r1.priceVolume(A, B)),
        ['priceEffect', 'volumeEffect', 'pA', 'pB', 'price', 'volume', 'newProducts', 'dropped', 'totalA', 'totalB'],
        {
          priceEffect: 'priceEffectCents',
          volumeEffect: 'volumeEffectCents',
          pA: 'pACents',
          pB: 'pBCents',
          price: 'priceCents',
          volume: 'volumeCents',
          newProducts: 'newProductsCents',
          dropped: 'droppedCents',
          totalA: 'totalACents',
          totalB: 'totalBCents',
        },
      );
      expect(diffsBeyond(norm(byKey(core.priceVolume(cv(A) as never, cv(B) as never) as never)), exp, 2)).toEqual([]);
    }
  });
  // Decisão: o core arredonda os centavos uma vez, no fim; o v1 arredondava o preço unitário em euros (8,21 / 2 = 4,105 -> 4,11) antes.
  it('priceVolume volume effect on a half-cent unit price: 2 x 8.21 then 1 unit', () => {
    const L = (qty: number, net: number) => ({ kind: 'item', store: 'X', pkey: 'maca', name: 'MACA', qty, net });
    const b = core.priceVolume([{ ...L(2, 0), netCents: 821 }] as never, [{ ...L(1, 0), netCents: 500 }] as never);
    expect(b.volumeCents).toBe(-410);
  });
});

function genQr(r: Rng, i: number): string {
  const type = r.pick(['FT', 'FS', 'FR', 'NC']);
  const total = r.int(100, 90000);
  const rate = r.pick([6, 13, 23]);
  const base = Math.round((total * 100) / (100 + rate));
  const vat = total - base;
  const f = (c: number) => (c / 100).toFixed(2);
  const parts = [
    `A:5${pad(r.int(0, 99999999), 8)}`,
    `B:${r.pick(['999999990', '123456789'])}`,
    'C:PT',
    `D:${type}`,
    'E:N',
    `F:${r.int(2024, 2026)}${pad(r.int(1, 12))}${pad(r.int(1, 28))}`,
    `G:${type} ${i}/${r.int(1, 99)}`,
    `H:AT${i}-${r.int(1, 999)}`,
    'I1:PT',
  ];
  if (r.chance(0.2)) parts.push(`I7:${f(base)}`, `I8:${f(vat)}`, `N:${f(r.chance(0.8) ? vat : base)}`);
  else parts.push(`I5:${f(base)}`, `I6:${f(vat)}`, `N:${f(vat)}`);
  parts.push(`O:${r.chance(0.1) ? '-' : ''}${f(total)}`, 'Q:AbCd', 'R:1234');
  if (r.chance(0.1)) parts.splice(r.int(0, parts.length - 1), 1);
  if (r.chance(0.05)) parts.push('Z:1');
  return parts.join('*');
}

describe('qr-invoice', () => {
  const r = new Rng(85);
  const raws = [
    ...Array.from({ length: 300 }, (_, i) => genQr(r, i)),
    '',
    'https://exemplo.pt/x',
    'texto solto',
    'A:500000000*F:20260230*G:X 1*H:Z-1*O:3.00',
    'A:5000*F:20260115*G:X 1*H:Z-1*O:3.00',
    'A:500000000*F:20260115*G:X 1*H:Z-1*O:12,30',
    'A:500000000*F:20260115*G:X 1*H:Z-1*O:3.00',
  ];
  it('parseQr: records and errors', () => {
    let good = 0;
    for (const raw of raws) {
      let a: Record<string, unknown> | null = null;
      let ea: string | null = null;
      try {
        a = q1.parseQr(raw);
      } catch (e) {
        ea = (e as Error).message;
        expect(e instanceof q1.QrError).toBe(true);
      }
      let b: Record<string, unknown> | null = null;
      let eb: string | null = null;
      try {
        b = core.parseQr(raw) as never;
      } catch (e) {
        eb = (e as Error).message;
        expect(e instanceof core.QrError).toBe(true);
      }
      expect(eb).toBe(ea);
      if (a && b) {
        good++;
        same(a, b, [], {});
      }
    }
    expect(good).toBeGreaterThan(150);
  });
  it('splitQr', () => {
    expect(core.splitQr('A:1*B:2')).toEqual(q1.splitQr('A:1*B:2'));
  });
  it('linkQr, findReceipt, merchants, people', () => {
    const rr = new Rng(86);
    const qs = Array.from({ length: 40 }, (_, i) => ({
      id: `q${pad(i, 3)}`,
      date: `2026-01-${pad(rr.int(1, 20))}`,
      totalCents: rr.int(1, 6) * 123,
      ...(rr.chance(0.2) && { expenseId: `e${pad(rr.int(0, 49), 3)}` }),
    })).sort((x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id));
    const ex = Array.from({ length: 50 }, (_, i) => ({
      id: `e${pad(i, 3)}`,
      date: `2026-01-${pad(rr.int(1, 28))}`,
      amountCents: rr.int(1, 6) * 123,
      category: rr.pick(['Mercado', 'Lazer']),
    }));
    const taken = ['e003', 'e007'];
    const a = q1.linkQr(
      qs.map(({ totalCents, ...q }) => ({ ...q, total: totalCents / 100 })),
      ex.map((e) => ({ ...e, amount: e.amountCents / 100 })),
      taken,
    );
    const b = core.linkQr(qs, ex as never, taken);
    expect(a.size).toBeGreaterThan(5);
    const flat = (m: Map<string, unknown>) => [...m].map(([k, v]) => [k, (v as { id: string }).id]).sort();
    expect(flat(b as never)).toEqual(flat(a));
    const qr = { date: '2026-11-21', total: 60.5 };
    const rcs = [
      { id: 'r', date: '2026-11-21', paid: 60.5 },
      { id: 'r2', date: '2026-11-20', paid: 60.5 },
    ];
    expect(
      (
        core.findReceipt(
          { date: '2026-11-21', totalCents: 6050 },
          rcs.map((x) => ({ ...x, paidCents: 6050 })) as never,
        ) as { id?: string } | null
      )?.id,
    ).toBe(q1.findReceipt(qr, rcs)?.id);
    expect(core.findReceipt({ date: '2026-11-21', totalCents: -6050 }, [] as never)).toBe(
      q1.findReceipt({ ...qr, total: -60.5 }, []),
    );
    expect(core.merchantOf([{ id: '5' }], '5')).toEqual(q1.merchantOf([{ id: '5' }], '5'));
    expect(core.merchantOf([], '5')).toBe(q1.merchantOf([], '5'));
    for (const m of [
      { nif: '500000000', name: '  Loja   Exemplo ', category: 'Mercado' },
      { nif: '5', name: 'x', category: '' },
      { nif: '500000000', name: ' ', category: '' },
    ])
      expect(core.merchantRecord(m)).toEqual(q1.merchantRecord(m));
    expect(core.personOf([{ id: '1', name: 'P' }], '1')).toEqual(q1.personOf([{ id: '1', name: 'P' }], '1'));
    expect(core.personOf([], '1')).toBe(q1.personOf([], '1'));
  });
});

function genOcr(r: Rng): string {
  const lines = ['MERCADO EXEMPLO LDA', 'NIF 500000000', 'FATURA SIMPLIFICADA FS 1/123', '2026-01-15 10:32'];
  let total = 0;
  const f = (c: number) => (c / 100).toFixed(2).replace('.', ',');
  const noisy = (s: string) => (r.chance(0.08) ? s.replace('0', 'O').replace(',', ' ,') : s);
  for (let i = 0; i < r.int(2, 7); i++) {
    const kind = r.int(0, 4);
    const name = r.pick([
      'LEITE MEIO GORDO 1L',
      'IOGURTE NATURAL',
      'BANANA',
      'PAO DE FORMA',
      'ESPONJA COZINHA',
      'QUEIJO FLAMENGO',
    ]);
    const c = r.int(20, 900);
    if (kind === 0) {
      lines.push(noisy(`${name} ${f(c)} ${r.pick(['A', 'B', 'C'])}`));
      total += c;
    } else if (kind === 1) {
      const q = r.int(2, 6);
      lines.push(name, `${q} x ${f(c)} ${f(q * c)} A`);
      total += q * c;
    } else if (kind === 2) {
      const g = r.int(100, 1900);
      const t = Math.round((g * c) / 1000);
      lines.push(name, `${(g / 1000).toFixed(3).replace('.', ',')} kg x ${f(c)} ${f(t)} A`);
      total += t;
    } else if (kind === 3) {
      const d = r.int(1, Math.max(1, Math.floor(c / 2)));
      lines.push(`${name} ${f(c)} A`, `Desconto -${f(d)}`);
      total += c - d;
    } else {
      lines.push(`${name} ${f(c)} A`, 'xx qualquer coisa ilegivel');
      total += c;
    }
  }
  lines.push(`TOTAL ${f(total)}`, `MULTIBANCO ${f(total)}`, 'TOTAL POUPANÇA 0,30');
  return lines.join('\n');
}

describe('qr-ocr', () => {
  const r = new Rng(87);
  const ocrTexts = Array.from({ length: 80 }, () => genOcr(r));
  it('parseOcrItems and checkItems', () => {
    let withItems = 0;
    for (const t of ocrTexts) {
      const a = o1.parseOcrItems(t);
      const b = core.parseOcrItems(t);
      if (a.items.length) withItems++;
      same(a, b, ['printedTotal'], { printedTotal: 'printedTotalCents', sum: 'sumCents' });
      same(o1.checkItems(a.items, a.printedTotal ?? 0), core.checkItems(b.items, b.printedTotalCents ?? 0), [], {
        sum: 'sumCents',
        diff: 'diffCents',
      });
    }
    expect(withItems).toBeGreaterThan(70);
    for (const t of ['LEITE O,89 A\nPAO 1 ,29 A\nTOTAL 2,18', '', 'lixo sem valores'])
      same(o1.parseOcrItems(t), core.parseOcrItems(t), ['printedTotal'], {
        printedTotal: 'printedTotalCents',
        sum: 'sumCents',
      });
  });
  it('editItem and ocrRecords', () => {
    for (const t of ocrTexts.slice(0, 40)) {
      const a = o1.parseOcrItems(t);
      const b = core.parseOcrItems(t);
      a.items.forEach((it: Record<string, unknown>, k: number) => {
        const cbit = b.items[k] as never;
        same(o1.editItem(it, { qty: 3 }), core.editItem(cbit, { qty: 3 }));
        same(o1.editItem(it, { unit: 1.5 }), core.editItem(cbit, { unitCents: 150 }));
        same(o1.editItem(it, { gross: 2.5 }), core.editItem(cbit, { grossCents: 250 }));
      });
      if (!a.items.length) continue;
      const qrA = { id: 'q1', date: '2026-01-15', number: 'FS 1/123', total: a.printedTotal ?? a.sum };
      const qrC = {
        id: 'q1',
        date: '2026-01-15',
        number: 'FS 1/123',
        totalCents: Math.round((a.printedTotal ?? a.sum) * 100),
      };
      const ra = o1.ocrRecords(qrA, 'Mercado Exemplo', a.items, 'e9');
      const rb = core.ocrRecords(qrC, 'Mercado Exemplo', b.items, 'e9');
      const strip = (o: { updatedAt?: number }) => ({ ...o, updatedAt: 0 });
      same(strip(ra.receipt), strip(rb.receipt as never));
      same(
        ra.lines.map(strip),
        rb.lines.map((l) => strip(l)),
      );
    }
  });
});

const inv = (r: Rng, i: number) => {
  const nif = String(500000000 + r.int(0, 6));
  const name = r.pick(MERCHANTS);
  return {
    id: `${nif}-AT${pad(i, 3)}`,
    nif,
    name,
    setor: 'Outros',
    num: `FT ${i}`,
    tipo: r.pick(['Fatura', 'Fatura', 'Nota de crédito']),
    date: `2026-0${r.int(1, 6)}-${pad(r.int(1, 28))}`,
    totalCents: r.int(1, 12) * 321,
    vat: 0.5,
    base: 1,
    sit: r.pick(['Registada', 'Registada', 'Anulada']),
  };
};

describe('efatura', () => {
  it('parseMoney and parseRow', () => {
    for (const s of ['12,34', '1.234,56', '-5,5', 'abc', '', '€ 7,00', '0,1', '1234']) {
      const a = e1.parseMoney(s);
      const b = core.parseMoney(s);
      if (Number.isNaN(a)) expect(Number.isNaN(b)).toBe(true);
      else expect(b).toBe(Math.round(a * 100));
    }
    const r = new Rng(88);
    for (let i = 0; i < 100; i++) {
      const row = [
        'Outros',
        r.pick(['500000001 - Loja Exemplo', 'x - y', '500000002 - Café Açoriano']),
        r.pick(['FT 1 / AAAA-1', 'FT 2', 'FS A/1 / ZZ-9', '']),
        'Fatura',
        r.pick(['2026-01-02', '02-01-2026']),
        r.pick(['12,34', 'x', '1.000,50']),
        '2,30',
        '10,04',
        'Registada',
      ];
      same(e1.parseRow(row), core.parseRow(row), ['vat', 'base']);
    }
    expect(core.parseRow('x')).toBe(e1.parseRow('x'));
    expect(core.parseRow(['a', 'b'])).toBe(e1.parseRow(['a', 'b']));
  });
  it('isVoid, matchInvoices, merchantSuggestions, invoiceRecord, merchantRecords', () => {
    const r = new Rng(89);
    const invs = Array.from({ length: 120 }, (_, i) => inv(r, i)).sort(
      (x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id),
    );
    const exps = genExpenses(r, 300, '2026-01', '2026-07').map((e, k) => ({
      id: `x${pad(k, 3)}`,
      date: e.date,
      amountCents: r.int(1, 12) * 321,
      note: e.note,
      key: e.key,
      category: e.category,
      label: e.label,
    }));
    const v1i = invs.map(({ totalCents, ...x }) => ({ ...x, total: totalCents / 100 }));
    const v1x = exps.map(({ amountCents, ...x }) => ({ ...x, amount: amountCents / 100 }));
    for (const i of invs) expect(core.isVoid(i)).toBe(e1.isVoid(i));
    const ci = invs.map((i) => ({
      id: i.id,
      nif: i.nif,
      name: i.name,
      date: i.date,
      totalCents: i.totalCents,
      sit: i.sit,
      tipo: i.tipo,
    }));
    const la = e1.matchInvoices(v1i, v1x);
    const lb = core.matchInvoices(ci, exps as never);
    expect(la.size).toBeGreaterThan(10);
    const flatL = (m: Map<string, unknown>) => [...m].sort((x, y) => x[0].localeCompare(y[0]));
    const p5 = (m: Map<string, { tag: string }>) => flatL(new Map([...m].filter(([, v]) => v.tag === 'p5')));
    expect(p5(lb)).toEqual(p5(la));
    const sa = e1.merchantSuggestions(v1i, la, v1x);
    const sb = core.merchantSuggestions(ci as never, la, exps as never);
    expect(sa.length).toBeGreaterThan(2);
    expect(norm(sb)).toEqual(norm(sa));
    const wideA = [...la].filter(([, v]) => (v as { tag: string }).tag === 'wide').length;
    expect(wideA).toBeGreaterThan(0);
    for (const i of v1i.slice(0, 20)) {
      const l = la.get(i.id);
      const ca = e1.invoiceRecord(i, l);
      const cb = core.invoiceRecord(
        { ...ci.find((x) => x.id === i.id), setor: i.setor, num: i.num, vatCents: 50, baseCents: 100 } as never,
        l,
      );
      same(ca, cb, ['vat', 'base']);
    }
    expect(norm(core.merchantRecords(sb, ['500000001']))).toEqual(norm(e1.merchantRecords(sa, ['500000001'])));
  });
});

describe('efatura: known divergences of the matching engine', () => {
  const mk = (
    invs: { id: string; nif: string; name: string; date: string; total: number }[],
    xs: { id: string; date: string; amount: number; note?: string }[],
  ) => {
    const a = e1.matchInvoices(
      invs.map((i) => ({ ...i, sit: 'Registada', tipo: 'Fatura' })),
      xs,
    );
    const b = core.matchInvoices(
      invs.map(({ total, ...i }) => ({ ...i, totalCents: Math.round(total * 100), sit: 'Registada', tipo: 'Fatura' })),
      xs.map(({ amount, ...x }) => ({ ...x, amountCents: Math.round(amount * 100) })),
    );
    const flat = (m: Map<string, { xid: string }>) => [...m].map(([k, v]) => [k, v.xid]).sort();
    return [flat(b), flat(a)] as const;
  };
  // Tolerância de 1 centavo (total da fatura x valor do banco), como no v1 (`< 0.015`).
  it('short pass: 1 cent of difference still matches', () => {
    const [b, a] = mk(
      [{ id: 'A', nif: '500000001', name: 'Loja', date: '2026-03-05', total: 15.01 }],
      [{ id: 'X1', date: '2026-03-06', amount: 15 }],
    );
    expect(a).toEqual([['A', 'X1']]);
    expect(b).toEqual(a);
  });
  // Decisão: valor exato vence 1 centavo mais perto no tempo (v1 ligava 18,00 ao gasto de 17,99); o core corrige o v1.
  it('short pass: exact amount wins over a closer 1-cent difference (decided divergence from v1)', () => {
    const [b] = mk(
      [{ id: 'A', nif: '500000001', name: 'Loja', date: '2026-03-05', total: 18 }],
      [
        { id: 'X1', date: '2026-03-06', amount: 17.99 },
        { id: 'X2', date: '2026-03-10', amount: 18 },
      ],
    );
    expect(b).toEqual([['A', 'X2']]);
  });
  // Passo curto: pares resolvidos por |dias| crescente, globalmente, como no v1.
  it('short pass: A (03-05) and B (03-06) compete for X1 (03-06) and X2 (03-10), same amount', () => {
    const [b, a] = mk(
      [
        { id: 'A', nif: '500000001', name: 'Loja', date: '2026-03-05', total: 10 },
        { id: 'B', nif: '500000001', name: 'Loja', date: '2026-03-06', total: 10 },
      ],
      [
        { id: 'X1', date: '2026-03-06', amount: 10 },
        { id: 'X2', date: '2026-03-10', amount: 10 },
      ],
    );
    expect(b).toEqual(a);
  });
  // Passo largo: o token do emitente tem de ser uma palavra inteira do texto do banco ("cafe" não casa com "XCAFEX").
  it('wide pass: issuer token "cafe" only as a substring of the bank text (XCAFEX)', () => {
    const [b, a] = mk(
      [{ id: 'A', nif: '500000001', name: 'Cafe Exemplo', date: '2026-01-01', total: 10 }],
      [{ id: 'X1', date: '2026-01-20', amount: 10, note: 'COMPRA XCAFEX' }],
    );
    expect(b).toEqual(a);
  });
});

describe('coverflex', () => {
  it('coverflexRecords and linkCoverflex', () => {
    const r = new Rng(90);
    const rows = Array.from({ length: 80 }, () => ({
      date: `2026-0${r.int(1, 6)}-${pad(r.int(1, 28))}`,
      amountCents: r.int(0, 3000),
      desc: `COMPRA ${r.pick(MERCHANTS).toUpperCase()}`,
      kind: r.pick(['purchase', 'purchase', 'topup']),
      category: r.pick(['Restaurantes', 'Mercado', '']),
      need: r.pick(['essential', 'flexible', '']),
      detail: r.pick(['Almoço', '', 'Café']),
    }));
    const a = c1.coverflexRecords(rows.map(({ amountCents, ...x }) => ({ ...x, amount: amountCents / 100 })));
    const b = core.coverflexRecords(rows as never);
    expect(a.records.length).toBeGreaterThan(20);
    same(a, b);
    const cf = b.records.map((x) => ({ id: x.id, date: x.date, amountCents: x.amountCents }));
    const cfV1 = a.records.map((x: { id: string; date: string; amount: number }) => ({
      id: x.id,
      date: x.date,
      amount: x.amount,
    }));
    const ef = Array.from({ length: 60 }, (_, i) => ({
      id: `ef${pad(i, 3)}`,
      nif: String(500000000 + (i % 5)),
      name: 'Loja Exemplo',
      date: cf[i % cf.length]?.date ?? '2026-01-01',
      totalCents: cf[i % cf.length]?.amountCents ?? 100,
      sit: 'Registada',
      tipo: 'Fatura',
      ...(i % 9 === 0 && { expenseId: 'x' }),
    })).sort((x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id));
    const planA = { efatura: ef.map(({ totalCents, ...x }) => ({ ...x, total: totalCents / 100 })) };
    const planB = { efatura: ef };
    const stateA = { sent: { efatura: ['ef001', 'ef002', 'ef003', 'ef004'] } };
    const la = c1.linkCoverflex(planA, stateA, cfV1);
    const lb = core.linkCoverflex(planB as never, stateA, cf);
    expect(la.direct.length + la.resend.length).toBeGreaterThan(0);
    same(la, lb, [], {});
  });
});

describe('fuel-link: empate', () => {
  it('fuelLinks picks the first expense in input order on a tie: x3 then x10', () => {
    const fuels = [{ date: '2026-03-05', totalCents: 5000 }];
    const exps = [
      { id: 'x3', date: '2026-03-05', amountCents: 5000, category: 'Mercado', label: '', need: '', note: 'n' },
      { id: 'x10', date: '2026-03-05', amountCents: 5000, category: 'Mercado', label: '', need: '', note: 'n' },
    ];
    const a = f1.fuelLinks(
      [{ date: '2026-03-05', total: 50 }],
      exps.map(({ amountCents, ...e }) => ({ ...e, amount: amountCents / 100 })),
    );
    const b = core.fuelLinks(fuels, exps as never);
    expect(b.updates[0]?.id).toBe(a.updates[0].id);
  });
});

describe('fuel-link', () => {
  it('fuelLinks and fuelPending', () => {
    const r = new Rng(91);
    const fuels = Array.from({ length: 50 }, () => ({
      date: `2026-03-${pad(r.int(1, 28))}`,
      totalCents: r.int(1, 6) * 777,
      station: 'Posto Exemplo',
    }));
    const exps = Array.from({ length: 70 }, (_, i) => ({
      id: `x${pad(i, 3)}`,
      date: `2026-03-${pad(r.int(1, 28))}`,
      amountCents: r.int(1, 6) * 777,
      category: r.pick(['Transporte', 'Mercado']),
      label: r.pick(['Combustível', 'Café', '']),
      need: '',
      note: 'n',
      auto: r.chance(0.5),
      motivo: r.chance(0.3) ? 'pessoa' : undefined,
    }));
    const vf = fuels.map(({ totalCents, ...f }) => ({ ...f, total: totalCents / 100 }));
    const vx = exps.map(({ amountCents, ...e }) => ({ ...e, amount: amountCents / 100 }));
    for (const md of [5, 2, 0]) {
      const a = f1.fuelLinks(vf, vx, md);
      const b = core.fuelLinks(fuels, exps as never, md);
      expect(a.updates.length + a.already).toBeGreaterThan(md === 0 ? -1 : 3);
      same(a.updates, b.updates);
      expect(b.already).toBe(a.already);
      same(a.missing, b.missing, [], { total: 'totalCents' });
    }
    same(f1.fuelPending(vf, vx, '2026-03'), core.fuelPending(fuels, exps as never, '2026-03'), [], {
      total: 'totalCents',
    });
  });
});
void genReceipt;
