# Testes

Vale a mesma regra número um: nenhum dado pessoal real aqui. Testes usam dados fictícios.

```
npm run typecheck   tsc em todos os pacotes + svelte-check
npm test            vitest: projetos core, db, api, cli, worker, functions e web
npm run lint        biome (ignora *.svelte)
npm run coverage    vitest com limites por pacote
npm run web:build   build do PWA + orçamento de tamanho por rota
npm run e2e         Playwright (E2E_CHANNEL=msedge usa o Edge local); um arquivo: npx playwright test e2e/<área>.spec.ts
```

- Lógica nova vai em `packages/core/src/<área>/` com teste em `packages/core/test/<área>/`.
- `node packages/web/dev/mock-server.mjs` sobe a API com dados fictícios (código de pareamento ABCD2345) para o `e2e` e para ver o site.
- `node scripts/check-public.mjs <arquivos>` procura dado pessoal (IBAN, NIF, e-mail, token); roda na CI e no hook de commit (`node scripts/install-hooks.mjs`).
- Antes de commitar: `npm run typecheck && npm test`.
