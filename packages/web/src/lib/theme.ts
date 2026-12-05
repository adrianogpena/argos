export type Theme = 'auto' | 'light' | 'dark';

export const THEMES: Theme[] = ['auto', 'light', 'dark'];
const KEY = 'argos.theme';
const META: Record<'dark' | 'light', string> = { dark: '#101316', light: '#F4F2EC' };
export const THEME_LABEL: Record<Theme, string> = { auto: 'automático', light: 'claro', dark: 'escuro' };

export const getTheme = (): Theme => {
  try {
    const t = localStorage.getItem(KEY);
    if (t === 'auto' || t === 'light' || t === 'dark') return t;
  } catch {
    /* sem storage: padrão */
  }
  return 'dark';
};

export const applyTheme = (t: Theme = getTheme()): void => {
  document.documentElement.dataset.theme = t;
  const light =
    t === 'light' ||
    (t === 'auto' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches);
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]'))
    m.content = light ? META.light : META.dark;
};

export const setTheme = (t: Theme): void => {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* sem storage: vale só nesta sessão */
  }
  applyTheme(t);
};

export const nextTheme = (t: Theme): Theme => THEMES[(THEMES.indexOf(t) + 1) % THEMES.length] as Theme;
