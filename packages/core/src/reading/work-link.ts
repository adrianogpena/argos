/** Obra como link Markdown pronto para copiar; prefere o MangaUpdates. Sem nenhum endereço, só o título. */
export const workLink = (title: string, urls: Iterable<string | null | undefined>): string => {
  const all = [...urls].filter((u): u is string => !!u);
  const url = all.find((u) => /^https?:\/\/(www\.)?mangaupdates\.com\//.test(u)) ?? all[0];
  const text = title.replace(/[\\[\]]/g, '\\$&');
  return url ? `[${text}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})` : text;
};

/** Vai na descrição e na resposta das ferramentas de Leitura. */
export const LINK_RULE =
  'Regra do dono: TODA menção a uma obra na resposta é um link, inclusive a recomendação principal, os títulos e tabelas, as obras em que a recomendação se baseia e as repetidas na mesma frase; nunca escreva só o nome. Copie o campo link (já é Markdown, com o MangaUpdates de preferência). Para obra achada fora destas ferramentas, use o link da página dela no MangaUpdates ou no AniList, conferido na web; nunca invente um endereço.';
