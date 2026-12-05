# Argos v2: aceite da F5 (Gastos e Cartão) e das fases anteriores

Cada linha de §2.4/§2.5/§2.8 do plano aponta para o código e para o teste que a cobre. Dados dos testes são fictícios.

## Comandos de verificação

| O quê | Comando |
|---|---|
| Tipos (core, db, migrate, api, cli, worker, web) | `npm run typecheck` |
| Lint | `npm run lint` |
| Testes + cobertura mínima (core 90, api 80, migrate 85, web 60) | `npm run coverage` |
| Paridade v1 × core | `npm run parity` |
| Orçamento de tamanho do PWA | `npm run web:build` |
| e2e (viewport 412×915; local: `E2E_CHANNEL=msedge`) | `npm run e2e` |

## Gastos (§2.4)

| Linhas | Onde | Teste |
|---|---|---|
| G-01, G-02 | `web/src/routes/Gastos.svelte`, `Pair.svelte` | `e2e/pareamento.spec.ts`, `web/test/offline.test.ts` |
| G-03 a G-11 | `api/src/reports.ts` → `Visao.svelte`, `Detalhes.svelte` | `core/test/money/expenses-report.test.ts`, `api/test/money.test.ts`, `web/test/gastos.test.ts` |
| G-12 | `Visao.svelte` (receita × gasto), `Lancamentos.svelte` (entradas, skip) | `api/test/expense-writes.test.ts` (renda), `web/test/lancamentos.test.ts` |
| G-13 a G-15 | `Lancamentos.svelte`, `lib/gastos-write.ts` | `web/test/gastos-write.test.ts`, `web/test/lancamentos.test.ts`, `e2e/gastos.spec.ts`, `api/test/expense-writes.test.ts` |
| G-16 | `core` `forecast(future)`, `Visao.svelte` | `core/test/money/expenses-report.test.ts` (mês futuro), `web/test/gastos.test.ts` (só previsão) |
| G-17 | `core/src/documents` (fuel-link) | `core/test/documents/fuel-link.test.ts` |
| G-18 a G-20, G-22 | `core/src/money` | `core/test/money/*`, `core/parity` |
| G-21 | `api/src/tools.ts` (`bank_month_*`) | `api/test/mcp.test.ts`, `api/test/expense-writes.test.ts` (validar mês) |
| G-23 | `web/src/lib/backup.ts`, `About.svelte` (só admin) | `web/test/backup.test.ts` |
| G-24 | MCP (`api/src/tools*.ts`) e CLI | `api/test/mcp.test.ts`, `api/test/money-tools.test.ts` |

## Cartão (§2.5)

| Linhas | Onde | Teste |
|---|---|---|
| K-01 a K-06 | `web/src/routes/cartao/*`, `core/src/card` | `core/test/card/card-forecast.test.ts`, `web/test/cartao.test.ts`, `e2e/cartao.spec.ts` |
| K-07 | `Plano.svelte` + `/api/prefs/card.plan` (rev) | `api/test/crud.test.ts` |
| K-08 | `Plano.svelte` (nota gerada) | `web/test/cartao.test.ts` |
| K-09 a K-11 | `core/src/card` | `core/test/card/card-month.test.ts`, `api/test/money-tools.test.ts` |
| K-12 | MCP/CLI | `api/test/money-tools.test.ts` |

## Shell (§2.8, F4)

| Linhas | Teste |
|---|---|
| P-01 tema | `web/test/theme.test.ts` |
| P-04 fila offline | `web/test/queue.test.ts`, `web/test/offline.test.ts` |
| P-05, P-06 SW e manifest | `e2e/pwa.spec.ts` |
| P-08 segurança do cofre | `api/test/system.test.ts`, `api/test/devices.test.ts` |
| XSS | `web/test/no-html-injection.test.ts`, `web/test/gastos.test.ts` |

## Decisões de produto (§2.10) tocadas por Gastos e Cartão

| # | Decisão | Teste |
|---|---|---|
| 2 | Carro não soma em Gastos | `core/test/documents/fuel-link.test.ts` (fuel-link) |
| 3 | Mês seguinte ao último extrato = só previsão | `core/test/money/expenses-report.test.ts`, `web/test/gastos.test.ts` |
| 4 | Categoria/tipo/rótulo são palpite (`auto`) até confirmar; confirmar grava regra | `api/test/expense-writes.test.ts` (confirm, apply-rule), `e2e/gastos.spec.ts` |
| 5 | Regra `skip` = não é gasto | `core/test/money/classify.test.ts` (regra skip), `api/test/money-tools.test.ts` (preserva skip) |
| 6 | Categoria em lista fechada + "Nova categoria…" | `api/test/expense-writes.test.ts`, `web/test/components.test.ts` |
| 11 | Pagamento do cartão na conta não é gasto; consumo na data da compra | `core/test/card/card-month.test.ts` |
| 12 | Sem "sair e apagar"; revogar = revogar o aparelho | `api/test/devices.test.ts` |

## Não automatizável (o dono faz no aparelho)

- Instalar no Android, alternar tema, conferir fontes (Q9).
- Usar Gastos e Cartão em modo espelho por alguns dias.
- Lighthouse PWA (não foi rodado aqui: depende de baixar o pacote); o e2e `pwa.spec.ts` cobre manifest, ícones e service worker.
