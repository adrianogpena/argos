<script lang="ts">
import { MODES, type Mode, simulate } from '@argos/core/card';
import LineChart from '../../components/LineChart.svelte';
import StackedBars from '../../components/StackedBars.svelte';
import Tiles from '../../components/Tiles.svelte';
import { type CardStatement, mmyyyy, span } from '../../lib/cartao.js';
import { eur, eur0, monthName } from '../../lib/format.js';

let {
  last,
  stamp,
  detected,
  mode,
  onmode,
}: { last: CardStatement; stamp: number; detected: Mode | null; mode: Mode; onmode: (m: Mode) => void } = $props();

const pct = $derived((last.optionPctBp ?? 1500) / 100);
const sim = $derived(simulate(last, { mode, stamp }));
const first = $derived(sim?.rows[0]);
const shown = $derived(sim ? sim.rows.slice(0, 36) : []);
const step = $derived(sim ? Math.max(1, Math.ceil(sim.rows.length / 36)) : 1);
const debtPoints = $derived(
  sim
    ? sim.rows
        .filter((_, i) => i % step === step - 1 || i === sim.rows.length - 1)
        .map((r) => ({ label: r.month.slice(2).replace('-', '/'), value: Math.round(r.balanceAfterCents / 100), text: eur(r.balanceAfterCents) }))
    : [],
);
const MODE_LABEL: Record<Mode, string> = $derived({
  percent: `${MODES.percent} (${pct}%)`,
  min: `${MODES.min} (${(pct * 0.2).toFixed(0)}%)`,
});
</script>

<section class="stack">
  <div class="panel hero">
    <div class="k">Dívida no extrato de {monthName(last.stmt)}</div>
    <div class="v">{eur(last.balanceCents)}</div>
    <div class="s">TAN {String((last.tanBp ?? 0) / 100).replace('.', ',')}%{last.limitCents != null ? ` · limite ${eur0(last.limitCents)} €` : ''}</div>
  </div>

  {#if sim && first}
    <Tiles
      items={[
        { k: `Próxima parcela · ${mmyyyy(first.month)}`, v: eur(first.paymentCents), s: `${eur(first.capitalCents)} de capital` },
        sim.end
          ? { k: 'Quitação prevista', v: mmyyyy(sim.end), s: `${span(sim.months)}, sem compras novas` }
          : { k: 'Quitação prevista', v: '+40 anos', s: 'a parcela mal cobre os juros' },
        { k: 'Juros e selo ainda a pagar', v: eur(sim.futureChargesCents), s: `total a pagar ${eur(sim.totalPaidCents)}` },
      ]} />
  {:else}
    <p class="mu">O último extrato não tem saldo devedor. Sem dívida.</p>
  {/if}

  <div class="seclabel">Cenário da previsão</div>
  <div class="chips" role="group" aria-label="Quanto pagar por mês">
    {#each ['percent', 'min'] as const as m (m)}
      <button class="chip" type="button" aria-pressed={mode === m} onclick={() => onmode(m)}>{MODE_LABEL[m]}</button>
    {/each}
  </div>
  {#if detected}
    <p class="hint">Nos extratos você vem pagando: {detected === 'min' ? 'só o mínimo' : 'a parcela do banco'}.</p>
  {/if}

  {#if sim}
    <div class="panel">
      <h2>Parcelas até quitar (€)</h2>
      <StackedBars
        title="Parcelas até quitar: capital e juros"
        series={[{ key: 'capital', label: 'Capital' }, { key: 'charges', label: 'Juros e selo' }]}
        groups={shown.map((r) => ({
          label: `${r.month.slice(5)}/${r.month.slice(2, 4)}`,
          parts: [
            { key: 'capital', value: Math.round(r.capitalCents / 100) },
            { key: 'charges', value: Math.round(r.chargesCents / 100) },
          ],
        }))} />
      {#if sim.rows.length > 36}
        <p class="hint">Mostrando as primeiras 36 parcelas de {sim.rows.length}; a parcela cai devagar porque é uma porcentagem do saldo.</p>
      {/if}
    </div>
    <div class="panel">
      <h2>Dívida restante (€)</h2>
      <LineChart title="Dívida restante por mês" points={debtPoints} />
    </div>
  {/if}

  <div class="panel">
    <details class="more">
      <summary>Como a previsão é feita</summary>
      <p class="hint">
        Previsão "{MODES[mode]}" sem nenhuma compra nova a partir do extrato de {monthName(last.stmt)}. A 1ª parcela é a que o próprio extrato informa; as seguintes seguem a regra do banco ({mode === 'min'
          ? 'mínimo = 20% da parcela, nunca menos de 10 €'
          : `${pct}% do saldo, nunca menos de 10 €`}). Juros = (saldo − parcela paga) × TAN ÷ 12; selo ≈ {(stamp * 100).toFixed(1).replace('.', ',')}% dos juros (média dos últimos extratos com juros). Se a TAN mudar, a previsão muda. Taxas novas (combustível, limite excedido) não entram.
      </p>
    </details>
  </div>
</section>
