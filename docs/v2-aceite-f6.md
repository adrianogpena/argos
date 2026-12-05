# Argos v2: aceite da F6 (Faturas)

Cada linha de §2.7 do plano aponta para o código e para o teste que a cobre. Dados dos testes são fictícios (NIF `500000000`, "Mercado Exemplo", QR gerado só para o teste em `e2e/fixtures/qr-fiscal.png`).

## Comandos de verificação

Os mesmos do aceite da F5 (`docs/v2-aceite-f5.md`): `npm run typecheck`, `npm run lint`, `npm run coverage`, `npm run parity`, `npm run web:build`, `E2E_CHANNEL=msedge npm run e2e`.

Resultado desta fase: typecheck limpo; biome sem erros (os 13 avisos já existiam: `argos.css`, `home-report.test.ts`, `fields.test.ts`); 511 testes (68 arquivos) e cobertura acima dos mínimos (linhas 89,6%); parity 99 testes verdes; rota `Faturas` com 16,5 KB gz (limite 40); e2e 13 testes (6 novos, de Faturas).

## O que já existia e o que a F6 acrescentou

| Camada | Já existia (F1 a F4) | Acrescentado na F6 |
|---|---|---|
| core | `parseQr`, `linkQr`, `findReceipt`, parsers do talão, `parseOcrItems`/`checkItems`/`editItem`/`ocrRecords`, `matchInvoices`, `linkCoverflex`, `priceVolume` | nada (só uso) |
| API | `POST /api/fiscal-docs` (genérico), `DELETE`, `POST …/items`, `GET /api/fiscal-docs`, `GET /api/receipts`, `PUT/DELETE /api/merchants` e `/api/people`, relatórios básicos | `POST /api/fiscal-docs/qr` (o servidor lê o QR, confere, grava, liga ao gasto); `PUT …/items` (refaz); `GET /api/fiscal-docs` com gasto ligado e itens; `DELETE` apaga os itens lidos por OCR; soma aceita 1 centavo de diferença como no v1; `receipts` report com tipo (essencial/flexível) e talões sem gasto; `GET /api/reports/receipts/price-volume` |
| MCP | `receipts_import`, `receipts_lines`, `receipts_set_need`, `receipts_report`, `receipts_compare`, `reconcile_run` (receipt, qr, efatura) | `expenses_review` mostra o NIF do documento ligado (F-21) |
| Web | rota `/faturas` era "Em breve" | `Faturas.svelte` (abas Faturas e Mercado), `faturas/Lista`, `faturas/Itens`, `faturas/Mercado`, `MoneyNav` (Resumo/Cartão/Faturas nas três telas), `lib/scan.ts`, `lib/ocr.ts`, `lib/faturas*.ts` |

## Faturas (§2.7)

| Linha | Onde | Teste |
|---|---|---|
| F-01 | `components/MoneyNav.svelte` em Gastos, Cartão e Faturas | `e2e/faturas.spec.ts` (espelho) |
| F-02 | `Lista.svelte`, `lib/scan.ts` (BarcodeDetector, jsQR sob demanda em `/ocr/jsqr.js`, foto reduzida a 1600 px) | `web/test/scan.test.ts`, `e2e/faturas.spec.ts` (câmera falsa e foto) |
| F-03 | `createDedupe` (mesmo QR por 4 s), HUD, vibração; recusa de repetida no servidor | `web/test/faturas.test.ts`, `web/test/scan.test.ts`, `api/test/fatura-qr.test.ts`, `e2e` (foto repetida) |
| F-04 | `POST /api/fiscal-docs/qr` (409 `has_receipt`, usa o mesmo critério de `findReceipt`) | `api/test/fatura-qr.test.ts`, `core/test/documents/qr-invoice.test.ts` |
| F-05 | `Lista.svelte` (salva na hora, fecha a câmera, "Última lida", Desfazer, Ler itens); ligação ao gasto no servidor (`links`, perfil `qr`) | `web/test/faturas.test.ts`, `api/test/fatura-qr.test.ts`, `e2e` |
| F-06 | `parseQr` → `check_result`; selo "valores do QR não fecham" | `core/test/documents/qr-invoice.test.ts`, `api/test/fatura-qr.test.ts`, `e2e` (espelho) |
| F-07 | diálogos de comerciante (nome ≤ 40, categoria, palpite) e comprador, botões para editar | `web/test/faturas.test.ts`, `e2e` (comerciante) |
| F-08 | lista do mês, tiles, vazio, "palpite: categoria" sem gasto ligado. **Religação**: no v1 acontecia ao abrir a página; no v2 é do servidor, na hora de salvar e pelo MCP `reconcile_run` (perfil `qr`) para as antigas | `e2e` (espelho), `api/test/fatura-qr.test.ts` (link), `api/test/fatura-writes.test.ts` (`reconcile_run`) |
| F-09 | `DELETE /api/fiscal-docs/:id` apaga itens lidos por OCR e vínculos (talão de PDF só perde o vínculo); confirmação na tela | `api/test/fatura-qr.test.ts`, `api/test/fatura-writes.test.ts`, `e2e` (apagar) |
| F-10 | `Itens.svelte`, `lib/ocr.ts` (Tesseract local em `/ocr/`, canvas 2200 px, progresso) | `web/test/scan.test.ts`, `web/test/faturas.test.ts` (decisão 7), `e2e` |
| F-11 | `parseOcrItems`/`checkItems`/`editItem` no core; linhas suspeitas em vermelho, editar, remover, "+ Linha"; só salva se a soma fechar | `core/test/documents/qr-ocr.test.ts`, `web/test/faturas-itens.test.ts`, `e2e` |
| F-12 | `PUT /api/fiscal-docs/:id/items` (transação: apaga o talão anterior e grava `receipts` + `receipt_lines`, `source: 'qr-ocr'`) | `api/test/fatura-qr.test.ts`, `api/test/fatura-writes.test.ts` |
| F-13 | `core/src/documents/receipt-parsers.ts` | `core/test/documents/receipt.test.ts`, `core/parity/documents.test.ts` |
| F-14 | `categorize`, `NEED_OF`, `productKey`; `receipts_set_need` (`auto:false` vence a reimportação) | `core/test/documents/receipt.test.ts`, `api/test/fatura-writes.test.ts` |
| F-15 | soma dos itens × total pago (`receipts_import`, `PUT …/items`) | `core/test/documents/receipt.test.ts`, `api/test/fatura-writes.test.ts` |
| F-16 | motor `reconcile`, perfil `receipt` (`reconcile_run`) | `core/test/documents/receipt.test.ts`, `api/test/fatura-writes.test.ts` |
| F-17 | tela nova opcional `/faturas/mercado` (Q11): pago, essencial/flexível/sem tipo, categorias, lojas, talões sem gasto, preço × quantidade contra o mês anterior; MCP `receipts_report`, `receipts_lines`, `receipts_set_need` | `web/test/faturas-itens.test.ts` (Mercado), `api/test/fatura-qr.test.ts` (relatório e preço × volume), `e2e` |
| F-18 | fora do app (Gmail, Lidl por ADB, Continente em PDF); `docs/faturas.md` e as skills seguem valendo | sem código; ver decisão 8 |
| F-19 | dados migrados em `fiscal_docs`; `matchInvoices` e perfil `efatura` do motor; aparecem na lista com o selo "e-fatura" | `core/test/documents/efatura.test.ts`, `core/parity/documents.test.ts`, `e2e` (filtro e-fatura) |
| F-20 | `linkCoverflex` no core; sem tela e sem ferramenta (Q10) | `core/test/documents/coverflex.test.ts` |
| F-21 | `expenses_review` devolve `doc` por gasto e `nifs` por grupo | `api/test/fatura-writes.test.ts` |

## Decisões de produto (§2.10) tocadas por Faturas

| # | Decisão | Teste |
|---|---|---|
| 7 | Foto do talão nunca sai do aparelho | `web/test/faturas.test.ts` (OCR sem `fetch`, só caminhos `/ocr/`, imagem só para o leitor local, código sem `fetch`/XHR/beacon, corpo do `PUT` só com `items`); `e2e/faturas.spec.ts` (todas as requisições na própria origem; único envio: `PUT …/items` com JSON pequeno, sem `data:image`) |
| 8 | Lidl só pelo app, sem contornar a API | `web/test/faturas.test.ts` (nenhum código de `web`, `api`, `cli`, `migrate`, `core`, `worker` contém endereço da Lidl; só o parser do PDF) |
| 9 | Uma fatura QR por vez (a câmera fecha) | `web/test/faturas.test.ts` (câmera parada uma vez após salvar), `e2e` (`__cam`: 1 abertura, 1 parada, não reabre) |
| 10 | Faturas não alteram Gastos, só detalham | `api/test/fatura-qr.test.ts` (tabela `expenses` idêntica antes e depois do QR e dos itens), `web/test/faturas.test.ts` (as escritas só tocam `/api/fiscal-docs`, `/api/merchants`, `/api/people`), `e2e` (nenhuma escrita em `/api/expenses`, `/api/income`, `/api/rules`) |

Modo espelho: sem câmera, sem foto, sem botões de escrita (`e2e` espelho); o servidor responde 409 `mirror_readonly` (`api/test/fatura-qr.test.ts`).

## Não automatizável (o dono faz no aparelho)

- Câmera traseira, `BarcodeDetector` e jsQR reais (o e2e usa `getUserMedia` falso com uma imagem de teste).
- OCR em papel térmico: taxa de acerto e tempo na 1ª vez (o leitor baixa ~9 MB; fica em cache). O e2e troca o Tesseract por um falso.
- Vibração, instalação do PWA, QR lido sem rede (a fatura vai para a fila e sobe quando a rede volta; nesse caso ela só aparece na lista depois do envio).
- Parear contra o Worker de ensaio e usar Faturas em modo espelho por alguns dias.

## Observações

- `/ocr/*` (Tesseract e `jsqr.js`) são os mesmos arquivos do v1, copiados para `packages/web/public/ocr/` e fora do precache do service worker (o SW já os guarda em cache na 1ª leitura).
- O `Sheet` ganhou `id` único no título (dois diálogos no DOM davam o nome errado ao segundo).
- `MCP`: o `compare A B` do v1 (preço × quantidade) existe no core e na API/tela, mas não virou ferramenta MCP; `receipts_compare` do v2 compara talões com faturas fiscais por mês.
