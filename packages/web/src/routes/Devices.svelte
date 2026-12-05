<script lang="ts">
import { ApiError, messageFor, request } from '../lib/api.js';
import { session } from '../lib/session.svelte.js';

interface Dev {
  id: string;
  name: string;
  scope: string;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

let devices: Dev[] | null = $state(null);
let name = $state('');
let code = $state<{ code: string; expiresAt: string } | null>(null);
let msg = $state('');

const isAdmin = $derived(session.device?.scope === 'admin');

const load = async () => {
  if (!isAdmin) return;
  try {
    devices = (await request<{ items: Dev[] }>('/api/devices')).items;
  } catch (e) {
    msg = messageFor(e);
  }
};
$effect(() => {
  void load();
});

const gen = async (e: SubmitEvent) => {
  e.preventDefault();
  msg = '';
  try {
    code = await request<{ code: string; expiresAt: string }>('/api/devices/pair', {
      method: 'POST',
      body: { name: name.trim(), scope: 'app' },
    });
  } catch (err) {
    msg = messageFor(err);
  }
};
const revoke = async (d: Dev) => {
  try {
    await request(`/api/devices/${encodeURIComponent(d.id)}`, { method: 'DELETE' });
    await load();
  } catch (err) {
    msg =
      err instanceof ApiError && err.kind === 'conflict' ? 'Não dá para revogar o aparelho atual.' : messageFor(err);
  }
};
</script>

<form class="panel stack" onsubmit={gen}>
  <h2>Adicionar aparelho</h2>
  <label class="field" for="dev-name">
    <span class="lab">Nome do aparelho</span>
    <input id="dev-name" bind:value={name} maxlength="40" required autocomplete="off" />
  </label>
  <button class="btn" type="submit" disabled={!name.trim()}>Gerar código</button>
  {#if code}
    <p role="status">Código: <strong class="num">{code.code}</strong> <span class="mu">(vale até {new Date(code.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })})</span></p>
  {/if}
  <div class="msg bad" role="alert">{msg}</div>
</form>

{#if isAdmin && devices}
  <section class="panel">
    <h2>Aparelhos</h2>
    <ul class="list">
      {#each devices as d (d.id)}
        <li>
          <span class="main">{d.name} <span class="mu">· {d.scope}{d.revokedAt ? ' · revogado' : ''}</span></span>
          {#if !d.revokedAt && d.id !== session.device?.id}
            <button class="del" type="button" onclick={() => void revoke(d)} aria-label={`Revogar ${d.name}`}>Revogar</button>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}
