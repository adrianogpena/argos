import { beforeEach, describe, expect, it } from 'vitest';
import { applyTheme, getTheme, nextTheme, setTheme } from '../src/lib/theme.js';

beforeEach(() => {
  localStorage.clear();
  document.head.innerHTML = '<meta name="theme-color" content="#000">';
  delete document.documentElement.dataset.theme;
});

describe('tema', () => {
  it('padrão escuro e ciclo auto → claro → escuro', () => {
    expect(getTheme()).toBe('dark');
    expect(nextTheme('auto')).toBe('light');
    expect(nextTheme('light')).toBe('dark');
    expect(nextTheme('dark')).toBe('auto');
  });

  it('guarda a escolha e ajusta theme-color', () => {
    setTheme('light');
    expect(localStorage.getItem('argos.theme')).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.querySelector('meta[name=theme-color]')?.getAttribute('content')).toBe('#F4F2EC');
    setTheme('dark');
    expect(document.querySelector('meta[name=theme-color]')?.getAttribute('content')).toBe('#101316');
  });

  it('valor inválido guardado volta ao padrão', () => {
    localStorage.setItem('argos.theme', 'roxo');
    expect(getTheme()).toBe('dark');
    applyTheme();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
