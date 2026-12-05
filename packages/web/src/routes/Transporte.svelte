<script lang="ts">
import { Core } from '@argos/core/transport';
import Sheet from '../components/Sheet.svelte';
import { type BusLine, type BusSetup, emptySetup, loadSetup, saveSetup } from '../lib/bus-setup.js';
import { navigate, router } from '../lib/router.svelte.js';
import { readonly } from '../lib/session.svelte.js';
import { inkFor } from '../lib/transporte.js';
import AddLine from './transporte/AddLine.svelte';
import Config from './transporte/Config.svelte';
import LineOptions from './transporte/LineOptions.svelte';
import Linha from './transporte/Linha.svelte';
import LinhaUnir from './transporte/LinhaUnir.svelte';
import Metro from './transporte/Metro.svelte';
import Unir from './transporte/Unir.svelte';

let setup = $state<BusSetup>(emptySetup());
let ready = $state(false);
$effect(() => {
  void loadSetup().then((s) => {
    setup = s;
    ready = true;
  });
});
const persist = (): void => void saveSetup(setup);

const lines = $derived(setup.lines as BusLine[]);
const sub = $derived(router.params.sub ?? '');
const current = $derived(
  sub === 'unir' || sub === 'metro'
    ? null
    : (lines.find((l) => l.key === sub) ?? (sub ? null : (lines.find((l) => l.key === setup.activeLine) ?? lines[0] ?? null))),
);
const tab = $derived(sub === 'unir' || sub === 'metro' ? sub : current ? String(current.key) : 'unir');
$effect(() => {
  if (!ready || !router.path.startsWith('/transporte')) return;
  const want = `/transporte/${tab}`;
  if (router.path !== want) navigate(want, true);
});

const go = (key: string): void => {
  if (key !== 'unir' && key !== 'metro' && setup.activeLine !== key) {
    setup.activeLine = key;
    persist();
  }
  navigate(`/transporte/${key}`);
};

let sheet = $state<'add' | 'config' | 'line' | null>(null);
const open = $derived(sheet !== null);
const close = (): void => {
  sheet = null;
};
const add = (l: BusLine): void => {
  setup.lines = [...setup.lines, l];
  setup.activeLine = String(l.key);
  persist();
  sheet = null;
  navigate(`/transporte/${l.key}`);
};
const removeLine = (l: BusLine): void => {
  setup.lines = setup.lines.filter((x) => x !== l);
  setup.activeLine = (setup.lines[0]?.key as string | undefined) ?? null;
  persist();
  sheet = null;
  navigate(`/transporte/${setup.activeLine ?? 'unir'}`);
};
const favorites = (ids: string[]): void => {
  setup.metroFav = ids;
  persist();
};
const swatch = (l: BusLine): string => Core.normColor(l.color as string) ?? '#F5D24C';
</script>

{#if !ready}
  <p class="mu" role="status">Carregando…</p>
{:else}
  <nav class="tabs-lines" aria-label="Suas linhas">
    {#each lines as l (l.key)}
      <button
        type="button"
        class="tab"
        aria-current={tab === l.key}
        aria-label={l.kind === 'unir' ? String(l.name) : `Linha ${l.short} para ${(l.dirs as { name: string }[] | undefined)?.[Number(l.activeDir ?? 0)]?.name ?? ''}`}
        onclick={() => go(String(l.key))}><span class="sw" style={`background:${swatch(l)};color:${inkFor(swatch(l))}`}>{l.short}</span></button>
    {/each}
    <button type="button" class="tab" aria-current={tab === 'unir'} onclick={() => go('unir')}><span class="sw">Unir</span></button>
    <button type="button" class="tab" aria-current={tab === 'metro'} onclick={() => go('metro')}><span class="sw">Metro</span></button>
    <button type="button" class="tab" onclick={() => (sheet = 'add')}><span class="sw">+ Adicionar linha</span></button>
    <button type="button" class="tab" aria-label="Configurações" onclick={() => (sheet = 'config')}><span class="sw">⚙ Configurações</span></button>
  </nav>
  {#if readonly()}<p class="mu">Espelho: as linhas e a Minha paragem ficam só neste aparelho até a virada.</p>{/if}

  {#if tab === 'metro'}
    <Metro favorites={setup.metroFav} onfavorites={favorites} />
  {:else if tab === 'unir'}
    <Unir {setup} />
  {:else if current?.kind === 'unir'}
    <LinhaUnir line={current} {setup} interval={setup.settings.interval} onsave={persist} onremove={() => removeLine(current)} />
  {:else if current}
    <Linha line={current} settings={setup.settings} onsave={persist} onedit={() => (sheet = 'line')} />
  {:else}
    <section class="panel"><p class="mu empty-line">Nenhuma linha ainda. Adicione uma para começar.</p></section>
  {/if}

  <Sheet {open} title={sheet === 'add' ? 'Adicionar linha' : sheet === 'config' ? 'Configurações' : `Linha ${current?.short ?? ''}`}>
    {#if sheet === 'add'}
      <AddLine onadd={add} oncancel={close} />
    {:else if sheet === 'config'}
      <Config
        {setup}
        onchange={persist}
        onreplace={(s) => { setup = s; persist(); }}
        onreset={() => { setup = emptySetup(); persist(); close(); navigate('/transporte/unir'); }}
        onclose={close} />
    {:else if sheet === 'line' && current}
      <LineOptions line={current} onsave={persist} onremove={() => removeLine(current)} onclose={close} />
    {/if}
  </Sheet>
  <footer class="mu">
    Dados não oficiais do site da STCP, para uso pessoal. Uma requisição por paragem a cada atualização, a cada 30 s ou mais devagar, em pausa enquanto a página está oculta. As posições são deduzidas das estimativas de chegada; a STCP não publica GPS aqui.
  </footer>
{/if}
