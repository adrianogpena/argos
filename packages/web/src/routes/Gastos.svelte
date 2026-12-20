<script lang="ts">
import MoneyNav from '../components/MoneyNav.svelte';
import MonthPicker from '../components/MonthPicker.svelte';
import Tabs from '../components/Tabs.svelte';
import { messageFor, request } from '../lib/api.js';
import { currentMonth, type ExpensesReport } from '../lib/gastos.js';
import { type QueryState, swr } from '../lib/query.js';
import { navigate, router } from '../lib/router.svelte.js';
import Banco from './gastos/Banco.svelte';
import MesBanco from './gastos/MesBanco.svelte';
import MesesBanco from './gastos/MesesBanco.svelte';
import Lancamentos from './gastos/Lancamentos.svelte';
import Detalhes from './gastos/Detalhes.svelte';
import Visao from './gastos/Visao.svelte';

const VIEWS = [
  { id: 'visao', label: 'Visão geral' },
  { id: 'detalhes', label: 'Detalhes' },
  { id: 'lancamentos', label: 'Lançamentos' },
  { id: 'banco', label: 'Banco' },
];
const fromPath = (): string =>
  router.params.month ? 'banco' : (VIEWS.some((v) => v.id === router.params.sub) ? (router.params.sub as string) : 'visao');

let month = $state(currentMonth());
let view = $state(fromPath());
let q: QueryState<ExpensesReport> = $state({ data: undefined, savedAt: null, loading: true, error: null });
let mine = 0;
let tick = $state(0);

$effect(() => {
  const m = month;
  void tick;
  if (view === 'banco') return;
  const id = ++mine;
  void swr<ExpensesReport>(`reports.expenses.${m}`, () => request(`/api/reports/expenses?month=${m}`), (s) => {
    if (id === mine) q = s;
  });
});
$effect(() => {
  const want = `/gastos/${view}`;
  if (view === 'banco' ? router.path.startsWith(want) : router.path !== want) navigate(want, true);
});
$effect(() => {
  view = fromPath();
});

const report = $derived(q.data && q.data.month === month ? q.data : undefined);
</script>

<MoneyNav />
{#if view !== 'banco'}<MonthPicker bind:value={month} />{/if}
<Tabs items={VIEWS} bind:value={view} label="Seção do mês" />

{#if q.error && !report && view !== 'banco'}
  <p class="msg bad" role="alert">{messageFor(q.error)}</p>
{/if}

{#if view === 'banco'}
  <Banco />
  {#if router.params.month}<MesBanco />{:else}<MesesBanco />{/if}
{:else if view === 'lancamentos'}
  <Lancamentos {month} onchanged={() => tick++} />
{:else if !report}
  <p class="mu" role="status">{q.loading ? 'Carregando…' : 'Sem dados salvos para este mês.'}</p>
{:else if view === 'detalhes'}
  <Detalhes {report} />
{:else}
  <Visao {report} onmonth={(m) => (month = m)} />
{/if}
