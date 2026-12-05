<script lang="ts">
import { Core } from '@argos/core/transport';
import type { BusLine } from '../../lib/bus-setup.js';
import { type Dir, loadFromStcp } from '../../lib/linha.js';

let {
  line,
  onsave,
  onremove,
  onclose,
}: { line: BusLine; onsave: () => void; onremove: () => void; onclose: () => void } = $props();

// svelte-ignore state_referenced_locally
let color = $state(String(line.color ?? ''));
// svelte-ignore state_referenced_locally
let probe = $state(String(line.probe ?? (line.dirs as Dir[] | undefined)?.[0]?.stops[0]?.code ?? ''));
let msg = $state('');
let bad = $state(false);
const dirs = $derived((line.dirs ?? []) as Dir[]);

const save = (): void => {
  const c = Core.normColor(color);
  if (color && !c) {
    bad = true;
    msg = 'Use uma cor hexadecimal como #F5D24C.';
    return;
  }
  if (c) line.color = c;
  const p = probe.trim().toUpperCase();
  if (p) line.probe = p;
  onsave();
  onclose();
};

/** "Recarregar da STCP" preservando a minha paragem (T-10). */
const reload = async (): Promise<void> => {
  bad = false;
  msg = 'Consultando a STCP…';
  try {
    const r = await loadFromStcp({ short: String(line.short), probe: probe.trim().toUpperCase(), routeId: (line.routeId as string | null) ?? null });
    const mine = new Set(dirs.map((d) => d.myStop).filter(Boolean));
    for (const d of r.dirs) {
      const hit = d.stops.find((s) => mine.has(s.id));
      if (hit) d.myStop = hit.id;
    }
    const keep = r.dirs.findIndex((d) => d.myStop);
    Object.assign(line, { routeId: r.rid, dirs: r.dirs, color: line.color || r.color, probe: probe.trim().toUpperCase() || line.probe, activeDir: Math.max(0, keep) });
    onsave();
    msg = `${r.dirs.length} sentido(s) carregado(s), route_id ${r.rid}.`;
  } catch (e) {
    bad = true;
    msg = e instanceof Error ? e.message : String(e);
  }
};
</script>

<p class="mu">{dirs.length} {dirs.length > 1 ? 'sentidos carregados' : 'sentido carregado'}{line.routeId ? ` · route_id ${line.routeId}` : ''}.</p>
<label class="field"><span>Cor da linha</span><input bind:value={color} autocomplete="off" /></label>
<label class="field"><span>Código de paragem para buscar o percurso (para atualizar pela STCP)</span><input bind:value={probe} autocomplete="off" autocapitalize="characters" /></label>
{#if msg}<p class={`msg${bad ? ' bad' : ' good'}`} role="status">{msg}</p>{/if}
<div class="acts-row"><button class="btn ghost" type="button" onclick={reload}>Recarregar da STCP</button></div>
<div class="acts-row">
  <button class="btn ghost del" type="button" onclick={() => window.confirm(`Remover a linha ${line.short}?`) && onremove()}>Remover linha</button>
  <button class="btn" type="button" onclick={save}>Salvar</button>
</div>
