<script lang="ts">
import { type BusResult, nextBuses } from '@argos/core/transport';
import { onMount } from 'svelte';
import EmptyState from '../components/EmptyState.svelte';
import Gauge from '../components/Gauge.svelte';
import LineChart from '../components/LineChart.svelte';
import Pill from '../components/Pill.svelte';
import { messageFor, request } from '../lib/api.js';
import { loadSetup } from '../lib/bus-setup.js';
import { reminderText } from '../lib/carro.js';
import { eur0, km, monthName } from '../lib/format.js';
import { busLine, consumptionText, dailySummary, deltaText, euroRound, type HomeReport, minsText, spendFraction } from '../lib/home.js';
import { swr } from '../lib/query.js';
import { fetchStop } from '../lib/stcp.js';
import { hm } from '../lib/transporte.js';
import { makeUnir } from '../lib/unir.js';

let report = $state<HomeReport | null>(null);
let error = $state('');
let stale = $state(false);
let buses = $state<BusResult[] | null>(null);
let busLoaded = $state(false);

onMount(() => {
  void swr('home.report', () => request<HomeReport>('/api/reports/home'), (s) => {
    if (s.data) report = s.data;
    stale = !!s.error && !!s.data;
    error = s.error && !s.data ? messageFor(s.error) : '';
  });
  void (async () => {
    try {
      const setup = await loadSetup();
      const unir = await makeUnir(() => setup.stopNames);
      const rows = await nextBuses(setup as never, {
        fetchStcp: (id) => fetchStop(id) as never,
        unirUpcoming: (l) => unir.unirUpcoming(l, 3),
      });
      buses = rows;
    } catch {
      buses = null;
    }
    busLoaded = true;
  })();
});

const month = $derived(report ? monthName(report.month) : '');
const mname = $derived(report ? (month.split(' de ')[0] ?? '').toLowerCase() : '');
const points = $derived(
  report
    ? report.daily.totals.map((v, i) => ({ label: `dia ${i + 1}`, value: v / 100, text: `Dia ${i + 1}: ${euroRound(v)}` }))
    : [],
);
const MODULES = [
  { href: '/transporte', name: 'Transporte', desc: 'Chegadas STCP, horários UNIR e Metro' },
  { href: '/carro', name: 'Carro', desc: 'Km, abastecimento, consumo e revisões' },
  { href: '/gastos', name: 'Gastos', desc: 'Resumo mensal, por categoria e faturas' },
  { href: '/cartao', name: 'Cartão', desc: 'Parcelas futuras e prazo para quitar' },
  { href: '/faturas', name: 'Faturas', desc: 'QR fiscal e itens do talão' },
  { href: '/saude', name: 'Saúde', desc: 'Medidas e exames' },
];
</script>

{#if stale}<p class="msg" role="status">Offline: dados salvos neste aparelho.</p>{/if}
{#if error}<p class="msg bad" role="alert">{error}</p>{/if}

{#if busLoaded && buses?.length}
  <div class="panel" id="bus-next">
    <h2 class="lab"><span class="am" aria-hidden="true">●</span> Próximo ônibus</h2>
    <ul class="list">
      {#each buses as b, i (i)}
        {@const t = busLine(b, hm)}
        <li>
          <div class="main">{t.label}<div class="sub">{t.detail}</div></div>
          {#if t.minutes != null}<div class="ins am">{t.minutes < 60 ? t.minutes : minsText(t.minutes)}<small>{t.minutes < 60 ? ' min' : ''}</small></div>{/if}
        </li>
      {/each}
    </ul>
    <a class="btn ghost" href="/transporte">Detalhes em Transporte</a>
  </div>
{/if}

{#if report}
  <div class="home-gauges">
    <div class="panel gp">
      <h2 class="lab">Gasto em {mname}</h2>
      <Gauge
        fraction={spendFraction(report)}
        text={euroRound(report.totalCents)}
        label={report.prevTotalCents ? `${Math.round(spendFraction(report) * 100)}% do gasto do mês anterior` : 'sem mês anterior para comparar'} />
      <div class="mu cap">{report.prevTotalCents ? `de ${euroRound(report.prevTotalCents)} no mês anterior` : 'sem mês anterior'}</div>
      <div class="mu">{deltaText(report.delta)}</div>
    </div>
    {#if report.tank}
      <div class="panel gp">
        <h2 class="lab">Tanque</h2>
        <Gauge cyan fraction={report.tank.level / 100} text={`${Math.round(report.tank.level)}%`} label={`Tanque ${Math.round(report.tank.level)}%`} />
        <div class="mu cap">{km(report.tank.liters)} L{report.tank.range != null ? ` · autonomia ${km(report.tank.range)} km` : ''}</div>
      </div>
    {/if}
    {#if report.car.lastOdo > 0}
      <div class="panel">
        <h2 class="lab">Carro</h2>
        <div class="ins big">{km(report.car.lastOdo)}<small> km</small></div>
        <div class="mu">{consumptionText(report.car.avgLPer100)}</div>
      </div>
    {/if}
  </div>

  <div class="panel">
    <div class="row2"><h2 class="lab">Gastos por dia</h2><span class="mu">{mname}</span></div>
    {#if report.daily.maxCents > 0}
      <LineChart {points} title={`Gasto por dia em ${mname}: ${dailySummary(report.daily)}`} />
      <div class="mu chart-sum">{dailySummary(report.daily)}</div>
    {:else}
      <div class="mu">Sem gastos neste mês.</div>
    {/if}
  </div>

  {#if report.pendingReview}
    <div class="panel review">
      <span><span class="am ins">{report.pendingReview}</span> {report.pendingReview === 1 ? 'gasto para revisar' : 'gastos para revisar'}</span>
      <a class="btn" href="/gastos/lancamentos">Revisar</a>
    </div>
  {/if}
  {#if report.reminders.length}
    <div class="panel">
      <h2 class="lab"><span class="am" aria-hidden="true">●</span> Lembretes do carro</h2>
      <ul class="list">
        {#each report.reminders as r (r.kind)}
          <li>
            <div class="main">{r.kind}<div class="sub">{reminderText(r as never)}</div></div>
            <Pill tone={r.state === 'ok' ? '' : r.state}>{r.state === 'overdue' ? 'vencido' : 'em breve'}</Pill>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
{:else if !error}
  <p class="mu" role="status">Carregando…</p>
{:else}
  <EmptyState title="Sem resumo">Não consegui carregar o resumo agora.</EmptyState>
{/if}

<h2 class="lab">Módulos</h2>
<div class="mods">
  {#each MODULES as m (m.href)}
    <a class="panel mod" href={m.href}><h2>{m.name}</h2><p class="mu">{m.desc}</p></a>
  {/each}
</div>
