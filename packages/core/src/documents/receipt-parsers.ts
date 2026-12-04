// Parsers dos talões (texto de `pdftotext -raw`): Pingo Doce, Intermarché, Lidl e Continente. Valores em centavos.
import { type Cents, parseCents, parseNum, plain } from '../base/index.js';
import type { ParsedReceipt, ReceiptItem } from './receipt-types.js';

const lines = (t: unknown): string[] =>
  String(t || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

const at = (m: RegExpExecArray | null | undefined, i: number): string => m?.[i] ?? '';

const firstMatch = (ls: string[], re: RegExp): RegExpExecArray | null => {
  for (const l of ls) {
    const m = re.exec(l);
    if (m) return m;
  }
  return null;
};

const titleCase = (s: unknown): string =>
  String(s || '')
    .toLowerCase()
    .replace(/(^|[\s-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

const MISMATCH = 2; // centavos de tolerância entre quantidade x preço e o valor impresso

const mismatch = (it: { qty: number; weightKg?: number | undefined; unitCents: Cents; grossCents: Cents }): boolean => {
  const exp = it.weightKg ? it.weightKg * it.unitCents : it.qty * it.unitCents;
  return Math.abs(exp - it.grossCents) > MISMATCH;
};

function qtyOf(
  qtyText: string | undefined,
  unitText: string | undefined,
  grossCents: Cents,
): { qty: number; weightKg?: number; unitCents: Cents } {
  if (qtyText == null) return { qty: 1, unitCents: grossCents };
  const q = parseNum(qtyText);
  const unitCents = parseCents(unitText);
  if (Number.isInteger(q)) return { qty: q, unitCents };
  return { qty: 1, weightKg: q, unitCents };
}

const vatTable = (ls: string[]): Record<string, number> => {
  const t: Record<string, number> = {};
  for (const l of ls) {
    const m = /^([A-Z]) (\d+)(?:,\d+)?%(?:\s|$)/.exec(l);
    if (m) t[at(m, 1)] = Number(at(m, 2));
  }
  return t;
};

type Draft = Omit<ParsedReceipt, 'check' | 'date' | 'time' | 'doc' | 'branch' | 'payment' | 'card' | 'cardType'> &
  Partial<Pick<ParsedReceipt, 'date' | 'time' | 'doc' | 'branch' | 'payment' | 'card' | 'cardType'>>;

function finish(r: Draft): ParsedReceipt {
  const sum = r.items.reduce((a, i) => a + i.netCents, 0);
  const target = r.checkTotalCents ?? r.paidCents;
  const check = {
    ok: target != null && Math.abs(sum - target) <= 1 && r.items.every((i) => i.ok !== false),
    sumCents: sum,
    diffCents: target == null ? null : sum - target,
  };
  for (const i of r.items) {
    const v = r.vat[i.flag];
    if (v !== undefined) i.vat = v;
    delete i.ok;
  }
  return {
    ...r,
    check,
    date: r.date ?? '',
    time: r.time ?? '',
    doc: r.doc ?? '',
    branch: r.branch ?? '',
    payment: r.payment ?? '',
    card: r.card ?? '',
    cardType: r.cardType ?? '',
  };
}

const cardOf = (ls: string[]): string => at(firstMatch(ls, /CARTAO: \*+(\d{4})/), 1);
const cardTypeOf = (ls: string[]): string => at(firstMatch(ls, /Visa (Credit|Debit)/i), 1);

function parsePingo(text: string): ParsedReceipt | null {
  const ls = lines(text);
  const a = ls.findIndex((l) => /^Artigos$/.test(l));
  const b = ls.findIndex((l, i) => i > a && /^Resumo$/.test(l));
  if (a < 0 || b < 0) return null;
  const r: Draft = {
    store: 'Pingo Doce',
    items: [],
    warnings: [],
    vat: vatTable(ls),
    paidCents: null,
    grossCents: null,
    savingsCents: 0,
  };
  let section = '';
  let extra = false;
  let last: ReceiptItem | null = null;
  for (const l of ls.slice(a + 1, b)) {
    if (/^-+$/.test(l) || /^º?Total Dep/i.test(l)) continue;
    if (/^Descontos Extra$/i.test(l)) {
      extra = true;
      continue;
    }
    let m = /^(?:Poupança Imediata|Exclusivo POUPA Shaker) \((\d+,\d\d)\)$/.exec(l);
    if (m) {
      if (last) {
        last.discountCents += parseCents(at(m, 1));
        last.netCents = last.grossCents - last.discountCents;
      } else r.warnings.push(l);
      continue;
    }
    m = extra ? /^(.+?) \((\d+,\d\d)\)$/.exec(l) : null;
    if (m) {
      const v = parseCents(at(m, 2));
      r.items.push({
        kind: 'discount',
        name: at(m, 1),
        section,
        flag: '',
        qty: 1,
        unitCents: -v,
        grossCents: 0,
        discountCents: v,
        netCents: -v,
      });
      continue;
    }
    m = /^([A-Z]) (.+?)(?: (\d+(?:,\d+)?) X (\d+,\d\d))? (\d+,\d\d)$/.exec(l);
    if (m) {
      const gross = parseCents(at(m, 5));
      const q = qtyOf(m[3], m[4], gross);
      const name = at(m, 2).replace(/^º/, '').trim();
      const it: ReceiptItem = {
        kind: section === 'DEPÓSITO VOLTA' || /^º?valor dep/i.test(at(m, 2)) ? 'deposit' : 'item',
        name,
        section,
        flag: at(m, 1),
        ...q,
        grossCents: gross,
        discountCents: 0,
        netCents: gross,
      };
      if (mismatch(it)) {
        it.ok = false;
        r.warnings.push(`quantidade x preço não bate: ${l}`);
      }
      r.items.push(it);
      last = it;
      continue;
    }
    if (/\d,\d\d$/.test(l)) {
      r.warnings.push(`linha não reconhecida: ${l}`);
      continue;
    }
    section = l;
    last = null;
  }
  const tot = (re: RegExp): Cents | null => {
    const f = ls.find((l) => re.test(l));
    const m = f ? /(\d+,\d\d)\)?$/.exec(f) : null;
    return m ? parseCents(at(m, 1)) : null;
  };
  r.paidCents = tot(/^TOTAL PAGO /);
  if (r.paidCents == null) r.paidCents = tot(/^TOTAL A PAGAR/);
  if (r.paidCents == null) r.paidCents = tot(/^TOTAL \d/);
  r.grossCents = tot(/^TOTAL \d/);
  r.savingsCents = tot(/^TOTAL POUPANÇA/) ?? 0;
  const dt = firstMatch(ls, /(\d{4}-\d\d-\d\d) (\d\d:\d\d)/);
  if (dt) {
    r.date = at(dt, 1);
    r.time = at(dt, 2);
  }
  r.doc = at(firstMatch(ls, /\bFS (\S+)/), 1);
  const bi = ls.findIndex((l) => /^PINGO DOCE$/.test(l));
  const bm = bi >= 0 ? /^\d+-(.+)$/.exec(ls[bi + 1] || '') : null;
  r.branch = titleCase(bm ? at(bm, 1) : ls[0]);
  const pay = firstMatch(ls, /^(Multibanco|Numerário|Dinheiro|MB WAY) (\d+,\d\d)$/i);
  r.payment = at(pay, 1);
  r.card = cardOf(ls);
  r.cardType = cardTypeOf(ls);
  return finish(r);
}

function parseIntermarche(text: string): ParsedReceipt | null {
  const ls = lines(text);
  const a = ls.findIndex((l) => /^ARTIGO\(S\)/.test(l));
  const b = ls.findIndex((l, i) => i > a && /COM TOTAL DE/.test(l));
  if (a < 0 || b < 0) return null;
  const r: Draft = {
    store: 'Intermarché',
    items: [],
    warnings: [],
    vat: vatTable(ls),
    paidCents: null,
    grossCents: null,
    savingsCents: 0,
  };
  let pending = '';
  for (const l of ls.slice(a + 1, b)) {
    if (/^ART#/.test(l)) continue;
    let m = /^(\d+,\d{3}) kg X (\d+,\d\d)EURO\/kg\s+Eur(\d+,\d\d) ([A-Z])$/.exec(l);
    if (m) {
      const gross = parseCents(at(m, 3));
      const it: ReceiptItem = {
        kind: 'item',
        name: pending,
        section: '',
        flag: at(m, 4),
        qty: 1,
        weightKg: parseNum(at(m, 1)),
        unitCents: parseCents(at(m, 2)),
        grossCents: gross,
        discountCents: 0,
        netCents: gross,
      };
      if (mismatch(it)) it.ok = false;
      r.items.push(it);
      pending = '';
      continue;
    }
    m = /^(\d+) X Eur(\d+,\d\d)\s+Eur(\d+,\d\d) ([A-Z])$/.exec(l);
    if (m && pending) {
      const gross = parseCents(at(m, 3));
      const it: ReceiptItem = {
        kind: 'item',
        name: pending,
        section: '',
        flag: at(m, 4),
        qty: Number(at(m, 1)),
        unitCents: parseCents(at(m, 2)),
        grossCents: gross,
        discountCents: 0,
        netCents: gross,
      };
      if (mismatch(it)) it.ok = false;
      r.items.push(it);
      pending = '';
      continue;
    }
    m = /^(.+?)\s+Eur(\d+,\d\d) ([A-Z])$/.exec(l);
    if (m) {
      const name = at(m, 1).replace(/^\*/, '').trim();
      const gross = parseCents(at(m, 2));
      r.items.push({
        kind: /^deposito/i.test(plain(name)) ? 'deposit' : 'item',
        name,
        section: '',
        flag: at(m, 3),
        qty: 1,
        unitCents: gross,
        grossCents: gross,
        discountCents: 0,
        netCents: gross,
      });
      pending = '';
      continue;
    }
    if (/Eur\d/.test(l)) {
      r.warnings.push(`linha não reconhecida: ${l}`);
      continue;
    }
    pending = l.replace(/^\*/, '').trim();
  }
  const tot = /COM TOTAL DE Eur(\d+,\d\d)/.exec(ls[b] ?? '');
  r.paidCents = tot ? parseCents(at(tot, 1)) : null;
  r.grossCents = r.paidCents;
  r.savingsCents = 0;
  // A impressora às vezes omite zeros ("9:11:06 2026-10- 1"): aceita 1 dígito e espaço; senão usa a linha do terminal (aa-mm-dd hh:mm:ss).
  const p2 = (n: string): string => n.padStart(2, '0');
  const dt = firstMatch(ls, /(\d{1,2}):(\d\d):\d\d (\d{4})-(\d\d)-\s*(\d{1,2})$/);
  if (dt) {
    r.date = `${at(dt, 3)}-${at(dt, 4)}-${p2(at(dt, 5))}`;
    r.time = `${p2(at(dt, 1))}:${at(dt, 2)}`;
  } else {
    const tm = firstMatch(ls, /^(\d\d)-(\d\d)-(\d\d) (\d\d:\d\d):\d\d /);
    if (tm) {
      r.date = `20${at(tm, 1)}-${at(tm, 2)}-${at(tm, 3)}`;
      r.time = at(tm, 4);
    }
  }
  r.doc = at(firstMatch(ls, /DOCUMENTO No:FS (\S+)/), 1);
  r.branch = titleCase(at(firstMatch(ls, /^INTERMARCHE (.+)$/), 1));
  let paid: RegExpExecArray | null = null;
  for (const l of ls) {
    const m = /^(MULTIBANCO|NUMERARIO)\s+Eur(\d+,\d\d)$/.exec(l);
    if (m && parseCents(at(m, 2)) > 0) {
      paid = m;
      break;
    }
  }
  r.payment = paid ? (at(paid, 1) === 'MULTIBANCO' ? 'Multibanco' : 'Numerário') : '';
  r.card = cardOf(ls);
  r.cardType = cardTypeOf(ls);
  return finish(r);
}

/**
 * Lidl (fatura simplificada baixada do app Lidl Plus, `pdftotext -raw`). Itens entre a linha "EUR" e "Total":
 * "NOME 1,19 B"; descontos "Promoção -0,04" / "Promoção Lidl Plus -1,15" abatem o item de cima; peso em "kg x" + "1,054 4,39 EUR/kg".
 * Pagamento pode ser misto: "DEPOSITO 3,10" (vale de embalagens devolvidas) + "MULTIBANCO"/"DINHEIRO" (+ "TROCO"). `paidCents` = Total − vale depósito
 * (é o valor que o app mostra e o que sai da conta); a conferência fecha a soma dos itens com o Total.
 */
function parseLidl(text: string): ParsedReceipt | null {
  const ls = lines(text);
  const a = ls.findIndex((l) => /^EUR$/.test(l));
  const b = ls.findIndex((l, i) => i > a && /^Total \d/.test(l));
  if (a < 0 || b < 0) return null;
  const r: Draft = {
    store: 'Lidl',
    items: [],
    warnings: [],
    vat: {},
    paidCents: null,
    grossCents: null,
    savingsCents: 0,
  };
  let rate: number | null = null;
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i] as string;
    if (l === '%' && /^\d+$/.test(ls[i + 1] || '')) {
      rate = Number(ls[i + 1]);
      continue;
    }
    const m = /^([A-Z]) \d+,\d\d \d+,\d\d \d+,\d\d$/.exec(l);
    if (m && rate != null) r.vat[at(m, 1)] = rate;
  }
  let last: ReceiptItem | null = null;
  const body = ls.slice(a + 1, b);
  let pend: string | null = null; // linha só com o nome, à espera da linha "1,99 x 2 3,98 A"
  const mk = (name: string, flag: string, qty: number, unitCents: Cents, grossCents: Cents): ReceiptItem => ({
    kind: /^dep[oó]sito\b/i.test(name) ? 'deposit' : 'item',
    name,
    section: '',
    flag,
    qty,
    unitCents,
    grossCents,
    discountCents: 0,
    netCents: grossCents,
  });
  for (let k = 0; k < body.length; k++) {
    const l = body[k] as string;
    // quantidade na mesma linha: "1,99 x 2 3,98 A", com o nome na linha de cima ou colado antes ("PIZZA X1,49 x 3 4,47 A")
    const mq = /^(.*?)\s*(\d+,\d\d) x (\d+) (\d+,\d\d) ([A-Z])$/.exec(l);
    if (mq && (at(mq, 1) || pend)) {
      const name = (at(mq, 1) || pend || '').trim();
      pend = null;
      last = mk(name, at(mq, 5), Number(at(mq, 3)), parseCents(at(mq, 2)), parseCents(at(mq, 4)));
      if (mismatch(last)) {
        last.ok = false;
        r.warnings.push(`quantidade x preço não bate: ${name}`);
      }
      r.items.push(last);
      continue;
    }
    if (pend) {
      r.warnings.push(`linha não reconhecida: ${pend}`);
      pend = null;
    }
    // "NOME 3,98 A" seguido de "x" e "2 1,99" (quantidade e preço unitário depois do total)
    const mx = l === 'x' && last ? /^(\d+) (\d+,\d\d)$/.exec(body[k + 1] || '') : null;
    if (mx && last) {
      last.qty = Number(at(mx, 1));
      last.unitCents = parseCents(at(mx, 2));
      k++;
      if (mismatch(last)) {
        last.ok = false;
        r.warnings.push(`quantidade x preço não bate: ${last.name}`);
      }
      continue;
    }
    if (/^-+$/.test(l) || l === 'EUR' || /^kg x$/i.test(l)) continue;
    // quantidade em 5 linhas no texto bruto: NOME / preço unitário / "x" / quantidade / total + letra do IVA
    let m = /^(\d+,\d\d) ([A-Z])$/.exec(body[k + 4] || '');
    if (
      m &&
      /^\d+,\d\d$/.test(body[k + 1] || '') &&
      body[k + 2] === 'x' &&
      /^\d+$/.test(body[k + 3] || '') &&
      !/ \d+,\d\d [A-Z]$/.test(l)
    ) {
      const name = l.trim();
      last = mk(name, at(m, 2), Number(body[k + 3]), parseCents(body[k + 1]), parseCents(at(m, 1)));
      if (mismatch(last)) {
        last.ok = false;
        r.warnings.push(`quantidade x preço não bate: ${name}`);
      }
      r.items.push(last);
      k += 4;
      continue;
    }
    m = /^(\d+,\d{3}) (\d+,\d\d) EUR\/kg$/.exec(l);
    if (m) {
      if (!last) {
        r.warnings.push(`peso sem item: ${l}`);
        continue;
      }
      last.qty = 1;
      last.weightKg = parseNum(at(m, 1));
      last.unitCents = parseCents(at(m, 2));
      if (mismatch(last)) {
        last.ok = false;
        r.warnings.push(`peso x preço não bate: ${last.name} ${l}`);
      }
      continue;
    }
    m = /^(\d+) x (\d+,\d\d)$/.exec(l);
    if (m && last) {
      last.qty = Number(at(m, 1));
      last.unitCents = parseCents(at(m, 2));
      if (mismatch(last)) {
        last.ok = false;
        r.warnings.push(`quantidade x preço não bate: ${last.name} ${l}`);
      }
      continue;
    }
    m = /^(.+?) -(\d+,\d\d)$/.exec(l);
    if (m) {
      if (!last) {
        r.warnings.push(`desconto sem item: ${l}`);
        continue;
      }
      last.discountCents += parseCents(at(m, 2));
      last.netCents = last.grossCents - last.discountCents;
      continue;
    }
    m = /^(.+?) (\d+,\d\d) ([A-Z])$/.exec(l);
    if (m) {
      const gross = parseCents(at(m, 2));
      last = mk(at(m, 1).trim(), at(m, 3), 1, gross, gross);
      r.items.push(last);
      continue;
    }
    if (/^[^\d].*[^\d,]$/.test(l) && !/\d,\d\d/.test(l)) {
      pend = l;
      continue;
    }
    r.warnings.push(`linha não reconhecida: ${l}`);
  }
  if (pend) r.warnings.push(`linha não reconhecida: ${pend}`);
  const total = /^Total (\d+,\d\d)$/.exec(ls[b] ?? '');
  r.checkTotalCents = total ? parseCents(at(total, 1)) : null;
  let credit = 0;
  let cash: Cents | null = null;
  let card: { name: string; v: Cents } | null = null;
  for (const l of ls.slice(b + 1)) {
    if (/^Taxa /.test(l)) break;
    let m = /^DEPOSITO (\d+,\d\d)$/i.exec(l);
    if (m) {
      credit += parseCents(at(m, 1));
      continue;
    }
    m = /^(MULTIBANCO|DINHEIRO|MB WAY) (\d+,\d\d)$/i.exec(l);
    if (m) {
      if (/^DINHEIRO$/i.test(at(m, 1))) cash = parseCents(at(m, 2));
      else card = { name: at(m, 1), v: parseCents(at(m, 2)) };
    }
    m = /^TROCO -(\d+,\d\d)$/i.exec(l);
    if (m && cash != null) cash -= parseCents(at(m, 1));
  }
  r.paidCents = r.checkTotalCents == null ? null : r.checkTotalCents - credit;
  const cardPaid = card as { name: string; v: Cents } | null;
  r.payment =
    cardPaid && cardPaid.v > 0
      ? /mb way/i.test(cardPaid.name)
        ? 'MB WAY'
        : 'Multibanco'
      : cash != null && cash > 0
        ? 'Numerário'
        : credit > 0
          ? 'Vale depósito'
          : '';
  r.grossCents = r.items.reduce((s, i) => s + i.grossCents, 0);
  r.savingsCents = r.items.reduce((s, i) => s + i.discountCents, 0);
  const d = firstMatch(ls, /Data de Venda: (\d{4}-\d\d-\d\d)/);
  if (d) r.date = at(d, 1);
  const tm = firstMatch(ls, /(?:^|\s)\d\d\.\d\d\.\d\d (\d\d:\d\d)$/);
  if (tm) r.time = at(tm, 1);
  r.doc = at(firstMatch(ls, /\b(?:FS|FT|VD) (\S+)/), 1);
  r.branch = titleCase(at(/^LIDL & Cia - (.+)$/.exec(ls[0] ?? ''), 1) || ls[0]).replace(/^V\.n\.gaia/, 'V.N.Gaia');
  r.card = cardOf(ls);
  r.cardType = cardTypeOf(ls);
  return finish(r);
}

/**
 * Continente (fatura simplificada em PDF, `pdftotext -raw`). Itens entre "IVA DESCRICAO VALOR" e "TOTAL A PAGAR":
 * "Seção:" abre uma seção; "(C) NOME 1,19" é um item (A/B/C = taxa de IVA); peso/quantidade vêm numa linha própria "0,730 X 2,59 1,89" ou "6 X 0,82 4,92"
 * (o nome fica sozinho na linha de cima). "POUPANCA 0,20" é só informação: os preços já saem com o desconto, a soma fecha sem subtraí-la.
 * `paidCents` = linha de pagamento (cartão/dinheiro), ou seja, o total menos vale de fornecedor; a conferência fecha a soma dos itens com TOTAL A PAGAR.
 */
function parseContinente(text: string): ParsedReceipt | null {
  const ls = lines(text);
  const a = ls.findIndex((l) => /^IVA DESCRICAO/.test(l));
  const b = ls.findIndex((l, i) => i > a && /^TOTAL A PAGAR/.test(l));
  if (a < 0 || b < 0) return null;
  const r: Draft = {
    store: 'Continente',
    items: [],
    warnings: [],
    vat: {},
    paidCents: null,
    grossCents: null,
    savingsCents: 0,
  };
  for (const l of ls) {
    const m = /^\(([A-Z])\) (\d+)(?:,\d+)?% /.exec(l);
    if (m) r.vat[at(m, 1)] = Number(at(m, 2));
  }
  let section = '';
  let pending: { flag: string; name: string; kind?: 'deposit' } | null = null;
  for (const l of ls.slice(a + 1, b)) {
    if (/:$/.test(l) && !/^\(/.test(l)) {
      section = l.slice(0, -1);
      pending = null;
      continue;
    }
    if (/^SUBTOTAL /.test(l)) continue;
    let m = /^Desconto (?:Cartao Utilizado|Imediato)\s+(\d+,\d\d)$/i.exec(l);
    if (m) {
      const v = parseCents(at(m, 1));
      r.items.push({
        kind: 'discount',
        name: 'Desconto cartão',
        section,
        flag: '',
        qty: 1,
        unitCents: -v,
        grossCents: 0,
        discountCents: v,
        netCents: -v,
      });
      continue;
    }
    if (/^DESCONTO DIRETO \d/.test(l) || /^IVA Nao sujeito/.test(l)) continue;
    m = /^NS (VALOR DE DEPOSITO.*?)(?: (\d+,\d\d))?$/.exec(l);
    if (m) {
      if (m[2] == null) {
        pending = { flag: 'NS', name: at(m, 1), kind: 'deposit' };
        continue;
      }
      const gross = parseCents(at(m, 2));
      r.items.push({
        kind: 'deposit',
        name: at(m, 1),
        section,
        flag: 'NS',
        qty: 1,
        unitCents: gross,
        grossCents: gross,
        discountCents: 0,
        netCents: gross,
      });
      pending = null;
      continue;
    }
    m = /^(?:POUPANCA|Desconto\/Poupanca) (\d+,\d\d)$/.exec(l);
    if (m) {
      r.savingsLinesCents = (r.savingsLinesCents || 0) + parseCents(at(m, 1));
      continue;
    }
    m = /^(\d+(?:,\d+)?) X (\d+,\d\d) (\d+,\d\d)$/.exec(l);
    if (m && pending) {
      const gross = parseCents(at(m, 3));
      const q = qtyOf(m[1], m[2], gross);
      const it: ReceiptItem = {
        kind: pending.kind || 'item',
        name: pending.name,
        section,
        flag: pending.flag,
        ...q,
        grossCents: gross,
        discountCents: 0,
        netCents: gross,
      };
      if (mismatch(it)) {
        it.ok = false;
        r.warnings.push(`quantidade x preço não bate: ${l}`);
      }
      r.items.push(it);
      pending = null;
      continue;
    }
    m = /^\(([A-Z])\) (.+?)(?: (\d+,\d\d))?$/.exec(l);
    if (m) {
      pending = null;
      if (m[3] == null) {
        pending = { flag: at(m, 1), name: at(m, 2) };
        continue;
      }
      const gross = parseCents(at(m, 3));
      r.items.push({
        kind: 'item',
        name: at(m, 2).trim(),
        section,
        flag: at(m, 1),
        qty: 1,
        unitCents: gross,
        grossCents: gross,
        discountCents: 0,
        netCents: gross,
      });
      continue;
    }
    r.warnings.push(`linha não reconhecida: ${l}`);
  }
  const tot = parseCents(at(/(\d+,\d\d)$/.exec(ls[b] ?? ''), 1));
  r.checkTotalCents = tot;
  r.grossCents = tot;
  const after = ls.slice(b + 1);
  const pay = firstMatch(after, /^(Cartao Credito|Cartao Debito|Dinheiro|Multibanco|MB WAY|Numerario) (\d+,\d\d)$/i);
  r.paidCents = pay ? parseCents(at(pay, 2)) : tot;
  r.payment = pay ? (/^cartao/i.test(at(pay, 1)) ? 'Multibanco' : titleCase(at(pay, 1))) : '';
  const sv = firstMatch(after, /^Total de descontos e poupancas (\d+,\d\d)$/);
  r.savingsCents = sv ? parseCents(at(sv, 1)) : 0;
  const hd = firstMatch(ls, /^Nro: ?F[SR] (\S+) (\d\d)\/(\d\d)\/(\d{4}) (\d\d:\d\d)/);
  if (hd) {
    r.doc = at(hd, 1);
    r.date = `${at(hd, 4)}-${at(hd, 3)}-${at(hd, 2)}`;
    r.time = at(hd, 5);
  } else r.doc = '';
  r.branch = titleCase(ls[0])
    .replace(/^Cbd /, '')
    .replace(/^Continente /i, '');
  r.card = cardOf(ls);
  r.cardType = /VISA DEBITO/i.test(text) ? 'Debit' : /CREDITO/i.test(text) && !pay ? 'Credit' : '';
  return finish(r);
}

/** Texto de uma fatura (pdftotext -raw) -> fatura lida, ou null se não for Pingo Doce, Intermarché, Lidl nem Continente / sem texto. */
export function parseReceipt(text: string): ParsedReceipt | null {
  const t = String(text || '');
  if (/^Artigos$/m.test(t) && /pingo doce/i.test(t)) return parsePingo(t);
  if (/^ARTIGO\(S\)/m.test(t) && /INTERMARCHE/.test(t)) return parseIntermarche(t);
  if (/^LIDL & Cia/m.test(t) && /^FATURA/m.test(t)) return parseLidl(t);
  if (/^IVA DESCRICAO/m.test(t) && /Continente Hipermercados/i.test(t)) return parseContinente(t);
  return null;
}
