# Testes

Detalhe movido do `CLAUDE.md`. Vale a mesma regra número um: nenhum dado pessoal real aqui.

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

