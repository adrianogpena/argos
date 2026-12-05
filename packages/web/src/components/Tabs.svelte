<script lang="ts">
interface Item {
  id: string;
  label: string;
}
let { items, value = $bindable(), label }: { items: Item[]; value: string; label: string } = $props();
let buttons: HTMLButtonElement[] = $state([]);

const move = (i: number) => {
  const n = (i + items.length) % items.length;
  value = (items[n] as Item).id;
  buttons[n]?.focus();
};
const onkey = (e: KeyboardEvent, i: number) => {
  if (e.key === 'ArrowRight') move(i + 1);
  else if (e.key === 'ArrowLeft') move(i - 1);
  else if (e.key === 'Home') move(0);
  else if (e.key === 'End') move(items.length - 1);
  else return;
  e.preventDefault();
};
</script>

<div class="seg" role="tablist" aria-label={label}>
  {#each items as it, i (it.id)}
    <button
      bind:this={buttons[i]}
      type="button"
      role="tab"
      id={`tab-${it.id}`}
      aria-selected={value === it.id}
      tabindex={value === it.id ? 0 : -1}
      onclick={() => (value = it.id)}
      onkeydown={(e) => onkey(e, i)}>{it.label}</button>
  {/each}
</div>
