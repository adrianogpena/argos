<script lang="ts">
import { addMonths } from '@argos/core/base';

let { value = $bindable(), min, max }: { value: string; min?: string; max?: string } = $props();

const label = (m: string): string => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString('pt-BR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
};
const prev = $derived(addMonths(value, -1));
const next = $derived(addMonths(value, 1));
</script>

<div class="monthpicker" role="group" aria-label="Mês">
  <button class="icon-btn" type="button" aria-label="Mês anterior" disabled={min !== undefined && prev < min} onclick={() => (value = prev)}>‹</button>
  <span class="num" aria-live="polite">{label(value)}</span>
  <button class="icon-btn" type="button" aria-label="Mês seguinte" disabled={max !== undefined && next > max} onclick={() => (value = next)}>›</button>
</div>
