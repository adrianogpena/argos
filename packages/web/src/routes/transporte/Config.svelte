<script lang="ts">
import { onMount } from 'svelte';
import { type BusSetup, exportSetup, importSetup } from '../../lib/bus-setup.js';
import { type Quota, readQuota } from '../../lib/stcp.js';
import { getTheme, setTheme, type Theme } from '../../lib/theme.js';

let {
  setup,
  onchange,
  onreplace,
  onreset,
  onclose,
}: {
  setup: BusSetup;
  onchange: () => void;
  onreplace: (s: BusSetup) => void;
  onreset: () => void;
  onclose: () => void;
} = $props();

let theme = $state<Theme>(getTheme());
let quota = $state<Quota | null>(null);
let msg = $state('');
let bad = $state(false);
let pasting = $state(false);
let pasteText = $state('');
onMount(() => void readQuota().then((q) => (quota = q)));

const OPTS = {
  count: [1, 2, 3],
  interval: [30, 45, 60, 120],
  maxBack: [8, 15, 30],
  ghost: [5, 10, 15],
} as const;
type Key = keyof typeof OPTS;
const pick = (k: Key, v: number): void => {
  setup.settings[k] = v;
  onchange();
};
const label = (k: Key, v: number): string =>
  k === 'interval' ? (v === 120 ? '2 min' : `${v} s`) : k === 'ghost' ? `${v} min` : k === 'maxBack' && v === 8 ? '8 paragens' : String(v);

const copy = async (): Promise<void> => {
  const txt = exportSetup(setup);
  bad = false;
  try {
    await navigator.clipboard.writeText(txt);
    msg = 'Copiado. Cole no Argos em outro aparelho.';
  } catch {
    pasting = true;
    pasteText = txt;
    msg = 'Não consegui copiar sozinho: selecione o texto abaixo.';
  }
};
const apply = (): void => {
  try {
    onreplace(importSetup(pasteText));
    pasting = false;
    pasteText = '';
    bad = false;
    msg = 'Configuração colada.';
    onclose();
  } catch {
    bad = true;
    msg = 'Isso não é uma configuração do Argos.';
  }
};
</script>

{#each [['count', 'Ônibus a acompanhar na minha paragem'], ['interval', 'Atualizar a cada'], ['maxBack', 'Olhar para trás no máximo'], ['ghost', 'Não iniciado se a próxima paragem estiver a mais de']] as [k, title] (k)}
  <div class="field">
    <span class="lab">{title}</span>
    <div class="seg" role="group" aria-label={title}>
      {#each OPTS[k as Key] as v (v)}
        <button type="button" aria-pressed={setup.settings[k as Key] === v} onclick={() => pick(k as Key, v)}>{label(k as Key, v)}</button>
      {/each}
    </div>
  </div>
{/each}
<p class="mu">Menos paragens para trás e intervalo maior significam menos requisições à STCP.</p>
<div class="field">
  <span class="lab">Tema</span>
  <div class="seg" role="group" aria-label="Tema">
    {#each [['auto', 'Sistema'], ['light', 'Claro'], ['dark', 'Escuro']] as [v, t] (v)}
      <button type="button" aria-pressed={theme === v} onclick={() => { theme = v as Theme; setTheme(theme); setup.settings.theme = theme; onchange(); }}>{t}</button>
    {/each}
  </div>
</div>
{#if quota}
  <p class="mu">Hoje neste aparelho: {quota.count} requisições à STCP em {quota.refreshes} atualizações{quota.refreshes ? ` (média ${(quota.count / quota.refreshes).toFixed(1)} por atualização)` : ''}.</p>
{/if}
<div class="acts-row">
  <button class="btn ghost" type="button" onclick={copy}>Copiar minha configuração</button>
  <button class="btn ghost" type="button" onclick={() => (pasting = !pasting)}>Colar uma configuração</button>
</div>
{#if pasting}
  <label class="field"><span>Configuração</span><textarea bind:value={pasteText} rows="5"></textarea></label>
  <div class="acts-row"><button class="btn" type="button" onclick={apply}>Usar esta configuração</button></div>
{/if}
{#if msg}<p class={`msg${bad ? ' bad' : ' good'}`} role="status">{msg}</p>{/if}
<div class="acts-row">
  <button class="btn ghost del" type="button" onclick={() => window.confirm('Remover todas as linhas e configurações?') && onreset()}>Apagar tudo</button>
  <button class="btn" type="button" onclick={onclose}>Pronto</button>
</div>
