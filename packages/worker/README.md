# Worker da API v2: primeira subida

Rode em `packages/worker`. Nunca cole tokens em commit, issue ou chat.

1. `npx wrangler d1 create argos` e `npx wrangler d1 create argos-ensaio`; copie cada `database_id` para o `wrangler.toml`.
2. `npx wrangler d1 migrations apply argos --remote` (e `argos-ensaio --env ensaio --remote`).
3. `npx wrangler secret put BOOTSTRAP_TOKEN` (valor aleatório longo; para o ensaio, `--env ensaio`).
4. `npx wrangler deploy` (ensaio: `--env ensaio`).
5. Bootstrap, uma única vez (só funciona com a tabela `devices` vazia; o token aparece só nesta resposta):
   `curl -X POST -H "Authorization: Bearer <BOOTSTRAP_TOKEN>" https://<worker>/api/bootstrap`
6. Crie `~/.argos/v2/cli.env` com `V2_URL=https://<worker>` e `V2_TOKEN=<token devolvido>`. O cofre v1 continua em `~/.argos-vault.env`.
7. Da raiz do repositório: `npm run migrate -- sync` (simulação), depois `npm run migrate -- sync --apply`, depois `npm run migrate -- parity`.
8. Depois do bootstrap, pode apagar o secret: `npx wrangler secret delete BOOTSTRAP_TOKEN`.
