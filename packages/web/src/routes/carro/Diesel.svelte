<script lang="ts">
import { type Station, searchStations } from '@argos/core/car';
import Sheet from '../../components/Sheet.svelte';
import { messageFor } from '../../lib/api.js';
import {
  type ApiPrice,
  alreadyRecorded,
  type CachedPrice,
  change,
  type Favorite,
  history,
  loadPrice,
  loadStations,
  recordPrice,
} from '../../lib/diesel.js';
import { dateBR, dec } from '../../lib/format.js';
import { write } from '../../lib/gastos-write.js';
import { readonly } from '../../lib/session.svelte.js';

let {
  favorite,
  favRev,
  prices,
  onchanged,
}: { favorite: Favorite | null; favRev: number; prices: ApiPrice[]; onchanged: () => void } = $props();

let price = $state<CachedPrice | null>(null);
let failed = $state(false);
let busy = $state(false);

$effect(() => {
  const id = favorite?.stationId;
  price = null;
  failed = false;
  if (!id) return;
  busy = true;
  void loadPrice(id).then(async (p) => {
    if (favorite?.stationId !== id) return;
    price = p;
    failed = !p;
    busy = false;
    if (p && !readonly() && !alreadyRecorded(prices, p) && (await recordPrice(p))) onchanged();
  });
});

const trend = (c: number | null): { cls: string; text: string } | null =>
  c == null ? null : c === 0 ? { cls: '', text: '= igual' } : { cls: c > 0 ? 'up' : 'down', text: `${c > 0 ? '▲ subiu' : '▼ desceu'} ${dec(Math.abs(c) / 1000, 3)}` };

const rows = $derived(price ? history(prices, price) : []);
const now = $derived(price ? trend(change(prices, price)) : null);

// Escolha do posto
let open = $state(false);
let stations = $state<Station[] | null>(null);
let query = $state('');
let chosen = $state('');
let msg = $state('');
let loadingList = $state(false);
const found = $derived(searchStations(stations ?? [], query));
$effect(() => {
  if (!found.some((s) => String(s.id) === chosen)) chosen = found[0] ? String(found[0].id) : '';
});

const openPicker = async (): Promise<void> => {
  query = '';
  chosen = '';
  msg = '';
  open = true;
  if (stations) return;
  loadingList = true;
  msg = 'Carregando a lista de postos…';
  try {
    stations = await loadStations();
    msg = '';
  } catch {
    msg = 'Não consegui consultar o preço agora.';
  }
  loadingList = false;
};
const save = async (): Promise<void> => {
  const s = stations?.find((x) => String(x.id) === chosen);
  if (!s) return void (msg = 'Procure e escolha um posto.');
  try {
    await write('pref:car.favorite', 'PUT', '/api/prefs/car.favorite', { value: { stationId: s.id, name: s.name } }, favRev);
    open = false;
    onchanged();
  } catch (e) {
    msg = messageFor(e);
  }
};
</script>

<div class="panel" id="diesel">
  <h2 class="lab">Gasóleo simples</h2>
  {#if !favorite}
    <p class="mu">Escolha o seu posto favorito.</p>
  {:else if price}
    <div>{price.name}</div>
    <div class="dprice num">{dec(price.priceMilli / 1000, 3)} €/l</div>
    <p class="mu">{dateBR(price.updated)} {#if now}<span class={now.cls}>{now.text}</span>{/if}</p>
  {:else}
    <p class="mu">{failed ? 'Não consegui consultar o preço agora.' : busy ? 'Consultando o preço…' : ''}</p>
  {/if}
  {#if rows.length}
    <ul class="dhist" aria-label="Preços anteriores do posto">
      {#each rows as r (r.date)}
        {@const t = trend(r.change)}
        <li class="dhist-row"><span class="num">{dateBR(r.date)}</span><span class="num">{dec(r.priceMilli / 1000, 3)} €/l</span>{#if t}<span class={t.cls}>{t.text}</span>{/if}</li>
      {/each}
    </ul>
  {/if}
  {#if !readonly()}
    <div class="acts-row"><button class="btn ghost" type="button" onclick={openPicker}>Trocar posto</button></div>
  {/if}
</div>

<Sheet bind:open title="Posto favorito">
  <form onsubmit={(e) => { e.preventDefault(); void save(); }} novalidate>
    <label class="field" for="dsl-q"><span class="lab">Procurar posto (nome, marca ou município)</span><input id="dsl-q" autocomplete="off" bind:value={query} /></label>
    <label class="field" for="dsl-s">
      <span class="lab">Posto</span>
      <select id="dsl-s" bind:value={chosen}>
        {#if !found.length}<option value="">Digite para procurar</option>{/if}
        {#each found as s (s.id)}<option value={String(s.id)}>{s.name} ({s.town})</option>{/each}
      </select>
    </label>
    {#if msg}<p class="msg bad" role="status">{msg}</p>{/if}
    <div class="actions">
      <button class="btn ghost" type="button" onclick={() => (open = false)}>Cancelar</button>
      <button class="btn" type="submit" disabled={loadingList}>Salvar</button>
    </div>
  </form>
</Sheet>
