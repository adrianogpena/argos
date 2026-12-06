# Transporte: ônibus, Unir e Metro; estado da migração

Detalhe movido do `CLAUDE.md`. Vale a mesma regra número um: nenhum dado pessoal real aqui.

## Estado da migração (repositório `argos`)

Feito e no ar:
- Repositório limpo `adrianogpena/argos`, sem histórico do Paragem. `main` é a produção.
- Cloudflare Pages: `https://argos-ejb.pages.dev`, deploy automático a cada push na `main`.
- Cofre (Worker `vault` + KV) em `https://vault.adrianogpena.workers.dev`, com `ALLOWED_ORIGIN` = `https://argos-ejb.pages.dev` e `VAULT_TOKEN` configurado. `/v1/ping` sem token retorna 401, como esperado.
- Proxy dos ônibus em `https://argos-proxy.adrianogpena.workers.dev` (mesmo `ALLOWED_ORIGIN`; `PAGES_PROXY` em `transporte.html` confirmado). `transporte.html` mostra as chegadas.
- Código: renomeado para Argos (chave `argos.v1` migra `paragem.v1`; cache `argos-v2`), home em `index.html` (`lib/home-core.js`), ônibus em `transporte.html`.

Migração concluída:
- O app conecta ao cofre (carro usa o token com sucesso) e o setup dos ônibus, incluindo as linhas UNIR, está salvo no cofre (`bus-setup`).
- O repositório antigo `paragem` foi apagado pelo dono.
- Lição: cada origem tem seu próprio `localStorage`; dados do site antigo não migram sozinhos, só por "Copy setup" e "Paste a setup".

Regra: nunca pedir, escrever ou registrar o token; se precisar de credencial, usar `request_credential`.

Home: card "Próximo ônibus" feito (`lib/home-bus.js`; lê `bus-setup` do cofre; STCP ao vivo pela chamada via proxy e UNIR por horário). `lib/bus-core.js` e `lib/bus-net.js` são compartilhados entre `transporte.html` e a home. **Aba Unir** (`transporte.html`, sem mexer nas abas das linhas): dois dropdowns, e vale **um ou outro**. **Paragem** (todas as salvas): lista os próximos ônibus da paragem e, em cada um, a chegada nos lugares salvos a que leva (até 4, "+N" mostra o resto); quem não chega a nenhum fica esmaecido. **Percursos** ("Origem > Destino"): lista só os ônibus que vão da origem ao destino; escolher um percurso limpa a paragem e escolher uma paragem limpa o percurso. Os percursos são os pares com ao menos um ônibus hoje ou amanhã, menos os que saem de uma parada só-destino (`setup.unirOnlyDest`) e os descartados (`setup.unirSkip` = `["vng:A>vng:B"]`). Origem e destino são **paradas exatas** (cada lado da rua é uma parada, ex.: Casa ida/volta). Chegada direta (mesmo `trip_id`) ou ≈ quando o ônibus segue até o fim da linha e recomeça no outro sentido (espera de até 25 min, `lib/unir-net.js`); por linha, o sentido mais longo só vale se chega antes do próximo do curto. 10 ônibus por vez ("Mostrar mais" de 10 em 10). A rede (duração e horário de cada viagem) vem da coleção `unir-net` do cofre, gerada por `node tools/unir.mjs scan` + `push --apply` (a UNIR só publica horários por parada; refazer de vez em quando). Lógica dos dropdowns em `lib/unir-stops.js` (`originStops`, `destStops`, `percursoRows`).
**Metro (aba "Metro" em `transporte.html`: dropdown de estação e de destino opcional; lê `data/public/metro/net.json` (servido em `/gtfs/metro/net.json`), sem cofre; atualiza a cada 30 s; avisa quando o feed vence)**: o GTFS público do Metro do Porto fica **no git** em `gtfs/metro/` (dado público de horários, sem dado pessoal: única exceção à regra número um; os 12 arquivos `.txt` brutos + `net.json`, a rede compacta que a página vai ler: padrões de paradas, variantes de minutos entre paradas e viagens = padrão, variante, saída, serviço). `node tools/metro.mjs fetch` baixa e reconstrói, `build` só reconstrói, `info` resume; lógica em `lib/metro-gtfs.js` (`activeServices` = serviços de uma data com exceções, `tripStops` = hora em cada parada; `lib/metro-net.js` = `stationList`, `destinationsFrom` (destinos diretos), `departures(net, origem, agora, {dest, limit})` com destino, próxima estação e chegada; horário passa de 1440 depois da meia-noite). Feed atual vale de 2026-09-01 a 2026-12-31: refazer `fetch` antes de acabar. Uma parada por estação (as duas plataformas dividem o `stop_id`); o GTFS não traz viagens do Bexp no fim de semana e a exceção `BexDF` não tem viagens (ignorada).
Ideias: escolher linha por horário do dia (casa de manhã, trabalho à tarde) e permitir fixar quais linhas aparecem.

