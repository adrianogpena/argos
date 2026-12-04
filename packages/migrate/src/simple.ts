import { bool, type Ctx, iso, num, type Out, type Row, str, type V1Record } from './engine.js';

/** Resultado de transformar um registro v1: as linhas que ele gera e o que ficou de fora. */
export type Transform = (rec: V1Record, ctx: Ctx) => Out[];

const json = (v: unknown): string | null => (v === undefined || v === null ? null : JSON.stringify(v));
const need = (ctx: Ctx, v: unknown): string => {
  const s = String(v ?? '');
  if (s === '' || s === 'essential' || s === 'flexible') return s;
  ctx.add('invalid', `need: ${s}`);
  return '';
};

const INCOME_KINDS = new Set(['salary', 'coverflex', 'transfer', 'refund', 'tax', 'interest', 'other']);
const TOLL_KINDS = new Set(['toll', 'parking', 'street', 'fee', 'other']);

export const bankLines: Transform = (r, ctx) => {
  ctx.unmapped(r, [
    'account',
    'accountNo',
    'period',
    'date',
    'valueDate',
    'desc',
    'amount',
    'balance',
    'seq',
    'stmt',
    'file',
  ]);
  const row: Row = {
    id: r.id,
    account: String(r.account ?? ''),
    account_no: str(r.accountNo),
    period: str(r.period),
    date: String(r.date ?? ''),
    value_date: str(r.valueDate),
    description: String(r.desc ?? ''),
    amount_cents: ctx.cents('amount', r.amount) ?? 0,
    balance_cents: ctx.cents('balance', r.balance),
    seq: num(r.seq),
    stmt: String(r.stmt ?? ''),
    file: str(r.file),
    imported_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'bank_lines', row }];
};

export const bankMonths: Transform = (r, ctx) => {
  ctx.unmapped(r, ['status', 'validatedAt', 'note', 'snapshot', 'stmt', 'file']);
  const row: Row = {
    month: r.id,
    status: String(r.status ?? ''),
    validated_at: str(r.validatedAt),
    note: str(r.note),
    snapshot: json(r.snapshot),
    rev: 1,
    updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'bank_months', row }];
};

export const expenseRules: Transform = (r, ctx) => {
  ctx.unmapped(r, ['category', 'need', 'label', 'tag', 'skip']);
  const row: Row = {
    key: r.id,
    category: str(r.category),
    need: need(ctx, r.need),
    note: str(r.label),
    tag: str(r.tag),
    skip: bool(r.skip),
    rev: 1,
    updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'expense_rules', row }];
};

export const income: Transform = (r, ctx) => {
  ctx.unmapped(r, ['date', 'amount', 'kind', 'key', 'ref', 'note', 'source', 'skip']);
  let kind = String(r.kind ?? 'other');
  if (!INCOME_KINDS.has(kind)) {
    ctx.add('invalid', `kind: ${kind}`);
    kind = 'other';
  }
  const row: Row = {
    id: r.id,
    date: String(r.date ?? ''),
    amount_cents: ctx.cents('amount', r.amount) ?? 0,
    kind,
    merchant_key: str(r.key),
    ref: str(r.ref),
    note: str(r.note),
    source: str(r.source),
    skip: bool(r.skip),
    raw_id: null,
    rev: 1,
    updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'income', row }];
};

export const carFuel: Transform = (r, ctx) => {
  ctx.unmapped(r, ['date', 'odometer', 'liters', 'total', 'full', 'fuelLevel', 'station', 'note', 'pricePerL']);
  const total = ctx.cents('total', r.total) ?? 0;
  const liters = num(r.liters);
  if (typeof r.pricePerL === 'number' && liters) {
    const stored = Math.round(r.pricePerL * 1000);
    const calc = Math.round((total / 100 / liters) * 1000);
    if (stored !== calc) ctx.add('rounding', `pricePerL: stored ${stored} milli, recomputed ${calc} milli`);
  }
  const row: Row = {
    id: r.id,
    date: String(r.date ?? ''),
    odometer_km: num(r.odometer) ?? 0,
    liters: liters ?? 0,
    total_cents: total,
    full: bool(r.full !== false),
    fuel_level_pct: num(r.fuelLevel),
    station: str(r.station),
    note: str(r.note),
    rev: 1,
    updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'car_fuel', row }];
};

export const carService: Transform = (r, ctx) => {
  ctx.unmapped(r, ['date', 'odometer', 'kind', 'cost', 'nextKm', 'nextDate', 'note']);
  const row: Row = {
    id: r.id,
    date: String(r.date ?? ''),
    odometer_km: num(r.odometer) ?? 0,
    kind: String(r.kind ?? ''),
    cost_cents: ctx.cents('cost', r.cost),
    next_km: num(r.nextKm),
    next_date: str(r.nextDate),
    note: str(r.note),
    rev: 1,
    updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'car_service', row }];
};

export const carStatus: Transform = (r, ctx) => {
  ctx.unmapped(r, ['date', 'odometer', 'fuelLevel', 'dashRange', 'dashAvg', 'note']);
  const row: Row = {
    id: r.id,
    date: String(r.date ?? ''),
    odometer_km: num(r.odometer) ?? 0,
    fuel_level_pct: num(r.fuelLevel),
    dash_range_km: num(r.dashRange),
    dash_avg_l100: num(r.dashAvg),
    note: str(r.note),
    rev: 1,
    updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'car_status', row }];
};

export const carPrices: Transform = (r, ctx) => {
  ctx.unmapped(r, ['stationId', 'date', 'price']);
  const row: Row = {
    station_id: String(r.stationId ?? ''),
    date: String(r.date ?? ''),
    price_milli: ctx.milli('price', r.price) ?? 0,
    seen_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
    source: 'legacy',
  };
  return [{ table: 'car_prices', row }];
};

export const carTolls: Transform = (r, ctx) => {
  ctx.unmapped(r, [
    'date',
    'time',
    'kind',
    'entry',
    'exit',
    'exitDate',
    'exitTime',
    'amount',
    'discount',
    'vat',
    'operator',
    'payDate',
    'month',
    'approx',
    'single',
  ]);
  let kind = String(r.kind ?? 'other');
  if (!TOLL_KINDS.has(kind)) {
    ctx.add('invalid', `kind: ${kind}`);
    kind = 'other';
  }
  const row: Row = {
    id: r.id,
    date: String(r.date ?? ''),
    time: str(r.time),
    kind,
    entry: str(r.entry),
    exit: str(r.exit),
    exit_date: str(r.exitDate),
    exit_time: str(r.exitTime),
    amount_cents: ctx.cents('amount', r.amount) ?? 0,
    discount_cents: ctx.cents('discount', r.discount),
    vat_cents: ctx.cents('vat', r.vat),
    operator: str(r.operator),
    pay_date: str(r.payDate),
    approx: bool(r.approx),
    single: bool(r.single),
  };
  return [{ table: 'car_tolls', row }];
};

export const healthMembers: Transform = (r, ctx) => {
  ctx.unmapped(r, ['name', 'kind', 'species', 'sex', 'birth', 'notes']);
  const row: Row = {
    id: r.id,
    name: String(r.name ?? ''),
    kind: r.kind === 'pet' ? 'pet' : 'human',
    species: str(r.species),
    sex: str(r.sex),
    birth: str(r.birth),
    notes: str(r.notes),
    rev: 1,
    updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'health_members', row }];
};

export const healthMeasures: Transform = (r, ctx) => {
  ctx.unmapped(r, ['member', 'metric', 'value', 'date']);
  const row: Row = {
    id: r.id,
    member_id: String(r.member ?? ''),
    metric: String(r.metric ?? ''),
    value: num(r.value) ?? 0,
    date: String(r.date ?? ''),
    updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'health_measures', row }];
};

export const merchants: Transform = (r, ctx) => {
  ctx.unmapped(r, ['name', 'category']);
  const row: Row = {
    nif: r.id,
    name: str(r.name),
    category: str(r.category),
    updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z',
  };
  return [{ table: 'merchants', row }];
};

export const people: Transform = (r, ctx) => {
  ctx.unmapped(r, ['name']);
  const row: Row = { nif: r.id, name: str(r.name), updated_at: iso(r.updatedAt) ?? '1970-01-01T00:00:00.000Z' };
  return [{ table: 'people', row }];
};

/** Coleções já mapeadas. As que faltam (expenses, cartão, faturas, exames, prefs) entram nas próximas etapas da F2. */
export const TRANSFORMS: Record<string, Transform> = {
  'bank-lines': bankLines,
  'bank-months': bankMonths,
  'expense-rules': expenseRules,
  income,
  'car-fuel': carFuel,
  'car-service': carService,
  'car-status': carStatus,
  'car-prices': carPrices,
  'car-tolls': carTolls,
  'health-members': healthMembers,
  'health-measures': healthMeasures,
  'qr-merchants': merchants,
  'qr-people': people,
};
