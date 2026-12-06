---
name: importar-extrato
description: Lê extratos bancários (PDF, CSV ou texto; um mês ou vários meses num arquivo) e grava os gastos no Argos v2 (ferramentas MCP `expenses_*` e `bank_*`), com categoria, tipo e rótulo. Também revisa os gastos pendentes ("palpite: confira" e "Sem categoria"): pesquisa o nome do comerciante e confirma sozinha os de alta confiança. Cobre o extrato do cartão de crédito (`card_*`). Use quando o dono pedir para importar, ler, atualizar, lançar, revisar ou confirmar extrato(s)/gastos do banco ou do cartão na aba Gastos.
---

# Importar extrato para o Argos v2

A aba Gastos só mostra dados; **não tem importação**. Quem lê o extrato é você (Claude) e grava pelas ferramentas MCP `argos` (`mcp__argos__*`; a conexão e o token já estão no `.mcp.json`). **Autonomia: o dono não valida nada pessoalmente.** Você decide sozinha, com a qualidade de quem conhece cada comerciante (ou melhor, porque pesquisa), e **nunca devolve dúvida ao dono**. Quando de fato não há como descobrir o que foi, a resposta é **Outros** (ver "Três saídas"), confirmada, e não uma pergunta. Pergunte ao dono só o que é decisão dele e não fato (ex.: criar categoria nova que muda a lista dele); nunca "o que é isto?". Leia o CLAUDE.md do projeto antes: o repositório é público, então **nada do extrato (nem trecho, valor, nome, IBAN) vai para o git**, para esta skill, para testes ou para mensagem de commit. **Nunca peça, escreva nem registre o token.**

Valores vão em **centavos inteiros** (`amountCents`). Toda ferramenta que grava tem `apply`: `false` (padrão) só simula; `true` grava. Simule, confira, depois grave.

## Passo a passo

1. **Extrair o texto do arquivo**, sempre para a pasta temporária da sessão (scratchpad) ou `data/` (ignorada pelo git), nunca para o repositório:
   - PDF: `pdftotext -raw arquivo.pdf saida.txt`. O modo `-raw` mantém cada lançamento numa linha; `-layout` embaralha colunas. Se `pdftotext` faltar, o Read com `pages` só serve se houver `pdftoppm`; senão peça ao dono para instalar poppler ou exportar CSV.
   - CSV/TXT: ler direto (pode ser Windows-1252; delimitador `;` é comum em bancos portugueses).
2. **Achar os lançamentos.** Um arquivo pode ter vários meses: cada seção tem seu período (ex.: `EXTRATO DE 2023/08/07 A 2023/08/31`). Descarte capa, mensagens legais, cabeçalhos e rodapés repetidos, `A TRANSPORTAR`/`TRANSPORTE`, resumos.
3. **Data completa.** Datas vêm às vezes sem ano (`8.07`, `07-08`); o ano vem do período da seção. Cada lançamento pode ter data do lançamento e data-valor: use a do lançamento (a primeira).
4. **Sinal pelo saldo.** Quando há coluna de saldo, calcule débito/crédito pela variação do saldo em relação à linha anterior (a posição da coluna se perde na extração de PDF). **Confira**: o saldo calculado precisa bater com o saldo final de cada seção/mês. Se não bater, há linha perdida ou lida errado; ache e corrija antes de seguir. Sem saldo, use a coluna de débito/crédito ou o sinal.
5. **Decidir o que é gasto.** Só saída de dinheiro que é consumo vira gasto. **Não entram**:
   - entradas (salário, estornos já descontados, juros);
   - poupança e investimentos: constituição/reforço de depósito a prazo, certificados, fundos, PPR;
   - transferências entre contas do próprio dono;
   - dinheiro recebido por empréstimo e o valor do empréstimo em si (as prestações entram).
   **Regras "NÃO É GASTO"**: `rules_list` mostra as que o dono já definiu (poupança, conta da esposa, transferências próprias...). `expenses_import` já descarta esses lançamentos sozinho; **não pergunte de novo** sobre eles. Quando o dono decidir algo novo ("isso não é gasto"), grave a regra com `rule_set` (`key`, `skip:true`, `apply:true`; a chave é a do comerciante: minúsculas, sem números e sem palavras de banco, 3 palavras no máximo, como em `descKey` de `packages/core/src/money/classify.ts`; confira a chave em `rules_list`). Regra de categoria fixa (ex.: aluguel): `rule_set` com `category`, `need` e `tag` (rótulo). As regras ficam no banco do Argos, nunca no git.
   Estorno/reembolso de uma compra: abata do gasto original quando for claro; senão ignore e avise. Transferência para pessoa (MB Way, TRF P/) é gasto, mas se o destino for ambíguo (própria conta? pagamento de terceiros?), use as pistas do próprio extrato (mesmo beneficiário e valor recorrente = aluguel/mensalidade; destino com o nome do dono = transferência própria, regra "não é gasto"); sem pista, é **Outros › Transferência**, confirmado. Não pergunte.
6. **Categoria e tipo** (palpites; ficam marcados "revisar" na tela até serem confirmados):
   - Chame `rules_list` para ver as regras já aprendidas e as categorias em uso; **reuse as categorias existentes** e respeite as regras aprendidas (o servidor também as aplica por cima do seu palpite). A tela de Gastos usa dropdown fechado de categorias: escreva sempre a grafia existente (ex.: `Saúde`, não `saude`) e só crie categoria nova quando nenhuma servir.
   - Categorias usuais: Moradia, Contas (luz, água, gás, internet, telemóvel), Mercado, Saúde, Transporte (combustível, portagens, estacionamento, transporte público), Seguros, Impostos, Educação, Assinaturas, Restaurantes, Lazer, Compras, Outros.
   - Tipo: `essential` (moradia, contas, mercado, saúde, transporte do dia a dia, seguros, impostos, educação) ou `flexible` (lazer, restaurantes, assinaturas, compras). Em dúvida, deixe `need` vazio e a categoria `Sem categoria`.
   - Levantamento em caixa (ATM): `Outros`, `flexible`.
   - **Rótulo (`label`)**: as categorias são largas (Transporte junta combustível, portagem, estacionamento e transporte público), então todo gasto cuja categoria abrange coisas diferentes ganha um rótulo curto (até 30 caracteres, Title Case, singular) que diz **o que foi**, para o relatório detalhar. Veja a seção "Rótulos" abaixo. Gasto que já é específico por si só (ex.: Moradia só tem aluguel) pode ficar sem rótulo. O rótulo é palpite como a categoria, e a regra aprendida (`tag`) o reaplica nas próximas importações.
7. **Montar as entradas** (em memória ou arquivo temporário fora do git): `{"date":"AAAA-MM-DD","amountCents":1250,"desc":"texto do banco, sem encurtar","category":"Mercado","need":"essential","label":"Supermercado"}`. `amountCents` positivo. Mantenha `desc` fiel ao texto do banco (o id e a chave do comerciante saem dele; reimportar o mesmo lançamento não duplica nem sobrescreve edições). Até 500 entradas por chamada.
8. **Simular e informar o dono** (sem esperar aprovação): `expenses_import` com `apply:false`. Mostre total por mês, quantos lançamentos entraram, quantos foram descartados por regra "não é gasto" e o que você mesma deixou de fora e por quê (dúvidas novas). Depois grave direto (o dono já autorizou o fluxo; a simulação serve para conferir duplicados e totais):
9. **Gravar**: `expenses_import` com `apply:true`. Só funciona com o Argos em modo `live` (`status` mostra o modo). Se uma gravação falhar com 500, não repita em laço: avise o dono.
10. **Revisar os pendentes (fase 2, sempre depois de gravar)**: tudo que entra pelo `expenses_import` fica "palpite: confira" (`auto`). Não deixe o dono confirmar um por um o que dá para verificar:
    1. `expenses_review` (com `month` AAAA-MM) lista os pendentes por comerciante, maiores primeiro; `expenses_groups` (`pending:true`, `merge:true`) junta chaves do mesmo comerciante separadas por localidade/sufixo. Trabalhe **um mês por vez**: o dono valida mês a mês.
    2. Para cada comerciante, descubra **o que ele é**, pelo nome: use o seu conhecimento (redes, marcas, bancos, operadoras conhecidas não precisam de busca) e, para nomes que você não conhece, `WebSearch` com **só o nome do estabelecimento (e a localidade, se ajudar a desambiguar)**. Para nomes que são só razão social ("Fulano e Filhos Lda"), consulte **Racius** (`racius.com/<nome-com-hifens>/`) e **Iberinform** (`iberinform.pt/empresa/<id>/<nome>`) pela Kedalion/`WebSearch`, só com o nome da empresa e a localidade (nunca NIF do dono, valores ou datas): o CAE e a descrição de atividade mostram o ramo. O CAE é evidência do ramo, mas descreve o registro, não o que a banca vende; a marca/operadora conhecida (ex.: Áreas Portugal = restauração) também identifica o ramo, mesmo com nome de ponto de venda desconhecido. Também vale cruzar referências dentro do próprio extrato (ex.: o mesmo número de apólice ou contrato em dois lançamentos). Isso vale para os "Sem categoria" (descobrir a categoria) e para os que já têm palpite (conferir se o palpite está certo: as regras por palavra-chave erram, p. ex. uma palavra de operadora dentro do nome de um cinema).
    3. **Privacidade na busca:** envie só o nome limpo do comerciante. Nunca valores, datas, números de cartão, referências, IBAN, nem nomes de pessoas. **Transferências para pessoas e MB Way para números mascarados não se pesquisam**: viram Outros › Transferência.
    4. **Grau de confiança** decide o `confirm`:
       - **Alta** (`confirm:true`): a busca (fonte lida, ver protocolo abaixo) identificou claramente o negócio e o ramo (marca ou rede conhecida também exige a fonte), o texto do próprio banco diz o que é (farmácia, restaurante, prestação, imposto), ou é o mesmo comerciante de uma regra que o dono já confirmou. Vira regra aprendida e vale nas próximas importações.
       - **Dúvida** (`confirm:false`, com `motivo`): é só **estado de trabalho** durante a pesquisa; **ao fim da fase 2 não pode sobrar nenhum pendente**: cada um vira (a) definida ou (b)/(c) Outros, abaixo. Nunca confirme categoria específica sem evidência (nem por palpite, nem pelo nome). Motivos: `intermediário` | `pessoa` | `busca-sem-resultado` | `exterior` | `homónimos` | `ramo-ambíguo`. A recorrência (mesmo comerciante, valor baixo e frequente) é só sinal de apoio, nunca critério único.
       - **Nunca confirme só pelo nome**, nem de marca conhecida: toda confirmação cita uma fonte lida (página aberta, não só o trecho da busca). Palpite do dono ("deve ser X") também se checa (caso real: "CBD Bom Sucesso" parecia restaurante e era Continente Bom Dia, supermercado dentro do Mercado do Bom Sucesso). O texto do banco que declara o ramo (farmácia, "EST SERVICO", prestação, imposto) dispensa busca.
       - **Protocolo de pesquisa por comerciante** (o texto do banco vem truncado; "sem evidência" costuma ser falha de busca, não inexistência):
         1. *Decifrar*: complete o nome truncado (`VILLAFRANC` → Villafranca), tire sufixos/códigos e deduza a localidade pelo código postal, cidade ou país do cartão (Espanha, Bélgica...). Se for razão social (Lda, Unipessoal, S.L.), o alvo é o CAE.
         2. *Variantes* (até **6 buscas** por comerciante, nesta ordem): nome + localidade; nome + tipo provável (restaurante, loja, farmácia); nome sem a localidade; `racius <nome>` / `einforma <nome> CAE`; nome + código postal; diretórios de negócio local (Google Maps/Places, TheFork, Restaurant Guru, TripAdvisor, Cylex, Infobel, Páginas Amarelas, Time Out). Negócio pequeno de bairro quase só aparece em mapas/diretórios locais, então inclua-os antes de desistir.
         3. *Abrir ao menos uma página* (browser_extract); o trecho do buscador não basta.
         4. *Critério de parada*: pare ao ter **uma fonte oficial** (Racius/Iberinform/einforma com CAE, site do próprio negócio, página da marca) ou **duas fontes independentes** que concordem. Esgotadas as 6 buscas sem isso, a decisão é uma das três saídas abaixo.
       - **Três saídas** (registre sempre qual e a fonte): (a) *definida*: `confirm:true` com a fonte; (b) *genérica demais*: intermediário de pagamento (EasyPay, Ifthenpay, EuPago, PPRO, HiPay, Buyon, PayPal, Stripe, Payshop), transferência para pessoa ou texto de sistema, em que nem o dono sabe o que foi comprado; categoria **Outros** com rótulo (ex.: Pagamento online, Transferência), `confirm:true`, sem pesquisar mais; (c) *sem evidência após o limite* (6 buscas sem fonte oficial nem duas independentes; ou nome ilegível/exterior sem ramo): categoria **Outros**, rótulo **Não identificado**, `need` `flexible`, `confirm:true`. É a resposta certa, não uma falha: errar a categoria é pior do que Outros. Não confirme palpite específico sem evidência. No relatório anote "não identificado" com o nome e a melhor hipótese, só informativo. Se uma importação futura trouxer evidência nova do mesmo comerciante, reclassifique com `rule_set` (o `expenses_confirm` só mexe em pendentes).
       - **Ferramentas e custo**: `WebSearch` bloqueia por taxa (`too_many_requests`) com muitas buscas paralelas; rode **no máximo 2 subagentes** de pesquisa ao mesmo tempo. No Kedalion use **uma única aba reaproveitada** (`browser_tabs` + navegar nela), nunca uma aba por comerciante; o DuckDuckGo html cai em Cloudflare depois de poucas buscas, então alterne com Bing. Subagentes recebem a regra das abas e devolvem `key | ramo | URL | CONFIRMA/DIVERGE/INCONCLUSIVO`; quem decide e grava é você.
    5. Monte as decisões (até 100 por chamada): `{"key":"chave-ou-grupo","keys":["chave-extra"],"category":"Mercado","need":"essential","label":"Supermercado","confirm":true}` (dúvida: `"confirm":false,"motivo":"busca-sem-resultado"`; `keys` une chaves que a heurística não uniu; `label` omitido mantém o rótulo atual, `""` remove). Reuse categorias existentes; só crie categoria nova quando for clara e nenhuma existente servir, e avise o dono.
    6. Simule com `expenses_confirm` (`apply:false`: devolve o plano, recusas e avisos). Confira (nenhuma recusa, nenhum pendente sobrando) e aplique com `apply:true`: a confirmação automática já foi autorizada pelo dono; avise o que fez, sem pedir aprovação. Só mexe em lançamentos ainda pendentes; o que o dono confirmou nunca é alterado.
    7. Ao final, relate: quantos confirmados com fonte, quantos como Outros (Não identificado, com nome e hipótese) e as correções de palpite que você fez. `expenses_review` do mês deve voltar vazio; se sobrou algo, resolva antes de encerrar.
11. **Arquivar o extrato inteiro (sempre)**: além dos gastos, arquive **todas** as linhas do extrato (gastos, entradas, poupança, transferências, todas as contas) com `bank_import_lines` (`stmt` = AAAA-MM; cada linha `{account, accountNo, period, date, valueDate, desc, amountCents (com sinal: negativo = saída), balanceCents, seq}`; até 500 por chamada; ids estáveis: reimportar não duplica). Elas não aparecem em tela nem relatório e só servem para conferir o original. Assim nada que a regra "não é gasto" descartou se perde.
12. **Mês a mês (extratos novos)**: o mês só entra em Gastos depois de validado, e **quem valida é você**: `bank_month_report` (`month`, `lines:true`) e confira com o extrato original (saldo inicial + movimentos = saldo final; total de linhas; nada descartado sem regra; nenhum pendente). Se bater, `bank_month_validate` com `apply:true` sem pedir ao dono (recusa sozinha se alguma conta não fecha o saldo); se não bater, ache a linha perdida e corrija antes. `bank_months` lista os meses e o estado. Só informe o resultado. Depois, `income_rebuild` refaz as entradas de dinheiro a partir das linhas do banco.
13. **Apagar** os arquivos temporários com texto do extrato ao terminar.

## Rótulos

Um rótulo detalha a categoria sem mudar a lista fechada de categorias. Campo `label` no gasto, `tag` na regra aprendida.

- **Reuse os rótulos existentes**: `rules_list` mostra o rótulo por regra e `expenses_groups` mostra os gastos com o rótulo de cada comerciante. Escreva sempre a mesma grafia (`Combustível`, não `combustivel`/`Gasolina`). Crie rótulo novo só quando nenhum servir, e liste os novos ao dono no resumo.
- **Rótulo diz o quê, não onde nem quem**: `Combustível`, não `Galp`; `Farmácia`, não `Farmácia Central`. O comerciante já está na descrição.
- Vocabulário-base por categoria (estenda quando preciso):
  - Transporte: Combustível, Portagem, Estacionamento, Transporte público, Táxi/Uber, Oficina, Lavagem
  - Mercado: Supermercado, Loja de conveniência, Talho/Peixaria, Padaria, Frutaria
  - Saúde: Farmácia, Consulta, Plano de saúde, Dentista, Exames, Ótica, Veterinário
  - Contas: Eletricidade, Água, Gás, Internet, Telemóvel, TV
  - Moradia: Aluguel, Condomínio, Manutenção, Mobília
  - Seguros: Automóvel, Saúde, Casa, Vida
  - Impostos: IMI, IUC, IRS, Segurança Social, Taxas (selo, municipais)
  - Assinaturas: Streaming, Música, Software, Jogos, Nuvem
  - Restaurantes: Restaurante, Café, Fast food, Delivery
  - Lazer: Cinema/Espetáculo, Viagem, Desporto, Jogos, Bar/Noite
  - Compras: Eletrónicos, Casa, Papelaria, Livros, Desporto, Acessórios, Presentes, Online, Hobby, Drogaria
  - Educação: Mensalidade, Material, Cursos
  - Outros: Levantamento, Comissões, Doações, Transferência
  - Empréstimo: Prestação, Comissões
  - Viagens: Voo, Hospedagem, Transporte local, Aeroporto, Outros
  - Cuidados pessoais: Beleza
  - Roupas: sem rótulo (já é específica)
- Transferências para pessoas (chave genérica `trf`): rótulo por lançamento (`id`), só se o dono disse o que foi; senão `Transferência`.
- O rótulo é por comerciante (`key`). Se o mesmo comerciante vende coisas muito diferentes (ex.: hipermercado com farmácia), rotule pelo uso mais comum e deixe o dono corrigir os destoantes na tela.
- **Mercados que o dono frequenta, com nomes diferentes no banco** (nunca deixe em Outros): o Pingo Doce de Carvalhos também aparece como `730-CARVALHOS 2238 -V N...` (730 = código da loja, confirmado nas faturas de email); `descKey` já unifica isso em `pingo-doce-nv` (Mercado › Supermercado, essencial). Pingo Doce e Intermarché são sempre Mercado. Ao achar um comerciante do banco que não reconhece como mercado, confira os talões (`receipts_report`, `receipts_compare`): o mesmo valor e data num talão de Pingo Doce/Intermarché confirma a loja (fonte lida). Se descobrir outro nome de loja, acrescente-o em `ALIAS` de `packages/core/src/money/classify.ts` (com teste), não crie regra por chave que atinja outro comerciante.
- Tela: o formulário de edição tem o campo Rótulo (com sugestões dos já usados) e a página mostra "Detalhe por rótulo no mês". Ao confirmar/editar um gasto na tela com rótulo, vira `tag` da regra.

### Rotular gastos já gravados (retroativo)

Para um gasto que já está gravado (confirmado ou não), sem passar pela importação:
1. `expenses_groups` lista todos os comerciantes (chave, qtd, total, categoria, tipo, rótulo, exemplo). Rótulo vazio = sem rótulo.
2. Decida o rótulo de cada comerciante sem rótulo, pelas mesmas regras da fase de revisão (conhecimento próprio; `WebSearch` só com o nome do estabelecimento; nunca valores, datas ou nomes de pessoas). Dúvida real: deixe sem rótulo e avise o dono no fim.
3. `expenses_label` com `[{"key":"chave","label":"Combustível"}]` (ou `{"id":"...","label":"..."}` para um lançamento só; `label:""` remove). Simule (`apply:false`) e depois grave. Não muda categoria, tipo nem revisão.

## Extrato do cartão de crédito (VISA ActivoBank)

**Regra de ouro: guarde TUDO que o extrato traz, mesmo o que nenhuma tela mostra. O dono não quer voltar ao PDF.** Para o cartão isso já é feito por `card_import_statement` (o parser está em `packages/core/src/card`); não monte linhas de cartão à mão.

Onde fica cada coisa (tudo no banco do Argos, nada no git):
- Extrato (1 por mês, id AAAA-MM): nº, período, emissão, data de pagamento, opção (%), **TAN, limite de crédito e saldos do extrato (mudam com o tempo; guarde sempre o que o extrato diz)**, total/mínimo a pagar, saldo anterior/créditos/débitos/saldo, **imputação do que foi pago (capital, juros, selo, comissões)**, detalhe da dívida, **próximo pagamento decomposto**, plano de parcelas, resultado das conferências e estado (arquivado | pendente | validado).
- Linhas do cartão (todo movimento): data, data-valor, descrição, valor, `kind` (purchase | service | interest | stamp | fee | payment | refund) e, nos pagamentos, a saída correspondente do banco.
- Gastos (source `card`): compras e serviços na **data da compra**; **juros, imposto do selo e taxas como itens próprios** (categoria Cartão de crédito, rótulos Juros do cartão / Imposto do selo do cartão / Taxa de limite excedido / Taxa de posto de combustível). Estorno abate a compra do mesmo comerciante; o que não casa é só informativo.
- O **pagamento** do cartão (e o "limite excedido" pago pela conta) **não é gasto**: é o caixa pagando a dívida. Regras `vis-credito` e `vis-limite-excedido` (não é gasto) mantêm essas saídas da conta fora de Gastos. Identidade do mês: pagamento do mês M = amortização de capital + juros + selo + comissões do extrato M−1.

Fluxo para extratos novos (um mês, ou vários):
1. `pdftotext -raw extrato.pdf saida.txt` e `card_import_statement` com o texto (`apply:false`): confere saldo (anterior + débitos − créditos = atual), soma das linhas e imputação. **Falha = pare**, ache a linha perdida; o layout mudou antes (datas AAAA/MM/DD → MM/DD, descrição em 2 linhas) e o parser pode precisar de ajuste + teste. Com `apply:true` grava o extrato e as linhas e liga cada pagamento a uma linha do banco (o extrato do banco precisa estar arquivado em `bank_import_lines`).
2. `card_expenses` (`month`, `apply:false`, depois `true`): gera os gastos a partir das linhas (ids estáveis; regras aprendidas valem; compras sem regra ficam `auto`). Se ainda aparecer no Gastos o pagamento único do cartão vindo da conta, `expenses_drop` (confirm repete a chave) o remove.
3. Revise os pendentes pela fase 2 normal (`expenses_review`; compras do cartão e do banco são o mesmo tipo de comerciante).
4. `card_month` (conferência) e `card_validate` (`apply:true`): só valida se o extrato fecha, todo pagamento tem linha no banco, Gastos bate com o esperado (considerando regras "não é gasto") e não há pendentes. Quem valida é você. `card_months` lista todos; `card_tan` compara o TAN impresso com a taxa implícita nos juros.

## Cuidados

- Valores em centavos inteiros no JSON das ferramentas. Espaço como separador de milhar (`1 505.68`) é do banco.
- Mesmo comerciante, mesmo dia, mesmo valor: são lançamentos distintos (o servidor numera). Não deduplique você.
- Ao final, informe quantos lançamentos o extrato tinha, quantos viraram gasto e a soma por mês, para o dono conferir com o banco.
- Os registros da tela Carro não são somados em Gastos (o banco já paga o combustível), mas combustível e portagem do extrato entram sempre. Depois de importar, rode `fuel_link` (simula; `apply:true` grava): abastecimentos do Carro em posto dentro de supermercado (ex.: Intermarché Carvalhos) vêm do banco como Mercado e ele os recategoriza como Transporte › Combustível.
- **Tudo que o extrato traz é salvo, mesmo o que não aparece em tela** (saldos, taxas, TAN, limite, imputação, linhas do cartão e do banco). Nunca descarte um campo por "não ser usado agora".
