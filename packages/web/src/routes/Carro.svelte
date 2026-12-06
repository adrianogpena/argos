<script lang="ts">
import Sheet from '../components/Sheet.svelte';
import Tabs from '../components/Tabs.svelte';
import { messageFor, request } from '../lib/api.js';
import {
  type CarView,
  carView,
  type FuelItem,
  readVehicle,
  type ServiceItem,
  type StatusItem,
  stationNames,
  type TollItem,
  VIEWS,
} from '../lib/carro.js';
import { type ApiPrice, readFavorite } from '../lib/diesel.js';
import { todayISO } from '../lib/format.js';
import { write, type WriteResult } from '../lib/gastos-write.js';
import { type QueryState, swr } from '../lib/query.js';
import { navigate, router } from '../lib/router.svelte.js';
import { readonly, session } from '../lib/session.svelte.js';
import Abastecimentos from './carro/Abastecimentos.svelte';
import FuelForm from './carro/FuelForm.svelte';
import Registros from './carro/Registros.svelte';
import Resumo from './carro/Resumo.svelte';
import ServiceForm from './carro/ServiceForm.svelte';
import StatusForm from './carro/StatusForm.svelte';

const KEY = 'carro.view';
const saved = (): string => {
  try {
    return localStorage.getItem(KEY) ?? 'resumo';
  } catch {
    return 'resumo';
  }
};
const fromPath = (): string =>
  VIEWS.some((v) => v.id === router.params.sub) ? (router.params.sub as string) : saved();
const known = (v: string): string => (VIEWS.some((x) => x.id === v) ? v : 'resumo');

let view = $state(known(fromPath()));
let fuels = $state<FuelItem[]>([]);
let services = $state<ServiceItem[]>([]);
let statuses = $state<StatusItem[]>([]);
let tolls = $state<TollItem[]>([]);
let prices = $state<ApiPrice[]>([]);
let favorite = $state<ReturnType<typeof readFavorite>>(null);
let favRev = $state(0);
let tankL = $state(45);
let vehicleRev = $state(0);
let loading = $state(true);
let error = $state('');
let notice = $state('');
let loaded = 0;

const load = async (): Promise<void> => {
  const id = ++loaded;
  const ok = <T,>(set: (d: T) => void) => (s: QueryState<T>) => {
    if (id !== loaded) return;
    if (s.data) set(s.data);
    if (s.error) error = messageFor(s.error);
    else if (!s.loading) error = '';
  };
  const core = Promise.all([
    swr('car.fuel', () => request<{ items: FuelItem[] }>('/api/car/fuel'), ok((d) => (fuels = d.items))),
    swr('car.service', () => request<{ items: ServiceItem[] }>('/api/car/service'), ok((d) => (services = d.items))),
    swr('car.status', () => request<{ items: StatusItem[] }>('/api/car/status'), ok((d) => (statuses = d.items))),
  ]);
  const extra = Promise.all([
    swr('car.tolls', () => request<{ items: TollItem[] }>('/api/car/tolls?months=6'), ok((d) => (tolls = d.items))),
    swr(
      'car.prices',
      () => request<{ items: ApiPrice[] }>('/api/car/prices?limit=500'),
      ok((d) => (prices = d.items)),
    ),
    swr(
      'prefs.car.favorite',
      () => request<{ value: unknown; rev: number }>('/api/prefs/car.favorite'),
      ok((d) => {
        favorite = readFavorite(d.value);
        favRev = d.rev;
      }),
    ),
    swr(
      'prefs.car.vehicle',
      () => request<{ value: unknown; rev: number }>('/api/prefs/car.vehicle'),
      ok((d) => {
        tankL = readVehicle(d.value).tankL;
        vehicleRev = d.rev;
      }),
    ),
  ]);
  await core;
  if (id === loaded) loading = false;
  await extra;
};

$effect(() => {
  void load();
});
$effect(() => {
  const want = `/carro/${view}`;
  if (router.path !== want) navigate(want, true);
  try {
    localStorage.setItem(KEY, view);
  } catch {
    /* sem armazenamento local: a aba só não é lembrada */
  }
});
$effect(() => {
  view = known(fromPath());
});

const data: CarView = $derived(carView(fuels, services, statuses, todayISO(), tankL));
const stations = $derived(stationNames(fuels));

// Formulários e exclusão
type Kind = 'fuel' | 'status' | 'service';
let sheet = $state<Kind | null>(null);
let open = $state(false);
let editing = $state<FuelItem | StatusItem | ServiceItem | null>(null);
let formKey = $state(0);

const openForm = (kind: Kind, item: FuelItem | StatusItem | ServiceItem | null): void => {
  sheet = kind;
  editing = item;
  formKey++;
  open = true;
};
const close = (): void => {
  open = false;
};
const done = async (r: WriteResult): Promise<void> => {
  notice = r === 'queued' ? 'Offline: salvo neste aparelho, será enviado depois.' : '';
  open = false;
  await load();
};
const remove = async (kind: Kind, item: { id: string; rev: number }): Promise<void> => {
  if (!window.confirm('Apagar este registro?')) return;
  const path = { fuel: 'fuel', status: 'status', service: 'service' }[kind];
  try {
    await done(await write(`car-${path}:${item.id}`, 'DELETE', `/api/car/${path}/${item.id}?rev=${item.rev}`));
  } catch (e) {
    error = messageFor(e);
    await load();
  }
};
const title = $derived(
  { fuel: editing ? 'Editar abastecimento' : 'Novo abastecimento', status: editing ? 'Editar leitura' : 'Leitura do odômetro', service: editing ? 'Editar manutenção' : 'Nova manutenção' }[
    sheet ?? 'fuel'
  ],
);
const byId = <T extends { id: string }>(list: T[], id: string): T | null => list.find((x) => x.id === id) ?? null;
</script>

{#if !readonly()}
  <div class="acts-row">
    <button class="btn" type="button" onclick={() => openForm('fuel', null)}>+ Abastecer</button>
    <button class="btn ghost" type="button" onclick={() => openForm('status', null)}>+ Odômetro</button>
    <button class="btn ghost" type="button" onclick={() => openForm('service', null)}>+ Manutenção</button>
  </div>
{/if}
{#if notice || session.offline}
  <p class="msg" role="status">{notice || 'Offline: salvo neste aparelho, será enviado depois.'}</p>
{/if}
{#if error && !fuels.length && !services.length}<p class="msg bad" role="alert">{error}</p>{/if}

<Tabs items={VIEWS} bind:value={view} label="Seção do carro" />

{#if loading && !fuels.length && !services.length && !statuses.length}
  <p class="mu" role="status">Carregando…</p>
{:else if view === 'abastecimentos'}
  <Abastecimentos {fuels} onedit={(f) => openForm('fuel', f)} ondelete={(f) => remove('fuel', f)} />
{:else if view === 'registros'}
  <Registros
    {services}
    {statuses}
    {tankL}
    {vehicleRev}
    onedit={(k, id) => openForm(k, k === 'service' ? byId(services, id) : byId(statuses, id))}
    ondelete={(k, id) => {
      const x = k === 'service' ? byId(services, id) : byId(statuses, id);
      if (x) void remove(k, x);
    }}
    onchanged={load} />
{:else}
  <Resumo view={data} {tolls} {favorite} {favRev} {prices} onchanged={load} />
{/if}

<Sheet bind:open {title}>
  {#key formKey}
    {#if open && sheet === 'fuel'}
      <FuelForm editing={editing as FuelItem | null} lastOdo={data.lastOdo} {stations} {tankL} ondone={done} oncancel={close} />
    {:else if open && sheet === 'status'}
      <StatusForm editing={editing as StatusItem | null} lastOdo={data.lastOdo} {tankL} ondone={done} oncancel={close} />
    {:else if open && sheet === 'service'}
      <ServiceForm editing={editing as ServiceItem | null} lastOdo={data.lastOdo} ondone={done} oncancel={close} />
    {/if}
  {/key}
</Sheet>
