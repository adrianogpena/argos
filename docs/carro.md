# Carro: preço do gasóleo

> Este arquivo pode citar a v1 (cofre KV, `tools/*.mjs`), que foi removida: o código está na tag `v1-final`. Na v2, o preço do gasóleo vem do Cron do Worker e as portagens da Via Verde entram pela skill `importar-documentos` (`tolls_import`).

Detalhe movido do `CLAUDE.md`. Vale a mesma regra número um: nenhum dado pessoal real aqui.

## Preço do gasóleo (aba Carro, Resumo)

Mostra **só o posto favorito** (o dono não quer comparação com postos mais baratos). Vem da API da DGEG (`precoscombustiveis.dgeg.gov.pt/api/PrecoComb/GetDadosPosto?id=…`, sem chave, CORS `*`, sem documentação oficial: pode mudar); cache de 3 h em `localStorage`, usado também se a consulta falhar. A data exibida é a do último preço que o posto comunicou à DGEG, não a da consulta. "Trocar posto" baixa a lista nacional (~1 MB) só para a busca. O favorito fica no cofre (`car-prefs`), nunca no git. A DGEG usada aqui não devolve histórico por posto: a página grava em `car-prices` cada preço novo que vê ao abrir (mudanças entre duas aberturas se perdem) e mostra embaixo os 3 anteriores ao atual (o atual só aparece em cima), com subiu/desceu. Não achamos endpoint de histórico nos scripts do portal. Lógica em `lib/fuel-price.js`.

