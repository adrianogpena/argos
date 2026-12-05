<script lang="ts">
import { paidMode, stampRatio } from '@argos/core/card';
import EmptyState from '../components/EmptyState.svelte';
import MoneyNav from '../components/MoneyNav.svelte';
import Tabs from '../components/Tabs.svelte';
import { messageFor, request } from '../lib/api.js';
import { type CardPlanPref, type CardStatement, readPlan } from '../lib/cartao.js';
import { type QueryState, swr } from '../lib/query.js';
import { navigate, router } from '../lib/router.svelte.js';
import Historico from './cartao/Historico.svelte';
import Plano from './cartao/Plano.svelte';
import Situacao from './cartao/Situacao.svelte';

const VIEWS = [
  { id: 'situacao', label: 'Situação' },
  { id: 'plano', label: 'Meu plano' },
  { id: 'historico', label: 'Histórico' },
];
const fromPath = (): string => (VIEWS.some((v) => v.id === router.params.sub) ? (router.params.sub as string) : 'situacao');

let view = $state(fromPath());
let q: QueryState<{ items: CardStatement[] }> = $state({ data: undefined, savedAt: null, loading: true, error: null });
let pref: QueryState<CardPlanPref & { ok: true }> = $state({ data: undefined, savedAt: null, loading: true, error: null });
let mode = $state<'percent' | 'min' | null>(null);

$effect(() => {
  void swr('card.statements', () => request<{ items: CardStatement[] }>('/api/card/statements'), (s) => (q = s));
  void swr('prefs.card.plan', () => request<CardPlanPref & { ok: true }>('/api/prefs/card.plan'), (s) => (pref = s));
});
$effect(() => {
  const want = `/cartao/${view}`;
  if (router.path !== want) navigate(want, true);
});
$effect(() => {
  view = fromPath();
});

const statements = $derived(
  (q.data?.items ?? []).filter((s) => s.balanceCents != null).sort((a, b) => a.stmt.localeCompare(b.stmt)),
);
const last = $derived(statements[statements.length - 1]);
const detected = $derived(paidMode(statements));
const stamp = $derived(stampRatio(statements.flatMap((s) => s.plans ?? [])));
const chosen = $derived(mode ?? detected ?? 'percent');
const plan = $derived(readPlan(pref.data?.value));
</script>

<MoneyNav />
<Tabs items={VIEWS} bind:value={view} label="Seção do cartão" />

{#if q.error && !statements.length}
  <p class="msg bad" role="alert">{messageFor(q.error)}</p>
{/if}

{#if !last}
  {#if q.loading}
    <p class="mu" role="status">Carregando…</p>
  {:else}
    <EmptyState title="Nenhum extrato do cartão no cofre.">Importe um extrato pelo Claude para ver a previsão.</EmptyState>
  {/if}
{:else if view === 'plano'}
  {#key pref.data?.rev ?? -1}
    <Plano {last} {stamp} {plan} rev={pref.data?.rev ?? 0} />
  {/key}
{:else if view === 'historico'}
  <Historico {statements} {stamp} mode={chosen} />
{:else}
  <Situacao {last} {stamp} {detected} mode={chosen} onmode={(m) => (mode = m)} />
{/if}
