# Worker da API v2: primeira subida

Rode em `packages/worker`. Nunca cole tokens em commit, issue ou chat.

1. `npx wrangler d1 create argos` e `npx wrangler d1 create argos-ensaio`; copie cada `database_id` para o `wrangler.toml`.
2. `npx wrangler d1 migrations apply argos --remote` (e `argos-ensaio --env ensaio --remote`).
3. `npx wrangler secret put BOOTSTRAP_TOKEN` (valor aleatório longo; para o ensaio, `--env ensaio`).
4. `npx wrangler deploy` (ensaio: `--env ensaio`).
5. Bootstrap, uma única vez (só funciona com a tabela `devices` vazia; o token aparece só nesta resposta):
   `curl -X POST -H "Authorization: Bearer <BOOTSTRAP_TOKEN>" https://<worker>/api/bootstrap`
6. Crie `~/.argos/v2/cli.env` com `V2_URL=https://<worker>` e `V2_TOKEN=<token devolvido>`. O cofre v1 continua em `~/.argos-vault.env`.
7. Da raiz do repositório: `npm run migrate -- sync` (simulação), depois `npm run migrate -- sync --apply`, depois `npm run migrate -- parity`.
8. Depois do bootstrap, pode apagar o secret: `npx wrangler secret delete BOOTSTRAP_TOKEN`.

## Cron diário (`scheduled`)

- Um único Cron (`[triggers] crons` no `wrangler.toml`, 06:30 UTC); `src/scheduled.ts` roda a lista `jobs` de `src/index.ts`. Cada job é isolado; se algum falhar, a execução termina com erro depois de rodar todos. M4 (preço) e M5 (backup) entram como novos itens da lista, sem novo Cron. O ensaio não tem Cron.
- Job `metro-feed` (M2): lê `${SITE_URL}/gtfs/metro/net.json` (o mesmo arquivo da tela Transporte), e se faltam ≤30 dias para `feed.end` grava `notices.metro-feed` (`level` soon/expired, `daysLeft`); apaga o aviso quando o feed é renovado. Grava direto no D1 (tabela `notices`, não espelhada), então funciona em modo espelho. O banner da tela Transporte já lê `feed.end` do mesmo arquivo.
- Push: gancho `Notify` em `src/metro-feed.ts` (chamado quando o aviso aparece ou muda de nível); sem VAPID ainda, é um no-op.
- Antes do deploy: `npx wrangler d1 migrations apply argos --remote` (migração 0005, tabela `notices`) e depois `npx wrangler deploy`.
