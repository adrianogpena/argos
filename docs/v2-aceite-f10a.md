# Argos v2: ensaio de migração (F10a), 2026-12-05

Banco `argos-ensaio` (Worker `argos-api-ensaio`, versão a9e4ae7d). Nenhum dado é copiado para este arquivo.

## O que foi feito
1. Migrações 0005 e 0006 aplicadas no ensaio; bucket `argos-backup-ensaio` criado; `wrangler deploy --env ensaio`.
2. Banco esvaziado (todas as tabelas, menos `devices`, `pairing_codes`, `auth_failures` e `app_meta`) e recarregado do zero com `argos-migrate sync --apply` em 2 grupos (a estimativa total passa do limite de 60 000 por comando).

| Grupo | Gravações estimadas | Tempo |
|---|---|---|
| pequenas (22 coleções, incl. `receipts` e `receipt-lines`) | 27 264 | 8,6 s |
| grandes (`bank-lines`, `expenses`, `efatura`) | 52 148 | 11,3 s |
| Total | 79 412 | ≈ 20 s |

Cota: 79 412 de 100 000 gravações/dia do D1 (por conta, não por banco). A virada real tem que ser num dia sem outro uso, depois de 00:00 UTC (§8.4). Um segundo `sync` logo depois: 0 lotes, 0 gravações.
3. `parity`, `sums` (257 comparações) e `fields`: VERDE, 0 divergentes.
4. `app_meta.mode='live'` no ensaio; `GET /api/status` mostra `mode: live`; `PUT /api/prefs/card.plan` gravou e leu de volta (em espelho daria 409).
5. `argos-migrate backup-v1`: grava `~/.argos/v2/backups/v1-AAAA-MM-DD.json` + `.sha256` (5,3 MB), com o SHA-256 conferido relendo o arquivo.

## Reversão: `argos-migrate export-legacy [--apply]` (feito)
- `packages/migrate/src/legacy.ts`: inversa de todas as 24 coleções (`toLegacy`) e `planLegacy`, que compara o v2 convertido de volta com o `/v1/export` pela **assinatura direta** (`forward(inversa) == forward(v1)`, sem `rev`/datas). Só entra no lote o que o v2 criou, mudou ou apagou; o upsert parte do registro v1 original, então campos que o v2 não guarda (`sit`, `nItems`, `proxy`…) sobrevivem. Convenção do v1: o vínculo mora no documento (`expenseId`); o gasto só leva `receiptId`/`qrId` se já levava. QR × e-fatura de mesmo id comparam-se como par já fundido (se o par mudou, os dois registros são regravados).
- Sem `--apply` é só simulação. `--apply` faz `POST /v1/c/:col` (lotes de 500) e `DELETE /v1/c/:col/:id`; precisa de `READ_ONLY=0` no v1 (com o v1 congelado dá 423).
- Não revertem: prefs sem coleção v1 (`card.plan`, `car.vehicle`, `ui.*`), categorias novas, `files`, `notices`, auditoria.
- Testes: `packages/migrate/test/legacy.test.ts` (ida e volta de todas as amostras = 0 diferenças; edição, criação, remoção e vínculo detectados).
- Dados reais: ensaio × v1 = **0 diferenças em 14 070 registros**; após editar 3 linhas no ensaio o dry-run mostrou exatamente 3 (1 upsert em `income`, 1 em `car-service`, 1 remoção em `qr-people`); as 3 foram desfeitas e parity/sums voltaram a VERDE. Nada foi aplicado no v1.

## Não feito (fica para antes da F10b)
- Testar `export-legacy --apply` de ponta a ponta: exigiria gravar no v1 de produção; ensaiar contra uma cópia do v1 ou na própria virada (com backup e `READ_ONLY=0`).
- Jobs do Cron no ensaio: `crons = []`; só os testes os exercitam.
- Cópia do backup do v1 no R2 e `READ_ONLY=1` no Worker `vault` do v1: só na virada.
- 14 dias de parity verde (§8.4): só há relatórios de 2026-12-04 e 2026-12-05; falta rodar `parity` todo dia.
- Risco: `GET /v1/export` do v1 devolveu erro Cloudflare 1102 (limite de CPU do Worker) de forma intermitente a partir de 23:15 UTC de 2026-12-05, depois de funcionar muitas vezes no dia. `sync`, `parity`, `backup-v1` e `export-legacy` dependem dele; planejar retentativas, e na virada fazer o backup do v1 antes de qualquer coisa.

## Verificação
`npm run typecheck`, `lint`, `parity` e os testes de `migrate`+`core` (296): verdes depois do `export-legacy`; a suíte inteira (622) e o e2e (31) estavam verdes antes dele (só mudou `packages/migrate`).
