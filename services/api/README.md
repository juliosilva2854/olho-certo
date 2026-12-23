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
npm install
cp .env.example .env        # ajuste DATABASE_URL e JWT_SECRET
export $(grep -v '^#' .env | xargs)   # ou use seu gerenciador de env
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
- Respostas: `{category}` = `{id, name, sortOrder, active, productCount,
  createdAt, updatedAt}`; `{product}` = `{id, categoryId, name, description,
  priceCents, station, active, createdAt, updatedAt}`; `{area}` = `{id,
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
| GET | `/public/menu/:token` | cardápio público da mesa (sem auth): `{tenant:{name}, table:{label}, categories[], products[]}` só ativos |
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
  quantity, note, station, status, source, createdAt, startedAt,
  readyAt, deliveredAt, cancelledAt}`. Praça `none` nasce `delivered`
  (não passa por preparo); as demais nascem `pending`.
- **Pagamento** `{id, orderId, method: cash|pix|card|other,
  amountCents, createdAt}`.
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
  `details {totalCents, paidCents, remainingCents}`.
  `changeCents = pago − total` (calculado sempre).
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


### CORS

O web dev roda em `http://localhost:5173` e chama a API em `:3333`. As
origens liberadas vêm de `CORS_ORIGINS` (lista separada por vírgula; padrão
`http://localhost:5173`), com métodos `GET/POST/PATCH/DELETE/OPTIONS` e
headers `Authorization`/`Content-Type`. Origem fora da lista não recebe
headers de liberação.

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
                   0004 comandas/itens/pagamentos/caixa/token QR)
src/app.ts         rotas Fastify + autorização por papel + CORS
src/store.ts       interface de persistência
src/pg-store.ts    PostgreSQL (produção, DATABASE_URL)
src/memory-store.ts memória (testes/experimento)
src/security.ts    scrypt, JWT HS256, refresh tokens, ticket SSE
src/events.ts      barramento SSE em memória (pub/sub futuro)
src/migrate.ts     runner de migrations
test/api.test.ts   testes de auth, isolamento e papéis
test/catalog-salon.test.ts  testes de catálogo/salão, isolamento e CORS
test/orders-pdv-kds.test.ts  fase 3: fluxo, papéis, QR, caixa, SSE
```
