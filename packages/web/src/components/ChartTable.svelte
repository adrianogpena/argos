<script lang="ts">
let { caption, head, rows }: { caption: string; head: string[]; rows: string[][] } = $props();
</script>

<table class="sr-only">
  <caption>{caption}</caption>
  <thead><tr>{#each head as h (h)}<th scope="col">{h}</th>{/each}</tr></thead>
  <tbody>
    {#each rows as r, i (i)}
      <tr>{#each r as c, j (j)}<td>{c}</td>{/each}</tr>
    {/each}
  </tbody>
</table>
