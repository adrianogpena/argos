// Deterministic fictional generators (fixed seed, no dependency).
export class Rng {
  private s: number;
  constructor(seed = 20261204) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  pick<T>(a: readonly T[]): T {
    return a[this.int(0, a.length - 1)] as T;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

export const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

export function genDate(r: Rng, from = '2024-01', to = '2026-12'): string {
  const [fy, fm] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  const idx = r.int(fy * 12 + fm - 1, ty * 12 + tm - 1);
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return `${y}-${pad(m)}-${pad(r.int(1, 28))}`;
}

export const genCents = (r: Rng, lo = 1, hi = 200000): number => r.int(lo, hi);

export const MERCHANTS = [
  'Mercado Exemplo',
  'Posto Exemplo Combustível',
  'Café Açoriano',
  'Farmácia São João',
  'Padaria Pão Quente',
  'Ginásio Exemplo',
  'Streaming Exemplo',
  'Seguro Ficticio Lda',
  'Água e Luz Exemplo',
  'Restaurante Pôr do Sol',
  'Livraria Exemplo',
  'Oficina Auto Exemplo',
] as const;

const PREFIXES = ['COMPRA', 'PAGAMENTO', 'POS', 'MBWAY', 'DD', 'TRANSF', 'COMPRAS'] as const;
export const CATEGORIES = ['Mercado', 'Transporte', 'Saúde', 'Contas', 'Lazer', 'Restaurantes', 'Seguros', 'Outros'];

export function genDesc(r: Rng): string {
  const m = r.pick(MERCHANTS);
  const num = r.chance(0.5) ? ` ${r.int(100, 99999)}` : '';
  const ref = r.chance(0.3) ? ` REF ${r.int(1000, 9999)}` : '';
  return `${r.pick(PREFIXES)} ${m.toUpperCase()}${num}${ref}`;
}

export type GenExpense = {
  id: string;
  date: string;
  cents: number;
  category: string;
  note: string;
  need: 'essential' | 'flexible' | '';
  source: string;
  key?: string;
  label?: string;
  auto?: boolean;
};

export function genExpenses(r: Rng, n: number, from = '2024-01', to = '2026-12'): GenExpense[] {
  const out: GenExpense[] = [];
  for (let i = 0; i < n; i++) {
    const merchant = r.pick(MERCHANTS);
    const e: GenExpense = {
      id: `e${i}`,
      date: genDate(r, from, to),
      cents: genCents(r),
      category: r.pick(CATEGORIES),
      note: `${r.pick(PREFIXES)} ${merchant.toUpperCase()} ${r.int(100, 999)}`,
      need: r.pick(['essential', 'flexible', ''] as const),
      source: r.pick(['bank', 'bank', 'card', 'manual']),
    };
    if (r.chance(0.8)) e.key = merchant.toLowerCase().replace(/[^a-z]+/g, '-');
    if (r.chance(0.3)) e.label = r.pick(['Combustível', 'Café', 'Lanche', 'Farmácia']);
    if (r.chance(0.2)) e.auto = true;
    out.push(e);
  }
  return out;
}

/** Fixed monthly merchants plus noise: exercises recurring/forecast/projection. */
export function genRecurringExpenses(r: Rng, from = '2024-01', to = '2026-12'): GenExpense[] {
  const out = genExpenses(r, 600, from, to);
  const [fy, fm] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  let id = 0;
  for (let idx = fy * 12 + fm - 1; idx <= ty * 12 + tm - 1; idx++) {
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    for (const [key, base, day, cat] of [
      ['aluguel-exemplo', 65000, 3, 'Moradia'],
      ['streaming-exemplo', 1299, 12, 'Assinaturas'],
      ['ginasio-exemplo', 3500, 7, 'Saúde'],
    ] as const) {
      out.push({
        id: `f${id++}`,
        date: `${y}-${pad(m)}-${pad(day)}`,
        cents: base + r.int(-50, 50),
        category: cat,
        note: `DD ${key.toUpperCase().replace(/-/g, ' ')}`,
        need: 'essential',
        source: 'bank',
        key,
      });
    }
  }
  return out;
}

export function genBankLines(r: Rng, months: string[]) {
  const out: {
    account: string;
    stmt: string;
    file: string;
    seq: number;
    date: string;
    desc: string;
    cents: number;
    balanceCents: number;
  }[] = [];
  for (const stmt of months) {
    let bal = r.int(100000, 500000);
    let seq = 0;
    for (let i = 0; i < 25; i++) {
      const credit = r.chance(0.2);
      const cents = credit ? r.int(1000, 300000) : -r.int(100, 50000);
      bal += cents;
      const desc = credit
        ? r.pick(['TRF RECEBIDA EXEMPLO', 'VENCIMENTO EMPRESA EXEMPLO', 'JUROS CREDORES'])
        : genDesc(r);
      out.push({
        account: 'SIMPLES',
        stmt,
        file: `${stmt}.pdf`,
        seq: seq++,
        date: `${stmt}-${pad(r.int(1, 28))}`,
        desc,
        cents,
        balanceCents: bal,
      });
    }
  }
  return out;
}

const money = (cents: number): string => {
  const whole = Math.floor(cents / 100);
  const w = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${w}.${pad(cents % 100)}`;
};

const MERCH = [
  'MERCADO EXEMPLO PORTO',
  'CAFE EXEMPLO LISBOA',
  'POSTO EXEMPLO BRAGA',
  'LOJA EXEMPLO',
  'TUI 1 TUI',
  'PAGSERV AGUA EXEMPLO 12345/678 IFTH',
];

/** A fictional card statement text (old layout: YYYY/MM/DD, one line per movement), internally consistent. */
export function genCardText(r: Rng, y: number, m: number, layout: 'old' | 'new' = 'old'): string {
  const mm = pad(m);
  const prev = r.int(0, 300000);
  const purchases = Array.from({ length: r.int(2, 8) }, () => ({
    d: r.int(2, 27),
    merch: r.pick(MERCH),
    cents: r.int(100, 40000),
  }));
  const fee = r.chance(0.5) ? r.int(50, 300) : 0;
  const interest = r.chance(0.8) ? r.int(100, 5000) : 0;
  const stamp = interest ? Math.round(interest * 0.04) : 0;
  const paid = r.int(1000, Math.max(1000, Math.min(prev, 60000)));
  const debits = purchases.reduce((s, p) => s + p.cents, 0) + fee + interest + stamp;
  const balance = prev + debits - paid;
  const optPct = r.pick([5, 10, 15]);
  const tan = r.pick([14.4, 16, 17.4, 21.95]);
  const nextTotal = Math.max(1000, Math.round((balance * optPct) / 100));
  const nInt = r.int(100, 4000);
  const nStamp = Math.round(nInt * 0.14);
  const nFees = r.chance(0.3) ? 96 : 0;
  const nCap = Math.max(0, nextTotal - nInt - nStamp - nFees);
  const head = `EXTRATO VISA CLASSIC ACTIVOBANK N. ${y}/0${mm}
RESUMO DA CONTA
Extrato de: ${y}/${mm}/01 a ${y}/${mm}/28 Moeda: EUR
Emissão do Extrato Anterior: ${y}/${mm}/01 Data de Pagamento: ${y}/${mm}/28
Emissão do Extrato Atual: ${y}/${mm}/27 Opção de Pagamento: ${optPct} %
Conta Cartão: 000000-0000000-00-0 Total a Pagar: ${money(nextTotal)}
Mínimo a Pagar: ${money(Math.max(1000, Math.round(nextTotal * 0.2)))}
Limite de Crédito: ${money(r.int(100000, 400000))}
TAN Pagamento Percentual: ${tan.toFixed(3)}%
RESUMO DE MOVIMENTOS
Créditos Débitos Saldo em Dívida à Data do
Extrato Atual
${money(prev)} ${money(paid)} ${money(debits)} ${money(balance)}
IMPUTAÇÃO DOS VALORES PAGOS NO PERÍODO EXTRATADO
Pagamento ${money(paid)}
Pagamento Percentual ${money(Math.round(paid * 0.9))} ${money(Math.round(paid * 0.07))} ${money(Math.round(paid * 0.02))} ${money(0)} ${money(paid)}
DETALHE DE MONTANTES EM DÍVIDA
Pagamento Percentual Valor Total
${money(balance)} ${money(balance)}
INFORMAÇÃO SOBRE O PRÓXIMO PAGAMENTO
Total a Pagar ${money(nCap)} ${money(nInt)} ${money(nStamp)} ${money(nFees)} ${money(nextTotal)}
Pagamento Percentual ${money(nCap)} ${money(nInt)} ${money(nStamp)} ${money(nFees)} ${money(nextTotal)}
DETALHE DOS MOVIMENTOS
Data
Movimento
Data
Valor Descritivo Rede Débito Crédito
`;
  const lines: string[] = [];
  for (const p of purchases) {
    const d = pad(p.d);
    lines.push(
      layout === 'old'
        ? `${y}/${mm}/${d} ${y}/${mm}/${d} COMPRA ${r.int(1000, 9999)} ${p.merch} ${money(p.cents)}`
        : `${mm}/${d} ${mm}/${d} COMPRA ${r.int(1000, 9999)} ${p.merch} VIS ${money(p.cents)}`,
    );
  }
  const d2 = (n: number) => (layout === 'old' ? `${y}/${mm}/${pad(n)}` : `${mm}/${pad(n)}`);
  lines.push(`${d2(1)} ${d2(10)} >PAGAMENTO CARTAO DE CREDITO ${money(paid)}`);
  if (fee) lines.push(`${d2(20)} ${d2(20)} TAXA LIMITE EXCEDIDO ${money(fee)}`);
  if (interest) lines.push(`${d2(28)} ${d2(27)} DEBITO JUROS ${money(interest)}`);
  if (stamp) lines.push(`${d2(28)} ${d2(27)} IMPOSTO DO SELO S/CRED 863.08 ${money(stamp)}`);
  return `${head}${lines.join('\n')}\nBanco ActivoBank, S.A. - Sede: Rua Exemplo\n`;
}
