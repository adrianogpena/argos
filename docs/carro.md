# Carro: preço do gasóleo

Detalhe movido do `CLAUDE.md`. Vale a mesma regra número um: nenhum dado pessoal real aqui.

## Preço do gasóleo (aba Carro, Resumo)

Mostra **só o posto favorito** (o dono não quer comparação com postos mais baratos). Vem da API da DGEG (`precoscombustiveis.dgeg.gov.pt/api/PrecoComb/GetDadosPosto?id=…`, sem chave, CORS `*`, sem documentação oficial: pode mudar); A data exibida é a do último preço que o posto comunicou à DGEG, não a da consulta. "Trocar posto" baixa a lista nacional (~1 MB) só para a busca. O favorito fica em `prefs` (`car.favorite`), nunca no git. A DGEG não devolve histórico por posto: o Cron diário do Worker grava em `car_prices` cada preço novo que vê (mudanças entre duas execuções se perdem) e a tela mostra embaixo os 3 anteriores ao atual (o atual só aparece em cima), com subiu/desceu. Não achamos endpoint de histórico nos scripts do portal. Lógica em `packages/core/src/car/`.

