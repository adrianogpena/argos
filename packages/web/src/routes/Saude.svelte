<script lang="ts">
import EmptyState from '../components/EmptyState.svelte';
import Sheet from '../components/Sheet.svelte';
import Tabs from '../components/Tabs.svelte';
import { messageFor, request } from '../lib/api.js';
import { todayISO } from '../lib/format.js';
import { write, type WriteResult } from '../lib/gastos-write.js';
import { type QueryState, swr } from '../lib/query.js';
import { navigate, router } from '../lib/router.svelte.js';
import { readonly, session } from '../lib/session.svelte.js';
import { byName, type ExamItem, type ExamResult, type MeasureItem, type MemberItem, TABS } from '../lib/saude.js';
import Exames from './saude/Exames.svelte';
import Medidas from './saude/Medidas.svelte';
import MeasureForm from './saude/MeasureForm.svelte';
import MemberForm from './saude/MemberForm.svelte';

let members = $state<MemberItem[]>([]);
let measures = $state<MeasureItem[]>([]);
let exams = $state<ExamItem[]>([]);
let results = $state<ExamResult[]>([]);
let loading = $state(true);
let error = $state('');
let notice = $state('');
let loaded = 0;

const sorted = $derived(byName(members));
const sel = $derived(sorted.find((m) => m.id === router.params.membro) ?? sorted[0] ?? null);
let tab = $state(router.params.sub === 'exames' ? 'exames' : 'medidas');

const ok =
  <T,>(id: number, set: (d: T) => void) =>
  (s: QueryState<T>) => {
    if (id !== loaded) return;
    if (s.data) set(s.data);
    if (s.error) error = messageFor(s.error);
    else if (!s.loading) error = '';
  };

const load = async (): Promise<void> => {
  const id = ++loaded;
  await Promise.all([
    swr('health.members', () => request<{ items: MemberItem[] }>('/api/health/members'), ok(id, (d) => (members = d.items))),
    swr('health.measures', () => request<{ items: MeasureItem[] }>('/api/health/measures'), ok(id, (d) => (measures = d.items))),
    swr('health.exams', () => request<{ items: ExamItem[] }>('/api/health/exams'), ok(id, (d) => (exams = d.items))),
  ]);
  if (id === loaded) loading = false;
};
$effect(() => {
  void load();
});

let resultsFor = 0;
$effect(() => {
  const m = sel?.id;
  if (!m) return;
  const id = ++resultsFor;
  void swr(`health.results.${m}`, () => request<{ items: ExamResult[] }>(`/api/health/results?member=${encodeURIComponent(m)}`), (s) => {
    if (id === resultsFor && s.data) results = s.data.items;
  });
});

$effect(() => {
  if (!sel) return;
  const want = `/saude/${encodeURIComponent(sel.id)}/${tab}`;
  if (router.path !== want) navigate(want, true);
});
$effect(() => {
  tab = router.params.sub === 'exames' ? 'exames' : 'medidas';
});

const pick = (id: string): void => navigate(`/saude/${encodeURIComponent(id)}/${tab}`);

// Formulários
type Form = 'member' | 'measure';
let open = $state(false);
let form = $state<Form>('member');
let editingMember = $state<MemberItem | null>(null);
let editingMeasure = $state<MeasureItem | null>(null);
let formKey = $state(0);

const openMember = (m: MemberItem | null): void => {
  form = 'member';
  editingMember = m;
  formKey++;
  open = true;
};
const openMeasure = (x: MeasureItem | null): void => {
  form = 'measure';
  editingMeasure = x;
  formKey++;
  open = true;
};
const done = async (r: WriteResult, memberId?: string): Promise<void> => {
  notice = r === 'queued' ? 'Offline: salvo neste aparelho, será enviado depois.' : '';
  open = false;
  await load();
  if (memberId) pick(memberId);
};
const removeMeasure = async (x: MeasureItem): Promise<void> => {
  if (!window.confirm('Apagar este registro?')) return;
  try {
    await done(await write(`health-measure:${x.id}`, 'DELETE', `/api/health/measures/${x.id}`));
  } catch (e) {
    error = messageFor(e);
    await load();
  }
};
const removeMember = async (m: MemberItem): Promise<void> => {
  const n = measures.filter((x) => x.member === m.id).length;
  if (!window.confirm(`Apagar ${m.name} e ${n} registro(s)? Isso não pode ser desfeito.`)) return;
  try {
    await done(await write(`health-member:${m.id}`, 'DELETE', `/api/health/members/${m.id}?rev=${m.rev}`));
  } catch (e) {
    error = messageFor(e);
    await load();
  }
};
const mine = $derived(sel ? measures.filter((x) => x.member === sel.id) : []);
</script>

{#if notice || session.offline}
  <p class="msg" role="status">{notice || 'Offline: salvo neste aparelho.'}</p>
{/if}
{#if error && !members.length}<p class="msg bad" role="alert">{error}</p>{/if}

{#if loading && !members.length}
  <p class="mu" role="status">Carregando…</p>
{:else}
  <div class="chips" role="group" aria-label="Pessoa ou bicho">
    {#each sorted as m (m.id)}
      <button type="button" class="chip" aria-pressed={sel?.id === m.id} onclick={() => pick(m.id)}>{m.name}</button>
    {/each}
  </div>

  {#if !sel}
    <EmptyState title="Ninguém cadastrado">
      Cadastre a primeira pessoa ou bicho para começar a registrar peso e altura.
    </EmptyState>
    {#if !readonly()}<button class="btn" type="button" onclick={() => openMember(null)}>+ Pessoa ou bicho</button>{/if}
  {:else}
    {#if !readonly()}
      <div class="acts-row">
        {#if tab === 'medidas'}<button class="btn" type="button" onclick={() => openMeasure(null)}>+ Medida</button>{/if}
        <button class="btn ghost" type="button" onclick={() => openMember(sel)}>Editar cadastro</button>
      </div>
    {/if}
    <Tabs items={TABS} bind:value={tab} label="Seção" />
    {#if tab === 'exames'}
      <Exames member={sel} {exams} {results} />
    {:else}
      <Medidas member={sel} measures={mine} today={todayISO()} onedit={openMeasure} ondelete={removeMeasure} />
    {/if}
    {#if !readonly()}
      <div class="acts-row"><button class="btn ghost" type="button" onclick={() => openMember(null)}>+ Pessoa ou bicho</button></div>
    {/if}
  {/if}
{/if}

<Sheet bind:open title={form === 'member' ? (editingMember ? 'Editar cadastro' : 'Nova pessoa ou bicho') : editingMeasure ? 'Editar medida' : 'Nova medida'}>
  {#key formKey}
    {#if open && form === 'member'}
      <MemberForm editing={editingMember} ondone={done} oncancel={() => (open = false)} ondelete={removeMember} />
    {:else if open && form === 'measure' && sel}
      <MeasureForm member={sel.id} editing={editingMeasure} ondone={done} oncancel={() => (open = false)} />
    {/if}
  {/key}
</Sheet>
