import { describe, expect, it } from 'vitest';
import { pass } from '../_middleware.js';

describe('middleware de passagem', () => {
  it('devolve a resposta do deploy atual sem alterar', async () => {
    const res = new Response('<title>Argos</title>', { status: 200 });
    expect(await pass(async () => res)).toBe(res);
  });
});
