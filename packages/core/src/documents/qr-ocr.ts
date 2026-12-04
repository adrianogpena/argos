// Itens de uma fatura lidos por OCR da foto do talão (depois do QR). Sem DOM nem rede. Valores em centavos.
// O OCR erra (papel térmico, fonte pequena), então nada é gravado sem conferir: a soma dos itens tem de fechar com o total do QR.
import { type Cents, toCents } from '../base/index.js';
import { receiptRecords } from './receipt.js';
import type { ReceiptItem } from './receipt-types.js';

export type OcrItem = ReceiptItem & { bad?: boolean };

const DIG = '[\\dOoIl]'; // dígitos que o OCR costuma confundir com letras
const MONEY = `-?${DIG}{1,4}\\s?[.,]\\s?${DIG}{2}`;
const toNum = (s: string | undefined): number => {
  const t = String(s).replace(/[Oo]/g, '0').replace(/[Il]/g, '1').replace(/\s/g, '').replace(',', '.');
  return Number(t);
};
const toMoney = (s: string | undefined): Cents => toCents(toNum(s));
const VAT = '(?:\\s+(?:[A-Za-zÀ-ÿ]|\\(?\\d{1,2}(?:[.,]\\d+)?\\s?%\\)?|[*#]|[A-Fa-f]\\s?\\d{1,2}%?))?'; // letra ou taxa do IVA depois do valor
const END = new RegExp(`^(.*?)\\s*(${MONEY})\\s*(?:€|EUR)?${VAT}\\s*$`, 'i');
const QTY_FULL = new RegExp(
  `^\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:un|kg|uni|und)?\\s*[xX*]\\s*(${MONEY})\\s*(?:€|EUR)?(?:\\s*/\\s*(?:un|kg))?\\s+(${MONEY})\\s*(?:€|EUR)?${VAT}\\s*$`,
  'i',
);
const QTY_ONLY = new RegExp(
  `^\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:un|kg|uni|und)?\\s*[xX*]\\s*(${MONEY})\\s*(?:€|EUR)?(?:\\s*/\\s*(?:un|kg))?\\s*$`,
  'i',
);
const STOP =
  /^\s*(sub\s?-?total|total\b|a pagar|total a pagar|multibanco|numer[aá]rio|dinheiro|mb way|troco|entregue|cart[aã]o|visa|mastercard|pagamento|resumo|taxa\b|incid[eê]ncia|iva\b|base\b)/i;
const NOISE =
  /^\s*(nif|contribuinte|fatura|fs\b|ft\b|fr\b|data|hora|caixa|operador|obrigado|artigo|descri|qtd|pre[cç]o|valor|v[aá]lido)/i;
const DISCOUNT = /(desconto|poupan[cç]a|promo[cç][aã]o|cup[aã]o|vale|abatimento)/i;

const clean = (l: string): string =>
  String(l)
    .replace(/[|_~`´‘’]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

const wrong = (qty: number, weightKg: number | undefined, unit: Cents, gross: Cents): boolean =>
  Math.abs((weightKg != null ? weightKg * unit : qty * unit) - gross) > 2;

/**
 * Texto do OCR -> { items, printedTotalCents, sumCents, warnings }. `items`: kind item|discount, name, qty, weightKg?, unitCents, grossCents, discountCents, netCents, flag, bad?
 * Só lê o trecho entre o cabeçalho e a linha de TOTAL. Linhas que não deram para ler entram em `warnings` (nunca são inventadas).
 */
export function parseOcrItems(text: unknown): {
  items: OcrItem[];
  printedTotalCents: Cents | null;
  sumCents: Cents;
  warnings: string[];
} {
  const ls = String(text || '')
    .split(/\r?\n/)
    .map(clean)
    .filter(Boolean);
  const items: OcrItem[] = [];
  const warnings: string[] = [];
  let pending = '';
  let last = null as OcrItem | null;
  let printedTotal: Cents | null = null;
  let started = false;
  const flagOf = (l: string): string => {
    const m = /\s([A-Za-zÀ-ÿ])\s*$/.exec(l);
    return m ? (m[1] as string).normalize('NFD').charAt(0).toUpperCase() : ''; // o OCR às vezes põe acento (À)
  };
  const push = (name: string, qty: number, unit: Cents, gross: Cents, flag: string, weightKg?: number | null) => {
    const it: OcrItem = {
      kind: 'item',
      name: name.trim(),
      section: '',
      flag,
      qty,
      unitCents: unit,
      grossCents: gross,
      discountCents: 0,
      netCents: gross,
    };
    if (weightKg != null) {
      it.qty = 1;
      it.weightKg = weightKg;
    }
    if (wrong(qty, weightKg ?? undefined, unit, gross)) it.bad = true;
    items.push(it);
    last = it;
    started = true;
  };
  for (const l of ls) {
    if (STOP.test(l)) {
      const isTotal = /^\s*(total(?!\s*(?:de\s+)?(?:iva|poupan|desconto))|a pagar)/i.test(l);
      const m = isTotal ? END.exec(l) : null;
      if (m && printedTotal == null) printedTotal = toMoney(m[2]);
      if (m && started) break; // o total fecha a lista de itens
      continue;
    }
    let m = QTY_FULL.exec(l);
    if (m && pending) {
      // "2 x 1,99 3,98 A", com o nome na linha de cima
      const q = toNum(m[1]);
      const weight = /[.,]\d/.test(m[1] as string) && !Number.isInteger(q) ? q : null;
      push(pending, weight != null ? 1 : q, toMoney(m[2]), toMoney(m[3]), flagOf(l), weight);
      pending = '';
      continue;
    }
    m = QTY_ONLY.exec(l);
    if (m && last && !pending) {
      const q = toNum(m[1]);
      const unit = toMoney(m[2]);
      if (Number.isInteger(q)) {
        last.qty = q;
        last.unitCents = unit;
      } else {
        last.qty = 1;
        last.weightKg = q;
        last.unitCents = unit;
      }
      last.bad = wrong(last.qty, last.weightKg, last.unitCents, last.grossCents);
      continue;
    }
    m = END.exec(l);
    if (m?.[1] && /[A-Za-zÀ-ÿ]{2}/.test(m[1])) {
      const name = m[1].trim();
      const gross = toMoney(m[2]);
      const inline = /^(.*?)\s+(\d+(?:[.,]\d+)?)\s*[xX*]\s*(\d+[.,]\d\d)$/.exec(name); // "LEITE 2 x 0,89 1,78"
      if (DISCOUNT.test(name) || gross < 0) {
        const v = Math.abs(gross);
        if (last && /^(desconto|poupan|promo|cup|vale)/i.test(name) && !pending) {
          last.discountCents += v;
          last.netCents = last.grossCents - last.discountCents;
        } else {
          items.push({
            kind: 'discount',
            name,
            section: '',
            flag: '',
            qty: 1,
            unitCents: -v,
            grossCents: 0,
            discountCents: v,
            netCents: -v,
          });
          started = true;
        }
        pending = '';
        continue;
      }
      if (inline) {
        const q = toNum(inline[2]);
        push(
          inline[1] as string,
          Number.isInteger(q) ? q : 1,
          toMoney(inline[3]),
          gross,
          flagOf(l),
          Number.isInteger(q) ? null : q,
        );
      } else push(pending && /^[a-z]/.test(name) ? `${pending} ${name}` : name, 1, gross, gross, flagOf(l));
      pending = '';
      continue;
    }
    if (NOISE.test(l) || /\d{2}[-/.]\d{2}[-/.]\d{2,4}|\d{2}:\d{2}/.test(l)) {
      if (!started) continue;
    }
    if (/[A-Za-zÀ-ÿ]{3}/.test(l) && !/\d[.,]\d\d/.test(l)) {
      if (pending) warnings.push(`linha sem valor: ${pending}`);
      pending = l;
      continue;
    }
    if (started) warnings.push(`linha não reconhecida: ${l}`);
  }
  if (pending && started) warnings.push(`linha sem valor: ${pending}`);
  const sum = items.reduce((s, i) => s + i.netCents, 0);
  return { items, printedTotalCents: printedTotal, sumCents: sum, warnings };
}

/**
 * Soma dos itens x total do QR. ok = fecha com o total (até 1 centavo) e nenhuma linha tem quantidade x preço errado.
 * `hint` ajuda a achar o erro quando não fecha: linhas com conta errada, ou uma linha cujo valor é exatamente a diferença (sobra ou falta).
 */
export function checkItems(
  items: OcrItem[],
  totalCents: Cents,
): { ok: boolean; sumCents: Cents; diffCents: Cents; bad: number[]; hint: number[] } {
  const sum = items.reduce((s, i) => s + i.netCents, 0);
  const diff = sum - totalCents;
  const bad = items.flatMap((i, k) => (i.bad ? [k] : []));
  const hint =
    diff === 0 ? [] : items.flatMap((i, k) => (Math.abs(Math.abs(i.netCents) - Math.abs(diff)) < 0.5 ? [k] : []));
  return { ok: Math.abs(diff) <= 1 && !bad.length && items.length > 0, sumCents: sum, diffCents: diff, bad, hint };
}

/** Edita uma linha (nome, quantidade, preço unitário ou valor): recalcula o valor quando muda quantidade/preço, mantendo o desconto. */
export function editItem(it: OcrItem, patch: Partial<OcrItem>): OcrItem {
  const n: OcrItem = { ...it, ...patch };
  if ('qty' in patch || 'unitCents' in patch) {
    n.grossCents = Math.round(n.weightKg != null ? n.weightKg * n.unitCents : n.qty * n.unitCents);
  }
  if (n.kind === 'discount') {
    n.netCents = -Math.abs(n.discountCents);
    n.unitCents = n.netCents;
    n.grossCents = 0;
  } else n.netCents = n.grossCents - (n.discountCents || 0);
  n.bad = n.kind === 'item' && wrong(n.qty, n.weightKg, n.unitCents, n.grossCents);
  return n;
}

/**
 * Registros para o cofre (mesmos `receipts` e `receipt-lines` das faturas digitais; `source: 'qr-ocr'`, `qrId` = id da fatura do QR).
 * `qr` = registro de receipt-qr; `store` = nome do comerciante; `items` já conferidos. O texto do OCR e a foto nunca são guardados.
 */
export function ocrRecords(
  qr: { id: string; date: string; number: string; totalCents: Cents },
  store: string,
  items: OcrItem[],
  expenseId: string | null = null,
) {
  const chk = checkItems(items, qr.totalCents);
  return receiptRecords(
    {
      store,
      branch: '',
      date: qr.date,
      time: '',
      doc: qr.number,
      grossCents: items.reduce((s, i) => s + (i.kind === 'item' ? i.grossCents : 0), 0),
      savingsCents: items.reduce((s, i) => s + i.discountCents, 0),
      paidCents: qr.totalCents,
      payment: '',
      card: '',
      cardType: '',
      items: items.map(({ bad: _bad, ...i }) => i),
      check: { ok: chk.ok, sumCents: chk.sumCents, diffCents: chk.diffCents },
    },
    { source: 'qr-ocr', qrId: qr.id, ...(expenseId && { expenseId }) },
  );
}
