// Itens de uma fatura lidos por OCR da foto do talão (faturas.html, depois do QR). Sem DOM nem rede: testado por test/qr-ocr.test.mjs.
// O OCR erra (papel térmico, fonte pequena), então nada é gravado sem conferir: a soma dos itens tem de fechar com o total do QR.
import { receiptRecords } from './receipt.js';

const r2 = n => Math.round(n * 100) / 100;
const DIG = '[\\dOoIl]';   // dígitos que o OCR costuma confundir com letras
const MONEY = `-?${DIG}{1,4}\\s?[.,]\\s?${DIG}{2}`;
const toNum = s => { const t = String(s).replace(/[Oo]/g, '0').replace(/[Il]/g, '1').replace(/\s/g, '').replace(',', '.'); return Number(t); };
const VAT = '(?:\\s+(?:[A-Za-zÀ-ÿ]|\\(?\\d{1,2}(?:[.,]\\d+)?\\s?%\\)?|[*#]|[A-Fa-f]\\s?\\d{1,2}%?))?';   // letra ou taxa do IVA depois do valor
const END = new RegExp(`^(.*?)\\s*(${MONEY})\\s*(?:€|EUR)?${VAT}\\s*$`, 'i');
const QTY_FULL = new RegExp(`^\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:un|kg|uni|und)?\\s*[xX*]\\s*(${MONEY})\\s*(?:€|EUR)?(?:\\s*/\\s*(?:un|kg))?\\s+(${MONEY})\\s*(?:€|EUR)?${VAT}\\s*$`, 'i');
const QTY_ONLY = new RegExp(`^\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:un|kg|uni|und)?\\s*[xX*]\\s*(${MONEY})\\s*(?:€|EUR)?(?:\\s*/\\s*(?:un|kg))?\\s*$`, 'i');
const STOP = /^\s*(sub\s?-?total|total\b|a pagar|total a pagar|multibanco|numer[aá]rio|dinheiro|mb way|troco|entregue|cart[aã]o|visa|mastercard|pagamento|resumo|taxa\b|incid[eê]ncia|iva\b|base\b)/i;
const NOISE = /^\s*(nif|contribuinte|fatura|fs\b|ft\b|fr\b|data|hora|caixa|operador|obrigado|artigo|descri|qtd|pre[cç]o|valor|v[aá]lido)/i;
const DISCOUNT = /(desconto|poupan[cç]a|promo[cç][aã]o|cup[aã]o|vale|abatimento)/i;

const clean = l => String(l).replace(/[|_~`´‘’]/g, ' ').replace(/\s{2,}/g, ' ').trim();

/**
 * Texto do OCR -> { items, printedTotal, sum, warnings }. `items`: kind item|discount, name, qty, weightKg?, unit, gross, discount, net, flag, bad?
 * Só lê o trecho entre o cabeçalho e a linha de TOTAL. Linhas que não deram para ler entram em `warnings` (nunca são inventadas).
 */
export function parseOcrItems(text) {
  const ls = String(text || '').split(/\r?\n/).map(clean).filter(Boolean);
  const items = [], warnings = [];
  let pending = '', last = null, printedTotal = null, started = false;
  const flagOf = l => { const m = /\s([A-Za-zÀ-ÿ])\s*$/.exec(l); return m ? m[1].normalize('NFD')[0].toUpperCase() : ''; };   // o OCR às vezes põe acento (À)
  const push = (name, qty, unit, gross, flag, weightKg) => {
    const it = { kind: 'item', name: name.trim(), section: '', flag, qty, unit, gross, discount: 0, net: gross };
    if (weightKg != null) { it.qty = 1; it.weightKg = weightKg; }
    const exp = weightKg != null ? weightKg * unit : qty * unit;
    if (Math.abs(exp - gross) > 0.02) it.bad = true;
    items.push(it); last = it; started = true;
  };
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    if (STOP.test(l)) {
      const isTotal = /^\s*(total(?!\s*(?:de\s+)?(?:iva|poupan|desconto))|a pagar)/i.test(l), m = isTotal && END.exec(l);
      if (m && printedTotal == null) printedTotal = toNum(m[2]);
      if (m && started) break;   // o total fecha a lista de itens
      continue;
    }
    let m = QTY_FULL.exec(l);
    if (m && pending) {   // "2 x 1,99 3,98 A", com o nome na linha de cima
      const q = toNum(m[1]), unit = toNum(m[2]), gross = toNum(m[3]), weight = /[.,]\d/.test(m[1]) && !Number.isInteger(q) ? q : null;
      push(pending, weight != null ? 1 : q, unit, gross, flagOf(l), weight); pending = ''; continue;
    }
    m = QTY_ONLY.exec(l);
    if (m && last && !pending) { const q = toNum(m[1]), unit = toNum(m[2]); if (Number.isInteger(q)) { last.qty = q; last.unit = unit; last.bad = Math.abs(q * unit - last.gross) > 0.02; } else { last.qty = 1; last.weightKg = q; last.unit = unit; last.bad = Math.abs(q * unit - last.gross) > 0.02; } continue; }
    m = END.exec(l);
    if (m && m[1] && /[A-Za-zÀ-ÿ]{2}/.test(m[1])) {
      let name = m[1].trim(), gross = toNum(m[2]);
      const inline = /^(.*?)\s+(\d+(?:[.,]\d+)?)\s*[xX*]\s*(\d+[.,]\d\d)$/.exec(name);   // "LEITE 2 x 0,89 1,78"
      if (DISCOUNT.test(name) || gross < 0) {
        const v = Math.abs(gross);
        if (last && /^(desconto|poupan|promo|cup|vale)/i.test(name) && !pending) { last.discount = r2(last.discount + v); last.net = r2(last.gross - last.discount); }
        else { items.push({ kind: 'discount', name, section: '', flag: '', qty: 1, unit: -v, gross: 0, discount: v, net: -v }); started = true; }
        pending = ''; continue;
      }
      if (inline) { const q = toNum(inline[2]); push(inline[1], Number.isInteger(q) ? q : 1, toNum(inline[3]), gross, flagOf(l), Number.isInteger(q) ? null : q); }
      else push(pending && /^[a-z]/.test(name) ? pending + ' ' + name : name, 1, gross, gross, flagOf(l));
      pending = ''; continue;
    }
    if (NOISE.test(l) || /\d{2}[-/.]\d{2}[-/.]\d{2,4}|\d{2}:\d{2}/.test(l)) { if (!started) continue; }
    if (/[A-Za-zÀ-ÿ]{3}/.test(l) && !/\d[.,]\d\d/.test(l)) { if (pending) warnings.push('linha sem valor: ' + pending); pending = l; continue; }
    if (started) warnings.push('linha não reconhecida: ' + l);
  }
  if (pending && started) warnings.push('linha sem valor: ' + pending);
  const sum = r2(items.reduce((s, i) => s + i.net, 0));
  return { items, printedTotal, sum, warnings };
}

/**
 * Soma dos itens x total do QR. ok = fecha com o total (até 1 cêntimo) e nenhuma linha tem quantidade x preço errado.
 * `hint` ajuda a achar o erro quando não fecha: linhas com conta errada, ou uma linha cujo valor é exatamente a diferença (sobra ou falta).
 */
export function checkItems(items, total) {
  const sum = r2(items.reduce((s, i) => s + i.net, 0)), diff = r2(sum - total);
  const bad = items.map((i, k) => i.bad ? k : -1).filter(k => k >= 0);
  const hint = diff === 0 ? [] : items.map((i, k) => Math.abs(Math.abs(i.net) - Math.abs(diff)) < 0.005 ? k : -1).filter(k => k >= 0);
  return { ok: Math.abs(diff) < 0.015 && !bad.length && items.length > 0, sum, diff, bad, hint };
}

/** Edita uma linha (nome, quantidade, preço unitário ou valor): recalcula o valor quando muda quantidade/preço, mantendo o desconto. */
export function editItem(it, patch) {
  const n = { ...it, ...patch };
  if ('qty' in patch || 'unit' in patch) { const base = n.weightKg != null ? n.weightKg * n.unit : n.qty * n.unit; n.gross = r2(base); }
  if (n.kind === 'discount') { n.net = -Math.abs(n.discount); n.unit = n.net; n.gross = 0; }
  else n.net = r2(n.gross - (n.discount || 0));
  n.bad = n.kind === 'item' && Math.abs((n.weightKg != null ? n.weightKg * n.unit : n.qty * n.unit) - n.gross) > 0.02;
  return n;
}

/**
 * Registros para o cofre (mesmos `receipts` e `receipt-lines` das faturas digitais; `source: 'qr-ocr'`, `qrId` = id da fatura do QR).
 * `qr` = registro de receipt-qr; `store` = nome do comerciante; `items` já conferidos. O texto do OCR e a foto nunca são guardados.
 */
export function ocrRecords(qr, store, items, expenseId = null) {
  const chk = checkItems(items, qr.total);
  const r = {
    store, branch: '', date: qr.date, time: '', doc: qr.number, gross: r2(items.reduce((s, i) => s + (i.kind === 'item' ? i.gross : 0), 0)),
    savings: r2(items.reduce((s, i) => s + i.discount, 0)), paid: qr.total, payment: '', card: '', cardType: '', vat: {},
    items: items.map(({ bad, ...i }) => i), check: { ok: chk.ok, sum: chk.sum, diff: chk.diff },
  };
  return receiptRecords(r, { source: 'qr-ocr', qrId: qr.id, ...(expenseId && { expenseId }) });
}
