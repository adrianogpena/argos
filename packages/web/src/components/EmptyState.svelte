<script lang="ts">
import type { Snippet } from 'svelte';

let { title, children }: { title: string; children?: Snippet } = $props();
</script>

<section class="panel empty">
  <h2>{title}</h2>
  {#if children}<p class="mu">{@render children()}</p>{/if}
</section>
