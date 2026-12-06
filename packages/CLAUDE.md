# Argos v2 (pacotes)

Argos v2 em TypeScript, na `main` e em produção. A v1 foi desligada e só existe na tag `v1-final` e na branch `v1`.

- Regra número um: dado pessoal nunca entra no git (repositório público): nem em testes, fixtures, docs, skills ou mensagens de commit. Testes só com dados fictícios. `node scripts/install-hooks.mjs` instala a guarda (`scripts/check-public.mjs`).
- Nunca pedir, escrever, imprimir ou registrar token.
- Push só com pergunta ao dono, a cada vez (a `main` publica no Pages; outras branches geram prévias).
- Antes de commitar: `npm run typecheck && npm test`.
- `packages/web` (`@argos/web`): shell do PWA em Svelte 5 + Vite, sem SvelteKit. `npm run web:build` (build + orçamento de tamanho), `node packages/web/dev/mock-server.mjs` (dados fictícios; código de pareamento ABCD2345). Proibido `{@html}`, `innerHTML` e `style="..."` estático (CSP); o teste `no-html-injection` garante. Rotas leem `router.params`, sem props. Biome ignora `*.svelte` (usa `svelte-check`).
- Estrutura: `packages/core` (`@argos/core`), um subpath por área em `src/<área>/index.ts`; testes em `core/test/<área>/`, comparações com o v1 em `core/parity/`. Sem `src/index.ts` central.
- O plano-mestre fica na biblioteca do dono, fora do repositório.
- Texto em português (Brasil).
