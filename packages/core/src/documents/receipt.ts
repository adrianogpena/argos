// Faturas de supermercado (Pingo Doce, Intermarché, Lidl e Continente), lidas do PDF com `pdftotext -raw`.
// Lógica pura: categorias dos produtos, registros, vínculo com Gastos e decomposição preço x quantidade. Valores em centavos.
// O parser fica em receipt-parsers.ts. Dados reais nunca entram no git.
import { bankId, type Cents, plain, type ReconDoc, type ReconTarget, reconcile } from '../base/index.js';
import { RECEIPT_PROFILE } from './profiles.js';
import type { ReceiptLineRecord, ReceiptRecord, ReceiptSource } from './receipt-types.js';

export { parseReceipt } from './receipt-parsers.js';
export type * from './receipt-types.js';

export const UNCAT = 'Sem categoria';

/* ---------- categorias dos produtos (palpite por nome; essencial = comida básica, higiene, limpeza e bicho) ---------- */
export const NEED_OF: Record<string, 'essential' | 'flexible'> = {
  Mercearia: 'essential',
  Pão: 'essential',
  'Lácteos e ovos': 'essential',
  'Carnes e charcutaria': 'essential',
  'Frutas e vegetais': 'essential',
  Água: 'essential',
  'Higiene e limpeza': 'essential',
  Animais: 'essential',
  Refrigerantes: 'flexible',
  'Sumos e néctares': 'flexible',
  'Doces e snacks': 'flexible',
  'Pastelaria e salgados': 'flexible',
  'Refeições prontas': 'flexible',
  'Refeições na loja': 'flexible',
  'Lazer e brinquedos': 'flexible',
  'Casa e bazar': 'flexible',
  'Depósitos e sacos': 'flexible',
  Bebidas: 'flexible',
  'Entregas e taxas': 'flexible',
};

// Ordem importa: a primeira regra que casa vence (regras sobre o nome sem acento e em minúsculas).
const RULES: [RegExp, string][] = [
  [/coleira|gatinho|\bgatos?\b/, 'Animais'],
  [/mortadela|fuet|salsich|churras/, 'Carnes e charcutaria'],
  [/p\.forma|pao de forma/, 'Pão'],
  [/monte velho|^vr\b/, 'Bebidas'],
  [
    /loica|amb\.automatico|rec\.amb|lavanda|percabonato|rec inset|anti.?traca|antimosquitos|ganchos/,
    'Higiene e limpeza',
  ],
  [/farofa/, 'Mercearia'],
  [/art menage|pilha|capa imperm|cad agraf|burda style|artigos diversos/, 'Casa e bazar'],
  [/cama animal|arranhador/, 'Animais'],
  [
    /-\d{6,7}\b|\bmeias\b|casaco|camisa\b|cadernos|gnomo|tabua cortar|carrinho|utensilios|ferramenta|\bgarrafa\b|caixa alimentos|tesoura/,
    'Casa e bazar',
  ],
  [/escova de dentes|locao solar|\bevax\b|pensos/, 'Higiene e limpeza'],
  [/bolo do caco/, 'Pão'],
  [/\bbongo\b/, 'Sumos e néctares'],
  [/pastilhas|drageias|barra de coco|frubis|arandos|cajus/, 'Doces e snacks'],
  [/entrecosto|paleta reserva|salame|strolguino/, 'Carnes e charcutaria'],
  [/grana padano|parmigiano/, 'Lácteos e ovos'],
  [
    /ameixa|salada familiar|legumes salteados|salteado de legumes|cogumelo|\bnabo\b|manjericao|bat princesa/,
    'Frutas e vegetais',
  ],
  [/linguine|gnocchi|\bnoz\b|metades de noz/, 'Mercearia'],
  [/sandalia|phalaenopsis|bouquet|\bramo\b/, 'Casa e bazar'],
  [/abrilhantador|autoclismo|\bamb wc|det\.maq|esc\.dentes|dent\.pasta|gel b\.|deo roll|p\.hig/, 'Higiene e limpeza'],
  [/suspiro|queque|little bites|tuesti|cheesy|\blay'?s|sobremesa/, 'Doces e snacks'],
  [/ref\.c\//, 'Refrigerantes'],
  [/ficelle|\btosta|cacetinho/, 'Pão'],
  [/suculento|jardineira|sals\./, 'Carnes e charcutaria'],
  [/\bnata\b|queijinho/, 'Lácteos e ovos'],
  [/gengibre/, 'Frutas e vegetais'],
  [/creme de legumes/, 'Mercearia'],
  [/kinder|argolas|manhazitos|toxic waste|cookies|amendoi|desid/, 'Doces e snacks'],
  [/colgate|fio denta|batom|stick 2em1|toalhitas|insetic|recarga eletrico|anti mosq/, 'Higiene e limpeza'],
  [/mozzarella|ovosm/, 'Lácteos e ovos'],
  [/paio|cachaco|milaneza/, 'Carnes e charcutaria'],
  [/especiarias|acafrao|moinho esp|pimenta|fermento|caril em po|\bletras\b|espirais|tagliatelle/, 'Mercearia'],
  [/melancia|cereja|framboesa|\bsalada|mistura chinesa|cebolinho/, 'Frutas e vegetais'],
  [/bimbo/, 'Pão'],
  [/isqueiro|crisantemo|elle fleur/, 'Casa e bazar'],
  [/biscoitos de cacau|chupa.?chupa|candycat|bombons|party mix|ovinhos|ferrero|tablete choc|twix/, 'Doces e snacks'],
  [/bloco sanitario|rolo de cozinha|nivea/, 'Higiene e limpeza'],
  [/sanduiches/, 'Refeições prontas'],
  [/macarronete|cotovelinhos/, 'Mercearia'],
  [/matchattax/, 'Lazer e brinquedos'],
  [/\blimas?\b|\bmanga\b/, 'Frutas e vegetais'],
  [/queij flam/, 'Lácteos e ovos'],
  [/maminha/, 'Carnes e charcutaria'],
  [/real lavrador/, 'Bebidas'],
  [/noodles|\bmel\b|cereal/, 'Mercearia'],
  [/deposito|saco saida|saco plastico|\bsacos?\b/, 'Depósitos e sacos'],
  [/\bjogo\b|brinquedo|puzzle|\bbola\b/, 'Lazer e brinquedos'],
  [/esteri|activpet|\bpet\b|racao|areia gato|gato|\bcao\b/, 'Animais'],
  [
    /pasta col|champo|papel hig|pap hig|\bguard|guardanap|deterg|lixivia|bicarbonato|amaciador|esponja|sabonete|gel banho|fralda|lava loica|desinfet/,
    'Higiene e limpeza',
  ],
  [/vinagre|azeite|\boleo\b/, 'Mercearia'],
  [/cola|pepsi|fanta|sprite|ice tea|limonada|sumol|schweppes/, 'Refrigerantes'],
  [/compal|nectar|\bsumo\b|t\.fruit|\bt fruit/, 'Sumos e néctares'],
  [/\bagua\b|agua /, 'Água'],
  [/\bpiz|lasan|bolon|nuggets|hamburg/, 'Refeições prontas'],
  [
    /pao de queijo|chausson|brioche|dawnuts|extra fofos|pandorino|chapela|merenda|bolinha|almofadinha|coxinha|quiche|\bbite\b|salgado|croissant|pastel de/,
    'Pastelaria e salgados',
  ],
  [
    /chocolate|\bchoc\b|choc\.|milka|mousse|natas do ceu|serradura|cheetos|snack|aperitivo|3d.?s|\btuc\b|cracker|pavesi|bolacha|pipoca|\bdoce\b|gelado|rebucad|bombom|batatas fritas|\bbol\./,
    'Doces e snacks',
  ],
  [/\bpao\b|baguete|molete|\bbroa\b|gemeos|brasileiro/, 'Pão'],
  [/\blt\b|\blei\b|leite|manteiga|\bmant\b|queijo|\bqj\b|iogurte|\biog\b|natas|requeij|\bovos?\b/, 'Lácteos e ovos'],
  [
    /frango|bife|vitelao|novilho|salsicha|fiambre|chourico|presunto|carne|bacon|\bperu\b|porco|almondega|atum|peixe|bacalhau|camarao|polvo/,
    'Carnes e charcutaria',
  ],
  [
    /\buva|\bmaca\b|kiwi|limao|clementina|\btom\b|tomate|cebola|dentes de alho|\balho\b|batata|cenoura|\bsalsa\b|brocolo|alface|banana|laranja|\bpera\b|morango|couve|abobora|pepino|pimento|meloes?|ananas/,
    'Frutas e vegetais',
  ],
  [
    /mas |massa|spaghet|esparguete|arroz|feijao|milho|ketchup|\bmaio\b|maionese|molho|farinha|acucar|\bsal\b|\bcafe\b|caldo|corn fl|cereais|argolinhas|sopa|grao|lentilha|atum/,
    'Mercearia',
  ],
];

const SECTION: Record<string, string> = {
  RESTAURAÇÃO: 'Refeições na loja',
  'TAKE-AWAY': 'Refeições na loja',
  LEITE: 'Lácteos e ovos',
  'PRODUTOS LACTEOS': 'Lácteos e ovos',
  QUEIJOS: 'Lácteos e ovos',
  OVOS: 'Lácteos e ovos',
  TALHO: 'Carnes e charcutaria',
  CHARCUTARIA: 'Carnes e charcutaria',
  PEIXARIA: 'Carnes e charcutaria',
  'FRUTAS E VEGETAIS': 'Frutas e vegetais',
  'PADARIA/PASTELARIA': 'Pastelaria e salgados',
  'MERCEARIA + PET FOOD': 'Mercearia',
  BEBIDAS: 'Bebidas',
  'PRONTO A COMER': 'Refeições prontas',
  CONGELADOS: 'Refeições prontas',
  'PRODUTOS PESSOAIS': 'Higiene e limpeza',
  'DETERG. E PROD. LIMPEZA': 'Higiene e limpeza',
  BAZAR: 'Casa e bazar',
  SERVICOS: 'Lazer e brinquedos',
  'DEPÓSITO VOLTA': 'Depósitos e sacos',
  'Soft Drinks': 'Refrigerantes',
  'Mercearia Salgada': 'Mercearia',
  'Mercearia Doce': 'Doces e snacks',
  'Pequeno Almoco': 'Mercearia',
  'Bens Essenciais': 'Mercearia',
  Padaria: 'Pão',
  'Frutas e Legumes': 'Frutas e vegetais',
  Talho: 'Carnes e charcutaria',
  'Laticinios/Beb. Veg.': 'Lácteos e ovos',
  Congelados: 'Refeições prontas',
  Beleza: 'Higiene e limpeza',
  Higiene: 'Higiene e limpeza',
  'Limpeza do Lar': 'Higiene e limpeza',
  'Casa-Cozinha/Lavand': 'Casa e bazar',
  'Entregas Domicilio': 'Entregas e taxas',
  DIY: 'Casa e bazar',
  'Casa-Mesa/Mobiliario': 'Casa e bazar',
  'Take Away': 'Refeições na loja',
};

/** Categoria e tipo (essential|flexible) de um item pelo nome e pela seção da loja. Sem palpite: UNCAT e tipo vazio. */
export function categorize(name: string, section = ''): { category: string; need: string } {
  const sec = SECTION[section];
  if (sec === 'Refeições na loja' || sec === 'Depósitos e sacos') return { category: sec, need: NEED_OF[sec] ?? '' };
  const p = plain(name).replace(/[º*`]/g, ' ');
  for (const [re, category] of RULES) if (re.test(p)) return { category, need: NEED_OF[category] ?? '' };
  if (sec) return { category: sec, need: NEED_OF[sec] || '' };
  return { category: UNCAT, need: '' };
}

/** Identidade do produto para comparar preços entre compras. */
export const productKey = (name: string): string =>
  plain(name)
    .replace(/[º*`´']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/* ---------- registros ---------- */
/** Fatura lida -> { receipt, lines } para `receipts` e `receipt-lines`. Ids determinísticos (loja + documento): reimportar não duplica. */
export function receiptRecords(
  r: ReceiptSource,
  extra: Record<string, unknown> = {},
): { receipt: ReceiptRecord; lines: ReceiptLineRecord[] } {
  if (!r.date) throw new Error('fatura sem data');
  if (r.paidCents == null) throw new Error('fatura sem valor pago');
  const rid = `r${bankId(r.date, r.paidCents, `${r.store}|${r.doc}`).slice(1)}`;
  const now = Date.now();
  const receipt: ReceiptRecord = {
    id: rid,
    month: r.date.slice(0, 7),
    store: r.store,
    branch: r.branch,
    date: r.date,
    time: r.time,
    doc: r.doc,
    grossCents: r.grossCents,
    savingsCents: r.savingsCents,
    paidCents: r.paidCents,
    payment: r.payment,
    card: r.card,
    cardType: r.cardType,
    nLines: r.items.length,
    check: r.check,
    ...extra,
    updatedAt: now,
  };
  const lines = r.items.map((i, k): ReceiptLineRecord => {
    const c =
      i.kind === 'discount' ? { category: 'Refeições na loja', need: 'flexible' } : categorize(i.name, i.section);
    return {
      id: `${rid}-${String(k + 1).padStart(2, '0')}`,
      rid,
      month: receipt.month,
      store: r.store,
      branch: r.branch,
      date: r.date,
      time: r.time,
      seq: k + 1,
      kind: i.kind,
      name: i.name,
      pkey: productKey(i.name),
      section: i.section,
      flag: i.flag,
      ...(i.vat != null && { vat: i.vat }),
      qty: i.qty,
      ...(i.weightKg != null && { weightKg: i.weightKg }),
      unitCents: i.unitCents,
      grossCents: i.grossCents,
      discountCents: i.discountCents,
      netCents: i.netCents,
      category: c.category,
      need: c.need,
      auto: true,
      updatedAt: now,
    };
  });
  return { receipt, lines };
}

/* ---------- vínculo com Gastos ---------- */
export type LinkableReceipt = { id: string; date: string; paidCents: Cents };
export type LinkableExpense = { id: string; date: string; amountCents: Cents; category?: string };

export function toReconTarget(e: LinkableExpense): ReconTarget {
  return {
    id: e.id,
    date: e.date,
    amountCents: e.amountCents,
    ...(e.category !== undefined && { category: /mercado/i.test(e.category) ? 'Mercado' : e.category }),
  };
}

/**
 * Liga cada fatura ao lançamento de Gastos com o mesmo valor pago, de 0 a 5 dias de diferença (compra no débito só aparece no extrato dias depois).
 * `receipts` com id/date/paidCents; `expenses` de Gastos (só lê). Um lançamento serve a uma fatura só (motor `reconcile`, perfil `receipt`).
 * Devolve { pairs:[{receiptId, expenseId, date, expenseDate, category}], unmatched:[receipts] }.
 */
export function linkExpenses<R extends LinkableReceipt>(
  receipts: R[],
  expenses: LinkableExpense[],
): {
  pairs: { receiptId: string; expenseId: string; date: string; expenseDate: string; category: string | undefined }[];
  unmatched: R[];
} {
  const docs: ReconDoc[] = receipts.map((r) => ({ id: r.id, date: r.date, amountCents: r.paidCents }));
  const matches = reconcile(docs, expenses.map(toReconTarget), RECEIPT_PROFILE);
  const byRec = new Map(receipts.map((r) => [r.id, r]));
  const byExp = new Map(expenses.map((e) => [e.id, e]));
  const pairs = matches.map((m) => {
    const r = byRec.get(m.docId) as R;
    const e = byExp.get(m.targetId) as LinkableExpense;
    return { receiptId: m.docId, expenseId: m.targetId, date: r.date, expenseDate: e.date, category: e.category };
  });
  const done = new Set(matches.map((m) => m.docId));
  const unmatched = [...receipts].sort((a, b) => a.date.localeCompare(b.date)).filter((r) => !done.has(r.id));
  return { pairs, unmatched };
}

/* ---------- relatórios ---------- */
type SummaryLine = { category: string; need: string; kind: string; netCents: Cents; discountCents: Cents };

/** Totais por categoria e por tipo (essential/flexible) das linhas de um conjunto de faturas. Depósitos entram; descontos extras abatem. */
export function summarize(lines: SummaryLine[]): {
  totalCents: Cents;
  need: Record<string, Cents>;
  categories: { category: string; need: string; netCents: Cents; n: number; discountCents: Cents }[];
} {
  const cat = new Map<string, { category: string; need: string; netCents: Cents; n: number; discountCents: Cents }>();
  const need: Record<string, Cents> = { essential: 0, flexible: 0, '': 0 };
  let total = 0;
  for (const l of lines) {
    const c = cat.get(l.category) || { category: l.category, need: l.need, netCents: 0, n: 0, discountCents: 0 };
    c.netCents += l.netCents;
    c.n += l.kind === 'item' ? 1 : 0;
    c.discountCents += l.kind === 'item' ? l.discountCents : 0;
    cat.set(l.category, c);
    const key = l.need || '';
    need[key] = (need[key] ?? 0) + l.netCents;
    total += l.netCents;
  }
  return { totalCents: total, need, categories: [...cat.values()].sort((a, b) => b.netCents - a.netCents) };
}

export type PriceLine = {
  kind: string;
  store: string;
  pkey: string;
  name: string;
  qty: number;
  weightKg?: number | undefined;
  netCents: Cents;
};

/** Quantidade comparável: peso em kg para itens pesados, unidades para os demais. */
const amount = (l: PriceLine): number => (l.weightKg != null ? l.weightKg : l.qty);

/**
 * Compara dois períodos separando o efeito do PREÇO do efeito da QUANTIDADE, nos produtos comprados nos dois (mesma loja e mesmo nome).
 * Preço unitário = valor pago / quantidade. Efeito preço = Σ (preçoB − preçoA) × qtdB; efeito quantidade = Σ (qtdB − qtdA) × preçoA.
 * Produtos só em B = novos; só em A = deixaram de ser comprados. total(B) − total(A) = preço + quantidade + novos − deixados.
 * Resultados em centavos inteiros (arredondados no fim).
 */
export function priceVolume(linesA: PriceLine[], linesB: PriceLine[]) {
  type Agg = { key: string; name: string; q: number; net: Cents };
  const agg = (ls: PriceLine[]): Map<string, Agg> => {
    const m = new Map<string, Agg>();
    for (const l of ls) {
      if (l.kind !== 'item') continue;
      const k = `${l.store}|${l.pkey}`;
      const e = m.get(k) || { key: k, name: l.name, q: 0, net: 0 };
      e.q += amount(l);
      e.net += l.netCents;
      m.set(k, e);
    }
    return m;
  };
  const A = agg(linesA);
  const B = agg(linesB);
  let price = 0;
  let volume = 0;
  let newSum = 0;
  let droppedSum = 0;
  const common: {
    key: string;
    name: string;
    qA: number;
    qB: number;
    pACents: Cents;
    pBCents: Cents;
    priceEffectCents: Cents;
    volumeEffectCents: Cents;
  }[] = [];
  for (const [k, b] of B) {
    const a = A.get(k);
    if (!a) {
      newSum += b.net;
      continue;
    }
    const pa = a.net / a.q;
    const pb = b.net / b.q;
    const dp = (pb - pa) * b.q;
    const dv = (b.q - a.q) * pa;
    price += dp;
    volume += dv;
    common.push({
      key: k,
      name: b.name,
      qA: a.q,
      qB: b.q,
      pACents: Math.round(pa),
      pBCents: Math.round(pb),
      priceEffectCents: Math.round(dp),
      volumeEffectCents: Math.round(dv),
    });
  }
  for (const [k, a] of A) if (!B.has(k)) droppedSum += a.net;
  const totalA = [...A.values()].reduce((s, x) => s + x.net, 0);
  const totalB = [...B.values()].reduce((s, x) => s + x.net, 0);
  return {
    totalACents: totalA,
    totalBCents: totalB,
    diffCents: totalB - totalA,
    priceCents: Math.round(price),
    volumeCents: Math.round(volume),
    newProductsCents: newSum,
    droppedCents: -droppedSum,
    common: common.sort((x, y) => Math.abs(y.priceEffectCents) - Math.abs(x.priceEffectCents)),
  };
}
