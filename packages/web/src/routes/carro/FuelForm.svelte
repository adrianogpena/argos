<script lang="ts">
import FuelDial from '../../components/FuelDial.svelte';
import { messageFor } from '../../lib/api.js';
import { buildFuel, type FuelItem } from '../../lib/carro.js';
import { todayISO } from '../../lib/format.js';
import { write, type WriteResult } from '../../lib/gastos-write.js';

let {
  editing,
  lastOdo,
  stations,
  tankL,
  ondone,
  oncancel,
}: {
  editing: FuelItem | null;
  lastOdo: number;
  stations: string[];
  tankL: number;
  ondone: (r: WriteResult) => void;
  oncancel: () => void;
} = $props();

const NEW = '__new__';
const num = (n: number): string => String(n).replace('.', ',');

// svelte-ignore state_referenced_locally
let date = $state(editing?.date ?? todayISO());
// svelte-ignore state_referenced_locally
let odometer = $state(editing ? String(editing.odometer) : lastOdo ? String(lastOdo) : '');
// svelte-ignore state_referenced_locally
let liters = $state(editing ? num(editing.liters) : '');
// svelte-ignore state_referenced_locally
let total = $state(editing ? num(editing.totalCents / 100) : '');
// svelte-ignore state_referenced_locally
let pick = $state(editing?.station || stations[0] || NEW);
let fresh = $state('');
// svelte-ignore state_referenced_locally
let note = $state(editing?.note ?? '');
// svelte-ignore state_referenced_locally
let level = $state(editing ? (editing.fuelLevel != null ? Math.round(editing.fuelLevel) : editing.full ? 100 : 50) : 100);
let error = $state('');
let busy = $state(false);

const options = $derived(editing?.station && !stations.includes(editing.station) ? [...stations, editing.station] : stations);

const submit = async (e: Event): Promise<void> => {
  e.preventDefault();
  const r = buildFuel({ date, odometer, liters, total, station: pick === NEW ? fresh : pick, note, level });
  if (!r.ok) return void (error = r.message);
  busy = true;
  try {
    const res = editing
      ? await write(`car-fuel:${editing.id}`, 'PATCH', `/api/car/fuel/${editing.id}`, r.body, editing.rev)
      : await write(`car-fuel:new:${date}:${odometer}`, 'POST', '/api/car/fuel', r.body);
    ondone(res);
  } catch (err) {
    error = messageFor(err);
    busy = false;
  }
};
</script>

<form onsubmit={submit} novalidate>
  <div class="two">
    <label class="field" for="cf-date"><span class="lab">Data</span><input id="cf-date" type="date" bind:value={date} required /></label>
    <label class="field" for="cf-odo"><span class="lab">Km do odômetro</span><input id="cf-odo" inputmode="decimal" autocomplete="off" bind:value={odometer} required /></label>
  </div>
  <div class="two">
    <label class="field" for="cf-liters"><span class="lab">Litros</span><input id="cf-liters" inputmode="decimal" autocomplete="off" bind:value={liters} required /></label>
    <label class="field" for="cf-total"><span class="lab">Valor total (€)</span><input id="cf-total" inputmode="decimal" autocomplete="off" bind:value={total} required /></label>
  </div>
  <label class="field" for="cf-station">
    <span class="lab">Posto</span>
    <select id="cf-station" bind:value={pick}>
      {#each options as n (n)}<option value={n}>{n}</option>{/each}
      <option value={NEW}>+ Adicionar posto novo…</option>
    </select>
  </label>
  {#if pick === NEW}
    <label class="field" for="cf-new"><span class="lab">Nome do novo posto</span><input id="cf-new" maxlength="60" autocomplete="off" bind:value={fresh} /></label>
  {/if}
  <label class="field" for="cf-note"><span class="lab">Observação (opcional)</span><input id="cf-note" maxlength="200" autocomplete="off" placeholder="Combustível aditivado, viagem, preço promocional…" bind:value={note} /></label>
  <div class="field">
    <span class="lab">Nível do tanque depois de abastecer</span>
    <FuelDial id="cf-level" bind:level {tankL} />
    <small class="hint">Padrão: cheio (100%). Só o tanque cheio entra no cálculo do consumo; se parar abaixo disso, o abastecimento conta como parcial.</small>
  </div>
  {#if error}<p class="msg bad" role="alert">{error}</p>{/if}
  <div class="actions">
    <button class="btn ghost" type="button" onclick={oncancel}>Cancelar</button>
    <button class="btn" type="submit" disabled={busy}>Salvar</button>
  </div>
</form>
