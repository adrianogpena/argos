<script lang="ts">
import MoneyNav from '../components/MoneyNav.svelte';
import MonthPicker from '../components/MonthPicker.svelte';
import Tabs from '../components/Tabs.svelte';
import { currentMonth } from '../lib/gastos.js';
import { navigate, router } from '../lib/router.svelte.js';
import Lista from './faturas/Lista.svelte';
import Mercado from './faturas/Mercado.svelte';

const VIEWS = [
  { id: 'lista', label: 'Faturas' },
  { id: 'mercado', label: 'Mercado' },
];
const fromPath = (): string => (VIEWS.some((v) => v.id === router.params.sub) ? (router.params.sub as string) : 'lista');

let month = $state(currentMonth());
let view = $state(fromPath());

$effect(() => {
  const want = `/faturas/${view}`;
  if (router.path !== want) navigate(want, true);
});
$effect(() => {
  view = fromPath();
});
</script>

<MoneyNav />
<MonthPicker bind:value={month} />
<Tabs items={VIEWS} bind:value={view} label="Seção das faturas" />

{#if view === 'mercado'}
  <Mercado {month} />
{:else}
  <Lista bind:month />
{/if}
