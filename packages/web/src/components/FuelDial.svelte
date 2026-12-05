<script lang="ts">
import { litersFromLevel } from '@argos/core/car';

let { level = $bindable(100), tankL = 45, id }: { level: number; tankL?: number; id: string } = $props();

// Réplica do mostrador do Captur, medida numa foto: o pivô fica escondido atrás da caixa preta à esquerda;
// a escala vai de -40° (0) a +40° (1), com 1/2 na horizontal. Branco por dentro, amarelo por fora, leque amarelo na reserva.
const GC = { x: -16, y: 104.5 };
const DEG = 0.8;
const pt = (p: number, r: number): [number, number] => {
  const a = ((p - 50) * DEG * Math.PI) / 180;
  return [GC.x + r * Math.cos(a), GC.y - r * Math.sin(a)];
};
const f1 = (n: number): string => n.toFixed(1);
interface Tick {
  x1: string;
  y1: string;
  x2: string;
  y2: string;
  cls: string;
}
const tick = (p: number, r1: number, r2: number, cls: string): Tick => {
  const [x1, y1] = pt(p, r1);
  const [x2, y2] = pt(p, r2);
  return { x1: f1(x1), y1: f1(y1), x2: f1(x2), y2: f1(y2), cls };
};
const TICKS: Tick[] = [
  tick(100, 98, 127, 'tw'),
  tick(75, 109, 120, 'tw'),
  tick(75, 122, 130, 'ty'),
  tick(62.5, 123, 132, 'ty'),
  tick(50, 102, 121, 'tw'),
  tick(50, 124, 134, 'ty'),
  tick(43.75, 124, 134, 'ty'),
  tick(37.5, 123, 132, 'ty'),
  tick(31.25, 122, 131, 'ty'),
  tick(25, 109, 120, 'tw'),
  tick(25, 122, 130, 'ty'),
  ...[28, 20, 28, 20, 28, 9, 9, 9].map((len, i) => tick(50 - (40 - 2.5 * i) / DEG, 131 - len, 131, 'ty')),
];
const needle = $derived(tick(level, 56, 124, 'nd'));
const text = $derived(
  level === 0
    ? 'Vazio (≈ 0 l)'
    : level === 100
      ? `Cheio (≈ ${litersFromLevel(100, tankL)} l)`
      : `≈ ${litersFromLevel(level, tankL)} l de ${litersFromLevel(100, tankL)} l`,
);
let svg: SVGSVGElement | undefined = $state();

const set = (e: PointerEvent) => {
  if (!svg) return;
  const p = svg.createSVGPoint();
  p.x = e.clientX;
  p.y = e.clientY;
  const m = svg.getScreenCTM();
  if (!m) return;
  const q = p.matrixTransform(m.inverse());
  const deg = (Math.atan2(GC.y - q.y, q.x - GC.x) * 180) / Math.PI;
  level = Math.max(0, Math.min(100, Math.round(50 + deg / DEG)));
};
const down = (e: PointerEvent) => {
  e.preventDefault();
  svg?.setPointerCapture(e.pointerId);
  set(e);
};
const move = (e: PointerEvent) => {
  if (svg?.hasPointerCapture(e.pointerId)) set(e);
};
</script>

<div class="field">
  <svg bind:this={svg} class="dial" viewBox="0 0 160 220" role="img" aria-label="Mostrador do combustível" onpointerdown={down} onpointermove={move}>
    <rect width="160" height="220" rx="14" class="dial-bg" />
    <circle cx={GC.x} cy={GC.y} r="54" class="dial-hub" />
    {#each TICKS as t, i (i)}<line class={t.cls} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} />{/each}
    <g class="dial-pump" transform="translate(52 92)">
      <path d="M0 4a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v19H0z" />
      <rect x="3" y="3" width="10" height="7" rx="1" class="dial-win" />
      <path d="M17 6h3l3 3v10a2 2 0 0 1-4 0v-7h-2" class="dial-hose" />
    </g>
    <text x="50" y="52" class="dial-one" text-anchor="middle">1</text>
    <text x="54" y="168" class="dial-zero" text-anchor="middle">0</text>
    <line class={needle.cls} x1={needle.x1} y1={needle.y1} x2={needle.x2} y2={needle.y2} />
  </svg>
  <input {id} type="range" min="0" max="100" step="1" bind:value={level} aria-label="Posição do ponteiro" />
  <div class="lvtxt" aria-live="polite">{text}</div>
</div>
