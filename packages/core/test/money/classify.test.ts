import { describe, expect, test } from 'vitest';
import {
  applyDecisions,
  applyLabels,
  bankId,
  buildRecords,
  canonMotivo,
  descKey,
  displayName,
  inferBranch,
  isIntermediary,
  keyGroups,
  merchantGroups,
  pendingGroups,
  recurrenceHint,
  searchUrl,
  UNCAT,
} from '../../src/money/classify.js';
import type { Expense } from '../../src/money/types.js';

const E = [
  { date: '2026-03-05', amountCents: 2340, desc: 'COMPRA LOJA EXEMPLO 1234', category: 'Mercado', need: 'essential' },
  { date: '2026-03-05', amountCents: 2340, desc: 'COMPRA LOJA EXEMPLO 1234', category: 'Mercado', need: 'essential' },
  { date: '2026-03-07', amountCents: 65000, desc: 'PAG RENDA MARCO', category: 'Moradia', need: 'essential' },
  { date: '2026-03-08', amountCents: 500, desc: 'Praça Exemplo Quiosque' },
];

describe('classify', () => {
  test('descKey ignora números, datas e palavras de banco', () => {
    expect(descKey('COMPRA 1234 Loja Exemplo Lda 05-03')).toBe('loja-exemplo');
    expect(descKey('Compra Loja Exemplo 9999')).toBe(descKey('COMPRA 1234 Loja Exemplo Lda'));
    expect(descKey('123 456')).toBe('sem-descricao');
    expect(descKey('COMPRA 5061 730-CARVALHOS 2238 -V N CONTACTLESS')).toBe(
      descKey('COMPRA 7565 PINGO DOCE 2238 -V NV DE'),
    );
  });

  test('bankId: estável, e idênticos no mesmo dia ganham ids distintos', () => {
    expect(bankId('2026-03-05', 2340, 'LOJA  EXEMPLO')).toBe(bankId('2026-03-05', 2340, 'loja exemplo'));
    const seen = new Map<string, number>();
    expect(bankId('2026-03-05', 2340, 'X', seen)).not.toBe(bankId('2026-03-05', 2340, 'X', seen));
    expect(bankId('2026-03-05', 100, 'X')).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
  });

  test('buildRecords: campos, auto marca o palpite, sem categoria vira UNCAT', () => {
    const p = buildRecords(E);
    expect(p.records.length).toBe(4);
    expect(new Set(p.records.map((r) => r.id)).size).toBe(4);
    const r = p.records[2] as Expense;
    expect(r).toEqual({
      id: r.id,
      date: '2026-03-07',
      amountCents: 65000,
      category: 'Moradia',
      note: 'PAG RENDA MARCO',
      need: 'essential',
      source: 'bank',
      auto: true,
      key: 'renda-marco',
    });
    expect([p.records[3]?.category, p.records[3]?.need]).toEqual([UNCAT, '']);
  });

  test('buildRecords: reimportar não duplica nem sobrescreve; mês parcial reaproveita ids', () => {
    const ids = new Set(buildRecords(E.slice(0, 2)).records.map((r) => r.id));
    const p = buildRecords(E, ids);
    expect(p.duplicates).toBe(2);
    expect(p.records.length).toBe(2);
  });

  test('buildRecords: regra aprendida vence o palpite e não é "auto"', () => {
    const learned = new Map([['loja-exemplo', { category: 'Casa', need: 'flexible' as const }]]);
    const p = buildRecords(E, new Set(), learned);
    expect([p.records[0]?.category, p.records[0]?.need, p.records[0]?.auto]).toEqual(['Casa', 'flexible', false]);
  });

  test('buildRecords: entrada inválida (valor negativo, sem data) vira erro, não registro', () => {
    const p = buildRecords([
      { date: '05/03', amountCents: 100, desc: 'x' },
      { date: '2026-03-05', amountCents: -300, desc: 'x' },
    ]);
    expect(p.records.length).toBe(0);
    expect(p.errors.length).toBe(2);
  });

  test('buildRecords: regra skip descarta o lançamento ("não é gasto") e conta', () => {
    const learned = new Map([['loja-exemplo', { skip: true }]]);
    const p = buildRecords(E, new Set(), learned);
    expect(p.skipped).toBe(2);
    expect(p.records.length).toBe(2);
    expect(p.records.every((r) => r.key !== 'loja-exemplo')).toBe(true);
  });

  const X = (id: string, key: string, cents: number, o: Partial<Expense> = {}): Expense => ({
    id,
    date: `2026-03-0${id.slice(-1)}`,
    amountCents: cents,
    category: 'Compras',
    need: 'flexible',
    note: `COMPRA ${key}`,
    source: 'bank',
    auto: true,
    key,
    ...o,
  });
  const EXP = [
    X('a1', 'loja-a', 1000),
    X('a2', 'loja-a', 500),
    X('b3', 'loja-b', 700, { category: UNCAT, need: '' }),
    X('c4', 'loja-c', 300, { auto: false }),
    X('d5', 'trf', 100, { note: 'TRF MB WAY P/ *****1' }),
  ];

  test('pendingGroups: só pendentes, agrupados por chave, maiores primeiro', () => {
    const g = pendingGroups(EXP);
    expect(g.map((x) => [x.key, x.n, x.totalCents])).toEqual([
      ['loja-a', 2, 1500],
      ['loja-b', 1, 700],
      ['trf', 1, 100],
    ]);
  });

  test('applyDecisions: confirm vira regra e tira auto; dúvida mantém auto e não cria regra', () => {
    const r = applyDecisions(EXP, [
      { key: 'loja-a', category: 'Mercado', need: 'essential', confirm: true },
      { key: 'loja-b', category: 'Lazer', confirm: false },
    ]);
    expect(r.confirmed).toBe(2);
    expect(r.doubtful).toBe(1);
    expect(r.errors).toEqual([]);
    expect(
      r.updates
        .filter((u) => u.key === 'loja-a')
        .every((u) => u.category === 'Mercado' && u.need === 'essential' && !('auto' in u)),
    ).toBe(true);
    const b = r.updates.find((u) => u.key === 'loja-b') as Expense;
    expect([b.category, b.need, b.auto]).toEqual(['Lazer', '', true]);
    expect(r.rules.map((x) => [x.id, x.category, x.need])).toEqual([['loja-a', 'Mercado', 'essential']]);
  });

  test('applyDecisions: não toca no confirmado pelo dono, recusa chave genérica, categoria vazia ou sem pendentes', () => {
    const r = applyDecisions(EXP, [
      { key: 'loja-c', category: 'X', confirm: true },
      { key: 'trf', category: 'X', confirm: true },
      { key: 'loja-a', category: '', confirm: true },
      { key: 'loja-b', category: UNCAT, confirm: true },
    ]);
    expect(r.updates.length).toBe(0);
    expect(r.errors.length).toBe(4);
  });

  test('applyDecisions: canon normaliza a grafia da categoria', () => {
    const r = applyDecisions(EXP, [{ key: 'loja-a', category: 'mercado', confirm: true }], (c) =>
      c === 'mercado' ? 'Mercado' : c,
    );
    expect(r.updates[0]?.category).toBe('Mercado');
  });

  test('rótulo: palpite entra no registro, regra.tag vence, applyDecisions grava rótulo e tag da regra', () => {
    const e = [
      {
        date: '2026-03-05',
        amountCents: 1000,
        desc: 'Posto Exemplo 1',
        category: 'Transporte',
        need: 'essential',
        label: 'Combustível',
      },
    ];
    expect(buildRecords(e).records[0]?.label).toBe('Combustível');
    const learned = new Map([
      ['posto-exemplo', { category: 'Transporte', need: 'essential' as const, tag: 'Gasolina' }],
    ]);
    expect(buildRecords(e, new Set(), learned).records[0]?.label).toBe('Gasolina');
    const { label: _label, ...noLabel } = e[0] as (typeof e)[0];
    expect('label' in (buildRecords([noLabel]).records[0] as Expense)).toBe(false);
    const exp = buildRecords(e).records;
    const r = applyDecisions(exp, [
      { key: 'posto-exemplo', category: 'Transporte', label: 'Combustível', confirm: true },
    ]);
    expect(r.updates[0]?.label).toBe('Combustível');
    expect(r.rules[0]?.tag).toBe('Combustível');
  });

  test('applyLabels: rotula por chave ou por id, atualiza tag da regra, não confirma palpite nem cria regra de palpite', () => {
    const ex: Expense[] = [
      {
        id: 'a1',
        date: '2026-03-01',
        amountCents: 500,
        category: 'Mercado',
        note: 'Loja A 1',
        key: 'loja-a',
        need: 'essential',
      },
      {
        id: 'a2',
        date: '2026-03-02',
        amountCents: 600,
        category: 'Mercado',
        note: 'Loja A 2',
        key: 'loja-a',
        need: 'essential',
        label: 'velho',
      },
      {
        id: 'p1',
        date: '2026-03-03',
        amountCents: 700,
        category: 'Lazer',
        note: 'Cinema P',
        key: 'cinema-p',
        need: 'flexible',
        auto: true,
      },
      { id: 't1', date: '2026-03-04', amountCents: 800, category: 'Outros', note: 'TRF x', key: 'trf', need: '' },
    ];
    const r = applyLabels(
      ex,
      [
        { key: 'loja-a', label: 'Supermercado' },
        { key: 'cinema-p', label: 'Cinema' },
        { id: 't1', key: 'trf', label: 'Presente' },
        { key: 'zzz', label: 'x' },
        { key: 'loja-a' },
      ],
      new Map(),
    );
    expect(r.labeled).toBe(4);
    expect(r.errors.length).toBe(2);
    expect(r.updates.filter((u) => u.key === 'loja-a').every((u) => u.label === 'Supermercado')).toBe(true);
    expect(r.updates.find((u) => u.id === 'p1')?.auto).toBe(true);
    expect(r.rules.map((x) => [x.id, x.tag])).toEqual([['loja-a', 'Supermercado']]);
    const r2 = applyLabels(
      ex,
      [{ key: 'loja-a', label: '' }],
      new Map([['loja-a', { id: 'loja-a', category: 'Mercado', tag: 'velho' }]]),
    );
    expect('label' in (r2.updates[1] as Expense)).toBe(false);
    expect('tag' in (r2.rules[0] as object)).toBe(false);
    expect(merchantGroups(ex).find((g) => g.key === 'loja-a')?.n).toBe(2);
  });

  const M = (
    id: string,
    key: string,
    cents: number,
    date: string,
    note: string,
    o: Partial<Expense> = {},
  ): Expense => ({
    id,
    date,
    amountCents: cents,
    category: UNCAT,
    need: '',
    note,
    source: 'bank',
    auto: true,
    key,
    ...o,
  });
  const MX = [
    M('m1', 'casa-exemplo-pedros', 2000, '2024-01-05', 'COMPRA 5061 CASA EXEMPLO 4415-230 PEDROS'),
    M('m2', 'casa-exemplo-contactless', 3000, '2024-02-09', 'COMPRA 5061 CASA EXEMPLO330 CONTACTLESS'),
    M('m3', 'padaria-ficticia', 300, '2024-01-06', 'COMPRA 5061 PADARIA FICTICIA CONTACTLESS'),
    M('m4', 'hipay-exemplo', 5000, '2024-01-07', 'COMPRA 5061 HIPAY EXEMPLO'),
    M('m5', 'trf', 900, '2024-01-08', 'TRF P/ PESSOA EXEMPLO'),
  ];

  test('keyGroups: une localidade/sufixo e nome truncado, mas não palavras genéricas nem gateways', () => {
    const g = keyGroups([
      'expoente-pedros',
      'expoente-contactless',
      'schlicht-soa-obri',
      'schlichting-soarestel-contactless',
      'partilha-conceitos-contactless',
      'partilha-conceitos-pedroso',
      'google-play-apps',
      'google-payment-ireland',
      'sumup-a',
      'sumup-b',
      'cafe-a',
      'cafe-b',
      'curto-a',
      'curto-b',
      'loja-x',
    ]);
    expect(g.get('expoente-pedros')).toBe('expoente');
    expect(g.get('expoente-contactless')).toBe('expoente');
    expect(g.get('schlicht-soa-obri')).toBe(g.get('schlichting-soarestel-contactless'));
    expect(g.get('partilha-conceitos-pedroso')).toBe(g.get('partilha-conceitos-contactless'));
    for (const k of [
      'google-play-apps',
      'google-payment-ireland',
      'sumup-a',
      'sumup-b',
      'cafe-a',
      'cafe-b',
      'curto-a',
      'curto-b',
      'loja-x',
    ]) {
      expect(g.get(k)).toBe(k);
    }
  });

  test('merchantGroups: merge unifica, month filtra mantendo o id do grupo, ordena por total; sem opções nada muda', () => {
    expect(pendingGroups(MX).length).toBe(5);
    expect(pendingGroups(MX, { merge: true }).length).toBe(5);
    const Y = [
      M('y1', 'bazar-exemplo-pedros', 2000, '2024-01-05', 'BAZAR EXEMPLO PEDROS'),
      M('y2', 'bazar-exemplo-contactless', 3000, '2024-02-09', 'BAZAR EXEMPLO'),
      M('y3', 'bazar-exemplo-lisboa', 500, '2024-03-01', 'BAZAR EXEMPLO LISBOA'),
      M('y4', 'outro-lugar', 9900, '2024-01-02', 'OUTRO LUGAR'),
    ];
    const g = pendingGroups(Y, { merge: true });
    const b = g.find((x) => x.key === 'bazar') as NonNullable<(typeof g)[number]>;
    expect([b.n, b.totalCents, b.from, b.to, b.avgCents, b.keys.length]).toEqual([
      3,
      5500,
      '2024-01-05',
      '2024-03-01',
      1833,
      3,
    ]);
    const jan = pendingGroups(Y, { merge: true, month: '2024-01' });
    expect(jan.find((x) => x.key === 'bazar')?.n).toBe(1);
    expect(jan.map((x) => x.totalCents)).toEqual([9900, 2000]);
  });

  test('displayName e searchUrl: nome limpo, sem cartão/contactless/números; link só com o nome', () => {
    expect(displayName('COMPRA 5061 CASA EXEMPLO4415-230 PEDROS')).toBe('CASA EXEMPLO PEDROS');
    expect(displayName('COMPRA 5061 BAR FICTICIO CONTACTLESS')).toBe('BAR FICTICIO');
    expect(displayName('PAG SERV 12101/273840846 HIPAY SAS')).toBe('HIPAY SAS');
    expect(searchUrl('BAR FICTICIO PORTO')).toBe('https://www.google.com/search?q=BAR+FICTICIO+PORTO');
  });

  test('inferBranch: só quando o texto do banco declara o ramo; nunca intermediário nem transferência', () => {
    expect(inferBranch('COMPRA 5061 PASTELARIA FICTICIA PORTO')).toEqual({
      category: 'Restaurantes',
      need: 'flexible',
      label: 'Café',
    });
    expect(inferBranch('COMPRA 5061 SUPERMERCADO EXEMPLO')?.label).toBe('Supermercado');
    expect(inferBranch('COMPRA 5061 LOJA EXEMPLO')).toBeNull();
    expect(inferBranch('COMPRA 5061 HIPAY RESTAURANTE')).toBeNull();
    expect(inferBranch('TRF P/ RESTAURANTE', 'trf')).toBeNull();
  });

  test('recurrenceHint: só apoio (n>=3 e média baixa)', () => {
    expect(recurrenceHint({ n: 4, avgCents: 250 })).toBeTruthy();
    expect(recurrenceHint({ n: 2, avgCents: 200 })).toBe('');
    expect(recurrenceHint({ n: 5, avgCents: 3000 })).toBe('');
  });

  test('motivo: canonMotivo aceita sem acento; intermediário reconhecido', () => {
    expect(canonMotivo('intermediario')).toBe('intermediário');
    expect(canonMotivo('homonimos')).toBe('homónimos');
    expect(canonMotivo('xyz')).toBe('');
    expect(isIntermediary('https-hipay-com')).toBe(true);
    expect(isIntermediary('loja-exemplo')).toBe(false);
  });

  test('applyDecisions: motivo gravado na dúvida e limpo ao confirmar; recusa motivo+confirm, intermediário, motivo inválido; avisa dúvida sem motivo', () => {
    const r = applyDecisions(MX, [
      { key: 'hipay-exemplo', category: 'Compras', confirm: false, motivo: 'intermediário' },
      { key: 'trf', category: 'Outros', confirm: false, motivo: 'pessoa' },
      { key: 'padaria-ficticia', category: 'Restaurantes', confirm: false },
    ]);
    expect(r.errors.length).toBe(1);
    expect(r.updates.find((u) => u.id === 'm4')?.motivo).toBe('intermediário');
    expect(r.warnings.length).toBe(1);
    expect(r.byMotivo).toEqual({ intermediário: 1, '(sem motivo)': 1 });
    const bad = applyDecisions(MX, [
      { key: 'hipay-exemplo', category: 'Compras', confirm: true },
      { key: 'padaria-ficticia', category: 'Restaurantes', confirm: true, motivo: 'homónimos' },
      { key: 'padaria-ficticia', category: 'Restaurantes', confirm: false, motivo: 'zzz' },
    ]);
    expect(bad.errors.length).toBe(3);
    expect(bad.updates.length).toBe(0);
    const prev = MX.map((x) => (x.id === 'm3' ? { ...x, motivo: 'ramo-ambíguo' } : x));
    const ok = applyDecisions(prev, [
      { key: 'padaria-ficticia', category: 'Restaurantes', need: 'flexible', label: 'Café', confirm: true },
    ]);
    expect('motivo' in (ok.updates[0] as Expense)).toBe(false);
    expect('auto' in (ok.updates[0] as Expense)).toBe(false);
  });

  test('applyDecisions: decisão no id do grupo vale para todas as chaves (uma regra por chave crua); keys explícitas unem o resto', () => {
    const G = [
      M('g1', 'bazar-exemplo-pedros', 1000, '2024-01-01', 'COMPRA BAZAR EXEMPLO PEDROS'),
      M('g2', 'bazar-exemplo-contactless', 1200, '2024-02-01', 'COMPRA BAZAR EXEMPLO'),
      M('g3', 'outra-grafia', 700, '2024-03-01', 'OUTRA GRAFIA'),
    ];
    const r = applyDecisions(G, [
      { key: 'bazar', keys: ['outra-grafia'], category: 'Compras', need: 'flexible', label: 'Casa', confirm: true },
    ]);
    expect(r.confirmed).toBe(3);
    expect(r.rules.map((x) => x.id).sort()).toEqual([
      'bazar-exemplo-contactless',
      'bazar-exemplo-pedros',
      'outra-grafia',
    ]);
    expect(r.updates.every((u) => u.key !== 'bazar' && !('auto' in u))).toBe(true);
    expect(r.rules.every((x) => x.tag === 'Casa')).toBe(true);
  });

  test('applyDecisions: Outros confirmado vale para intermediário e transferência (esta sem regra); outra categoria continua recusada', () => {
    const r = applyDecisions(MX, [
      { key: 'hipay-exemplo', category: 'Outros', label: 'Pagamento online', confirm: true },
      { key: 'trf', category: 'Outros', label: 'Transferência', confirm: true },
    ]);
    expect(r.errors.length).toBe(0);
    expect(r.updates.length >= 2 && r.updates.every((u) => !u.auto && u.category === 'Outros')).toBe(true);
    expect(r.rules.map((x) => x.id)).toEqual(['hipay-exemplo']);
    expect(applyDecisions(MX, [{ key: 'trf', category: 'Compras', confirm: true }]).errors.length).toBe(1);
  });
});
