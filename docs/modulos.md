# Módulos do Argos

Vale a mesma regra número um: nenhum dado pessoal real aqui.

Painel pessoal (PWA em Svelte 5, `packages/web`) sobre o Worker `argos-api` e o banco D1. Cada módulo é uma rota em `packages/web/src/routes/`, com a lógica pura em `packages/core/src/<área>/` e o teste em `packages/core/test/<área>/`.

| Módulo | Rota (web) | Área do core | Detalhe |
|---|---|---|---|
| Início (resumo do mês, lembretes do carro, próximo ônibus) | `Home.svelte` | `home` | |
| Transporte (ônibus STCP/UNIR e Metro) | `Transporte.svelte`, `transporte/` | `transport` | `docs/transporte.md` |
| Carro (km, abastecimento, consumo, manutenção, lembretes, portagens, preço do gasóleo) | `Carro.svelte`, `carro/` | `car` | `docs/carro.md` |
| Gastos (mensal e por categoria; só mostra e edita; o extrato entra pelo Claude, skill `importar-extrato`) | `Gastos.svelte`, `gastos/` | `money` | `docs/gastos.md` |
| Cartão (previsão das parcelas, data de quitação, plano) | `Cartao.svelte`, `cartao/` | `card` | `docs/gastos.md` |
| Saúde (peso, altura, exames de laboratório) | `Saude.svelte`, `saude/` | `health` | `docs/historico/aceite-f7.md` |
| Faturas (QR fiscal, itens do talão por OCR local, aba Mercado) | `Faturas.svelte`, `faturas/` | `documents` | `docs/faturas.md`, `docs/historico/aceite-f6.md` |
| Leitura (mangá, manhwa, manhua e novels; só no banco, sem tela; o Claude lê pelas MCP `reading_list` e `reading_detail`; o MangaUpdates complementa via `reading_mu_sync`, `reading_link` e o Cron) | – | `reading` | `docs/leitura.md` |
| Aparelhos e pareamento | `Devices.svelte`, `Pair.svelte` | `base` | `CLAUDE.md` |

Nome: **Argos** (o gigante de cem olhos).
