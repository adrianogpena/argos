# Leitura (mangá, manhwa, manhua e novels)

Vale a mesma regra número um: nenhum dado pessoal real aqui (nem o nome de usuário do AniList, nem títulos da lista).

**Sem tela no app, de propósito.** Os dados ficam só no banco (migrações `0009_reading.sql` e `0010_reading_details.sql`) para o Claude analisar o gosto do dono, com vários perfis por gênero ou tema, e recomendar ou desaconselhar obras. Quem lê são as ferramentas MCP `reading_list` (filtros `status`, `kind`, `genre`, `tag`, `minRank`, `recentDays`) e `reading_detail` (ficha completa de até 20 obras).

| Tabela | Conteúdo |
|---|---|
| `reading_items` | a entrada do dono: status, progresso, `progress_ratio` (calculado; nulo sem total de capítulos), notas, datas, favorito, privado |
| `reading_media` | a obra: títulos, sinônimos, descrição, origem, médias, popularidade (`id` = `reading_items.source_id`) |
| `reading_tags`, `reading_media_tags` | dicionário de tags (nome, categoria) e tag por obra (`rank` de 0 a 100, `spoiler`) |
| `reading_media_genres`, `reading_media_staff` | gêneros e equipe (até 25 por obra) |
| `reading_media_links` | relações e até 10 recomendações (`relation = 'RECOMMENDATION'`, votos em `rating`) |
| `reading_activity` | histórico de atividades do AniList (o do Overview): quando cada capítulo foi lido |

- **Status** como no AniList, em inglês: reading, planning, completed, rereading, paused, dropped.
- **Tipos**: manga, manhwa, manhua e novel. Do AniList: formato `NOVEL` → novel; senão pelo país de origem (KR manhwa, CN/TW/HK manhua, resto mangá).
- **Nota** em décimos (7,5 → 75).
- **Datas** como informadas: AAAA, AAAA-MM ou AAAA-MM-DD.
- **Última leitura** (`lastReadAt`): sai do histórico, só de capítulo lido ou obra concluída. É mais confiável que `activity_at` (`updatedAt` do AniList), que muda com qualquer edição. "Reading" sem leitura há muito tempo é abandono provável.
- **Mais lidos no período**: `reading_list` com `recentDays` ordena por capítulos distintos lidos.
- `source`: `anilist` (importado) ou `manual`.

## MangaUpdates (complemento)

O AniList é a fonte do que o dono lê (status, progresso, datas). O MangaUpdates só acrescenta informação para os perfis e as recomendações, na tabela `reading_mu` (migração `0011`): último capítulo traduzido, andamento, edição em inglês, nota, gêneros, categorias com votos e recomendações. Nada dele altera `reading_items`.

- **Ligação**: busca pelo título romanizado e, sem confirmar, pelo inglês e pelo original; confirma por mesmo tipo, título igual (ou associado) e ano (±1) ou autor em comum (`muConfirms`). Sem confirmação fica `doubt` (com candidatos) ou `none`; `reading_link` liga à mão.
- **Atualização**: job `reading-mu` do Cron, um lote pequeno por dia (obras ligadas revistas a cada 7 dias, as demais a cada 30). Para encher de uma vez, repetir `reading_mu_sync` até `remaining` zerar.
- **`chaptersBehind`**: último traduzido menos o progresso. A numeração pode divergir do AniList (temporadas que recomeçam do 1).
- **Regras da API**: User-Agent com o nome do app, cerca de 2 buscas por segundo, citar o MangaUpdates com link; nada de copiar a base em massa nem usar os dados para treinar IA.

## Perfis de leitor

Vários perfis por tema, cada um com os temas que o definem e as tags vinculadas (nomes em inglês, como nos sites). Os perfis ficam só no banco (migração `0012`: `reading_profiles`, `reading_profile_tags`, `reading_profile_links`).

- **Obra no perfil**: tem um tema de `any_of`, dois de `two_of`, ou foi vinculada à mão (`media_ids`). É calculado na consulta, então uma obra nova entra sozinha. Tag do AniList vale com `rank` a partir de 60; categoria do MangaUpdates, com voto positivo.
- **Gostou ou parou** (`readingTaste`): gostou = concluída, relendo ou lida no último ano; parou = largada, pausada ou "Reading" parada há mais de um ano. Planejada não conta.
- **Ferramenta `reading_profiles`**: sem `profile`, o resumo; com `profile`, também as obras e as candidatas (recomendações do AniList e do MangaUpdates para as obras gostadas, sem as que já estão na lista).
- **Toda obra citada com link** (decisão do dono): as ferramentas `reading_list`, `reading_detail` e `reading_profiles` devolvem `link`, a obra já em Markdown (`workLink`: MangaUpdates e, na falta, AniList), também nas obras de base (`from`), e a regra `LINK_RULE` na descrição e na resposta. Vale para qualquer menção, mesmo repetida na frase.
- **Trocar os perfis**: `npm run argos -- push reading-profiles <arquivo>` (`{profiles, tags}`; simula, `--apply` grava). Troca todos de uma vez.
- **Decisão do dono**: não há tags "a evitar"; os temas das obras paradas não foram o motivo de parar.

### No Claude do celular

O conector é adicionado em `claude.ai/customize/connectors` (a conta leva para o app): URL do Worker terminada em `/mcp` (a mesma do `.mcp.json`; o site não repassa `/mcp`); em "Sign-in method", "API key", enviado como `Authorization: Bearer`. O token é de um aparelho próprio, para poder ser revogado sozinho, de escopo `reading` (coluna `devices.area`, migração `0013`): só alcança `/mcp` e, nele, só as ferramentas `reading_*` que não gravam. Para criar: `npm run argos -- device pair --scope=reading --name=Celular`, que grava em `~/.argos/v2/prod.reading.env`.

## Atualizar a lista

O AniList recusa (403) as buscas feitas pelo Worker, então a lista é baixada no navegador do dono e enviada pelo CLI:

1. Na página do AniList com o login do dono (sem login, as entradas privadas não vêm), rode `ANILIST_QUERY` e `ANILIST_FAVOURITES_QUERY` (`packages/core/src/reading/anilist-query.ts`), página por página. Junte as entradas sem repetir `media.id` e marque `favourite: true` nas favoritas.
2. Salve `{entries:[...]}` **fora do repositório** e rode `npm run argos -- push reading <arquivo>` (simula; `--apply` grava). O CLI manda lotes de 50. Apague o arquivo depois.
3. Histórico: `ANILIST_ACTIVITY_QUERY`, página por página (cerca de 30 pedidos por minuto; para atualizar, bastam as páginas novas), salvo como `{activities:[...]}` e enviado com `push reading-activity`.

Só o que mudou é gravado; nada é apagado (o que sumiu do AniList entra em `missing`). Tags, gêneros, equipe e ligações são refeitos só nas obras em que mudaram. Favorito que não está na lista não é guardado. A ferramenta `reading_sync` busca direto pelo Worker e só funciona se o AniList voltar a aceitá-lo.
