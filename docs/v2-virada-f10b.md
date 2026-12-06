# Argos v2: checklist da virada (F10b)

Baseado no plano §8.4–8.7 e nos tempos medidos no ensaio (`docs/v2-aceite-f10a.md`). A virada só começa com **14 dias seguidos de parity verde** e o OK do dono para a data. Nada aqui foi executado em produção.

## Antes (dias anteriores)
- [x] (dispensado pelo dono) `parity` diária verde há 14 dias (relatórios em `~/.argos/v2/parity/`). O `GET /v1/export` do v1 dá 503/1102 de forma intermitente: tentar com pausa, sem loop.
- [x] `/api/status` de produção mostra `jobs` com `metro-feed`, `diesel-price`, `retention` e `backup` (domingo UTC) sem erro; objeto do backup no R2 conferido.
- [x] Rede UNIR: o scan da Action estoura 30 min (400 de 2600). Scan manual (≈7 min local): `npm run argos -- unir scan --out=data/public/unir/net.json`, commit e `unir push --apply`.
- [x] Dono escolhe a data: dia sem outro uso do D1 e depois de 00:00 UTC (a cota de 100 000 gravações/dia vale para a conta toda; a carga usa ≈79 400).
- [x] Teste de `export-legacy --apply` contra uma cópia descartável do v1 (outro namespace KV / Worker `vault` de ensaio), nunca no v1 de produção.
- [x] Mudança `READ_ONLY=1` no Worker `vault` pronta (PUT/POST/DELETE → 423) com teste em `test/vault.test.mjs`, na branch `v1`.

## Dia da virada (tempos do ensaio: carga ≈20 s)
1. [x] Avisar a janela; o dono não edita no v1.
2. [x] `backup-v1` primeiro (antes de qualquer coisa; conferir SHA-256). Copiar para o R2 ou pasta fora do disco do sistema.
3. [x] `git tag v1-final` e `git branch v1` no último commit do v1 (§8.7). Pausar as implantações automáticas do Pages (ou apontar a produção para `v1`) e abrir o site do v1.
4. [x] Congelar o v1: deploy do Worker `vault` com `READ_ONLY=1`; conferir 423 numa gravação.
5. [x] Bookmark do Time Travel do D1 de produção (anotar).
6. [x] `sync --apply` final (em 2 grupos, ≤ 60 000 gravações por comando) → `parity`, `sums`, `fields` verdes, incluindo o último registro gravado em cada coleção.
7. [x] `app_meta.mode = 'live'` em produção; `GET /api/status` mostra `live`; uma gravação de teste (`PUT /api/prefs/...`) lê de volta.
8. [x] `argos link-receipts --apply` (483 ligações esperadas: 409 pelo gasto, 74 por data+total; 45 sem nota).
9. [x] Apagar o banco `argos-ensaio` e o Worker `argos-api-ensaio`.
10. [ ] Aparelhos: abrir a nova origem, parear (`device code`, válido 10 min), instalar o PWA; `card.plan` redigitado se necessário.
11. [x] Claude: novo `.mcp.json` com o token `mcp`; skills e `CLAUDE.md` atualizados (abaixo).
12. [ ] Conferir à mão: Início, um mês de Gastos contra o v1 (mesmos totais), Cartão, Carro, Saúde, leitura de QR, Transporte.

## Reversão (se o v2 falhar de forma que não se conserta no dia)
1. `READ_ONLY=0` no v1 (deploy do Worker `vault`).
2. `argos-migrate export-legacy` (dry-run; conferir o plano) e depois `--apply`: reescreve no v1 o que o v2 criou, mudou ou apagou. Não reverte: prefs sem coleção v1 (`card.plan`, `car.vehicle`, `ui.*`), categorias novas, `files`, `notices`, auditoria.
3. Aparelhos de volta ao v1; `mode` do v2 de volta a `mirror`.
4. Código: a branch `v1` e a tag `v1-final` têm o v1 inteiro; o Pages volta a servir `v1`.

## Depois
- Período de segurança: 30 dias com o v1 congelado e no ar (só leitura). Desligar só com o OK do dono: trocar `VAULT_TOKEN` por valor descartado, manter o KV mais 30 dias, depois apagar Worker `vault`, `argos-proxy`, projeto Pages e KV.
- Substituir o v1 na `main` (§8.7): na branch `v2`, `git merge main`, remover os arquivos do v1 (`*.html`, `lib/`, `test/*.test.mjs`, `tools/`, `vault/`, `proxy/`, `sw.js`, `manifest.webmanifest`, skills antigas), mover `gtfs/metro/` para `data/public/metro/`, apagar `packages/core/parity/` e o teste `bankId` × v1, promover `packages/CLAUDE.md` a `CLAUDE.md` da raiz, estender lint/CI/`check-public` à raiz. Merge na `main` e push só com OK do dono.
- O push da `main` não publica o Worker: `npx wrangler deploy` em `packages/worker` (e `wrangler d1 migrations apply argos --remote` se houver migração), com OK.

## Skills e CLAUDE.md a reescrever
- `importar-extrato` (em `.claude/skills/`, v1): passos 8–12 passam a chamar `expenses_import`, `expenses_review`/`expenses_confirm`, `bank_import_lines`, `bank_month_report`, `bank_month_validate`; sai a menção a `~/.argos-vault.env`.
- Novas skills curtas ou seções: faturas (`receipts_import`; Gmail/Lidl/Continente), cartão (`card_import_statement`), saúde (`health_import_exam`), Via Verde (`tolls_import`).
- `CLAUDE.md` da raiz: reescrito a partir de `packages/CLAUDE.md`; o do v1 fica na tag `v1-final`. Remover as regras do cofre v1 (token, `tools/*.mjs`, KV 500) e manter a regra número um (dados pessoais fora do git).

## Execução (2026-12-06)
- 14 dias de parity dispensados pelo dono; parity, sums e fields VERDE (3 dias) e `export-legacy` com 0 diferenças antes da virada.
- Teste do `export-legacy --apply` numa cópia descartável do v1 (Worker e KV de ensaio, já apagados): restaurou tudo; o KV leva ≈1 min para refletir (esperar antes de conferir o dry-run).
- Rede UNIR: scan manual, `unir push --apply` (38 registros). Aparelho `cli` pareado em produção (`~/.argos/v2/prod.cli.env`).
- `READ_ONLY=1` no Worker `vault` (commit na branch `v1`, tag `v1-final`); gravação de teste respondeu 423.
- Backup final do v1 (pós-congelamento): `~/.argos/v2/backups/v1-final-2026-12-06.json` (+ `.sha256`).
- Bookmark do Time Travel do D1 `argos` antes do `live`: `0000001f-000000b2-00005139-88d2501e9114bf65ebaa76650a575a26`.
- `sync`: 0 gravações (o espelho já estava igual). `app_meta.mode = 'live'`; `/api/status` mostra `live`.
- `link-receipts --apply`: 483 ligados. O lote de 500 deu 500 (limite de consultas do Worker); o CLI passou a usar lotes de 100.
- Banco `argos-ensaio`, Worker `argos-api-ensaio` e bucket `argos-backup-ensaio` apagados.
- Concluído em 2026-12-06: aparelhos pareados e conferidos, skills e `CLAUDE.md` reescritos, push de `main`, `v1` e tag, v1 removida da `main`, v1 desligada (período de segurança encerrado pelo dono) e branch `v2` apagada.
