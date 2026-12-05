# Argos v2: aceite da F8 (Transporte e Início)

Cada linha de §2.1 (T-01 a T-32) e §2.2 (I-01 a I-08) do plano aponta para o código e para o teste que a cobre. Dados dos testes são fictícios (estações "Estação A/B/C", paragens `vng:101`/`vng:102` "Largo/Rua Exemplo", linha STCP `EX1` "Alameda Seis", fixtures em `packages/web/dev/fixtures/metro-net.json`, `bus-setup.json`, `stcp.json`, `home-report.json`). A UNIR e a STCP são simuladas no navegador (`page.route`, mock em `packages/web/dev/transport-mock.mjs`) e em `vi.stubGlobal('fetch')`.

## Decisões do dono para a F8

1. Linhas e Minha paragem em modo espelho: **só no aparelho** (IndexedDB). O `prefs bus.setup` do espelho semeia a configuração até a primeira edição neste aparelho; depois vale a cópia local. Ao vivo, vale o servidor (`PUT /api/prefs/bus.setup` com `rev`) e a cópia local é reserva sem rede.
2. `unir_net` pode ser carregada no D1 de produção (precisa de `wrangler deploy` antes: ver "Pendências").
3. Configurações: só contagem, intervalo, olhar para trás, "não iniciado" e tema (mais copiar/colar e apagar tudo). Sem proxy nem "Testar".

## Comandos de verificação

`npm run typecheck`, `npm run lint`, `npm test`, `npm run parity`, `npm run web:build`, `E2E_CHANNEL=msedge npm run e2e`.

Resultado desta fase: typecheck limpo; biome sem erros (14 avisos, os 13 de antes mais 1 do mesmo tipo em CSS); 600 testes (80 arquivos); parity 99 verdes; testes do v1 (`test/*.test.mjs`) todos verdes; rotas `Transporte` 24,4 KB gz e `Home` 18,1 KB gz (limite 40); e2e 30 testes (7 novos: 5 de Transporte, 2 de Início), três execuções seguidas sem falha.

## O que já existia e o que a F8 acrescentou

| Camada | Já existia | Acrescentado na F8 |
|---|---|---|
| core | `transport/*` (`bus-core`, `bus-net`, `metro-*`, `unir-*`, `home-bus`), `home/*` | nada (só uso) |
| API | `GET /api/stcp/*` (lista branca, cache de borda), `GET /api/unir-net`, `POST /api/import/unir-net`, `GET/PUT /api/prefs/bus.setup`, `GET /api/reports/home` | `/api/reports/home` ganhou `prevTotalCents` (mês anterior ao exibido) e `car.lastOdo`/`car.avgLPer100`; `POST /api/import/unir-net` grava (`dryRun:false`) também em modo espelho (dado público que o espelho não traz nem sobrescreve; as outras rotas de importação continuam dando 409) |
| CLI | `push`, `export`, `link-receipts` | `argos unir scan [data]` (lê as paradas 1 a 2600 da UNIR, 8 em paralelo, guarda em `~/.argos/unir/stops.json`) e `argos unir push [--apply]` (monta a rede com o core e envia em lotes de 100) |
| Web | `/transporte` era "Em breve"; Início era um esqueleto | `routes/Transporte.svelte` (+ `transporte/Metro`, `Unir`, `Linha`, `LinhaUnir`, `AddLine`, `LineOptions`, `Config`), `routes/Home.svelte`, `lib/bus-setup.ts`, `lib/stcp.ts`, `lib/linha.ts`, `lib/unir.ts`, `lib/transporte.ts`, `lib/home.ts`; `gtfs/metro/net.json` publicado como asset estático (plugin do Vite) |

## Transporte (§2.1)

| Linha | Onde | Teste |
|---|---|---|
| T-01 | `lib/bus-setup.ts` (`normalizeSetup`, `loadSetup`, `saveSetup`; mesmos campos do v1: `settings{count,interval,maxBack,ghost,theme}`, `activeLine`, `lines[]`, `unir`, mais `metroFav`, `unirStops`, `unirOnlyDest`, `unirSkip`, `stopNames`). `proxy` deixou de existir. Espelho: IndexedDB; ao vivo: `prefs bus.setup` | `web/test/unir.test.ts` (normaliza), `web/test/bus-setup.test.ts` (espelho x ao vivo), `e2e/transporte.spec.ts` (espelho semeado; ao vivo grava e outro aparelho vê) |
| T-02 | `Transporte.svelte` (abas: uma por linha, Unir, Metro, "+ Adicionar linha", "Configurações"; rota `/transporte/:aba`; sem linhas abre Unir) | `e2e/transporte.spec.ts` |
| T-03 | `inkFor` em `lib/transporte.ts` (WCAG, mesmo cálculo do v1; o plano previa `core transport/color`, ficou na web por ser só apresentação) | `web/test/metro.test.ts` |
| T-04 | `lib/stcp.ts`: uma base (`/api/stcp/*`), tempo limite de 10 s, erros `offline`/`timeout`/`http`/`parse` com os textos do v1 (o tipo `blocked` deixou de existir sem CORS) | `web/test/linha.test.ts` |
| T-05 | `Linha.svelte` com `Core.track` (concorrência 3, 6 paragens à frente, `maxBack`), `Core.locate`, `Core.locatePassed`, ghost | `core/test` (v1 paridade), `web/test/linha.test.ts`, `e2e/transporte.spec.ts` (a 3 paragens, próxima em 2 min) |
| T-06 | `Linha.svelte`: minutos, horário esmaecido, pílula de atraso (`delayOf`), relógio (`clockOf`), "Já passou", aviso de verificação parcial, fonte não real | `web/test/linha.test.ts`, `e2e/transporte.spec.ts` |
| T-07 | `Linha.svelte` (linha do tempo: marcadores Próximo/2º/3º, "Passou", ETA por paragem, as depois da minha esmaecidas) | `e2e/transporte.spec.ts` |
| T-08 | `Linha.svelte` (sem linha; sem minha paragem; "Nenhum X previsto aqui na próxima hora"; "Carregando chegadas…") | `e2e/transporte.spec.ts` |
| T-09 | `Linha.svelte` (toque numa paragem: "Definir como minha paragem" / "Limpar") | `e2e/transporte.spec.ts` |
| T-10 | trocar sentido (`⇅ Para …`, desligado com um sentido), `LineOptions.svelte` (cor, paragem-sonda, "Recarregar da STCP" preservando a minha paragem, remover com confirmação) | `web/test/linha.test.ts`, `e2e/transporte.spec.ts` |
| T-11 | `Linha.svelte`: intervalo mínimo de 30 s, pausa com a aba oculta e retoma ao voltar, contador "Atualizado hh:mm:ss · Ns" | `e2e/transporte.spec.ts` (contador) |
| T-12 | `AddLine.svelte` (modo API com linha + paragem-sonda ou route_id; modo "Colar paragens" com `parseStopList`, mínimo 2 e prévia) e `loadFromStcp` | `web/test/linha.test.ts`, `e2e/transporte.spec.ts` |
| T-13 | `LinhaUnir.svelte` (linha UNIR salva: `createUnir.unirUpcoming`, "Nenhum ônibus no horário nos próximos 7 dias", apelidos, melhor/o seguinte é mais rápido) | `core/test/transport` (paridade), `web/test/unir.test.ts` (viagens, apelido) |
| T-14 | `Unir.svelte` (dois dropdowns, vale um ou outro; rótulo = apelido > nome oficial > id) | `web/test/unir.test.ts`, `e2e/transporte.spec.ts` |
| T-15 | `originStops`/`destStops` do core; percursos = pares com partida hoje ou amanhã | `web/test/unir.test.ts` |
| T-16 | `Unir.svelte` (10 por vez, "Mostrar mais 10", separador de dia, minutos ou hora, até 4 chegadas + "+N", ≈, "fim da linha", esmaecido se não chega a lugar salvo) | `web/test/unir.test.ts`, `e2e/transporte.spec.ts` |
| T-17 | `Unir.svelte`: dias −1 a 7 até preencher; memo por origem; "Atualizar" limpa os caches | `web/test/unir.test.ts` |
| T-18 | `lib/unir.ts` `loadUnirNet`: cópia de 24 h no IndexedDB, cai no cache velho se o servidor falhar, sem nada devolve `null` (somem ≈ e percursos) | `web/test/unir.test.ts` |
| T-19 | `multiDepartures` do core (90 min, espera de 25 min, sentido longo, última paragem) | `core/test/transport`, `core/parity` |
| T-20 | `Unir.svelte` ("Nenhuma paragem UNIR salva ainda.", "Carregando horários…", vazios, "Sobre estes horários") | `web/test/unir.test.ts` |
| T-21 | `Metro.svelte` (estação + destino só diretos, favoritas no topo, 10 por vez, cor da linha, próxima estação, chegada, minutos e paradas) | `web/test/metro.test.ts`, `e2e/transporte.spec.ts` |
| T-22 | `/gtfs/metro/net.json` é asset estático (plugin `argos-metro-net` em `vite.config.ts`); re-render a cada 30 s com a aba visível e sem select em foco | `e2e/transporte.spec.ts` |
| T-23 | `Metro.svelte`: "Horário do Metro vencido" (hoje > `feed.end`), aviso novo "perto de vencer" nos últimos 30 dias (§7, M2), "Escolha uma estação.", "Nenhuma partida…" | `web/test/metro.test.ts`, `e2e/transporte.spec.ts` (vencido) |
| T-24 | `departures`/`activeServices`/`tripStops` do core | `core/test/transport`, `core/parity` |
| T-25 | `Config.svelte` (copiar/colar; valida `v===1` e `lines[]`) | `web/test/linha.test.ts`, `web/test/unir.test.ts`, `e2e/transporte.spec.ts` |
| T-26 | some (a configuração mora no D1 em ao vivo) | n/a |
| T-27 | `Config.svelte`: contagem, intervalo, olhar para trás, "não iniciado", tema, apagar tudo; sem proxy nem "Testar"; mostra a cota do dia | `web/test/linha.test.ts`, `e2e/transporte.spec.ts` |
| T-28 | `packages/api/src/transport.ts` (já existia) | `api/test/transport.test.ts` |
| T-29 | `lib/unir.ts` (`unirJSON` direto na `paragens.amp.pt`; `idbStorage` guarda cada dia `argos.unir.<id>@<data>` no IndexedDB e `unirPrune` poda) | `web/test/unir.test.ts`, `e2e/transporte.spec.ts` |
| T-30 | `argos unir scan` e `argos unir push` (substituem `tools/unir.mjs`; a Action mensal é a M3 da F9) | `cli/test/unir.test.ts`, `api/test/transport.test.ts` |
| T-31 | fica para a F9 (M2) | n/a |
| T-32 | descartado (`wrangler dev`) | n/a |

## Início (§2.2)

| Linha | Onde | Teste |
|---|---|---|
| I-01 | `Home.svelte` + `nextBuses` do core: alvos = UNIR com `routes` e STCP com minha paragem; STCP mostra os 2 próximos; UNIR hora, destino, chegada (≈) e "horário"; "Sem resposta agora."; vazios por tipo; falha isolada por alvo | `web/test/home.test.ts` (`busLine`), `e2e/inicio.spec.ts` (STCP ao vivo + UNIR + falha da STCP sem derrubar a UNIR) |
| I-02 | substituído pelo pareamento de aparelho (F4) | `e2e/pareamento.spec.ts` |
| I-03 | banner global do shell (offline, espelho) + "Offline: dados salvos neste aparelho." na tela | `web/test/offline.test.ts` |
| I-04 | `Home.svelte`: mostrador do gasto contra o mês anterior, variação, mês com extrato quando o corrente é zero (`fallback`); servidor em `/api/reports/home` (`prevTotalCents` novo) | `api/test/home-report.test.ts`, `web/test/home.test.ts`, `e2e/inicio.spec.ts` |
| I-05 | `Home.svelte`: tanque (nível, litros sobre 45 L, autonomia) e Carro (km, consumo médio); `/api/reports/home` ganhou `car.lastOdo` e `car.avgLPer100` | `api/test/home-report.test.ts`, `e2e/inicio.spec.ts` |
| I-06 | `Home.svelte` (`LineChart` do gasto por dia, média e maior dia, "Sem gastos neste mês.") | `web/test/home.test.ts`, `e2e/inicio.spec.ts` |
| I-07 | `Home.svelte` ("N gastos para revisar" com link para `/gastos/lancamentos`; lembretes vencido/em breve) | `web/test/home.test.ts`, `e2e/inicio.spec.ts` |
| I-08 | grade de módulos no fim da tela (os 6 cards) | `web/test/home.test.ts` |

## Medida da cota de requisições (§9, risco da F8)

- `lib/stcp.ts` conta cada chamada a `/api/stcp/*` e cada atualização concluída por dia, neste aparelho (IndexedDB `transporte.quota`); Configurações mostra "Hoje neste aparelho: N requisições à STCP em M atualizações (média X por atualização)".
- Por atualização: 1 (minha paragem) + paragens para trás, 3 por vez, até o ônibus seguido sair da lista ou `maxBack` + até 6 à frente, 3 por vez. No mock (6 paragens, ônibus a 3 paragens) são 6 chamadas. Numa linha real com 40 paragens fica entre 7 (ônibus perto) e 22 (`maxBack` 15 sem achar o ônibus).
- Estimativa: a 30 s com a tela aberta, 120 atualizações por hora × 7 a 22 chamadas = 840 a 2 640 por hora; o plano gratuito do Worker admite 100 000 por dia, ou seja 38 horas de tela aberta no pior caso e mais de 119 horas no melhor. O cache de borda de 20 s do `realtime` reduz o tráfego à STCP, não as invocações do Worker.
- Não foi possível medir com linhas reais: o `bus.setup` de produção não tem nenhuma linha STCP (só 11 paragens UNIR e 4 favoritas do Metro). Depois de usar uma linha de verdade por um dia, o número real está em Configurações.

## Pendências e o que ficou fora

Ver o relatório da sessão; resumo: `unir_net` ainda vazia em produção (falta `wrangler deploy` e `argos unir push --apply`), M2/M3 na F9.
