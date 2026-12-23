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
                   0003 unicidade case-insensitive de nomes/label)
src/app.ts         rotas Fastify + autorização por papel + CORS
src/store.ts       interface de persistência
src/pg-store.ts    PostgreSQL (produção, DATABASE_URL)
src/memory-store.ts memória (testes/experimento)
src/security.ts    scrypt, JWT HS256, refresh tokens
src/migrate.ts     runner de migrations
test/api.test.ts   testes de auth, isolamento e papéis
test/catalog-salon.test.ts  testes de catálogo/salão, isolamento e CORS
```
