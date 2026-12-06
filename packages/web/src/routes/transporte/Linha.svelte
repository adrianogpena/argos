<script lang="ts">
import { Core } from '@argos/core/transport';
import { onMount, untrack } from 'svelte';
import type { BusLine, BusSettings } from '../../lib/bus-setup.js';
import { clockOf, delayOf, type Dir, markerLabel, whereText } from '../../lib/linha.js';
import { countRefresh, errorText, fetchStop, StcpError } from '../../lib/stcp.js';

let {
  line,
  settings,
  onsave,
  onedit,
}: { line: BusLine; settings: BusSettings; onsave: () => void; onedit: () => void } = $props();

type Located = ReturnType<typeof Core.locate>[number];
type Passed = NonNullable<ReturnType<typeof Core.locatePassed>>;
interface Live {
  busy: boolean;
  buses: Located[] | null;
  passed: Passed | null;
  obs: Map<number, unknown> | null;
  err: StcpError | null;
  at: number | null;
  requests: number;
  partial: { idx: number } | null;
  meta: { data_source?: string | undefined } | null;
}
const blank = (): Live => ({ busy: false, buses: null, passed: null, obs: null, err: null, at: null, requests: 0, partial: null, meta: null });

const AHEAD = 6;
let live = $state<Live>(blank());
let nextAt = $state(0);
let tick = $state(Date.now());
let openStop = $state<number | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
let runId = 0;

const dirs = $derived((line.dirs ?? []) as Dir[]);
const activeDir = $derived(Number(line.activeDir ?? 0));
const dir = $derived(dirs[activeDir] ?? dirs[0]);
const stops = $derived(dir?.stops ?? []);
const mi = $derived(dir ? stops.findIndex((s) => s.id === dir.myStop) : -1);
const twoDirs = $derived(dirs.length > 1);
const other = $derived(twoDirs ? (dirs[(activeDir + 1) % dirs.length]?.name ?? '') : '');
const color = $derived(Core.normColor(line.color as string) ?? '#F5D24C');

const schedule = (): void => {
  clearTimeout(timer);
  const ms = Math.max(30, settings.interval) * 1000;
  nextAt = Date.now() + ms;
  if (!document.hidden) timer = setTimeout(() => void refresh(), ms);
};

const refresh = async (): Promise<void> => {
  clearTimeout(timer);
  if (!dir || mi < 0) {
    live = blank();
    return;
  }
  const id = ++runId;
  live.busy = true;
  try {
    const { count, maxBack, ghost } = settings;
    const r = await Core.track({
      fetchStop: fetchStop as never,
      stops: stops as never,
      myIdx: mi,
      line: String(line.short),
      count,
      maxBack,
      concurrency: 3,
      ahead: AHEAD,
      ghostMinutes: ghost,
    });
    if (id !== runId) return;
    countRefresh();
    live = {
      busy: false,
      obs: r.obs,
      buses: Core.locate({ obs: r.obs, stops: stops as never, myIdx: mi, count, ghostMinutes: ghost }),
      passed: Core.locatePassed({ obs: r.obs, stops: stops as never, myIdx: mi, ghostMinutes: ghost }),
      err: null,
      at: Date.now(),
      requests: r.requests,
      partial: (r.errors[0] as { idx: number } | undefined) ?? null,
      meta: r.meta,
    };
  } catch (e) {
    if (id !== runId) return;
    live = { ...live, busy: false, err: e instanceof StcpError ? e : new StcpError('parse', e instanceof Error ? e.message : String(e)) };
  }
  schedule();
};

// Qualquer mudança de linha, sentido, minha paragem ou configuração recomeça a leitura.
$effect(() => {
  void [line.key, activeDir, dir?.myStop, settings.count, settings.maxBack, settings.ghost, settings.interval];
  untrack(() => {
    live = blank();
    openStop = null;
    void refresh();
  });
  return () => {
    runId++;
    clearTimeout(timer);
  };
});
onMount(() => {
  const t = setInterval(() => (tick = Date.now()), 1000);
  const vis = (): void => {
    if (document.hidden) return clearTimeout(timer);
    if (!live.at || Date.now() - live.at >= Math.max(30, settings.interval) * 1000) void refresh();
    else schedule();
  };
  document.addEventListener('visibilitychange', vis);
  return () => {
    clearInterval(t);
    document.removeEventListener('visibilitychange', vis);
  };
});

const swap = (): void => {
  if (!twoDirs) return;
  line.activeDir = (activeDir + 1) % dirs.length;
  onsave();
};
const setMine = (i: number): void => {
  if (!dir) return;
  const s = stops[i];
  dir.myStop = s && dir.myStop === s.id ? null : (s?.id ?? null);
  onsave();
};

const shownBuses = $derived((live.buses ?? []).filter((b) => b.state !== 'scheduled' && b.state !== 'unknown'));
const firstEtas = $derived(shownBuses[0]?.etas ?? {});
const lowest = $derived(live.obs ? Math.min(...live.obs.keys()) : null);
const seconds = $derived(Math.max(0, Math.round((nextAt - tick) / 1000)));
const upd = $derived(
  live.busy
    ? 'Atualizando…'
    : live.at
      ? `Atualizado ${new Date(live.at).toTimeString().slice(0, 8)}${document.hidden ? '' : ` · ${seconds}s`}`
      : live.err
        ? 'Não atualizado'
        : '',
);
const source = $derived(live.meta?.data_source && !/real/i.test(live.meta.data_source) ? ` · ${live.meta.data_source}` : '');
const marker = (i: number): { n: number; b: Located }[] =>
  shownBuses.flatMap((b, n) => ((b.state === 'far' ? lowest : b.nextIdx) === i ? [{ n, b }] : []));
</script>

<section class="line-head" style={`--accent:${color}`}>
  <div class="badge" aria-label={`Linha ${line.short}`}>{line.short}</div>
  <div class="dir">
    <div class="lbl">Sentido</div>
    <div class="to">{dir?.name ?? ''}</div>
    <div class="dir-actions">
      <button type="button" class="chip" disabled={!twoDirs} title={twoDirs ? `Mudar para ${other}` : 'Só um sentido carregado'} onclick={swap}>{twoDirs ? `⇅ Para ${other}` : 'Um sentido'}</button>
      <button type="button" class="chip" onclick={onedit}>⋯ Linha</button>
    </div>
  </div>
</section>

{#if mi < 0}
  <section class="panel">
    <p class="mu empty-line">Toque numa paragem abaixo e escolha <b>Definir como minha paragem</b>. O app passa a acompanhar {settings.count === 1 ? 'o próximo ônibus' : `os próximos ${settings.count} ônibus`} que chegam a ela.</p>
  </section>
{:else}
  <section class="panel" aria-live="polite">
    <div class="panel-head"><span class="k">Minha paragem</span> <strong>{stops[mi]?.name}</strong> <span class="mu">{stops[mi]?.code}</span> <span class="pill">Ao vivo</span></div>
    {#if live.err}
      {@const e = errorText(live.err)}
      <div class="msg bad" role="alert"><strong>{e.title}</strong> {e.text}
        <div class="acts-row"><button type="button" class="btn ghost" onclick={() => refresh()}>Tentar de novo</button></div>
      </div>
    {/if}
    {#if live.buses}
      {#if !live.buses.length}<p class="mu empty-line">Nenhum {line.short} previsto aqui na próxima hora.</p>{/if}
      {#each live.buses as b, n (b.tripId ?? n)}
        {@const w = whereText(b, stops, settings.maxBack)}
        {@const d = delayOf(b)}
        <div class={`bus${b.state === 'scheduled' ? ' muted' : ''}`}>
          <div class="min">{b.minutes}<small>min</small></div>
          <div>
            <div class="where">{w[0]}</div>
            <div class="sub">{w[1]}{b.headsign ? `${w[1] ? ' · ' : ''}para ${b.headsign}` : ''}</div>
          </div>
          <div class="right">
            {#if b.state === 'scheduled'}<span class="pill">horário</span>{:else if d}<span class={`pill ${d.tone}`}>{d.text}</span>{/if}
            <div class="clock">{clockOf(b)}</div>
          </div>
        </div>
      {/each}
      {#if live.passed}
        {@const p = live.passed}
        {@const d = delayOf(p)}
        <div class="bus muted">
          <div class="min">+{p.stopsPast}<small>{p.stopsPast === 1 ? 'paragem' : 'paragens'}</small></div>
          <div>
            <div class="where">Já passou</div>
            <div class="sub">{p.nextMinutes > 0 ? `chega em ${p.nextName} em ${p.nextMinutes} min` : `em ${p.nextName} agora`}{p.headsign ? ` · para ${p.headsign}` : ''}</div>
          </div>
          <div class="right">{#if d}<span class={`pill ${d.tone}`}>{d.text}</span>{/if}</div>
        </div>
      {/if}
      {#if live.partial}
        <p class="mu empty-line">Não foi possível verificar {stops[live.partial.idx]?.name}; as posições antes dela são incertas.</p>
      {/if}
    {:else if !live.err}
      <p class="mu empty-line">Carregando chegadas…</p>
    {/if}
    <div class="acts-row">
      <span class="mu" title={`${live.requests ? `${live.requests} requisições na última atualização` : ''}${source}`}>{upd}</span>
      <button type="button" class="btn ghost" disabled={live.busy} onclick={() => refresh()}>Atualizar</button>
    </div>
  </section>
{/if}

<div class="sec-title"><h2 class="lab">{stops.length} paragens</h2> <span class="mu">{shownBuses.length ? 'minutos até o próximo ônibus chegar' : ''}</span></div>
<ol class="tl">
  {#each stops as s, i (s.id)}
    {#each marker(i) as m (m.n)}
      <li class="marker"><div>🚌 <strong>{m.n === 0 ? 'Próximo' : m.n === 1 ? '2º' : '3º'}</strong> {m.b.minutes} min</div> <span class="mu">{markerLabel(m.b)}</span></li>
    {/each}
    {#if live.passed && live.passed.nextIdx === i}
      <li class="marker passed"><div>🚌 <strong>Passou</strong></div> <span class="mu">{live.passed.stopsPast} {live.passed.stopsPast === 1 ? 'paragem' : 'paragens'} atrás</span></li>
    {/if}
    <li class={`stop${i === mi ? ' mine' : ''}${mi >= 0 && i > mi ? ' beyond' : ''}`}>
      <button type="button" class="stop-btn" aria-expanded={openStop === i} aria-label={`${s.name} ${s.code}${i === mi ? ', minha paragem' : ''}`} onclick={() => (openStop = openStop === i ? null : i)}>
        <span class="nm">{s.name}{#if i === mi} <span class="pill">MINHA PARAGEM</span>{/if}</span>
        <span class="mu code">{s.code}</span>
      </button>
      {#if mi >= 0 && i <= mi && firstEtas[i] !== undefined}<span class="eta" aria-label={`o próximo ônibus chega em ${firstEtas[i]} minutos`}>{firstEtas[i]}<small>min</small></span>{/if}
      {#if openStop === i}
        <div class="set-row"><button type="button" class="chip" onclick={() => setMine(i)}>{i === mi ? 'Limpar minha paragem' : 'Definir como minha paragem'}</button></div>
      {/if}
    </li>
  {/each}
</ol>
