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

- Um único Cron (`[triggers] crons` no `wrangler.toml`, 06:30 UTC); `src/scheduled.ts` roda a lista `jobs` de `src/index.ts`. Cada job é isolado; se algum falhar, a execução termina com erro depois de rodar todos. A lista tem `metro-feed` (M2), `diesel-price` (M4), `backup` (M5) e `retention` (M12), sem novo Cron. O ensaio não tem Cron. Ao fim de cada execução, `job_runs` guarda a última execução e o resultado de cada job (aparece em `GET /api/status`, campo `jobs`).
- Job `metro-feed` (M2): lê `${SITE_URL}/gtfs/metro/net.json` (o mesmo arquivo da tela Transporte), e se faltam ≤30 dias para `feed.end` grava `notices.metro-feed` (`level` soon/expired, `daysLeft`); apaga o aviso quando o feed é renovado. Grava direto no D1 (tabela `notices`, não espelhada), então funciona em modo espelho. O banner da tela Transporte já lê `feed.end` do mesmo arquivo.
- Push: gancho `Notify` em `src/metro-feed.ts` (chamado quando o aviso aparece ou muda de nível); sem VAPID ainda, é um no-op.
- - Job `diesel-price` (M4): lê `prefs car.favorite` (`stationId`); sem favorito, pula (nota "sem posto favorito"). Faz 1 requisição à DGEG (`GetDadosPosto`, a mesma da tela Carro) e grava em `car_prices` (`source = 'cron'`, milésimos de euro inteiros) com a data que o posto comunicou à DGEG; chave (posto, data) com `DO NOTHING`: idempotente, e só vira linha nova quando o preço muda. `car_prices` é espelhada do v1, mas o sync só apaga o que ele gravou (`legacy_mirror`); linhas do Cron sobrevivem, e se o v1 tiver a mesma (posto, data) o sync sobrescreve com o mesmo valor (`source = 'legacy'`). Em modo espelho o job grava direto no D1 (não passa pelas rotas, que dão 409).
  - Job `backup` (M5): só no domingo (UTC, `BACKUP_DAY`), despeja o D1 como JSON `{"tabela":[linhas]}` (mesma forma do `argos export`, sem `devices`, `pairing_codes`, `auth_failures`) em `backup/AAAA-MM-DD.json.gz` no R2 (binding `BACKUP`) e mantém só as 8 últimas. Memória: uma tabela por vez, 1000 linhas por consulta, comprimido em fluxo (`CompressionStream`); só o gzip fica em memória (teto de 24 MB; acima disso o job falha e avisa). O Cron tem 30 s de CPU; um banco pessoal cabe com folga. Sem o binding, pula (nota "sem R2").
  - Job `retention` (M12): apaga `write_audit` e `daily_stats` com mais de 90 dias.

## Backup, export e restauração

- Criar os buckets (uma vez, não faz parte do deploy): `npx wrangler r2 bucket create argos-backup` e `npx wrangler r2 bucket create argos-backup-ensaio`. Plano grátis: 10 GB, cartão cadastrado na Cloudflare.
- Baixar um backup: `npx wrangler r2 object get argos-backup/backup/AAAA-MM-DD.json.gz --remote --file=backup.json.gz`.
- Export local sob demanda (não depende do R2): `npx argos export --out=arquivo.json` (mesma forma do backup, sem gzip).
- Time Travel (M6): o D1 guarda 7 dias de histórico ponto a ponto: `npx wrangler d1 time-travel info argos` e `npx wrangler d1 time-travel restore argos --timestamp=<ISO>`. O backup semanal cobre o que passa dos 7 dias.

## Auditoria e status (M12, M13)

- Migração 0006: `write_audit` (quem, escopo, método, caminho, status e data de cada gravação aceita em `/api/*`; sem corpo, sem query, sem valores; o sync do espelho `/api/mirror/*` não entra; gravações do MCP já ficam em `audit_log`), `daily_stats` (uma linha por dia UTC: requisições, gravações, 4xx, 5xx; 1 UPSERT por requisição, longe do limite de ~100 000 gravações/dia do D1 Free; `/api/ping` não conta) e `job_runs`. Nenhuma é espelhada.
- `GET /api/audit?limit=&before=` (escopo admin), mais novo primeiro, paginado por `id` (`next`). Rejeições (401/403/409) não entram na auditoria, só nos contadores.
- `GET /api/status` ganhou `day`, `today` (`requests`, `writes`, `errors4xx`, `errors5xx`) e `jobs` (`job`, `at`, `ok`, `note`).
- Workers Logs: `[observability] enabled = true` no `wrangler.toml`.

Antes do deploy: `npx wrangler r2 bucket create argos-backup`, `npx wrangler d1 migrations apply argos --remote` (0005 `notices`, 0006 auditoria/estatísticas) e depois `npx wrangler deploy`.
