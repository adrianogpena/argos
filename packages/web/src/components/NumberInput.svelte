<script lang="ts">
import { parseNum } from '@argos/core/base';

let {
  value = $bindable(null),
  label,
  id,
  unit = '',
}: { value: number | null; label: string; id: string; unit?: string } = $props();
let text = $state(value === null ? '' : String(value).replace('.', ','));

const sync = () => {
  const n = parseNum(text);
  value = Number.isNaN(n) ? null : n;
};
</script>

<label class="field" for={id}>
  <span class="lab">{label}{unit ? ` (${unit})` : ''}</span>
  <input {id} type="text" inputmode="decimal" autocomplete="off" bind:value={text} oninput={sync} />
</label>
