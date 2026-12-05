<script lang="ts">
import Tabs from '../components/Tabs.svelte';
import { type BusSetup, emptySetup, loadSetup, saveSetup } from '../lib/bus-setup.js';
import { navigate, router } from '../lib/router.svelte.js';
import Metro from './transporte/Metro.svelte';
import Unir from './transporte/Unir.svelte';

let setup = $state<BusSetup>(emptySetup());
let ready = $state(false);
$effect(() => {
  void loadSetup().then((s) => {
    setup = s;
    ready = true;
  });
});

const tabs = [
  { id: 'unir', label: 'Unir' },
  { id: 'metro', label: 'Metro' },
];
let tab = $state(router.params.sub ?? 'unir');
$effect(() => {
  tab = router.params.sub ?? 'unir';
});
$effect(() => {
  const want = `/transporte/${tab}`;
  if (router.path !== want && router.path.startsWith('/transporte')) navigate(want, true);
});

const favorites = (ids: string[]): void => {
  setup = { ...setup, metroFav: ids };
  void saveSetup(setup);
};
</script>

<Tabs items={tabs} bind:value={tab} label="Transporte" />
{#if ready}
  {#if tab === 'metro'}
    <Metro favorites={setup.metroFav} onfavorites={favorites} />
  {:else}
    <Unir {setup} />
  {/if}
{:else}
  <p class="mu" role="status">Carregando…</p>
{/if}
