<script lang="ts">
import { messageFor, request } from '../../lib/api.js';
import { type BankMonthItem, linesLabel, statusLabel } from '../../lib/banco.js';
import { monthName } from '../../lib/format.js';
import { navigate } from '../../lib/router.svelte.js';

let items: BankMonthItem[] | undefined = $state();
let error = $state('');

$effect(() => {
  void (async () => {
    try {
      items = (await request<{ items: BankMonthItem[] }>('/api/bank/months')).items;
      error = '';
    } catch (e) {
      error = messageFor(e);
    }
  })();
});

const pillClass = (s: string): string => (s === 'aguardando' || s === 'pendente' ? 'pill soon' : 'pill');
</script>

<section class="panel stack" aria-label="Meses do banco">
  <div class="k">Meses do extrato do banco</div>
  {#if error}
    <p class="msg bad" role="alert">{error}</p>
  {:else if !items}
    <p class="mu" role="status">Carregando…</p>
  {:else if items.length === 0}
    <p class="mu">Nenhum mês importado ainda.</p>
  {:else}
    <ul class="list">
      {#each items as m (m.month)}
        <li>
          <div class="main">
            <strong>{monthName(m.month)}</strong>
            <div class="sub">{linesLabel(m.lines)}{m.note ? ` · ${m.note}` : ''}</div>
          </div>
          <span class={pillClass(m.status)}>{statusLabel(m.status)}</span>
          <button type="button" aria-label={`Abrir ${monthName(m.month)}`} onclick={() => navigate(`/gastos/banco/${m.month}`)}>Abrir</button>
        </li>
      {/each}
    </ul>
  {/if}
</section>
