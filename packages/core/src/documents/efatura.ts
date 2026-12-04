// e-fatura (Portal das Finanças): linhas do CSV/tabela "Adquirente" -> faturas, vínculo com Gastos e sugestão de comerciante.
// Lógica pura; os dados reais ficam fora do git. Valores em centavos.
// Não portado do v1: `nextBatches`/`recordBatch` (lotes da cota diária do KV, inúteis no D1).
import { type Cents, PROFILES, plain, type ReconDoc, type ReconTarget, reconcile, toCents } from '../base/index.js';

/** "127,23 €" -> centavos (12723). NaN se não for número. */
export const parseMoney = (s: unknown): Cents => {
  const n = Number.parseFloat(
    String(s)
      .replace(/[^\d,-]/g, '')
      .replace(',', '.'),
  );
  return Number.isFinite(n) ? toCents(n) : Number.NaN;
};

export type Invoice = {
  id: string;
  nif: string;
  name: string;
  setor: string;
  num: string;
  atcud: string;
  tipo: string;
  date: string;
  totalCents: Cents;
  vatCents: Cents;
  baseCents: Cents;
  sit: string;
};

/** Linha de 11 colunas (Setor, Emitente "NIF - nome", "Nº / ATCUD", Tipo, Data, Total, IVA, Base, Situação, ...). null se inválida. */
export function parseRow(r: unknown): Invoice | null {
  if (!Array.isArray(r) || r.length < 9) return null;
  const [setor, emit, doc, tipo, date, total, vat, base, sit] = r.map((c) => String(c ?? '').trim()) as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const m = emit.match(/^(\d{9}) - (.+)$/);
  const d = doc.split(' / ');
  if (!m || !doc || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = parseMoney(total);
  if (Number.isNaN(t)) return null;
  const nif = m[1] as string;
  const atcud = d.length > 1 ? (d[d.length - 1] as string).trim() : '';
  const num = d.length > 1 ? d.slice(0, -1).join(' / ').trim() : doc;
  const id = `${nif}-${atcud || num.replace(/[^A-Za-z0-9]+/g, '_')}`.slice(0, 40); // sem ATCUD (faturas antigas): usa o número
  return {
    id,
    nif,
    name: (m[2] as string).trim(),
    setor,
    num,
    atcud,
    tipo,
    date,
    totalCents: t,
    vatCents: parseMoney(vat) || 0,
    baseCents: parseMoney(base) || 0,
    sit,
  };
}

type Voidable = { sit: string; tipo: string };
export const isVoid = (inv: Voidable): boolean => /anulad/i.test(inv.sit) || /^nota de cr[eé]dito$/i.test(inv.tipo);

const STOP = new Set([
  'compra',
  'pag',
  'pagserv',
  'serv',
  'trf',
  'dd',
  'mbway',
  'levantamento',
  'cartao',
  'pagamento',
  'servicos',
  'transf',
  'portugal',
  'porto',
  'gaia',
  'vila',
  'nova',
  'coimbra',
  'lisboa',
  'lda',
  'unipessoal',
  'entidade',
]);
// códigos de terminal do banco (5061, 7565) não identificam o emitente
const tokens = (s: string): string[] =>
  plain(s)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !STOP.has(t) && !/^\d{1,4}$/.test(t));

export type EfaturaExpense = {
  id: string;
  date: string;
  amountCents: Cents;
  note?: string;
  key?: string;
  category?: string;
  label?: string;
};
export type InvoiceLike = {
  id: string;
  nif: string;
  name: string;
  date: string;
  totalCents: Cents;
  sit: string;
  tipo: string;
};
export type InvoiceLink = { xid: string; d: number; tag: 'p5' | 'wide' };

const bankText = (x: { note?: string; key?: string }): string => `${x.note || ''} ${x.key || ''}`;

/**
 * Liga cada fatura a um lançamento de Gastos de mesmo valor (motor `reconcile`, perfil `efatura`). 1 a 1.
 * Passo curto: de 1 dia antes a 5 dias depois da fatura. Passo largo: 6 a 45 dias, só se o texto do banco citar o emitente
 * (débitos automáticos de água/luz/seguro demoram além de 5 dias; sem essa exigência valores pequenos casam por acaso).
 * O emitente é identificado por tokens do nome e por assinaturas aprendidas por NIF (tokens que aparecem em 2+ lançamentos
 * já ligados, 40% ou mais deles). Faturas anuladas e notas de crédito são ignoradas. Retorna Map(idFatura -> { xid, d, tag }).
 */
export function matchInvoices(invoices: InvoiceLike[], expenses: EfaturaExpense[]): Map<string, InvoiceLink> {
  const exps = expenses.filter((x) => x.amountCents > 0);
  const inv = invoices.filter((i) => !isVoid(i));
  const targets: ReconTarget[] = exps.map((x) => ({
    id: x.id,
    date: x.date,
    amountCents: x.amountCents,
    text: bankText(x),
  }));
  const docsOf = (list: InvoiceLike[], issuerTokens: Map<string, string[]>): ReconDoc[] =>
    list.map((i) => ({
      id: i.id,
      date: i.date,
      amountCents: i.totalCents,
      issuerTokens: issuerTokens.get(i.nif) ?? [],
    }));
  const link = new Map<string, InvoiceLink>();
  const byInv = new Map(inv.map((i) => [i.id, i]));
  const byExp = new Map(exps.map((x) => [x.id, x]));
  const record = (m: { docId: string; targetId: string; step: 'short' | 'wide' }) => {
    const i = byInv.get(m.docId) as InvoiceLike;
    const x = byExp.get(m.targetId) as EfaturaExpense;
    const d = Math.round((Date.parse(`${x.date}T00:00:00Z`) - Date.parse(`${i.date}T00:00:00Z`)) / 864e5);
    link.set(i.id, { xid: x.id, d, tag: m.step === 'short' ? 'p5' : 'wide' });
  };

  // 1) passo curto, sem exigir menção ao emitente
  for (const m of reconcile(docsOf(inv, new Map()), targets, {
    ...PROFILES.coverflex,
    amountTolCents: 1,
    pairing: 'global',
    preferExact: true,
  }))
    record(m);

  // assinaturas por NIF: tokens do nome + tokens recorrentes nos lançamentos já ligados
  const per = new Map<string, EfaturaExpense[]>();
  for (const [id, l] of link) {
    const i = byInv.get(id) as InvoiceLike;
    const list = per.get(i.nif) ?? [];
    list.push(byExp.get(l.xid) as EfaturaExpense);
    per.set(i.nif, list);
  }
  const sig = new Map<string, Set<string>>();
  for (const i of inv) if (!sig.has(i.nif)) sig.set(i.nif, new Set(tokens(i.name)));
  for (const [nif, xs] of per) {
    if (xs.length < 2) continue;
    const cnt: Record<string, number> = {};
    for (const x of xs) for (const t of new Set(tokens(bankText(x)))) cnt[t] = (cnt[t] || 0) + 1;
    for (const [t, c] of Object.entries(cnt)) {
      if (c >= 2 && c / xs.length >= 0.4) sig.get(nif)?.add(t);
    }
  }

  // 2) passo largo (6..45 dias) para o que sobrou, com o texto do banco citando o emitente
  const used = new Set([...link.values()].map((l) => l.xid));
  const issuer = new Map([...sig].map(([nif, s]) => [nif, [...s]]));
  const rest = inv.filter((i) => !link.has(i.id));
  const free = targets.filter((t) => !used.has(t.id));
  for (const m of reconcile(rest.length ? docsOf(rest, issuer) : [], free, {
    ...PROFILES.efatura,
    pairing: 'global',
    preferExact: true,
  })) {
    if (m.step === 'wide') record(m);
  }
  return link;
}

const genericCategory = (c: string, l: string): boolean =>
  !c || (c === 'Outros' && (!l || /n[aã]o identificado/i.test(l)));

export type MerchantSuggestion = {
  nif: string;
  name: string;
  n: number;
  lk: number;
  category: string;
  label: string;
  share: number;
  conf: 'alta' | 'media' | 'baixa';
  generic: boolean;
};

/**
 * Sugestão de categoria por emitente (NIF) a partir dos lançamentos ligados.
 * alta = 85% ou mais na mesma categoria com 2+ ligações; media = 60% ou mais; o resto não é sugerido.
 */
export function merchantSuggestions(
  invoices: InvoiceLike[],
  links: Map<string, { xid: string }>,
  expenses: EfaturaExpense[],
): MerchantSuggestion[] {
  const byX = new Map(expenses.map((x) => [x.id, x]));
  type Acc = {
    nif: string;
    name: string;
    n: number;
    lk: number;
    cats: Map<string, number>;
    labels: Map<string, number>;
  };
  const by = new Map<string, Acc>();
  for (const i of invoices) {
    if (isVoid(i)) continue;
    let m = by.get(i.nif);
    if (!m) {
      m = { nif: i.nif, name: i.name, n: 0, lk: 0, cats: new Map(), labels: new Map() };
      by.set(i.nif, m);
    }
    m.n++;
    const l = links.get(i.id);
    const x = l && byX.get(l.xid);
    if (x) {
      m.lk++;
      const cat = x.category ?? '';
      m.cats.set(cat, (m.cats.get(cat) || 0) + 1);
      const k = `${cat}|${x.label || ''}`;
      m.labels.set(k, (m.labels.get(k) || 0) + 1);
    }
  }
  const out: MerchantSuggestion[] = [];
  for (const m of by.values()) {
    if (!m.lk) continue;
    const top = [...m.cats].sort((a, b) => b[1] - a[1])[0] as [string, number];
    const [category, c] = top;
    const share = c / m.lk;
    const lab = [...m.labels].filter(([k]) => k.split('|')[0] === category).sort((a, b) => b[1] - a[1])[0];
    const label = lab ? (lab[0].split('|')[1] ?? '') : '';
    const conf = share >= 0.85 && m.lk >= 2 ? 'alta' : share >= 0.6 ? 'media' : 'baixa';
    out.push({
      nif: m.nif,
      name: m.name,
      n: m.n,
      lk: m.lk,
      category,
      label,
      share,
      conf,
      generic: genericCategory(category, label),
    });
  }
  return out.sort((a, b) => b.lk - a.lk);
}

export type InvoiceRecord = {
  id: string;
  nif: string;
  name: string;
  setor: string;
  num: string;
  tipo: string;
  date: string;
  totalCents: Cents;
  vatCents: Cents;
  baseCents: Cents;
  sit: string;
  expenseId?: string;
};

/** Registro da coleção `efatura` (id = NIF-ATCUD). */
export function invoiceRecord(inv: Invoice, link?: { xid: string } | undefined): InvoiceRecord {
  const r: InvoiceRecord = {
    id: inv.id,
    nif: inv.nif,
    name: inv.name.slice(0, 60),
    setor: inv.setor.slice(0, 60),
    num: inv.num.slice(0, 40),
    tipo: inv.tipo,
    date: inv.date,
    totalCents: inv.totalCents,
    vatCents: inv.vatCents,
    baseCents: inv.baseCents,
    sit: inv.sit,
  };
  if (link) r.expenseId = link.xid;
  return r;
}

/** Registros de `qr-merchants` para os emitentes de confiança alta/média, sem sobrescrever os que já existem. */
export function merchantRecords(
  suggestions: MerchantSuggestion[],
  existingIds: Iterable<string> = [],
): { id: string; name: string; category: string }[] {
  const have = new Set(existingIds);
  return suggestions
    .filter((s) => s.conf !== 'baixa' && !s.generic && !have.has(s.nif))
    .map((s) => ({ id: s.nif, name: s.name.replace(/\s+/g, ' ').slice(0, 40), category: s.category.slice(0, 40) }));
}
