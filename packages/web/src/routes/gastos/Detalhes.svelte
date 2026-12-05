<script lang="ts">
import StackedBars from '../../components/StackedBars.svelte';
import { eur, eur0, monthName, pct } from '../../lib/format.js';
import type { ExpensesReport } from '../../lib/gastos.js';

let { report }: { report: ExpensesReport } = $props();

const RANGES = [
  { id: 'month' as const, label: 'Mês' },
  { id: '12m' as const, label: '12 meses' },
  { id: 'year' as const, label: 'Ano' },
];
let range = $state<'month' | '12m' | 'year'>('month');
const merchants = $derived(report.merchantsByRange?.[range] ?? report.merchants);
const top = $derived(merchants.rows.reduce((m, r) => Math.max(m, r.amountCents), 1));
const hint = $derived.by(() => {
  const m = monthName(report.month);
  if (!report.merchantsByRange) return `últimos 3 meses até ${m}`;
  if (range === 'month') return m;
  if (range === '12m') return `12 meses até ${m}`;
  return `ano de ${report.month.slice(0, 4)} até ${m}`;
});
</script>

<section class="stack">
  <div class="panel">
    <h2>Maiores comerciantes</h2>
    {#if report.merchantsByRange}
      <div class="chips" role="group" aria-label="Período dos comerciantes">
        {#each RANGES as r (r.id)}<button class="chip" type="button" aria-pressed={range === r.id} onclick={() => (range = r.id)}>{r.label}</button>{/each}
      </div>
    {/if}
    <p class="hint">Período: {hint}.</p>
    {#each merchants.rows as r (r.key)}
      <div class="fc-r"><span title={`${r.name} · ${r.category}`}>{r.name} <span class="mu">· {r.count} compras</span></span><span class="num">{eur(r.amountCents)}</span></div>
      <div class="bar" role="img" aria-label={`${r.name}: ${r.count} compras`}><i style={`width:${((r.amountCents / top) * 100).toFixed(1)}%`}></i></div>
    {:else}
      <p class="mu">Sem gastos no período.</p>
    {/each}
    {#if merchants.rows.length}
      <p class="hint">
        Os {merchants.rows.length} maiores somam {pct(merchants.rows.reduce((s, r) => s + r.share, 0))} do total do período ({eur(merchants.totalCents)}).
      </p>
    {/if}
  </div>

  <div class="panel">
    <h2>Essencial x flexível, mês a mês (€)</h2>
    <StackedBars
      title="Essencial e flexível por mês"
      series={[{ key: 'essential', label: 'Essencial' }, { key: 'flexible', label: 'Flexível' }, { key: 'none', label: 'Sem tipo' }]}
      groups={report.needByMonth.map((m) => ({
        label: m.month.slice(5),
        parts: [
          { key: 'essential', value: Math.round(m.essential / 100) },
          { key: 'flexible', value: Math.round(m.flexible / 100) },
          { key: 'none', value: Math.round(m.none / 100) },
        ],
      }))} />
  </div>

  <div class="panel">
    <h2>Detalhe por rótulo no mês</h2>
    {#each report.labels as c (c.category)}
      <details class="more">
        <summary><span>{c.category}</span> <span class="num">{eur(c.amountCents)}</span></summary>
        {#each c.labels as l (l.label)}
          <div class="fc-r"><span>{l.label || 'Sem rótulo'}</span><span class="num">{eur(l.amountCents)}</span></div>
        {/each}
      </details>
    {:else}
      <p class="mu">Sem gastos neste mês.</p>
    {/each}
    <p class="hint">Total do mês: {eur0(report.labels.reduce((s, c) => s + c.amountCents, 0))} €.</p>
  </div>
</section>
