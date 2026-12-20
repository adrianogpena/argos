<script lang="ts">
import { messageFor, request } from '../../lib/api.js';
import { type BankMonthDetail, balanceWarning, cardPaymentLabel, statusLabel } from '../../lib/banco.js';
import { dayBR, eur, monthName, sgn } from '../../lib/format.js';
import { navigate, router } from '../../lib/router.svelte.js';

let detail: BankMonthDetail | undefined = $state();
let error = $state('');

const month = $derived(router.params.month ?? '');

$effect(() => {
  const m = month;
  detail = undefined;
  void (async () => {
    try {
      const d = await request<BankMonthDetail>(`/api/bank/months/${m}`);
      if (m === month) {
        detail = d;
        error = '';
      }
    } catch (e) {
      error = messageFor(e);
    }
  })();
});

const r = $derived(detail?.report);
const warn = $derived(r?.balanceCheck ? balanceWarning(r.balanceCheck) : null);
</script>

<section class="stack" aria-label={`Conferência de ${monthName(month)}`}>
  <div>
    <button type="button" class="btn" onclick={() => navigate('/gastos/banco')}>← Meses</button>
  </div>
  {#if error}
    <p class="msg bad" role="alert">{error}</p>
  {:else if !detail || !r}
    <p class="mu" role="status">Carregando…</p>
  {:else}
    <div class="panel">
      <div class="k">{monthName(month)}</div>
      <div><strong>{statusLabel(detail.state.status)}</strong></div>
      {#if detail.state.status === 'aberto'}
        <p class="hint">O mês corrente continua recebendo lançamentos e não pode ser validado.</p>
      {/if}
      <p class="hint">As divergências abaixo só alertam; não bloqueiam a validação.</p>
    </div>

    {#if r.balanceCheck}
      <div class="panel">
        <h2>Saldo da conta</h2>
        <div class="fc-r"><span>Saldo do mês anterior (extrato)</span><span class="num">{eur(r.balanceCheck.openingCents)}</span></div>
        <div class="fc-r"><span>Esperado com as linhas da API</span><span class="num">{eur(r.balanceCheck.expectedCents)}</span></div>
        <div class="fc-r">
          <span>Saldo atual no banco</span>
          <span class="num">{r.balanceCheck.liveCents === null ? 'desconhecido' : eur(r.balanceCheck.liveCents)}</span>
        </div>
        {#if r.balanceCheck.liveCents !== null}
          <div class="fc-r"><span>Diferença</span><span class="num">{sgn(r.balanceCheck.liveCents - r.balanceCheck.expectedCents)}</span></div>
        {/if}
        {#if warn}
          <p class="msg" role="status">Aviso: {warn}</p>
        {:else}
          <p class="msg good" role="status">O saldo do banco confere.</p>
        {/if}
      </div>
    {/if}

    {#if r.recon}
      <div class="panel">
        <h2>API × extrato</h2>
        <div class="fc-r"><span>Linhas da API</span><span class="num">{r.recon.api}</span></div>
        <div class="fc-r"><span>Linhas do extrato (no período)</span><span class="num">{r.recon.pdf}</span></div>
        <div class="fc-r"><span>Casaram</span><span class="num">{r.recon.matched}</span></div>
        {#if r.recon.ok}
          <p class="msg good" role="status">Tudo casou.</p>
        {:else}
          {#if r.recon.onlyApi.length}
            <h3 class="lab">Só na API</h3>
            {#each r.recon.onlyApi as x, i (i)}
              <div class="fc-r"><span>{dayBR(x.date)} · {x.desc}</span><span class="num">{sgn(x.amountCents)}</span></div>
            {/each}
          {/if}
          {#if r.recon.onlyPdf.length}
            <h3 class="lab">Só no extrato</h3>
            {#each r.recon.onlyPdf as x, i (i)}
              <div class="fc-r"><span>{dayBR(x.date)} · {x.desc}</span><span class="num">{sgn(x.amountCents)}</span></div>
            {/each}
          {/if}
        {/if}
      </div>
    {/if}

    <div class="panel">
      <h2>Pagamento do cartão</h2>
      {#each r.cardPayments as p, i (i)}
        <div class="fc-r">
          <span>
            {dayBR(p.date)} · <span class={p.status === 'ok' ? 'pill' : 'pill soon'}>{p.status === 'ok' ? 'ok' : p.status === 'diverge' ? 'diverge' : 'sem extrato'}</span>
            <span class="mu">{cardPaymentLabel(p)}</span>
          </span>
          <span class="num">{eur(p.amountCents)}</span>
        </div>
      {:else}
        <p class="mu">Nenhum pagamento do cartão neste mês.</p>
      {/each}
    </div>

    <div class="panel">
      <h2>Saídas fora de Gastos</h2>
      <div class="fc-r"><span>Total ({r.outside.n} saídas)</span><span class="num">{eur(r.outside.totalCents)}</span></div>
      {#each r.outsideGroups as g (g.key)}
        <div class="fc-r"><span>{g.example} <span class="mu">· {g.n}×</span></span><span class="num">{eur(g.totalCents)}</span></div>
      {:else}
        <p class="mu">Todas as saídas do banco estão em Gastos.</p>
      {/each}
    </div>
  {/if}
</section>
