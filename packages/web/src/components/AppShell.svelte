<script lang="ts">
import type { Snippet } from 'svelte';
import { hhmm } from '../lib/query.js';
import { router } from '../lib/router.svelte.js';
import { TABS } from '../lib/routes.js';
import { session, unpair } from '../lib/session.svelte.js';
import ThemeToggle from './ThemeToggle.svelte';
import Tip from './Tip.svelte';

let { children }: { children: Snippet } = $props();
let heading: HTMLHeadingElement | undefined = $state();
let announce = $state('');

$effect(() => {
  const title = router.title;
  void router.path;
  announce = title;
  heading?.focus({ preventScroll: true });
});
</script>

<nav class="nav" aria-label="Principal">
  <a class="nav-brand" href="/">Argos</a>
  <div class="nav-links">
    {#each TABS as t (t.tab)}
      <a href={t.href} aria-current={router.tab === t.tab ? 'page' : undefined}>{t.label}</a>
    {/each}
  </div>
</nav>

<main class="wrap">
  <div class="head">
    <h1 bind:this={heading} tabindex="-1">{router.title}</h1>
    <span class="mu when">
      {#if session.savedAt && session.offline}dados salvos de {hhmm(session.savedAt)}{/if}
    </span>
    <a class="icon-btn" href="/sobre" aria-label="Sobre e configurações" title="Sobre">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.01" /></svg>
    </a>
    <ThemeToggle />
  </div>

  <div class="banners">
    {#if session.tokenError}
      <p class="banner bad" role="alert">
        Este aparelho foi recusado (token inválido ou revogado).
        <button class="btn ghost" type="button" onclick={() => void unpair()}>Parear de novo</button>
      </p>
    {/if}
    {#if session.mode === 'mirror'}
      <p class="banner" role="status">Espelho do Argos atual — somente leitura.</p>
    {/if}
    {#if session.offline}
      <p class="banner" role="status">Sem conexão{session.savedAt ? `: dados salvos de ${hhmm(session.savedAt)}` : ''}.</p>
    {/if}
    {#if session.pending > 0}
      <p class="banner" role="status">{session.pending} alteração(ões) aguardando envio.</p>
    {/if}
    {#if session.update}
      <p class="banner" role="status">
        Nova versão disponível.
        <button class="btn ghost" type="button" onclick={() => session.update?.()}>Recarregar</button>
      </p>
    {/if}
  </div>

  <div class="stack">{@render children()}</div>
  <p class="sr-only" aria-live="polite">{announce}</p>
  <Tip />
</main>
