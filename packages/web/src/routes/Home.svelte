<script lang="ts">
import Tiles from '../components/Tiles.svelte';
import { session } from '../lib/session.svelte.js';

const when = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca';
const MODULES = [
  { href: '/transporte', name: 'Transporte', desc: 'Chegadas STCP, horários UNIR e Metro' },
  { href: '/carro', name: 'Carro', desc: 'Km, abastecimento, consumo e revisões' },
  { href: '/gastos', name: 'Gastos', desc: 'Resumo mensal, por categoria e faturas' },
  { href: '/cartao', name: 'Cartão', desc: 'Parcelas futuras e prazo para quitar' },
  { href: '/faturas', name: 'Faturas', desc: 'QR fiscal e itens do talão' },
  { href: '/saude', name: 'Saúde', desc: 'Medidas e exames' },
];
</script>

<Tiles items={[
  { k: 'Modo', v: session.mode === 'mirror' ? 'Espelho' : 'Ao vivo' },
  { k: 'Última sincronização', v: when(session.lastSync) },
  { k: 'Aparelho', v: session.device?.name ?? '—', s: session.device?.scope ?? '' },
]} />

<h2 class="lab">Módulos</h2>
<div class="mods">
  {#each MODULES as m (m.href)}
    <a class="panel mod" href={m.href}><h2>{m.name}</h2><p class="mu">{m.desc}</p></a>
  {/each}
</div>
