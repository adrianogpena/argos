<script lang="ts">
import { addMonths } from '@argos/core/base';
import EmptyState from '../../components/EmptyState.svelte';
import Tiles from '../../components/Tiles.svelte';
import { messageFor, request } from '../../lib/api.js';
import type { PriceVolume, ReceiptsReport } from '../../lib/faturas.js';
import { eur, monthName, pct, sgn } from '../../lib/format.js';
import { type QueryState, swr } from '../../lib/query.js';

let { month }: { month: string } = $props();

let rep: QueryState<ReceiptsReport & { ok: true }> = $state({ data: undefined, savedAt: null, loading: true, error: null });
let pv: QueryState<PriceVolume & { ok: true }> = $state({ data: undefined, savedAt: null, loading: true, error: null });
let mine = 0;

$effect(() => {
  const m = month;
  const id = ++mine;
  const prev = addMonths(m, -1);
  void swr(`receipts.report.${m}`, () => request<ReceiptsReport & { ok: true }>(`/api/reports/receipts?month=${m}`), (s) => {
    if (id === mine) rep = s;
  });
  void swr(`receipts.pv.${prev}.${m}`, () => request<PriceVolume & { ok: true }>(`/api/reports/receipts/price-volume?a=${prev}&b=${m}`), (s) => {
    if (id === mine) pv = s;
  });
});

const report = $derived(rep.data && rep.data.month === month ? rep.data : undefined);
const paid = $derived(report?.stores.reduce((s, x) => s + x.paidCents, 0) ?? 0);
const nReceipts = $derived(report?.stores.reduce((s, x) => s + x.n, 0) ?? 0);
const need = (k: string): number => report?.needs.find((x) => x.need === k)?.netCents ?? 0;
const needTotal = $derived((report?.needs ?? []).reduce((s, x) => s + x.netCents, 0));
const share = (k: string): string => (needTotal ? pct(need(k) / needTotal) : '–');
const cmp = $derived(pv.data && pv.data.b === month && pv.data.totalACents ? pv.data : undefined);
</script>

{#if rep.error && !report}
  <p class="msg bad" role="alert">{messageFor(rep.error)}</p>
{/if}

{#if !report}
  {#if rep.loading}<p class="mu" role="status">Carregando…</p>{/if}
{:else if !nReceipts}
  <EmptyState title="Sem talões neste mês.">{monthName(month)} não tem itens de mercado no Argos.</EmptyState>
{:else}
  <div class="panel stack">
    <h2>Mercado em {monthName(month)}</h2>
    <Tiles
      items={[
        { k: 'Pago', v: eur(paid), s: `${nReceipts} talões` },
        { k: 'Essencial', v: share('essential'), s: eur(need('essential')) },
        { k: 'Flexível', v: share('flexible'), s: eur(need('flexible')) },
        { k: 'Sem tipo', v: share(''), s: eur(need('')) },
      ]}
    />
    {#if report.unlinked}<p class="tag">{report.unlinked} talão(ões) sem gasto ligado em Gastos.</p>{/if}
  </div>

  <div class="panel stack">
    <h2>Por categoria</h2>
    <ul class="list">
      {#each report.categories as c (c.category)}
        <li><span class="main">{c.category || 'Sem categoria'}</span><span class="num">{eur(c.netCents)}</span></li>
      {/each}
    </ul>
  </div>

  <div class="panel stack">
    <h2>Por loja</h2>
    <ul class="list">
      {#each report.stores as s (s.store)}
        <li><span class="main">{s.store}<span class="sub"> {s.n} talões{s.savingsCents ? ` · poupou ${eur(s.savingsCents)}` : ''}</span></span><span class="num">{eur(s.paidCents)}</span></li>
      {/each}
    </ul>
  </div>

  {#if cmp}
    <div class="panel stack">
      <h2>Preço × quantidade (contra {monthName(addMonths(month, -1))})</h2>
      <Tiles
        items={[
          { k: 'Diferença', v: sgn(cmp.diffCents) },
          { k: 'Efeito do preço', v: sgn(cmp.priceCents) },
          { k: 'Efeito da quantidade', v: sgn(cmp.volumeCents) },
          { k: 'Produtos novos', v: sgn(cmp.newProductsCents), s: `deixados: ${sgn(cmp.droppedCents)}` },
        ]}
      />
      {#if cmp.common.length}
        <ul class="list">
          {#each cmp.common as c (c.key)}
            <li><span class="main">{c.name}</span><span class="num">{sgn(c.priceEffectCents)}</span></li>
          {/each}
        </ul>
        <p class="tag">Produtos comprados nos dois meses, na mesma loja; o valor é o efeito do preço.</p>
      {/if}
    </div>
  {/if}
{/if}
