<script lang="ts">
import StackedBars from '../../components/StackedBars.svelte';
import { eur, eur0, monthName, pct } from '../../lib/format.js';
import type { ExpensesReport } from '../../lib/gastos.js';

let { report }: { report: ExpensesReport } = $props();

const top = $derived(report.merchants.rows.reduce((m, r) => Math.max(m, r.amountCents), 1));
</script>

<section class="stack">
  <div class="panel">
    <h2>Maiores comerciantes</h2>
    <p class="hint">Últimos 3 meses até {monthName(report.month)}.</p>
    {#each report.merchants.rows as r (r.key)}
      <div class="fc-r"><span title={`${r.name} · ${r.category}`}>{r.name} <span class="mu">· {r.count} compras</span></span><span class="num">{eur(r.amountCents)}</span></div>
      <div class="bar" role="img" aria-label={`${r.name}: ${r.count} compras`}><i style={`width:${((r.amountCents / top) * 100).toFixed(1)}%`}></i></div>
    {:else}
      <p class="mu">Sem gastos no período.</p>
    {/each}
    {#if report.merchants.rows.length}
      <p class="hint">
        Os {report.merchants.rows.length} maiores somam {pct(report.merchants.rows.reduce((s, r) => s + r.share, 0))} do total do período ({eur(report.merchants.totalCents)}).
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
