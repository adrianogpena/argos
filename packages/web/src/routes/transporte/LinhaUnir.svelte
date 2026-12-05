<script lang="ts">
import type { UnirNextRow } from '@argos/core/transport';
import { onMount, untrack } from 'svelte';
import { messageFor } from '../../lib/api.js';
import type { BusLine, BusSetup } from '../../lib/bus-setup.js';
import { dayLabel, hm } from '../../lib/transporte.js';
import { makeUnir } from '../../lib/unir.js';

let {
  line,
  setup,
  interval,
  onsave,
  onremove,
}: { line: BusLine; setup: BusSetup; interval: number; onsave: () => void; onremove: () => void } = $props();

let rows = $state<UnirNextRow[] | null>(null);
let err = $state('');
let busy = $state(false);
let at = $state<number | null>(null);
let run = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let unir: Awaited<ReturnType<typeof makeUnir>> | null = null;
let naming = $state<string | null>(null);
let nameInput = $state('');

const refresh = async (): Promise<void> => {
  clearTimeout(timer);
  const id = ++run;
  busy = true;
  try {
    unir ??= await makeUnir(() => setup.stopNames);
    const next = await unir.unirUpcoming(line as never);
    if (id !== run) return;
    rows = next;
    err = '';
    at = Date.now();
  } catch (e) {
    if (id !== run) return;
    err = e instanceof Error && !('kind' in e) ? e.message : messageFor(e);
  }
  busy = false;
  if (!document.hidden) timer = setTimeout(() => void refresh(), Math.max(30, interval) * 1000);
};
$effect(() => {
  void line.key;
  untrack(() => {
    rows = null;
    void refresh();
  });
  return () => {
    run++;
    clearTimeout(timer);
  };
});
onMount(() => {
  const vis = (): void => (document.hidden ? clearTimeout(timer) : void refresh());
  document.addEventListener('visibilitychange', vis);
  return () => document.removeEventListener('visibilitychange', vis);
});

const official = $derived.by(() => {
  const o: Record<string, string> = {};
  for (const r of rows ?? []) {
    o[r.from] = r.fromOfficial;
    o[r.to] = r.toOfficial;
  }
  return o;
});
const routes = $derived((line.routes ?? []) as { from: string; to: string[] }[]);
const label = (id: string): string => setup.stopNames[id] || official[id] || id;
const startName = (id: string): void => {
  naming = id;
  nameInput = setup.stopNames[id] ?? '';
};
const saveName = (): void => {
  if (!naming) return;
  const v = nameInput.trim().slice(0, 40);
  const names = { ...setup.stopNames };
  if (v) names[naming] = v;
  else delete names[naming];
  setup.stopNames = names;
  naming = null;
  onsave();
  rows = null;
  void refresh();
};
</script>

<section class="line-head">
  <div class="badge" aria-hidden="true">{line.short}</div>
  <div class="dir">
    <div class="lbl">UNIR <span class="tag">Horário</span></div>
    <div class="to">{line.name}</div>
    <div class="dir-actions"><button type="button" class="chip" onclick={() => window.confirm(`Remover ${line.name}?`) && onremove()}>Remover</button></div>
  </div>
</section>

<section class="panel sched" aria-live="polite">
  <div class="panel-head"><span class="k">Próximos ônibus</span> <strong>{line.target ? `O horário de ${line.arrive} inclui a caminhada` : 'Chegada à paragem'}</strong> <span class="pill">Horário</span></div>
  {#if err}<div class="msg bad" role="alert">{err} <button type="button" class="btn ghost" onclick={() => refresh()}>Tentar de novo</button></div>{/if}
  {#if rows}
    {#if !rows.length}<p class="mu empty-line">Nenhum ônibus no horário nos próximos 7 dias.</p>{/if}
    {#each rows as o (`${o.tripId}|${o.depAt}`)}
      {@const m = Math.round((o.depAt - Date.now()) / 60000)}
      {@const day = dayLabel(o.depAt)}
      <div class={`bus${o.beaten ? ' muted' : ''}`}>
        <div class="min">{#if m < 60}{Math.max(0, m)}<small>min</small>{:else}<span class="at">{hm(o.depAt)}</span>{/if}{#if day}<small class="day">{day}</small>{/if}</div>
        <div>
          <div class="where"><span class="lnum">{o.line}</span> para {o.toName}</div>
          <div class="sub">de {o.fromName} {hm(o.depAt)} · {o.est ? '≈' : ''}{Math.round((o.arrAt - o.depAt) / 60000)} min de viagem{o.walk ? ` + ${o.walk} min a pé` : ''} · ônibus para {o.headsign}</div>
        </div>
        <div class="right">
          {#if o.best}<span class="pill ok">melhor</span>{:else if o.beaten}<span class="pill">o seguinte é mais rápido</span>{/if}
          <div class="clock">{line.arrive || 'lá'} {o.est ? '≈' : ''}{hm(o.doneAt)}</div>
        </div>
      </div>
    {/each}
  {:else if !err}
    <p class="mu empty-line">Carregando horários…</p>
  {/if}
  <div class="acts-row">
    <span class="mu">{at ? `Atualizado às ${hm(at)}` : ''}</span>
    <button type="button" class="btn ghost" disabled={busy} onclick={() => refresh()}>Atualizar</button>
  </div>
</section>

<div class="sec-title"><h2 class="lab">Percursos</h2></div>
<ul class="routes">
  {#each routes as r (r.from)}
    <li>
      <button type="button" class="chip" title={`${official[r.from] ?? ''} (${r.from}). Tocar para dar um apelido`} onclick={() => startName(r.from)}>{label(r.from)}</button>
      →
      {#each r.to as t, i (t)}{i ? ' ou ' : ''}<button type="button" class="chip" title={`${official[t] ?? ''} (${t}). Tocar para dar um apelido`} onclick={() => startName(t)}>{label(t)}</button>{/each}
    </li>
  {/each}
</ul>
{#if naming}
  <form class="panel" onsubmit={(e) => { e.preventDefault(); saveName(); }}>
    <label class="field"><span>Apelido para {official[naming] ? `${official[naming]} (${naming})` : naming}</span>
      <input bind:value={nameInput} maxlength="40" placeholder="vazio = nome oficial da UNIR" /></label>
    <div class="acts-row"><button class="btn" type="submit">Salvar apelido</button><button class="btn ghost" type="button" onclick={() => (naming = null)}>Cancelar</button></div>
  </form>
{/if}
<details class="legend">
  <summary>Sobre estes horários</summary>
  Horários previstos de paragens.amp.pt; a UNIR não publica posições nem atrasos em tempo real. ≈ = chegada estimada pela viagem no
  sentido contrário (a última paragem não lista chegadas). Caminhadas: distância em linha reta + 30% a 80 m/min.
</details>
