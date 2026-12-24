# Offline-first (PWA) — PDV sem parar quando a conexão cai

O app web do cliente é instalável (PWA) e o PDV continua operando
sem internet/API: abrir comanda de **mesa/balcão**, **lançar item**,
**pedir conta** e **fechar com pagamento em dinheiro/manual**
entram numa fila local e sincronizam sozinhos, em ordem, quando a
conexão volta — sem duplicar venda, item ou pagamento.

## Como instalar

Requisito do navegador: **contexto seguro** (HTTPS ou `localhost`).
Servido assim, o app oferece instalação:

- **Android/Chrome**: menu ⋮ → *Instalar app* (ou o aviso do navegador).
- **iPhone/Safari**: Compartilhar → *Adicionar à Tela de Início*.
- **PC (Chrome/Edge)**: ícone de instalar na barra de endereço.

> **Rede local em `http://192.168.x.x:5173` não é contexto seguro**:
> o navegador não registra o service worker nem oferece instalação,
> e recarregar a página sem rede não abre o app. A **fila offline
> continua funcionando com a aba aberta** (IndexedDB não exige
> HTTPS) e sincroniza quando a rede voltar — mas, para o PWA
> completo (instalar + reabrir offline), sirva o web atrás de HTTPS
> (proxy reverso com certificado, ex.: Caddy) ou use `localhost` no
> PC do caixa. Login por PIN também exige conexão: se a sessão de
> PIN bloquear/expirar offline, é preciso rede p/ entrar de novo.

Abra o app **uma vez com conexão e logado** em cada aparelho: é
isso que guarda o shell (service worker) e a última leitura de
catálogo/salão/comandas (cache local) usados no modo offline.

## O que funciona offline × o que não funciona

Funciona (fila local):

- Abrir comanda de mesa ou balcão;
- Lançar item do catálogo (preço da última leitura; o servidor
  confere o preço atual dele na sincronização);
- Pedir a conta;
- Fechar a comanda com **dinheiro** ou pagamento **manual**
  (“Outro”), com desconto, taxa de serviço e divisão. Itens ainda
  pendentes no sistema são marcados entregues na sincronização
  (o cliente pagou e saiu durante a queda) — a tela avisa antes e
  a auditoria registra quantos eram.

Não funciona offline (a tela desabilita/avisa, nada entra na fila):

- **Pix, cartão (TEF) e nota fiscal** — exigem provedor;
- **Delivery externo** (iFood/99Food/WhatsApp), delivery próprio e
  cardápio QR;
- **Câmeras e alertas** do salão;
- Comanda de retirada/delivery, transferir mesa, cancelar
  comanda/item, fechar a mesa inteira, imprimir.

Item lançado offline **não chega ao KDS** até sincronizar: avise a
praça verbalmente durante a queda (a tela lembra disso).

## Indicador e painel de sincronização

Na sidebar (e no topo, no celular) fica o indicador
**Online/Offline · N pendências · N p/ revisar**. Tocando nele
abre o painel com:

- a fila em ordem (o que é, quando foi lançado, tentativas);
- botão **Sincronizar agora**;
- as **operações recusadas** pelo servidor, com o motivo, até
  alguém revisar e tocar em *Já revisei*;
- os limites do modo offline.

Recusa na sincronização também gera aviso (toast) na hora.

## Como a sincronização funciona

1. Cada operação lançada offline ganha um `clientOperationId`
   (UUID gerado no aparelho) e entra na fila do IndexedDB, na
   ordem de lançamento, isolada por estabelecimento.
2. Com conexão, o aparelho envia lotes de até 50 para
   `POST /tenants/:tenantId/sync/operations`. O servidor executa
   **em ordem, uma a uma**, com as mesmas regras das rotas online
   (papel, mesa ocupada, pagamento insuficiente etc.) e responde o
   desfecho de cada uma: `applied`, `duplicate`, `rejected` ou
   `in_progress`.
3. **Dedupe**: o servidor reivindica `(tenant, clientOperationId)`
   na tabela `client_operations` (migration `0015`) antes de
   executar. Reenvio do mesmo id devolve o resultado original sem
   repetir o efeito — reenviar é seguro. Mesmo id com conteúdo
   diferente é recusado (`operation_id_reused`).
4. Comanda aberta offline é referenciada pelas operações seguintes
   pelo id da abertura (`orderClientOperationId`); o servidor
   resolve para a comanda real pelo resultado gravado.
5. Falha de rede: tenta de novo com **backoff** (1s, 2s, 4s… teto
   de 60s + jitter), ao voltar o evento `online` do navegador e ao
   voltar para a aba. Sessão expirada pausa a fila e pede novo
   login — sem apagar nada.

### Conflito: o servidor vence

Se o estado mudou enquanto o aparelho estava offline (mesa já
aberta/fechada por outro terminal, produto inativado, pagamento
insuficiente pelo total atual…), aquela operação é **rejeitada**,
as independentes do lote continuam, e a rejeitada fica visível no
painel para revisão humana. Nada some em silêncio e nenhuma
rejeição é reexecutada automaticamente: corrigir é lançar de novo,
já com o estado atual na tela. Operação dependente de uma abertura
recusada também é recusada, com o motivo.

Se a API cair exatamente entre reivindicar e concluir uma
operação, ela fica `in_progress`: o aparelho mantém pendente e
tenta de novo, mas o servidor **não reexecuta** (o efeito pode ter
acontecido; duplicar pagamento é pior). Se travar de vez, ela fica
visível no painel para conferência manual na comanda/caixa.

Ambiguidade conhecida: se a conexão cair *durante* uma requisição
online (o servidor executou, a resposta se perdeu), a operação
entra na fila e pode conflitar/duplicar ao sincronizar — mesa
ocupada protege a abertura; balcão duplicado aparece no PDV para
cancelar. A deduplicação cobre a fila; requisição online perdida
não tem como ser distinguida de “nunca chegou”.

## Cache e privacidade

- **Service worker** (`apps/web/public/sw.js`): guarda só o shell
  do próprio site (HTML/JS/CSS/ícones). Nunca cacheia resposta da
  API, requisição com `Authorization`, resposta com `Set-Cookie`,
  mutação ou rota com token — o cache do SW não é por
  tenant/usuário e vazaria dado entre estabelecimentos.
- **Cache de leitura** (IndexedDB): última resposta boa de
  categorias, produtos, áreas, mesas, comandas abertas e detalhe de
  comanda, **por tenant**, sem nenhum token/segredo. É limpo no
  **logout/bloqueio**, no **login de outra pessoa** e na **troca de
  estabelecimento** (o do tenant anterior).
- **A fila não é apagada no logout** de propósito: venda lançada
  offline não pode sumir porque alguém saiu. Ela fica isolada por
  tenant, o sair/bloquear avisa quantas pendências existem, e ela
  sincroniza quando alguém entrar naquele estabelecimento com
  conexão (a auditoria guarda quem lançou e quem sincronizou).
- **Sessão offline**: um retrato sem token (usuário +
  estabelecimentos) permite reabrir o app sem rede já logado. Ele é
  limpo no logout/bloqueio e quando o servidor recusa a sessão
  (401). Os tokens seguem onde já estavam (`localStorage`).

## Arquivos

- Servidor: `services/api/migrations/0015_client_operations.sql`,
  rota `POST /tenants/:id/sync/operations` em
  `services/api/src/app.ts` (reaproveita as mesmas funções das
  rotas online de comanda), `claim/complete/getClientOperation` +
  `deliverPendingOrderItems` nos stores (memória e Postgres).
- Web: `apps/web/public/manifest.webmanifest`, `public/sw.js`,
  `public/icons/` (olho+check da identidade),
  `src/offline/queue-core.ts` (lógica pura + projeção otimista),
  `src/offline/db.ts` (IndexedDB), `src/offline/sync.ts` (motor),
  `src/offline/offline-context.tsx` (indicador + painel).
- Testes: `services/api/test/offline-sync.test.ts` (dedupe, ordem,
  conflito, limites, papel, isolamento) e
  `apps/web/test/queue-core.test.ts` +
  `apps/web/test/service-worker.test.ts` (`npm test` no web).

## Limites honestos / pendências

- Sem navegador real neste ambiente de desenvolvimento: instalação
  do PWA, service worker e IndexedDB foram validados por testes
  unitários/mocks e build, **não** num aparelho de verdade.
  Conferir no celular/PC do caixa (HTTPS ou localhost) antes de
  confiar a operação a isso.
- A migration `0015` não foi executada num PostgreSQL real aqui
  (sem banco no ambiente); o store em memória espelha a trava e os
  testes de API rodam sobre ele. Rodar `npm run migrate` no
  ambiente com banco e repetir o fluxo.
- Um aparelho por fila: operações de dois aparelhos offline na
  mesma mesa só se encontram na sincronização (conflito visível,
  servidor vence). Não há mescla automática.
- Preço/estado offline são os da última leitura; divergência vira
  rejeição revisável, não ajuste silencioso.
