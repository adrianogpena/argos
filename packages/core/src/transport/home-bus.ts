// "Próximo ônibus" da home: puro, sem DOM. A rede entra por funções injetadas, então é testável em Node.
// `setup` é o estado guardado no cofre (coleção bus-setup, registro "setup").
import Core, { type Arrival, type BusStop, type UnirNextRow } from './bus-core.js';
import type { UnirLine } from './bus-net.js';

export interface StcpDir {
  name?: string;
  stops?: BusStop[];
  myStop?: string;
}
export interface StcpLine {
  key?: string;
  kind?: 'stcp';
  short: string;
  name?: string;
  example?: boolean;
  dirs?: StcpDir[];
  activeDir?: number;
  [k: string]: unknown;
}
export interface BusSetup {
  lines?: (StcpLine | UnirLine)[];
  unirStops?: string[];
  unirOnlyDest?: string[];
  unirSkip?: string[];
  [k: string]: unknown;
}
export type BusTarget =
  | { kind: 'unir'; line: UnirLine }
  | { kind: 'stcp'; line: StcpLine; dir: StcpDir; stop: BusStop };

export interface BusResult {
  kind: 'unir' | 'stcp';
  label: string;
  empty?: boolean;
  err?: boolean;
  line?: string;
  depAt?: number;
  minutes?: number;
  to?: string;
  doneAt?: number;
  arrive?: string;
  est?: boolean;
  stop?: string;
  minutesList?: number[];
}

/** Linhas que a home acompanha: UNIR (horário) e STCP com parada definida. O exemplo de fábrica fica de fora. */
export function busTargets(setup: BusSetup | null | undefined): BusTarget[] {
  const out: BusTarget[] = [];
  for (const l of setup?.lines || []) {
    if (l.example) continue;
    if (l.kind === 'unir') {
      const u = l as UnirLine;
      if (Array.isArray(u.routes) && u.routes.length) out.push({ kind: 'unir', line: u });
      continue;
    }
    const s = l as StcpLine;
    const d = s.dirs && (s.dirs[s.activeDir ?? 0] || s.dirs[0]);
    const stop = d?.stops?.find((x) => x.id === d.myStop);
    if (d && stop) out.push({ kind: 'stcp', line: s, dir: d, stop });
  }
  return out;
}

/**
 * Uma linha de resultado por alvo. Falha de um não derruba os outros (`err: true`).
 * fetchStcp(stopId) -> resposta /realtime;  unirUpcoming(line) -> Core.unirNext(...).
 */
export async function nextBuses(
  setup: BusSetup | null | undefined,
  {
    fetchStcp,
    unirUpcoming,
  }: {
    fetchStcp: (stopId: string) => Promise<{ arrivals?: Arrival[] } | null | undefined>;
    unirUpcoming: (line: UnirLine) => Promise<UnirNextRow[]>;
  },
  now = Date.now(),
): Promise<BusResult[]> {
  const targets = busTargets(setup);
  const res = await Promise.allSettled(
    targets.map(async (t): Promise<BusResult> => {
      if (t.kind === 'unir') {
        const list = await unirUpcoming(t.line);
        const o = list.find((x) => !x.beaten) || list[0];
        const label = t.line.name || t.line.short || '';
        if (!o) return { kind: 'unir', label, empty: true };
        return {
          kind: 'unir',
          label,
          line: o.line,
          depAt: o.depAt,
          minutes: Math.max(0, Math.round((o.depAt - now) / 60000)),
          to: o.toName,
          doneAt: o.doneAt,
          arrive: t.line.arrive || '',
          est: !!o.est,
        };
      }
      const j = await fetchStcp(t.stop.id);
      const mins = [...Core.lineArrivals(j?.arrivals, t.line.short).values()]
        .map((a) => a._m)
        .sort((a, b) => a - b)
        .slice(0, 2);
      return {
        kind: 'stcp',
        label: `${t.line.short} → ${t.dir.name || ''}`.trim(),
        line: t.line.short,
        stop: t.stop.name || t.stop.code || '',
        minutesList: mins,
        empty: !mins.length,
      };
    }),
  );
  return res.map((r, i) => {
    if (r.status === 'fulfilled') return r.value;
    const t = targets[i] as BusTarget;
    return { kind: t.kind, label: t.line.name || t.line.short || '', err: true };
  });
}
