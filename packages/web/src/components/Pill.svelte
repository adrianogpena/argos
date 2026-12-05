<script lang="ts">
import type { Snippet } from 'svelte';

let { tone = '', children }: { tone?: '' | 'overdue' | 'soon'; children: Snippet } = $props();
</script>

<span class={`pill ${tone}`}>{@render children()}</span>
