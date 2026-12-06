# Argos

Painel pessoal (dashboard) para os dados do dia a dia: Início, Transporte (ônibus STCP/UNIR e Metro), Carro, Gastos, Cartão, Saúde e Faturas.

TypeScript em monorepo npm (`packages/*`): `core` (lógica pura), `db` (D1), `api` (Hono + MCP), `worker` (Cloudflare Worker `argos-api`), `web` (PWA em Svelte 5), `cli` e `migrate`.

O repositório é público e contém só código. Os dados pessoais ficam no banco D1, atrás do Worker. Plano, regras e decisões: `CLAUDE.md` e `docs/`.

```
npm ci
npm run typecheck && npm test && npm run lint
npm run web:build
node packages/web/dev/mock-server.mjs   # dados fictícios, código de pareamento ABCD2345
```

A versão anterior (HTML/JS puro com cofre em KV) está na tag `v1-final` e na branch `v1`.
