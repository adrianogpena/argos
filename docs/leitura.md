# Leitura (mangá, manhwa, manhua e novels)

Vale a mesma regra número um: nenhum dado pessoal real aqui (nem o nome de usuário do AniList, nem títulos da lista).

Rota `/leitura` (`Leitura.svelte`), lógica em `packages/core/src/reading/`, tabela `reading_items` (migração `0009_reading.sql`).

- **Rótulos** em inglês, como no AniList: Reading, Planning, Completed, Rereading, Paused, Dropped. Todos aparecem na tela, mesmo com zero.
- **Tipos**: Manga, Manhwa, Manhua e Novel. Do AniList: formato `NOVEL` → Novel; senão pelo país de origem (KR manhwa, CN/TW/HK manhua, resto mangá).
- **Nota** guardada em décimos (7,5 → 75).
- **Origem** (`source`): `anilist` (sincronizado) ou `manual` (lançado no app, p.ex. web novels). Só os manuais são editáveis na tela (o sync reescreveria o resto).

## Sincronizar com o AniList

Ferramenta MCP `reading_sync` (`user`, `apply:false` simula). A lista do usuário precisa ser pública. O Worker busca em `graphql.anilist.co`, insere novos e atualiza status, progresso, nota e datas do que mudou; nada é apagado (o que sumiu do AniList só entra em `missing`). Novels que o dono lê só no AniList entram sozinhos (formato `NOVEL`); o resto, à mão.

Depois de mexer no Worker ou na migração: `npx wrangler deploy` em `packages/worker` e `wrangler d1 migrations apply argos --remote`, com OK do dono.
