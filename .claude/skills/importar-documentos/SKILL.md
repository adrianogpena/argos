---
name: importar-documentos
description: Importa para o Argos v2 os talões do mercado (Pingo Doce, Intermarché, Lidl, Continente), os laudos de exames de saúde e o CSV da Via Verde, pelas ferramentas MCP `receipts_*`, `health_*` e `tolls_import`. Use quando o dono pedir para importar, ler, atualizar ou comparar faturas/talões do mercado, exames de laboratório ou portagens da Via Verde. Extrato do banco e do cartão ficam na skill `importar-extrato`.
---

# Importar documentos (talões, exames, Via Verde)

Regras de todas as importações: o repositório é público, então **nada do documento (nem trecho, valor, nome, NIF) vai para o git**, para esta skill, para testes ou para mensagem de commit; arquivos temporários ficam no scratchpad e são apagados ao fim. **Nunca peça, escreva nem registre o token.** Toda ferramenta que grava tem `apply`: `false` (padrão) só simula; `true` grava (só com o Argos em modo `live`; `status` mostra o modo). Simule, confira, depois grave. Se uma gravação falhar com 500, não repita em laço: avise o dono.

## Talões do mercado

1. **Obter os PDFs.** Pingo Doce (`facturaelectronica@pingodoce.pt`) e Intermarché (`no-reply@eticket.intermarche.com`): busque no Gmail e baixe os anexos com `download_gmail_attachment`. Continente: PDFs de uma pasta que o dono indicar. Lidl: só existe no app Lidl Plus (a API recusa clientes de fora; não contornar). O dono conecta o celular Android por USB e você dirige o app por ADB, como uso normal da conta dele: Conta > Talões digitais > filtro de data > talão > "Mais ações" > "Descarregar fatura eletrónica" (gera `AAAA.MM.DD_<id>.pdf` em `/sdcard/Download`), depois `adb pull` e apague os PDFs do celular. Talões com mais de 2 anos não baixam; para esses, capture a tela, leia com visão e transcreva em texto no formato do `pdftotext -raw`, conferindo cada Total com a lista do app. Os menus mudam de posição entre execuções: ache o texto na tela e confira a contagem de linhas contra os PDFs.
2. **Extrair o texto**: `pdftotext -layout arquivo.pdf saida.txt` (ou transcrição, `source:"transcript"`). PDF sem texto (só imagem) não dá para ler: fica de fora.
3. `receipts_import` (até 20 por chamada; `items:[{text, source, file}]`). A simulação devolve, por talão, loja, total, se a soma dos itens fecha com o total pago e o vínculo proposto com o gasto (mesmo valor, 0 a 5 dias). **Só grave talão cuja soma fecha.** Talões já gravados não mudam. Compras no débito só aparecem no extrato dias depois: talões sem gasto ficam sem vínculo até o extrato entrar; rode `reconcile_run` (`profile:"receipt"`) depois.
4. **Gastos não é alterado**: os talões só detalham o lançamento genérico do mercado.
5. Tipo das linhas (essencial/flexível): essencial = comida básica, higiene/limpeza, comida de bicho; flexível = doces, snacks, refrigerantes, sumos, pastelaria/salgados, pizzas e refeições prontas, refeições na loja, jogos e brinquedos. Ajuste em massa com `receipts_set_need` (`category`, `need`, `match` opcional).
6. Consulta: `receipts_report` (lojas, meses, categorias), `receipts_compare` (talões × faturas fiscais por mês), `receipts_lines` (linhas de um mês, filtro por categoria, paginado). Faturas por QR e e-fatura se vinculam a gastos com `reconcile_run` (`profile` `qr` ou `efatura`).

## Exames de saúde

1. Leia o laudo (PDF por `pdftotext -raw`, ou imagem com visão). `health_list` mostra os membros da família e o que já existe; **o membro precisa existir**.
2. Monte `{member, exam:{date, issued, lab, place, episode, notes}, results:[{test, value|text, cmp, unit, low, high, highExcl, refText, flag}]}`. Use número em `value` quando o resultado for numérico e `text` quando for texto ("Negativo"); copie a unidade e a referência como o laudo traz; `cmp` é o sinal de "<" ou ">" quando o laudo usa. Resultado inválido aborta o laudo inteiro.
3. `health_import_exam` com `apply:false`, confira a contagem e o nome dos testes, depois `apply:true`. Repetidos são ignorados (ids derivados), então reimportar é seguro.

## Via Verde (portagens)

1. O dono exporta o CSV da Via Verde (Windows-1252/latin1): decodifique para texto antes de enviar.
2. `tolls_import` com `csv` (até 500 passagens por chamada; divida o arquivo se passar) e `apply:false`; confira a contagem; depois `apply:true`. Passagens repetidas são ignoradas.
3. As portagens ficam no Carro e não somam em Gastos; o gasto no banco (extrato) continua sendo a fonte do gasto.
