# Transporte: ônibus, Unir e Metro; estado da migração

Detalhe movido do `CLAUDE.md`. Vale a mesma regra número um: nenhum dado pessoal real aqui.

## Estado (v2)

- Produção: `https://argos-ejb.pages.dev` (Cloudflare Pages, deploy automático a cada push na `main`). A tela Transporte é `packages/web/src/routes/Transporte.svelte` e `transporte/`; a lógica fica em `packages/core/src/transport/`.
- **STCP**: o Worker `argos-api` repassa `/api/stcp/*` para a API da STCP (`packages/api/src/transport.ts`). A v1 usava o Worker `argos-proxy`, já apagado.
- **Configuração** (paradas, linhas, favoritas, `setup.unirOnlyDest`, `setup.unirSkip`): `prefs` `bus.setup` no banco, não no navegador.
- **Aba Unir**: dois dropdowns, vale um ou outro. *Paragem* lista os próximos ônibus da paragem e, em cada um, a chegada nos lugares salvos a que leva. *Percursos* ("Origem > Destino") lista só os ônibus que vão da origem ao destino. Origem e destino são paradas exatas (cada lado da rua é uma parada). Chegada direta (mesmo `trip_id`) ou aproximada quando o ônibus recomeça no outro sentido (espera até 25 min). A rede vem da tabela `unir_net`, gerada por `npm run argos -- unir scan` + `unir push --apply` (a UNIR só publica horários por parada; o scan leva ≈7 min local e estoura 30 min na Action, por isso o workflow `unir.yml` é só manual). O resultado público fica em `data/public/unir/net.json`.
- **Metro**: dropdown de estação e de destino opcional, atualiza a cada 30 s e avisa quando o feed vence. Lê `/gtfs/metro/net.json`, publicado a partir de `data/public/metro/` (dado público de horários, única exceção à regra número um: os `.txt` brutos do GTFS e o `net.json` compacto). `npm run metro:gtfs -- fetch|build|info` baixa e reconstrói; o workflow `metro-gtfs.yml` roda toda segunda e abre PR se algo mudou. O Cron do Worker grava o aviso `metro-feed` quando faltam ≤30 dias para o fim do feed. Uma parada por estação; o GTFS não traz viagens do Bexp no fim de semana e a exceção `BexDF` não tem viagens (ignorada).

Ideias: escolher linha por horário do dia (casa de manhã, trabalho à tarde) e permitir fixar quais linhas aparecem.
