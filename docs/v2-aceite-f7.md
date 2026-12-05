# Argos v2: aceite da F7 (Carro e Saúde)

Cada linha de §2.3 e §2.6 do plano aponta para o código e para o teste que a cobre. Dados dos testes são fictícios (postos "Posto Exemplo", pessoas "Ana Exemplo" e "Rex Exemplo", fixtures em `packages/web/dev/fixtures/car.json` e `health.json`). O DGEG é simulado no navegador (`page.route`) e em `vi.stubGlobal('fetch')`.

## Comandos de verificação

Os mesmos do aceite da F5 (`docs/v2-aceite-f5.md`): `npm run typecheck`, `npm run lint`, `npm run coverage`, `npm run parity`, `npm run web:build`, `E2E_CHANNEL=msedge npm run e2e`.

Resultado desta fase: typecheck limpo; biome sem erros (13 avisos, os mesmos de antes: `argos.css`, `home-report.test.ts`, `fields.test.ts`); 562 testes (74 arquivos); parity 99 testes verdes; rotas `Carro` 18,2 KB gz e `Saude` 13,8 KB gz (limite 40); e2e 23 testes (10 novos, de Carro e Saúde), três execuções seguidas sem falha; testes do v1 (`test/*.test.mjs`) todos verdes.

## O que já existia e o que a F7 acrescentou

| Camada | Já existia (F1 a F4) | Acrescentado na F7 |
|---|---|---|
| core | `fuelRecord`, `serviceRecord`, `statusRecord`, `consumption`, `summary`, `monthlySpend`, `reminders`, `odoPoints`, `monthlyKm`, `kmPerDay`, `litersFromLevel`, `parseStationPrice`, `parseStations`, `searchStations`, `previousPrices`, via-verde (`summarize`), `memberRecord`, `measureRecord`, `latest`, `series`, `overview`, `refOf`, `shown`, `TESTS` | nada (só uso) |
| API | `GET/POST/PATCH/DELETE /api/car/fuel\|service\|status`, `GET /api/car/summary\|tolls\|prices`, `POST /api/car/prices`, `GET/PUT /api/prefs/car.favorite\|car.vehicle`, `GET/POST/PATCH/DELETE /api/health/members`, `GET/POST/DELETE /api/health/measures`, `GET /api/health/exams\|results` | as listas de abastecimento, manutenção, leitura e membro devolvem `rev` (o PATCH e o DELETE exigem); nenhuma rota nova |
| MCP | `fuel_link`, `tolls_import`, `health_import_exam`, `health_list` | teste de `tolls_import` (faltava) |
| Web | rotas `/carro` e `/saude` eram "Em breve" | `Carro.svelte` (+ `carro/Resumo`, `Abastecimentos`, `Registros`, `Diesel`, `FuelForm`, `StatusForm`, `ServiceForm`), `Saude.svelte` (+ `saude/Medidas`, `Exames`, `MemberForm`, `MeasureForm`), `components/FuelDial`, `components/TrendChart`, `lib/carro.ts`, `lib/diesel.ts`, `lib/saude.ts` |

Escritas passam por `write()` (`lib/gastos-write.ts`): sem rede entram na fila (uma por entidade) e a tela avisa "Offline: salvo neste aparelho, será enviado depois." Em modo espelho os botões de escrita nem aparecem; o teste em ao vivo usa o mock em modo `live`.

## Carro (§2.3)

| Linha | Onde | Teste |
|---|---|---|
| C-01 | `Carro.svelte` (`Tabs`, rotas `/carro/resumo\|abastecimentos\|registros`, última aba em `localStorage` `carro.view`) | `e2e/carro.spec.ts` (espelho: abas lembram a última) |
| C-02 | botões "+ Abastecer", "+ Odômetro", "+ Manutenção" em `Carro.svelte` (só ao vivo); aviso de fila offline; fila em `lib/queue.ts` | `e2e/carro.spec.ts` (espelho sem botões; ao vivo com eles), `web/test/queue.test.ts`, `web/test/offline.test.ts` |
| C-03 | `reminders` do core em `carView`; `Resumo.svelte` (pílula atrasado/em breve/ok, atrasado primeiro) | `web/test/carro.test.ts` (lembretes), `core/test/car/car-core.test.ts`, `e2e/carro.spec.ts` (espelho) |
| C-04 | `Resumo.svelte` + `Gauge`; `tankOf` em `lib/carro.ts` (só com abastecimento e nível); capacidade em `car.vehicle` (padrão 45 l), editável em Registros › Veículo | `web/test/carro.test.ts` (tanque, capacidade, `Registros` grava a preferência), `e2e/carro.spec.ts` (tanque 27 l; capacidade) |
| C-05 | `carView` (7 tiles: odômetro, último consumo, média, custo/km, preço médio com 3 casas, km/dia, total gasto com manutenção) | `web/test/carro.test.ts` (tiles), `e2e/carro.spec.ts` (espelho) |
| C-06 | `consumption` do core (tanque cheio; parciais somam no próximo cheio) | `web/test/carro.test.ts` (consumo 18,2 e média 16,7 com um parcial), `core/test/car/car-core.test.ts`, `core/parity/car.test.ts` |
| C-07 | `Resumo.svelte` com `BarChart` (consumo últimos 24, gasto por mês com manutenção, km por mês interpolado); vazios explicativos; dica no mouse e no foco, tabela para leitor de tela | `web/test/carro.test.ts` (gráficos e vazios), `web/test/components.test.ts` (`BarChart`), `e2e/carro.spec.ts` |
| C-08 | `Diesel.svelte`, `lib/diesel.ts` (`loadPrice`: só o posto favorito, 3 casas, data da DGEG, tendência, cache de 3 h, estados "Escolha…", "Consultando…", "Não consegui consultar…"). O Cron diário que grava sem a tela aberta é da F9 (M4) | `web/test/diesel.test.ts` (leitura, cache 3 h, falha e sem preço, tela), `e2e/carro.spec.ts` (preço e DGEG fora do ar) |
| C-09 | `history`/`change` (3 anteriores com variação); `recordPrice` grava em `car_prices` cada preço novo visto (ao vivo; em espelho não grava) | `web/test/diesel.test.ts`, `e2e/carro.spec.ts` ("▲ subiu 0,079", "▼ desceu 0,030") |
| C-10 | `Diesel.svelte` (lista nacional carregada só ao abrir; busca sem acento, todas as palavras, máx. 20; salva `car.favorite`) | `core/test/car/fuel-price.test.ts`, `web/test/diesel.test.ts`, `e2e/carro.spec.ts` (trocar posto) |
| C-11 | `Resumo.svelte` + `tollSummary` (oculto sem dados; 6 meses por tipo; 5 locais mais caros); `GET /api/car/tolls?months=6` | `web/test/carro.test.ts`, `api/test/modules.test.ts` (janela de meses), `e2e/carro.spec.ts` |
| C-12 | `Abastecimentos.svelte` (km decrescente, Editar/Apagar com confirmação, vazio "Nenhum abastecimento.") | `web/test/carro.test.ts` (ordem, ações, espelho), `e2e/carro.spec.ts` (ao vivo: editar e apagar) |
| C-13 | `FuelForm.svelte` + `FuelDial.svelte` (km pré-preenchido, posto mais usado como padrão, lista dos usados, "+ Adicionar posto novo…", nível arrastável) | `web/test/carro.test.ts` (POST, PATCH com `rev`), `e2e/carro.spec.ts` (ao vivo) |
| C-14 | `fuelRecord` do core via `buildFuel`: cheio = nível ≥ 100, sem nível = cheio; km ≥ 0, 0 < litros < 1000, 0 ≤ total < 100 000; `priceMilli` calculado; mensagens "Confira a data/o km/os litros/o valor." Valores em centavos | `web/test/carro.test.ts` (tabela de inválidos), `core/test/car/car-core.test.ts`, `api/test/crud.test.ts` |
| C-15 | `ServiceForm.svelte`, lista em `Registros.svelte` (o quê, data, km, custo, próxima por km ou data, dica "preencha um dos dois") | `web/test/carro.test.ts`, `api/test/crud.test.ts`, `e2e/carro.spec.ts` (manutenção cria lembrete no Resumo) |
| C-16 | `StatusForm.svelte` (nível opcional, autonomia 0–5000, consumo do painel 0–100; inválidos descartados) | `web/test/carro.test.ts`, `api/test/crud.test.ts`, `e2e/carro.spec.ts` |
| C-17 | botão global "Baixar backup (JSON)" em Sobre (F5), `lib/backup.ts`; sem botão por tela | `web/test/backup.test.ts` |
| C-18 | **descartado** (importação única concluída), como no plano | — |
| C-19 | MCP `fuel_link` (motor de conciliação, perfil `fuel`: ±0,015, 0 a 5 dias, sem repetir; recategoriza como Transporte › Combustível, essencial) | `api/test/fatura-writes.test.ts` (fuel_link), `core/parity/car.test.ts` |
| C-20 | `via-verde` no core + MCP `tolls_import` (simula por padrão, grava com `apply`, repetidas ignoradas); CLI `argos` divide o CSV em lotes | `api/test/mcp.test.ts` (tolls_import, novo), `core/test/car/via-verde.test.ts`, `cli/test/transfer.test.ts` |

## Saúde (§2.6)

| Linha | Onde | Teste |
|---|---|---|
| S-01 | aparelho sem pareamento cai na tela de pareamento do shell (F4) | `e2e/pareamento.spec.ts` |
| S-02 | `Saude.svelte` (chips em ordem pt-BR; vazio "Ninguém cadastrado" com "+ Pessoa ou bicho"); rota `/saude/:membro/:sub` | `web/test/saude.test.ts` (ordem), `e2e/saude.spec.ts` |
| S-03 | `MemberForm.svelte` + `buildMember` (nome ≤ 40, human/pet, nascimento, espécie, sexo, observações ≤ 300; apagar avisa a contagem de registros); `ON DELETE CASCADE` no banco | `web/test/saude.test.ts`, `api/test/crud.test.ts` (cascata), `e2e/saude.spec.ts` (novo cadastro e apagar) |
| S-04 | `Tabs` Medidas/Exames na rota (`/saude/:membro/medidas\|exames`) | `e2e/saude.spec.ts` |
| S-05 | `measureTiles` (peso atual com variação desde a data, altura, idade em anos e meses; bicho mostra a espécie) | `web/test/saude.test.ts`, `core/test/health/health-core.test.ts`, `e2e/saude.spec.ts` |
| S-06 | `components/TrendChart.svelte` (linha com escala própria, último valor rotulado, tabela para leitor de tela); vazio "Sem registros de …" | `web/test/saude.test.ts` (Medidas), `e2e/saude.spec.ts` |
| S-07 | `MeasureForm.svelte` + `measureRecord` (peso 0,01–1000 com 3 casas, altura 1–300 com 1 casa, vírgula decimal); `POST /api/health/measures` substitui no mesmo dia (`UNIQUE(member,metric,date)`); mudar data ou medida apaga o antigo antes | `web/test/saude.test.ts` (substitui; apaga o antigo), `api/test/crud.test.ts`, `e2e/saude.spec.ts` (mesmo dia, mudar data, apagar) |
| S-08 | `Exames.svelte` + `overview` do core (seção Sangue/Urina, último valor, variação, referência, selo Normal/Acima/Abaixo/No limite) | `web/test/saude.test.ts`, `core/test/health/health-exams.test.ts`, `e2e/saude.spec.ts` |
| S-09 | "O que é" em `Exames.svelte` (gráfico com faixa de referência, "O que mede", "Como ler", referência do laudo, histórico; qualitativo sem gráfico) | `web/test/saude.test.ts`, `e2e/saude.spec.ts` (faixa `.band`) |
| S-10 | lista de laudos só para consulta; catálogo de 9 exames (`TESTS`); valor como impresso (`<0,3`); faixa do resultado mais novo (`refOf`) | `web/test/saude.test.ts`, `core/test/health/health-exams.test.ts`, `e2e/saude.spec.ts` |
| S-11 | MCP `health_import_exam` (simula por padrão, `apply`, repetidos ignorados, resultado inválido aborta) e `health_list`; a tela explica a ferramenta | `api/test/mcp.test.ts` |
| S-12 | **descartado** (importação única concluída), como no plano | — |

## Decisões de produto (§2.10) tocadas por esta fase

1. Só o posto favorito no gasóleo, sem comparação: `Diesel.svelte` mostra um posto e o histórico dele (`e2e/carro.spec.ts`).
2. Carro não soma em Gastos: nada em `Carro.svelte` grava em despesas; combustível e portagem do extrato entram pelos motores existentes (`fuel_link`).
13. Um carro só: `car.vehicle` é uma preferência única, sem seletor de veículo.

## Fora desta fase

- Cron diário do preço do gasóleo (C-08, M4): F9. Hoje o histórico cresce quando a tela é aberta ao vivo.
- Gravação em produção: o banco ainda é espelho do v1 (409 `mirror_readonly`); as escritas foram exercitadas só em vitest e e2e (modo `live` do mock).
- Verificação num celular real (dial arrastável por toque, tema claro): não feita; só Edge em viewport de celular.
