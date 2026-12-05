<script lang="ts">
import { niceMax } from '../lib/scale.js';
import { hideTip, showTip } from '../lib/tip.svelte.js';
import ChartTable from './ChartTable.svelte';

interface Pt {
  label: string;
  value: number;
  text?: string;
}
let { points, title }: { points: Pt[]; title: string } = $props();

const W = 640;
const H = 220;
const PAD = { t: 18, b: 28, l: 12, r: 12 };
const top = $derived(niceMax(Math.max(0, ...points.map((p) => p.value))));
const x = (i: number) =>
  PAD.l + (points.length < 2 ? (W - PAD.l - PAD.r) / 2 : (i * (W - PAD.l - PAD.r)) / (points.length - 1));
const y = (v: number) => H - PAD.b - ((H - PAD.t - PAD.b) * Math.max(0, v)) / top;
const path = $derived(points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' '));
const area = $derived(
  points.length ? `${path} L${x(points.length - 1).toFixed(1)} ${H - PAD.b} L${x(0).toFixed(1)} ${H - PAD.b} Z` : '',
);
let dots: SVGGElement[] = $state([]);
const move = (e: KeyboardEvent, i: number, text: string) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const t = dots[i];
    if (t) showTip(text, t);
    return;
  }
  const n =
    e.key === 'ArrowRight'
      ? i + 1
      : e.key === 'ArrowLeft'
        ? i - 1
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? points.length - 1
            : -1;
  if (n < 0) return;
  e.preventDefault();
  dots[Math.max(0, Math.min(points.length - 1, n))]?.focus();
};
const full = (p: Pt) => `${p.label}: ${p.text ?? p.value}`;
</script>

<div class="chart-scroll">
  <svg class="chart linechart" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={title}>
    <title>{title}</title>
    <line class="lc-grid" x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} />
    {#if points.length}
      <path class="lc-area" d={area} />
      <path class="lc-line" d={path} />
    {/if}
    {#each points as p, i (p.label)}
      <g
        bind:this={dots[i]}
        class="mb"
        tabindex={i === 0 ? 0 : -1}
        role="button"
        aria-label={full(p)}
        onkeydown={(e) => move(e, i, full(p))}
        onclick={(e) => showTip(full(p), e.currentTarget)}
        onfocus={(e) => showTip(full(p), e.currentTarget)}
        onblur={hideTip}
        onmouseenter={(e) => showTip(full(p), e.currentTarget, e)}
        onmouseleave={hideTip}>
        <rect class="hit" x={x(i) - 16} y={PAD.t} width="32" height={H - PAD.t - PAD.b} />
        <circle class="lc-dot" cx={x(i)} cy={y(p.value)} r="4" />
        <text class="lc-label" x={x(i)} y={H - 8} text-anchor="middle">{p.label}</text>
      </g>
    {/each}
  </svg>
</div>
<ChartTable caption={title} head={['Ponto', 'Valor']} rows={points.map((p) => [p.label, String(p.text ?? p.value)])} />
