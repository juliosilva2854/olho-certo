# Olho Certo — API

API TypeScript (Node 24 + Fastify) multi-tenant: um usuário pode pertencer a
vários estabelecimentos (tenants), com papel por estabelecimento
(`owner`/`manager`/`cashier`/`waiter`/`kitchen`). Arquitetura completa em
[`../../docs/arquitetura.md`](../../docs/arquitetura.md).

## Rodar local

Pré-requisitos: Node 24+ e PostgreSQL 16 (local ou `docker compose up -d db`
na raiz do repo, na máquina com Docker).

```bash
cd services/api
npm ci
cp .env.example .env        # ajuste DATABASE_URL e gere um JWT_SECRET forte (openssl rand -hex 32)
set -a; . ./.env; set +a    # carrega o .env (só o SEU: ele é executado pelo shell)
npm run migrate             # aplica migrations/*.sql (idempotente)
npm run dev                 # API em http://localhost:3333
```

Sem banco, só para experimentar (dados somem ao reiniciar):

```bash
ALLOW_MEMORY_STORE=1 npm run dev
```

## Testes e build

```bash
npm test          # node:test, store em memória, sem banco
npm run typecheck
npm run build && npm start
```

## Endpoints (fase 1)

| Método | Rota | Descrição |
|---|---|---|
| GET | `/health` | healthcheck (inclui banco) |
| POST | `/auth/register` | cria usuário + estabelecimento (owner) |
| POST | `/auth/login` | login; retorna tokens + estabelecimentos/papéis |
| GET | `/auth/google/config` | `{enabled}` do login Google |
| GET | `/auth/google/start` | `?app=web\|admin&returnOrigin=<origem>[&invite=]` → 302 Google (PKCE) |
| GET | `/auth/google/callback` | callback do Google → 302 front com ticket de uso único (2 min) ou `error=<código>` |
| POST | `/auth/google/exchange` | `{ticket}` → sessão igual ao login, ou `{totpRequired, challengeToken}`, ou `409 google_needs_tenant` |
| POST | `/auth/google/complete` | `{ticket, tenantName}` → cria conta (se nova) + estabelecimento → `201` sessão + `tenant` |
| POST | `/auth/refresh` | rotaciona o refresh token |
| POST | `/auth/logout` | revoga o refresh token |
| GET | `/me` | usuário + estabelecimentos/papéis |
| GET | `/tenants` | estabelecimentos do usuário |
| POST | `/tenants` | cria outro estabelecimento (vira owner) |
| GET | `/tenants/:id/members` | lista membros (só membros) |
| POST | `/tenants/:id/members` | adiciona membro por e-mail (owner/manager) |
| PATCH | `/tenants/:id/members/:userId` | muda papel (owner/manager) |
| DELETE | `/tenants/:id/members/:userId` | remove membro (ou sair) |

Autenticação: `Authorization: Bearer <accessToken>` (15 min). Refresh token
opaco de 30 dias, rotativo, guardado no banco só como hash; reuso de refresh
antigo revoga todas as sessões do usuário. Erros:
`{ "error": { "code", "message", "details?" } }`.

## Endpoints (fase 2 — catálogo e salão)

Rotas tenant-scoped: o tenant vem da rota e é validado contra a membership
do usuário. Quem não é membro recebe `404` (não vaza existência); leitura é
de qualquer membro, **escrita só de `owner`/`manager`** (senão `403`). Nome
de categoria/área e identificação (`label`) de mesa são únicos por
estabelecimento, sem diferenciar maiúsculas (`409` em duplicidade). Toda
escrita grava auditoria (`category.create`, `product.update`, `area.delete`,
`table.create` etc.).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/tenants/:tenantId/categories` | lista por `sortOrder`, nome; inclui `productCount` |
| POST | `/tenants/:tenantId/categories` | cria `{name, sortOrder?, active?}` → `201 {category}` |
| PATCH | `/tenants/:tenantId/categories/:id` | parcial → `{category}` |
| DELETE | `/tenants/:tenantId/categories/:id` | `204`; **com produtos → `409`** (desative a categoria ou mova/exclua os produtos) |
| GET | `/tenants/:tenantId/products?categoryId=&active=true\|false&q=` | lista (busca `q` em nome/descrição) |
| POST | `/tenants/:tenantId/products` | cria `{name, description?, priceCents, categoryId?, station?, active?}` → `201 {product}` |
| PATCH | `/tenants/:tenantId/products/:id` | parcial → `{product}` |
| DELETE | `/tenants/:tenantId/products/:id` | `204` |
| GET | `/tenants/:tenantId/areas` | lista por `sortOrder`, nome; inclui `tableCount` |
| POST | `/tenants/:tenantId/areas` | cria `{name, sortOrder?}` → `201 {area}` |
| PATCH | `/tenants/:tenantId/areas/:id` | parcial → `{area}` |
| DELETE | `/tenants/:tenantId/areas/:id` | `204`; **com mesas → `409`** (mova/exclua as mesas antes) |
| GET | `/tenants/:tenantId/tables?areaId=` | lista mesas (filtro opcional por área) |
| POST | `/tenants/:tenantId/tables` | cria `{label, seats?, shape?, areaId?, posX?, posY?, status?, active?}` → `201 {table}` |
| PATCH | `/tenants/:tenantId/tables/:id` | parcial (inclui `posX`/`posY` p/ arrastar no mapa) → `{table}` |
| DELETE | `/tenants/:tenantId/tables/:id` | `204` |

Detalhes do contrato:

- `priceCents` é inteiro ≥ 0 (centavos, nunca float). `station` ∈
  `kitchen|bar|counter|none` (padrão `kitchen`). `categoryId` pode ser
  `null` (sem categoria); categoria de outro estabelecimento/inexistente
  → `404 "Categoria não encontrada"` (idem `areaId` → `404 "Área não
  encontrada"`). No PATCH, `categoryId: null` descategoriza e
  `description: null` limpa a descrição; campo ausente não mexe.
- Mesa: `seats` 1–50 (padrão 4), `shape` ∈
  `square|round|rectangle|counter` (padrão `square`), `posX`/`posY`
  números finitos (padrão 0), `status` ∈ `free|occupied|waiting_service|
  waiting_order|bill_requested|reserved|cleaning` (padrão `free`),
  `active` padrão `true`.
- Validação com zod: nome de categoria/área 1–80, produto 1–120, `label`
  1–40 caracteres → `400 validation_error`. PATCH sem nenhum campo → `400`.
- Categoria e produto aceitam classificação fiscal opcional
  `ncm` (8 dígitos), `cfop` (4) e `csosn` (3), `null` p/ limpar
  (fase 4); no lançamento do item vale produto ?? categoria.
- Respostas: `{category}` = `{id, name, sortOrder, active, ncm, cfop,
  csosn, productCount, createdAt, updatedAt}`; `{product}` = `{id,
  categoryId, name, description, priceCents, station, active, ncm, cfop,
  csosn, createdAt, updatedAt}`; `{area}` = `{id,
  name, sortOrder, tableCount, createdAt, updatedAt}`; `{table}` = `{id,
  areaId, label, seats, shape, posX, posY, status, active, createdAt,
  updatedAt}`. Listas: `{categories}`, `{products}`, `{areas}`, `{tables}`.

## Endpoints (fase 3 — pedidos/PDV/KDS/caixa/QR/SSE)

Comandas por mesa/balcão/retirada/delivery, KDS por praça, caixa,
cardápio QR público e eventos em tempo real (SSE). Dinheiro sempre em
centavos inteiros. Não-membro recebe `404`; membro sem papel, `403`.
Toda escrita grava auditoria (`order.create`, `order.close`,
`cash.movement`, `kds.item_advance`, `table.qr_token_rotate` etc.).

Papéis: abrir comanda/lançar e cancelar item/transferir/pedir a conta =
`owner|manager|cashier|waiter`; fechar comanda e mexer no caixa =
`owner|manager|cashier`; cancelar comanda = `owner|manager`; avançar
item no KDS = qualquer papel (`kitchen` prepara, `waiter` entrega);
leitura (comandas, KDS, caixa atual) = qualquer membro.

| Método | Rota | Descrição |
|---|---|---|
| POST | `/tenants/:tenantId/orders` | abre comanda `{type: table\|counter\|takeout\|delivery, tableId?, customerName?}` → `201 {order}` (detalhe). Mesa ocupada com comanda aberta → `409` com `details.orderId`; abrir marca a mesa `occupied` |
| GET | `/tenants/:tenantId/orders?status=open\|closed\|cancelled` | lista resumos (padrão `open`) |
| GET | `/tenants/:tenantId/orders/:id` | detalhe `{order}` com `items[]`, `payments[]` e totais |
| POST | `/tenants/:tenantId/orders/:id/items` | lança item `{productId, quantity, note?}` → `201 {item}` (snapshot nome/preço/praça; produto inativo → `409`; comanda fechada/cancelada → `409`) |
| DELETE | `/tenants/:tenantId/orders/:id/items/:itemId` | cancela item **só se `pending`** (senão `409`) → `{item}` |
| POST | `/tenants/:tenantId/orders/:id/transfer` | `{tableId}` → `{order}`; destino com comanda aberta → `409` c/ `details.orderId`; atualiza status das mesas |
| POST | `/tenants/:tenantId/orders/:id/request-bill` | marca `billRequestedAt` e mesa `bill_requested` → `{order}` |
| POST | `/tenants/:tenantId/orders/:id/close` | fecha (ver regras abaixo) → `{order}` |
| POST | `/tenants/:tenantId/orders/:id/cancel` | `{reason?}` → `{order}`; cancela itens não entregues e libera a mesa |
| GET | `/tenants/:tenantId/kds?station=kitchen\|bar\|counter&status=pending,preparing,ready` | fila do KDS ordenada por `createdAt`, com `tableLabel`, `orderType`, `elapsedSeconds` |
| POST | `/tenants/:tenantId/kds/items/:itemId/advance` | `pending→preparing→ready→delivered` (timestamps); entregue/cancelado → `409` |
| GET | `/tenants/:tenantId/cash/current` | `{session, summary}` ou `{session: null, summary: null}` |
| POST | `/tenants/:tenantId/cash/open` | `{openingFloatCents}` → `201 {session}`; já aberta → `409` c/ `details.sessionId` |
| POST | `/tenants/:tenantId/cash/movements` | `{kind: withdrawal\|supply, amountCents, note?}` (sangria/suprimento) → `201 {movement}`; sem caixa aberto → `409` |
| POST | `/tenants/:tenantId/cash/close` | `{countedCents?}` → `{session, summary}` |
| GET | `/tenants/:tenantId/tables/:id/qr-token` | owner/manager; gera se não houver → `{token, path: "/menu/<token>", exists: true}` |
| POST | `/tenants/:tenantId/tables/:id/qr-token` | owner/manager; rotaciona (invalida o anterior) → `{token, path, exists: true}` |
| GET | `/public/menu/:token` | cardápio público da mesa (sem auth): `{tenant:{name}, settings:{...}, table:{label}, categories[], products[]}` só ativos (settings públicas: ver customização) |
| POST | `/public/menu/:token/orders` | pedido do cliente `{items:[{productId, quantity, note?}]}` (1–50 linhas) → `201 {orderId, items}`; cria a comanda da mesa ou reusa a aberta, `source: "qr"` |
| POST | `/public/menu/:token/call` | `{kind: "waiter"\|"bill"}` → `202 {ok:true}`; `bill` marca conta/mesa, `waiter` marca mesa `waiting_service` se ocupada |
| POST | `/tenants/:tenantId/events/ticket` | membro → `{ticket, expiresIn: 60}` p/ abrir o SSE |
| GET | `/tenants/:tenantId/events?ticket=...` | stream `text/event-stream` (ver abaixo) |

Formas de resposta:

- **Resumo** `{id, type, status, tableId, tableLabel, customerName,
  waiterId, openedAt, closedAt, itemCount, totalCents,
  billRequestedAt}`. `itemCount` = soma das quantidades dos itens não
  cancelados. `totalCents`: comanda aberta/cancelada = subtotal dos
  itens não cancelados; fechada = total final cobrado.
- **Detalhe** = resumo + `{items, payments, discountCents,
  discountPercent, serviceFeePercent, serviceFeeCents, subtotalCents,
  totalCents, paidCents, remainingCents, splitCount, perPersonCents,
  changeCents, cashSessionId, cancelReason, cancelledAt}`.
- **Item** `{id, orderId, productId, productName, unitPriceCents,
  quantity, note, station, status, source, ncm, cfop, csosn, createdAt,
  startedAt, readyAt, deliveredAt, cancelledAt}` (snapshot fiscal). Praça `none` nasce `delivered`
  (não passa por preparo); as demais nascem `pending`.
- **Pagamento** `{id, orderId, method: cash|pix|card|other,
  amountCents, provider, externalId, nsu, authCode, paymentIntentId,
  reversedAt, createdAt}`. Pagamento estornado (`reversedAt`) não conta
  em `paidCents` nem no resumo de caixa.
- **Sessão de caixa** `{id, status, openedBy, openedAt, closedBy,
  closedAt, openingFloatCents, countedCents}` e **resumo**
  `{openingFloatCents, salesByMethod: {cash, pix, card, other},
  salesTotalCents, withdrawalsCents, suppliesCents, expectedCashCents,
  countedCents, differenceCents, ordersClosedCount}`. `salesByMethod.cash`
  é **líquido de troco**, então
  `expectedCashCents = fundo + cash − sangrias + suprimentos` e
  `salesTotalCents` = soma dos totais das comandas fechadas na sessão.
  `differenceCents = countedCents − expectedCashCents` (`null` sem
  contagem).

Regras do fechamento (`POST .../close`):

- Corpo: `{discountPercent?, discountCents?, serviceFeePercent?,
  splitCount?, payments: [{method, amountCents}]}`.
- Desconto percentual e em reais **não coexistem** (ambos > 0 → `400`).
  `discountCents = round(subtotal × %)` ou o valor em centavos
  (não pode passar do subtotal). Taxa de serviço incide sobre
  `subtotal − desconto`, arredondada em centavos:
  `total = subtotal − desconto + taxa`.
- Item `pending|preparing|ready` (não entregue) **impede fechar**
  (`409` com `details.itemIds`): entregue ou cancele antes.
- Soma dos pagamentos precisa cobrir o total, senão `400` com
  `details {totalCents, paidCents, remainingCents}`. Pagamentos já
  registrados e não estornados (Pix/TEF confirmados na fase 4) contam
  junto com os do corpo — o corpo pode vir vazio/parcial.
  `changeCents = pago − total`, mas troco só sai do excesso em
  dinheiro do corpo: excesso eletrônico → `400`
  "Pagamento eletrônico excede o total".
  `perPersonCents = ceil(total / splitCount)`, `splitCount ≥ 1`.
- Fecha a comanda, grava os pagamentos, libera a mesa (`free`) e
  vincula à sessão de caixa aberta, se houver (`cashSessionId`).

Token QR: opaco aleatório, guardado **só como hash SHA-256**
(`dining_tables.qr_token_hash`). O token em claro só aparece na
geração/rotação; `GET` com token já existente retorna
`{token: null, path: null, exists: true}` (rotacione para mostrar um
novo). Token inválido nas rotas públicas = `404` genérico; `POST`
públicos têm rate-limit por IP+token (60/min → `429`).

SSE: `EventSource` não manda `Authorization`, então o cliente pede um
ticket curto (60s, HMAC com o segredo do JWT, contém usuário+tenant;
**não** é access nem refresh token) e abre
`GET /tenants/:tenantId/events?ticket=...`; a membership é revalidada
na abertura. Eventos nomeados `order.updated`, `order.closed`,
`order.cancelled`, `item.updated`, `table.updated`, `cash.updated`,
`alert.call_waiter`, `alert.bill_requested`, com
`data: {type, tenantId, orderId?, tableId?, itemId?, at}` e heartbeat
(comentário) a cada 25s. Emissores: endpoints de comanda/item/KDS/
caixa e os públicos (pedido QR, chamar garçom, pedir a conta). O
barramento é em memória do processo (`src/events.ts`), sem Redis
nesta fase: com mais de uma instância, a evolução é publicar os mesmos
eventos num pub/sub (Redis) e cada instância repassar aos seus
assinantes, sem mudar o contrato SSE.


## Endpoints (fase 4 — pagamentos/fiscal/impressão, adaptadores simulados)

> **Sandbox:** todos os provedores desta fase são **simulados**
> (`simulated`/`static`/`escpos`). Nada chama PSP, adquirente ou SEFAZ,
> nenhuma credencial real é usada e documento fiscal gerado aqui
> **não tem valor fiscal**. A interface do adaptador
> (`src/integrations.ts`) é o contrato p/ um provedor real entrar
> depois. **Segredo nunca em claro**: a integração guarda só
> `secretRef` (referência p/ cofre/env); a API devolve `"***"` e a
> config é estrita (chave desconhecida, ex. `secret`, → `400`).

Papéis: configurar integração/estornar/cancelar fiscal =
`owner|manager`; criar cobrança Pix/TEF, cancelar intent,
`simulate-pay` e emitir fiscal = `owner|manager|cashier`; imprimir =
`owner|manager|cashier|waiter`; leitura = qualquer membro; não-membro
= `404`. Escritas gravam auditoria (`integration.update` só com
type/provider/enabled, `payment.webhook_pix`, `fiscal.issue`,
`print.create` etc.) e emitem SSE `payment.updated`, `fiscal.updated`,
`print.updated` (com `paymentIntentId`/`fiscalDocumentId`/`printJobId`).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/tenants/:tenantId/integrations` | lista `{integrations}` (`secretRef` mascarado, `simulated`) |
| PUT | `/tenants/:tenantId/integrations/:type` | owner/manager; `type` = `pix\|tef\|fiscal\|printer`, corpo `{provider, enabled, config?, secretRef?}` → `{integration}` |
| POST | `/tenants/:tenantId/orders/:id/pix/intents` | `{amountCents, expiresInSeconds?}` → `201 {intent}` com BR Code copia-e-cola; integração Pix desligada/ausente ou comanda fechada → `409`; `static` exige `config.pixKey` |
| GET | `/tenants/:tenantId/orders/:id/pix/static?amountCents=` | BR Code estático da chave configurada → `{brCode, amountCents}` |
| GET | `/tenants/:tenantId/orders/:id/payment-intents` | `{intents}` da comanda |
| GET | `/tenants/:tenantId/payment-intents/:id` | `{intent}` (pending vencida vira `expired` na leitura) |
| POST | `/tenants/:tenantId/payment-intents/:id/cancel` | só `pending`, senão `409` → `{intent}` |
| POST | `/tenants/:tenantId/payment-intents/:id/simulate-pay` | sandbox: confirma como webhook → `{intent, duplicate}`; provedor não simulado → `409` |
| POST | `/tenants/:tenantId/payment-intents/:id/refund` | owner/manager; só `paid` com comanda aberta (fechada → `409`); estorna o pagamento → `{intent}` |
| POST | `/tenants/:tenantId/orders/:id/tef` | `{amountCents, simulateOutcome?}` → `201 {intent}` aprovado (NSU/auth, pagamento `card` registrado) ou recusado (`failed` + `failureReason`, sem pagamento) |
| POST | `/webhooks/pix/:provider` | sem auth; header `x-signature` = HMAC-SHA256 hex do corpo cru; corpo `{externalId, status:"paid", amountCents?}` |
| POST | `/tenants/:tenantId/orders/:id/fiscal` | `{type?}`; comanda **fechada** + integração fiscal ligada (senão `409`) → `201 {document}` |
| GET | `/tenants/:tenantId/orders/:id/fiscal` | `{documents}` da comanda |
| GET | `/tenants/:tenantId/fiscal-documents/:id` | `{document}` |
| GET | `/tenants/:tenantId/fiscal-documents/:id/danfe` | `{text, html}` DANFE simplificado (HTML escapado) |
| POST | `/tenants/:tenantId/fiscal-documents/:id/cancel` | owner/manager; `{reason?}`; só `authorized`/`contingency` dentro de `cancelWindowMinutes` (padrão 30), senão `409` |
| POST | `/tenants/:tenantId/orders/:id/print` | `{kind: kitchen\|bar\|counter\|bill}` → `201 {job}` texto + ESC/POS base64 |
| GET | `/tenants/:tenantId/print-jobs?status=queued\|printed\|failed` | `{jobs}` |
| PATCH | `/tenants/:tenantId/print-jobs/:id` | membro; `{status: printed\|failed}` (`printed` grava `printedAt`) → `{job}` |
| POST | `/tenants/:tenantId/print-jobs/:id/reprint` | novo job cópia → `201 {job}` |

Config por tipo (`config` do PUT, tudo opcional):

- `pix`: `{pixKey, merchantName, merchantCity, expiresInSeconds}`.
  Provider `simulated` gera cobrança dinâmica fictícia (BR Code EMV
  apontando p/ domínio simulado); `static` gera BR Code estático com a
  chave (a chave Pix é pública, pode ficar na config).
- `tef`: `{simulateOutcome: approved|declined, terminalId}` — outcome
  do corpo da rota vence o da config; NSU/código de autorização são
  determinísticos, derivados do `external_id`.
- `fiscal`: `{cnpj, ie, regime: simples|presumido|real, uf,
  environment: homologacao|producao, documentType: nfce|sat|mfe,
  simulateOutcome: authorize|reject|offline, defaultNcm, defaultCfop,
  defaultCsosn, cancelWindowMinutes}`. `offline` = contingência com
  chave e motivo. Chave de acesso de 44 dígitos plausível
  (UF+AAMM+CNPJ+modelo 65/59+série+número+tpEmis+código+DV mod11),
  protocolo e `xmlRef` (`simulated://...`) fictícios.
- `printer`: `{stations: {kitchen|bar|counter|bill: {name, address,
  width: 32|42|48}}}`. Sem estação configurada, destino é
  "Impressora simulada (sandbox)" e largura 42. Quem entrega os bytes
  ESC/POS ao hardware é um agente de impressão local (futuro); a API
  só enfileira o job.

Formas de resposta:

- **Integração** `{id, type, provider, enabled, config, secretRef:
  "***"|null, simulated, createdAt, updatedAt}`.
- **Intent** `{id, orderId, method: pix|card, amountCents, status:
  pending|paid|expired|cancelled|failed, provider, externalId, txid,
  payload, expiresAt, paidAt, refundedAt, nsu, authCode,
  failureReason, simulated, createdAt, updatedAt}`. Confirmar
  (webhook/`simulate-pay`/TEF aprovado) cria o pagamento ligado
  (`paymentIntentId`) de forma atômica e idempotente: repetir não
  duplica pagamento. Estorno marca `reversedAt` no pagamento e
  `cancelled`+`refundedAt` no intent.
- **Documento fiscal** `{id, orderId, type: nfce|sat|mfe, status:
  pending|authorized|rejected|cancelled|contingency, accessKey,
  protocol, xmlRef, reason, totalCents, items, danfeText, simulated,
  issuedAt, cancelledAt, createdAt, updatedAt}`. `items` é o snapshot
  emitido (nome/qtd/preço/NCM/CFOP/CSOSN): classificação resolvida por
  item (produto ?? categoria) > `default*` da config > placeholder
  genérico documentado (NCM `21069090`, CFOP `5102`, CSOSN `102` no
  Simples; regime não-Simples sem CSOSN fica `null`) — **placeholder
  precisa de revisão do contador** antes de qualquer emissão real.
- **Job de impressão** `{id, orderId, kind, destination, status:
  queued|printed|failed, contentText, contentBase64, printedAt,
  createdAt, updatedAt}`. Praça filtra itens não cancelados da praça;
  `bill` é a conta com itens/total/pago/restante. ESC/POS: init
  `ESC @`, título centralizado/negrito, corte `GS V` no fim.

Webhook Pix: segredo em `PIX_WEBHOOK_SECRET` (ver `.env.example`).
Sem segredo configurado, só `provider=simulated` aceita webhook, com o
segredo sandbox documentado `olho-certo-sandbox-webhook-secret`
(sem valor real — troque via env p/ qualquer uso além de teste);
provedor real sem segredo → `503`. Assinatura inválida → `401`;
intent inexistente → `404` genérico; `amountCents` divergente → `400`;
expirada/cancelada → `409`; já paga → `200 {ok:true, duplicate:true,
intentId, orderId}` sem duplicar pagamento.

```bash
# Configurar Pix simulado e gerar cobrança
curl -s -X PUT localhost:3333/tenants/$TENANT_ID/integrations/pix \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "provider": "simulated", "enabled": true,
        "config": { "merchantName": "Bar do Julio", "merchantCity": "Sao Paulo" },
        "secretRef": "vault:pix/bar-do-julio" }'
curl -s -X POST localhost:3333/tenants/$TENANT_ID/orders/$ORDER_ID/pix/intents \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "amountCents": 5000 }'
# Confirmar no sandbox (ou assinar o webhook com o segredo sandbox)
curl -s -X POST localhost:3333/tenants/$TENANT_ID/payment-intents/$INTENT_ID/simulate-pay \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

### CORS

O web dev roda em `http://localhost:5173` e chama a API em `:3333`. As
origens liberadas vêm de `CORS_ORIGINS` (lista separada por vírgula; padrão
`http://localhost:5173`), com métodos `GET/POST/PUT/PATCH/DELETE/OPTIONS` e
headers `Authorization`/`Content-Type`/`X-Signature`. Origem fora da lista
não recebe headers de liberação.

## Endpoints (fase 5 — dashboard, admin da plataforma, convites, senha)

Dashboard do estabelecimento, área do admin da plataforma
(`platform_role`), status/plano do tenant com suspensão, convite de
membro por link e recuperação de senha. Migration `0006`.

**Admin da plataforma:** bootstrap só pela env
`PLATFORM_ADMIN_EMAILS` (lista separada por vírgula,
case-insensitive), aplicada **somente no login Google com e-mail
verificado** (migration `0014`) — promove `platform_role='admin'`.
Cadastro/login por senha **não promove** (qualquer um cadastrava o
e-mail do admin com senha própria). Não há endpoint público para
virar admin e
tirar o e-mail da lista **não rebaixa** quem já foi promovido
(rebaixar é manual no banco). Quem não é admin (inclusive `owner` de
tenant) recebe `404` em `/admin/*`; sem token, `401`.

**Tenant suspenso** (`status='suspended'`, via admin): todas as rotas
`/tenants/:id/*` respondem `403`
`{error:{code:"TENANT_SUSPENDED",...}}` para membros (inclusive
leitura e SSE); não-membro continua `404`. Login, `GET /me`,
`GET/POST /tenants` e `/admin/*` seguem funcionando e os dados são
preservados — reativar libera tudo de novo. `plan`
(`trial|basico|pro`) e `trialEndsAt` são informativos nesta fase:
não há suspensão automática por trial vencido nem limite por plano.

`GET /me` (e login/registro/lista de tenants) passa a incluir
`user.platformRole` e, por tenant, `status`, `plan` e `trialEndsAt`
(além de `id/name/slug/role`).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/tenants/:tenantId/dashboard?range=hoje\|7d\|30d&tz=America/Sao_Paulo` | dashboard (ver abaixo); `range` padrão `hoje`, `tz` padrão `America/Sao_Paulo` |
| GET | `/admin/overview` | só admin: tenants/users/orders/volume (hoje e 30d, fuso `America/Sao_Paulo`) |
| GET | `/admin/tenants?search=&status=&plan=&page=1&pageSize=20` | só admin: lista paginada (`pageSize` 1–100), busca em nome/slug, ordenada por `createdAt` desc |
| GET | `/admin/tenants/:id` | só admin: detalhe + membros resumidos |
| PATCH | `/admin/tenants/:id` | só admin: `{status?, plan?, trialEndsAt?}` (`trialEndsAt: null` limpa) → `{tenant}`; auditoria por campo alterado |
| POST | `/tenants/:tenantId/invites` | owner/manager (só owner convida `owner`): `{email, role}` → `201 {invite, token}` |
| GET | `/tenants/:tenantId/invites` | owner/manager: convites pendentes (sem token) |
| DELETE | `/tenants/:tenantId/invites/:inviteId` | owner/manager revoga (`204`); convite de `owner` só owner revoga |
| GET | `/public/invites/:token` | sem auth: `{tenantName, email, role, expiresAt}` |
| POST | `/public/invites/:token/accept` | autenticado; e-mail precisa bater → `201 {ok, tenant, role}` |
| POST | `/auth/forgot` | `{email}` → sempre `200 {ok:true}` (não revela existência) |
| POST | `/auth/reset` | `{token, newPassword}` → `200 {ok:true}`; token inválido/expirado/usado → `400 invalid_token` |

**Dashboard** — acesso: `owner`/`manager` qualquer `range`;
`cashier` só `range=hoje` (`403` nos demais); `waiter`/`kitchen`
`403`; não-membro `404`. Valores em centavos. Vendas = comandas
**fechadas** no período (`closedAt`, total cobrado); períodos são
dias de calendário no `tz` (`7d`/`30d` = últimos 7/30 dias incluindo
hoje; `period.to`/`previousPeriod.to` exclusivos):

```json
{ "range": "hoje", "tz": "America/Sao_Paulo",
  "period": {"from": "...", "to": "..."},
  "previousPeriod": {"from": "...", "to": "..."},
  "sales": {"totalCents": 0, "previousTotalCents": 0,
            "changePct": 50.0, "ordersClosed": 0,
            "previousOrdersClosed": 0, "avgTicketCents": 0},
  "openOrders": {"count": 0, "totalCents": 0},
  "tables": {"occupied": 0, "total": 0},
  "paymentsByMethod": [{"method": "cash", "totalCents": 0, "count": 1}],
  "salesSeries": [{"bucket": "...", "totalCents": 0, "orders": 0}],
  "topProducts": [{"productId": "...", "name": "...",
                   "quantity": 0, "revenueCents": 0}],
  "kitchen": {"itemsByStation": [{"station": "kitchen", "pending": 0,
              "preparing": 0, "ready": 0, "delivered": 0}],
              "avgPrepSeconds": 450.0},
  "cash": {"open": true, "sessionId": "...", "openedAt": "...",
           "expectedCents": 0} }
```

Regras: `changePct` é `null` se o período anterior vendeu 0;
`avgTicketCents` é 0 sem vendas. `salesSeries`: `hoje` por **hora**
(todas as horas do dia até agora, mesmo sem venda), `7d`/`30d` por
**dia**; `bucket` é o ISO do início da hora/dia no `tz`.
`paymentsByMethod` traz só métodos com pagamento no período, com
`cash` **líquido de troco** (a soma bate com `sales.totalCents`);
pagamento estornado não conta. `topProducts` (top 5) é a receita
bruta dos itens das comandas fechadas no período (sem
desconto/taxa). `kitchen.itemsByStation` é o snapshot atual das
comandas abertas (`kitchen`/`bar`/`counter`); `avgPrepSeconds` é a
média `readyAt − startedAt` dos itens que ficaram prontos no período
(`null` sem nenhum). `tables.occupied` = mesas ativas em atendimento
(`occupied`/`waiting_service`/`waiting_order`/`bill_requested`),
`total` = mesas ativas. `cash` sem sessão aberta é só
`{open:false}`; `expectedCents` é o esperado em gaveta da sessão
(mesma conta do resumo de caixa). A agregação é compartilhada
(`src/analytics.ts`): MemoryStore e PgStore buscam as linhas do
período e chamam o mesmo cálculo.

**Admin** — `GET /admin/overview` →
`{tenants:{total,active,suspended,byPlan:{trial,basico,pro}},
users:{total}, orders:{today,last30d},
volumeCents:{today,last30d}}` (comandas fechadas; hoje/30d em
`America/Sao_Paulo`). Item de `/admin/tenants`:
`{id, name, slug, status, plan, trialEndsAt, createdAt,
owner:{id,name,email}|null, membersCount, tablesCount,
lastActivityAt, sales30dCents}` — `owner` é o owner mais antigo,
`lastActivityAt` é a última comanda/auditoria do tenant (ou a
criação), `sales30dCents` soma as fechadas dos últimos 30 dias. O
detalhe adiciona `members:[{userId,name,email,role}]` e o `PATCH`
devolve esse mesmo detalhe em `{tenant}`.

**Convites** — token opaco guardado só como hash, expira em **7
dias**, em claro só na resposta da criação (quem convida compartilha
o link; não há envio de e-mail do convite nesta fase). Novo convite
para o mesmo e-mail revoga o pendente anterior; convidar quem já é
membro → `409`. `invite` = `{id, email, role, expiresAt, createdAt,
createdBy}`. No público, token inválido/expirado/revogado/usado é
sempre `404` genérico; aceite com e-mail divergente → `403`, já
membro → `409`. Rate-limit por IP+token (60/min), mesmo padrão do QR.

**Recuperação de senha** — `POST /auth/forgot` sempre responde
`200 {ok:true}`; se o e-mail existe, cria token (hash, **1h**, só o
mais novo vale) e "envia" pelo adaptador de e-mail
(`src/email.ts`, interface `EmailAdapter`). Hoje só há o adaptador
de **log/dev**: fora de produção ele escreve o link
`{APP_BASE_URL}/redefinir-senha/<token>` no log do servidor; em
produção (`NODE_ENV=production`) sem provedor real configurado, loga
só um aviso **sem link/token** (o e-mail não sai — provedor real
entra implementando `EmailAdapter`). `POST /auth/reset` usa a mesma
política de senha do cadastro, marca o token usado e revoga **todos
os refresh tokens** do usuário (access token já emitido vale até
expirar, ≤15 min). `forgot`/`reset` têm rate-limit por IP+e-mail /
IP+token (10/15 min → `429`).

```bash
# Dashboard de hoje e visão da plataforma
curl -s "localhost:3333/tenants/$TENANT_ID/dashboard?range=7d" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
curl -s localhost:3333/admin/overview \
  -H "Authorization: Bearer $ADMIN_ACCESS_TOKEN"
# Suspender / reativar um estabelecimento
curl -s -X PATCH localhost:3333/admin/tenants/$TENANT_ID \
  -H "Authorization: Bearer $ADMIN_ACCESS_TOKEN" \
  -H 'content-type: application/json' -d '{ "status": "suspended" }'
# Convidar membro por link (token só nesta resposta)
curl -s -X POST localhost:3333/tenants/$TENANT_ID/invites \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'content-type: application/json' \
  -d '{ "email": "garcom@exemplo.com", "role": "waiter" }'
# Esqueci minha senha (resposta sempre genérica)
curl -s -X POST localhost:3333/auth/forgot \
  -H 'content-type: application/json' \
  -d '{ "email": "julio@exemplo.com" }'
```

## Endpoints (customização — settings do tenant e preferências)

Identidade/aparência do estabelecimento e preferências do usuário
(migration `0007`; direção visual em
[`../../docs/ux-referencias.md`](../../docs/ux-referencias.md)).
Linha é opcional: sem linha gravada, a API devolve os defaults.
PUT é **parcial e estrito** (campo desconhecido, ex. `tenantId` →
`400 validation_error`); campo ausente não mexe, `null` limpa onde
aceito. Escrita grava auditoria (`tenant.settings_update` /
`user.preferences_update`, só os nomes dos campos).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/tenants/:tenantId/settings` | qualquer membro → `{settings}` completo (defaults se não houver linha; `displayName` = nome do tenant). Não-membro `404`; tenant suspenso `403 TENANT_SUSPENDED` |
| PUT | `/tenants/:tenantId/settings` | owner/manager (outros papéis `403`); objeto parcial → `{settings}` completo |
| GET | `/me/preferences` | `{preferences:{theme, density, sidebarCollapsed}}` (defaults se não houver) |
| PUT | `/me/preferences` | parcial `{theme?, density?, sidebarCollapsed?}` → `{preferences}` completo |

`settings` = `{tenantId, displayName, logoUrl, accentColor,
defaultTheme, density, serviceFeePercent, qrMessage, showServiceFee,
suggestedTipPercent}`. Valores: `accentColor` ∈
`verde|oliva|terracota|ambar|azul|roxo|rosa|grafite` (padrão
`verde`); `defaultTheme`/`theme` ∈ `light|dark|auto` (padrão
`auto`); `density` ∈ `comfortable|compact` (padrão do tenant `comfortable`);
`serviceFeePercent` número 0–30, aceita decimal (ex. `10.5`, padrão
`10`); `suggestedTipPercent` `null` (padrão, não sugerir) ou inteiro
0–50; `displayName` `null` (usa o nome do tenant) ou 1–80 chars;
`logoUrl` `null` ou URL http(s) até 500 chars; `qrMessage` `null` ou
até 280 chars; `showServiceFee` boolean (padrão `true`).
Preferências: `theme` padrão `auto`, `density` padrão `null`
(herda a do estabelecimento; `null` no PUT limpa a preferência
pessoal), `sidebarCollapsed` padrão `false` — valem em qualquer
tenant e vencem o padrão do estabelecimento no web.

O cardápio público (`GET /public/menu/:token`) inclui o subconjunto
público em `settings`: `{displayName, accentColor, qrMessage,
showServiceFee, serviceFeePercent, suggestedTipPercent}` — sem
tema/densidade/logo nem qualquer dado interno.

```bash
# Customizar o estabelecimento e ler de volta
curl -s -X PUT localhost:3333/tenants/$TENANT_ID/settings \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "accentColor": "terracota", "serviceFeePercent": 10.5,
        "qrMessage": "Bem-vindo! Peça pelo QR." }'
curl -s localhost:3333/tenants/$TENANT_ID/settings \
  -H "Authorization: Bearer $ACCESS_TOKEN"
# Preferências do usuário
curl -s -X PUT localhost:3333/me/preferences \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "theme": "dark", "sidebarCollapsed": true }'
```

## Endpoints (câmeras, edge e alertas — migration 0008)

O edge local (`services/camera-edge`, mini-PC da loja) conta pessoas
por **zona** (polígono normalizado 0–1 sobre o frame, vinculado a uma
mesa) e publica só **eventos** de ocupação/heartbeat — nunca vídeo,
sem reconhecimento facial. O **motor de alertas** no servidor
(`src/alerts.ts`) cruza ocupação + PDV/KDS reais e mantém os alertas:
avalia por evento (ingestão do edge/simulador, mudanças de
comanda/item/mesa/câmera/zona/regras) e numa varredura periódica
(env `ALERT_SCAN_SECONDS`, padrão 60 no server; `0` desliga — nos
testes fica desligada e usa-se `app.evaluateAlerts(tenantId, now)`
com relógio injetado). Dedupe: um alerta aberto por tipo+mesa (ou
tipo+câmera/insumo; `salao_cheio` por tenant); resolve sozinho quando a
condição some, inclusive acknowledged/silenciado. Ack sem silêncio
segura `acknowledged` enquanto a condição persistir; ack com
`silenceMinutes`, expirado o prazo e persistindo a condição, o
**mesmo** alerta volta para `active`. Resolve manual com a condição
presente recria alerta novo na próxima avaliação.

Papéis: leitura de qualquer membro; escrita owner/manager (outros
`403`); não-membro `404`; tenant suspenso `403 TENANT_SUSPENDED`.
Ack/resolve de alerta é operacional: qualquer membro. Escritas
sensíveis auditam (`edge_device.pair/revoke`, `alert_rules.update`,
além de câmera/zona/simulador/ack/resolve).

| Método | Rota | Descrição |
|---|---|---|
| GET/POST | `/tenants/:tenantId/cameras` | lista `{cameras}` / cria `201 {camera}` |
| PATCH/DELETE | `/tenants/:tenantId/cameras/:cameraId` | atualiza `{camera}` / `204` (zonas somem junto) |
| GET/POST | `/tenants/:tenantId/camera-zones` | lista `{zones}` / cria `201 {zone}` |
| PATCH/DELETE | `/tenants/:tenantId/camera-zones/:zoneId` | atualiza `{zone}` / `204` |
| GET | `/tenants/:tenantId/alert-rules` | lista completa dos 8 tipos (defaults se não configurado) |
| PUT | `/tenants/:tenantId/alert-rules` | owner/manager; `{rules:[...]}` parcial por tipo → lista completa |
| GET | `/tenants/:tenantId/alerts?status=` | `active`/`acknowledged`/`resolved`/`all` (padrão: active+acknowledged) |
| POST | `/tenants/:tenantId/alerts/:alertId/ack` | `{silenceMinutes?}` → `{alert}`; resolvido `409` |
| POST | `/tenants/:tenantId/alerts/:alertId/resolve` | resolve manual (idempotente) → `{alert}` |
| GET | `/tenants/:tenantId/occupancy` | último evento por mesa |
| GET/POST | `/tenants/:tenantId/edge-devices` | lista `{devices}` / pareia `201 {device, token}` (token só aqui) |
| DELETE | `/tenants/:tenantId/edge-devices/:deviceId` | revoga o token → `204` (idempotente) |
| POST | `/tenants/:tenantId/simulator/occupancy` | sandbox owner/manager `{tableId, people, confidence?}` → `201 {occupancy}` origem `simulated` |
| POST | `/tenants/:tenantId/simulator/camera` | sandbox `{cameraId, status: online\|offline}` → `{camera}` |
| POST | `/edge/heartbeat` | edge (`x-edge-token`): `{version?, cameras?:[{cameraId,status}]}` |
| POST | `/edge/occupancy` | edge: `{zoneId? \| tableId?, people, confidence?}` (zona resolve a mesa) → `201` |
| POST | `/edge/camera-status` | edge: `{cameraId, status: online\|offline}` |

Câmera = `{id, tenantId, name, areaId|null, rtspHost, rtspPath,
secretRef (mascarado "***" ou null), status:
online|offline|unknown, lastHeartbeatAt|null, createdAt, updatedAt}`.
POST/PATCH aceitam `{name, areaId?, rtspUrl? OU rtspHost/rtspPath,
secretRef?}`; **`rtspUrl` com credencial embutida (`user:pass@`) é
rejeitada com `400`** orientando `secretRef` — a API nunca guarda
senha de câmera em texto claro (fica no cofre local do edge).
Zona = `{id, tenantId, cameraId, tableId, polygon:[{x,y}] 0–1, ≥3
pontos, createdAt, updatedAt}`. Ocupação = `[{tableId, zoneId|null,
people, confidence, source: edge|simulated, updatedAt}]` (só mesas
com algum evento). Alerta = `{id, tenantId, type, tableId|null,
cameraId|null, ingredientId|null, status, severity, message,
createdAt, updatedAt,
resolvedAt|null, acknowledgedBy|null, acknowledgedAt|null,
silencedUntil|null}`. Dispositivo = `{id, tenantId, name,
lastSeenAt|null, version|null, createdAt, revokedAt|null}` (token
guardado só como hash; inválido/revogado na ingestão → `401`;
rate-limit por IP/token; tudo validado contra o tenant do token —
zona/mesa/câmera de outro tenant → `404`).

Regras (defaults): `esperando_atendimento` 5min warning (gente sem
comanda aberta), `esperando_pedido` 15min warning (item
pending/preparing além do limiar), `mesa_vaga` 10min info (zona livre
há limiar mas mesa consta ocupada/comanda aberta sem ninguém),
`mesa_ociosa` 30min info (comanda aberta, gente presente, sem item
novo), `conta_pedida_sem_pagamento` 5min warning, `camera_offline`
3min critical (status offline ou sem heartbeat além do limiar;
câmera que nunca conectou conta desde a criação) e `salao_cheio`
90 info. **Atenção:** em `salao_cheio`, `thresholdMinutes` **não é
tempo — é o percentual (1–100) de mesas ativas com gente** que
dispara o alerta (o nome do campo segue o contrato). SSE ganha
`alert.created`, `alert.updated`, `occupancy.updated` e
`camera.updated` (com `alertId`/`cameraId`/`zoneId`/`tableId`).

```bash
# Parear o mini-PC (token aparece só nesta resposta)
curl -s -X POST localhost:3333/tenants/$TENANT_ID/edge-devices \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "name": "Mini-PC salão" }'
# Ingestão do edge (heartbeat + ocupação por zona)
curl -s -X POST localhost:3333/edge/heartbeat \
  -H "x-edge-token: $EDGE_TOKEN" -H 'content-type: application/json' \
  -d '{ "version": "0.1.0" }'
curl -s -X POST localhost:3333/edge/occupancy \
  -H "x-edge-token: $EDGE_TOKEN" -H 'content-type: application/json' \
  -d '{ "zoneId": "'"$ZONE_ID"'", "people": 2, "confidence": 0.9 }'
```

## Endpoints (fase 6 — delivery, estoque/CMV, financeiro; migration 0009)

> ⚠️ **Canais externos são simulados (sandbox).** Nenhum iFood/99Food/
> WhatsApp real está conectado: o webhook HMAC + o simulador exercitam
> o fluxo inteiro (pedido → KDS → entrega → fechamento → financeiro)
> antes de contratar os canais. O **delivery próprio** (link público
> do tenant) é funcional de ponta a ponta, sem pagamento online
> (pagar na entrega/retirada; o caixa fecha a comanda no PDV).

Papéis: canais, escrita de estoque e financeiro só `owner`/`manager`;
operação de delivery `owner`/`manager`/`cashier`/`waiter` (`kitchen`
só KDS, `403` no delivery); leitura de estoque/ficha sem `waiter`;
não-membro `404`; tenant suspenso `403 TENANT_SUSPENDED`. Escritas
sensíveis auditam. SSE ganha `delivery.updated` e `stock.updated`
(com `deliveryOrderId`/`ingredientId`).

### Delivery — canais, clientes, entregadores, operação

Um canal por tipo por tenant (`ifood`/`99food`/`whatsapp`/`proprio`).
`config` é JSON **sem segredo** validado com zod estrito (chave
desconhecida, ex. `apiKey` colada, = `400`); segredo só via
`secretRef` (volta mascarado `"***"`). Config: `{autoAccept?,
estimatedMinutes?, feePercent? (comissão do canal %), merchantId?
(id da loja no canal, roteia o webhook), productMap? {idExterno:
productId}, minOrderCents?, deliveryFees? [{neighborhood, feeCents}],
defaultFeeCents?, openingHours? [{weekday 0=dom..6, open/close
"HH:MM"}], timezone?, acceptsDelivery?, acceptsPickup?}`. PATCH de
canal com `config` **substitui** a config inteira.

Pedido de delivery nasce com uma comanda `type=delivery` (itens no
KDS por praça, `source=delivery`). A taxa de entrega entra como item
avulso "Taxa de entrega" (`station=none`), para total/fechamento/
financeiro baterem. Máquina de estados:
`received → accepted → preparing → ready → dispatched → delivered`
(retirada: `ready → delivered`), `cancelled` de
`received/accepted/preparing`; transição inválida = `409`. Recusar =
cancelar de `received`. Cancelar cancela a comanda aberta. Entregar
marca os itens entregues e, se `paymentChannel=online` (pago no
canal), **fecha a comanda sozinho** com pagamento do canal (e baixa
de estoque); `on_delivery` o caixa fecha na mão. `autoAccept` na
config faz o pedido nascer `accepted`. Item de canal resolve por
`productMap` → `productId` → nome igual no catálogo → **item avulso
snapshot** (`productId=null`, praça `kitchen`, nome/preço como
vieram). Preço do canal vence o do catálogo quando informado.
Cliente é deduplicado por telefone (só dígitos, único por tenant);
totais do cliente são derivados dos pedidos.

| Método | Rota | Descrição |
|---|---|---|
| GET/POST | `/tenants/:tenantId/delivery/channels` | owner/manager; lista `{channels}` / cria `201 {channel}` (duplicado do tipo `409`) |
| PATCH/DELETE | `/tenants/:tenantId/delivery/channels/:channelId` | owner/manager; `{enabled?, config?, secretRef?}` / `204` (com pedidos `409`: desative) |
| GET | `/tenants/:tenantId/delivery/couriers` | operação (sem kitchen) `{couriers}` |
| POST/PATCH/DELETE | `/tenants/:tenantId/delivery/couriers[/:courierId]` | owner/manager CRUD de entregador |
| GET | `/tenants/:tenantId/customers?q=` | operação; busca por nome/telefone `{customers}` |
| GET | `/tenants/:tenantId/customers/:id` | operação `{customer}` |
| GET | `/tenants/:tenantId/delivery-orders?status=a,b` | operação; `{deliveryOrders}` (mais recentes primeiro) |
| GET | `/tenants/:tenantId/delivery-orders/:id` | operação `{deliveryOrder}` |
| POST | `/tenants/:tenantId/delivery-orders/:id/accept` | operação; `received → accepted` |
| POST | `/tenants/:tenantId/delivery-orders/:id/reject` | operação; `{reason?}` só de `received` |
| POST | `/tenants/:tenantId/delivery-orders/:id/advance` | operação; `{to?}` próximo estado ou destino válido |
| POST | `/tenants/:tenantId/delivery-orders/:id/cancel` | operação; `{reason?}` |
| POST | `/tenants/:tenantId/delivery-orders/:id/assign-courier` | operação; `{courierId\|null}` (inativo `409`) |
| POST | `/tenants/:tenantId/simulator/delivery` | sandbox owner/manager `{channelType, customerName?, phone?, neighborhood?, deliveryFeeCents?, paymentChannel?, items?}` → `201 {deliveryOrder, trackingToken}` marcado `sandbox` (cria o canal se não existir) |
| POST | `/webhooks/delivery/:channelType` | webhook do canal (HMAC, ver abaixo) |

Canal = `{id, tenantId, type, enabled, config, secretRef (mascarado),
hasPublicToken, createdAt, updatedAt}`. Entregador = `{id, tenantId,
name, phone|null, active, createdAt, updatedAt}`. Cliente = `{id,
tenantId, name, phone, address, ordersCount, totalSpentCents,
lastOrderAt|null, createdAt, updatedAt}` (totais derivados).
DeliveryOrder = `{id, tenantId, orderId, channelId, channelType,
externalId|null, customerId|null, fulfillment: delivery|pickup,
address (snapshot), neighborhood|null, deliveryFeeCents,
channelFeePercent (snapshot da comissão), paymentChannel:
online|on_delivery, paymentMethod|null, status, courierId|null,
estimatedMinutes|null, code (ex. OC-7K2P9Q), sandbox, note,
cancelReason|null, receivedAt, acceptedAt|null, preparingAt|null,
readyAt|null, dispatchedAt|null, deliveredAt|null, cancelledAt|null,
createdAt, updatedAt, customer|null, courier|null, order (comanda
detalhada), totalCents}`.

**Webhook** `POST /webhooks/delivery/:channelType`
(`ifood`/`99food`/`whatsapp`): assinatura HMAC-SHA256 hex do corpo
cru no header `x-signature` (aceita prefixo `sha256=`). Segredo:
env `DELIVERY_WEBHOOK_SECRET`; **sem a env, vale o segredo sandbox
documentado `olho-certo-delivery-sandbox-secret`** e o pedido nasce
`sandbox=true`. Assinatura inválida = `401`. Canal resolvido por
`merchantId` (config) ou `tenantId`+tipo; inexistente/desabilitado/
suspenso = `404` genérico. Corpo: `{tenantId?, merchantId?,
externalId, customer:{name, phone, address?}, fulfillment?,
address?, neighborhood?, deliveryFeeCents?, paymentChannel?
(padrão online), paymentMethod?, estimatedMinutes?, note?,
items:[{externalId?, productId?, name?, quantity, unitPriceCents?,
note?}]}`. **Idempotente** por (canal, `externalId`): repetido
devolve `200 {ok, duplicate:true, deliveryOrderId, orderId, code,
status}` sem duplicar; novo = `201` com `duplicate:false`.

### Delivery próprio (link público)

Token público do tenant guardado só como hash (como o QR da mesa);
o token em claro só aparece na geração/rotação, rotacionar invalida
o link antigo. Token inválido = `404` genérico; POSTs e leitura têm
rate-limit por IP+token. Aberto/fechado: canal `enabled` + 
`openingHours` no `timezone` da config (padrão `America/Sao_Paulo`;
sem `openingHours` = sem restrição; janela com `close <= open` vira
a madrugada).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/tenants/:tenantId/delivery/public-token` | owner/manager `{token:null, path:null, exists}` |
| POST | `/tenants/:tenantId/delivery/public-token` | owner/manager gera/rotaciona → `{token, path:/delivery/<token>, exists:true}` (cria canal `proprio` se não existir) |
| GET | `/public/delivery/:token` | cardápio ativo + `{tenant, settings, config:{open, enabled, minOrderCents, deliveryFees, defaultFeeCents, openingHours, timezone, acceptsDelivery, acceptsPickup, estimatedMinutes}, categories, products}` |
| POST | `/public/delivery/:token/orders` | pedido do cliente (ver abaixo) → `201 {deliveryOrder:{id, code, status, fulfillment, estimatedMinutes, subtotalCents, deliveryFeeCents, totalCents}, trackingToken, trackingPath}` |
| GET | `/public/delivery/:token/orders/:trackingToken` | acompanhamento `{code, status, fulfillment, estimatedMinutes, timestamps, items, deliveryFeeCents, totalCents, courier:{name}\|null}` |

POST do pedido: `{name, phone, fulfillment?: delivery|pickup,
address?: {street, number, complement, neighborhood, city,
reference}, paymentMethod?, note?, items:[{productId, quantity,
note?}]}`. Valida: aberto (`409` fechado), aceita entrega/retirada,
pedido mínimo sobre o subtotal dos itens (`400` com
`details {minOrderCents, subtotalCents}`), taxa pelo bairro
(`deliveryFees`, sem acento/caixa; fora da lista vale
`defaultFeeCents`; sem default = `400` bairro não atendido).
Retirada não paga taxa nem exige endereço. Nasce comanda delivery +
`delivery_order` canal `proprio`, `paymentChannel=on_delivery`.
O `trackingToken` (só nesta resposta; hash no banco) é a credencial
do acompanhamento; o `code` é a referência curta p/ falar com a loja.

### Estoque / CMV

Insumo com unidade `g|ml|un`, estoque atual/mínimo (quantidades com
até 3 casas) e **custo médio ponderado em milésimos de centavo por
unidade** (`costMillicentsPerUnit`: farinha a R$ 3,00/kg = 300
centavos/1000 g = `300`). Entrada de mercadoria informa quantidade +
custo total e recalcula o médio ponderado (saldo ≤ 0 não pondera: o
custo novo vale). Ficha técnica por produto define o consumo por
unidade vendida; **ao fechar a comanda**, itens com ficha dão baixa
automática (movimento `saida` valorizado ao custo médio, ligado à
comanda). **Estoque pode ficar negativo** (decisão: a venda nunca
trava; o alerta `estoque_baixo` avisa e a entrada regulariza).
CMV do produto = custo da ficha; CMV do período = soma das baixas
valorizadas (perda é linha à parte). Alerta `estoque_baixo` entra na
central existente: um por insumo ativo no/abaixo do mínimo (ou
negativo), dedupe/auto-resolve como os outros; na regra,
`thresholdMinutes` não se aplica (o limiar é o mínimo do insumo),
`enabled`/`severity` configuráveis.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/tenants/:tenantId/ingredients` | leitura (sem waiter) `{ingredients}` |
| POST | `/tenants/:tenantId/ingredients` | owner/manager `{name, unit, costMillicentsPerUnit?, minStockQuantity?, active?, initialQuantity?, initialTotalCostCents?}` → `201 {ingredient}` (nome duplicado `409`) |
| PATCH/DELETE | `/tenants/:tenantId/ingredients/:id` | owner/manager; excluir em ficha/com movimentos `409` (desative) |
| GET | `/tenants/:tenantId/products/:productId/recipe` | leitura (sem waiter) `{recipe}` com CMV do produto |
| PUT | `/tenants/:tenantId/products/:productId/recipe` | owner/manager `{items:[{ingredientId, quantity}]}` substitui a ficha inteira |
| POST | `/tenants/:tenantId/ingredients/:id/entries` | owner/manager `{quantity, totalCostCents, reason?}` entrada + custo médio → `201 {ingredient, movement}` |
| POST | `/tenants/:tenantId/ingredients/:id/movements` | owner/manager `{type: ajuste\|perda, quantity, reason}` (ajuste = delta com sinal; perda positiva) |
| GET | `/tenants/:tenantId/stock/movements?ingredientId=&type=&from=&to=` | owner/manager `{movements}` |
| GET | `/tenants/:tenantId/stock/cmv?from=&to=&tz=` | owner/manager CMV do período (ver financeiro p/ período) |

Insumo = `{id, tenantId, name, unit, costMillicentsPerUnit,
costCentsPerUnit, stockQuantity, minStockQuantity, stockValueCents,
lowStock, active, createdAt, updatedAt}`. Receita = `{productId,
productName, priceCents, items:[{ingredientId, ingredientName, unit,
quantity, costMillicentsPerUnit, costMillicents, costCents}],
cmvMillicents, cmvCents, cmvPercent|null}`. Movimento = `{id,
tenantId, ingredientId, type: entrada|saida|ajuste|perda, quantity,
unitCostMillicents, totalCostCents, reason, orderId|null, createdBy,
createdAt}`.

### Financeiro / DRE (owner/manager)

**Decisão: receita de venda é derivada das comandas fechadas**
(`closedAt` no período, total cobrado) — não é duplicada em
lançamento. Lançamento financeiro é o manual (contas a
pagar/receber, outras receitas/despesas). Lançamento com
`origin=venda|canal` é informativo/conciliação e fica **fora** das
somas de DRE/fluxo/CSV (contar os dois lados duplicaria). A comissão
estimada do canal (snapshot `channelFeePercent` do pedido sobre o
total) entra no DRE como custo de canal. DRE usa competência
(venda no fechamento, lançamento no `dueDate`); fluxo usa caixa
(lançamento no `paidAt`). Período `?from=YYYY-MM-DD&to=YYYY-MM-DD&
tz=` (padrão: últimos 30 dias até hoje em `America/Sao_Paulo`;
máximo 366 dias). Vendas por canal: `salao` (mesa), `balcao`,
`retirada` (takeout ou pickup do próprio), `ifood`/`99food`/
`whatsapp`/`proprio`, `delivery` (comanda delivery aberta na mão,
sem canal).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/tenants/:tenantId/finance/entries?type=&status=open\|paid&from=&to=&category=` | lista `{entries}` por vencimento |
| POST | `/tenants/:tenantId/finance/entries` | cria `201 {entry}` |
| PATCH/DELETE | `/tenants/:tenantId/finance/entries/:id` | atualiza (ex. baixar: `{paidAt, paymentMethod}`) / `204` |
| GET | `/tenants/:tenantId/finance/accounts?tz=` | contas em aberto `{today, payable, receivable}` cada lado `{entries (com overdue), count, totalCents, overdueCount, overdueCents, dueNext7DaysCents}` |
| GET | `/tenants/:tenantId/finance/dre?from=&to=&tz=` | DRE simplificado do período |
| GET | `/tenants/:tenantId/finance/cash-flow?from=&to=&tz=` | fluxo por dia `{days:[{date, inflowCents, outflowCents, balanceCents, accumulatedCents}], totalInflowCents, totalOutflowCents, balanceCents}` |
| GET | `/tenants/:tenantId/finance/sales-by-channel?from=&to=&tz=` | `{channels:[{channel, orders, grossCents, avgTicketCents, feePercent, estimatedFeeCents, netCents}], totalGrossCents, totalEstimatedFeeCents, totalNetCents}` |
| GET | `/tenants/:tenantId/finance/export.csv?from=&to=&tz=` | CSV `text/csv` (separador `;`, vendas + lançamentos manuais por competência) |

Lançamento = `{id, tenantId, type: receita|despesa, category,
description, amountCents, dueDate, paidAt|null, paymentMethod|null,
origin: manual|venda|canal, orderId|null, createdBy, status:
open|paid, createdAt, updatedAt}`. DRE = `{period, ordersClosed,
grossRevenueCents, subtotalCents, discountsCents, serviceFeesCents,
deliveryFeesCents, otherRevenueCents, totalRevenueCents, cmvCents,
lossCents, grossProfitCents, channelFeesCents,
expensesByCategory:[{category, totalCents}], totalExpensesCents,
resultCents}`. CMV do período (`/stock/cmv`) = `{period, cmvCents,
lossCents, grossRevenueCents, cmvPercentOfSales|null,
byIngredient:[{ingredientId, ingredientName, unit, quantity,
cmvCents, lossCents}]}`.

```bash
# Canal iFood simulado + pedido pelo webhook (assinado com o sandbox)
curl -s -X POST localhost:3333/tenants/$TENANT_ID/delivery/channels \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "type": "ifood", "config": { "feePercent": 12, "merchantId": "loja-123" } }'
# (assine o corpo cru com HMAC-SHA256 e o segredo sandbox do README)
curl -s -X POST localhost:3333/webhooks/delivery/ifood \
  -H 'content-type: application/json' -H "x-signature: <hmac-hex>" \
  -d '{ "merchantId": "loja-123", "externalId": "ifood-1001",
        "customer": { "name": "Maria", "phone": "11977776666" },
        "deliveryFeeCents": 500,
        "items": [{ "name": "Pizza", "quantity": 1, "unitPriceCents": 5000 }] }'
# Ou sem assinar nada: simulador sandbox (owner/manager)
curl -s -X POST localhost:3333/tenants/$TENANT_ID/simulator/delivery \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "channelType": "ifood" }'
# Link do delivery próprio
curl -s -X POST localhost:3333/tenants/$TENANT_ID/delivery/public-token \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

## Endpoints (reservas e fila de espera — migration 0017)

Detalhe completo em `docs/reservas-fila.md`. Configurar e girar o
link público: owner/manager com senha completa; operar:
owner/manager/cashier/waiter; cozinha sem acesso. Capacidade em
pessoas por janela `[horário, horário+duração)` contando pendentes
+ confirmadas (pendente segura lugar), conferida atomicamente no
store (advisory lock por tenant no Postgres); override só de
gerente. Avisos ao cliente são **simulados** (`guest_notifications`).
Eventos SSE: `reservation.updated`, `waitlist.updated`. Alerta
`mesa_vaga` aberto + fila aguardando inclui `waitlistSuggestion`
em `GET /alerts` (cozinha recebe `null`) e `freeTableAlerts` em
`GET /waitlist` — chamar continua sendo clique humano.

| Método | Rota | Descrição |
|---|---|---|
| GET/PUT | `/tenants/:tenantId/reservations/config` | config (defaults sem linha); PUT owner/manager |
| GET/POST | `/tenants/:tenantId/reservations/public-token` | estado do link / gerar-girar → `{token, path:/reservar/<token>, exists:true}` |
| GET | `/tenants/:tenantId/reservations?date=` ou `?from=&to=&status=` | agenda (período máx. 62 dias) |
| POST | `/tenants/:tenantId/reservations` | anotar reserva (equipe; fora da grade ok) |
| GET/PATCH | `/tenants/:tenantId/reservations/:id` | detalhe c/ notificações / editar ativa |
| POST | `/tenants/:tenantId/reservations/:id/confirm\|seat\|no-show\|cancel` | sentar abre comanda na mesa; no-show após tolerância (`force` p/ exceção) |
| GET | `/tenants/:tenantId/waitlist?includeFinished=true` | `{entries, summary, freeTables, freeTableAlerts}` |
| POST | `/tenants/:tenantId/waitlist` | adicionar presencial (telefone opcional) |
| PATCH | `/tenants/:tenantId/waitlist/:id` | editar entrada ativa |
| POST | `/tenants/:tenantId/waitlist/call-next` | chamar próximo (aceita `tableId` de contexto) |
| POST | `/tenants/:tenantId/waitlist/:id/call\|requeue\|seat\|cancel` | chamar/rechamar, voltar p/ fila, sentar abrindo comanda, cancelar |
| GET | `/public/reservations/:token` | casa + config pública + estado da fila |
| GET | `/public/reservations/:token/availability?date=&partySize=` | slots reais c/ lugares restantes e motivo |
| POST | `/public/reservations/:token/reservations` | reservar → `201 {reservation, trackingToken, trackingPath}` |
| GET/POST | `/public/reservations/:token/reservations/:trackingToken[/cancel]` | acompanhar / cancelar pelo link |
| POST | `/public/reservations/:token/waitlist` | entrar na fila virtual → `201 {entry, trackingToken, trackingPath}` |
| GET/POST | `/public/reservations/:token/waitlist/:trackingToken[/cancel]` | posição/estimativa/chamado / sair da fila |

Público: token inválido, tenant suspenso e tracking de outra casa
= `404` genérico; rate-limit por IP+token e 5 criações
válidas/15 min por IP+telefone; telefone validado (8–15 dígitos).

## Exemplos

```bash
# Registrar (cria o estabelecimento e o dono)
curl -s -X POST localhost:3333/auth/register -H 'content-type: application/json' -d '{
  "tenantName": "Bar do Julio", "name": "Julio Silva",
  "email": "julio@exemplo.com", "password": "senha-forte-123" }'

# Login
curl -s -X POST localhost:3333/auth/login -H 'content-type: application/json' -d '{
  "email": "julio@exemplo.com", "password": "senha-forte-123" }'

# Quem sou eu / meus estabelecimentos
curl -s localhost:3333/me -H "Authorization: Bearer $ACCESS_TOKEN"

# Adicionar membro (a pessoa precisa já ter conta)
curl -s -X POST localhost:3333/tenants/$TENANT_ID/members \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "email": "garcom@exemplo.com", "role": "waiter" }'

# Renovar sessão (rotaciona o refresh)
curl -s -X POST localhost:3333/auth/refresh -H 'content-type: application/json' \
  -d "{ \"refreshToken\": \"$REFRESH_TOKEN\" }"

# Catálogo: categoria + produto (preço em centavos)
curl -s -X POST localhost:3333/tenants/$TENANT_ID/categories \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "name": "Bebidas", "sortOrder": 1 }'
curl -s -X POST localhost:3333/tenants/$TENANT_ID/products \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "name": "Suco de laranja", "priceCents": 1200,
        "categoryId": "'"$CATEGORY_ID"'", "station": "bar" }'
curl -s "localhost:3333/tenants/$TENANT_ID/products?active=true&q=suco" \
  -H "Authorization: Bearer $ACCESS_TOKEN"

# Salão: área + mesa, e arrastar a mesa no mapa (PATCH posX/posY)
curl -s -X POST localhost:3333/tenants/$TENANT_ID/areas \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "name": "Salão" }'
curl -s -X POST localhost:3333/tenants/$TENANT_ID/tables \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "label": "Mesa 1", "seats": 4, "shape": "round",
        "areaId": "'"$AREA_ID"'", "posX": 10, "posY": 20 }'
curl -s -X PATCH localhost:3333/tenants/$TENANT_ID/tables/$TABLE_ID \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' \
  -d '{ "posX": 42.5, "posY": 17 }'
```

## Estrutura

```
migrations/        SQL versionado (0001 fundação, 0002 catálogo+salão,
                   0003 unicidade case-insensitive de nomes/label,
                   0004 comandas/itens/pagamentos/caixa/token QR,
                   0005 integrações/intents/fiscal/print + NCM/CFOP/CSOSN,
                   0006 platform_role/status/plano/convites/reset,
                   0007 tenant_settings/user_preferences,
                   0008 câmeras/zonas/edge/ocupação/alertas,
                   0009 delivery/estoque-CMV/financeiro,
                   0010 planos/assinaturas/cobrança simulada,
                   0011 cardápio interativo, 0012 PIN de terminal,
                   0013 TOTP do admin, 0014 login Google + PIN 8)
src/app.ts         rotas Fastify + autorização por papel + CORS
src/store.ts       interface de persistência
src/pg-store.ts    PostgreSQL (produção, DATABASE_URL)
src/memory-store.ts memória (testes/experimento)
src/security.ts    scrypt, JWT HS256, refresh tokens, ticket SSE
src/events.ts      barramento SSE em memória (pub/sub futuro)
src/integrations.ts adaptadores fase 4: BR Code Pix, TEF/fiscal
                   simulados, snapshot fiscal/DANFE, ESC/POS, HMAC
src/analytics.ts   fase 5: períodos por fuso + agregação compartilhada
                   do dashboard/admin (MemoryStore e PgStore)
src/google-auth.ts login Google: PKCE, state cifrado, validação
                   do id_token RS256 via JWKS (deps injetáveis)
src/email.ts       fase 5: EmailAdapter + implementação log/dev
                   (link de recuperação só fora de produção)
src/delivery.ts    fase 6: máquina de estados do delivery, horário
                   do link público, taxa por bairro, telefone/código
src/finance.ts     fase 6: DRE/fluxo/contas/vendas por canal/CSV
                   (receita derivada das comandas fechadas)
src/alerts.ts      motor de alertas: 8 regras cruzando ocupação
                   (edge/simulador) + PDV/KDS, dedupe/ack/silêncio,
                   evaluateAlerts(tenantId, now) injetável
src/migrate.ts     runner de migrations
test/api.test.ts   testes de auth, isolamento e papéis
test/catalog-salon.test.ts  testes de catálogo/salão, isolamento e CORS
test/orders-pdv-kds.test.ts  fase 3: fluxo, papéis, QR, caixa, SSE
test/payments-fiscal.test.ts fase 4: BR Code, webhook, TEF, fiscal,
                   impressão, isolamento (store em memória)
test/platform-dashboard.test.ts fase 5: dashboard, admin/suspensão,
                   convites, recuperação de senha (store em memória)
test/tenant-settings.test.ts customização: settings do tenant,
                   preferências, papéis/isolamento, menu público QR
test/camera-alerts.test.ts câmeras/zonas, pareamento/ingestão do
                   edge, 8 regras com relógio injetado, dedupe,
                   ack/silêncio, simulador, SSE (store em memória)
test/delivery-stock-finance.test.ts fase 6: webhook idempotente,
                   fluxo delivery, link público, CMV/alerta de
                   estoque, DRE/fluxo/canal/CSV, papéis/isolamento
```
