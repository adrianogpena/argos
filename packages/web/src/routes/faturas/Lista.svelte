<script lang="ts">
import { parseQr } from '@argos/core/documents';
import { onDestroy } from 'svelte';
import EmptyState from '../../components/EmptyState.svelte';
import Pill from '../../components/Pill.svelte';
import Sheet from '../../components/Sheet.svelte';
import Tiles from '../../components/Tiles.svelte';
import { ApiError, messageFor, request } from '../../lib/api.js';
import {
  buyerText,
  byOrigin,
  expenseText,
  fetchDocs,
  type FiscalDoc,
  issuerText,
  type Merchant,
  merchantOf,
  monthOf,
  monthTotals,
  type Origin,
  type Person,
  personOf,
  saveErrorText,
  sortDocs,
} from '../../lib/faturas.js';
import { removeDoc, saveMerchant, savePerson, saveQr, type QrSaved } from '../../lib/faturas-write.js';
import { dayBR, eur } from '../../lib/format.js';
import { swr } from '../../lib/query.js';
import { cameraErrorText, type Camera, createDedupe, decodePhoto, startCamera } from '../../lib/scan.js';
import { readonly } from '../../lib/session.svelte.js';
import Itens from './Itens.svelte';

let { month = $bindable() }: { month: string } = $props();

let docs = $state<FiscalDoc[]>([]);
let merchants = $state<Merchant[]>([]);
let people = $state<Person[]>([]);
let categories = $state<string[]>([]);
let loading = $state(true);
let error = $state('');
let origin = $state<Origin>('all');
let last = $state<FiscalDoc | null>(null);
let say = $state<{ text: string; kind: '' | 'good' | 'bad' }>({ text: '', kind: '' });
let hud = $state<{ text: string; kind: '' | 'ok' | 'bad' }>({ text: 'Procurando o QR…', kind: '' });
let scanning = $state(false);
let video: HTMLVideoElement | undefined = $state();
let camera: Camera | null = null;
let hudTimer: ReturnType<typeof setTimeout> | undefined;
let mine = 0;
const dedupe = createDedupe();

const load = async (): Promise<void> => {
  const m = month;
  const id = ++mine;
  loading = true;
  await Promise.all([
    swr(`fiscal.docs.${m}`, () => fetchDocs(m), (s) => {
      if (id !== mine) return;
      if (s.data) docs = s.data;
      error = s.error ? messageFor(s.error) : '';
      loading = s.loading;
    }),
    swr('merchants', () => request<{ items: Merchant[] }>('/api/merchants'), (s) => {
      if (s.data) merchants = s.data.items;
    }),
    swr('people', () => request<{ items: Person[] }>('/api/people'), (s) => {
      if (s.data) people = s.data.items;
    }),
    swr('categories', () => request<{ items: { name: string }[] }>('/api/categories'), (s) => {
      if (s.data) categories = s.data.items.map((c) => c.name);
    }),
  ]);
};

$effect(() => {
  void month;
  docs = [];
  void load();
});

const shown = $derived(sortDocs(byOrigin(docs, origin)));
const totals = $derived(monthTotals(docs));
const ORIGINS = [
  { id: 'all' as const, label: 'Todas' },
  { id: 'qr' as const, label: 'QR' },
  { id: 'efatura' as const, label: 'e-fatura' },
];

const flash = (kind: 'ok' | 'bad', text: string): void => {
  hud = { text, kind };
  clearTimeout(hudTimer);
  hudTimer = setTimeout(() => (hud = { text: 'Procurando o QR…', kind: '' }), 2500);
};
const stopCam = (): void => {
  camera?.stop();
  camera = null;
  scanning = false;
};
onDestroy(() => {
  stopCam();
  clearTimeout(hudTimer);
});

const openCam = async (): Promise<void> => {
  if (!video) return;
  scanning = true;
  try {
    camera = await startCamera(video, onText);
    hud = { text: 'Procurando o QR…', kind: '' };
    say = { text: '', kind: '' };
  } catch (e) {
    scanning = false;
    say = { text: cameraErrorText(e), kind: 'bad' };
  }
};

const docFrom = (q: ReturnType<typeof parseQr>, r: QrSaved | undefined): FiscalDoc => ({
  id: q.id,
  nif: q.nif,
  buyerNif: q.buyer,
  date: q.date,
  docType: q.type,
  number: q.number,
  totalCents: q.totalCents,
  check: r?.check ?? q.check,
  cancelled: 0,
  fromQr: 1,
  fromEfatura: 0,
  expenseId: r?.expenseId ?? null,
  expCategory: null,
  expLabel: null,
  expAuto: null,
  expNote: null,
  receiptId: null,
  nItems: null,
});

const bad = (text: string): void => {
  navigator.vibrate?.([60, 40, 60]);
  flash('bad', text);
  say = { text, kind: 'bad' };
};

async function onText(text: string): Promise<void> {
  if (!dedupe.take(text, performance.now())) return;
  try {
    let q: ReturnType<typeof parseQr>;
    try {
      q = parseQr(text);
    } catch (e) {
      return bad(`QR encontrado, mas não serve: ${(e as Error).message}`);
    }
    let saved: { result: 'done' | 'queued'; data?: QrSaved };
    try {
      saved = await saveQr(q.id, q.raw);
    } catch (e) {
      return bad(saveErrorText(e));
    }
    navigator.vibrate?.(120);
    stopCam();
    const mer = merchantOf(merchants, q.nif);
    const who = mer?.name || `NIF ${q.nif}`;
    const diff = (saved.data?.check ?? q.check) === 'diff';
    const t =
      saved.result === 'queued'
        ? `Na fila ✓ ${who} · ${eur(q.totalCents)}: será enviada quando voltar a rede.`
        : `Salva ✓ ${who} · ${eur(q.totalCents)}${diff ? ' (valores do QR não fecham)' : ''}`;
    flash(diff ? 'bad' : 'ok', t);
    say = { text: t, kind: diff ? 'bad' : 'good' };
    last = docFrom(q, saved.data);
    if (monthOf(q.date) !== month) month = monthOf(q.date);
    else await load();
    const mine2 = docs.find((d) => d.id === q.id);
    if (mine2) last = mine2;
    const asks: Prompt[] = [];
    if (!mer) asks.push({ kind: 'merchant', nif: q.nif, suggested: mine2?.expCategory ?? '' });
    if (q.buyer && !personOf(people, q.buyer)) asks.push({ kind: 'person', nif: q.buyer, suggested: '' });
    queue = asks;
    nextPrompt();
  } finally {
    dedupe.done();
  }
}

const onPhoto = async (e: Event): Promise<void> => {
  const input = e.currentTarget as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  say = { text: 'Lendo a foto…', kind: '' };
  try {
    const t = await decodePhoto(f);
    if (t) {
      dedupe.forget(t);
      await onText(t);
    } else say = { text: 'Nenhum QR encontrado na foto. Tente de mais perto, com boa luz.', kind: 'bad' };
  } catch (err) {
    say = { text: (err as Error).message || 'Não consegui ler a foto.', kind: 'bad' };
  }
};

const undo = async (d: FiscalDoc): Promise<void> => {
  try {
    await removeDoc(d.id);
    dedupe.forget();
    if (last?.id === d.id) last = null;
    say = { text: '', kind: '' };
    await load();
  } catch (e) {
    say = { text: e instanceof ApiError ? messageFor(e) : 'Não consegui apagar.', kind: 'bad' };
  }
};
const askDelete = async (d: FiscalDoc): Promise<void> => {
  if (window.confirm(`Apagar esta fatura${d.receiptSource === 'qr-ocr' ? ' e os itens lidos' : ''}?`)) await undo(d);
};

// Comerciante e comprador (diálogos)
interface Prompt {
  kind: 'merchant' | 'person';
  nif: string;
  suggested: string;
}
let queue: Prompt[] = [];
let prompt = $state<Prompt | null>(null);
let promptOpen = $state(false);
let pName = $state('');
let pCategory = $state('');
let pError = $state('');

const showPrompt = (p: Prompt): void => {
  prompt = p;
  pError = '';
  if (p.kind === 'merchant') {
    const cur = merchantOf(merchants, p.nif);
    pName = cur?.name ?? '';
    pCategory = cur?.category || p.suggested || '';
  } else pName = personOf(people, p.nif)?.name ?? '';
  promptOpen = true;
};
const nextPrompt = (): void => {
  const p = queue.shift();
  if (p) showPrompt(p);
};
$effect(() => {
  if (!promptOpen && prompt) {
    prompt = null;
    nextPrompt();
  }
});
const submitPrompt = async (e: Event): Promise<void> => {
  e.preventDefault();
  const p = prompt;
  if (!p) return;
  const name = pName.replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!name) return void (pError = 'Confira o nome.');
  try {
    if (p.kind === 'merchant') {
      await saveMerchant(p.nif, name, pCategory);
      merchants = [...merchants.filter((m) => m.nif !== p.nif), { nif: p.nif, name, category: pCategory || null }];
    } else {
      await savePerson(p.nif, name);
      people = [...people.filter((x) => x.nif !== p.nif), { nif: p.nif, name }];
    }
    promptOpen = false;
  } catch (err) {
    pError = messageFor(err);
  }
};

// Itens do talão
let itemsDoc = $state<FiscalDoc | null>(null);
let itemsOpen = $state(false);
const openItems = (d: FiscalDoc): void => {
  stopCam();
  itemsDoc = d;
  itemsOpen = true;
};
const guess = (d: FiscalDoc): string => (!d.expenseId ? (merchantOf(merchants, d.nif)?.category ?? '') : '');
</script>

{#if !readonly()}
  <div class="panel stack">
    <h2>Ler QR da fatura</h2>
    <div class="scan" hidden={!scanning}>
      <video bind:this={video} playsinline muted aria-label="Imagem da câmera"><track kind="captions" /></video>
      <div class="hud {hud.kind}" role="status">{hud.text}</div>
    </div>
    <div class="row">
      {#if !scanning}
        <button class="btn" type="button" onclick={openCam}>Abrir câmera</button>
      {:else}
        <button class="btn ghost" type="button" onclick={() => { stopCam(); say = { text: '', kind: '' }; }}>Parar</button>
      {/if}
      <label class="btn ghost" for="fat-file">Enviar foto</label>
      <input id="fat-file" type="file" accept="image/*" capture="environment" hidden onchange={onPhoto} />
    </div>
    <p class="msg {say.kind}" role="status">{say.text}</p>
    <p class="tag">Cada QR válido é salvo na hora e a câmera fecha. Depois, use "Ler itens" para fotografar o talão.</p>
  </div>

  {#if last}
    <div class="panel stack found">
      <h2>Última lida</h2>
      {@render line(last)}
      <div class="actions">
        <button class="btn ghost" type="button" onclick={() => last && undo(last)}>Desfazer</button>
        <button class="btn" type="button" onclick={() => last && openItems(last)}>Ler itens</button>
      </div>
    </div>
  {/if}
{/if}

<div class="panel stack">
  <h2>Salvas</h2>
  <Tiles items={[{ k: 'Faturas', v: String(totals.count) }, { k: 'No mês', v: eur(totals.totalCents) }]} />
  <div class="chips" role="group" aria-label="Origem da fatura">
    {#each ORIGINS as o (o.id)}
      <button class="chip" type="button" aria-pressed={origin === o.id} onclick={() => (origin = o.id)}>{o.label}</button>
    {/each}
  </div>
  {#if error}<p class="msg bad" role="alert">{error}</p>{/if}
  {#if !shown.length}
    {#if loading}<p class="mu" role="status">Carregando…</p>{:else}<EmptyState title="Nenhuma fatura salva.">Neste mês e neste filtro não há faturas.</EmptyState>{/if}
  {:else}
    <ul class="list">
      {#each shown as d (d.id)}
        <li>
          <div class="main">{@render line(d)}</div>
          {#if !readonly()}
            <div class="acts">
              {#if d.fromQr}<button type="button" onclick={() => openItems(d)}>{d.receiptId ? 'Refazer itens' : 'Ler itens'}</button>{/if}
              <button type="button" onclick={() => showPrompt({ kind: 'merchant', nif: d.nif, suggested: d.expCategory ?? '' })}>Comerciante</button>
              {#if d.buyerNif}<button type="button" onclick={() => showPrompt({ kind: 'person', nif: d.buyerNif as string, suggested: '' })}>Comprador</button>{/if}
              <button type="button" class="del" onclick={() => askDelete(d)}>Apagar</button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>
<p class="priv">O QR não traz os itens da compra. Para ler os itens, fotografe o talão: o texto é lido neste aparelho, a foto não é enviada nem guardada e os itens só são salvos se a soma fechar com o total do QR.</p>

{#snippet line(d: FiscalDoc)}
  {@const who = merchantOf(merchants, d.nif)?.name}
  <div class="fh"><b>{issuerText(d, merchants)}</b><span class="num">{eur(d.totalCents)}</span></div>
  <div class="sub">{dayBR(d.date)}{who ? ` · NIF ${d.nif}` : ''} · {d.docType ?? ''} {d.number ?? ''}</div>
  <div class="sub">Comprador: {buyerText(d, people)}</div>
  <div class="sub pills">
    {expenseText(d)}
    {#if guess(d)}<span class="pill rev">palpite: {guess(d)}</span>{/if}
    {#if d.check === 'diff'}<Pill tone="overdue">valores do QR não fecham</Pill>{/if}
    {#if d.receiptId}<Pill>{d.nItems} itens</Pill>{/if}
    {#if d.fromEfatura && !d.fromQr}<Pill>e-fatura</Pill>{/if}
    {#if d.cancelled}<Pill tone="overdue">anulada</Pill>{/if}
  </div>
{/snippet}

<Sheet bind:open={promptOpen} title={prompt?.kind === 'person' ? 'De quem é este NIF?' : 'Quem é este comerciante?'}>
  {#if prompt}
    <form onsubmit={submitPrompt} novalidate>
      <p class="tag">NIF {prompt.nif}</p>
      <label class="field" for="fat-pname"><span class="lab">Nome</span><input id="fat-pname" maxlength="40" autocomplete="off" bind:value={pName} /></label>
      {#if prompt.kind === 'merchant'}
        <label class="field" for="fat-pcat">
          <span class="lab">Categoria</span>
          <select id="fat-pcat" bind:value={pCategory}>
            <option value="">(sem categoria)</option>
            {#each categories as c (c)}<option value={c}>{c}</option>{/each}
          </select>
          <span class="hint">Serve de palpite para categorizar os gastos desse comerciante.</span>
        </label>
      {:else}
        <p class="hint">Aparece como comprador nas faturas com esse NIF.</p>
      {/if}
      {#if pError}<p class="msg bad" role="alert">{pError}</p>{/if}
      <div class="actions">
        <button class="btn ghost" type="button" onclick={() => (promptOpen = false)}>Agora não</button>
        <button class="btn" type="submit">Salvar</button>
      </div>
    </form>
  {/if}
</Sheet>

{#if itemsDoc}
  <Itens
    bind:open={itemsOpen}
    doc={itemsDoc}
    store={merchantOf(merchants, itemsDoc.nif)?.name || `NIF ${itemsDoc.nif}`}
    onsaved={(n) => {
      say = { text: `Itens salvos ✓ ${n} linhas`, kind: 'good' };
      void load();
    }}
  />
{/if}
