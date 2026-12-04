# Criar repositório limpo e importações únicas (Fuelio, Supabase)

Detalhe movido do `CLAUDE.md`. Vale a mesma regra número um: nenhum dado pessoal real aqui.

## Como criar o repositório novo limpo

```bash
git clone --depth 1 <repo-antigo> temp && cd temp
mkdir ../argos
git archive HEAD | tar -x -C ../argos      # arquivos, sem a pasta .git
cd ../argos && git init -b main && git add -A
git commit -m "Argos: initial commit"
# no GitHub: criar o repositório vazio "argos" e então
git remote add origin git@github.com:<usuario>/argos.git && git push -u origin main
```

Conferir antes do push que `git log` tem **um** commit e que nenhum arquivo `backup-*.json`, `.env` ou dado pessoal veio junto.

## Importação do Fuelio (única)

`tools/import-fuelio.mjs` lê um `vehicle-N-local.csv` do backup do Fuelio (`lib/fuelio.js`) e grava em `car-fuel` / `car-service`. Roda no computador do dono com `VAULT_URL` e `VAULT_TOKEN` no ambiente; sem `--apply` só simula. Ids estáveis: repetir sobrescreve. O app guarda um só carro: importar apenas o veículo ativo (o Captur), nunca misturar dois carros (os odômetros se confundem). Os CSVs nunca entram no git.

## Importação do Supabase (feita)

Peso e altura vieram do antigo Supabase numa importação única, já concluída (5 membros, 55 medidas em `health-members` / `health-measures`). O script foi apagado; `fromRows` em `lib/health-core.js` e seus testes ficam. Lição: ao exportar, ligar `members` e `measurements` por `member_id`, nunca só por `user_id` (isso multiplica cada medida por todos os membros).

