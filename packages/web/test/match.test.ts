import { describe, expect, it } from 'vitest';
import { matchPath } from '../src/lib/match.js';

describe('matchPath', () => {
  it('casa rotas fixas e ignora query e hash', () => {
    expect(matchPath('/gastos', '/gastos')).toEqual({ params: {} });
    expect(matchPath('/gastos', '/gastos?month=2026-11#x')).toEqual({ params: {} });
    expect(matchPath('/', '/')).toEqual({ params: {} });
  });

  it('extrai parâmetros e decodifica', () => {
    expect(matchPath('/saude/:membro/:sub', '/saude/Ana%20Exemplo/exames')).toEqual({
      params: { membro: 'Ana Exemplo', sub: 'exames' },
    });
  });

  it('recusa tamanhos diferentes, segmentos diferentes e escapes inválidos', () => {
    expect(matchPath('/gastos', '/gastos/x')).toBeNull();
    expect(matchPath('/gastos/:a', '/carro/x')).toBeNull();
    expect(matchPath('/x/:a', '/x/%E0%A4%A')).toBeNull();
  });
});
