import { ALL_TRANSFORMS } from './all.js';
import { Ctx, type Out, type Row, type V1Record } from './engine.js';
import { mergeFiscal } from './receipts.js';

/** Tabelas do v2 lidas pela reversão (export do v2, uma lista de linhas por tabela). */
export type Tables = Record<string, Row[]>;

export const LEGACY_TABLES = [
  'bank_lines',
  'bank_months',
  'expense_rules',
  'expenses',
  'income',
  'card_statements',
  'card_lines',
  'car_fuel',
  'car_service',
  'car_status',
  'car_prices',
  'car_tolls',
  'health_members',
  'health_measures',
  'health_exams',
  'health_results',
  'merchants',
  'people',
  'fiscal_docs',
  'receipts',
  'receipt_lines',
  'links',
  'prefs',
] as const;

type Rec = Record<string, unknown>;

const ms = (iso: unknown): number | undefined => {
  const t = typeof iso === 'string' ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(t) ? t : undefined;
};
const euros = (c: unknown): number | undefined => (typeof c === 'number' ? c / 100 : undefined);
const milli = (c: unknown): number | undefined => (typeof c === 'number' ? c / 1000 : undefined);
const pct = (bp: unknown): number | undefined => (typeof bp === 'number' ? bp / 100 : undefined);
const parse = (s: unknown): unknown => {
  if (typeof s !== 'string') return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};
const flag = (v: unknown): true | undefined => (v === 1 || v === true ? true : undefined);

/** Tira o que é nulo ou indefinido: o registro v1 só tem os campos que existem. */
const tidy = (o: Rec): V1Record => {
  const out: Rec = {};
  for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined) out[k] = v;
  return out as V1Record;
};

type Linked = { byDoc: Map<string, string>; byTarget: Map<string, string> };
/** Vínculos confirmados de uma família (`kind`), por documento e por alvo. */
const linked = (links: readonly Row[], kind: string): Linked => {
  const byDoc = new Map<string, string>();
  const byTarget = new Map<string, string>();
  for (const l of links) {
    if (l.kind !== kind || l.confirmed !== 1) continue;
    byDoc.set(String(l.doc_id), String(l.target_id));
    byTarget.set(String(l.target_id), String(l.doc_id));
  }
  return { byDoc, byTarget };
};

const lines = (t: Tables, name: string): Row[] => t[name] ?? [];

/**
 * Inverso de `ALL_TRANSFORMS`: reconstrói os registros v1 de cada coleção a partir das tabelas do v2.
 * Tabelas sem coleção v1 (prefs de interface, `card.plan`, `car.vehicle`) ficam de fora.
 */
export const toLegacy = (t: Tables): Record<string, V1Record[]> => {
  const links = lines(t, 'links');
  const receiptLink = linked(links, 'receipt');
  const fiscalLink = linked(links, 'fiscal_doc');
  const cardLink = linked(links, 'card_payment');
  const receiptByFiscal = new Map(
    lines(t, 'receipts')
      .filter((r) => r.fiscal_doc_id)
      .map((r) => [String(r.fiscal_doc_id), String(r.id)]),
  );
  const receiptById = new Map(lines(t, 'receipts').map((r) => [String(r.id), r]));
  const out: Record<string, V1Record[]> = {};
  const put = (col: string, rec: V1Record): void => {
    const list = out[col] ?? [];
    list.push(rec);
    out[col] = list;
  };

  for (const r of lines(t, 'bank_lines'))
    put(
      'bank-lines',
      tidy({
        id: r.id,
        account: r.account,
        accountNo: r.account_no,
        period: r.period,
        date: r.date,
        valueDate: r.value_date,
        desc: r.description,
        amount: euros(r.amount_cents),
        balance: euros(r.balance_cents),
        seq: r.seq,
        stmt: r.stmt,
        file: r.file,
        updatedAt: ms(r.imported_at),
      }),
    );
  for (const r of lines(t, 'bank_months'))
    put(
      'bank-months',
      tidy({
        id: r.month,
        status: r.status,
        validatedAt: r.validated_at,
        note: r.note,
        snapshot: parse(r.snapshot),
        updatedAt: ms(r.updated_at),
      }),
    );
  for (const r of lines(t, 'expense_rules'))
    put(
      'expense-rules',
      tidy({
        id: r.key,
        category: r.category,
        need: r.need,
        label: r.note,
        tag: r.tag,
        skip: flag(r.skip),
        updatedAt: ms(r.updated_at),
      }),
    );
  for (const r of lines(t, 'expenses')) {
    const inst =
      r.inst_of === null || r.inst_of === undefined
        ? undefined
        : tidy({ of: r.inst_of, n: r.inst_n, left: euros(r.inst_left), last: flag(r.inst_last) });
    put(
      'expenses',
      tidy({
        id: r.id,
        date: r.date,
        amount: euros(r.amount_cents),
        category: r.category,
        label: r.label,
        need: r.need,
        note: r.note,
        source: r.source,
        auto: flag(r.auto),
        motivo: r.motivo,
        key: r.merchant_key,
        card: r.source === 'card' ? true : undefined,
        coverflex: r.source === 'coverflex' ? true : undefined,
        ck: r.charge_kind,
        inst,
        receiptId: receiptLink.byTarget.get(String(r.id)),
        qrId: fiscalLink.byTarget.get(String(r.id)),
        updatedAt: ms(r.updated_at),
      }),
    );
  }
  for (const r of lines(t, 'income'))
    put(
      'income',
      tidy({
        id: r.id,
        date: r.date,
        amount: euros(r.amount_cents),
        kind: r.kind,
        key: r.merchant_key,
        ref: r.ref,
        note: r.note,
        source: r.source,
        skip: flag(r.skip),
        updatedAt: ms(r.updated_at),
      }),
    );
  for (const r of lines(t, 'card_statements'))
    put(
      'card-statements',
      tidy({
        id: r.stmt,
        stmt: r.stmt,
        n: r.n,
        from: r.period_from,
        to: r.period_to,
        prevIssue: r.prev_issue,
        issue: r.issue,
        payDate: r.pay_date,
        optionPct: pct(r.option_pct_bp),
        tan: pct(r.tan_bp),
        limit: euros(r.limit_cents),
        totalDue: euros(r.total_due_cents),
        minDue: euros(r.min_due_cents),
        prevBalance: euros(r.prev_balance_cents),
        credits: euros(r.credits_cents),
        debits: euros(r.debits_cents),
        balance: euros(r.balance_cents),
        paid: parse(r.paid),
        paidFractioned: parse(r.paid_fractioned),
        debtDetail: parse(r.debt_detail),
        next: parse(r.next),
        plans: parse(r.plans),
        nLines: r.n_lines,
        check: parse(r.check_result),
        status: r.status,
        validatedAt: r.validated_at,
        file: r.file,
        note: r.note,
        snapshot: parse(r.snapshot),
        updatedAt: ms(r.updated_at),
      }),
    );
  for (const r of lines(t, 'card_lines'))
    put(
      'card-lines',
      tidy({
        id: r.id,
        stmt: r.stmt,
        seq: r.seq,
        date: r.date,
        valueDate: r.value_date,
        desc: r.description,
        amount: euros(r.amount_cents),
        credit: flag(r.credit),
        kind: r.kind,
        bankLineId: cardLink.byDoc.get(String(r.id)),
      }),
    );
  for (const r of lines(t, 'car_fuel')) {
    const liters = typeof r.liters === 'number' ? r.liters : 0;
    const total = typeof r.total_cents === 'number' ? r.total_cents : 0;
    put(
      'car-fuel',
      tidy({
        id: r.id,
        date: r.date,
        odometer: r.odometer_km,
        liters: r.liters,
        total: euros(r.total_cents),
        full: r.full === 1,
        fuelLevel: r.fuel_level_pct,
        station: r.station,
        note: r.note,
        pricePerL: liters ? Math.round((total / 100 / liters) * 1000) / 1000 : undefined,
        updatedAt: ms(r.updated_at),
      }),
    );
  }
  for (const r of lines(t, 'car_service'))
    put(
      'car-service',
      tidy({
        id: r.id,
        date: r.date,
        odometer: r.odometer_km,
        kind: r.kind,
        cost: euros(r.cost_cents),
        nextKm: r.next_km,
        nextDate: r.next_date,
        note: r.note,
        updatedAt: ms(r.updated_at),
      }),
    );
  for (const r of lines(t, 'car_status'))
    put(
      'car-status',
      tidy({
        id: r.id,
        date: r.date,
        odometer: r.odometer_km,
        fuelLevel: r.fuel_level_pct,
        dashRange: r.dash_range_km,
        dashAvg: r.dash_avg_l100,
        note: r.note,
        updatedAt: ms(r.updated_at),
      }),
    );
  for (const r of lines(t, 'car_prices'))
    put(
      'car-prices',
      tidy({
        id: `${r.station_id}-${r.date}`,
        stationId: r.station_id,
        date: r.date,
        price: milli(r.price_milli),
        updatedAt: ms(r.seen_at),
      }),
    );
  for (const r of lines(t, 'car_tolls'))
    put(
      'car-tolls',
      tidy({
        id: r.id,
        date: r.date,
        time: r.time,
        kind: r.kind,
        entry: r.entry,
        exit: r.exit,
        exitDate: r.exit_date,
        exitTime: r.exit_time,
        amount: euros(r.amount_cents),
        discount: euros(r.discount_cents),
        vat: euros(r.vat_cents),
        operator: r.operator,
        payDate: r.pay_date,
        month: typeof r.date === 'string' ? r.date.slice(0, 7) : undefined,
        approx: flag(r.approx),
        single: flag(r.single),
      }),
    );
  for (const r of lines(t, 'health_members'))
    put(
      'health-members',
      tidy({
        id: r.id,
        name: r.name,
        kind: r.kind,
        species: r.species,
        sex: r.sex,
        birth: r.birth,
        notes: r.notes,
        updatedAt: ms(r.updated_at),
      }),
    );
  for (const r of lines(t, 'health_measures'))
    put(
      'health-measures',
      tidy({
        id: r.id,
        member: r.member_id,
        metric: r.metric,
        value: r.value,
        date: r.date,
        updatedAt: ms(r.updated_at),
      }),
    );
  for (const r of lines(t, 'health_exams'))
    put(
      'health-exams',
      tidy({
        id: r.id,
        member: r.member_id,
        date: r.date,
        issued: r.issued,
        lab: r.lab,
        place: r.place,
        episode: r.episode,
        notes: r.notes,
        updatedAt: ms(r.updated_at),
      }),
    );
  for (const r of lines(t, 'health_results'))
    put(
      'health-results',
      tidy({
        id: r.id,
        member: r.member_id,
        test: r.test,
        date: r.date,
        value: r.value,
        cmp: r.cmp,
        text: r.text,
        unit: r.unit,
        low: r.low,
        high: r.high,
        highExcl: r.high_excl === null || r.high_excl === undefined ? undefined : r.high_excl === 1,
        refText: r.ref_text,
        flag: r.flag,
        source: r.exam_id,
      }),
    );
  for (const r of lines(t, 'merchants'))
    put('qr-merchants', tidy({ id: r.nif, name: r.name, category: r.category, updatedAt: ms(r.updated_at) }));
  for (const r of lines(t, 'people')) put('qr-people', tidy({ id: r.nif, name: r.name, updatedAt: ms(r.updated_at) }));
  for (const r of lines(t, 'receipts')) {
    const raw = r.check_result;
    put(
      'receipts',
      tidy({
        id: r.id,
        month: typeof r.date === 'string' ? r.date.slice(0, 7) : undefined,
        store: r.store,
        branch: r.branch,
        date: r.date,
        time: r.time,
        doc: r.doc,
        gross: euros(r.gross_cents),
        savings: euros(r.savings_cents),
        paid: euros(r.paid_cents),
        payment: r.payment,
        card: r.card_last4,
        cardType: r.card_type,
        nLines: r.n_lines,
        check: typeof raw === 'string' && /^[{[]/.test(raw) ? parse(raw) : raw,
        file: r.file,
        source: r.source,
        qrId: r.fiscal_doc_id,
        expenseId: receiptLink.byDoc.get(String(r.id)),
        updatedAt: ms(r.updated_at),
      }),
    );
  }
  for (const r of lines(t, 'receipt_lines')) {
    const head = receiptById.get(String(r.receipt_id));
    put(
      'receipt-lines',
      tidy({
        id: r.id,
        rid: r.receipt_id,
        month: typeof head?.date === 'string' ? head.date.slice(0, 7) : undefined,
        store: head?.store,
        branch: head?.branch,
        date: head?.date,
        time: head?.time,
        seq: r.seq,
        kind: r.kind,
        name: r.name,
        pkey: r.pkey,
        section: r.section,
        flag: r.flag,
        vat: pct(r.vat_bp),
        qty: r.qty,
        weightKg: r.weight_kg,
        unit: euros(r.unit_cents),
        gross: euros(r.gross_cents),
        discount: euros(r.discount_cents),
        net: euros(r.net_cents),
        category: r.category,
        need: r.need,
        auto: r.auto === 0 ? false : undefined,
        updatedAt: ms(r.updated_at),
      }),
    );
  }
  for (const r of lines(t, 'fiscal_docs')) {
    const id = String(r.id);
    if (r.from_qr === 1)
      put(
        'receipt-qr',
        tidy({
          id,
          nif: r.nif,
          buyer: r.buyer_nif,
          date: r.date,
          type: r.doc_type,
          number: r.number,
          atcud: r.atcud,
          totalNet: euros(r.total_net_cents),
          totalVat: euros(r.total_vat_cents),
          total: euros(r.total_cents),
          check: r.check_result,
          raw: r.raw_qr,
          expenseId: fiscalLink.byDoc.get(id),
          rid: receiptByFiscal.get(id),
          updatedAt: ms(r.updated_at),
        }),
      );
    if (r.from_efatura === 1)
      put(
        'efatura',
        tidy({
          id,
          nif: r.nif,
          name: r.issuer_name,
          setor: r.sector,
          num: r.number,
          tipo: r.doc_type,
          date: r.date,
          total: euros(r.total_cents),
          vat: euros(r.total_vat_cents),
          base: euros(r.total_net_cents),
          sit: r.cancelled === 1 ? 'Anulado' : undefined,
          expenseId: fiscalLink.byDoc.get(id),
          updatedAt: ms(r.updated_at),
        }),
      );
  }
  for (const r of lines(t, 'prefs')) {
    const key = String(r.key);
    const value = parse(r.value) as Rec | undefined;
    if (key === 'car.favorite' && value)
      put(
        'car-prefs',
        tidy({ id: 'favorite', stationId: value.stationId, name: value.name, updatedAt: ms(r.updated_at) }),
      );
    else if (key === 'bus.setup' && value)
      put('bus-setup', tidy({ id: 'setup', state: value, updatedAt: ms(r.updated_at) }));
    else if (key.startsWith('car.') && key !== 'car.vehicle' && value)
      put('car-prefs', tidy({ ...value, id: key.slice(4), updatedAt: ms(r.updated_at) }));
    else if (key.startsWith('bus.') && value)
      put('bus-setup', tidy({ id: key.slice(4), state: value, updatedAt: ms(r.updated_at) }));
  }
  return out;
};

const VOLATILE = new Set([
  'rev',
  'updated_at',
  'created_at',
  'imported_at',
  'seen_at',
  'created_by',
  'rule',
  'confidence',
  'confirmed',
  'source_prices',
]);

const sigOuts = (outs: readonly Out[]): string =>
  JSON.stringify(
    outs.map((o) => {
      const row: Row = {};
      for (const k of Object.keys(o.row).sort())
        if (!VOLATILE.has(k) && !(o.table === 'car_prices' && k === 'source')) row[k] = o.row[k] as never;
      return [o.table, row];
    }),
  );

const forward = (col: string, rec: V1Record): Out[] => {
  const t = ALL_TRANSFORMS[col];
  return t ? t(rec, new Ctx(col, rec.id)) : [];
};

/** Assinatura de um registro v1: as linhas que a transformação direta gera, sem o que muda a cada gravação. */
export const signature = (col: string, rec: V1Record): string => sigOuts(forward(col, rec));

/** QR e e-fatura de mesmo id viram uma só linha em `fiscal_docs`: comparam-se como par, já fundidos. */
const pairSignature = (qr: V1Record | undefined, ef: V1Record | undefined): string =>
  sigOuts(mergeFiscal([...(qr ? forward('receipt-qr', qr) : []), ...(ef ? forward('efatura', ef) : [])]).outs);

const FISCAL = ['receipt-qr', 'efatura'];
/** Campos que vêm de `links`: se o vínculo some no v2, somem também do registro v1. */
const LINK_FIELDS = ['receiptId', 'qrId', 'expenseId', 'bankLineId', 'rid'];

/** No v1 o vínculo mora no documento (`expenseId`); o gasto só leva `receiptId`/`qrId` se o registro original já levava. */
const ownedLinks = (rec: V1Record, prev: V1Record): V1Record => {
  const { receiptId, qrId, ...rest } = rec as Rec;
  const keep: Rec = {};
  if (prev.receiptId !== undefined && receiptId !== undefined) keep.receiptId = receiptId;
  if (prev.qrId !== undefined && qrId !== undefined) keep.qrId = qrId;
  return { ...rest, ...keep } as V1Record;
};
const index = (data: Record<string, readonly V1Record[]>): Record<string, Map<string, V1Record>> =>
  Object.fromEntries(FISCAL.map((c) => [c, new Map((data[c] ?? []).map((r) => [r.id, r]))]));

export type LegacyBatch = { collection: string; upsert: V1Record[]; remove: string[] };
export type LegacySummary = Record<string, { upsert: number; remove: number; same: number }>;

/**
 * Compara o v2 (convertido de volta) com o export v1 congelado. Entra no lote o que o v2 criou ou mudou (a assinatura
 * difere) e, para o que já existia no v1, só os campos que a conversão sabe refazer sobre o registro original (campos
 * que o v2 não guarda, como `sit` ou `nItems`, são mantidos). `remove` = ids do v1 que o v2 apagou.
 */
export const planLegacy = (
  v1: Record<string, readonly V1Record[]>,
  v2: Tables,
  now: number,
): { batches: LegacyBatch[]; summary: LegacySummary } => {
  const back = toLegacy(v2);
  const oldFiscal = index(v1);
  const newFiscal = index(back);
  const summary: LegacySummary = {};
  const batches: LegacyBatch[] = [];
  for (const col of Object.keys(ALL_TRANSFORMS)) {
    const old = new Map((v1[col] ?? []).map((r) => [r.id, r]));
    const upsert: V1Record[] = [];
    const owned = new Set([...LINK_FIELDS, ...(back[col] ?? []).flatMap((r) => Object.keys(r))]);
    const seen = new Set<string>();
    let same = 0;
    for (const fromV2 of back[col] ?? []) {
      seen.add(fromV2.id);
      const prev = old.get(fromV2.id);
      const rec = prev && col === 'expenses' ? ownedLinks(fromV2, prev) : fromV2;
      const unchanged = FISCAL.includes(col)
        ? pairSignature(oldFiscal['receipt-qr']?.get(rec.id), oldFiscal.efatura?.get(rec.id)) ===
          pairSignature(newFiscal['receipt-qr']?.get(rec.id), newFiscal.efatura?.get(rec.id))
        : prev !== undefined && signature(col, prev) === signature(col, rec);
      if (unchanged) {
        same++;
        continue;
      }
      const base: Rec = { ...(prev ?? {}) };
      for (const k of owned) if (!(k in rec)) delete base[k];
      upsert.push({ ...base, ...rec, updatedAt: now } as V1Record);
    }
    const remove = [...old.keys()].filter((id) => !seen.has(id));
    summary[col] = { upsert: upsert.length, remove: remove.length, same };
    if (upsert.length || remove.length) batches.push({ collection: col, upsert, remove });
  }
  return { batches, summary };
};
