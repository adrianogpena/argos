<script lang="ts">
import { messageFor } from '../../lib/api.js';
import { write, writeData, type WriteResult } from '../../lib/gastos-write.js';
import { buildMember, type MemberItem } from '../../lib/saude.js';

let {
  editing,
  ondone,
  oncancel,
  ondelete,
}: {
  editing: MemberItem | null;
  ondone: (r: WriteResult, memberId?: string) => void;
  oncancel: () => void;
  ondelete: (m: MemberItem) => void;
} = $props();

// svelte-ignore state_referenced_locally
let name = $state(editing?.name ?? '');
// svelte-ignore state_referenced_locally
let kind = $state<string>(editing?.kind ?? 'human');
// svelte-ignore state_referenced_locally
let birth = $state(editing?.birth ?? '');
// svelte-ignore state_referenced_locally
let species = $state(editing?.species ?? '');
// svelte-ignore state_referenced_locally
let sex = $state(editing?.sex ?? '');
// svelte-ignore state_referenced_locally
let notes = $state(editing?.notes ?? '');
let error = $state('');
let busy = $state(false);

const submit = async (e: Event): Promise<void> => {
  e.preventDefault();
  const r = buildMember({ name, kind, birth, species, sex, notes });
  if (!r.ok) return void (error = r.message);
  busy = true;
  try {
    if (editing) {
      ondone(await write(`health-member:${editing.id}`, 'PATCH', `/api/health/members/${editing.id}`, r.body, editing.rev), editing.id);
    } else {
      const res = await writeData<{ id?: string }>(`health-member:new:${r.body.name}`, 'POST', '/api/health/members', r.body);
      ondone(res.result, res.data?.id);
    }
  } catch (err) {
    error = messageFor(err);
    busy = false;
  }
};
</script>

<form onsubmit={submit} novalidate>
  <label class="field" for="mf-name"><span class="lab">Nome</span><input id="mf-name" maxlength="40" autocomplete="off" bind:value={name} required /></label>
  <div class="two">
    <label class="field" for="mf-kind">
      <span class="lab">Tipo</span>
      <select id="mf-kind" bind:value={kind}><option value="human">Pessoa</option><option value="pet">Bicho</option></select>
    </label>
    <label class="field" for="mf-birth"><span class="lab">Nascimento</span><input id="mf-birth" type="date" bind:value={birth} /></label>
  </div>
  <div class="two">
    <label class="field" for="mf-species"><span class="lab">Espécie (bicho)</span><input id="mf-species" maxlength="30" autocomplete="off" bind:value={species} /></label>
    <label class="field" for="mf-sex"><span class="lab">Sexo</span><input id="mf-sex" maxlength="10" autocomplete="off" bind:value={sex} /></label>
  </div>
  <label class="field" for="mf-notes"><span class="lab">Observações</span><textarea id="mf-notes" rows="2" maxlength="300" bind:value={notes}></textarea></label>
  {#if error}<p class="msg bad" role="alert">{error}</p>{/if}
  <div class="actions">
    {#if editing}<button class="btn danger" type="button" onclick={() => editing && ondelete(editing)}>Apagar</button>{/if}
    <button class="btn ghost" type="button" onclick={oncancel}>Cancelar</button>
    <button class="btn" type="submit" disabled={busy}>Salvar</button>
  </div>
</form>
