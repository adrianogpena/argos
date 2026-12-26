<script lang="ts">
import { KIND_LABEL, KINDS, STATUS_LABEL, STATUSES } from '@argos/core/reading';
import { messageFor } from '../../lib/api.js';
import { write, type WriteResult } from '../../lib/gastos-write.js';
import { buildItem, emptyForm, formOf, type ReadingItem } from '../../lib/leitura.js';

let {
  editing,
  ondone,
  oncancel,
  ondelete,
}: {
  editing: ReadingItem | null;
  ondone: (r: WriteResult) => void;
  oncancel: () => void;
  ondelete: (i: ReadingItem) => void;
} = $props();

// svelte-ignore state_referenced_locally
let f = $state(editing ? formOf(editing) : emptyForm());
let error = $state('');
let busy = $state(false);

const submit = async (e: Event): Promise<void> => {
  e.preventDefault();
  const r = buildItem(f);
  if (!r.ok) return void (error = r.message);
  busy = true;
  try {
    ondone(
      editing
        ? await write(`reading:${editing.id}`, 'PATCH', `/api/reading/items/${editing.id}`, r.body, editing.rev)
        : await write(`reading:new:${f.title.trim()}`, 'POST', '/api/reading/items', r.body),
    );
  } catch (err) {
    error = messageFor(err);
    busy = false;
  }
};
</script>

<form onsubmit={submit} novalidate>
  <label class="field" for="rd-title"><span class="lab">Título</span><input id="rd-title" maxlength="200" autocomplete="off" bind:value={f.title} required /></label>
  <div class="two">
    <label class="field" for="rd-kind">
      <span class="lab">Tipo</span>
      <select id="rd-kind" bind:value={f.kind}>{#each KINDS as k (k)}<option value={k}>{KIND_LABEL[k]}</option>{/each}</select>
    </label>
    <label class="field" for="rd-status">
      <span class="lab">Status</span>
      <select id="rd-status" bind:value={f.status}>{#each STATUSES as s (s)}<option value={s}>{STATUS_LABEL[s]}</option>{/each}</select>
    </label>
  </div>
  <div class="two">
    <label class="field" for="rd-progress"><span class="lab">Capítulo atual</span><input id="rd-progress" inputmode="numeric" autocomplete="off" bind:value={f.progress} /></label>
    <label class="field" for="rd-total"><span class="lab">Total de capítulos</span><input id="rd-total" inputmode="numeric" autocomplete="off" bind:value={f.totalChapters} /></label>
  </div>
  <div class="two">
    <label class="field" for="rd-score"><span class="lab">Nota (0 a 10)</span><input id="rd-score" inputmode="decimal" autocomplete="off" bind:value={f.score} /></label>
    <label class="field" for="rd-url"><span class="lab">Link (https)</span><input id="rd-url" type="url" maxlength="300" autocomplete="off" bind:value={f.url} /></label>
  </div>
  <label class="field" for="rd-notes"><span class="lab">Observações</span><textarea id="rd-notes" rows="2" maxlength="300" bind:value={f.notes}></textarea></label>
  {#if error}<p class="msg bad" role="alert">{error}</p>{/if}
  <div class="actions">
    {#if editing}<button class="btn danger" type="button" onclick={() => editing && ondelete(editing)}>Apagar</button>{/if}
    <button class="btn ghost" type="button" onclick={oncancel}>Cancelar</button>
    <button class="btn" type="submit" disabled={busy}>Salvar</button>
  </div>
</form>
