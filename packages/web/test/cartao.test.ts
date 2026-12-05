import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import fixture from '../dev/fixtures/card-statements.json';
import type { CardStatement } from '../src/lib/cartao.js';
import { DEFAULT_PLAN, readPlan, span } from '../src/lib/cartao.js';
import Historico from '../src/routes/cartao/Historico.svelte';
import Plano from '../src/routes/cartao/Plano.svelte';
import Situacao from '../src/routes/cartao/Situacao.svelte';

const statements = [...(fixture.items as unknown as CardStatement[])].sort((a, b) => a.stmt.localeCompare(b.stmt));
const last = statements[statements.length - 1] as CardStatement;

describe('Cartão', () => {
  it('Situação mostra dívida, parcela e quitação', () => {
    const { container } = render(Situacao, { last, stamp: 0.1373, detected: 'min', mode: 'percent', onmode: () => {} });
    const t = container.textContent ?? '';
    expect(t).toContain('Dívida no extrato de Outubro de 2026');
    expect(t).toContain('Quitação prevista');
    expect(t).toContain('Nos extratos você vem pagando: só o mínimo');
  });

  it('Meu plano compara plano e só o mínimo', () => {
    const { container } = render(Plano, { last, stamp: 0.1373, plan: DEFAULT_PLAN, rev: 0 });
    const t = container.textContent ?? '';
    expect(t).toContain('Quitação no plano');
    expect(t).toContain('Só o mínimo');
    expect(t).toContain('Sai da conta por mês');
  });

  it('Histórico lista os extratos', () => {
    const { container } = render(Historico, { statements, stamp: 0.1373, mode: 'percent' });
    expect(container.textContent).toContain('Setembro de 2026');
  });

  it('plano inválido volta ao padrão e duração em texto', () => {
    expect(readPlan({ extraCents: -5 }).extraCents).toBe(DEFAULT_PLAN.extraCents);
    expect(span(27)).toBe('2 anos e 3 m');
  });
});
