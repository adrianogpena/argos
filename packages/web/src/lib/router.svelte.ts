import type { Component } from 'svelte';
import { matchPath } from './match.js';
import { NOT_FOUND, ROUTES, type RouteDef, type Tab } from './routes.js';

export interface Current {
  path: string;
  tab: Tab | null;
  title: string;
  params: Record<string, string>;
  component: Component<Record<string, never>> | null;
}

export const router: Current = $state({ path: '/', tab: null, title: 'Argos', params: {}, component: null });

const resolve = (path: string): { def: RouteDef; params: Record<string, string> } => {
  for (const def of ROUTES) {
    const m = matchPath(def.pattern, path);
    if (m) return { def, params: m.params };
  }
  return { def: NOT_FOUND, params: {} };
};

let token = 0;

export const show = async (path: string): Promise<void> => {
  const mine = ++token;
  const { def, params } = resolve(path);
  const mod = await def.load();
  if (mine !== token) return;
  router.path = path;
  router.tab = def.tab;
  router.title = def.title;
  router.params = params;
  router.component = mod.default;
  document.title = def.title === 'Início' ? 'Argos' : `${def.title} · Argos`;
};

export const navigate = (path: string, replace = false): void => {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  void show(path.split('?')[0] ?? '/');
};

/** Links internos viram navegação sem recarregar; o resto (nova aba, modificadores, externo) segue normal. */
export const interceptLinks = (): void => {
  window.addEventListener('click', (ev: MouseEvent) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const a = (ev.target as Element | null)?.closest?.('a');
    if (!a || a.target || a.hasAttribute('download')) return;
    const href = a.getAttribute('href');
    if (!href?.startsWith('/') || href.startsWith('//')) return;
    ev.preventDefault();
    navigate(href);
  });
  window.addEventListener('popstate', () => void show(location.pathname));
};
