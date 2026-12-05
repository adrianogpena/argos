<script lang="ts">
import { parseNum, toCents } from '@argos/core/base';

let {
  cents = $bindable(null),
  label,
  id,
  onchange,
}: { cents: number | null; label: string; id: string; onchange?: (c: number | null) => void } = $props();
let text = $state(cents === null ? '' : (cents / 100).toFixed(2).replace('.', ','));

const sync = () => {
  const n = parseNum(text);
  cents = Number.isNaN(n) ? null : toCents(n);
  onchange?.(cents);
};
const tidy = () => {
  sync();
  text = cents === null ? text : (cents / 100).toFixed(2).replace('.', ',');
};
</script>

<label class="field" for={id}>
  <span class="lab">{label}</span>
  <input {id} type="text" inputmode="decimal" autocomplete="off" bind:value={text} oninput={sync} onblur={tidy} />
</label>
