# Argos: plano e decisões

Leia este arquivo inteiro antes de mexer em qualquer coisa. O dono fala português (Brasil); converse e escreva as telas em português.

O Argos é um painel pessoal (dashboard) para os dados do dia a dia do dono: Início, Transporte (ônibus STCP/UNIR e Metro), Carro, Gastos, Cartão, Saúde e Faturas. Nasceu como **Paragem** (app de ônibus) e virou **Argos** (o gigante de cem olhos).

**A v2 substituiu a v1 em 2026-12-06 e a v1 foi desligada no mesmo dia**: Workers `vault`, `argos-proxy` e `paragem-proxy` e o KV `VAULT` apagados (o projeto Pages `argos` é a v2). A v1 (HTML/JS puro + cofre em KV) só existe como referência na tag `v1-final` e na branch `v1`; o último backup dela está em `~/.argos/v2/backups/v1-final-2026-12-06.json`.

Os detalhes ficam em `docs/` (no repositório, para qualquer sessão ler). Abra só o arquivo do assunto em que for mexer:

| Assunto | Arquivo |
|---|---|
| Tabela dos módulos | `docs/modulos.md` |
| Ônibus STCP/UNIR, Metro | `docs/transporte.md` |
| Preço do gasóleo (Carro) | `docs/carro.md` |
| Extrato do banco e Gastos | `docs/gastos.md` |
| Faturas do mercado, QR fiscal, e-fatura | `docs/faturas.md` |
| Testes | `docs/testes.md` |
| Ideias futuras | `docs/ideias.md` |
| Aceites de cada fase da v2 e a virada | `docs/v2-aceite-f*.md`, `docs/v2-virada-f10b.md` |

## Regra número um: dados pessoais nunca entram no git

O repositório e o site são **públicos**. Portanto:

- O repositório contém **somente código**. Nada de dados reais, nem como exemplo: nem trajetos, paradas de casa/trabalho/escola, endereços, placas, valores, kms, NIFs, tokens. Vale para testes, fixtures, docs, skills e mensagens de commit.
- Os dados ficam no banco D1 `argos`, atrás do Worker `argos-api` (acesso por token de aparelho). `node scripts/install-hooks.mjs` instala a guarda (`scripts/check-public.mjs`) uma vez por clone.
- Nunca commitar: `.env`, `.dev.vars`, `backup-*.json`, `data/` (exceto `data/public/`), `*.pem`.
- Testes usam dados **fictícios** (paradas `vng:1`…, nomes "Praça Exemplo"). Única exceção de dado real: o que é público (GTFS do Metro, rede UNIR em `data/public/`).
- Se uma tarefa pedir dado pessoal real no código, pare e proponha guardar no banco.
- **Nunca pedir, escrever, imprimir ou registrar token.** Credenciais ficam em `~/.argos/v2/*.env` (fora do git). Se precisar de uma, usar `request_credential`.

## Arquitetura (v2)

TypeScript em monorepo npm (`packages/*`, escopo `@argos/*`):

- `core`: lógica pura por área (`base`, `transport`, `car`, `health`, `money`, `card`, `home`, `documents`), um subpath por área em `src/<área>/index.ts`; sem `src/index.ts` central. Valores em **centavos inteiros** (`amountCents`, `priceMilli`, `balanceCents`).
- `db`: esquema e migrações do D1. `api`: rotas (Hono) e ferramentas MCP. `worker`: o Worker `argos-api` (Cron diário 06:30 UTC: aviso do Metro, preço do gasóleo, backup semanal para o R2 `argos-backup`, retenção da auditoria).
- `web`: PWA em Svelte 5 + Vite, sem SvelteKit. Proibido `{@html}`, `innerHTML` e `style="..."` estático (CSP); o teste `no-html-injection` garante. Rotas leem `router.params`, sem props. `node packages/web/dev/mock-server.mjs` sobe dados fictícios (código de pareamento ABCD2345).
- `cli` (`npm run argos -- ...`): `device pair`, `link-receipts`, `unir scan|push`, `export`. `migrate` (`npm run migrate -- ...`): ferramentas da virada, sem uso agora que o cofre v1 foi apagado (`backup-v1`, `sync`, `parity`, `export-legacy`).
- `functions/` (Pages Function) repassa `/api` para o Worker.
- Produção: `https://argos-ejb.pages.dev` (Cloudflare Pages, origem própria: sites em `*.github.io` do mesmo usuário compartilhariam o `localStorage`). O push da `main` publica o site mas **não** o Worker: `npx wrangler deploy` em `packages/worker` (e `wrangler d1 migrations apply argos --remote` se houver migração), com OK do dono.
- Acesso do Claude aos dados: ferramentas MCP `argos` (`mcp__argos__*`, ver `.mcp.json` e `~/.argos/v2/prod.mcp.env`). Skills: `importar-extrato` (banco e cartão) e `importar-documentos` (talões, exames, Via Verde). Toda ferramenta que grava tem `apply:false` (simula) por padrão.
- Lotes grandes de gravação: um lote de 500 no `link-receipts` deu erro 500 no Worker (muitas consultas por requisição); divida em lotes menores (hoje 100).

## Convenções

- Visual: variáveis CSS `--bg`, `--surface`, `--ink`, tema claro/escuro automático, fontes Archivo e IBM Plex Mono. Gráficos: uma cor por série, eixo único, rótulos diretos, dica ao passar o mouse e ao focar (acessível pelo teclado). Ver a skill `dataviz`.
- Valores em euro (`€`), formatados com `pt-BR`. Aceitar vírgula decimal nas entradas. Texto digitado pelo usuário nunca entra em HTML cru.
- Toda lógica nova vai em `packages/core` com teste em `packages/core/test/<área>/`.
- Comandos: `npm run typecheck`, `npm test`, `npm run lint` (biome; ignora `*.svelte`, que usa `svelte-check`), `npm run web:build`, `npm run e2e`.
- `*.tsbuildinfo` e `.vitest/` não vão para o git.
- Texto em português (Brasil).

## Git

- Push direto na `main` é permitido (sem PR), mas **sempre pergunte ao dono antes de cada push**: a `main` publica no Cloudflare Pages, e branches geram prévias. Commitar localmente não precisa de pergunta; o push precisa, toda vez (aprovação anterior não vale para o próximo push).
- Antes de commitar: `npm run typecheck && npm test` e conferir que o diff não leva dado pessoal (regra número um).
- Mensagem de commit: uma linha, sem corpo.

## Decisões do dono

1. Repositório **público**; nome **Argos**; repositório novo, sem histórico (o antigo `paragem` foi apagado, o histórico tinha trajetos pessoais).
2. Hospedagem: **Cloudflare Pages, não GitHub Pages** (origem própria).
3. Para revogar um aparelho, revogue o token dele (`device`); não há botão "sair e apagar".
4. Limite aceito: a Cloudflare hospeda os dados. A cota gratuita do D1 (100 000 gravações por dia, por conta, zera à 00:00 UTC) vale para tudo: cargas grandes pedem um dia sem outro uso.
