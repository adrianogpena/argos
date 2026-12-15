<script lang="ts">
import BarChart from '../../components/BarChart.svelte';
import Tiles from '../../components/Tiles.svelte';
import { dayBR, eur, eur0, monthName, pct, sgn } from '../../lib/format.js';
import { type ExpensesReport, INCOME_KIND_LABEL } from '../../lib/gastos.js';
import MesAberto from './MesAberto.svelte';

let { report, onmonth }: { report: ExpensesReport; onmonth: (month: string) => void } = $props();

const total = $derived(report.monthly.find((m) => m.month === report.month)?.total ?? 0);
const prevTotal = $derived.by(() => {
  const i = report.monthly.findIndex((m) => m.month === report.month);
  return i > 0 ? (report.monthly[i - 1]?.total ?? 0) : 0;
});
const change = $derived(prevTotal > 0 ? (total - prevTotal) / prevTotal : null);
const forecastOnly = $derived(total === 0 && report.forecast !== null);
const f = $derived(report.forecast);
const cur = $derived(report.balance.rows[report.balance.rows.length - 1]);
const pace = $derived(report.pace && report.pace.month === report.month ? report.pace : null);
const needNote = $derived(
  report.need.none > 0 ? `Sem tipo definido: ${eur(report.need.none)} (marque em Lançamentos).` : '',
);
</script>

{#if forecastOnly && f}
  <section class="stack">
    <div class="panel hero">
      <div class="k">Livre para outros gastos em {monthName(f.month)}</div>
      <div class={`v ${f.freeCents < 0 ? 'up' : 'down'}`}>{eur(f.freeCents)}</div>
      <div class="s">receita menos fixos, antes de mercado, restaurantes e demais variáveis</div>
    </div>
    <Tiles items={[
      ...(f.income
        ? [{
            k: 'Salário previsto',
            v: f.isCurrent && f.incomePendingCents === 0 ? 'já recebido' : sgn(f.incomePendingCents),
            s: `~${dayBR(f.income.date)}${f.income.double ? ' · com 13º/14º' : ''}`,
          }]
        : []),
      { k: f.isCurrent ? 'Fixos que faltam' : 'Fixos', v: `−${eur(f.fixedTotalCents)}`, s: `${f.rows.filter((r) => !r.done).length} lançamentos` },
      { k: 'Variável típico', v: `−${eur(f.variableCents)}`, s: 'média de 3 meses' },
      { k: 'Se gastar o típico, sobra', v: eur(f.afterVariableCents) },
    ]} />
    <details class="panel more">
      <summary>Calendário dos fixos do mês</summary>
      {#each f.rows as r (r.key)}
        <div class={`fc-r${r.done ? ' done' : ''}`}>
          <span>{dayBR(r.date)} · {r.name}</span><span class="num">{eur(r.amountCents)}</span>
        </div>
      {:else}
        <p class="mu">Nenhum fixo detectado.</p>
      {/each}
    </details>
    <details class="panel more">
      <summary><span>Gastos fixos esperados</span> <span class="num">{report.fixed.length ? `${eur(report.fixed.reduce((s, x) => s + x.amountCents, 0))} /mês` : ''}</span></summary>
      {#each report.fixed as x (x.key)}
        <div class="fc-r">
          <span>{x.name} <span class="mu">· {x.category} · dia {x.day} · {x.months}/6 meses</span></span>
          <span class="num">{eur(x.amountCents)}</span>
        </div>
      {:else}
        <p class="mu">Ainda não há meses suficientes.</p>
      {/each}
    </details>
    <p class="hint">Este mês ainda não tem extrato, então só há previsão. Os gastos reais aparecem aqui depois que o extrato for importado.</p>
    <p class="hint">Salário e 13º/14º (junho e novembro) pelo histórico do extrato; fixos = comerciantes de valor estável em 4 dos últimos 6 meses.</p>
  </section>
{:else}
  <div class="stack">
  <MesAberto {report} />
  <section class="stack">
    <Tiles items={[
      { k: `Gasto em ${monthName(report.month)}`, v: eur(total) },
      {
        k: 'Contra o mês anterior',
        v: change === null ? '—' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${pct(Math.abs(change))}`,
        s: change === null ? 'sem mês anterior' : eur(prevTotal),
      },
      { k: 'Essencial', v: eur(report.need.essential) },
      { k: 'Flexível', v: eur(report.need.flexible) },
    ]} />
    {#if needNote}<p class="hint">{needNote}</p>{/if}

    <div class="panel hero">
      <h2>Receita x gasto</h2>
      {#if !cur || !cur.earnedCents}
        <p class="mu">Nenhuma entrada registrada neste mês. Peça ao Claude para atualizar as entradas (income).</p>
      {:else}
        <div>
          <div class="k">{cur.balanceCents >= 0 ? 'Guardou em' : 'Gastou a mais em'} {monthName(report.month)}</div>
          <div class={`v ${cur.balanceCents >= 0 ? 'down' : 'up'}`}>{eur(Math.abs(cur.balanceCents))}</div>
          <div class="s">
            {#if cur.balanceCents >= 0 && cur.saved !== null}{pct(cur.saved)} do que entrou{:else if cur.balanceCents < 0}gastou mais do que entrou{/if}
          </div>
        </div>
        <Tiles items={[
          { k: 'Entrou', v: `+${eur(cur.earnedCents)}`, s: cur.kinds.map((k) => `${INCOME_KIND_LABEL[k.kind] ?? k.kind} ${eur0(k.amountCents)}`).join(' · ') },
          { k: 'Gastou', v: `−${eur(cur.spentCents)}` },
        ]} />
      {/if}
      <h3 class="lab">Saldo mês a mês</h3>
      <BarChart
        title="Quanto sobrou em cada mês"
        items={report.balance.rows.map((r) => ({ id: r.month, label: r.month.slice(5), value: Math.round(Math.max(0, r.balanceCents) / 100), text: `${monthName(r.month)}: ${sgn(r.balanceCents)}` }))} />
      <ul class="list">
        {#each report.balance.rows.filter((r) => r.earnedCents || r.spentCents) as r (r.month)}
          <li>
            <span class="main">{monthName(r.month)}</span>
            <span class={`num ${r.balanceCents >= 0 ? 'down' : 'up'}`}>{sgn(r.balanceCents)}</span>
          </li>
        {/each}
      </ul>
      <p class="hint">
        Últimos 12 meses: entrou {eur(report.balance.summary.earnedCents)}, gastou {eur(report.balance.summary.spentCents)},
        {report.balance.summary.balanceCents >= 0 ? 'guardou' : 'gastou a mais'}
        <b>{eur(Math.abs(report.balance.summary.balanceCents))}</b>
        ({report.balance.summary.saved} meses guardando, {report.balance.summary.over} gastando a mais).
      </p>
    </div>

    {#if pace}
      <div class="panel">
        <h2>Ritmo do mês atual</h2>
        <p>
          Extrato até <b>{pace.day}/{pace.month.slice(5)}</b>: gasto <b>{eur(pace.spentCents)}</b>. Mesmo ponto do mês anterior:
          {eur(pace.prevSameDayCents)}
          (<span class={pace.spentCents - pace.prevSameDayCents > 0 ? 'up' : 'down'}>{sgn(pace.spentCents - pace.prevSameDayCents)}</span>).
        </p>
        <div class="bar amber" role="img" aria-label="Gasto até agora contra a previsão">
          <i style={`width:${Math.min(100, (pace.spentCents / Math.max(pace.projectedCents, 1)) * 100).toFixed(1)}%`}></i>
        </div>
        <div class="fc-r"><span>Previsão de fechar o mês</span><span class="num"><b>{eur(pace.projectedCents)}</b></span></div>
        <div class="fc-r"><span>Mês anterior fechou em</span><span class="num">{eur(pace.prevTotalCents)}</span></div>
        <p class="hint">Previsão = fixos esperados ({eur(pace.fixedTotalCents)}) + gasto variável até agora no mesmo ritmo.</p>
      </div>
    {/if}

    <div class="panel">
      <h2>Últimos 12 meses (€)</h2>
      <BarChart
        title="Gasto por mês"
        selected={report.month}
        onpick={onmonth}
        items={report.monthly.map((m) => ({ id: m.month, label: m.month.slice(5), value: m.total / 100, text: eur0(m.total) }))} />
      <p class="hint">Toque numa barra para escolher o mês.</p>
    </div>

    <div class="panel">
      <h2>Por categoria no mês</h2>
      {#each report.byCategory as c (c.category)}
        <div class="fc-r"><span>{c.category}</span><span class="num">{eur(c.amountCents)} <span class="mu">· {pct(c.share)}</span></span></div>
        <div class="bar" role="img" aria-label={`${c.category}: ${pct(c.share)}`}><i style={`width:${(c.share * 100).toFixed(1)}%`}></i></div>
      {:else}
        <p class="mu">Sem gastos neste mês.</p>
      {/each}
    </div>

    <div class="panel">
      <h2>Contra a sua média</h2>
      {#each report.vsAverage.filter((c) => Math.abs(c.diffCents) >= 100 || c.amountCents >= 100).slice(0, 8) as c (c.category)}
        <div class="fc-r">
          <span>{c.category} <span class={c.diffCents > 0 ? 'up' : 'down'}>{c.diffCents > 0 ? '▲' : '▼'} {eur(Math.abs(c.diffCents))}</span></span>
          <span class="num">{eur(c.amountCents)} <span class="mu">· média 3m {eur(c.avgCents)}</span></span>
        </div>
      {:else}
        <p class="mu">Sem dados.</p>
      {/each}
      <p class="hint">Mês em andamento: a média considera só até o mesmo dia dos meses anteriores.</p>
    </div>
  </section>
  </div>
{/if}
