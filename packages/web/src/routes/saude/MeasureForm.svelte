<script lang="ts">
import { METRICS, type Metric } from '@argos/core/health';
import { messageFor } from '../../lib/api.js';
import { todayISO } from '../../lib/format.js';
import { write, type WriteResult } from '../../lib/gastos-write.js';
import { buildMeasure, type MeasureItem } from '../../lib/saude.js';

let {
  member,
  editing,
  ondone,
  oncancel,
}: { member: string; editing: MeasureItem | null; ondone: (r: WriteResult) => void; oncancel: () => void } = $props();

// svelte-ignore state_referenced_locally
let metric = $state<string>(editing?.metric ?? 'weight');
// svelte-ignore state_referenced_locally
let value = $state(editing ? String(editing.value).replace('.', ',') : '');
// svelte-ignore state_referenced_locally
let date = $state(editing?.date ?? todayISO());
let error = $state('');
let busy = $state(false);

const submit = async (e: Event): Promise<void> => {
  e.preventDefault();
  const r = buildMeasure({ member, metric, value, date });
  if (!r.ok) return void (error = r.message);
  busy = true;
  try {
    // Data ou medida mudou: a chave (pessoa, medida, data) é outra, então o registro antigo sai.
    if (editing && (editing.date !== r.body.date || editing.metric !== r.body.metric))
      await write(`health-measure:${editing.id}`, 'DELETE', `/api/health/measures/${editing.id}`);
    ondone(await write(`health-measure:new:${member}:${r.body.metric}:${r.body.date}`, 'POST', '/api/health/measures', r.body));
  } catch (err) {
    error = messageFor(err);
    busy = false;
  }
};
</script>

<form onsubmit={submit} novalidate>
  <div class="two">
    <label class="field" for="ms-metric">
      <span class="lab">Medida</span>
      <select id="ms-metric" bind:value={metric}>
        {#each Object.entries(METRICS) as [k, m] (k)}<option value={k as Metric}>{m.label} ({m.unit})</option>{/each}
      </select>
    </label>
    <label class="field" for="ms-value"><span class="lab">Valor</span><input id="ms-value" inputmode="decimal" autocomplete="off" bind:value={value} required /></label>
  </div>
  <label class="field" for="ms-date">
    <span class="lab">Data</span>
    <input id="ms-date" type="date" bind:value={date} required />
    <span class="mu">Se já houver uma medida igual nesse dia, ela é substituída.</span>
  </label>
  {#if error}<p class="msg bad" role="alert">{error}</p>{/if}
  <div class="actions">
    <button class="btn ghost" type="button" onclick={oncancel}>Cancelar</button>
    <button class="btn" type="submit" disabled={busy}>Salvar</button>
  </div>
</form>
