import { describe, expect, it } from 'vitest';
import { forward, UPSTREAM } from '../api/[[path]].js';

const capture = () => {
  const seen: { req?: Request; body?: string } = {};
  const fetcher = (async (input: Request) => {
    seen.req = input;
    seen.body = await input.text();
    return new Response('{"ok":true}', { status: 201, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { seen, fetcher };
};

describe('proxy /api', () => {
  it('leva caminho e query para a API e devolve a resposta', async () => {
    const { seen, fetcher } = capture();
    const res = await forward(new Request('https://site.exemplo/api/fiscal-docs?month=2026-12'), fetcher);
    expect(seen.req?.url).toBe(`${UPSTREAM}/api/fiscal-docs?month=2026-12`);
    expect(seen.req?.method).toBe('GET');
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('mantém método, Authorization e corpo nas escritas', async () => {
    const { seen, fetcher } = capture();
    await forward(
      new Request('https://site.exemplo/api/fiscal-docs/qr', {
        method: 'POST',
        headers: { authorization: 'Bearer ag2_ficticio', 'content-type': 'application/json' },
        body: '{"raw":"A:1*B:2"}',
      }),
      fetcher,
    );
    expect(seen.req?.method).toBe('POST');
    expect(seen.req?.headers.get('authorization')).toBe('Bearer ag2_ficticio');
    expect(seen.body).toBe('{"raw":"A:1*B:2"}');
  });

  it('não segue redirecionamentos da API', async () => {
    const { seen, fetcher } = capture();
    await forward(new Request('https://site.exemplo/api/ping'), fetcher);
    expect(seen.req?.redirect).toBe('manual');
  });

  it('aceita POST do próprio site e tira o Origin antes de repassar', async () => {
    const { seen, fetcher } = capture();
    const res = await forward(
      new Request('https://site.exemplo/api/pair/redeem', {
        method: 'POST',
        headers: { origin: 'https://site.exemplo', 'content-type': 'application/json' },
        body: '{"code":"ABCDEFGH"}',
      }),
      fetcher,
    );
    expect(res.status).toBe(201);
    expect(seen.req?.headers.has('origin')).toBe(false);
  });

  it('recusa Origin de outro site sem chamar a API', async () => {
    const { seen, fetcher } = capture();
    const res = await forward(
      new Request('https://site.exemplo/api/fiscal-docs/qr', {
        method: 'POST',
        headers: { origin: 'https://outro.exemplo' },
        body: '{}',
      }),
      fetcher,
    );
    expect(res.status).toBe(403);
    expect(seen.req).toBeUndefined();
  });
});
