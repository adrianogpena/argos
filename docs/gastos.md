# Gastos: extrato do banco

Detalhe movido do `CLAUDE.md`. Vale a mesma regra número um: nenhum dado pessoal real aqui.

## Extrato do banco (feito)

**Não há importação na página.** O dono pede ao Claude para importar o extrato (PDF ou CSV, um mês ou vários) e usa a skill `.claude/skills/importar-extrato/SKILL.md`: o Claude lê o arquivo (mais confiável que um parser rígido), decide o que é gasto (poupança, depósitos a prazo e transferências próprias ficam de fora), classifica e grava pelas ferramentas MCP `expenses_import` (simula por padrão; `apply:true` grava) e `rules_list`. Credenciais ficam em `~/.argos/v2/*.env`; nunca imprimir, copiar nem registrar o valor do token. **Só data e valor são verdade**; categoria e tipo são palpites (`auto:true`, "revisar" na tela) até o dono editar ou confirmar; isso grava uma regra em `expense_rules`, que a importação reaplica nas próximas importações. Regra com `skip:true` = "não é gasto" (poupança, depósito a prazo, conta da esposa, transferência própria): a importação descarta; criadas com `rule_set` (`skip`). A categoria no formulário é dropdown fechado (tabela `categories`) com "+ Nova categoria…" no fim, para não duplicar por erro de digitação. Ids determinísticos (`bankId` em `packages/core/src/base/ids.ts`: data+valor+descrição): reimportar nunca duplica nem sobrescreve edições. Depois de gravar, o Claude revisa os pendentes (`expenses_review` / `expenses_confirm`): pesquisa o nome do comerciante, confirma sozinho os de alta confiança (viram regra) e deixa "revisar" só os duvidosos. Dados do carro não entram em Gastos nem na home. Dados reais de extrato nunca entram no git, na skill nem em testes.


## Sincronização automática com o banco (Enable Banking)

Open Banking (PSD2) pelo Enable Banking, em modo restrito (grátis, só as contas do dono). Código em `packages/api/src/open-banking.ts` (JWT RS256 pelo Web Crypto, conexão, retorno, sincronização) e job `bank-sync` no Cron diário.

- **Secrets do Worker** (nunca no git): `ENABLE_BANKING_APP_ID` e `ENABLE_BANKING_PRIVATE_KEY` (PEM PKCS#8). Sem eles o job responde "não configurado" e não faz nada.
- **Conectar:** `POST /api/bank/connect` (escopo admin; corpo opcional `{bank, since}`) devolve o link do banco; o retorno cai em `GET /api/bank/callback` (rota aberta, protegida por `state` de uso único, 15 min). A URL de retorno cadastrada no painel do Enable Banking tem de ser `https://argos-ejb.pages.dev/api/bank/callback`.
- **Sessão** vale até 179 dias (`bank_links.valid_until`); o job avisa na nota quando faltam 14 dias ou menos e falha depois de vencer. `GET /api/bank/link` mostra o estado.
- **Gravação:** as mesmas rotas do extrato: `bank_lines` (bruto, `file = open-banking`) e `expenses` (regras aprendidas, `skip`, ids determinísticos). Só saídas de conta à ordem viram gasto; poupança e cartão ficam só no bruto. Lançamentos pendentes são ignorados.
- **Sem duplicar o extrato em PDF:** a primeira busca começa no dia seguinte à última linha de `bank_lines`; as seguintes, 3 dias antes da última sincronização (os ids evitam repetição).
- **Banco manda, manual é secundário:** ao gravar gastos do banco (extrato ou sincronização), um gasto `manual` de mesmo valor e data até 2 dias de diferença é absorvido: o registro do banco herda categoria, tipo, rótulo e nota do manual (e fica confirmado), os vínculos de fatura passam para ele e o manual é apagado (auditoria `delete` com `mergedInto`). Manual sem par no banco fica como está.
- O IBAN completo não é guardado, só os 4 últimos dígitos no rótulo da conta.
