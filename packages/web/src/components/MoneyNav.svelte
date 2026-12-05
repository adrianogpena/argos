<script lang="ts">
import { router } from '../lib/router.svelte.js';

const ITEMS = [
  { href: '/gastos', label: 'Resumo', path: 'gastos' },
  { href: '/cartao', label: 'Cartão', path: 'cartao' },
  { href: '/faturas', label: 'Faturas', path: 'faturas' },
];
const here = $derived(router.path.split('/')[1] ?? '');
</script>

<div class="seg moneynav" role="group" aria-label="Dinheiro">
  {#each ITEMS as it (it.path)}
    <a href={it.href} aria-current={here === it.path ? 'page' : undefined}>{it.label}</a>
  {/each}
</div>
