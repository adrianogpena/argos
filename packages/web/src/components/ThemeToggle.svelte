<script lang="ts">
import { applyTheme, getTheme, nextTheme, setTheme, THEME_LABEL, type Theme } from '../lib/theme.js';

let theme: Theme = $state(getTheme());

const toggle = () => {
  theme = nextTheme(theme);
  setTheme(theme);
};
$effect(() => applyTheme(theme));
</script>

<button class="theme-btn" type="button" onclick={toggle} aria-label={`Tema: ${THEME_LABEL[theme]}. Toque para mudar.`} title={`Tema: ${THEME_LABEL[theme]}`}>
  {#if theme === 'auto'}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" /></svg>
  {:else if theme === 'light'}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
  {:else}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></svg>
  {/if}
</button>
