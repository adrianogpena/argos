<script lang="ts">
import { Core } from '@argos/core/transport';
import type { BusLine } from '../../lib/bus-setup.js';
import { type Dir, loadFromStcp } from '../../lib/linha.js';
import { StcpError } from '../../lib/stcp.js';

let { onadd, oncancel }: { onadd: (l: BusLine) => void; oncancel: () => void } = $props();

let mode = $state<'api' | 'paste'>('api');
let short = $state('');
let probe = $state('');
let rid = $state('');
let dirname = $state('');
let list = $state('');
let colorIn = $state('');
let msg = $state('');
let bad = $state(false);
let busy = $state(false);

const parsed = $derived(Core.parseStopList(list));

const explain = (e: unknown): string => (e instanceof StcpError || e instanceof Error ? e.message : String(e));

const go = async (): Promise<void> => {
  const s = short.trim().toUpperCase();
  if (!s) {
    bad = true;
    msg = 'Informe o número da linha.';
    return;
  }
  const base: BusLine = {
    key: `l${Date.now().toString(36)}`,
    kind: 'stcp',
    short: s,
    routeId: null,
    color: Core.normColor(colorIn) ?? '',
    probe: probe.trim().toUpperCase(),
    activeDir: 0,
  };
  busy = true;
  try {
    if (mode === 'paste') {
      if (parsed.length < 2) throw new Error('Cole pelo menos duas paragens, uma por linha, cada uma com seu código.');
      const d: Dir = { id: 'paste', name: dirname.trim() || (parsed[parsed.length - 1]?.name ?? ''), stops: parsed, myStop: null };
      base.dirs = [d];
      base.probe = base.probe || parsed[0]?.code || '';
    } else {
      bad = false;
      msg = 'Consultando a STCP…';
      const r = await loadFromStcp({ short: s, probe: String(base.probe), routeId: rid });
      Object.assign(base, { routeId: r.rid, dirs: r.dirs, color: base.color || r.color });
    }
    base.color = base.color || '#F5D24C';
    onadd(base);
  } catch (e) {
    bad = true;
    msg = explain(e) + (mode === 'api' ? ' Você pode mudar para "Colar paragens".' : '');
    busy = false;
  }
};
</script>

<p class="mu">Busque a lista de paragens na STCP ou cole uma você mesmo.</p>
<div class="seg" role="group" aria-label="Origem">
  <button type="button" aria-pressed={mode === 'api'} onclick={() => (mode = 'api')}>Da STCP</button>
  <button type="button" aria-pressed={mode === 'paste'} onclick={() => (mode = 'paste')}>Colar paragens</button>
</div>
<label class="field"><span>Número da linha</span><input bind:value={short} placeholder="ex.: 200" autocomplete="off" autocapitalize="characters" /></label>
{#if mode === 'api'}
  <label class="field"><span>Um código de paragem desta linha</span><input bind:value={probe} placeholder="ex.: ABC1" autocomplete="off" autocapitalize="characters" /></label>
  <label class="field"><span>…ou o route_id interno, se souber</span><input bind:value={rid} placeholder="opcional" autocomplete="off" /></label>
{:else}
  <label class="field"><span>Nome do sentido</span><input bind:value={dirname} placeholder="Matosinhos (Mercado)" autocomplete="off" /></label>
  <label class="field"><span>Paragens em ordem, uma por linha</span>
    <textarea bind:value={list} rows="6" placeholder={'BLRB2 Bolhão\nBLFZ1 Bolhão (Firmeza)\nJN3 Jornal de Notícias'}></textarea></label>
  {#if list.trim()}
    <div class="preview">
      {#each parsed as x, i (x.code + i)}<div><span class="mu">{x.code}</span> {i + 1}. {x.name}</div>{:else}<div>Nenhuma paragem reconhecida ainda.</div>{/each}
    </div>
  {/if}
{/if}
<label class="field"><span>Cor da linha</span><input bind:value={colorIn} placeholder="#F5D24C (preenchida pela STCP quando disponível)" autocomplete="off" /></label>
{#if msg}<p class={`msg${bad ? ' bad' : ''}`} role="status">{msg}</p>{/if}
<div class="acts-row">
  <button class="btn ghost" type="button" onclick={oncancel}>Cancelar</button>
  <button class="btn" type="button" disabled={busy} onclick={go}>Adicionar linha</button>
</div>
