<script lang="ts">
import Tiles from '../components/Tiles.svelte';
import { messageFor } from '../lib/api.js';
import { downloadBackup } from '../lib/backup.js';
import { session } from '../lib/session.svelte.js';

let busy = $state(false);
let msg = $state('');

const when = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca';

const backup = async (): Promise<void> => {
  busy = true;
  msg = '';
  try {
    await downloadBackup();
  } catch (e) {
    msg = messageFor(e);
  } finally {
    busy = false;
  }
};
</script>

<Tiles items={[
  { k: 'Versão', v: __APP_VERSION__, s: __BUILD_DATE__ },
  { k: 'Modo', v: session.mode === 'mirror' ? 'Espelho' : 'Ao vivo', s: session.mode === 'mirror' ? 'somente leitura' : 'edições liberadas' },
  { k: 'Última sincronização', v: when(session.lastSync) },
  { k: 'Aparelho', v: session.device?.name ?? '—', s: session.device?.scope ?? '' },
]} />
<p><a href="/aparelhos">Gerenciar aparelhos</a></p>
{#if session.device?.scope === 'admin'}
  <p><button class="btn" type="button" disabled={busy} onclick={backup}>{busy ? 'Preparando…' : 'Baixar backup (JSON)'}</button></p>
  {#if msg}<p class="msg bad" role="alert">{msg}</p>{/if}
{/if}
