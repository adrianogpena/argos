<script lang="ts">
let {
  fraction,
  text,
  label,
  cyan = false,
}: { fraction: number; text: string; label: string; cyan?: boolean } = $props();
const dash = $derived(`${(Math.max(0, Math.min(1, fraction)) * 220).toFixed(1)} 220`);
</script>

<div class="gauge-box">
  <svg class={`gauge${cyan ? ' cyan' : ''}`} viewBox="0 0 160 96" role="img" aria-label={`${label}: ${text}`}>
    <path class="gauge-track" d="M10 84 A70 70 0 0 1 150 84" />
    <path class="gauge-fill" d="M10 84 A70 70 0 0 1 150 84" stroke-dasharray={dash} />
  </svg>
  <div class="gauge-value ins" aria-hidden="true">{text}</div>
</div>
