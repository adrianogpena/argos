<script lang="ts">
import { hideTip, showTip } from '../lib/tip.svelte.js';
import ChartTable from './ChartTable.svelte';

interface Pt {
  date: string;
  value: number;
  text: string;
}
let {
  points,
  title,
  fmt,
  low,
  high,
}: { points: Pt[]; title: string; fmt: (v: number) => string; low?: number | undefined; high?: number | undefined } =
  $props();

const W = 560;
const H = 200;
const P = { l: 44, r: 16, t: 22, b: 28 };
const day = (d: string): number => Date.parse(`${d}T00:00:00Z`) / 864e5;
const mon = (d: string): string => `${d.slice(5, 7)}/${d.slice(2, 4)}`;
const dateBR = (d: string): string => d.split('-').reverse().join('/');

const x0 = $derived(day(points[0]?.date ?? '1970-01-01'));
const x1 = $derived(Math.max(day(points[points.length - 1]?.date ?? '1970-01-01'), x0 + 1));
const lo = $derived(Math.min(...points.map((p) => p.value)));
const hi = $derived(Math.max(...points.map((p) => p.value)));
const pad = $derived((hi - lo) * 0.15 || hi * 0.1 || 1);
const vmin = $derived(Math.max(0, lo - pad));
const vmax = $derived(hi + pad);
const X = (d: string): number => P.l + ((day(d) - x0) / (x1 - x0)) * (W - P.l - P.r);
const Y = (v: number): number => P.t + (H - P.t - P.b) * (1 - (v - vmin) / (vmax - vmin));
const ticks = $derived([vmin, (vmin + vmax) / 2, vmax]);
const last = $derived(points[points.length - 1]);
const bandTop = $derived(Y(Math.min(high ?? vmax, vmax)));
const bandBottom = $derived(Y(Math.max(low ?? vmin, vmin)));
const line = $derived(points.map((p) => `${X(p.date).toFixed(1)},${Y(p.value).toFixed(1)}`).join(' '));
const tipOf = (p: Pt): string => `${dateBR(p.date)}: ${p.text}`;
</script>

{#if last}
  <div class="chart-scroll">
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${title}: ${points.length} registro(s), último ${last.text}`}>
      {#if low != null || high != null}
        <rect class="band" x={P.l} width={W - P.l - P.r} y={bandTop} height={Math.max(0, bandBottom - bandTop)}><title>Faixa de referência</title></rect>
      {/if}
      {#each ticks as t (t)}
        <line class="grid" x1={P.l} x2={W - P.r} y1={Y(t)} y2={Y(t)} />
        <text x={P.l - 6} y={Y(t) + 3} text-anchor="end">{fmt(t)}</text>
      {/each}
      <text x={P.l} y={H - 6}>{mon(points[0]?.date ?? '')}</text>
      <text x={W - P.r} y={H - 6} text-anchor="end">{mon(last.date)}</text>
      {#if points.length > 1}<polyline class="lc-line" points={line} />{/if}
      {#each points as p (p.date)}
        <circle class="lc-dot" r="4" cx={X(p.date)} cy={Y(p.value)} />
      {/each}
      {#each points as p, i (p.date)}
        <circle
          class="lc-hit"
          r="23"
          cx={X(p.date)}
          cy={Y(p.value)}
          tabindex={i === points.length - 1 || points.length <= 12 ? 0 : -1}
          role="button"
          aria-label={tipOf(p)}
          onfocus={(e) => showTip(tipOf(p), e.currentTarget)}
          onblur={hideTip}
          onmouseenter={(e) => showTip(tipOf(p), e.currentTarget, e)}
          onmouseleave={hideTip}
          onclick={(e) => showTip(tipOf(p), e.currentTarget)}
          onkeydown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              showTip(tipOf(p), e.currentTarget);
            }
          }} />
      {/each}
      <text class="lc-label" x={Math.min(X(last.date), W - P.r)} y={Y(last.value) - 9} text-anchor="end">{fmt(last.value)}</text>
    </svg>
  </div>
  <ChartTable caption={title} head={['Data', 'Valor']} rows={points.map((p) => [dateBR(p.date), p.text])} />
{/if}
