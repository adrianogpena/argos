# Argos: plano e decisões

Leia este arquivo inteiro antes de mexer em qualquer coisa. O dono fala português (Brasil); converse e escreva as telas novas em português. O app de ônibus herdado está em inglês, e pode continuar assim.

Os detalhes ficam em `docs/` (no repositório, para qualquer sessão ler, inclusive pelo Claude web). Abra só o arquivo do assunto em que for mexer:

| Assunto | Arquivo |
|---|---|
| Tabela completa dos módulos | `docs/modulos.md` |
| Cofre: Worker, API, limites e todas as coleções | `docs/cofre.md` |
| Ônibus STCP/UNIR, Metro, estado da migração | `docs/transporte.md` |
| Preço do gasóleo (Carro) | `docs/carro.md` |
| Extrato do banco e Gastos | `docs/gastos.md` |
| Faturas do mercado, QR fiscal, e-fatura | `docs/faturas.md` |
| Testes (comando de cada um) | `docs/testes.md` |
| Importações únicas e como recriar o repositório | `docs/importacoes.md` |
| Ideias futuras | `docs/ideias.md` |

## Argos v2: migração da lógica para TypeScript (em andamento)

- `packages/core` (`@argos/core`) é a lógica de `lib/*.js` portada para TypeScript, em módulos por assunto: `base`, `transport`, `car`, `health`, `money`, `card`, `home`, `documents`. Valores em **centavos inteiros** (`amountCents`, `priceMilli`, `balanceCents`), não em euros decimais.
- **As páginas ainda usam `lib/*.js` (v1).** Nada importa `@argos/core` ainda e não há build para o navegador. Trocar as páginas para o core é a próxima etapa.
- `packages/core/parity` roda v1 e core com as mesmas entradas fictícias e compara. Divergência conhecida e ainda não decidida fica como `it.fails` com um comentário que explica a diferença (hoje nenhuma). Ao decidir, troque por `it`: corrigindo o core, ou fixando o valor do core com a decisão no comentário. Nunca rode a parity com dados reais do cofre dentro do repositório.
- Comandos: `npm run typecheck`, `npm test` (core), `npm run parity`, `npm run lint` (biome). Os testes `node test/*.test.mjs` continuam valendo para o v1.
- `*.tsbuildinfo` e `.vitest/` não vão para o git.

## O que é

Um painel pessoal (dashboard) para os dados do dia a dia do dono. Nasceu como **Paragem** (app de ônibus) e virou **Argos** (o gigante de cem olhos). Cada módulo é uma página própria, sem build, sem framework. Lógica pura em `lib/*.js` (módulos ES, testáveis em Node).

| Módulo | Arquivo |
|---|---|
| Início (resumo) | `index.html` |
| Transporte (ônibus STCP/UNIR e Metro) | `transporte.html` |
| Carro (km, abastecimento, consumo, manutenção, lembretes, Via Verde) | `carro.html` |
| Gastos (gráficos; o extrato é importado pelo Claude com a skill `importar-extrato`) | `gastos.html` |
| Cartão (previsão das parcelas do cartão) | `cartao.html` |
| Saúde (peso, altura, exames de laboratório) | `saude.html` |
| Faturas (QR fiscal e itens do talão) | `faturas.html` |

Todos estão prontos. Regras e detalhes de cada um: `docs/modulos.md` e o arquivo do assunto.

## Regra número um: dados pessoais nunca entram no git

O repositório e o site são **públicos**. Portanto:

- O repositório contém **somente código**. Nada de dados reais, nem como exemplo: nem trajetos, paradas de casa/trabalho/escola, endereços, placas, valores, kms, tokens, URLs de Worker privado com segredo.
- Os dados ficam num **cofre privado**: Cloudflare Worker + KV (`vault/`), protegido por token secreto. A página só guarda a URL e o token no `localStorage` do aparelho e uma cópia dos registros para funcionar offline.
- Nunca commitar: `.env`, `.dev.vars`, `backup-*.json`, `data/`, `*.pem` (já no `.gitignore`). Nunca colar token em commit, issue, PR ou exemplo de teste.
- Testes usam dados **fictícios** (paradas `vng:1`…, nomes "Praça Exemplo"). Mantenha assim.
- Se uma tarefa pedir dado pessoal real no código, pare e proponha guardar no cofre.
- Única exceção: o GTFS público do Metro do Porto em `gtfs/metro/` (horários, sem dado pessoal).
- Nunca pedir, escrever ou registrar o token; se precisar de credencial, usar `request_credential`.

## Cofre (resumo; detalhe em `docs/cofre.md`)

```
Aparelho ──Authorization: Bearer <token>──▶ Worker "vault" ──▶ KV
      ▲
Hospedagem estática: só código
```

- `vault/worker.js`: sem token válido responde 401; 8 tokens errados por IP em 15 min bloqueiam o IP (429); CORS restrito a `ALLOWED_ORIGIN`; falta de configuração falha fechado (500).
- API: `GET /v1/ping`, `GET /v1/c/:colecao`, `PUT|DELETE /v1/c/:colecao/:id`, `POST /v1/c/:colecao` (`{items:[...]}`, até 500 de uma vez), `GET /v1/export`. Limites: registro de 8 KB, 20 000 itens por coleção.
- `lib/vault.js` (cliente): cache local, fila de edições offline, erros tipados. A URL do cofre exige `https://` (exceto `localhost`).
- Cada módulo é uma ou mais coleções novas no cofre, sem mudar o Worker. A lista de coleções e o que cada campo significa está em `docs/cofre.md`: leia antes de gravar numa coleção.
- Os scripts `tools/*.mjs` rodam no computador do dono com `VAULT_URL`/`VAULT_TOKEN` no ambiente (ficam em `~/.argos-vault.env`, fora do git). Nunca imprimir, copiar nem registrar o valor do token.
- Limite conhecido e aceito: a Cloudflare hospeda os dados.

## Decisões do dono

1. **Etapa B** (cofre com token, acesso de vários aparelhos). Repositório pode continuar **público**.
2. Nome: **Argos**.
3. **Sem** botão "sair e apagar deste aparelho". Para revogar um aparelho, troque o token.
4. **Repositório novo, sem histórico** (o antigo `paragem` foi apagado). Motivo: o histórico antigo contém trajetos pessoais.
5. **Hospedagem: Cloudflare Pages, não GitHub Pages.** Sites em `*.github.io` do mesmo usuário compartilham a origem e o `localStorage`: qualquer um poderia ler o token do cofre. No Cloudflare Pages o Argos tem origem própria.
6. Quer um gráfico dos gastos (feito) e acha que o painel vai crescer com outros assuntos do dia a dia.

## No ar

- Repositório `adrianogpena/argos`; `main` é a produção (Cloudflare Pages, deploy automático a cada push): `https://argos-ejb.pages.dev`.
- Cofre (Worker `vault` + KV): `https://vault.adrianogpena.workers.dev`, com `ALLOWED_ORIGIN` = o site acima.
- Proxy dos ônibus: `https://argos-proxy.adrianogpena.workers.dev` (`PAGES_PROXY` em `transporte.html`).
- Cada origem tem seu próprio `localStorage`: dados do site antigo não migram sozinhos.

## Convenções

- Sem build, sem dependências de runtime. HTML, CSS e JS puros; módulos ES em `lib/`.
- Visual: mesmo sistema do app de ônibus (variáveis CSS `--bg`, `--surface`, `--ink`, tema claro/escuro automático, fontes Archivo e IBM Plex Mono). Gráficos: uma cor por série, eixo único, rótulos diretos, dica ao passar o mouse e ao focar (acessível pelo teclado). Ver a skill `dataviz`.
- Texto digitado pelo usuário sempre passa por `esc()` antes de entrar em HTML.
- Valores em euro (`€`), formatados com `pt-BR`. Aceitar vírgula decimal nas entradas.
- Toda lógica nova vai em `lib/*.js` com teste em `test/*.test.mjs`.

## Git

- Push direto na `main` é permitido (sem PR obrigatório), mas **sempre pergunte ao dono antes de cada push**: a `main` publica no Cloudflare Pages. Commitar localmente não precisa de pergunta; o push precisa, toda vez (aprovação anterior não vale para o próximo push).
- Antes de commitar: rodar todos os testes (lista em `docs/testes.md`: `node test/<nome>.test.mjs` para cada arquivo em `test/`) e conferir que o diff não leva dado pessoal (regra número um).

## Erro 500 ao gravar no cofre = limite diário de gravações do KV

Se `tools/*.mjs` ou qualquer `PUT`/`POST`/`DELETE` no cofre responder **500** com página HTML da Cloudflare (não JSON do Worker) enquanto as leituras (`GET`) funcionam, a causa é o limite diário de gravações do KV (plano gratuito, ~1000 por dia, zera à meia-noite UTC). O dono confirmou: pode tratar como certo, sem investigar mais. Não insistir em loop nem trocar de método (PUT/POST sofrem igual); avisar o dono, não mexer em nada e retomar depois que a cota zerar. Para gastar menos cota: gravar em lote (`POST` com `items`, até 500) em vez de um registro por vez.
