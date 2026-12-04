// Chave de comerciante e ids dos gastos vindos do extrato. Puro.
// Quem lê o extrato e classifica é o Claude; aqui só ficam as regras determinísticas.
import { bankId, plain } from '../base/index.js';
import { cleanLabel } from './expenses-core.js';
import type { Expense, ExpenseRule, Need } from './types.js';

export { bankId };

export const UNCAT = 'Sem categoria';
export const NEEDS = { essential: 'Essencial', flexible: 'Flexível' };

const STOP = new Set([
  'compra',
  'compras',
  'pagamento',
  'pag',
  'pagto',
  'pos',
  'mbway',
  'mb',
  'way',
  'transf',
  'transferencia',
  'cartao',
  'card',
  'purchase',
  'sepa',
  'dd',
  'debito',
  'direto',
  'ref',
  'referencia',
  'de',
  'da',
  'do',
  'dos',
  'das',
  'em',
  'a',
  'e',
  'o',
  'the',
  'servicos',
  'servico',
  'sa',
  'lda',
  'unipessoal',
  'portugal',
  'pt',
]);

// Textos do banco que são o mesmo comerciante com outro nome. "730-CARVALHOS 2238 -V N..." é o Pingo Doce de Carvalhos.
const ALIAS: [RegExp, string][] = [[/\b730-carvalhos\b/, 'pingo-doce-nv']];

/** Chave estável de um comerciante: tira acentos, números, datas e palavras de banco; guarda as 3 primeiras palavras. */
export function descKey(desc: unknown): string {
  const alias = ALIAS.find(([re]) => re.test(plain(desc)));
  if (alias) return alias[1];
  const words = plain(desc)
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/\d/.test(w) && !STOP.has(w) && w.length > 1);
  return words.slice(0, 3).join('-').slice(0, 40) || 'sem-descricao';
}

export type BuildEntry = {
  date: string;
  amountCents: number;
  desc: string;
  category?: string;
  need?: string;
  label?: string;
};

export type LearnedRule = { category?: string; need?: Need | ''; tag?: string; skip?: boolean };

/**
 * Entradas do Claude -> registros de `expenses`. Regra aprendida (`learned`: Map chave -> regra) vence o palpite;
 * só o palpite fica `auto`. Regra com `skip` descarta o lançamento. Quem já existe (`existingIds`) é pulado.
 */
export function buildRecords(
  entries: BuildEntry[],
  existingIds: ReadonlySet<string> = new Set(),
  learned: ReadonlyMap<string, LearnedRule> = new Map(),
) {
  const seen = new Map<string, number>();
  const records: Expense[] = [];
  const errors: string[] = [];
  let duplicates = 0;
  let skipped = 0;
  entries.forEach((e, i) => {
    const cents = Math.round(Number(e.amountCents));
    const date = String(e.date || '');
    const desc = String(e.desc || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(cents > 0) || !desc) {
      errors.push(`entrada ${i + 1}: data, valor (positivo) e desc são obrigatórios`);
      return;
    }
    const id = bankId(date, cents, desc, seen);
    const key = descKey(desc);
    const l = learned.get(key);
    if (l?.skip) {
      skipped++;
      return;
    }
    if (existingIds.has(id)) {
      duplicates++;
      return;
    }
    const category = (l ? l.category : String(e.category || '').trim()) || UNCAT;
    const need: Need | '' = l ? l.need || '' : e.need === 'essential' || e.need === 'flexible' ? e.need : '';
    const label = cleanLabel(l ? l.tag : e.label);
    const rec: Expense = {
      id,
      date,
      amountCents: cents,
      category: category.slice(0, 40),
      note: desc.slice(0, 120),
      need,
      source: 'bank',
      auto: !l,
      key,
    };
    if (label) rec.label = label;
    records.push(rec);
  });
  return { records, duplicates, skipped, errors };
}

// Chaves genéricas demais para virar regra: decidir lançamento a lançamento, na tela.
export const GENERIC_KEYS = new Set(['sem-descricao', 'trf']);

// Motivos de dúvida (campo `motivo` do gasto pendente).
export const MOTIVOS = ['intermediário', 'pessoa', 'busca-sem-resultado', 'exterior', 'homónimos', 'ramo-ambíguo'];
const MOTIVO_BY_PLAIN = new Map(MOTIVOS.map((m) => [plain(m), m]));
export const canonMotivo = (m: unknown): string => MOTIVO_BY_PLAIN.get(plain(m).trim()) || '';

// Intermediários de pagamento: o nome não diz o que foi comprado. Nunca se confirma.
const INTERMEDIARY = new Set(['hipay', 'ifthenpay', 'buyon', 'eupago', 'easypay', 'paypal', 'stripe', 'payshop']);
export const isIntermediary = (key: unknown): boolean =>
  String(key)
    .split('-')
    .some((w) => INTERMEDIARY.has(w));

// Primeiras palavras que não identificam um comerciante sozinhas: não unificam chaves.
const NO_MERGE = new Set([
  'google',
  'sumup',
  'serv',
  'trf',
  'https',
  'http',
  'www',
  'paypal',
  'mbway',
  'restaurante',
  'pastelaria',
  'supermercado',
  'minimercado',
  'quiosque',
  'centro',
  'padaria',
  'farmacia',
  'talho',
  'snack',
  'cafe',
  'bar',
  'loja',
  'mercado',
  'casa',
  'grupo',
]);

/**
 * Unifica chaves do mesmo comerciante que `descKey` separa por localidade ou sufixo truncado. NÃO muda `descKey`,
 * ids nem regras. Devolve Map chave -> id do grupo (a menor 1ª palavra do grupo; chave sozinha = ela mesma).
 */
export function keyGroups(keys: string[]): Map<string, string> {
  const uniq = [...new Set(keys)].sort();
  const parent = new Map(uniq.map((k) => [k, k]));
  const find = (k: string): string => {
    let cur = k;
    while (parent.get(cur) !== cur) cur = parent.get(cur) as string;
    return cur;
  };
  for (let i = 0; i < uniq.length; i++) {
    for (let j = i + 1; j < uniq.length; j++) {
      const ki = uniq[i] as string;
      const kj = uniq[j] as string;
      const a = ki.split('-');
      const b = kj.split('-');
      const a0 = a[0] as string;
      const b0 = b[0] as string;
      if (NO_MERGE.has(a0) || NO_MERGE.has(b0)) continue;
      const [s, l] = a0.length <= b0.length ? [a0, b0] : [b0, a0];
      const same = a0 === b0 ? a0.length >= 6 || Boolean(a[1] && a[1] === b[1]) : s.length >= 7 && l.startsWith(s);
      if (same) parent.set(find(ki), find(kj));
    }
  }
  const members = new Map<string, string[]>();
  for (const k of uniq) {
    const r = find(k);
    const list = members.get(r) || [];
    list.push(k);
    members.set(r, list);
  }
  const out = new Map<string, string>();
  for (const ks of members.values()) {
    const id =
      ks.length === 1
        ? (ks[0] as string)
        : (ks
            .map((k) => k.split('-')[0] as string)
            .sort((x, y) => x.length - y.length || (x < y ? -1 : 1))[0] as string);
    for (const k of ks) out.set(k, id);
  }
  return out;
}

const rawKey = (x: Expense): string => x.key || descKey(x.note);

export type MerchantGroup = {
  key: string;
  keys: string[];
  n: number;
  totalCents: number;
  avgCents: number;
  category: string;
  need: string;
  label: string;
  motivo: string;
  example: string;
  from: string;
  to: string;
  mixed: boolean;
};

/**
 * Gastos agrupados por comerciante, maiores primeiro. onlyAuto = só os pendentes. opts.merge = unifica chaves parecidas
 * (keyGroups, calculado sobre TODOS os pendentes); opts.month = AAAA-MM, conta só os lançamentos do mês.
 */
export function merchantGroups(
  expenses: Expense[],
  onlyAuto = false,
  { merge = false, month = '' }: { merge?: boolean; month?: string } = {},
): MerchantGroup[] {
  const pool = onlyAuto ? expenses.filter((x) => x.auto) : expenses;
  const gm = merge ? keyGroups(pool.map(rawKey)) : null;
  type Acc = Omit<MerchantGroup, 'keys' | 'avgCents'> & { keys: Set<string> };
  const g = new Map<string, Acc>();
  for (const x of pool) {
    if (month && !x.date.startsWith(month)) continue;
    const raw = rawKey(x);
    const k = gm ? (gm.get(raw) as string) : raw;
    const v: Acc = g.get(k) || {
      key: k,
      keys: new Set<string>(),
      n: 0,
      totalCents: 0,
      category: x.category,
      need: x.need || '',
      label: x.label || '',
      motivo: '',
      example: x.note,
      from: x.date,
      to: x.date,
      mixed: false,
    };
    v.keys.add(raw);
    v.n++;
    v.totalCents += x.amountCents;
    if (x.date < v.from) v.from = x.date;
    if (x.date > v.to) v.to = x.date;
    if (x.category !== v.category) v.mixed = true;
    if (!v.motivo && x.motivo) v.motivo = x.motivo;
    g.set(k, v);
  }
  return [...g.values()]
    .map((v) => ({ ...v, keys: [...v.keys].sort(), avgCents: Math.round(v.totalCents / v.n) }))
    .sort((a, b) => b.totalCents - a.totalCents);
}

/** Pendentes (auto) agrupados por comerciante (opts: merge, month). */
export const pendingGroups = (expenses: Expense[], opts?: { merge?: boolean; month?: string }): MerchantGroup[] =>
  merchantGroups(expenses, true, opts);

/** Nome legível do comerciante a partir do texto do banco (sem "COMPRA 5061", "CONTACTLESS", números). */
export function displayName(note: unknown): string {
  return String(note ?? '')
    .replace(/^\s*(COMPRA|PAG\s+SERV|PAGAMENTO|PAG|TRF\s*P\/|MB\s*WAY)\s+/i, '')
    .replace(/\bCONTACTLESS\b/gi, ' ')
    .replace(/\d{4}-\d{1,3}/g, ' ')
    .replace(/[\d/]+/g, ' ')
    .replace(/[,;*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Link de busca pronto para pesquisar o estabelecimento (só o nome limpo; nunca valores nem datas). */
export const searchUrl = (name: string): string =>
  `https://www.google.com/search?q=${encodeURIComponent(name).replace(/%20/g, '+')}`;

// Ramo que o PRÓPRIO texto do banco declara (alta confiança, sem busca). [regex, categoria, tipo, rótulo]
const BRANCH: [RegExp, string, Need, string][] = [
  [
    /\b(restaurante|churrasqueira|pizzaria|tasca|tasquinha|marisqueira|taberna|cervejaria|bistro|sushi|grill)\b/,
    'Restaurantes',
    'flexible',
    'Restaurante',
  ],
  [/\b(cafe|cafetaria|pastelaria|padaria|gelataria|geladaria|snack[- ]?bar)\b/, 'Restaurantes', 'flexible', 'Café'],
  [/\b(supermercado|minimercado|mini[- ]mercado|hipermercado)\b/, 'Mercado', 'essential', 'Supermercado'],
  [/\b(farmacia|parafarmacia)\b/, 'Saúde', 'essential', 'Farmácia'],
  [/\b(talho|peixaria)\b/, 'Mercado', 'essential', 'Talho/Peixaria'],
  [/\b(taxa|imposto|direccao geral)\b/, 'Impostos', 'essential', 'Taxas'],
];

/** Ramo declarado no texto do banco: {category, need, label} ou null. Intermediários e transferências nunca entram. */
export function inferBranch(note: unknown, key: string = descKey(note)) {
  if (isIntermediary(key) || GENERIC_KEYS.has(key)) return null;
  const t = plain(note);
  for (const [re, category, need, label] of BRANCH) if (re.test(t)) return { category, need, label };
  return null;
}

/** Sinal de recorrência (apoio, nunca critério único): mesmo comerciante, valor baixo e frequente => café/lanche. */
export const recurrenceHint = (g: { n: number; avgCents: number }): string =>
  g.n >= 3 && g.avgCents <= 800 ? 'recorrente-baixo (café/lanche?)' : '';

const tagOf = (l: unknown): { tag?: string } => {
  const t = cleanLabel(l);
  return t ? { tag: t } : {};
};

export type Decision = {
  key: string;
  keys?: string[];
  category: string;
  need?: Need | '';
  label?: string;
  confirm: boolean;
  motivo?: string;
};

/**
 * Aplica decisões do Claude sobre os gastos pendentes (auto). `key` = chave crua OU id de grupo de `keyGroups`;
 * `keys` = lista explícita de chaves cruas. confirm:true -> definitivo e vira regra; confirm:false -> continua "revisar".
 * Intermediário e chave genérica só se confirmam como `Outros` (a genérica não vira regra); decisão com `motivo` nunca é confirmada.
 * Só mexe em lançamentos ainda `auto`. `canon(nome)` normaliza a grafia da categoria.
 */
export function applyDecisions(expenses: Expense[], decisions: Decision[], canon: (c: string) => string = (c) => c) {
  const updates: Expense[] = [];
  const rules: ExpenseRule[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const byMotivo: Record<string, number> = {};
  let confirmed = 0;
  let doubtful = 0;
  const gm = keyGroups(expenses.filter((x) => x.auto).map(rawKey));
  for (const d of decisions) {
    const key = String(d.key || '');
    const category = canon(String(d.category || '').trim());
    if (!key || !category || category === UNCAT) {
      errors.push(`${key || '?'}: falta chave ou categoria`);
      continue;
    }
    const outros = d.confirm && category === 'Outros';
    if (GENERIC_KEYS.has(key) && !outros) {
      errors.push(`${key}: chave genérica demais; só se resolve como Outros (confirm:true)`);
      continue;
    }
    const motivo = d.motivo === undefined || d.motivo === '' ? '' : canonMotivo(d.motivo);
    if (d.motivo && !motivo) {
      errors.push(`${key}: motivo inválido "${d.motivo}" (use ${MOTIVOS.join(' | ')})`);
      continue;
    }
    if (d.confirm && motivo) {
      errors.push(`${key}: motivo "${motivo}" significa dúvida; não pode vir com confirm:true`);
      continue;
    }
    const extra = Array.isArray(d.keys) ? d.keys.map(String) : [];
    const want = new Set([key, ...extra]);
    const hit = expenses.filter((x) => {
      if (!x.auto) return false;
      const r = rawKey(x);
      return want.has(r) || want.has(gm.get(r) as string);
    });
    if (!hit.length) {
      errors.push(`${key}: nenhum lançamento pendente com essa chave`);
      continue;
    }
    const rawKeys = [...new Set(hit.map(rawKey))];
    if (d.confirm && !outros) {
      const bad = rawKeys.find((k) => GENERIC_KEYS.has(k) || isIntermediary(k));
      if (bad) {
        errors.push(`${bad}: intermediário/chave genérica só se confirma como Outros`);
        continue;
      }
    }
    if (!d.confirm && !motivo) warnings.push(`${key}: dúvida sem motivo (informe um de ${MOTIVOS.join(' | ')})`);
    const need: Need | '' | null = d.need === 'essential' || d.need === 'flexible' ? d.need : d.need === '' ? '' : null;
    for (const x of hit) {
      const { auto: _auto, motivo: _m, ...rest } = x;
      const r: Expense = { ...rest, category, need: need === null ? x.need || '' : need, key: rawKey(x) };
      if (d.label !== undefined) {
        const l = cleanLabel(d.label);
        if (l) r.label = l;
        else delete r.label;
      }
      if (!d.confirm) {
        r.auto = true;
        if (motivo) r.motivo = motivo;
      }
      updates.push(r);
    }
    if (d.confirm) {
      confirmed += hit.length;
      for (const k of rawKeys) {
        if (GENERIC_KEYS.has(k)) continue;
        const first = hit.find((x) => rawKey(x) === k) as Expense;
        rules.push({
          id: k,
          category,
          need: need === null ? first.need || '' : need,
          label: String(first.note).slice(0, 60),
          ...tagOf(d.label !== undefined ? d.label : first.label),
        });
      }
    } else {
      doubtful += hit.length;
      const m = motivo || '(sem motivo)';
      byMotivo[m] = (byMotivo[m] || 0) + hit.length;
    }
  }
  return { updates, rules, confirmed, doubtful, byMotivo, errors, warnings };
}

export type LabelDecision = { key?: string; id?: string; label?: string };

/**
 * Rotula gastos já gravados, sem mexer em categoria, tipo nem `auto`. decisions = [{key, label}] ou [{id, label}];
 * label '' remove. `rules` = Map chave -> regra existente: a regra ganha `tag`. Sem regra, só cria uma se os
 * lançamentos já foram confirmados pelo dono. Devolve { updates, rules, labeled, errors }.
 */
export function applyLabels(
  expenses: Expense[],
  decisions: LabelDecision[],
  rules: ReadonlyMap<string, ExpenseRule> = new Map(),
) {
  const updates: Expense[] = [];
  const ruleOut = new Map<string, ExpenseRule>();
  const errors: string[] = [];
  let labeled = 0;
  for (const d of decisions) {
    if (d.label === undefined) {
      errors.push(`${d.key || d.id || '?'}: falta label`);
      continue;
    }
    const label = cleanLabel(d.label);
    const hit = d.id
      ? expenses.filter((x) => x.id === d.id)
      : d.key
        ? expenses.filter((x) => (x.key || descKey(x.note)) === d.key)
        : [];
    if (!hit.length) {
      errors.push(`${d.id || d.key || '?'}: nenhum lançamento encontrado`);
      continue;
    }
    for (const x of hit) {
      const r = { ...x };
      if (label) r.label = label;
      else delete r.label;
      updates.push(r);
      labeled++;
    }
    if (d.key && !d.id && !GENERIC_KEYS.has(d.key)) {
      const ex = rules.get(d.key);
      const first = hit[0] as Expense;
      if (ex && !ex.skip) {
        const { tag: _tag, ...rest } = ex;
        ruleOut.set(d.key, label ? { ...rest, tag: label } : rest);
      } else if (!ex && hit.every((x) => !x.auto) && first.category !== UNCAT) {
        ruleOut.set(d.key, {
          id: d.key,
          category: first.category,
          need: first.need || '',
          label: String(first.note).slice(0, 60),
          ...(label && { tag: label }),
        });
      }
    }
  }
  return { updates, rules: [...ruleOut.values()], labeled, errors };
}
