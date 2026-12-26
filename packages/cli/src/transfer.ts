import type { Send } from './device.js';

export const BATCH = 500;
/** Cada obra traz descrição, tags e ligações (uns 8 KB); o corpo vai até 1 MB. */
export const READING_BATCH = 50;
export const ROUTES = [
  'bank-lines',
  'expenses',
  'tolls',
  'card',
  'receipts',
  'health-exam',
  'reading',
  'reading-activity',
  'reading-profiles',
] as const;
export type Route = (typeof ROUTES)[number];

type Body = Record<string, unknown>;

const chunk = <T>(xs: T[], size = BATCH): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
};

const asObject = (v: unknown): Body => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Body) : {});

/** Divide o conteúdo do arquivo em corpos de até 500 itens (50 na leitura), repetindo os campos comuns (stmt, file). */
export const splitBodies = (route: Route, text: string): Body[] => {
  if (route === 'tolls') {
    const ls = text.split(/\r?\n/);
    const hi = ls.findIndex((l) => /^IDENTIFICADOR;/i.test(l));
    if (hi < 0) throw new Error('CSV sem cabeçalho IDENTIFICADOR;');
    const head = ls.slice(0, hi + 1);
    const rows = ls.slice(hi + 1).filter((l) => l.trim());
    return chunk(rows).map((part) => ({ csv: [...head, ...part].join('\n') }));
  }
  const data: unknown = JSON.parse(text);
  const obj = asObject(data);
  if (route === 'reading-profiles') return [obj];
  const keys: Partial<Record<Route, string>> = {
    'bank-lines': 'lines',
    expenses: 'entries',
    reading: 'entries',
    'reading-activity': 'activities',
  };
  const key = keys[route] ?? 'rows';
  const items = Array.isArray(data) ? data : obj[key];
  if (!Array.isArray(items) || !items.length) throw new Error(`arquivo sem a lista "${key}"`);
  const { [key]: _items, ...common } = obj;
  if (route === 'reading') {
    const ids = items.map((e) => (e as { media?: { id?: unknown } }).media?.id);
    return chunk(items, READING_BATCH).map((part) => ({ ...common, ids, entries: part }));
  }
  return chunk(items).map((part) => ({ ...common, [key]: part }));
};

export type PushReport = { batches: number; applied: boolean; counts: Record<string, number>; errors: string[] };

export const push = async (
  send: Send,
  token: string,
  route: Route,
  text: string,
  apply: boolean,
  onBatch?: (i: number, n: number) => void,
): Promise<PushReport> => {
  const bodies = splitBodies(route, text);
  const report: PushReport = { batches: bodies.length, applied: false, counts: {}, errors: [] };
  for (const [i, b] of bodies.entries()) {
    onBatch?.(i + 1, bodies.length);
    const res = await send('POST', `/api/import/${route}`, { token, body: { ...b, dryRun: !apply } });
    const j = (await res.json().catch(() => ({}))) as {
      applied?: boolean;
      counts?: Record<string, number>;
      errors?: string[];
      error?: { code?: string };
    };
    if (!res.ok) throw new Error(`lote ${i + 1}/${bodies.length}: ${res.status} ${j.error?.code ?? ''}`.trim());
    report.applied ||= !!j.applied;
    for (const [k, v] of Object.entries(j.counts ?? {})) {
      // `missing` já olha o arquivo inteiro em cada lote
      report.counts[k] = k === 'missing' ? v : (report.counts[k] ?? 0) + v;
    }
    report.errors.push(...(j.errors ?? []));
  }
  return report;
};

export const exportAll = async (send: Send, token: string): Promise<Record<string, unknown[]>> => {
  const list = await send('GET', '/api/export', { token });
  if (!list.ok) throw new Error(`export: ${list.status}`);
  const { tables } = (await list.json()) as { tables: { name: string; rows: number }[] };
  const out: Record<string, unknown[]> = {};
  for (const t of tables) {
    const items: unknown[] = [];
    let after = 0;
    for (;;) {
      const res = await send('GET', `/api/export?table=${encodeURIComponent(t.name)}&after=${after}&limit=${BATCH}`, {
        token,
      });
      if (!res.ok) throw new Error(`export ${t.name}: ${res.status}`);
      const j = (await res.json()) as { items: unknown[]; next: number | null };
      items.push(...j.items);
      if (j.next === null) break;
      after = j.next;
    }
    out[t.name] = items;
  }
  return out;
};
