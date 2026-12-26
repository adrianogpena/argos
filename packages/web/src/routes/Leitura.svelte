<script lang="ts">
import {
  countByKind,
  countByStatus,
  filterItems,
  KIND_LABEL,
  KINDS,
  type Kind,
  progressText,
  scoreText,
  sortItems,
  STATUS_LABEL,
  STATUSES,
  type Status,
} from '@argos/core/reading';
import EmptyState from '../components/EmptyState.svelte';
import Pill from '../components/Pill.svelte';
import Sheet from '../components/Sheet.svelte';
import { messageFor, request } from '../lib/api.js';
import { write, type WriteResult } from '../lib/gastos-write.js';
import type { ReadingItem } from '../lib/leitura.js';
import { swr } from '../lib/query.js';
import { session } from '../lib/session.svelte.js';
import ItemForm from './leitura/ItemForm.svelte';

const PAGE = 60;

let items = $state<ReadingItem[]>([]);
let loading = $state(true);
let error = $state('');
let notice = $state('');
let status = $state<Status | ''>('reading');
let kind = $state<Kind | ''>('');
let query = $state('');
let shown = $state(PAGE);
let open = $state(false);
let editing = $state<ReadingItem | null>(null);
let formKey = $state(0);

const load = async (): Promise<void> => {
  await swr('reading.items', () => request<{ items: ReadingItem[] }>('/api/reading/items'), (s) => {
    if (s.data) items = s.data.items;
    if (s.error) error = messageFor(s.error);
    else if (!s.loading) error = '';
    if (!s.loading) loading = false;
  });
};
$effect(() => {
  void load();
});

const byStatus = $derived(countByStatus(items, { kind: kind || undefined, query }));
const byKind = $derived(countByKind(items, { status: status || undefined, query }));
const rows = $derived(sortItems(filterItems(items, { status: status || undefined, kind: kind || undefined, query })));
$effect(() => {
  void status;
  void kind;
  void query;
  shown = PAGE;
});

const edit = (i: ReadingItem | null): void => {
  editing = i;
  formKey++;
  open = true;
};
const done = async (r: WriteResult): Promise<void> => {
  notice = r === 'queued' ? 'Offline: salvo neste aparelho, será enviado depois.' : '';
  open = false;
  await load();
};
const remove = async (i: ReadingItem): Promise<void> => {
  if (!window.confirm(`Apagar “${i.title}”?`)) return;
  try {
    await done(await write(`reading:${i.id}`, 'DELETE', `/api/reading/items/${i.id}?rev=${i.rev}`));
  } catch (e) {
    error = messageFor(e);
    await load();
  }
};
const next = async (i: ReadingItem): Promise<void> => {
  try {
    await done(await write(`reading:${i.id}`, 'PATCH', `/api/reading/items/${i.id}`, { progress: i.progress + 1 }, i.rev));
  } catch (e) {
    error = messageFor(e);
    await load();
  }
};
</script>

{#if notice || session.offline}
  <p class="msg" role="status">{notice || 'Offline: salvo neste aparelho.'}</p>
{/if}
{#if error && !items.length}<p class="msg bad" role="alert">{error}</p>{/if}

{#if loading && !items.length}
  <p class="mu" role="status">Carregando…</p>
{:else}
  <div class="acts-row">
    <button class="btn" type="button" onclick={() => edit(null)}>+ Adicionar</button>
  </div>
  <div class="chips" role="group" aria-label="Status">
    {#each STATUSES as s (s)}
      <button type="button" class="chip" aria-pressed={status === s} onclick={() => (status = status === s ? '' : s)}>
        {STATUS_LABEL[s]} · {byStatus[s]}
      </button>
    {/each}
  </div>
  <div class="chips" role="group" aria-label="Tipo">
    {#each KINDS as k (k)}
      <button type="button" class="chip" aria-pressed={kind === k} onclick={() => (kind = kind === k ? '' : k)}>
        {KIND_LABEL[k]} · {byKind[k]}
      </button>
    {/each}
  </div>
  <label class="field" for="rd-q"><span class="lab">Buscar</span><input id="rd-q" type="search" autocomplete="off" bind:value={query} /></label>

  {#if !rows.length}
    <EmptyState title={items.length ? 'Nada com esse filtro.' : 'Nada na lista ainda.'}>
      {items.length ? 'Troque o status, o tipo ou a busca.' : 'Use “+ Adicionar” ou peça ao Claude para sincronizar o AniList.'}
    </EmptyState>
  {:else}
    <ul class="list">
      {#each rows.slice(0, shown) as i (i.id)}
        <li>
          <div class="main">
            {#if i.url}
              <a href={i.url} target="_blank" rel="noopener noreferrer">{i.title}</a>
            {:else}
              <span>{i.title}</span>
            {/if}
            <div class="sub">
              {KIND_LABEL[i.kind as Kind]} · {progressText(i)}{#if i.score != null} · ★ {scoreText(i.score)}{/if}{#if status === ''} · {STATUS_LABEL[i.status as Status]}{/if}
            </div>
          </div>
          <div class="acts">
            {#if i.source === 'manual'}
              {#if i.status === 'reading' || i.status === 'rereading'}
                <button type="button" onclick={() => next(i)} aria-label={`Mais um capítulo de ${i.title}`}>+1</button>
              {/if}
              <button type="button" onclick={() => edit(i)}>Editar</button>
            {:else}
              <Pill>AniList</Pill>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
    {#if rows.length > shown}
      <div class="acts-row">
        <button class="btn ghost" type="button" onclick={() => (shown += PAGE)}>Mostrar mais ({rows.length - shown})</button>
      </div>
    {/if}
  {/if}
{/if}

<Sheet bind:open title={editing ? 'Editar leitura' : 'Nova leitura'}>
  {#key formKey}
    {#if open}
      <ItemForm {editing} ondone={done} oncancel={() => (open = false)} ondelete={remove} />
    {/if}
  {/key}
</Sheet>
