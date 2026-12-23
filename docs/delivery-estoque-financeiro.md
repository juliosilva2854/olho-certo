# Olho Certo — delivery, estoque/CMV e financeiro (fase 6)

> Fase 6 implementada (migration `0009_delivery_stock_finance.sql`):
> canais de delivery (iFood, 99Food, WhatsApp **simulados** + delivery
> próprio **funcional** pelo link público), entregadores, clientes,
> estoque com ficha técnica/CMV e financeiro com DRE. API e web foram
> construídas em paralelo e integradas depois: o contrato abaixo é o
> real da API, e o web (`apps/web/src/resources.ts`) traduz a UI para
> ele. 62 testes de API passando (8 novos da fase 6).
>
> ⚠️ **Nenhum marketplace real está conectado.** iFood/99Food/WhatsApp
> entram por webhook HMAC + simulador sandbox; o que falta para plugar
> os reais está no fim deste documento. O delivery próprio (link da
> loja) já funciona de ponta a ponta.

## Delivery

### Canais

Um canal por tipo por tenant (`ifood`, `99food`, `whatsapp`,
`proprio`), gerenciado por owner/manager:

- `GET/POST /tenants/:id/delivery/channels`
- `PATCH/DELETE /tenants/:id/delivery/channels/:channelId`
  (não há PUT em massa; salvar no web faz POST/PATCH por canal)
- Canal: `{ id, type, enabled, config, secretRef, hasPublicToken }`.
  `secretRef` volta mascarado (`"***"`); segredo nunca vai na config.
- `config` é **estrita** (chave desconhecida = 400) e o PATCH
  **substitui a config inteira** (não mescla):

  | Campo | Uso |
  |---|---|
  | `autoAccept` | pedido nasce `accepted` em vez de `received` |
  | `estimatedMinutes` | tempo estimado padrão |
  | `feePercent` | comissão % do canal (snapshot no pedido; DRE/vendas por canal) |
  | `merchantId` | id da loja no canal (roteia o webhook) |
  | `productMap` | mapa id externo do item → `productId` do catálogo |
  | `minOrderCents` | pedido mínimo (delivery próprio) |
  | `deliveryFees` | `[{ neighborhood, feeCents }]` taxa por bairro |
  | `defaultFeeCents` | taxa p/ bairro fora da lista; `null`/ausente = bairro **não atendido** |
  | `openingHours` | `[{ weekday, open, close }]` (0=domingo; `close <= open` vira a madrugada; vazio = sem restrição) |
  | `timezone` | fuso do horário (padrão `America/Sao_Paulo`) |
  | `acceptsDelivery` / `acceptsPickup` | entrega e/ou retirada no link próprio |

  Na tela, o horário é um par abre/fecha que vira `openingHours` com o
  mesmo horário **todos os dias** ao salvar (horários variados por dia
  só via API, e salvar pela tela uniformiza). `merchantId`/`productMap`
  ainda não têm UI, mas fazem round-trip para o PATCH não apagá-los.

### Pedidos

- `GET /tenants/:id/delivery-orders?status=` e `GET .../:id`
- Ações: `POST .../delivery-orders/:id/accept|reject|advance|cancel`
  e `POST .../assign-courier` (`{ courierId }`, `null` remove)
- Status: `received → accepted → preparing → ready → dispatched →
  delivered`; `cancelled` a partir de received/accepted/preparing
  (recusar = cancelar um `received`; retirada vai de `ready` direto a
  `delivered`). Transição inválida = 409.
- O pedido de delivery é uma **comanda** (`order` aninhado na resposta,
  com `customer`/`courier`): itens caem no KDS por praça, a taxa de
  entrega entra como item, e ao entregar a comanda fecha (paga no canal
  quando `paymentChannel=online`; pagar na entrega quando
  `on_delivery`), o que dispara a baixa de estoque e entra no
  financeiro. Resposta traz `code` curto (ex.: `OC-7K2P9Q`), `sandbox`,
  `totalCents`, `deliveryFeeCents`, `channelType`, `fulfillment`.
- Item vindo de canal resolve por `productMap` → `productId` → nome
  igual no catálogo → item avulso snapshot (sem ficha técnica).
- Tempo real: SSE `delivery.updated` com `{ deliveryOrderId, orderId }`.
- Entregadores: `GET/POST/PATCH/DELETE /tenants/:id/delivery/couriers[/:id]`
  (só nome/telefone/ativo). Clientes: `GET /tenants/:id/customers?q=`
  (deduplicados por telefone, com pedidos/total gasto derivados).

### Entrada de pedidos externos (sandbox)

- **Simulador** (owner/manager): `POST /tenants/:id/simulator/delivery`
  `{ channelType }` injeta pedido sandbox do canal (cria o canal se não
  existir; canal desligado = 409). É o botão da aba Canais no web.
- **Webhook**: `POST /webhooks/delivery/:channelType` com assinatura
  HMAC-SHA256 (`x-signature`) sobre o corpo cru e idempotência por
  `externalId` (repetir devolve `duplicate: true`, sem duplicar).
  Sem `DELIVERY_WEBHOOK_SECRET` vale o segredo sandbox documentado e o
  pedido nasce `sandbox`. Canal resolvido por `merchantId` da config
  ou `tenantId` + tipo; canal inexistente/desligado = 404 genérico.

### Delivery próprio (link público)

- Token: `GET/POST /tenants/:id/delivery/public-token` — o POST gera/
  rotaciona e devolve `{ token, path, exists }` **uma única vez** (só o
  hash fica guardado); o GET só diz se existe. Rotacionar invalida o
  link anterior na hora. Link da loja: `/delivery/:token`.
- `GET /public/delivery/:token` → `{ tenant, settings, config,
  categories, products }`, com `config.open` calculado do horário.
- `POST /public/delivery/:token/orders` com
  `{ name, phone, fulfillment, address, paymentMethod, note, items }`:
  o endereço é estruturado e o **bairro vai em
  `address.neighborhood`** — é dele que a API extrai a taxa
  (`deliveryFees`, sem acento/caixa, ou `defaultFeeCents`). Valida
  aberto, entrega/retirada aceita, pedido mínimo e bairro atendido.
  Responde `{ deliveryOrder, trackingToken, trackingPath }`.
- Acompanhamento: `GET /public/delivery/:token/orders/:trackingToken`
  (link `/delivery/:token/orders/:trackingToken`). O web guarda
  token da loja + `trackingToken` no aparelho do cliente e oferece
  copiar o link. O código curto (`OC-...`) é só referência de exibição,
  não credencial.

## Estoque e CMV

- Insumos: `GET/POST /tenants/:id/ingredients`,
  `PATCH/DELETE .../:id`. Unidade é `g`, `ml` ou `un` — a UI mostra
  custo por kg/litro/unidade e converte. Custo é **milésimos de
  centavo por unidade** (`costMillicentsPerUnit`): farinha a
  R$ 4,00/kg = 400 milésimos/g. Criação aceita
  `initialQuantity`/`initialTotalCostCents` (vira movimento de entrada).
- **Entrada** de mercadoria: `POST .../ingredients/:id/entries`
  `{ quantity, totalCostCents, reason? }` — recalcula o **custo médio
  ponderado**. Na tela, informar o custo da compra por kg/litro (ou
  deixar vazio = custo atual) vira o `totalCostCents`.
- **Ajuste/perda**: `POST .../ingredients/:id/movements`
  `{ type: "ajuste"|"perda", quantity, reason }` (motivo obrigatório).
  Atenção à semântica: no ajuste, `quantity` é o **delta com sinal**,
  não o saldo final — a tela pede o saldo contado e envia a diferença
  (delta zero não é enviado). Perda é quantidade positiva baixada.
- Ficha técnica: `GET/PUT /tenants/:id/products/:productId/recipe`
  (quantidade do insumo por unidade do produto; resposta traz CMV da
  ficha e %). No **fechamento da comanda**, cada item com ficha baixa o
  estoque (`saida` valorizada pelo custo médio) — saldo pode ficar
  negativo (venda não trava; o alerta `estoque_baixo` avisa).
- Movimentações: `GET /tenants/:id/stock/movements` (filtros
  `ingredientId`, `type`, `from`, `to`). CMV do período:
  `GET /tenants/:id/stock/cmv?from=&to=&tz=` → `cmvCents`, `lossCents`,
  `grossRevenueCents`, `cmvPercentOfSales`, `byIngredient`.
  SSE `stock.updated` em entrada/ajuste/perda.
- Papéis: escrita e CMV/movimentações owner/manager; leitura de
  insumos/ficha também cashier/kitchen (waiter não vê custo).

## Financeiro

Só owner/manager. **Receita de venda é derivada das comandas
fechadas** — lançamento manual é só conta a pagar/receber e outras
receitas/despesas; lançamento com `origin` `venda`/`canal` é
informativo e fica fora das somas (não duplica a receita). A comissão
estimada do canal (snapshot `feePercent` do pedido) entra no DRE como
custo de canal, sem lançamento manual.

- Lançamentos: `GET/POST /tenants/:id/finance/entries`,
  `PATCH/DELETE .../entries/:id` com
  `{ type: "receita"|"despesa", category, description, amountCents,
  dueDate, paidAt, paymentMethod }` (datas `YYYY-MM-DD`; `paidAt`
  vazio = em aberto; categoria é obrigatória).
- `GET .../finance/accounts` — contas a pagar/receber em aberto, com
  vencidas e vencendo em 7 dias.
- `GET .../finance/dre?from=&to=&tz=` — competência: venda pelo
  fechamento, lançamento pelo vencimento. Linhas: receita bruta,
  outras receitas, CMV, perdas, taxas de canal, despesas por
  categoria, resultado.
- `GET .../finance/cash-flow?from=&to=&tz=` — caixa por dia (venda pelo
  fechamento, lançamento pela data de pagamento).
- `GET .../finance/sales-by-channel?from=&to=&tz=` — salão, balcão,
  retirada, ifood, 99food, whatsapp, proprio (bruto, taxa estimada,
  líquido, ticket médio).
- `GET .../finance/export.csv?from=&to=&tz=` — CSV `;` com BOM
  (Excel pt-BR): vendas fechadas + lançamentos por competência.
- No web, o período hoje/7d/30d vira `from`/`to`/`tz` e o resumo é
  montado de dre + cash-flow + sales-by-channel + accounts. Não há
  evento SSE financeiro: a tela recarrega no polling de reserva.

## Para plugar os canais reais

### iFood

1. **Credenciamento**: conta no Portal do Parceiro iFood e cadastro da
   aplicação no iFood Developer (client id/secret, ambiente de
   homologação primeiro). A loja precisa autorizar a integração
   (merchant id por loja → `config.merchantId`).
2. **OAuth**: fluxo de autorização do merchant (authorization code /
   user code conforme o módulo) e renovação de access token; guardar
   refresh token fora da config (`secretRef` → cofre), nunca em claro.
3. **Pedidos**: polling de eventos (`/events:polling` + acknowledgment)
   ou webhook, conforme o módulo contratado; mapear o payload real
   (itens, complementos, taxas, pagamento online/na entrega) para o
   formato interno do webhook atual, com `productMap` ligando o id do
   item no iFood ao produto do catálogo. Idempotência por
   `externalId` já existe.
4. **Ações de volta**: confirmar, despachar, cancelar e pedir
   cancelamento pela API do iFood a partir das transições internas
   (hoje `accept/advance/cancel` só mudam o estado local).
5. **Cardápio/preço/disponibilidade**: sincronizar catálogo e pausar
   loja/item (módulo de catálogo), e tratar o status da loja
   (aberta/fechada) no canal.
6. Homologação com a iFood antes de produção, incluindo testes de
   cancelamento, atraso e pedido de teste.

### 99Food

Mesmo desenho, com o credenciamento e a documentação da 99Food/Keeta:
aplicação + credenciais, autorização por loja (`merchantId`), webhook
ou polling de pedidos com assinatura própria, mapeamento de itens/
taxas/pagamento, ações de confirmação/cancelamento de volta e
homologação. O adaptador interno já isola o formato: entra um
tradutor payload 99Food → webhook interno + cliente de ações.

### WhatsApp

- **WhatsApp Business Platform (Meta)**: número comercial verificado,
  app no Meta for Developers, token permanente (System User) guardado
  via `secretRef`, webhook de mensagens com verificação e assinatura
  (`X-Hub-Signature-256`).
- Fluxo: conversa guiada (cardápio → itens → endereço → pagamento)
  ou link do delivery próprio enviado na conversa; pedido fechado vira
  `delivery_order` do canal `whatsapp` pelo mesmo caminho interno.
  Mensagens fora da janela de 24h exigem template aprovado.
- Alternativa mais simples p/ começar: divulgar o link do delivery
  próprio no WhatsApp da loja (já funciona, sem custo de API) e só
  automatizar a conversa depois.

### Pendências honestas

- PostgreSQL real ainda não exercitado neste ambiente (migration 0009
  e PgStore revisados; testes e smoke rodam no MemoryStore): aplicar
  `npm run migrate` num Postgres 16 e repetir o fluxo antes de
  produção — vale para todas as fases, não só a 6.
- Horário do delivery próprio na tela é uniforme todos os dias
  (abrir/fechar); grade por dia da semana só via API.
- `merchantId`/`productMap`/`secretRef` de canal não têm UI ainda
  (configuração via API); entregador não tem veículo/placa (a API não
  guarda — campo removido da tela na integração).
- Fidelidade, BI multi-loja e conciliação automática de repasses dos
  marketplaces (arquivo de repasse × taxa estimada) ficam para depois.
- DRE é gerencial simplificado: não substitui a contabilidade (sem
  impostos sobre venda, folha detalhada ou depreciação).
