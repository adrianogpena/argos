<script lang="ts">
import { messageFor } from '../../lib/api.js';
import { buildService, type ServiceItem } from '../../lib/carro.js';
import { todayISO } from '../../lib/format.js';
import { write, type WriteResult } from '../../lib/gastos-write.js';

let {
  editing,
  lastOdo,
  ondone,
  oncancel,
}: { editing: ServiceItem | null; lastOdo: number; ondone: (r: WriteResult) => void; oncancel: () => void } = $props();

// svelte-ignore state_referenced_locally
let kind = $state(editing?.kind ?? '');
// svelte-ignore state_referenced_locally
let date = $state(editing?.date ?? todayISO());
// svelte-ignore state_referenced_locally
let odometer = $state(editing?.odometer ? String(editing.odometer) : !editing && lastOdo ? String(lastOdo) : '');
// svelte-ignore state_referenced_locally
let cost = $state(editing?.costCents ? String(editing.costCents / 100).replace('.', ',') : '');
// svelte-ignore state_referenced_locally
let nextKm = $state(editing?.nextKm == null ? '' : String(editing.nextKm));
// svelte-ignore state_referenced_locally
let nextDate = $state(editing?.nextDate ?? '');
let error = $state('');
let busy = $state(false);

const submit = async (e: Event): Promise<void> => {
  e.preventDefault();
  const r = buildService({ kind, date, odometer, cost, nextKm, nextDate });
  if (!r.ok) return void (error = r.message);
  busy = true;
  try {
    const res = editing
      ? await write(`car-service:${editing.id}`, 'PATCH', `/api/car/service/${editing.id}`, r.body, editing.rev)
      : await write(`car-service:new:${date}:${kind}`, 'POST', '/api/car/service', r.body);
    ondone(res);
  } catch (err) {
    error = messageFor(err);
    busy = false;
  }
};
</script>

<form onsubmit={submit} novalidate>
  <label class="field" for="vf-kind"><span class="lab">O que foi feito</span><input id="vf-kind" maxlength="60" autocomplete="off" placeholder="Troca de óleo, pneus, revisão, seguro…" bind:value={kind} required /></label>
  <div class="two">
    <label class="field" for="vf-date"><span class="lab">Data</span><input id="vf-date" type="date" bind:value={date} required /></label>
    <label class="field" for="vf-odo"><span class="lab">Km do odômetro</span><input id="vf-odo" inputmode="decimal" autocomplete="off" bind:value={odometer} /></label>
  </div>
  <label class="field" for="vf-cost"><span class="lab">Custo (€)</span><input id="vf-cost" inputmode="decimal" autocomplete="off" bind:value={cost} /></label>
  <div class="two">
    <label class="field" for="vf-nkm"><span class="lab">Próxima aos (km)</span><input id="vf-nkm" inputmode="decimal" autocomplete="off" bind:value={nextKm} /></label>
    <label class="field" for="vf-ndate"><span class="lab">…ou até a data</span><input id="vf-ndate" type="date" bind:value={nextDate} /></label>
  </div>
  <small class="hint">Preencha um dos dois para receber um lembrete.</small>
  {#if error}<p class="msg bad" role="alert">{error}</p>{/if}
  <div class="actions">
    <button class="btn ghost" type="button" onclick={oncancel}>Cancelar</button>
    <button class="btn" type="submit" disabled={busy}>Salvar</button>
  </div>
</form>
