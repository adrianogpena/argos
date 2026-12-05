<script lang="ts">
import NumberInput from '../../components/NumberInput.svelte';
import { messageFor } from '../../lib/api.js';
import {
  type ServiceItem,
  type StatusItem,
  serviceSubtitle,
  statusSubtitle,
} from '../../lib/carro.js';
import { dateBR, km } from '../../lib/format.js';
import { write } from '../../lib/gastos-write.js';
import { readonly } from '../../lib/session.svelte.js';

let {
  services,
  statuses,
  tankL,
  vehicleRev,
  onedit,
  ondelete,
  onchanged,
}: {
  services: ServiceItem[];
  statuses: StatusItem[];
  tankL: number;
  vehicleRev: number;
  onedit: (kind: 'service' | 'status', id: string) => void;
  ondelete: (kind: 'service' | 'status', id: string) => void;
  onchanged: () => void;
} = $props();

const svc = $derived([...services].sort((a, b) => b.date.localeCompare(a.date)));
const sts = $derived([...statuses].sort((a, b) => b.date.localeCompare(a.date) || b.odometer - a.odometer));

// svelte-ignore state_referenced_locally
let tank = $state<number | null>(tankL);
let msg = $state('');
const saveTank = async (e: Event): Promise<void> => {
  e.preventDefault();
  if (tank == null || tank < 5 || tank > 300) return void (msg = 'Confira a capacidade (5 a 300 l).');
  try {
    await write('pref:car.vehicle', 'PUT', '/api/prefs/car.vehicle', { value: { tankL: Math.round(tank) } }, vehicleRev);
    msg = 'Capacidade salva.';
    onchanged();
  } catch (err) {
    msg = messageFor(err);
  }
};
</script>

<div class="stack">
  <div class="panel">
    <h2 class="lab">Manutenções</h2>
    <ul class="list">
      {#each svc as x (x.id)}
        <li>
          <div class="main">{x.kind} · {dateBR(x.date)}<div class="sub">{serviceSubtitle(x)}</div></div>
          {#if !readonly()}
            <div class="acts">
              <button type="button" onclick={() => onedit('service', x.id)}>Editar</button>
              <button type="button" class="del" onclick={() => ondelete('service', x.id)}>Apagar</button>
            </div>
          {/if}
        </li>
      {:else}
        <li class="mu">Nenhuma manutenção.</li>
      {/each}
    </ul>
  </div>
  <div class="panel">
    <h2 class="lab">Leituras do odômetro</h2>
    <ul class="list">
      {#each sts as x (x.id)}
        <li>
          <div class="main"><span class="num">{km(x.odometer)} km</span> · {dateBR(x.date)}<div class="sub">{statusSubtitle(x, tankL)}</div></div>
          {#if !readonly()}
            <div class="acts">
              <button type="button" onclick={() => onedit('status', x.id)}>Editar</button>
              <button type="button" class="del" onclick={() => ondelete('status', x.id)}>Apagar</button>
            </div>
          {/if}
        </li>
      {:else}
        <li class="mu">Nenhuma leitura. Use “+ Odômetro” para atualizar o km sem abastecer.</li>
      {/each}
    </ul>
  </div>
  {#if !readonly()}
    <form class="panel" onsubmit={saveTank} novalidate>
      <h2 class="lab">Veículo</h2>
      <NumberInput id="veh-tank" label="Capacidade do tanque" unit="l" bind:value={tank} />
      <small class="hint">Usada para estimar os litros a partir do ponteiro do painel.</small>
      {#if msg}<p class="msg" role="status">{msg}</p>{/if}
      <div class="actions"><button class="btn ghost" type="submit">Salvar capacidade</button></div>
    </form>
  {/if}
</div>
