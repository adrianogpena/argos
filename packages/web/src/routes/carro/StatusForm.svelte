<script lang="ts">
import FuelDial from '../../components/FuelDial.svelte';
import { messageFor } from '../../lib/api.js';
import { buildStatus, type StatusItem } from '../../lib/carro.js';
import { todayISO } from '../../lib/format.js';
import { write, type WriteResult } from '../../lib/gastos-write.js';

let {
  editing,
  lastOdo,
  tankL,
  ondone,
  oncancel,
}: {
  editing: StatusItem | null;
  lastOdo: number;
  tankL: number;
  ondone: (r: WriteResult) => void;
  oncancel: () => void;
} = $props();

// svelte-ignore state_referenced_locally
let date = $state(editing?.date ?? todayISO());
// svelte-ignore state_referenced_locally
let odometer = $state(editing ? String(editing.odometer) : lastOdo ? String(lastOdo) : '');
// svelte-ignore state_referenced_locally
let levelOn = $state(editing?.fuelLevel != null);
// svelte-ignore state_referenced_locally
let level = $state(editing?.fuelLevel != null ? Math.round(editing.fuelLevel) : 50);
// svelte-ignore state_referenced_locally
let dashRange = $state(editing?.dashRange == null ? '' : String(editing.dashRange));
// svelte-ignore state_referenced_locally
let dashAvg = $state(editing?.dashAvg == null ? '' : String(editing.dashAvg).replace('.', ','));
// svelte-ignore state_referenced_locally
let note = $state(editing?.note ?? '');
let error = $state('');
let busy = $state(false);

const submit = async (e: Event): Promise<void> => {
  e.preventDefault();
  const r = buildStatus({ date, odometer, levelOn, level, dashRange, dashAvg, note });
  if (!r.ok) return void (error = r.message);
  busy = true;
  try {
    const res = editing
      ? await write(`car-status:${editing.id}`, 'PATCH', `/api/car/status/${editing.id}`, r.body, editing.rev)
      : await write(`car-status:new:${date}:${odometer}`, 'POST', '/api/car/status', r.body);
    ondone(res);
  } catch (err) {
    error = messageFor(err);
    busy = false;
  }
};
</script>

<form onsubmit={submit} novalidate>
  <div class="two">
    <label class="field" for="sf-date"><span class="lab">Data</span><input id="sf-date" type="date" bind:value={date} required /></label>
    <label class="field" for="sf-odo"><span class="lab">Km do odômetro</span><input id="sf-odo" inputmode="decimal" autocomplete="off" bind:value={odometer} required /></label>
  </div>
  <label class="check"><input type="checkbox" bind:checked={levelOn} /> <span>Informar o nível do tanque</span></label>
  {#if levelOn}
    <div class="field">
      <FuelDial id="sf-level" bind:level {tankL} />
      <small class="hint">Arraste o ponteiro no desenho (ou use o controle) até ficar igual ao do painel do carro. O valor em litros é uma estimativa.</small>
    </div>
  {/if}
  <div class="two">
    <label class="field" for="sf-range"><span class="lab">Autonomia no painel (km)</span><input id="sf-range" inputmode="decimal" autocomplete="off" bind:value={dashRange} /></label>
    <label class="field" for="sf-avg"><span class="lab">Consumo do painel (l/100 km)</span><input id="sf-avg" inputmode="decimal" autocomplete="off" bind:value={dashAvg} /></label>
  </div>
  <label class="field" for="sf-note"><span class="lab">Observação (opcional)</span><input id="sf-note" maxlength="200" autocomplete="off" placeholder="Antes da viagem, depois da revisão…" bind:value={note} /></label>
  {#if error}<p class="msg bad" role="alert">{error}</p>{/if}
  <div class="actions">
    <button class="btn ghost" type="button" onclick={oncancel}>Cancelar</button>
    <button class="btn" type="submit" disabled={busy}>Salvar</button>
  </div>
</form>
