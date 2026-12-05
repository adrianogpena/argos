<script lang="ts">
import AppShell from './components/AppShell.svelte';
import { router } from './lib/router.svelte.js';
import { session } from './lib/session.svelte.js';
import Pair from './routes/Pair.svelte';

const Page = $derived(router.component);
</script>

{#if session.paired === null}
  <p class="mu boot" role="status">Carregando…</p>
{:else if session.paired === false}
  <Pair />
{:else}
  <AppShell>
    {#if Page}
      <Page />
    {/if}
  </AppShell>
{/if}
