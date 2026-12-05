<script lang="ts">
import { METRICS, type Metric } from '@argos/core/health';
import EmptyState from '../../components/EmptyState.svelte';
import Tiles from '../../components/Tiles.svelte';
import TrendChart from '../../components/TrendChart.svelte';
import { dateBR } from '../../lib/format.js';
import { readonly } from '../../lib/session.svelte.js';
import { fmtMetric, type MeasureItem, type MemberItem, measureSeries, measureTiles, withUnit } from '../../lib/saude.js';

let {
  member,
  measures,
  today,
  onedit,
  ondelete,
}: {
  member: MemberItem;
  measures: MeasureItem[];
  today: string;
  onedit: (x: MeasureItem) => void;
  ondelete: (x: MeasureItem) => void;
} = $props();

let metric = $state<Metric>('weight');
const s = $derived(measureSeries(measures, member.id, metric));
const tiles = $derived(measureTiles(member, measures, today));
const METRIC_LIST = Object.entries(METRICS) as [Metric, (typeof METRICS)[Metric]][];
</script>

<div class="stack">
  <Tiles items={tiles} />
  <div class="panel">
    <h2>{METRICS[metric].label} ({METRICS[metric].unit})</h2>
    <div class="seg" role="group" aria-label="Medida">
      {#each METRIC_LIST as [k, m] (k)}
        <button type="button" aria-pressed={metric === k} onclick={() => (metric = k)}>{m.label}</button>
      {/each}
    </div>
    {#if s.length}
      <TrendChart
        title={`${METRICS[metric].label} ao longo do tempo`}
        points={s.map((p) => ({ date: p.date, value: p.value, text: withUnit(p.value, metric) }))}
        fmt={(v) => v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 ? 1 : 0 })} />
    {:else}
      <EmptyState title={`Sem registros de ${METRICS[metric].label.toLowerCase()}.`} />
    {/if}
  </div>
  <div class="panel">
    <h2>Registros</h2>
    <ul class="list">
      {#each [...s].reverse() as x (x.id)}
        <li>
          <div class="main"><span class="num">{withUnit(x.value, metric)}</span><div class="sub">{dateBR(x.date)}</div></div>
          {#if !readonly()}
            <div class="acts">
              <button type="button" onclick={() => onedit(x)}>Editar</button>
              <button type="button" class="del" onclick={() => ondelete(x)}>Apagar</button>
            </div>
          {/if}
        </li>
      {:else}
        <li class="mu">Nenhum registro.</li>
      {/each}
    </ul>
  </div>
</div>
