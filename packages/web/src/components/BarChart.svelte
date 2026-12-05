<script lang="ts">
import { niceMax } from '../lib/scale.js';
import { hideTip, showTip } from '../lib/tip.svelte.js';
import ChartTable from './ChartTable.svelte';

interface Bar {
  id?: string;
  label: string;
  value: number;
  text?: string;
}
let {
  items,
  title,
  unit = '',
  selected,
  onpick,
}: { items: Bar[]; title: string; unit?: string; selected?: string; onpick?: (id: string) => void } = $props();

const W = 640;
const H = 220;
const PAD = { t: 22, b: 28, l: 8, r: 8 };
const top = $derived(niceMax(Math.max(0, ...items.map((i) => i.value))));
const slot = $derived((W - PAD.l - PAD.r) / Math.max(1, items.length));
const bh = (v: number) => ((H - PAD.t - PAD.b) * Math.max(0, v)) / top;
let groups: SVGGElement[] = $state([]);
const move = (e: KeyboardEvent, i: number, text: string) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const t = groups[i];
    if (t) showTip(text, t);
    const b = items[i];
    if (b && onpick) onpick(b.id ?? b.label);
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
            ? items.length - 1
            : -1;
  if (n < 0) return;
  e.preventDefault();
  groups[Math.max(0, Math.min(items.length - 1, n))]?.focus();
};
const full = (b: Bar) => `${b.label}: ${b.text ?? b.value}${unit}`;
</script>

<div class="chart-scroll">
  <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={title}>
    <title>{title}</title>
    <line class="grid" x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} />
    {#each items as b, i (b.label)}
      {@const x = PAD.l + i * slot}
      <g
        bind:this={groups[i]}
        class={`mb${selected !== undefined && (b.id ?? b.label) === selected ? ' sel' : ''}`}
        aria-pressed={onpick && selected !== undefined ? (b.id ?? b.label) === selected : undefined}
        tabindex={i === 0 ? 0 : -1}
        role="button"
        aria-label={full(b)}
        onkeydown={(e) => move(e, i, full(b))}
        onclick={(e) => {
          showTip(full(b), e.currentTarget);
          onpick?.(b.id ?? b.label);
        }}
        onfocus={(e) => showTip(full(b), e.currentTarget)}
        onblur={hideTip}
        onmouseenter={(e) => showTip(full(b), e.currentTarget, e)}
        onmousemove={(e) => showTip(full(b), e.currentTarget, e)}
        onmouseleave={hideTip}>
        <rect class="hit" {x} y={PAD.t} width={slot} height={H - PAD.t - PAD.b} />
        <rect x={x + slot * 0.18} y={H - PAD.b - bh(b.value)} width={slot * 0.64} height={bh(b.value)} rx="3" fill="var(--cyan-fill)" />
        <text x={x + slot / 2} y={H - PAD.b - bh(b.value) - 6} text-anchor="middle">{b.text ?? b.value}</text>
        <text x={x + slot / 2} y={H - 8} text-anchor="middle">{b.label}</text>
      </g>
    {/each}
  </svg>
</div>
<ChartTable caption={title} head={['Item', 'Valor']} rows={items.map((b) => [b.label, `${b.text ?? b.value}${unit}`])} />
