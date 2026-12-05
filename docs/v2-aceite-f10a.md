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

## Não feito (fica para antes da F10b)
- `export-legacy --since` (reversão, §8.4): precisa do mapeamento inverso v2 → v1 de cada coleção; ainda não existe.
- Jobs do Cron no ensaio: `crons = []` no ambiente; só os testes os exercitam.
- Cópia do backup do v1 no R2 e `READ_ONLY=1` no Worker `vault` do v1: só na virada.
- 14 dias de parity verde (§8.4): só há relatórios de 2026-12-04 e 2026-12-05; falta rodar `parity` todo dia.

## Verificação
`npm run typecheck`, `lint`, `test` (622), `parity` (99), `web:build` e `E2E_CHANNEL=msedge npm run e2e` (31): verdes.
