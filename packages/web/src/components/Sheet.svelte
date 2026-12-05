<script lang="ts">
import type { Snippet } from 'svelte';

let { open = $bindable(false), title, children }: { open: boolean; title: string; children: Snippet } = $props();
let dlg: HTMLDialogElement | undefined = $state();
const uid = $props.id();

$effect(() => {
  if (!dlg) return;
  if (open && !dlg.open) dlg.showModal();
  else if (!open && dlg.open) dlg.close();
});
</script>

<dialog bind:this={dlg} aria-labelledby="{uid}-title" onclose={() => (open = false)}>
  <div class="sheet">
    <h3 id="{uid}-title">{title}</h3>
    {@render children()}
  </div>
</dialog>
