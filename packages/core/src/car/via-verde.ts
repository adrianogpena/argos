import { type Cents, plain, toCents } from '../base/index.js';

const vvNum = (s: unknown): number =>
  Number.parseFloat(
    String(s ?? '')
      .replace(/\./g, '')
      .replace(',', '.'),
  );

export type TollKind = 'toll' | 'parking' | 'street' | 'fee' | 'other';

export type TollRecord = {
  id: string;
  date: string;
  time: string;
  kind: TollKind;
  entry: string;
  exit: string;
  exitDate: string;
  exitTime: string;
  amountCents: Cents;
  discountCents: Cents;
  vat: number;
  operator: string;
  payDate: string;
  month: string;
  approx?: true;
  single?: true;
};

/** "2024-01-13" or "13-01-2024" -> "2024-01-13"; anything else -> ''. */
export function isoDate(s: unknown): string {
  const t = String(s || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(t);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

/** Kind from the service name. The Dec/2023 and Feb/2024 statements carry "31" instead of the street service. */
export function kindOf(service: string, operator = ''): TollKind {
  const s = plain(service);
  if (/portagen/.test(s)) return 'toll';
  if (/rua|^31$/.test(s)) return 'street';
  if (/parque|estacionamento/.test(s)) return 'parking';
  if (/transac|anuidade/.test(s) || /via verde portugal/.test(plain(operator))) return 'fee';
  return 'other';
}

/** Deterministic id: importing the same statement (or another that repeats the passage) does not duplicate. */
export function tollId(date: string, time: string, entry: string, exit: string, amountCents: Cents): string {
  const s = [date, time, plain(entry), plain(exit), (amountCents / 100).toFixed(2)].join('|');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `vv-${date}-${time.replace(':', '')}-${h.toString(36)}`;
}

/** Decoded (latin1) CSV text -> records. Header starts with "IDENTIFICADOR;". */
export function parseCsv(text: string): { rows: TollRecord[]; skipped: string[] } {
  const ls = String(text || '').split(/\r?\n/);
  const hi = ls.findIndex((l) => /^IDENTIFICADOR;/i.test(l));
  if (hi < 0) return { rows: [], skipped: [] };
  const head = (ls[hi] as string).split(';').map(plain);
  const col = (name: string): number => head.findIndex((h) => h.startsWith(name));
  const ix = {
    de: col('data entrada'),
    he: col('hora entrada'),
    ds: col('data sa'),
    hs: col('hora sa'),
    d: col('valor desconto'),
    iva: col('taxa iva'),
    op: col('operador'),
    sv: col('servi'),
    dp: col('data pagamento'),
    en: head.findIndex((h) => h === 'entrada'),
    ex: head.findIndex((h) => /^sa.da$/.test(h)),
    v: head.findIndex((h) => h === 'valor'),
  };
  const rows: TollRecord[] = [];
  const skipped: string[] = [];
  for (const l of ls.slice(hi + 1)) {
    if (!l.trim()) continue;
    const c = l.split(';');
    const exitIso = isoDate(c[ix.ds]);
    const payIso = isoDate(c[ix.dp]);
    const single = !isoDate(c[ix.de]);
    let date = isoDate(c[ix.de]) || exitIso;
    let approx = false;
    const amount = vvNum(c[ix.v]);
    if (!date && payIso) {
      date = payIso;
      approx = true;
    }
    if (!date || !Number.isFinite(amount)) {
      skipped.push(l.slice(0, 80));
      continue;
    }
    const time = String(c[ix.he] || c[ix.hs] || '00:00').trim();
    const entry = (c[ix.en] || '').trim();
    const exit = (c[ix.ex] || '').trim();
    const operator = (c[ix.op] || '').trim();
    const service = (c[ix.sv] || '').trim();
    const amountCents = toCents(amount);
    const rec: TollRecord = {
      id: tollId(date, time, entry, exit, amountCents),
      date,
      time,
      kind: kindOf(service, operator),
      entry,
      exit,
      exitDate: exitIso || date,
      exitTime: String(c[ix.hs] || '').trim(),
      amountCents,
      discountCents: toCents(vvNum(c[ix.d]) || 0),
      vat: vvNum(c[ix.iva]) || 0,
      operator,
      payDate: payIso,
      month: date.slice(0, 7),
    };
    if (approx) rec.approx = true;
    if (single) rec.single = true;
    rows.push(rec);
  }
  return { rows, skipped };
}

/** Minutes between entry and exit (same or next day); null when a time is missing. */
export function minutes(
  r: Pick<TollRecord, 'exitTime' | 'time' | 'approx' | 'single' | 'date' | 'exitDate'>,
): number | null {
  if (!r.exitTime || !r.time || r.approx || r.single) return null;
  const a = Date.parse(`${r.date}T${r.time}:00Z`);
  const b = Date.parse(`${r.exitDate}T${r.exitTime}:00Z`);
  return b >= a ? Math.round((b - a) / 6e4) : null;
}

/** Short place label: toll "Entry > Exit"; parking/street, the car park or zone name. */
export function placeOf(r: Pick<TollRecord, 'kind' | 'entry' | 'exit' | 'operator'>): string {
  if (r.kind === 'toll') return [r.entry, r.exit].filter(Boolean).join(' > ');
  if (r.kind === 'parking' || r.kind === 'street') return r.entry || r.exit || r.operator;
  return r.entry || r.operator;
}

export const KIND_LABEL: Record<TollKind, string> = {
  toll: 'Portagem',
  parking: 'Parque',
  street: 'Rua',
  fee: 'Anuidade',
  other: 'Outros',
};

export type MonthTotals = { month: string; totalCents: Cents; n: number } & Record<TollKind, Cents>;
export type PlaceTotals = { kind: TollKind; place: string; n: number; totalCents: Cents; minutes: number };

/** Totals per month and kind, and per place (biggest first; annual fee excluded). */
export function summarize(rows: readonly TollRecord[]): {
  totalCents: Cents;
  n: number;
  months: MonthTotals[];
  places: PlaceTotals[];
} {
  const months = new Map<string, MonthTotals>();
  const places = new Map<string, PlaceTotals>();
  let totalCents = 0;
  for (const r of rows) {
    const m: MonthTotals = months.get(r.month) ?? {
      month: r.month,
      totalCents: 0,
      n: 0,
      toll: 0,
      parking: 0,
      street: 0,
      fee: 0,
      other: 0,
    };
    m.totalCents += r.amountCents;
    m.n++;
    m[r.kind] += r.amountCents;
    months.set(r.month, m);
    totalCents += r.amountCents;
    if (r.kind !== 'fee') {
      const place = placeOf(r);
      const key = `${r.kind}|${place}`;
      const p: PlaceTotals = places.get(key) ?? { kind: r.kind, place, n: 0, totalCents: 0, minutes: 0 };
      p.n++;
      p.totalCents += r.amountCents;
      p.minutes += minutes(r) || 0;
      places.set(key, p);
    }
  }
  return {
    totalCents,
    n: rows.length,
    months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    places: [...places.values()].sort((a, b) => b.totalCents - a.totalCents),
  };
}
