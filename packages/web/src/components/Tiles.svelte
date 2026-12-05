<script lang="ts">
interface Tile {
  k: string;
  v: string;
  u?: string;
  s?: string;
}
let { items }: { items: Tile[] } = $props();
</script>

<div class="tiles">
  {#each items as t (t.k)}
    <div class="tile">
      <div class="k">{t.k}</div>
      <div class="v">{t.v}{#if t.u}<span class="u">{t.u}</span>{/if}</div>
      {#if t.s}<div class="s">{t.s}</div>{/if}
    </div>
  {/each}
</div>
