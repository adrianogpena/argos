<script lang="ts">
import MoneyNav from '../components/MoneyNav.svelte';
import MonthPicker from '../components/MonthPicker.svelte';
import Tabs from '../components/Tabs.svelte';
import { messageFor, request } from '../lib/api.js';
import { currentMonth, type ExpensesReport } from '../lib/gastos.js';
import { type QueryState, swr } from '../lib/query.js';
import { navigate, router } from '../lib/router.svelte.js';
import Banco from './gastos/Banco.svelte';
import Lancamentos from './gastos/Lancamentos.svelte';
import Detalhes from './gastos/Detalhes.svelte';
import Visao from './gastos/Visao.svelte';

const VIEWS = [
  { id: 'visao', label: 'Visão geral' },
  { id: 'detalhes', label: 'Detalhes' },
  { id: 'lancamentos', label: 'Lançamentos' },
];
const fromPath = (): string => (VIEWS.some((v) => v.id === router.params.sub) ? (router.params.sub as string) : 'visao');

let month = $state(currentMonth());
let view = $state(fromPath());
let q: QueryState<ExpensesReport> = $state({ data: undefined, savedAt: null, loading: true, error: null });
let mine = 0;
let tick = $state(0);

$effect(() => {
  const m = month;
  void tick;
  const id = ++mine;
  void swr<ExpensesReport>(`reports.expenses.${m}`, () => request(`/api/reports/expenses?month=${m}`), (s) => {
    if (id === mine) q = s;
  });
});
$effect(() => {
  const want = `/gastos/${view}`;
  if (router.path !== want) navigate(want, true);
});
$effect(() => {
  view = fromPath();
});

const report = $derived(q.data && q.data.month === month ? q.data : undefined);
</script>

<MoneyNav />
<MonthPicker bind:value={month} />
<Tabs items={VIEWS} bind:value={view} label="Seção do mês" />

{#if q.error && !report}
  <p class="msg bad" role="alert">{messageFor(q.error)}</p>
{/if}

{#if view === 'lancamentos'}
  <Lancamentos {month} onchanged={() => tick++} />
{:else if !report}
  <p class="mu" role="status">{q.loading ? 'Carregando…' : 'Sem dados salvos para este mês.'}</p>
{:else if view === 'detalhes'}
  <Detalhes {report} />
{:else}
  <Visao {report} onmonth={(m) => (month = m)} />
{/if}

<Banco />
