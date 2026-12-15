<script lang="ts">
import { eur, eur0 } from '../lib/format.js';
import { niceMax } from '../lib/scale.js';
import { hideTip, showTip } from '../lib/tip.svelte.js';
import ChartTable from './ChartTable.svelte';

// Gasto acumulado do mês (linha cheia), mês anterior e média de 3 meses (cinza), projeção até o fim (tracejada).
let {
  current,
  previous,
  average,
  projectedCents,
  title,
}: { current: number[]; previous: number[]; average: number[]; projectedCents: number; title: string } = $props();

const W = 640;
const H = 220;
const PAD = { t: 18, b: 28, l: 12, r: 56 };
const dim = $derived(Math.max(average.length, previous.length, current.length, 2));
const top = $derived(niceMax(Math.max(0, projectedCents, ...current, ...previous, ...average) / 100));
const x = (d: number) => PAD.l + ((d - 1) * (W - PAD.l - PAD.r)) / Math.max(1, dim - 1);
const y = (cents: number) => H - PAD.b - ((H - PAD.t - PAD.b) * Math.max(0, cents / 100)) / top;
const line = (v: number[]) => v.map((c, i) => `${i ? 'L' : 'M'}${x(i + 1).toFixed(1)} ${y(c).toFixed(1)}`).join(' ');
const last = $derived(current.length);
const lastValue = $derived(current[last - 1] ?? 0);
const proj = $derived(
  last ? `M${x(last).toFixed(1)} ${y(lastValue).toFixed(1)} L${x(dim).toFixed(1)} ${y(projectedCents).toFixed(1)}` : '',
);
const at = (v: number[], d: number) => v[Math.min(d, v.length) - 1];
const text = (d: number) => {
  const c = at(current, d);
  const parts = [`dia ${d}`];
  if (c !== undefined && d <= last) parts.push(`este mês ${eur(c)}`);
  const p = at(previous, d);
  if (p !== undefined) parts.push(`mês anterior ${eur(p)}`);
  const a = at(average, d);
  if (a !== undefined) parts.push(`média ${eur(a)}`);
  if (d === dim) parts.push(`previsão ${eur(projectedCents)}`);
  return parts.join(' · ');
};
const days = $derived(Array.from({ length: dim }, (_, i) => i + 1));
let cols: SVGGElement[] = $state([]);
const move = (e: KeyboardEvent, i: number) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const t = cols[i];
    if (t) showTip(text(i + 1), t);
    return;
  }
  const n =
    e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? dim - 1 : -1;
  if (n < 0) return;
  e.preventDefault();
  cols[Math.max(0, Math.min(dim - 1, n))]?.focus();
};
</script>

<div class="chart-scroll">
  <svg class="chart linechart" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={title}>
    <title>{title}</title>
    <line class="lc-grid" x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} />
    <path class="cc-avg" d={line(average)} />
    <path class="cc-prev" d={line(previous)} />
    <path class="cc-proj" d={proj} />
    <path class="lc-line" d={line(current)} />
    {#if last}<circle class="lc-dot" cx={x(last)} cy={y(lastValue)} r="4" />{/if}
    <text class="lc-label" x={x(dim) + 6} y={y(projectedCents) + 4}>{eur0(projectedCents)}</text>
    <text class="lc-label" x={PAD.l} y={H - 8}>dia 1</text>
    <text class="lc-label" x={x(dim)} y={H - 8} text-anchor="middle">{dim}</text>
    {#each days as d, i (d)}
      <g
        bind:this={cols[i]}
        class="mb"
        tabindex={i === 0 ? 0 : -1}
        role="button"
        aria-label={text(d)}
        onkeydown={(e) => move(e, i)}
        onclick={(e) => showTip(text(d), e.currentTarget)}
        onfocus={(e) => showTip(text(d), e.currentTarget)}
        onblur={hideTip}
        onmouseenter={(e) => showTip(text(d), e.currentTarget, e)}
        onmouseleave={hideTip}>
        <rect class="hit" x={x(d) - (W - PAD.l - PAD.r) / (2 * Math.max(1, dim - 1))} y={PAD.t} width={(W - PAD.l - PAD.r) / Math.max(1, dim - 1)} height={H - PAD.t - PAD.b} />
      </g>
    {/each}
  </svg>
</div>
<p class="leg-line"><span class="k-cur">Este mês</span> · <span class="k-prev">Mês anterior</span> · <span class="k-avg">Média de 3 meses</span> · <span class="k-proj">Previsão</span></p>
<ChartTable
  caption={title}
  head={['Dia', 'Este mês', 'Mês anterior', 'Média 3 meses']}
  rows={days.map((d) => [String(d), d <= last ? eur(at(current, d) ?? 0) : '—', eur(at(previous, d) ?? 0), eur(at(average, d) ?? 0)])} />
