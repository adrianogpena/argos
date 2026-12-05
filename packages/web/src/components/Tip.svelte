<script lang="ts">
import { tip } from '../lib/tip.svelte.js';
</script>

{#if tip.on}
  <div class="tip" style:left={`${tip.x}px`} style:top={`${tip.y}px`} role="presentation">{tip.text}</div>
{/if}
