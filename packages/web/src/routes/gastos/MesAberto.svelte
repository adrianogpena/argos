<script lang="ts">
import CumulativeChart from '../../components/CumulativeChart.svelte';
import Tiles from '../../components/Tiles.svelte';
import { dayBR, eur, monthName, sgn } from '../../lib/format.js';
import type { ExpensesReport } from '../../lib/gastos.js';

let { report }: { report: ExpensesReport } = $props();

const om = $derived(report.openMonth && report.openMonth.month === report.month ? report.openMonth : null);
const over = $derived(report.vsAverage.filter((c) => c.diffCents >= 100).slice(0, 3));
const stamp = (iso: string): string =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const balanceNote = $derived.by(() => {
  const b = om?.sync?.balance;
  if (!b || b.matches === null) return 'saldo do banco: sem como conferir ainda';
  return b.matches ? 'saldo do banco confere com os lançamentos' : `saldo do banco difere em ${eur(Math.abs(b.diffCents ?? 0))}`;
});
</script>

{#if om}
  <section class="stack">
    {#if om.budget}
      <div class="panel hero">
        <div class="k">Ainda dá para gastar em {monthName(om.month)}</div>
        <div class={`v ${om.budget.remainingCents < 0 ? 'up' : 'down'}`}>{eur(om.budget.remainingCents)}</div>
        <div class="s">
          {#if om.budget.remainingCents >= 0}
            cerca de <b>{eur(om.budget.perDayCents)}</b> por dia nos {om.daysLeft} dias que restam, depois dos fixos que faltam
          {:else}
            já passou do que entrou, contando os fixos que faltam
          {/if}
        </div>
      </div>
      <Tiles items={[
        { k: 'Receita do mês', v: eur(om.budget.incomeCents), s: 'salário que paga este mês' },
        { k: 'Gasto até agora', v: `−${eur(om.budget.spentCents)}`, s: `dia ${om.day} de ${om.dim}` },
        { k: 'Fixos que faltam', v: `−${eur(om.budget.fixedPendingCents)}`, s: `${om.fixed.pending.length} lançamentos` },
      ]} />
    {:else}
      <p class="hint">Sem salário detectado no extrato, então não dá para calcular quanto resta.</p>
    {/if}

    <div class="panel">
      <h2>Ritmo ao longo do mês</h2>
      <CumulativeChart
        title="Gasto acumulado do mês"
        current={om.curve.current}
        previous={om.curve.previous}
        average={om.curve.average}
        projectedCents={om.curve.projectedCents} />
      <p class="hint">A linha tracejada é a previsão de fechar o mês em {eur(om.curve.projectedCents)}.</p>
    </div>

    <div class="panel">
      <h2>Variável contra o típico</h2>
      <div class="fc-r"><span>Variável até o dia {om.day}</span><span class="num"><b>{eur(om.variable.soFarCents)}</b></span></div>
      <div class="fc-r"><span>Típico até o mesmo dia (média de 3 meses)</span><span class="num">{eur(om.variable.typicalSameDayCents)}</span></div>
      <div class="fc-r">
        <span>Diferença</span>
        <span class={`num ${om.variable.diffCents > 0 ? 'up' : 'down'}`}>{sgn(om.variable.diffCents)}</span>
      </div>
      <p class="hint">Variável = tudo o que não é gasto fixo (mercado, restaurantes, compras).</p>
    </div>

    <details class="panel more">
      <summary>
        <span>Fixos do mês</span>
        <span class="num">{eur(om.fixed.paidCents)} pagos · {eur(om.fixed.pendingCents)} a pagar</span>
      </summary>
      {#each om.fixed.pending as f (f.key)}
        <div class="fc-r"><span>{dayBR(f.date)} · {f.name} <span class="mu">· a pagar</span></span><span class="num">{eur(f.amountCents)}</span></div>
      {/each}
      {#each om.fixed.paid as f (f.key)}
        <div class="fc-r"><span>{dayBR(f.date)} · {f.name} <span class="mu">· pago</span></span><span class="num">{eur(f.amountCents)}</span></div>
      {:else}
        {#if !om.fixed.pending.length}<p class="mu">Nenhum fixo detectado.</p>{/if}
      {/each}
    </details>

    <div class="panel">
      <h2>Maiores gastos do mês</h2>
      {#each om.top as t, i (i)}
        <div class="fc-r"><span>{t.name} <span class="mu">· {t.category} · {dayBR(t.date)}</span></span><span class="num">{eur(t.amountCents)}</span></div>
      {:else}
        <p class="mu">Sem gastos variáveis ainda.</p>
      {/each}
      {#if over.length}
        <h3 class="lab">Acima da média</h3>
        {#each over as c (c.category)}
          <div class="fc-r"><span>{c.category}</span><span class="num up">▲ {eur(c.diffCents)}</span></div>
        {/each}
      {/if}
    </div>

    <Tiles items={[
      { k: 'Média por dia', v: eur(om.perDay.currentCents), s: `mês anterior: ${eur(om.perDay.previousCents)}` },
      { k: 'Dias sem gasto', v: String(om.perDay.daysWithoutSpend), s: `de ${om.day} dias` },
    ]} />

    {#if om.card.due || om.card.purchasesCents}
      <div class="panel">
        <h2>Cartão de crédito</h2>
        {#if om.card.due}
          <div class="fc-r">
            <span>Parcela deste mês{om.card.due.date ? ` (vence ${dayBR(om.card.due.date)})` : ''}</span>
            <span class="num">{eur(om.card.due.dueCents)}</span>
          </div>
          <div class="fc-r">
            <span>Já saiu da conta</span>
            <span class="num">{om.card.due.paidCents > 0 ? eur(om.card.due.paidCents) : 'ainda não'}</span>
          </div>
        {/if}
        {#if om.card.purchasesCents}
          <div class="fc-r"><span>Compras no cartão ainda fora de Gastos</span><span class="num">{eur(om.card.purchasesCents)}</span></div>
          <p class="hint">Vistas pela sincronização com o banco; entram em Gastos quando o extrato do cartão for importado.</p>
        {/if}
      </div>
    {/if}

    {#if om.sync}
      <p class="hint">
        {om.sync.lastSyncAt ? `Banco sincronizado em ${stamp(om.sync.lastSyncAt)}` : 'Banco ainda não sincronizado'}; {balanceNote}.
      </p>
    {/if}
  </section>
{/if}
