# Módulos do Argos (tabela completa)

Detalhe movido do `CLAUDE.md`. Vale a mesma regra número um: nenhum dado pessoal real aqui.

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

