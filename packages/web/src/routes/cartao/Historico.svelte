<script lang="ts">
import { compare, type Mode } from '@argos/core/card';
import type { CardStatement } from '../../lib/cartao.js';
import { mmyyyy } from '../../lib/cartao.js';
import { eur, monthName, sgn } from '../../lib/format.js';

let { statements, stamp, mode }: { statements: CardStatement[]; stamp: number; mode: Mode } = $props();

const rows = $derived(
  compare(statements, { mode, stamp })
    .filter((r) => (r.prevBalanceCents ?? 0) > 0 || r.balanceCents > 0)
    .slice(-12),
);
const grew = $derived(rows.filter((r) => r.grew).length);
</script>

<section class="stack">
  <div class="panel">
    <h2>Acréscimo x baixa por extrato</h2>
    {#if rows.length}
      <p class="lead">
        Nos últimos {rows.length} extratos a dívida <b>cresceu em {grew}</b> e caiu em {rows.length - grew}. Quando o acréscimo passa da baixa, a próxima parcela sobe e a data de quitação se afasta.
      </p>
      <p class="hint">Sem o detalhe de compras x encargos: ele depende das linhas do extrato (card-lines), que esta tela ainda não carrega.</p>
    {:else}
      <p class="mu">Sem extratos.</p>
    {/if}
  </div>
  <div class="panel">
    <h2>Extratos</h2>
    <ul class="list">
      {#each [...rows].reverse() as r (r.stmt)}
        <li>
          <details>
            <summary>
              <div class="h">
                <span class="t">{monthName(r.stmt)}<small>acréscimo <span class="num">{eur(r.debitsCents ?? 0)}</span> · baixa <span class="num">{eur(r.creditsCents ?? 0)}</span></small></span>
                <span class="pill {r.grew ? 'up' : 'down'}">{r.grew ? '▲' : '▼'} {sgn(r.netCents)}</span>
              </div>
            </summary>
            <div class="det">
              <div>Saldo {eur(r.balanceCents)}</div>
              {#if r.parcelaCents != null}
                <div>
                  Parcela prevista {eur(r.parcelaCents)}{#if r.parcelaDeltaCents != null} (<span class={r.parcelaDeltaCents > 0 ? 'up' : 'down'}>{sgn(r.parcelaDeltaCents)}</span>){/if} · quitação {r.end ? mmyyyy(r.end) : 'sem fim'}{#if r.endDelta} (<span class={r.endDelta > 0 ? 'up' : 'down'}>{r.endDelta > 0 ? '+' : '−'}{Math.abs(r.endDelta)} {Math.abs(r.endDelta) === 1 ? 'mês' : 'meses'}</span>){/if}
                </div>
              {/if}
            </div>
          </details>
        </li>
      {/each}
    </ul>
  </div>
</section>
