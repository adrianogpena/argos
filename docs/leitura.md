# Leitura (mangá, manhwa, manhua e novels)

Vale a mesma regra número um: nenhum dado pessoal real aqui (nem o nome de usuário do AniList, nem títulos da lista).

**Sem tela no app, de propósito.** Os dados ficam só no banco (tabela `reading_items`, migração `0009_reading.sql`) para o Claude analisar o perfil de leitor do dono e recomendar obras novas. Quem lê é a ferramenta MCP `reading_list` (filtros `status` e `kind`).

- **Status** como no AniList, em inglês: reading, planning, completed, rereading, paused, dropped.
- **Tipos**: manga, manhwa, manhua e novel. Do AniList: formato `NOVEL` → novel; senão pelo país de origem (KR manhwa, CN/TW/HK manhua, resto mangá).
- **Nota** em décimos (7,5 → 75).
- `source`: `anilist` (importado) ou `manual`.

## Atualizar a lista

O AniList recusa (403) as buscas feitas pelo Worker, então a lista é baixada na máquina do dono e enviada pelo CLI: baixe `{entries:[...]}` da API GraphQL do AniList (`MediaListCollection`, type MANGA, mesmos campos de `AniListEntry` em `packages/core/src/reading/`), salve fora do repositório e rode `npm run argos -- push reading <arquivo>` (simula; `--apply` grava). Só o que mudou é gravado; nada é apagado (o que sumiu do AniList entra em `missing`). A ferramenta `reading_sync` busca direto pelo Worker e só funciona se o AniList voltar a aceitá-lo.
