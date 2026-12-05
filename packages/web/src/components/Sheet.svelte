<script lang="ts">
import type { Snippet } from 'svelte';

let { open = $bindable(false), title, children }: { open: boolean; title: string; children: Snippet } = $props();
let dlg: HTMLDialogElement | undefined = $state();

$effect(() => {
  if (!dlg) return;
  if (open && !dlg.open) dlg.showModal();
  else if (!open && dlg.open) dlg.close();
});
</script>

<dialog bind:this={dlg} aria-labelledby="sheet-title" onclose={() => (open = false)}>
  <div class="sheet">
    <h3 id="sheet-title">{title}</h3>
    {@render children()}
  </div>
</dialog>
