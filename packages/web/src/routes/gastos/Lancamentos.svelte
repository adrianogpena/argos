<script lang="ts">
import { UNCAT } from '@argos/core/money';
import CategorySelect from '../../components/CategorySelect.svelte';
import EmptyState from '../../components/EmptyState.svelte';
import MoneyInput from '../../components/MoneyInput.svelte';
import Pill from '../../components/Pill.svelte';
import Sheet from '../../components/Sheet.svelte';
import { ApiError, messageFor, request } from '../../lib/api.js';
import { dayBR, eur, monthName } from '../../lib/format.js';
import {
  type ExpenseFilter,
  type ExpenseItem,
  type IncomeItem,
  INCOME_KIND_LABEL,
  type RuleItem,
  filterExpenses,
  instLabel,
  NEED_LABEL,
  reviewCount,
  similarCount,
} from '../../lib/gastos.js';
import {
  confirmExpense,
  type ExpenseForm,
  learn,
  removeExpense,
  saveExpense,
  skipIncome,
  type WriteResult,
} from '../../lib/gastos-write.js';
import { swr } from '../../lib/query.js';
import { readonly } from '../../lib/session.svelte.js';

let { month, onchanged }: { month: string; onchanged: () => void } = $props();

let items = $state<ExpenseItem[]>([]);
let income = $state<IncomeItem[]>([]);
let rules = $state<RuleItem[]>([]);
let categories = $state<string[]>([]);
let loading = $state(true);
let error = $state('');
let notice = $state('');
let filter = $state<ExpenseFilter>('all');
let mine = 0;

const fetchAll = async (m: string): Promise<ExpenseItem[]> => {
  const out: ExpenseItem[] = [];
  let after = 0;
  for (let i = 0; i < 50; i++) {
    const r = await request<{ items: ExpenseItem[]; next: number | null }>(
      `/api/expenses?month=${m}&limit=200&after=${after}`,
    );
    out.push(...r.items);
    if (r.next === null) break;
    after = r.next;
  }
  return out;
};

const load = async (): Promise<void> => {
  const m = month;
  const id = ++mine;
  loading = true;
  await Promise.all([
    swr(`expenses.${m}`, () => fetchAll(m), (s) => {
      if (id !== mine) return;
      if (s.data) items = s.data;
      error = s.error ? messageFor(s.error) : '';
      loading = s.loading;
    }),
    swr(`income.${m}`, () => request<{ items: IncomeItem[] }>(`/api/income?month=${m}`), (s) => {
      if (id === mine && s.data) income = s.data.items;
    }),
    swr('rules', () => request<{ items: RuleItem[] }>('/api/rules'), (s) => {
      if (id === mine && s.data) rules = s.data.items;
    }),
    swr('categories', () => request<{ items: { name: string }[] }>('/api/categories'), (s) => {
      if (id === mine && s.data) categories = s.data.items.map((c) => c.name);
    }),
  ]);
};

$effect(() => {
  void month;
  items = [];
  income = [];
  void load();
});

const nReview = $derived(reviewCount(items));
$effect(() => {
  if (filter === 'review' && !nReview) filter = 'all';
});
const shown = $derived(filterExpenses([...items], filter));
const FILTERS = $derived([
  { id: 'all' as const, label: 'Todos' },
  { id: 'review' as const, label: `Revisar (${nReview})` },
  { id: 'essential' as const, label: 'Essenciais' },
  { id: 'flexible' as const, label: 'Flexíveis' },
]);

const after = async (r: WriteResult): Promise<void> => {
  notice = r === 'queued' ? 'Sem conexão: a alteração será enviada quando voltar a rede.' : '';
  onchanged();
  await load();
};
const fail = async (e: unknown): Promise<void> => {
  notice = '';
  error = e instanceof ApiError && e.kind === 'conflict' ? 'Mudou em outro aparelho. Lista recarregada.' : messageFor(e);
  await load();
};
const ruleRev = (key: string): number => rules.find((r) => r.key === key)?.rev ?? 0;

const confirm = async (x: ExpenseItem): Promise<void> => {
  try {
    const r = await confirmExpense(x);
    if (x.key && x.category !== UNCAT)
      await learn(x.key, { category: x.category, need: x.need, note: x.note, label: x.label ?? '' }, ruleRev(x.key), true);
    await after(r);
  } catch (e) {
    await fail(e);
  }
};

const remove = async (x: ExpenseItem): Promise<void> => {
  if (!window.confirm('Apagar este lançamento?')) return;
  try {
    await after(await removeExpense(x));
  } catch (e) {
    await fail(e);
  }
};

const toggleIncome = async (x: IncomeItem): Promise<void> => {
  try {
    await after(await skipIncome(x.id, x.rev, !x.skip));
  } catch (e) {
    await fail(e);
  }
};

// Formulário
let open = $state(false);
let editing = $state<ExpenseItem | null>(null);
let date = $state('');
let cents = $state<number | null>(null);
let category = $state('');
let label = $state('');
let need = $state<'' | 'essential' | 'flexible'>('');
let note = $state('');
let similar = $state(true);
let formError = $state('');
let formKey = $state(0);

const today = (): string => new Date().toISOString().slice(0, 10);
const openForm = (x: ExpenseItem | null): void => {
  editing = x;
  date = x?.date ?? (month === today().slice(0, 7) ? today() : `${month}-01`);
  cents = x?.amountCents ?? null;
  category = x && x.category !== UNCAT ? x.category : '';
  label = x?.label ?? '';
  need = x?.need ?? '';
  note = x?.note ?? '';
  similar = true;
  formError = '';
  formKey++;
  open = true;
};
const nSimilar = $derived(editing ? similarCount(items, editing) : 0);

const submit = async (e: Event): Promise<void> => {
  e.preventDefault();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return void (formError = 'Confira a data.');
  if (!cents || cents <= 0) return void (formError = 'Confira o valor.');
  if (!category.trim()) return void (formError = 'Escolha a categoria.');
  const f: ExpenseForm = { date, amountCents: cents, category: category.trim(), note: note.trim(), need, label: label.trim() };
  try {
    const r = await saveExpense(editing, f);
    if (editing?.key) await learn(editing.key, f, ruleRev(editing.key), similar);
    open = false;
    await after(r);
  } catch (err) {
    formError = messageFor(err);
  }
};
</script>

<section class="stack">
  <div class="panel">
    <div class="chips" role="group" aria-label="Filtrar lançamentos">
      {#each FILTERS as f (f.id)}
        <button class="chip" type="button" aria-pressed={filter === f.id} onclick={() => (filter = f.id)}>{f.label}</button>
      {/each}
      {#if !readonly()}<button class="btn" type="button" onclick={() => openForm(null)}>+ Novo gasto</button>{/if}
    </div>
    {#if error}<p class="msg bad" role="alert">{error}</p>{/if}
    {#if notice}<p class="msg" role="status">{notice}</p>{/if}

    {#if !shown.length}
      {#if loading}<p class="mu" role="status">Carregando…</p>{:else}<EmptyState title="Nenhum lançamento.">{monthName(month)} não tem lançamentos neste filtro.</EmptyState>{/if}
    {:else}
      <ul class="list">
        {#each shown as x (x.id)}
          <li>
            <div class="main">
              {x.category} · {eur(x.amountCents)}
              <div class="sub">{dayBR(x.date)}{x.note ? ` · ${x.note}` : ''}</div>
              <div class="pills">
                {#if x.card}<Pill>Cartão de crédito</Pill>{/if}
                {#if x.coverflex}<Pill>Coverflex</Pill>{/if}
                {#if x.inst}<Pill tone={x.inst.last ? 'soon' : ''}>{instLabel(x.inst)}</Pill>{/if}
                {#if x.label}<Pill>{x.label}</Pill>{/if}
                {#if x.need}<Pill>{NEED_LABEL[x.need]}</Pill>{/if}
                {#if x.auto}<Pill tone="soon">{x.category === UNCAT ? 'definir categoria' : 'palpite: confira'}</Pill>{/if}
              </div>
            </div>
            {#if !readonly()}
              <div class="acts">
                {#if x.auto && x.category !== UNCAT}<button type="button" onclick={() => confirm(x)} title="Confirmar categoria e tipo">✓ Confirmar</button>{/if}
                <button type="button" onclick={() => openForm(x)}>Editar</button>
                <button type="button" class="del" onclick={() => remove(x)}>Apagar</button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  {#if income.length}
    <div class="panel">
      <h2>Entradas do mês</h2>
      <ul class="list">
        {#each income as x (x.id)}
          <li class:done={x.skip}>
            <span class="main">{dayBR(x.date)} · {INCOME_KIND_LABEL[x.kind] ?? x.kind}{x.note ? ` · ${x.note}` : ''}<span class="sub"> {eur(x.amountCents)}{x.skip ? ' · não conta como receita' : ''}</span></span>
            {#if !readonly()}<button type="button" onclick={() => toggleIncome(x)}>{x.skip ? 'Voltar a contar' : 'Não é receita'}</button>{/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</section>

<Sheet bind:open title={editing ? 'Editar gasto' : 'Novo gasto'}>
  {#key formKey}
    <form onsubmit={submit} novalidate>
      <div class="two">
        <label class="field" for="lf-date"><span class="lab">Data</span><input id="lf-date" type="date" bind:value={date} required /></label>
        <MoneyInput id="lf-amount" label="Valor (€)" bind:cents />
      </div>
      <CategorySelect id="lf-cat" label="Categoria" bind:value={category} options={categories} />
      <label class="field" for="lf-label"><span class="lab">Rótulo (opcional: detalha a categoria)</span><input id="lf-label" maxlength="30" autocomplete="off" bind:value={label} /></label>
      <label class="field" for="lf-need">
        <span class="lab">Tipo de gasto</span>
        <select id="lf-need" bind:value={need}>
          <option value="">Não definido</option>
          <option value="essential">Essencial (aluguel, luz, mercado…)</option>
          <option value="flexible">Flexível (lazer, assinaturas…)</option>
        </select>
      </label>
      <label class="field" for="lf-note"><span class="lab">Descrição (opcional)</span><input id="lf-note" maxlength="120" bind:value={note} /></label>
      {#if editing?.key}
        <label class="check"><input type="checkbox" bind:checked={similar} /> <span>{nSimilar ? `Aplicar aos ${nSimilar} lançamentos parecidos ainda não confirmados` : 'Lembrar para os próximos extratos'}</span></label>
      {/if}
      {#if formError}<p class="msg bad" role="alert">{formError}</p>{/if}
      <div class="actions">
        <button class="btn ghost" type="button" onclick={() => (open = false)}>Cancelar</button>
        <button class="btn" type="submit">Salvar</button>
      </div>
    </form>
  {/key}
</Sheet>
