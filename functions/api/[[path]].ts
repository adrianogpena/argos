// Pages Function: repassa /api/* do site para a API v2 (Worker argos-api), mantendo a mesma origem.
// O navegador só fala com o próprio site (CSP connect-src 'self'); o token do aparelho segue no cabeçalho Authorization.
export const UPSTREAM = 'https://argos-api.adrianogpena.workers.dev';

export const forward = (request: Request, fetcher: typeof fetch = fetch): Promise<Response> => {
  const url = new URL(request.url);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const init: RequestInit & { duplex?: 'half' } = {
    method: request.method,
    headers: request.headers,
    redirect: 'manual',
  };
  if (hasBody) {
    init.body = request.body;
    init.duplex = 'half';
  }
  return fetcher(new Request(`${UPSTREAM}${url.pathname}${url.search}`, init));
};

export const onRequest = ({ request }: { request: Request }): Promise<Response> => forward(request);
