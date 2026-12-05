// Pages Function de passagem: com ela, toda requisição passa pela Function e a resposta vem do deploy atual,
// em vez do HTML v1 antigo que ficou no cache de borda (s-maxage de 7 dias).
export const pass = (next: () => Promise<Response>): Promise<Response> => next();

export const onRequest = ({ next }: { next: () => Promise<Response> }): Promise<Response> => pass(next);
