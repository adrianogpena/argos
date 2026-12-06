<script lang="ts">
import { type FuelItem, fuelSubtitle, sortedFuels } from '../../lib/carro.js';
import { dateBR, km } from '../../lib/format.js';

let {
  fuels,
  onedit,
  ondelete,
}: { fuels: FuelItem[]; onedit: (f: FuelItem) => void; ondelete: (f: FuelItem) => void } = $props();
const list = $derived(sortedFuels(fuels));
</script>

<div class="panel">
  <h2 class="lab">Abastecimentos</h2>
  <ul class="list">
    {#each list as f (f.id)}
      <li>
        <div class="main"><span class="num">{km(f.odometer)} km</span> · {dateBR(f.date)}<div class="sub">{fuelSubtitle(f)}</div></div>
        <div class="acts">
          <button type="button" onclick={() => onedit(f)}>Editar</button>
          <button type="button" class="del" onclick={() => ondelete(f)}>Apagar</button>
        </div>
      </li>
    {:else}
      <li class="mu">Nenhum abastecimento.</li>
    {/each}
  </ul>
</div>
