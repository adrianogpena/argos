<script lang="ts">
import { overview, refOf, SECTIONS, shown, TESTS, testSeries } from '@argos/core/health';
import EmptyState from '../../components/EmptyState.svelte';
import Pill from '../../components/Pill.svelte';
import TrendChart from '../../components/TrendChart.svelte';
import { dateBR } from '../../lib/format.js';
import { type ExamItem, type ExamResult, examTitle, fmtN, type MemberItem } from '../../lib/saude.js';

let { member, exams, results }: { member: MemberItem; exams: ExamItem[]; results: ExamResult[] } = $props();

const rows = $derived(overview(results, member.id));
let picked = $state<string | null>(null);
const testSel = $derived(rows.some((r) => r.test === picked) ? picked : (rows[0]?.test ?? null));
const unit = (x: { unit: string }): string => (x.unit ? ` ${x.unit}` : '');
const STATUS = { ok: ['', 'Normal'], high: ['high', 'Acima'], low: ['low', 'Abaixo'] } as const;
const badge = (o: (typeof rows)[number]): { cls: string; text: string } | null => {
  if (!o.status) return null;
  const edge = o.status === 'high' && o.ref?.highExcl && o.last.value === o.ref.high;
  return edge ? { cls: 'edge', text: 'No limite' } : { cls: STATUS[o.status][0], text: STATUS[o.status][1] };
};

const def = $derived(testSel ? TESTS[testSel as keyof typeof TESTS] : null);
const s = $derived(testSel ? testSeries(results, member.id, testSel) : []);
const ref = $derived(refOf(s));
const pts = $derived(
  s.filter((x) => x.value != null).map((x) => ({ date: x.date, value: x.value as number, text: `${shown(x)}${unit(x)}` })),
);
const mine = $derived(exams.filter((e) => e.member === member.id).sort((a, b) => b.date.localeCompare(a.date)));
</script>

<div class="stack">
  <div class="panel">
    {#if rows.length}
      {#each SECTIONS as sec (sec)}
        {@const part = rows.filter((r) => r.def.section === sec)}
        {#if part.length}
          <h2>{sec}</h2>
          <ul class="list">
            {#each part as o (o.test)}
              {@const b = badge(o)}
              <li>
                <div class="main">
                  <b>{o.def.short}</b>
                  <div class="sub">
                    {dateBR(o.last.date)}{#if o.change != null && o.change !== 0 && o.prev} · {o.change > 0 ? '▲' : '▼'} {fmtN(Math.abs(o.change), o.def.decimals)} desde {dateBR(o.prev.date)}{/if}{#if o.ref?.refText} · ref. {o.ref.refText}{/if}
                  </div>
                </div>
                <span class="num">{shown(o.last)}{unit(o.last)}</span>
                {#if b}<Pill tone={b.cls as '' | 'overdue' | 'soon'}>{b.text}</Pill>{/if}
                <button type="button" aria-pressed={o.test === testSel} onclick={() => (picked = o.test)}>O que é</button>
              </li>
            {/each}
          </ul>
        {/if}
      {/each}
    {:else}
      <h2>Exames</h2>
      <p class="hint">Nenhum exame deste cadastro ainda. Peça ao Claude para importar um laudo em PDF.</p>
    {/if}
  </div>

  {#if def && testSel}
    <div class="panel explain">
      <h2>{def.name}</h2>
      {#if pts.length}
        <TrendChart title={def.short} points={pts} fmt={(v) => fmtN(v, def.decimals)} low={ref?.low} high={ref?.high} />
      {:else}
        <p class="mu">Resultado qualitativo: sem gráfico.</p>
      {/if}
      <h3>O que mede</h3>
      <p>{def.what}</p>
      <h3>Como ler</h3>
      <p>{def.read}</p>
      {#if ref?.refText}
        <h3>Referência do laudo</h3>
        <p>{ref.refText}{unit(ref)}</p>
      {/if}
      <h3>Histórico</h3>
      <ul class="list">
        {#each [...s].reverse() as x (x.id)}
          <li><div class="main"><span class="num">{shown(x)}{unit(x)}</span><div class="sub">{dateBR(x.date)}</div></div></li>
        {/each}
      </ul>
    </div>
  {/if}

  <div class="panel">
    <h2>Laudos</h2>
    <ul class="list">
      {#each mine as e (e.id)}
        <li>
          <div class="main">
            <span class="num">{dateBR(e.date)}</span>
            <div class="sub">{examTitle(e)}{e.issued ? ` · emitido em ${dateBR(e.issued)}` : ''}</div>
          </div>
        </li>
      {:else}
        <li class="mu">Nenhum laudo.</li>
      {/each}
    </ul>
    <p class="hint">Os laudos são importados pelo Claude a partir do PDF (ferramenta <code>health_import_exam</code>); aqui só se consulta.</p>
  </div>
</div>
