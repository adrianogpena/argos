<script lang="ts">
import { KIND_LABEL } from '@argos/core/car';
import BarChart from '../../components/BarChart.svelte';
import EmptyState from '../../components/EmptyState.svelte';
import Gauge from '../../components/Gauge.svelte';
import Pill from '../../components/Pill.svelte';
import Tiles from '../../components/Tiles.svelte';
import { type CarView, REMINDER_LABEL, reminderText, type TollItem, tollSummary } from '../../lib/carro.js';
import type { ApiPrice, Favorite } from '../../lib/diesel.js';
import { dateBR, eur, km } from '../../lib/format.js';
import Diesel from './Diesel.svelte';

let {
  view,
  tolls,
  favorite,
  favRev,
  prices,
  onchanged,
}: {
  view: CarView;
  tolls: TollItem[];
  favorite: Favorite | null;
  favRev: number;
  prices: ApiPrice[];
  onchanged: () => void;
} = $props();

const MON = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthLabel = (m: string): string => `${MON[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
const TOLL_PARTS = [
  ['toll', 'portagem'],
  ['parking', 'parque'],
  ['street', 'rua'],
  ['fee', 'anuidade'],
] as const;

const sum = $derived(tollSummary(tolls));
</script>

<div class="stack">
  {#if view.reminders.length}
    <div class="panel">
      <h2 class="lab">Lembretes</h2>
      <ul class="list">
        {#each view.reminders as r (r.kind)}
          <li>
            <div class="main">{r.kind}<div class="sub">{reminderText(r)}</div></div>
            <Pill tone={r.state === 'ok' ? '' : r.state}>{REMINDER_LABEL[r.state]}</Pill>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  <div class={`hero-tank${view.tank ? ' with-tank' : ''}`}>
    {#if view.tank}
      <div class="panel tank">
        <h2 class="lab">Tanque em {dateBR(view.tank.date).slice(0, 5)}</h2>
        <Gauge
          cyan
          fraction={view.tank.pct / 100}
          text={`≈ ${view.tank.liters ?? 0} l`}
          label={`Tanque em ${Math.round(view.tank.pct)}%, cerca de ${view.tank.liters ?? 0} litros`} />
        <div class="mu cap">{Math.round(view.tank.pct)}% do tanque{view.tank.rangeKm != null ? ` · autonomia ${km(view.tank.rangeKm)} km` : ''}</div>
      </div>
    {/if}
    {#if view.tiles.length}
      <Tiles items={view.tiles} />
    {:else}
      <EmptyState title="Sem abastecimentos">Registre o primeiro abastecimento para ver as estatísticas.</EmptyState>
    {/if}
  </div>

  <Diesel {favorite} {favRev} {prices} {onchanged} />

  {#if tolls.length}
    <div class="panel">
      <h2 class="lab">Portagens e estacionamento</h2>
      <ul class="list" aria-label="Por mês">
        {#each sum.months.slice(0, 6) as m (m.month)}
          <li>
            <div class="main">
              <span class="num">{monthLabel(m.month)}</span>
              <div class="sub">{TOLL_PARTS.filter(([k]) => m[k]).map(([k, l]) => `${l} ${eur(m[k])}`).join(' · ')}</div>
            </div>
            <span class="num">{eur(m.totalCents)}</span>
          </li>
        {/each}
      </ul>
      <h2 class="lab">Onde mais gasta</h2>
      <ul class="list" aria-label="Por local">
        {#each sum.places.slice(0, 5) as p (`${p.kind}|${p.place}`)}
          <li>
            <div class="main">{p.place}<div class="sub">{KIND_LABEL[p.kind]} · {p.n}x</div></div>
            <span class="num">{eur(p.totalCents)}</span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  <div class="charts">
    <div class="panel">
      <h2 class="lab">Consumo por abastecimento (km/l)</h2>
      {#if view.consumption.length}
        <BarChart title="Consumo por abastecimento" unit=" km/l" items={view.consumption} />
      {:else}<p class="mu">Precisa de dois abastecimentos com tanque cheio.</p>{/if}
    </div>
    <div class="panel">
      <h2 class="lab">Gasto por mês (€)</h2>
      {#if view.spend.length}
        <BarChart title="Gasto por mês" items={view.spend} />
      {:else}<p class="mu">Sem gastos ainda.</p>{/if}
    </div>
    <div class="panel">
      <h2 class="lab">Km rodados por mês</h2>
      {#if view.km.length}
        <BarChart title="Km rodados por mês" items={view.km} />
      {:else}<p class="mu">Precisa de duas leituras de odômetro em datas diferentes.</p>{/if}
    </div>
  </div>
</div>
