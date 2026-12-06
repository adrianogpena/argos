<script lang="ts">
import {
  destStops,
  multiDepartures,
  type MultiDay,
  type MultiRow,
  originStops,
  percursoRows,
  savedStops,
  stopLabel,
  type UnirNet,
  type UnirStop,
} from '@argos/core/transport';
import { onMount } from 'svelte';
import { messageFor } from '../../lib/api.js';
import type { BusSetup } from '../../lib/bus-setup.js';
import { kvGet, kvSet } from '../../lib/kv.js';
import { dayLabel, hm, ymd } from '../../lib/transporte.js';
import { loadUnirNet, makeUnir } from '../../lib/unir.js';

const STEP = 10;
const MAXSHOW = 4;
const PICK = 'transporte.unir';
let { setup }: { setup: BusSetup } = $props();

type Row = MultiRow & { arrival?: MultiRow['arrivals'][number] };
let stops = $state<{ id: string; official: string }[] | null>(null);
let routes = $state<string[] | null>(null);
let sel = $state<string | null>(null);
let route = $state<string | null>(null);
let rows = $state<Row[] | null>(null);
let limit = $state(STEP);
let busy = $state(false);
let err = $state('');
let at = $state<number | null>(null);
let open = $state<string[]>([]);

let unir: Awaited<ReturnType<typeof makeUnir>> | null = null;
let net: UnirNet | null = null;
let fetched = new Map<string, Promise<UnirStop>>();
let memos: Record<string, Record<string, Record<string, number>>> = {};
let run = 0;

const ids = $derived(savedStops(setup as never));
const lab = (id: string): string => stopLabel(id, setup.stopNames, stops?.find((s) => s.id === id)?.official);
const dayOf = (k: number): string => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + k);
  return ymd(d);
};
const get = (id: string, date: string): Promise<UnirStop> => {
  const k = `${id}|${date}`;
  let p = fetched.get(k);
  if (!p) {
    p = (unir as NonNullable<typeof unir>).unirStop(id, date).catch((e) => {
      fetched.delete(k);
      throw e;
    });
    fetched.set(k, p);
  }
  return p;
};
const dayFor = async (o: string, places: string[], date: string): Promise<MultiDay> => {
  const [origin, ...dests] = await Promise.all([
    get(o, date),
    ...places.map(async (id) => ({ id, stops: [await get(id, date)] })),
  ]);
  return { date, origin: [origin as UnirStop], dests: dests as { id: string; stops: UnirStop[] }[] };
};

const refresh = async (): Promise<void> => {
  if (busy) return;
  const mine = ++run;
  busy = true;
  err = '';
  try {
    unir ??= await makeUnir(() => setup.stopNames);
    unir.unirPrune();
    const today = ymd(new Date());
    if (!stops) {
      stops = await Promise.all(
        ids.map(async (id) => {
          try {
            return { id, official: (await unir?.unirStop(id, today))?.designa ?? '' };
          } catch {
            return { id, official: '' };
          }
        }),
      );
    }
    net ??= await loadUnirNet();
    if (!routes) {
      const found: string[] = [];
      for (const o of originStops(ids, setup as never)) {
        const places = destStops(ids, setup as never, o);
        const days = [await dayFor(o, places, dayOf(0)), await dayFor(o, places, dayOf(1))];
        const all = multiDepartures(days, net, Date.now(), Number.POSITIVE_INFINITY, {});
        for (const p of places) if (all.some((r) => r.arrivals.some((a) => a.id === p))) found.push(`${o}>${p}`);
      }
      routes = found;
    }
    if (route && !routes.includes(route)) route = null;
    if (!route && !(sel && ids.includes(sel))) sel = ids[0] ?? null;
    const [rf, rt] = route ? route.split('>') : [null, null];
    const o = rf || sel;
    if (o) {
      const places = rt ? [rt] : destStops(ids, setup as never, o);
      const days: MultiDay[] = [];
      const memo = (memos[o] ??= {});
      let all: MultiRow[] = [];
      const pick = (): Row[] => (rt ? percursoRows(all, rt, limit) : all.slice(0, limit));
      for (let k = -1; k < 8; k++) {
        days.push(await dayFor(o, places, dayOf(k)));
        if (k < 0) continue;
        all = multiDepartures(days, net, Date.now(), Number.POSITIVE_INFINITY, { memo });
        if (pick().length >= limit) break;
      }
      if (mine === run) rows = pick();
    }
    at = Date.now();
  } catch (e) {
    err = messageFor(e) === 'Algo deu errado.' && e instanceof Error ? e.message : messageFor(e);
  }
  busy = false;
};

onMount(() => {
  void kvGet<{ sel: string | null; route: string | null }>(PICK).then((p) => {
    sel = p?.sel ?? null;
    route = p?.route ?? null;
    void refresh();
  });
});

const choose = (s: string | null, r: string | null): void => {
  sel = s;
  route = r;
  rows = null;
  limit = STEP;
  void kvSet(PICK, { sel: s, route: r }).catch(() => undefined);
  void refresh();
};
const reload = (): void => {
  stops = null;
  routes = null;
  fetched.clear();
  memos = {};
  void refresh();
};
const toggle = (k: string): void => {
  open = open.includes(k) ? open.filter((x) => x !== k) : [...open, k];
};
const routeMode = $derived(!!route);
const [rf, rt] = $derived(route ? route.split('>') : ([null, null] as const));
const title = $derived(routeMode ? `${lab(rf as string)} > ${lab(rt as string)}` : sel ? lab(sel) : '');
const sepAt = (i: number): string | null => {
  const day = dayLabel((rows?.[i] as Row).depAt);
  return i === 0 || day !== dayLabel((rows?.[i - 1] as Row).depAt) ? day || 'Hoje' : null;
};
</script>

<section class="line-head">
  <div class="badge" aria-hidden="true">U</div>
  <div>
    <div class="lbl">UNIR <span class="tag">Horário</span></div>
    <div class="to">{routeMode ? 'Ônibus do percurso' : 'Todos os ônibus da paragem'}</div>
  </div>
</section>

<section class="panel sched" aria-live="polite">
  <div class="panel-head"><span class="k">{routeMode ? 'Percurso' : 'Paragem'}</span> <strong>{title}</strong></div>
  {#if err}
    <div class="msg bad" role="alert">
      <strong>Não consegui carregar os horários da UNIR</strong> {err}
      <div class="acts-row"><button type="button" class="btn ghost" onclick={refresh}>Tentar de novo</button></div>
    </div>
  {/if}
  <label class="field"><span>Paragem</span>
    <select aria-label="Paragem" value={routeMode ? '' : (sel ?? '')} disabled={!stops} onchange={(e) => e.currentTarget.value && choose(e.currentTarget.value, null)}>
      {#if !stops}<option value="">Carregando…</option>{:else if routeMode}<option value="">—</option>{/if}
      {#each stops ?? [] as x (x.id)}<option value={x.id} title={`${x.official} (${x.id})`}>{lab(x.id)}</option>{/each}
    </select>
  </label>
  <label class="field"><span>Percursos</span>
    <select aria-label="Percursos" value={route ?? ''} disabled={!routes} onchange={(e) => e.currentTarget.value && choose(sel, e.currentTarget.value)}>
      {#if !routeMode}<option value="">—</option>{/if}
      {#each routes ?? [] as r (r)}<option value={r}>{lab(r.split('>')[0] as string)} &gt; {lab(r.split('>')[1] as string)}</option>{/each}
    </select>
  </label>

  {#if rows}
    {#if !rows.length}<p class="mu empty-line">{routeMode ? 'Nenhum ônibus neste percurso' : 'Nenhum ônibus nesta paragem'} nos próximos 7 dias.</p>{/if}
    {#each rows as o, i (`${o.tripId}|${o.fromId}|${o.depAt}`)}
      {@const m = Math.round((o.depAt - Date.now()) / 60000)}
      {@const day = sepAt(i)}
      {@const rk = `${o.tripId}|${o.fromId}|${o.depAt}`}
      {@const all = routeMode && o.arrival ? [o.arrival] : o.arrivals}
      {@const expanded = open.includes(rk)}
      {@const top = [...all].sort((x, y) => (x.arrAt ?? Number.POSITIVE_INFINITY) - (y.arrAt ?? Number.POSITIVE_INFINITY)).slice(0, MAXSHOW)}
      {@const shown = expanded ? all : all.filter((x) => top.includes(x))}
      {#if day}<h2 class="lab day-sep">{day}</h2>{/if}
      <div class={`bus${!routeMode && o.fade ? ' muted' : ''}`}>
        <div class="min">{#if m < 60}{Math.max(0, m)}<small>min</small>{:else}<span class="at">{hm(o.depAt)}</span>{/if}</div>
        <div>
          <div class="where"><span class="lnum">{o.line}</span> para {o.headsign}</div>
          <div class="sub">sai às {hm(o.depAt)}{!routeMode && o.fade === 'none' ? ' · não chega a nenhum lugar salvo' : ''}</div>
        </div>
        {#if shown.length}
          <div class="right">
            {#each shown as a (a.id)}
              <div class="clock dest"><span class="dn">{lab(a.id)}</span> <span class="dt">{#if a.arrAt == null}<small>fim da linha</small>{:else}{a.mode !== 'direct' ? '≈' : ''}{hm(a.arrAt)} <small>{a.rideMin} min</small>{/if}</span></div>
            {/each}
            {#if all.length > MAXSHOW}
              <button type="button" class="chip" aria-expanded={expanded} onclick={() => toggle(rk)}>{expanded ? 'menos' : `+${all.length - MAXSHOW}`}</button>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
    {#if rows.length}
      <div class="acts-row"><button type="button" class="btn ghost" onclick={() => { limit += STEP; void refresh(); }}>Mostrar mais {STEP}</button></div>
    {/if}
  {:else if !err}
    <p class="mu empty-line">{ids.length || busy ? 'Carregando horários…' : 'Nenhuma paragem UNIR salva ainda.'}</p>
  {/if}

  <div class="acts-row">
    <span class="mu">{at ? `Atualizado às ${hm(at)}` : ''}</span>
    <button type="button" class="btn ghost" onclick={reload}>Atualizar</button>
  </div>
</section>

<details class="legend">
  <summary>Sobre estes horários</summary>
  Escolha uma paragem <b>ou</b> um percurso (um limpa o outro). Paragem: todos os ônibus que a UNIR lista ali (paragens.amp.pt),
  de qualquer linha e destino, com a chegada estimada nos lugares salvos a que cada um leva (até 4, os mais próximos; "+N"
  mostra o resto); quem não chega a nenhum lugar salvo fica esmaecido. Percurso (origem &gt; destino): só os ônibus que vão da
  origem ao destino. Cada lado da rua é uma paragem. Direto = o mesmo ônibus passa nas duas; ≈ = o ônibus segue até o fim da
  linha e recomeça no outro sentido (espera de até 25 min). Só aparece o sentido mais longo do círculo quando chega antes do
  próximo do sentido curto; viagens acima de 90 min não contam. A última paragem de uma linha só lista partidas. Sem posição
  nem atraso em tempo real.
</details>
