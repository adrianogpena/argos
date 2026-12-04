// Fictional receipt texts in the layouts of the v1 test samples, with random items and consistent totals.
import type { Rng } from './gen.js';

const fmt = (c: number): string => (c / 100).toFixed(2).replace('.', ',');
const fmtW = (g: number): string => (g / 1000).toFixed(3).replace('.', ',');
const NAMES = [
  'ARROZ EXEMPLO 1KG',
  'LEITE UHT EXEMPLO',
  'FRANGO EXEMPLO',
  'PÃO DE QUEIJO UN',
  'COLA ZERO LATA 33',
  'MAÇÃ EXEMPLO KG',
  'BOLACHA MARIA EXEMPLO',
  'DETERGENTE LOIÇA EXEMPLO',
  'IOGURTE NATURAL',
  'CHOCOLATE LEITE 200G',
  'PIZZA ATUM PD 350G',
  'PHALAENOPSIS 1 HASTE',
  'RAÇÃO CÃO EXEMPLO',
];

type It = {
  name: string;
  kind: 'simple' | 'weight' | 'qty';
  unit: number;
  qty: number;
  grams: number;
  total: number;
  disc: number;
};

function items(r: Rng, n: number, allowDisc = true): It[] {
  return Array.from({ length: n }, () => {
    const kind = r.pick(['simple', 'simple', 'weight', 'qty'] as const);
    const unit = r.int(20, 1500);
    const qty = kind === 'qty' ? r.int(2, 6) : 1;
    const grams = kind === 'weight' ? r.int(100, 1900) : 0;
    const total = kind === 'weight' ? Math.round((grams * unit) / 1000) : kind === 'qty' ? qty * unit : unit;
    const disc = allowDisc && kind === 'simple' && r.chance(0.3) ? r.int(1, Math.max(1, Math.floor(total / 2))) : 0;
    return { name: r.pick(NAMES), kind, unit, qty, grams, total, disc };
  });
}

export function genPingo(r: Rng, y = 2026, m = 3, d = 5): string {
  const secs: [string, string][] = [
    ['MERCEARIA + PET FOOD', 'E'],
    ['LEITE', 'C'],
    ['TALHO', 'C'],
    ['PADARIA/PASTELARIA', 'E'],
    ['BEBIDAS', 'E'],
  ];
  const lines: string[] = ['EXEMPLO', 'Artigos'];
  let gross = 0;
  let sav = 0;
  for (const [sec, flag] of secs.slice(0, r.int(2, 5))) {
    lines.push(sec);
    for (const it of items(r, r.int(1, 3))) {
      if (it.kind === 'simple') lines.push(`${flag} ${it.name} ${fmt(it.total)}`);
      else if (it.kind === 'weight')
        lines.push(`${flag} ${it.name} ${fmtW(it.grams)} X ${fmt(it.unit)} ${fmt(it.total)}`);
      else lines.push(`${flag} ${it.name} UN ${it.qty} X ${fmt(it.unit)} ${fmt(it.total)}`);
      gross += it.total;
      if (it.disc) {
        lines.push(`Poupança Imediata (${fmt(it.disc)})`);
        sav += it.disc;
      }
    }
  }
  const dep = r.chance(0.5) ? 10 : 0;
  if (dep)
    lines.push(
      'DEPÓSITO VOLTA',
      `I ºVALOR DEPÓSITO ${fmt(dep)}`,
      '------------------------------------------------',
      `ºTotal Depósito Volta = ${fmt(dep)}`,
      '------------------------------------------------',
    );
  gross += dep;
  const paid = gross - sav;
  const dd = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  lines.push('Resumo', `TOTAL ${fmt(gross)}`);
  if (sav) lines.push(`TOTAL POUPANÇA (${fmt(sav)})`);
  lines.push(
    `TOTAL A PAGAR ${fmt(paid)}`,
    'Pagamentos',
    `TOTAL PAGO ${fmt(paid)}`,
    `Multibanco ${fmt(paid)}`,
    'Resumo IVA',
    'Taxa Valor s/IVA Valor IVA Valor c/IVA',
    `C 6% 7,92 0,48 ${fmt(paid)}`,
    `003304 ${dd} 18:${String(r.int(10, 59))} 0765 0065 0730`,
    '------------------------------------------------',
    'PINGO DOCE',
    '730-EXEMPLO',
    'Terminal Pagamento Automático: 00000000',
    `${String(y).slice(2)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')} 18:09:53 Per074 Tr005 Msg996`,
    'CARTAO: ****1234 TC:AAAA',
    r.pick(['Visa Credit', 'Visa Debit']),
    `Fatura Simplificada FS 07300652603050929/${String(r.int(1, 999999)).padStart(6, '0')}`,
  );
  return lines.join('\n');
}

export function genInter(r: Rng): string {
  const lines = [
    'INTERMARCHE EXEMPLO',
    'FATURA SIMPLIFICADA',
    `DOCUMENTO No:FS 0X0000000/${String(r.int(1, 9999)).padStart(4, '0')}`,
    'ARTIGO(S) Preço IVA',
  ];
  let total = 0;
  let n = 0;
  for (const it of items(r, r.int(2, 6), false)) {
    lines.push(` ART# 00000000000${n++}`);
    if (it.kind === 'weight')
      lines.push(`*${it.name}`, `${fmtW(it.grams)} kg X ${fmt(it.unit)}EURO/kg Eur${fmt(it.total)} A`);
    else lines.push(`${it.name} Eur${fmt(it.total)} ${r.pick(['A', 'B'])}`);
    total += it.total;
  }
  if (r.chance(0.5)) {
    lines.push('DEPOSITO LATA 1 UN. Eur0,10 C');
    total += 10;
  }
  lines.push(
    ` ${n} Art., COM TOTAL DE Eur${fmt(total)}`,
    ` MULTIBANCO Eur${fmt(total)}`,
    'TROCO Eur0,00',
    ' NUMERARIO Eur0,00',
    'RECAPITULATIVO IVA',
    'COD. TAXA Iliqui. IVA Liquido',
    'A 6,00% 2,36 0,14 2,50',
    `9:11:06 2026-03- ${r.int(1, 9)}`,
    'CARTAO: ****1234 TC:BBBB',
    'A0000000031010 Visa Debit',
  );
  return lines.join('\n');
}

export function genLidl(r: Rng): string {
  const lines = [
    'LIDL & Cia - EXEMPLO - CENTRO',
    'Rua Exemplo 1',
    'FATURA SIMPLIFICADA',
    'Original Data de Venda: 2026-03-07',
    `No : FS 025600000/${String(r.int(1, 999999)).padStart(6, '0')}`,
    'NIF...: CONSUMIDOR FINAL',
    '----------------------------------',
    'EUR',
  ];
  let total = 0;
  let promo = 0;
  for (const it of items(r, r.int(1, 4), false)) {
    if (it.kind === 'simple') {
      lines.push(`${it.name} ${fmt(it.total)} B`);
      if (r.chance(0.3)) {
        const p = r.int(1, Math.max(1, Math.floor(it.total / 3)));
        lines.push(`Promoção -${fmt(p)}`);
        total += it.total - p;
        promo += p;
        continue;
      }
    } else if (it.kind === 'weight')
      lines.push(`${it.name} ${fmt(it.total)} B`, 'kg x', `${fmtW(it.grams)} ${fmt(it.unit)} EUR/kg`);
    else lines.push(it.name, fmt(it.unit), 'x', String(it.qty), `${fmt(it.total)} B`);
    total += it.total;
  }
  lines.push('Deposito 0.10', '0,10', 'x', '2', '0,20 F', '------------');
  total += 20;
  const paid = total - 20;
  lines.push(
    `Total ${fmt(total)}`,
    '============',
    'DEPOSITO 0,20',
    `DINHEIRO ${fmt(paid + 200)}`,
    'TROCO -2,00',
    'Taxa Base Imp. Val.Total Val.IVA',
    '%',
    '6',
    'B 2,60 2,75 0,15',
    '¦ Total de promoções e descontos ¦',
    `¦ ${fmt(promo)}EUR ¦`,
    'ATCUD: AAAA-000001',
    '000256 000001/',
    '001 07.03.26 10:15',
    'Documento válido como recibo.',
  );
  return lines.join('\n');
}

export function genContinente(r: Rng): string {
  const lines = [
    'CBD EXEMPLO',
    'Modelo Continente Hipermercados SA',
    'Fatura Simplificada Original',
    `Nro:FS AAA001/${String(r.int(1, 999999)).padStart(6, '0')} 11/09/2024 08:52 | NIF:PT999999990`,
    'IVA DESCRICAO VALOR',
  ];
  let sub = 0;
  for (const sec of ['Soft Drinks:', 'Frutas e Legumes:', 'Padaria:'].slice(0, r.int(1, 3))) {
    lines.push(sec);
    for (const it of items(r, r.int(1, 3), false)) {
      const f = r.pick(['A', 'C']);
      if (it.kind === 'simple') lines.push(`(${f}) ${it.name} ${fmt(it.total)}`);
      else if (it.kind === 'weight')
        lines.push(`(${f}) ${it.name}`, `${fmtW(it.grams)} X ${fmt(it.unit)} ${fmt(it.total)}`);
      else lines.push(`(${f}) ${it.name}`, `${it.qty} X ${fmt(it.unit)} ${fmt(it.total)}`);
      sub += it.total;
    }
  }
  const card = r.chance(0.5) ? r.int(1, Math.max(1, Math.floor(sub / 4))) : 0;
  lines.push(`SUBTOTAL ${fmt(sub)}`);
  if (card) lines.push(`Desconto Cartao Utilizado ${fmt(card)}`);
  const toPay = sub - card;
  const voucher = r.chance(0.4) ? r.int(1, Math.max(1, Math.floor(toPay / 3))) : 0;
  lines.push(`TOTAL A PAGAR ${fmt(toPay)}`);
  if (voucher) lines.push(`V. Fornecedor ${fmt(voucher)}`);
  lines.push(
    `Cartao Credito ${fmt(toPay - voucher)}`,
    'Total de descontos e poupancas 0,80',
    '%IVA Total Liq. IVA Total',
    '(A) 6,00% 2,10 0,13 2,23',
  );
  return lines.join('\n');
}

export const genReceipt = (r: Rng): string => r.pick([genPingo, genInter, genLidl, genContinente])(r);
