<script lang="ts">
import { parseNum, toCents } from '@argos/core/base';
import { checkItems, editItem, type OcrItem, parseOcrItems } from '@argos/core/documents';
import Sheet from '../../components/Sheet.svelte';
import { messageFor } from '../../lib/api.js';
import type { FiscalDoc } from '../../lib/faturas.js';
import { saveItems } from '../../lib/faturas-write.js';
import { dayBR, eur } from '../../lib/format.js';
import { readReceiptText } from '../../lib/ocr.js';

let {
  open = $bindable(false),
  doc,
  store,
  onsaved,
}: { open: boolean; doc: FiscalDoc; store: string; onsaved: (lines: number) => void } = $props();

let items = $state<OcrItem[]>([]);
let msg = $state({ text: '', kind: '' as '' | 'bad' });
let busy = $state(false);
let saving = $state(false);

const fmt = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');
const fmtQty = (n: number): string => String(n).replace('.', ',');
const check = $derived(checkItems(items, doc.totalCents));

$effect(() => {
  if (open) {
    items = [];
    msg = { text: 'Tire a foto do talão inteiro, de frente e com boa luz, sem dobras.', kind: '' };
  }
});

const sus = (k: number): boolean => check.bad.includes(k) || (!check.ok && check.hint.includes(k));
const summary = $derived.by(() => {
  if (!items.length) return { text: '', kind: '' };
  if (check.ok) return { text: `Soma ${eur(check.sumCents)} = total da fatura ${eur(doc.totalCents)} ✓`, kind: 'good' };
  if (check.bad.length && Math.abs(check.diffCents) <= 1)
    return { text: 'A soma fecha, mas há linha com quantidade × preço errado (em vermelho).', kind: 'bad' };
  const d = check.diffCents;
  return {
    text: `Soma ${eur(check.sumCents)} ≠ total ${eur(doc.totalCents)}: ${d > 0 ? 'sobram' : 'faltam'} ${eur(Math.abs(d))}.${check.hint.length ? ' A(s) linha(s) em vermelho valem exatamente isso.' : ' Corrija os valores, adicione a linha que faltou ou fotografe de novo.'}`,
    kind: 'bad',
  };
});

const onPhoto = async (e: Event): Promise<void> => {
  const input = e.currentTarget as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  busy = true;
  msg = { text: '', kind: '' };
  try {
    const text = await readReceiptText(f, (t, p) => (msg = { text: t + (p ? ` ${Math.round(p * 100)}%` : ''), kind: '' }));
    const r = parseOcrItems(text);
    items = r.items;
    const w = r.warnings;
    msg = items.length
      ? {
          text: `${items.length} linhas lidas. Confira com o talão${w.length ? `; ${w.length} linha(s) não deu para ler (${w.slice(0, 2).join('; ')}${w.length > 2 ? '…' : ''}).` : '.'}`,
          kind: '',
        }
      : { text: 'Não achei itens na foto. Tente de novo, com o talão reto, perto e bem iluminado.', kind: 'bad' };
  } catch (err) {
    msg = { text: (err as Error).message || 'Não consegui ler a foto.', kind: 'bad' };
  }
  busy = false;
};

type Field = 'name' | 'disc' | 'qty' | 'unit' | 'net';
const show = (it: OcrItem, field: Field): string =>
  field === 'name'
    ? it.name
    : field === 'disc'
      ? fmt(it.discountCents)
      : field === 'qty'
        ? fmtQty(it.weightKg != null ? it.weightKg : it.qty)
        : field === 'unit'
          ? fmt(it.unitCents)
          : fmt(it.netCents);

/** Aplica o que foi digitado na linha; valor inválido volta ao anterior, valor válido aparece normalizado. */
const change = (k: number, field: Field, el: HTMLInputElement): void => {
  const it = items[k] as OcrItem;
  const v = el.value;
  if (field === 'name') items[k] = { ...it, name: v.replace(/\s+/g, ' ').trim().slice(0, 80) };
  else {
    const n = parseNum(v);
    if (!Number.isFinite(n) || n < 0) {
      el.value = show(it, field);
      return;
    }
    if (field === 'disc') items[k] = editItem(it, { discountCents: toCents(n) });
    else if (field === 'qty')
      items[k] = editItem(it, it.weightKg != null ? { weightKg: n, unitCents: it.unitCents } : { qty: n });
    else if (field === 'unit') items[k] = editItem(it, { unitCents: toCents(n) });
    else items[k] = editItem(it, { grossCents: toCents(n) + (it.discountCents || 0) });
  }
  el.value = show(items[k] as OcrItem, field);
};
const remove = (k: number): void => {
  items = items.filter((_, i) => i !== k);
};
const add = (): void => {
  items = [
    ...items,
    { kind: 'item', name: 'Item', section: '', flag: '', qty: 1, unitCents: 0, grossCents: 0, discountCents: 0, netCents: 0 },
  ];
};

const save = async (): Promise<void> => {
  if (!check.ok) return;
  saving = true;
  try {
    await saveItems(doc.id, items);
    open = false;
    onsaved(items.length);
  } catch (err) {
    msg = { text: messageFor(err), kind: 'bad' };
  }
  saving = false;
};
</script>

<Sheet bind:open title="Itens da fatura">
  <p class="tag">{store} · {dayBR(doc.date)} · total {eur(doc.totalCents)}</p>
  <div class="row">
    <label class="btn" for="fat-photo" aria-disabled={busy}>Fotografar o talão</label>
    <input id="fat-photo" type="file" accept="image/*" capture="environment" hidden disabled={busy} onchange={onPhoto} />
  </div>
  <p class="msg {msg.kind}" role="status">{msg.text}</p>
  <ul class="items">
    {#each items as it, k (k)}
      {#if it.kind === 'discount'}
        <li class="it" class:sus={sus(k)}>
          <input class="n" value={it.name} aria-label="Descrição" onchange={(e) => change(k, 'name', e.currentTarget)} />
          <input value={fmt(it.discountCents)} inputmode="decimal" class="c12" aria-label="Desconto" onchange={(e) => change(k, 'disc', e.currentTarget)} />
          <span class="sub c3">desconto</span>
          <button class="del" type="button" aria-label="Remover linha" onclick={() => remove(k)}>×</button>
        </li>
      {:else}
        {@const w = it.weightKg != null}
        <li class="it" class:sus={sus(k)}>
          <input class="n" value={it.name} aria-label="Produto" onchange={(e) => change(k, 'name', e.currentTarget)} />
          <input value={fmtQty(w ? (it.weightKg as number) : it.qty)} inputmode="decimal" aria-label={w ? 'Peso em kg' : 'Quantidade'} onchange={(e) => change(k, 'qty', e.currentTarget)} />
          <input value={fmt(it.unitCents)} inputmode="decimal" aria-label="Preço unitário" onchange={(e) => change(k, 'unit', e.currentTarget)} />
          <input value={fmt(it.netCents)} inputmode="decimal" aria-label="Valor" onchange={(e) => change(k, 'net', e.currentTarget)} />
          <button class="del" type="button" aria-label="Remover linha" onclick={() => remove(k)}>×</button>
          {#if it.discountCents}<span class="sub">com desconto de {eur(it.discountCents)}</span>{/if}
          {#if w}<span class="sub">peso em kg × preço por kg</span>{/if}
        </li>
      {/if}
    {/each}
  </ul>
  {#if items.length || msg.text}
    <div class="row"><button class="btn ghost" type="button" onclick={add}>+ Linha</button></div>
  {/if}
  <p class="msg {summary.kind}" role="status">{summary.text}</p>
  <div class="actions">
    <button class="btn ghost" type="button" onclick={() => (open = false)}>Fechar</button>
    <button class="btn" type="button" disabled={!check.ok || saving} onclick={save}>Salvar itens</button>
  </div>
</Sheet>
