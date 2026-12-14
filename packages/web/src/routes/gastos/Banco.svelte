<script lang="ts">
import { ApiError, messageFor, request } from '../../lib/api.js';
import { type BankLinkStatus, daysLeftLabel, needsRenewal, syncLabel } from '../../lib/banco.js';
import { session } from '../../lib/session.svelte.js';

let status: BankLinkStatus | undefined = $state();
let loadError = $state('');
let busy = $state(false);
let connectError = $state('');

const isAdmin = $derived(session.device?.scope === 'admin');

const load = async (): Promise<void> => {
  try {
    status = await request<BankLinkStatus>('/api/bank/link');
    loadError = '';
  } catch (e) {
    loadError = messageFor(e);
  }
};

const connect = async (): Promise<void> => {
  busy = true;
  connectError = '';
  try {
    const r = await request<{ ok: true; url: string }>('/api/bank/connect', { method: 'POST', body: {} });
    window.location.assign(r.url);
  } catch (e) {
    connectError = e instanceof ApiError ? messageFor(e) : 'Não foi possível iniciar a conexão.';
    busy = false;
  }
};

$effect(() => {
  void load();
});
</script>

<section class="panel stack" aria-label="Conexão com o banco">
  <div class="k">Banco (sincronização automática)</div>
  {#if loadError}
    <p class="msg bad" role="alert">{loadError}</p>
  {:else if !status}
    <p class="mu" role="status">Carregando…</p>
  {:else if !status.configured}
    <p class="mu">A sincronização com o banco ainda não está configurada no servidor.</p>
  {:else}
    {#each status.items as item (item.bank)}
      <div class="stack">
        <div><strong>{item.bank}</strong> <span class="mu">· {item.accounts.join(', ')}</span></div>
        <div class="mu">{syncLabel(item.lastSyncAt)} · {daysLeftLabel(item.daysLeft)}</div>
        {#if item.lastError}
          <p class="msg bad" role="alert">Último erro: {item.lastError}</p>
        {/if}
        {#if needsRenewal(item)}
          <p class="msg bad" role="alert">
            {item.daysLeft < 0 ? 'A conexão expirou.' : 'A conexão está para expirar.'} Renove para os Gastos continuarem atualizando.
          </p>
        {/if}
      </div>
    {/each}
    {#if status.items.length === 0}
      <p class="mu">Nenhum banco conectado.</p>
    {/if}
    {#if isAdmin && (status.items.length === 0 || status.items.some(needsRenewal))}
      <button type="button" class="btn" disabled={busy} onclick={connect}>
        {status.items.length === 0 ? 'Conectar banco' : 'Renovar conexão'}
      </button>
    {:else if !isAdmin && status.items.length === 0}
      <p class="mu">Só um aparelho administrador pode conectar o banco.</p>
    {/if}
    {#if connectError}
      <p class="msg bad" role="alert">{connectError}</p>
    {/if}
  {/if}
</section>
