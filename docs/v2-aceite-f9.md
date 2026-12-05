# Argos v2: aceite da F9 (melhorias M2, M3, M4, M5, M12, M13)

Dados dos testes são fictícios. Nenhuma Action, migração ou Cron foi aplicada em produção: tudo abaixo está no código, local.

## Decisões do dono para a F9

1. **Q2 = sim**: R2 ativado para o backup (M5). O R2 exige cartão cadastrado (sem cobrança no Free).
2. **Q3 = sim**: a rede UNIR e os horários são dados públicos e vão para o git em `data/public/unir/net.json` (M3). As paradas salvas do dono continuam só no D1.
3. **Q4**: um único Cron diário (`30 6 * * *`) roda todos os jobs.

## Comandos de verificação

`npm run typecheck`, `npm run lint`, `npm test`, `npm run parity`, `npm run web:build`, `E2E_CHANNEL=msedge npm run e2e` (3 vezes). Resultado: ver "Resultado" no fim.

## Aceite por melhoria

| Melhoria | Onde | Teste |
|---|---|---|
| M2 Action semanal do GTFS | `.github/workflows/metro-gtfs.yml` (segunda 06:17 UTC + `workflow_dispatch`; abre PR em `chore/metro-gtfs` se `gtfs/metro` mudou; link do zip na variável do repositório `METRO_GTFS_URL`), `scripts/metro-gtfs.ts` (`fetch\|build\|info`; `npm run metro:gtfs`; reproduz o `net.json` atual byte a byte) | `packages/worker/test/metro-feed.test.ts` |
| M2 aviso 30 dias antes de `feed.end` | job `metro-feed` (`packages/worker/src/metro-feed.ts`): lê `${SITE_URL}/gtfs/metro/net.json`, grava `notices.metro-feed` (`soon`/`expired`, `daysLeft`, `end`) e apaga o aviso quando o feed é renovado. Gancho `Notify` chamado só quando o aviso surge ou muda de nível (push real fica para a v2.1: não há VAPID). Banner na tela Transporte: já existia (F8a) | `metro-feed.test.ts` (7), `e2e/transporte.spec.ts` (feed a +10 dias mostra o banner, a +60 não) |
| M3 Action mensal da UNIR | `.github/workflows/unir.yml` (dia 1, 05:00 UTC + `workflow_dispatch`; `argos unir scan --out=data/public/unir/net.json --parallel=8 --min=50`; abre PR se mudou; falha deixa o job vermelho). Depois de mesclar: `argos unir push --from=data/public/unir/net.json --apply` | `packages/cli/test/unir.test.ts` (ordem estável, leitura dos dois formatos, teto de pedidos e concorrência) |
| M4 preço diário do gasóleo | job `diesel-price` (`packages/worker/src/diesel-price.ts`): lê `prefs car.favorite`, 1 chamada à DGEG, grava em `car_prices` com `source='cron'`, em milésimos inteiros | `packages/worker/test/jobs.test.ts` |
| M5 backup semanal no R2 | job `backup` (domingo UTC, binding `BACKUP`): `backup/AAAA-MM-DD.json.gz`, 8 últimas, sem `devices` nem `pairing_codes`, uma tabela por vez em páginas de 1000 linhas, gzip em fluxo (teto de 24 MB) | `jobs.test.ts` |
| M12 auditoria das escritas | migração `0006_audit.sql` (`write_audit`), middleware `observe` (`packages/api/src/observe.ts`): aparelho, escopo, método, caminho e status; sem corpo nem query string; `GET /api/audit?limit=&before=` (admin); retenção de 90 dias no job `retention` | `packages/api/test/observe.test.ts`, `jobs.test.ts` |
| M13 observabilidade | `daily_stats` (um UPSERT por requisição), `job_runs` (resultado de cada job), `GET /api/status` com `day`, `today {requests, writes, errors4xx, errors5xx}` e `jobs[]`; `[observability] enabled = true` | `observe.test.ts` |

## Comportamento em modo espelho

- Os jobs gravam direto no D1, não pela API, então o 409 `mirror_readonly` não os afeta.
- `notices`, `write_audit`, `daily_stats`, `job_runs` não são espelhadas.
- `car_prices` é espelhada, mas o `sync` só apaga o que ele gravou (`legacy_mirror`): as linhas do Cron sobrevivem; se o v1 tiver a mesma (posto, data), o `sync` sobrescreve com o mesmo valor.
- Auditoria só registra gravações aceitas (2xx); `/api/mirror/*` fica de fora; 401/403/409 entram apenas nos contadores.

## Pendências manuais (ordem importa)

1. `npx wrangler r2 bucket create argos-backup` (e `argos-backup-ensaio` se for usar o ensaio).
2. `npx wrangler d1 migrations apply argos --remote` (aplica 0005 e 0006).
3. `npx wrangler deploy` em `packages/worker` (falha se o bucket não existir). Só depois o Cron passa a existir.
4. `argos unir push --apply` (a rede de produção já tem o scan em `~/.argos/unir/stops.json`; depois do primeiro PR da Action, usar `--from`).
5. Repositório no GitHub: Settings > Actions > "Allow GitHub Actions to create pull requests". PRs abertos pelo `GITHUB_TOKEN` não disparam o CI: rodar à mão ou dar um push vazio.
6. As duas Actions usam a branch `v2` (checkout e `base`): trocar quando a produção virar `main`.

## O que ficou fora

- Push real (VAPID, M7): só o gancho `Notify`.
- Contadores na tela web: não há tela global de Configurações; ficam em `/api/status` e na ferramenta MCP `status`.
- Ferramenta MCP para a auditoria.
- Contador separado para 409.
- Multipart no R2: banco acima de 24 MB comprimido faz o job falhar e avisar.
- M4 cria linha só quando o preço muda (a chave é posto + data comunicada pela DGEG), não literalmente uma por dia.
- O campo `built` do `net.json` da UNIR muda todo mês: o PR abre mensalmente mesmo sem mudança nos horários.
- Scan real da UNIR e Action reais não foram executados aqui.

## Resultado

typecheck limpo; biome 0 erros (14 avisos de CSS); 622 testes (83 arquivos); parity 99 verdes; web:build dentro do orçamento; e2e msedge 31/31 em 3 execuções seguidas. Revisão (`code-audit`): 7 achados, 5 corrigidos (auditoria sem NIF no caminho, teto do backup em 24 MB, 401 fora dos contadores, limites nas Actions e no download do zip); o 3º (workflows só na `v2`) e o 7º (`net.json` lido por inteiro todo dia) ficam abertos.
