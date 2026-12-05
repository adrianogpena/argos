<script lang="ts">
import Tiles from '../components/Tiles.svelte';
import { session } from '../lib/session.svelte.js';

const when = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca';
</script>

<Tiles items={[
  { k: 'Versão', v: __APP_VERSION__, s: __BUILD_DATE__ },
  { k: 'Modo', v: session.mode === 'mirror' ? 'Espelho' : 'Ao vivo', s: session.mode === 'mirror' ? 'somente leitura' : 'edições liberadas' },
  { k: 'Última sincronização', v: when(session.lastSync) },
  { k: 'Aparelho', v: session.device?.name ?? '—', s: session.device?.scope ?? '' },
]} />
<p><a href="/aparelhos">Gerenciar aparelhos</a></p>
