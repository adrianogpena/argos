import type { Component } from 'svelte';

export type Tab = 'inicio' | 'transporte' | 'carro' | 'gastos' | 'saude' | 'leitura';

export interface RouteDef {
  pattern: string;
  tab: Tab | null;
  title: string;
  load: () => Promise<{ default: Component<Record<string, never>> }>;
}

export const TABS: { tab: Tab; label: string; href: string }[] = [
  { tab: 'inicio', label: 'Início', href: '/' },
  { tab: 'transporte', label: 'Transporte', href: '/transporte' },
  { tab: 'carro', label: 'Carro', href: '/carro' },
  { tab: 'gastos', label: 'Gastos', href: '/gastos' },
  { tab: 'saude', label: 'Saúde', href: '/saude' },
  { tab: 'leitura', label: 'Leitura', href: '/leitura' },
];

export const ROUTES: RouteDef[] = [
  { pattern: '/', tab: 'inicio', title: 'Início', load: () => import('../routes/Home.svelte') },
  { pattern: '/transporte', tab: 'transporte', title: 'Transporte', load: () => import('../routes/Transporte.svelte') },
  {
    pattern: '/transporte/:sub',
    tab: 'transporte',
    title: 'Transporte',
    load: () => import('../routes/Transporte.svelte'),
  },
  { pattern: '/carro', tab: 'carro', title: 'Carro', load: () => import('../routes/Carro.svelte') },
  { pattern: '/carro/:sub', tab: 'carro', title: 'Carro', load: () => import('../routes/Carro.svelte') },
  { pattern: '/gastos', tab: 'gastos', title: 'Gastos', load: () => import('../routes/Gastos.svelte') },
  { pattern: '/gastos/:sub', tab: 'gastos', title: 'Gastos', load: () => import('../routes/Gastos.svelte') },
  { pattern: '/gastos/banco/:month', tab: 'gastos', title: 'Gastos', load: () => import('../routes/Gastos.svelte') },
  { pattern: '/cartao', tab: 'gastos', title: 'Cartão', load: () => import('../routes/Cartao.svelte') },
  { pattern: '/cartao/:sub', tab: 'gastos', title: 'Cartão', load: () => import('../routes/Cartao.svelte') },
  { pattern: '/faturas', tab: 'gastos', title: 'Faturas', load: () => import('../routes/Faturas.svelte') },
  { pattern: '/faturas/:sub', tab: 'gastos', title: 'Faturas', load: () => import('../routes/Faturas.svelte') },
  { pattern: '/saude', tab: 'saude', title: 'Saúde', load: () => import('../routes/Saude.svelte') },
  { pattern: '/saude/:membro/:sub', tab: 'saude', title: 'Saúde', load: () => import('../routes/Saude.svelte') },
  { pattern: '/leitura', tab: 'leitura', title: 'Leitura', load: () => import('../routes/Leitura.svelte') },
  { pattern: '/aparelhos', tab: null, title: 'Aparelhos', load: () => import('../routes/Devices.svelte') },
  { pattern: '/sobre', tab: null, title: 'Sobre', load: () => import('../routes/About.svelte') },
];

export const NOT_FOUND: RouteDef = {
  pattern: '*',
  tab: null,
  title: 'Não encontrado',
  load: () => import('../routes/NotFound.svelte'),
};
