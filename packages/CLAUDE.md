# Argos v2 (pacotes)

Reescrita do Argos em TypeScript, na branch `v2`. O v1 continua em produção pela `main`.

- Regra número um: dado pessoal nunca entra no git (repositório público): nem em testes, fixtures, docs, skills ou mensagens de commit. Testes só com dados fictícios. `node scripts/install-hooks.mjs` instala a guarda (`scripts/check-public.mjs`).
- Nunca pedir, escrever, imprimir ou registrar token.
- Push só com pergunta ao dono, a cada vez. Não enviar a branch `v2` sem perguntar (gera prévias no Pages).
- Antes de commitar: `npm run typecheck && npm test` e os testes do v1 (`for f in test/*.test.mjs; do node "$f"; done`).
- `packages/web` (`@argos/web`): shell do PWA em Svelte 5 + Vite, sem SvelteKit. `npm run web:build` (build + orçamento de tamanho), `node packages/web/dev/mock-server.mjs` (dados fictícios; código de pareamento ABCD2345). Proibido `{@html}`, `innerHTML` e `style="..."` estático (CSP); o teste `no-html-injection` garante. Rotas leem `router.params`, sem props. Biome ignora `*.svelte` (usa `svelte-check`).
- Estrutura: `packages/core` (`@argos/core`), um subpath por área em `src/<área>/index.ts`; testes em `core/test/<área>/`, comparações com o v1 em `core/parity/`. Sem `src/index.ts` central.
- O v1 na raiz (`lib/`, `*.html`, `test/`...) é a especificação: só leitura.
- O plano-mestre fica na biblioteca do dono, fora do repositório.
- Texto em português (Brasil).
