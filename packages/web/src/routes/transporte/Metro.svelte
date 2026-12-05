<script lang="ts">
import {
  departures,
  destinationsFrom,
  type Departure,
  type Destination,
  type MetroNet,
  type Station,
  stationList,
} from '@argos/core/transport';
import { onMount } from 'svelte';
import { dayLabel, feedDate, feedDaysLeft, feedExpired, FEED_WARN_DAYS, hm, inkFor, loadPick, savePick } from '../../lib/transporte.js';

const STEP = 10;
let { favorites = [], onfavorites }: { favorites?: string[]; onfavorites?: (ids: string[]) => void } = $props();

let net = $state<MetroNet | null>(null);
let stations = $state<Station[]>([]);
let sel = $state<string | null>(null);
let dest = $state<string | null>(null);
let limit = $state(STEP);
let busy = $state(false);
let err = $state('');
let at = $state<number | null>(null);
let now = $state(Date.now());
let focusSelect = false;

const load = async (reload = false): Promise<void> => {
  if (busy) return;
  busy = true;
  err = '';
  try {
    const r = await fetch('/gtfs/metro/net.json', { cache: reload ? 'reload' : 'default' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    net = (await r.json()) as MetroNet;
    stations = stationList(net);
    at = Date.now();
    now = at;
  } catch (e) {
    err = e instanceof Error ? e.message : String(e);
  }
  busy = false;
};

onMount(() => {
  void loadPick().then((p) => {
    sel = p.station;
    dest = p.dest;
  });
  void load();
  const t = setInterval(() => {
    if (net && !document.hidden && !focusSelect) now = Date.now();
  }, 30000);
  return () => clearInterval(t);
});

$effect(() => {
  if (net && sel && !net.stops[sel]) sel = null;
});
const dests = $derived<Destination[]>(net && sel ? destinationsFrom(net, sel) : []);
$effect(() => {
  if (net && dest && !dests.some((d) => d.id === dest)) dest = null;
});
const rows = $derived<Departure[]>(net && sel ? departures(net, sel, now, { dest, limit }) : []);
const name = (id: string | null): string => (id && net?.stops[id]?.[0]) || '';
const end = $derived(net?.feed?.end);
const expired = $derived(feedExpired(end, now));
const left = $derived(feedDaysLeft(end, now));
const soon = $derived(!expired && left != null && left <= FEED_WARN_DAYS);

const choose = (s: string | null, d: string | null): void => {
  sel = s;
  dest = d;
  limit = STEP;
  void savePick({ station: s, dest: d });
};
const favIds = $derived(favorites.filter((id) => net?.stops[id]));
const isFav = $derived(!!sel && favIds.includes(sel));
const toggleFav = (): void => {
  if (!sel) return;
  onfavorites?.(isFav ? favorites.filter((x) => x !== sel) : [...favorites, sel]);
};
const group = <T extends { id: string }>(list: T[]): { top: T[]; rest: T[] } => ({
  top: favIds.map((id) => list.find((x) => x.id === id)).filter((x): x is T => !!x),
  rest: list.filter((x) => !favIds.includes(x.id)),
});
const sg = $derived(group(stations));
const dg = $derived(group(dests));
const sep = (i: number): string | null => {
  const day = dayLabel((rows[i] as Departure).depAt, now);
  return i === 0 || day !== dayLabel((rows[i - 1] as Departure).depAt, now) ? day || 'Hoje' : null;
};
</script>

<section class="line-head">
  <div class="badge" aria-hidden="true">M</div>
  <div>
    <div class="lbl">Metro do Porto <span class="tag">Horário</span></div>
    <div class="to">{dest ? 'Metros da estação até o destino' : 'Próximos metros da estação'}</div>
  </div>
</section>

<section class="panel sched" aria-live="polite">
  {#if err}
    <div class="msg bad" role="alert">
      <strong>Não consegui carregar os horários do Metro</strong> {err}
      <div class="acts-row"><button type="button" class="btn ghost" onclick={() => load(true)}>Tentar de novo</button></div>
    </div>
  {/if}
  {#if expired && end}
    <div class="msg bad" role="alert"><strong>Horário do Metro vencido</strong> O feed vale até {feedDate(end)}.</div>
  {:else if soon && end}
    <div class="msg" role="status"><strong>Horário do Metro perto de vencer</strong> O feed vale até {feedDate(end)} ({left} {left === 1 ? 'dia' : 'dias'}).</div>
  {/if}

  <label class="field"><span>Estação</span>
    <select
      aria-label="Estação"
      value={sel ?? ''}
      disabled={!net}
      onfocus={() => (focusSelect = true)}
      onblur={() => (focusSelect = false)}
      onchange={(e) => e.currentTarget.value && choose(e.currentTarget.value, null)}>
      {#if !net}<option value="">Carregando…</option>{:else if !sel}<option value="">—</option>{/if}
      {#if sg.top.length}
        <optgroup label="Favoritas">{#each sg.top as s (s.id)}<option value={s.id}>{s.name}</option>{/each}</optgroup>
        <optgroup label="Todas">{#each sg.rest as s (s.id)}<option value={s.id}>{s.name}</option>{/each}</optgroup>
      {:else}
        {#each sg.rest as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
      {/if}
    </select>
  </label>
  {#if sel}
    <button type="button" class="chip" aria-pressed={isFav} onclick={toggleFav}>{isFav ? '★ Favorita' : '☆ Favoritar'}</button>
  {/if}
  <label class="field"><span>Destino</span>
    <select
      aria-label="Destino"
      value={dest ?? ''}
      disabled={!sel}
      onfocus={() => (focusSelect = true)}
      onblur={() => (focusSelect = false)}
      onchange={(e) => choose(sel, e.currentTarget.value || null)}>
      <option value="">Qualquer destino</option>
      {#if dg.top.length}
        <optgroup label="Favoritas">{#each dg.top as s (s.id)}<option value={s.id} title={`Linha ${s.routes.join(', ')}`}>{s.name}</option>{/each}</optgroup>
        <optgroup label="Outros destinos">{#each dg.rest as s (s.id)}<option value={s.id} title={`Linha ${s.routes.join(', ')}`}>{s.name}</option>{/each}</optgroup>
      {:else}
        {#each dg.rest as s (s.id)}<option value={s.id} title={`Linha ${s.routes.join(', ')}`}>{s.name}</option>{/each}
      {/if}
    </select>
  </label>

  {#if net && sel}
    {#if !rows.length}<p class="mu empty-line">Nenhuma partida{dest ? ' para este destino' : ''} nos próximos dias.</p>{/if}
    {#each rows as o, i (o.tripId + o.date)}
      {@const m = Math.round((o.depAt - now) / 60000)}
      {@const day = sep(i)}
      {#if day}<h2 class="lab day-sep">{day}</h2>{/if}
      <div class="bus">
        <div class="min">{#if m < 60}{Math.max(0, m)}<small>min</small>{:else}<span class="at">{hm(o.depAt)}</span>{/if}</div>
        <div>
          <div class="where"><span class="lnum" style={`background:#${o.color};color:${inkFor(o.color)}`}>{o.line}</span> para {o.headsign}</div>
          <div class="sub">sai às {hm(o.depAt)} · próxima: {o.nextName}</div>
        </div>
        {#if o.arrAt != null}
          <div class="right"><div class="clock">{name(dest)} {hm(o.arrAt)} <small>{o.rideMin} min · {o.stops} {o.stops === 1 ? 'parada' : 'paradas'}</small></div></div>
        {/if}
      </div>
    {/each}
    {#if rows.length >= limit}
      <div class="acts-row"><button type="button" class="btn ghost" onclick={() => (limit += STEP)}>Mostrar mais {STEP}</button></div>
    {/if}
  {:else if !err}
    <p class="mu empty-line">{busy ? 'Carregando horários…' : net ? 'Escolha uma estação.' : ''}</p>
  {/if}

  <div class="acts-row">
    <span class="mu">{at ? `Atualizado às ${hm(now)}` : ''}</span>
    <button type="button" class="btn ghost" onclick={() => load(true)}>Atualizar</button>
  </div>
</section>

<details class="legend">
  <summary>Sobre estes horários</summary>
  Horários do Metro do Porto (GTFS público{end ? `, válido até ${feedDate(end)}` : ''}). Cada estação é uma só parada, então o
  sentido vem do destino final da composição e da próxima estação. Com um destino escolhido, só aparecem os metros que passam
  nele depois da estação, sem baldeação. Sem posição nem atraso em tempo real.
</details>
