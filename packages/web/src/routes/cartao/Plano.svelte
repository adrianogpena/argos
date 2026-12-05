<script lang="ts">
import { type CardStatement, type CardPlanValue, mmyyyy, span } from '../../lib/cartao.js';
import { simulate } from '@argos/core/card';
import LineChart from '../../components/LineChart.svelte';
import MoneyInput from '../../components/MoneyInput.svelte';
import Tiles from '../../components/Tiles.svelte';
import { ApiError, messageFor, request } from '../../lib/api.js';
import { eur, monthName } from '../../lib/format.js';

let {
  last,
  stamp,
  plan,
  rev,
}: { last: CardStatement; stamp: number; plan: CardPlanValue; rev: number } = $props();

// svelte-ignore state_referenced_locally
let extra = $state<number | null>(plan.extraCents);
// svelte-ignore state_referenced_locally
let special = $state<number | null>(plan.specialCents);
// svelte-ignore state_referenced_locally
let buy = $state<number | null>(plan.buyCents);
// svelte-ignore state_referenced_locally
let curRev = rev;
let saveError = $state('');
let timer: ReturnType<typeof setTimeout> | undefined;

const mine = $derived({ extraCents: extra ?? 0, specialCents: special ?? 0, buyCents: buy ?? 0 });
const opts = $derived({ mode: 'min' as const, stamp, purchasesCents: mine.buyCents });
const base = $derived(simulate(last, opts));
const sim = $derived(simulate(last, { ...opts, extraCents: mine.extraCents, specialCents: mine.specialCents }));
const first = $derived(sim?.rows[0]);
const saved = $derived(base?.end && sim?.end ? base.futureChargesCents - sim.futureChargesCents : null);

const persist = async (): Promise<void> => {
  try {
    const r = await request<{ rev: number }>('/api/prefs/card.plan', { method: 'PUT', body: { rev: curRev, value: mine } });
    curRev = r.rev;
    saveError = '';
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'conflict') saveError = 'O plano mudou em outro aparelho. Recarregue a página para ver a versão salva.';
    else saveError = messageFor(e);
  }
};
let started = false;
$effect(() => {
  void mine.extraCents;
  void mine.specialCents;
  void mine.buyCents;
  if (!started) {
    started = true;
    return;
  }
  clearTimeout(timer);
  timer = setTimeout(() => void persist(), 700);
  return () => clearTimeout(timer);
});

const end = (s: { end: string | null }): string => (s.end ? mmyyyy(s.end) : 'não quita');
const months = (s: { end: string | null; months: number }): string => (s.end ? `${s.months} meses (${span(s.months)})` : 'a dívida só cresce');
const points = (s: NonNullable<typeof sim>) => {
  const step = Math.max(1, Math.ceil(s.rows.length / 36));
  return s.rows
    .filter((_, i) => i % step === step - 1 || i === s.rows.length - 1)
    .map((r) => ({ label: r.month.slice(2).replace('-', '/'), value: Math.round(r.balanceAfterCents / 100), text: eur(r.balanceAfterCents) }));
};
</script>

<section class="stack">
  {#if !sim || !base || !first}
    <p class="mu">Sem dívida no último extrato.</p>
  {:else}
    {#if mine.buyCents > 0 && sim.capped}
      <p class="msg bad" role="alert">As compras novas passam do que você paga: a dívida cresce todo mês e nunca quita.</p>
    {/if}
    <Tiles
      items={[
        { k: 'Quitação no plano', v: end(sim), s: months(sim) },
        { k: 'Só o mínimo', v: end(base), s: months(base) },
        { k: 'Juros e selo no plano', v: eur(sim.futureChargesCents), s: saved != null ? `economiza ${eur(saved)}` : 'mais que o mínimo sozinho' },
        { k: 'Sai da conta por mês', v: eur(first.autoCents + mine.extraCents), s: `${eur(first.autoCents)} auto + ${eur(mine.extraCents)} manual` },
      ]} />
  {/if}

  <div class="panel">
    <h2>Ajustar o plano</h2>
    <p class="hint">Débito automático no mínimo (3% do saldo) e o que você complementa à mão. Salvo no cofre, vale em todos os aparelhos.</p>
    <div class="two">
      <MoneyInput id="p-extra" label="Extra por mês (€)" bind:cents={extra} />
      <MoneyInput id="p-special" label="Extra em jun. e nov. (€)" bind:cents={special} />
    </div>
    <MoneyInput id="p-buy" label="Compras novas no cartão por mês (€)" bind:cents={buy} />
    <p class="hint">0 = parar de usar o cartão. Extra de jun. e nov. = 13º e 14º salário.</p>
    {#if saveError}<p class="msg bad" role="alert">{saveError}</p>{/if}
  </div>

  {#if sim && base}
    <div class="panel">
      <h2>Dívida no plano (€)</h2>
      <LineChart title="Dívida restante no plano" points={points(sim)} />
    </div>
    <div class="panel">
      <h2>Dívida só com o mínimo (€)</h2>
      <LineChart title="Dívida restante só com o mínimo" points={points(base)} />
    </div>
    <div class="panel">
      <h2>Próximos pagamentos</h2>
      {#each sim.rows.slice(0, 4) as r (r.month)}
        <div class="fc-r"><span>{monthName(r.month)} <span class="mu">· {eur(r.autoCents)} auto{r.extraCents ? ` + ${eur(r.extraCents)} manual` : ''}</span></span><span class="num">{eur(r.paymentCents)}</span></div>
      {/each}
      {#if sim.rows.length > 4}
        <details class="more">
          <summary>Mais {Math.min(12, sim.rows.length) - 4} meses</summary>
          {#each sim.rows.slice(4, 12) as r (r.month)}
            <div class="fc-r"><span>{monthName(r.month)} <span class="mu">· {eur(r.autoCents)} auto{r.extraCents ? ` + ${eur(r.extraCents)} manual` : ''}</span></span><span class="num">{eur(r.paymentCents)}</span></div>
          {/each}
        </details>
      {/if}
      <div class="fc-r big"><span>Total pago até quitar</span><span class="num">{eur(sim.totalPaidCents)}</span></div>
      <p class="hint">O pagamento manual vale para o mês em que você o fizer. A 1ª linha parte do saldo do extrato de {monthName(last.stmt)}; extratos mais novos ainda não importados não entram.</p>
    </div>
  {/if}
</section>
