# Argos: plano e decisões

Este arquivo registra o que foi decidido na conversa que originou o projeto. Leia inteiro antes de mexer em qualquer coisa. O dono fala português (Brasil); converse e escreva as telas novas em português. O app de ônibus herdado está em inglês, e pode continuar assim.

## O que é

Um painel pessoal (dashboard) para os dados do dia a dia do dono. Nasceu como **Paragem**, um app de ônibus (STCP e UNIR, Porto), e vai virar **Argos**, com módulos:

| Módulo | Arquivo | Estado |
|---|---|---|
| Início (resumo) | `index.html` | pronto |
| Transporte (ônibus STCP/UNIR e Metro) | `transporte.html` | pronto (herdado de Paragem) |
| Carro (km, abastecimento, consumo, manutenção, lembretes) | `carro.html` | pronto |
| Gastos (gráfico mensal e por categoria; só mostra e edita; o extrato é importado pelo Claude via skill `importar-extrato`; os registros da tela Carro **não** são somados (evita contar em dobro), mas combustível e portagem do extrato entram sempre, como Transporte; `tools/expenses.mjs fuel` liga cada abastecimento do Carro ao lançamento de mesmo valor (0 a 5 dias) e o recategoriza como Combustível, para postos dentro de supermercado; meses com extrato mostram só dados reais, e o mês seguinte ao último extrato mostra só a previsão) | `gastos.html` | pronto |
| Cartão (previsão das parcelas futuras sem compras novas, data de quitação, acréscimo x baixa por extrato, "meu plano" = débito automático no mínimo + extras manuais) | `cartao.html` | pronto; lê `card-statements`/`card-lines`; lógica em `lib/card-forecast.js` |
| Saúde (peso e altura de pessoas e bichos; aba Exames com laudos de laboratório: último resultado, situação frente à referência, gráfico com faixa de referência e explicação de cada exame; laudos importados pelo Claude com `tools/health.mjs import`, JSON montado a partir do PDF e guardado em `~/.argos/health/`, fora do git) | `saude.html` | pronto; peso/altura vieram do Supabase uma única vez; lógica dos exames em `lib/health-exams.js` |
| Faturas (lê o QR fiscal pela câmera do celular e guarda só os campos do QR, sem imagem; coleção `receipt-qr`, id = NIF-ATCUD, com o texto bruto em `raw` e `expenseId` = lançamento de Gastos com o mesmo valor, 0 a 5 dias, via `linkQr`; `tools/expenses.mjs review` mostra o `nif:` do QR ligado a cada pendente para ajudar a categorizar; o QR não traz itens; cada QR válido é salvo na hora e a câmera fecha (decisão do dono em 2026-12-01: uma fatura por vez, depois "Ler itens"; reabrir para a próxima); `qr-merchants` = nome e categoria por NIF do emitente e `qr-people` = nome por NIF do comprador (campo B; 999999990 = consumidor final, sem comprador), ambos perguntados na 1ª vez; não salva se já houver fatura digital com itens de mesma data e valor; `check` diff = bases + IVA não fecham com o total; nota de crédito NC entra negativa e não liga a gasto; o IVA vem da soma dos campos por taxa, porque alguns emitentes põem em `N` a soma das bases; **itens por foto do talão**: botão "Ler itens" depois do QR, a câmera nativa tira uma foto que só existe na memória (nunca é enviada nem guardada), o OCR roda no aparelho com Tesseract.js copiado em `lib/ocr/` (offline, português, 1ª leitura baixa ~9 MB e fica em cache), `lib/qr-ocr.js` interpreta o texto e **só deixa salvar se a soma dos itens fechar com o total do QR** (linhas suspeitas em vermelho, dá para corrigir, remover e adicionar linha); grava `receipts` + `receipt-lines` como as faturas digitais (`source:'qr-ocr'`, `qrId`), e a fatura do QR ganha `rid`/`nItems`; apagar a fatura apaga os itens) | `faturas.html` | pronto; parser em `lib/qr-invoice.js`, jsQR copiado em `lib/jsqr.js` (reserva sem `BarcodeDetector`); OCR em `lib/ocr-run.js` (só navegador) e `lib/qr-ocr.js` (puro). Primeira versão: precisa de teste com talões reais, a taxa de acerto do OCR em papel térmico ainda não foi medida |

Nome escolhido: **Argos** (o gigante de cem olhos). Cada módulo é uma página própria, sem build, sem framework. Lógica pura em `lib/*.js` (módulos ES, testáveis em Node).

## Regra número um: dados pessoais nunca entram no git

O repositório e o site são **públicos**. Portanto:

- O repositório contém **somente código**. Nada de dados reais, nem como exemplo: nem trajetos, paradas de casa/trabalho/escola, endereços, placas, valores, kms, tokens, URLs de Worker privado com segredo.
- Os dados ficam num **cofre privado**: Cloudflare Worker + KV (`vault/`), protegido por token secreto. A página só guarda a URL e o token no `localStorage` do aparelho e uma cópia dos registros para funcionar offline.
- Nunca commitar: `.env`, `.dev.vars`, `backup-*.json`, `data/`, `*.pem` (já no `.gitignore`). Nunca colar token em commit, issue, PR ou exemplo de teste.
- Testes usam dados **fictícios** (paradas `vng:1`…, nomes "Praça Exemplo"). Mantenha assim.
- Se uma tarefa pedir dado pessoal real no código, pare e proponha guardar no cofre.

## Arquitetura de segurança (decidida e implementada)

```
Aparelho ──Authorization: Bearer <token>──▶ Worker "vault" ──▶ KV
      ▲
Hospedagem estática: só código
```

- `vault/worker.js`: sem token válido responde 401. Comparação por hash em tempo constante. 8 tokens errados por IP em 15 min bloqueiam o IP (429). CORS restrito a `ALLOWED_ORIGIN` (sem ela configurada, recusa tudo). Falta de configuração falha fechado (500).
- API: `GET /v1/ping`, `GET /v1/c/:colecao`, `PUT|DELETE /v1/c/:colecao/:id`, `GET /v1/export`. Limites: registro de 8 KB, 20 000 itens por coleção.
- Coleções em uso: `car-fuel`, `car-service`, `car-status` (leituras do odômetro: km, nível do tanque em % lido num mostrador deslizante, com litros estimados sobre 45 L, autonomia e consumo do painel, observação), `car-prefs` (registro `favorite` = id DGEG e nome do posto favorito; veja "Preço do gasóleo"), `car-prices` (histórico do preço do favorito: id = posto-data, `stationId`, `date` comunicada à DGEG, `price`), `expenses` (lançamentos manuais e do extrato; do extrato: `source:'bank'`, `need` essencial/flexível, `auto:true` = palpite não confirmado, `key` = chave do comerciante; `label` = rótulo curto que detalha a categoria, ex.: Transporte › Combustível; categorias continuam a lista fechada, o rótulo é livre e reusado; vem do palpite/regra e a tela mostra "Detalhe por rótulo no mês"; `tools/expenses.mjs groups`/`label` rotulam o que já está gravado), `expense-rules` (regras aprendidas: id = chave do comerciante, categoria, tipo e `tag` = rótulo), `bank-lines` (arquivo morto do extrato: toda linha do banco, de todas as contas, com sinal e saldo; **nenhuma tela nem relatório lê**, serve só para conferir o extrato original; gravada por `tools/expenses.mjs raw`; cada linha tem `stmt`=AAAA-MM do extrato e `file`), `bank-months` (um registro por mês do extrato, id AAAA-MM: `status` arquivado = só em bank-lines | pendente = já em Gastos, falta validar | validado, `validatedAt`, `snapshot` com os totais; fluxo: `tools/expenses.mjs months` / `month AAAA-MM [--lines]` mostra o relatório de conferência / `validate AAAA-MM --apply`; lógica em `lib/bank-month.js`). Meses novos entram em Gastos só depois de validados, `card-statements` (extrato do cartão VISA, 1 por mês: TAN, limite, saldos, imputação do pagamento em capital/juros/selo, próximo pagamento, plano de parcelas, conferência e estado) e `card-lines` (toda linha do cartão com `kind` e o vínculo `bankLineId` com a saída da conta; nenhuma tela lê; gravados por `tools/card.mjs`, lógica em `lib/card-month.js`; o pagamento do cartão na conta é "não é gasto", o consumo entra em `expenses` com `source:'card'` na data da compra e os encargos como itens `ck` interest/stamp/fee), `car-tolls` (passagens da Via Verde: portagem, parque, estacionamento de rua e anuidade; id determinístico; `kind` toll/parking/street/fee; `single` = pórtico sem entrada, `approx` = sem data no extrato, usa a do pagamento; gravada por `tools/viaverde.mjs import <csv>`, que lê só os CSV do extrato detalhado, pois o PDF repete o CSV; lógica em `lib/via-verde.js`; a aba Carro > Resumo mostra os últimos 6 meses e os 5 locais mais caros; não soma em Gastos, o débito já entra pelo extrato como Transporte › Portagem), `bus-setup`, `health-members` (nome, tipo `human`/`pet`, espécie, sexo, nascimento, observações), `health-measures` (membro, medida `weight` em kg ou `height` em cm, valor, data; id = membro-medida-data, então a mesma medida no mesmo dia se substitui), `receipts` (uma fatura de supermercado por registro: loja, filial, data, hora, documento, total, poupança, forma de pagamento, final do cartão, conferência e `expenseId` = lançamento de Gastos com o mesmo valor, de 0 a 5 dias) e `receipt-lines` (um item por registro: nome, `pkey` = nome normalizado para comparar preços, seção da loja, IVA, `qty` ou `weightKg`, preço unitário, bruto, desconto, líquido, `kind` item/deposit/discount, categoria do produto e `need`; `auto:true` = palpite por nome, `set` grava `auto:false` e a reimportação respeita). Veja "Faturas do mercado".
- `POST /v1/c/:colecao` com `{items:[...]}` grava até 500 registros de uma vez (importações; o KV aceita ~1 escrita/s por coleção, então gravar um a um não serve). Exige `wrangler deploy` do Worker.
- `lib/vault.js` (cliente): cache local, fila de edições offline, erros tipados (`auth`, `network`, `server`, `config`). A URL do cofre exige `https://` (exceto `localhost`, para testes).
- O token é gerado pelo dono (`openssl rand -hex 32`) e guardado com `wrangler secret put VAULT_TOKEN`. Troca de token = revoga os aparelhos antigos.
- Limite conhecido e aceito: a Cloudflare hospeda os dados. Para dado mais sensível (saúde, documentos) criptografar no navegador antes de enviar, ainda não implementado.

## Decisões do dono

1. **Etapa B** (cofre com token, acesso de vários aparelhos). Repositório pode continuar **público**.
2. Nome: **Argos**.
3. **Sem** botão "sair e apagar deste aparelho". Para revogar um aparelho, troque o token.
4. **Repositório novo, sem histórico**, e o antigo (`paragem`) será apagado. Motivo: o histórico antigo contém trajetos pessoais. A cópia limpa é um único commit inicial.
5. **Hospedagem: Cloudflare Pages, não GitHub Pages.** O dono tem outros projetos em `*.github.io`, e todos os sites de um mesmo usuário compartilham a origem (`usuario.github.io`) e portanto o `localStorage`: qualquer um deles poderia ler o token do cofre. No Cloudflare Pages o Argos tem origem própria (`argos-ejb.pages.dev` ou semelhante).
6. Quer um gráfico dos gastos (feito) e acha que o painel vai crescer com outros assuntos do dia a dia.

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
**Metro (aba "Metro" em `transporte.html`: dropdown de estação e de destino opcional; lê `gtfs/metro/net.json`, sem cofre; atualiza a cada 30 s; avisa quando o feed vence)**: o GTFS público do Metro do Porto fica **no git** em `gtfs/metro/` (dado público de horários, sem dado pessoal: única exceção à regra número um; os 12 arquivos `.txt` brutos + `net.json`, a rede compacta que a página vai ler: padrões de paradas, variantes de minutos entre paradas e viagens = padrão, variante, saída, serviço). `node tools/metro.mjs fetch` baixa e reconstrói, `build` só reconstrói, `info` resume; lógica em `lib/metro-gtfs.js` (`activeServices` = serviços de uma data com exceções, `tripStops` = hora em cada parada; `lib/metro-net.js` = `stationList`, `destinationsFrom` (destinos diretos), `departures(net, origem, agora, {dest, limit})` com destino, próxima estação e chegada; horário passa de 1440 depois da meia-noite). Feed atual vale de 2026-09-01 a 2026-12-31: refazer `fetch` antes de acabar. Uma parada por estação (as duas plataformas dividem o `stop_id`); o GTFS não traz viagens do Bexp no fim de semana e a exceção `BexDF` não tem viagens (ignorada).
Ideias: escolher linha por horário do dia (casa de manhã, trabalho à tarde) e permitir fixar quais linhas aparecem.

## Preço do gasóleo (aba Carro, Resumo)

Mostra **só o posto favorito** (o dono não quer comparação com postos mais baratos). Vem da API da DGEG (`precoscombustiveis.dgeg.gov.pt/api/PrecoComb/GetDadosPosto?id=…`, sem chave, CORS `*`, sem documentação oficial: pode mudar); cache de 3 h em `localStorage`, usado também se a consulta falhar. A data exibida é a do último preço que o posto comunicou à DGEG, não a da consulta. "Trocar posto" baixa a lista nacional (~1 MB) só para a busca. O favorito fica no cofre (`car-prefs`), nunca no git. A DGEG usada aqui não devolve histórico por posto: a página grava em `car-prices` cada preço novo que vê ao abrir (mudanças entre duas aberturas se perdem) e mostra embaixo os 3 anteriores ao atual (o atual só aparece em cima), com subiu/desceu. Não achamos endpoint de histórico nos scripts do portal. Lógica em `lib/fuel-price.js`.

## Extrato do banco (feito)

**Não há importação na página.** O dono pede ao Claude para importar o extrato (PDF ou CSV, um mês ou vários) e usa a skill `.claude/skills/importar-extrato/SKILL.md`: o Claude lê o arquivo (mais confiável que um parser rígido), decide o que é gasto (poupança, depósitos a prazo e transferências próprias ficam de fora), classifica e grava com `tools/expenses.mjs` (`rules` lista as regras aprendidas; `push` simula e `--apply` grava via `POST /v1/c/expenses`). Roda no computador do dono com `VAULT_URL`/`VAULT_TOKEN` no ambiente; **as variáveis ficam em `~/.argos-vault.env`** (fora do git): quando `tools/*.mjs` pedir e elas não estiverem no ambiente, confira esse arquivo (`sed -E 's/=.*/=<oculto>/' ~/.argos-vault.env` mostra só os nomes) e carregue só dentro do comando (`set -a; . ~/.argos-vault.env; set +a; node tools/...`). Nunca imprimir, copiar nem registrar o valor do token. **Só data e valor são verdade**; categoria e tipo são palpites (`auto:true`, "revisar" na tela) até o dono editar ou confirmar; isso grava uma regra em `expense-rules`, que o script reaplica nas próximas importações. Regra com `skip:true` = "não é gasto" (poupança, depósito a prazo, conta da esposa, transferência própria): o `push` descarta; criadas com `tools/expenses.mjs rule <chave> --skip`. A categoria no formulário é dropdown fechado (`categoryOptions`/`canonicalCategory` em `lib/expenses-core.js`) com "+ Nova categoria…" no fim, para não duplicar por erro de digitação. Ids determinísticos (`bankId` em `lib/classify.js`: data+valor+descrição): reimportar nunca duplica nem sobrescreve edições. Depois de gravar, o Claude revisa os pendentes (`tools/expenses.mjs review` / `confirm`): pesquisa o nome do comerciante, confirma sozinho os de alta confiança (viram regra) e deixa "revisar" só os duvidosos. Dados do carro não entram em Gastos nem na home. Dados reais de extrato nunca entram no git, na skill nem em testes.

## Faturas do mercado (Pingo Doce, Intermarché, Lidl e Continente)

**Continente** (`parseContinente`): talões em PDF (fatura simplificada, vindos de uma pasta de faturas do dono, não do Gmail); itens por seção, peso/quantidade em linha própria, "POUPANCA" é só informação (os preços já saem com desconto), "Desconto Cartao Utilizado" entra como desconto; `paid` = linha de pagamento (menos vale de fornecedor). Importados os de 2024 (45; um PDF danificado ficou de fora).

Os emails de fatura do Pingo Doce (`facturaelectronica@pingodoce.pt`) e do Intermarché (`no-reply@eticket.intermarche.com`) trazem um PDF com cada item. Fluxo: o Claude busca no Gmail, baixa os PDFs (`download_gmail_attachment`) e roda `node tools/receipts.mjs import <pdfs> [--apply]` (`pdftotext -raw`; lógica em `lib/receipt.js`). Cada fatura só grava se a soma dos itens fechar com o total pago. **Gastos não é alterado**: as faturas só detalham o lançamento genérico do mercado. Dono: essencial = comida básica, higiene/limpeza e comida de bicho; flexível = doces, snacks, refrigerantes, sumos, pastelaria/salgados, pizzas e refeições prontas, refeições na loja, jogos e brinquedos (a lista fica em `NEED_OF`/`RULES` de `lib/receipt.js`). Comandos: `report [AAAA-MM]`, `compare AAAA-MM AAAA-MM` (separa efeito do preço, da quantidade e de produtos novos/deixados; precisa de vários meses e da mesma loja/nome), `lines AAAA-MM [categoria]`, `set <categoria> <essential|flexible> <trecho>`. Importado: Pingo Doce/Intermarché de 12/2024 a 21/09/2026 vindo do Gmail (220 faturas, 2 e-mails só com imagem ignorados); Lidl de 23/11/2024 a 22/11/2026 vindo do app (ver abaixo) e mais 35 talões antigos (16/02/2024 a 16/11/2024 e 30/03/2025, que o app não deixa baixar) lidos da tela por captura ADB e transcritos à mão, com conferência da soma (0 falhas). **Lidl**: as faturas só existem no app Lidl Plus (não há e-mail e a API recusa clientes de fora, não contornar). Fluxo: o dono conecta o celular Android por USB (depuração USB, desbloqueado) e o Claude dirige o app com ADB, como uso normal da conta dele: Conta > Talões digitais > filtro de data > talão > "Mais ações" > "Descarregar fatura eletrónica", que gera `AAAA.MM.DD_<id>.pdf` em `/sdcard/Download` (texto exato, sem OCR); depois `adb pull`, `import` normal (`parseLidl`; `paid` = Total menos vale depósito, igual à lista do app e ao extrato) e apagar os PDFs do celular e do computador. O app só gera PDF de talões com menos de 2 anos; talões mais antigos abrem na tela, mas o download falha, e OCR da tela não é confiável (quebra os preços): para esses, capturar a tela (`screencap`), ler a imagem com visão (2 capturas por talão bastam; rolar 1000 px com `input swipe` lento) e transcrever em `.txt` no formato do `pdftotext -raw` (inclui "FATURA" com "No : VD …", desconto "DESCONTO 30%" e "Anulacao"; o NIF do talão não é transcrito); a lista do app tem os valores para conferir cada Total. Cuidado com a navegação por coordenadas: o menu de datas e o de ações mudam de posição entre execuções, então achar o texto na tela, e conferir a contagem de linhas da lista contra os PDFs (uma varredura só pode pular linhas). PDF sem texto (só imagem) não dá para ler e fica de fora. Compras no débito só aparecem no extrato dias depois; faturas de meses sem extrato importado ficam sem `expenseId` até o extrato entrar (rode `import` de novo). Os PDFs e os dados das faturas nunca entram no git.

## e-fatura (importação única, concluída em 2026-11-28)

Faturas do Portal das Finanças já gravadas no cofre: `qr-merchants` (NIF → nome e categoria) e a coleção `efatura` (id `NIF-ATCUD`, ou NIF + número quando a fatura não tem ATCUD; `expenseId` = lançamento de Gastos de mesmo valor, 0 a 5 dias, ou até 45 dias se o texto do banco citar o emitente). Os dados locais (`~/.argos/efatura/`) e o script `tools/efatura.mjs` foram apagados. `lib/efatura.js` (`matchInvoices`) continua porque `lib/coverflex.js` o usa. Leitura e regras do site: biblioteca `projects/argos/efatura-source.md`. Extrato do vale de refeição (Coverflex): as 356 compras já estão em `expenses` e as faturas ligáveis já foram ligadas (conferido no cofre em 2026-11-28); `tools/coverflex.mjs` lia o `plan.json` apagado e só serve de base se for preciso refazer. As 868 faturas sem `expenseId` (dinheiro, compra de outra pessoa) ficam assim. Detalhes pessoais desta importação ficam só na biblioteca, nunca aqui.

## Lista de compras com preço por mercado (em investigação, nada implementado)

**Objetivo do dono (2026-12-04):** uma lista de compras que diga em qual mercado (Continente, Pingo Doce, Lidl, Intermarché) o cesto sai mais barato, ou se tanto faz e vale o mais perto. Ele já tem um app de lista simples: não quer só lista, quer o **custo por mercado**. **Exigência:** preços **atuais** lidos da fonte, com atualização frequente (ex.: ver se a batata subiu de uma semana para outra). Preço de talão antigo (`receipt-lines`) **não serve** como fonte principal (decisão do dono); no máximo ajuda a casar nomes de produto (`pkey`). Decisão aberta: o desenho da tela só vem depois de saber a fonte dos preços.

**O que foi testado (2026-12-04, sessão sem acesso a comparadores):**
- **Pingo Doce: funciona.** `https://www.pingodoce.pt/home/sitemap_index.xml` leva a `sitemap_0-product.xml` (~11,4 mil URLs, 10 MB) e `sitemap_1-product.xml` (~5,4 mil). A página do produto (HTML, ~600 KB) traz o preço no atributo `data-gtm-info` (JSON com `value`, `item_id`, `item_name`, `item_brand`, `item_category`…; ex.: Sal Fino = 0.29). O JSON-LD da página não tem preço. O `robots.txt` só bloqueia carrinho, conta, filtros e `Search-ShowAjax`, não as páginas de produto. **Não verificado:** se o preço varia por loja (catálogo online x prateleira); ~16 mil páginas por rodada é pesado, então precisa de ritmo educado e, talvez, só os produtos da lista do dono.
- **Lidl: não serve para comida.** `product_sitemap.xml.gz` tem só 284 produtos (bazar/sazonal) e a comida vem com `price: null` (preço só em loja/folheto/app Lidl Plus; a API do app recusa clientes de fora, não contornar).
- **Continente:** Cloudflare ("Just a moment...") bloqueia leitura automática. **Intermarché:** DataDome bloqueia. **Não contornar** a proteção.

**Próximo passo combinado:** em ambiente com a rede liberada, testar comparadores que dizem cobrir os quatro: `supersave.pt` (Continente, Pingo Doce, Lidl, Auchan, Mercadona, Intermarché, Minipreço) e `oprecocerto.pt` (39 lojas). Ver se entregam lista de produtos com preço e data, se há endereço estável de leitura (API ou página) e o que os termos permitem. Se não servirem: projetos abertos que coletam todo dia, como `jlfernandes22/PriceScoutPT` (Continente, Lidl, Pingo Doce, Aldi, Auchan; roda diário no GitHub Actions) e `tiagoisaelguerreiro/mercadosportugues` (inclui Intermarché), e o conjunto `punnie/retail-prices`; scrapers pagos da Apify existem para Continente, Pingo Doce e Auchan. Cuidado: nenhuma fonte é oficial, o formato pode mudar; um autor diz que Continente e Pingo Doce proíbem leitura automática das listagens (conferir antes de depender). Hosts a liberar no ambiente da sessão: `supersave.pt`, `oprecocerto.pt` (e `github.com`/`raw.githubusercontent.com` se for ver os projetos abertos).

**Quando houver a fonte:** guardar preços numa coleção nova do cofre (ex.: `price-snapshots`: mercado, `pkey`/produto, preço, preço por kg/L, data da leitura; lotes de até 500 pelo `POST`), lista de compras em coleção própria, página nova (ex.: `compras.html`) com lógica em `lib/*.js` e teste em `test/*.test.mjs`. Mostrar sempre a data/idade de cada preço e marcar o que não tem preço naquele mercado, sem inventar. Preço lido de site não entra no git (só código).

## Ideias futuras (não decididas)

- Gastos: orçamento por categoria com alerta; gastos recorrentes (aluguel, assinaturas).
- Gastos em dinheiro (decidido em 2026-11-23: **não fazer agora**, o dono usa pouco dinheiro vivo). Hoje o levantamento (ATM) entra inteiro como `Outros › Levantamento`, flexível. Plano se um dia valer a pena ("carteira"): o saque continua sendo o gasto (o total do mês nunca muda, sem contagem dupla) e ganha um saldo "não detalhado"; cada despesa em dinheiro, ou QR de fatura pago em dinheiro, **reparte** esse saldo (ex.: saque de 100 = 50 Luz + 50 Lazer; o resto fica em "Levantamento"). Dados: coleção nova `cash-allocations` (saque, categoria, tipo, rótulo, valor, `qrId` opcional), sem mudar o Worker nem os lançamentos existentes; tela pequena que mostra o saldo de cada saque e deixa detalhar. O QR não traz forma de pagamento: fatura em `receipt-qr` sem lançamento do banco ligado (`linkQr` sem `expenseId`) é candidata a dinheiro e entra como sugestão. Antes de implementar, medir quanto os levantamentos pesam nos gastos (se forem poucos %, não compensa).
- Carro: custo total por km incluindo manutenção; lembrete de seguro, IPVA/imposto e inspeção periódica.
- Outros módulos: saúde (peso, consultas, medicação), contas a vencer, treinos. Cada um é uma coleção nova no cofre e uma página nova, sem mudar o Worker.
- Criptografia no navegador para módulos sensíveis.
- Notificações (lembretes) via Cloudflare Cron + Worker.

## Convenções

- Sem build, sem dependências de runtime. HTML, CSS e JS puros; módulos ES em `lib/`.
- Visual: mesmo sistema do app de ônibus (variáveis CSS `--bg`, `--surface`, `--ink`, tema claro/escuro automático, fontes Archivo e IBM Plex Mono). Gráficos: uma cor por série, eixo único, rótulos diretos, dica ao passar o mouse e ao focar (acessível pelo teclado). Ver a skill `dataviz`.
- Texto digitado pelo usuário sempre passa por `esc()` antes de entrar em HTML.
- Valores em euro (`€`), formatados com `pt-BR`. Aceitar vírgula decimal nas entradas.
- Toda lógica nova vai em `lib/*.js` com teste em `test/*.test.mjs`.

## Git

- Push direto na `main` é permitido (sem PR obrigatório), mas **sempre pergunte ao dono antes de cada push**: a `main` publica no Cloudflare Pages. Commitar localmente não precisa de pergunta; o push precisa, toda vez (aprovação anterior não vale para o próximo push).
- Antes de commitar: rodar todos os testes e conferir que o diff não leva dado pessoal (regra número um).


## Erro 500 ao gravar no cofre = limite diário de gravações do KV

Se `tools/*.mjs` ou qualquer `PUT`/`POST`/`DELETE` no cofre responder **500** com página HTML da Cloudflare (não JSON do Worker) enquanto as leituras (`GET`) funcionam, a causa é o limite diário de gravações do KV (plano gratuito, ~1000 por dia, zera à meia-noite UTC). O dono confirmou: pode tratar como certo, sem investigar mais. Não insistir em loop nem trocar de método (PUT/POST sofrem igual); avisar o dono, não mexer em nada e retomar depois que a cota zerar. Para gastar menos cota: gravar em lote (`POST` com `items`, até 500) em vez de um registro por vez.

## Testes

```
node test/core.test.mjs       lógica dos ônibus (16)
node test/vault.test.mjs      Worker do cofre e cliente (12 grupos)
node test/car.test.mjs        consumo, resumo, lembretes, leituras do odômetro (13)
node test/fuel-price.test.mjs preço do gasóleo: preço do posto, lista, busca e histórico (3)
node test/expenses.test.mjs   gastos (8)
node test/home.test.mjs       resumo da home (4)
node test/home-bus.test.mjs   próximo ônibus da home (4)
node test/unir-stops.test.mjs aba Unir: paradas salvas, rótulos, saídas por parada, origens/destinos/percursos (5)
node test/unir-net.test.mjs   aba Unir: rede, círculo ida e volta, lados da rua, sentido mais longo (8)
node test/fuelio.test.mjs     importação do Fuelio (4)
node test/health.test.mjs     saúde: peso, altura, idade, conversão do Supabase (7)
node test/health-exams.test.mjs exames de laboratório: registros, situação frente à referência, resumo por exame (7)
node test/classify.test.mjs   classificação e plano de importação (7)
node test/bank-month.test.mjs conferência mensal do extrato (3)
node test/card-month.test.mjs extrato do cartão: parser, conferências, vínculo com o banco (13)
node test/card-forecast.test.mjs previsão do cartão: parcelas, quitação, acréscimo x baixa, plano com extras (11)
node test/expenses-report.test.mjs relatórios de Gastos: salário com 13º/14º, fixos, previsão, ritmo (10)
node test/qr-invoice.test.mjs QR fiscal das faturas: parser (9 casos)
node test/efatura.test.mjs    e-fatura (Portal das Finanças): linhas, vínculo com Gastos, sugestão por NIF, lotes diários (1 arquivo)
node test/fuel-link.test.mjs  abastecimento do Carro x Gastos: recategoriza o lançamento ligado (4)
node test/metro-gtfs.test.mjs GTFS do Metro: CSV, padrões/variantes, serviços do dia, depois da meia-noite (7 grupos)
node test/metro-net.test.mjs   partidas do Metro: sentido (destino e próxima estação), chegada a um destino, depois da meia-noite, feriados (9 grupos)
node test/qr-ocr.test.mjs     itens do talão por OCR: parser, conferência da soma, edição, registros (1 arquivo)
node test/receipt.test.mjs    faturas do mercado: parser Pingo Doce/Intermarché/Lidl/Continente, categorias, vínculo com Gastos, preço x quantidade (16)
node test/via-verde.test.mjs  Via Verde: CSV do extrato, tipos, pórtico sem entrada, ids estáveis, totais (4)
```

Rode todos antes de commitar. O `core.test.mjs` testa `lib/bus-core.js` (a lógica pura dos ônibus, antes embutida no `transporte.html`). Para testar as páginas no navegador: servir a pasta com um servidor estático, rodar o `vault/worker.js` com um KV em memória (o `test/vault.test.mjs` mostra como simular) e abrir com Playwright.

## Como criar o repositório novo limpo

```bash
git clone --depth 1 <repo-antigo> temp && cd temp
mkdir ../argos
git archive HEAD | tar -x -C ../argos      # arquivos, sem a pasta .git
cd ../argos && git init -b main && git add -A
git commit -m "Argos: initial commit"
# no GitHub: criar o repositório vazio "argos" e então
git remote add origin git@github.com:<usuario>/argos.git && git push -u origin main
```

Conferir antes do push que `git log` tem **um** commit e que nenhum arquivo `backup-*.json`, `.env` ou dado pessoal veio junto.

## Importação do Fuelio (única)

`tools/import-fuelio.mjs` lê um `vehicle-N-local.csv` do backup do Fuelio (`lib/fuelio.js`) e grava em `car-fuel` / `car-service`. Roda no computador do dono com `VAULT_URL` e `VAULT_TOKEN` no ambiente; sem `--apply` só simula. Ids estáveis: repetir sobrescreve. O app guarda um só carro: importar apenas o veículo ativo (o Captur), nunca misturar dois carros (os odômetros se confundem). Os CSVs nunca entram no git.

## Importação do Supabase (feita)

Peso e altura vieram do antigo Supabase numa importação única, já concluída (5 membros, 55 medidas em `health-members` / `health-measures`). O script foi apagado; `fromRows` em `lib/health-core.js` e seus testes ficam. Lição: ao exportar, ligar `members` e `measurements` por `member_id`, nunca só por `user_id` (isso multiplica cada medida por todos os membros).
