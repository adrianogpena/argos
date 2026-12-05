<script lang="ts">
import { niceMax } from '../lib/scale.js';
import { hideTip, showTip } from '../lib/tip.svelte.js';
import ChartTable from './ChartTable.svelte';

interface Part {
  key: string;
  value: number;
}
interface Group {
  label: string;
  parts: Part[];
}
let { groups, series, title }: { groups: Group[]; series: { key: string; label: string }[]; title: string } = $props();

const W = 640;
const H = 220;
const PAD = { t: 18, b: 28, l: 8, r: 8 };
const total = (g: Group) => g.parts.reduce((s, p) => s + Math.max(0, p.value), 0);
const top = $derived(niceMax(Math.max(0, ...groups.map(total))));
const slot = $derived((W - PAD.l - PAD.r) / Math.max(1, groups.length));
const h = (v: number) => ((H - PAD.t - PAD.b) * Math.max(0, v)) / top;
const idx = (k: string) =>
  Math.max(
    0,
    series.findIndex((s) => s.key === k),
  );
const full = (g: Group) =>
  `${g.label}: ${g.parts.map((p) => `${series[idx(p.key)]?.label ?? p.key} ${p.value}`).join(', ')}`;
let els: SVGGElement[] = $state([]);
const move = (e: KeyboardEvent, i: number, text: string) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const t = els[i];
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
            ? groups.length - 1
            : -1;
  if (n < 0) return;
  e.preventDefault();
  els[Math.max(0, Math.min(groups.length - 1, n))]?.focus();
};
const offsets = (g: Group): number[] => {
  let acc = 0;
  return g.parts.map((p) => {
    const o = acc;
    acc += Math.max(0, p.value);
    return o;
  });
};
</script>

<div class="chart-scroll">
  <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={title}>
    <title>{title}</title>
    <line class="grid" x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} />
    {#each groups as g, i (g.label)}
      {@const x = PAD.l + i * slot}
      {@const offs = offsets(g)}
      <g
        bind:this={els[i]}
        class="st"
        tabindex={i === 0 ? 0 : -1}
        role="button"
        aria-label={full(g)}
        onkeydown={(e) => move(e, i, full(g))}
        onclick={(e) => showTip(full(g), e.currentTarget)}
        onfocus={(e) => showTip(full(g), e.currentTarget)}
        onblur={hideTip}
        onmouseenter={(e) => showTip(full(g), e.currentTarget, e)}
        onmouseleave={hideTip}>
        <rect class="hit" {x} y={PAD.t} width={slot} height={H - PAD.t - PAD.b} />
        {#each g.parts as p, j (p.key)}
          <rect class={`s${idx(p.key)}`} x={x + slot * 0.18} y={H - PAD.b - h((offs[j] ?? 0) + p.value)} width={slot * 0.64} height={h(p.value)} />
        {/each}
        <text x={x + slot / 2} y={H - 8} text-anchor="middle">{g.label}</text>
      </g>
    {/each}
  </svg>
</div>
<p class="leg">{#each series as s, i (s.key)}<span><i class={`s${i}`}></i>{s.label}</span>{/each}</p>
<ChartTable caption={title} head={['Grupo', ...series.map((s) => s.label)]} rows={groups.map((g) => [g.label, ...series.map((s) => String(g.parts.find((p) => p.key === s.key)?.value ?? 0))])} />
