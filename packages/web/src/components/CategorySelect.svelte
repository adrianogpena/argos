<script lang="ts">
let {
  value = $bindable(''),
  options,
  label,
  id,
}: { value: string; options: string[]; label: string; id: string } = $props();
const NEW = '__new__';
let adding = $state(false);
let draft = $state('');

const onchange = (e: Event) => {
  const v = (e.currentTarget as HTMLSelectElement).value;
  if (v === NEW) {
    adding = true;
    return;
  }
  value = v;
};
const commit = () => {
  const name = draft.trim();
  if (name) value = name;
  adding = false;
  draft = '';
};
const all = $derived(value && !options.includes(value) ? [...options, value] : options);
</script>

<label class="field" for={id}>
  <span class="lab">{label}</span>
  <select {id} {value} {onchange}>
    {#each all as o (o)}<option value={o}>{o}</option>{/each}
    <option value={NEW}>+ Nova categoria…</option>
  </select>
</label>
{#if adding}
  <div class="field">
    <label class="lab" for={`${id}-new`}>Nova categoria</label>
    <input id={`${id}-new`} type="text" maxlength="40" bind:value={draft} onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), commit())} />
    <button class="btn" type="button" onclick={commit}>Usar</button>
  </div>
{/if}
