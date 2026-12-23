import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";
import {
  SANDBOX_DELIVERY_WEBHOOK_SECRET, signWebhookPayload,
} from "../src/integrations.js";

// Fase 6: delivery (canais simulados + link próprio), estoque/CMV e
// financeiro/DRE. Store em memória, sem provedor real: webhook usa o
// segredo sandbox documentado.

type App = ReturnType<typeof buildApp>;

function setup() {
  const store = new MemoryStore();
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
  });
  return { store, app };
}

let seq = 0;
async function register(app: App, tenantName = "Pizzaria do Julio") {
  seq += 1;
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName, name: `Pessoa ${seq}`,
      email: `pessoa${seq}@exemplo.com`, password: "senha-forte-123",
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  return {
    ...body,
    auth: { authorization: `Bearer ${body.accessToken}` },
    email: `pessoa${seq}@exemplo.com`,
  };
}
type Person = Awaited<ReturnType<typeof register>>;
type Auth = Record<string, string>;

async function addMember(
  app: App, owner: Person, member: Person, role: string,
) {
  const res = await app.inject({
    method: "POST", url: `/tenants/${owner.tenant.id}/members`,
    headers: owner.auth, payload: { email: member.email, role },
  });
  assert.equal(res.statusCode, 201, res.body);
}

const post = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "POST", url, headers: auth, payload });
const get = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "GET", url, headers: auth });
const put = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "PUT", url, headers: auth, payload });
const patch = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "PATCH", url, headers: auth, payload });
const del = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "DELETE", url, headers: auth });

async function makeProduct(
  app: App, owner: Person, name: string, priceCents: number,
  station = "kitchen",
) {
  const res = await post(app, `/tenants/${owner.tenant.id}/products`,
    owner.auth, { name, priceCents, station });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().product;
}

async function makeChannel(
  app: App, owner: Person, type: string, config: object = {},
) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/delivery/channels`, owner.auth,
    { type, enabled: true, config });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().channel;
}

function webhookDelivery(
  app: App, channelType: string, payload: object,
  secret = SANDBOX_DELIVERY_WEBHOOK_SECRET,
) {
  const rawBody = JSON.stringify(payload);
  return app.inject({
    method: "POST", url: `/webhooks/delivery/${channelType}`,
    headers: {
      "content-type": "application/json",
      "x-signature": signWebhookPayload(secret, rawBody),
    },
    payload: rawBody,
  });
}

const todaySP = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

test("canais/entregadores: CRUD, config estrita sem segredo, secretRef mascarado, papéis e isolamento", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiter, "waiter");
  const outsider = await register(app, "Outro Bar");
  const base = `/tenants/${owner.tenant.id}`;

  const channel = await makeChannel(app, owner, "ifood", {
    autoAccept: false, feePercent: 12, merchantId: "loja-123",
  });
  assert.equal(channel.type, "ifood");
  assert.equal(channel.config.feePercent, 12);
  assert.equal(channel.secretRef, null);

  // secretRef volta mascarado; config com segredo colado = 400.
  const withSecret = await patch(
    app, `${base}/delivery/channels/${channel.id}`, owner.auth,
    { secretRef: "env:IFOOD_SECRET" });
  assert.equal(withSecret.statusCode, 200, withSecret.body);
  assert.equal(withSecret.json().channel.secretRef, "***");
  const secretInConfig = await post(
    app, `${base}/delivery/channels`, owner.auth,
    { type: "99food", config: { apiKey: "segredo-colado" } });
  assert.equal(secretInConfig.statusCode, 400, secretInConfig.body);

  // Um canal por tipo: duplicado = 409.
  const duplicate = await post(
    app, `${base}/delivery/channels`, owner.auth, { type: "ifood" });
  assert.equal(duplicate.statusCode, 409, duplicate.body);

  // Waiter não gerencia canal (403); não-membro = 404.
  assert.equal((await get(
    app, `${base}/delivery/channels`, waiter.auth)).statusCode, 403);
  assert.equal((await get(
    app, `${base}/delivery/channels`, outsider.auth)).statusCode, 404);
  assert.equal((await patch(
    app, `${base}/delivery/channels/${channel.id}`, outsider.auth,
    { enabled: false })).statusCode, 404);

  // Entregador: owner cria, waiter lê (p/ atribuir), waiter não cria.
  const courierRes = await post(
    app, `${base}/delivery/couriers`, owner.auth,
    { name: "Carlos Moto", phone: "(11) 98888-7777" });
  assert.equal(courierRes.statusCode, 201, courierRes.body);
  const courier = courierRes.json().courier;
  assert.equal(courier.phone, "11988887777");
  assert.equal((await get(
    app, `${base}/delivery/couriers`, waiter.auth)).statusCode, 200);
  assert.equal((await post(
    app, `${base}/delivery/couriers`, waiter.auth,
    { name: "Outro" })).statusCode, 403);
  const patched = await patch(
    app, `${base}/delivery/couriers/${courier.id}`, owner.auth,
    { active: false });
  assert.equal(patched.json().courier.active, false);
  assert.equal((await del(
    app, `${base}/delivery/couriers/${courier.id}`,
    owner.auth)).statusCode, 204);
});

test("webhook delivery: assinatura inválida, idempotente, mapeia produto e item avulso cai no KDS", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const pizza = await makeProduct(app, owner, "Pizza Mussarela", 5000);
  await makeChannel(app, owner, "ifood", {
    feePercent: 10, merchantId: "loja-123",
    productMap: { "ext-pizza": pizza.id },
  });

  const payload = {
    merchantId: "loja-123",
    externalId: "ifood-1001",
    customer: {
      name: "Maria Silva", phone: "+55 11 97777-6666",
      address: { street: "Rua A", number: "10", neighborhood: "Centro" },
    },
    deliveryFeeCents: 500,
    paymentChannel: "online", paymentMethod: "card",
    estimatedMinutes: 40,
    items: [
      { externalId: "ext-pizza", name: "Pizza Mussarela G",
        quantity: 1, unitPriceCents: 5500 },
      { name: "Borda recheada (canal)", quantity: 1,
        unitPriceCents: 800 },
    ],
  };

  // Assinatura errada = 401 e nada é criado.
  const bad = await webhookDelivery(app, "ifood", payload, "segredo-errado");
  assert.equal(bad.statusCode, 401, bad.body);

  const created = await webhookDelivery(app, "ifood", payload);
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().duplicate, false);
  assert.equal(created.json().status, "received");
  const deliveryOrderId = created.json().deliveryOrderId;

  // Repetido (mesmo externalId): 200 duplicate, sem duplicar comanda.
  const repeated = await webhookDelivery(app, "ifood", payload);
  assert.equal(repeated.statusCode, 200, repeated.body);
  assert.equal(repeated.json().duplicate, true);
  assert.equal(repeated.json().deliveryOrderId, deliveryOrderId);
  const list = await get(app, `${base}/delivery-orders`, owner.auth);
  assert.equal(list.json().deliveryOrders.length, 1);

  const detail = await get(
    app, `${base}/delivery-orders/${deliveryOrderId}`, owner.auth);
  const deliveryOrder = detail.json().deliveryOrder;
  assert.equal(deliveryOrder.channelType, "ifood");
  assert.equal(deliveryOrder.sandbox, true);
  assert.equal(deliveryOrder.customer.phone, "11977776666");
  assert.equal(deliveryOrder.deliveryFeeCents, 500);
  assert.equal(deliveryOrder.channelFeePercent, 10);
  // 5500 (preço do canal) + 800 (avulso) + 500 (taxa) = 6800.
  assert.equal(deliveryOrder.totalCents, 6800);
  const items = deliveryOrder.order.items;
  assert.equal(items.length, 3);
  assert.equal(items[0].productId, pizza.id);
  assert.equal(items[0].source, "delivery");
  assert.equal(items[1].productId, null); // avulso snapshot
  assert.equal(items[2].productName, "Taxa de entrega");
  assert.equal(items[2].status, "delivered"); // station none

  // Itens de preparo caem no KDS por praça.
  const kds = await get(app, `${base}/kds?station=kitchen`, owner.auth);
  assert.equal(kds.json().items.length, 2);

  // Cliente deduplicado por telefone e buscável.
  const customers = await get(
    app, `${base}/customers?q=maria`, owner.auth);
  assert.equal(customers.json().customers.length, 1);
  assert.equal(customers.json().customers[0].ordersCount, 1);

  // Canal proprio não aceita webhook; merchant desconhecido = 404.
  assert.equal((await webhookDelivery(
    app, "proprio", payload)).statusCode, 404);
  assert.equal((await webhookDelivery(app, "ifood", {
    ...payload, merchantId: "loja-desconhecida",
    externalId: "ifood-9999",
  })).statusCode, 404);
});

test("delivery: aceite automático, fluxo até entregue fecha comanda paga no canal, estados inválidos barrados", async () => {
  const { app } = setup();
  const owner = await register(app);
  const kitchen = await register(app, "Cozinha");
  await addMember(app, owner, kitchen, "kitchen");
  const base = `/tenants/${owner.tenant.id}`;
  await makeProduct(app, owner, "Burger", 3000);
  await makeChannel(app, owner, "whatsapp", { autoAccept: true });
  const courier = (await post(
    app, `${base}/delivery/couriers`, owner.auth,
    { name: "Ana Entregas" })).json().courier;

  const created = await webhookDelivery(app, "whatsapp", {
    tenantId: owner.tenant.id, externalId: "wa-1",
    customer: { name: "João", phone: "11966665555" },
    address: { street: "Rua B", number: "20", neighborhood: "Jardins" },
    deliveryFeeCents: 600, paymentChannel: "online",
    paymentMethod: "pix",
    items: [{ name: "Burger", quantity: 2, unitPriceCents: 3000 }],
  });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().status, "accepted"); // autoAccept
  const id = created.json().deliveryOrderId;
  const url = `${base}/delivery-orders/${id}`;

  // Kitchen não opera delivery (403), mas vê o KDS.
  assert.equal((await post(
    app, `${url}/advance`, kitchen.auth, {})).statusCode, 403);
  assert.equal((await get(
    app, `${base}/kds`, kitchen.auth)).statusCode, 200);

  // Pular estado (accepted -> delivered) = 409.
  assert.equal((await post(
    app, `${url}/advance`, owner.auth,
    { to: "delivered" })).statusCode, 409);
  // Aceitar de novo = 409.
  assert.equal((await post(
    app, `${url}/accept`, owner.auth, {})).statusCode, 409);

  // Atribuir entregador e avançar preparing -> ready -> dispatched.
  const assigned = await post(
    app, `${url}/assign-courier`, owner.auth,
    { courierId: courier.id });
  assert.equal(assigned.json().deliveryOrder.courier.name, "Ana Entregas");
  for (const expected of ["preparing", "ready", "dispatched"]) {
    const res = await post(app, `${url}/advance`, owner.auth, {});
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().deliveryOrder.status, expected);
  }
  // Cancelar despachado = 409.
  assert.equal((await post(
    app, `${url}/cancel`, owner.auth, {})).statusCode, 409);

  const delivered = await post(app, `${url}/advance`, owner.auth, {});
  assert.equal(delivered.json().deliveryOrder.status, "delivered");
  assert.ok(delivered.json().deliveryOrder.deliveredAt);
  // Pago no canal: comanda fechou sozinha com pagamento do canal.
  const order = delivered.json().deliveryOrder.order;
  assert.equal(order.status, "closed");
  assert.equal(order.totalCents, 6600);
  assert.equal(order.payments.length, 1);
  assert.equal(order.payments[0].provider, "whatsapp");
  assert.equal(order.payments[0].amountCents, 6600);
  // Terminal não avança.
  assert.equal((await post(
    app, `${url}/advance`, owner.auth, {})).statusCode, 409);

  // Recusar (received) e cancelar (accepted) cancelam a comanda.
  await makeChannel(app, owner, "99food", {});
  const second = await webhookDelivery(app, "99food", {
    tenantId: owner.tenant.id, externalId: "99-1",
    customer: { name: "Lia", phone: "11955554444" },
    items: [{ name: "Burger", quantity: 1, unitPriceCents: 3000 }],
  });
  const secondId = second.json().deliveryOrderId;
  const rejected = await post(
    app, `${base}/delivery-orders/${secondId}/reject`, owner.auth,
    { reason: "Sem entregador" });
  assert.equal(rejected.json().deliveryOrder.status, "cancelled");
  assert.equal(rejected.json().deliveryOrder.order.status, "cancelled");
  assert.equal(rejected.json().deliveryOrder.cancelReason,
    "Sem entregador");
});

test("simulador delivery injeta pedido sandbox e exige owner/manager", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Garçom");
  await addMember(app, owner, waiter, "waiter");
  const base = `/tenants/${owner.tenant.id}`;
  await makeProduct(app, owner, "Esfiha", 900);

  assert.equal((await post(
    app, `${base}/simulator/delivery`, waiter.auth,
    { channelType: "ifood" })).statusCode, 403);
  const simulated = await post(
    app, `${base}/simulator/delivery`, owner.auth,
    { channelType: "ifood" });
  assert.equal(simulated.statusCode, 201, simulated.body);
  const deliveryOrder = simulated.json().deliveryOrder;
  assert.equal(deliveryOrder.sandbox, true);
  assert.equal(deliveryOrder.channelType, "ifood");
  assert.match(deliveryOrder.externalId, /^sim-ifood-/);
  assert.equal(deliveryOrder.customer.name, "Cliente Simulado");
  assert.ok(simulated.json().trackingToken);
  // Canal foi criado pelo simulador com comissão padrão do iFood.
  const channels = await get(
    app, `${base}/delivery/channels`, owner.auth);
  assert.equal(channels.json().channels[0].config.feePercent, 12);
});

test("link público próprio: token, taxa por bairro, mínimo, horário fechado, acompanhamento e retirada", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const pizza = await makeProduct(app, owner, "Pizza", 5000);
  await makeChannel(app, owner, "proprio", {
    minOrderCents: 3000,
    deliveryFees: [{ neighborhood: "Centro", feeCents: 500 }],
    defaultFeeCents: null,
    estimatedMinutes: 35,
  });

  const tokenRes = await post(
    app, `${base}/delivery/public-token`, owner.auth, {});
  assert.equal(tokenRes.statusCode, 200, tokenRes.body);
  const token = tokenRes.json().token;
  assert.equal(tokenRes.json().path, `/delivery/${token}`);
  // GET não revela o token de novo.
  const tokenGet = await get(
    app, `${base}/delivery/public-token`, owner.auth);
  assert.equal(tokenGet.json().token, null);
  assert.equal(tokenGet.json().exists, true);

  // Token inválido = 404 genérico.
  assert.equal((await app.inject({
    method: "GET", url: "/public/delivery/token-invalido-123456",
  })).statusCode, 404);

  const menu = await app.inject({
    method: "GET", url: `/public/delivery/${token}`,
  });
  assert.equal(menu.statusCode, 200, menu.body);
  assert.equal(menu.json().config.open, true);
  assert.equal(menu.json().config.minOrderCents, 3000);
  assert.equal(menu.json().products.length, 1);

  const orderPayload = {
    name: "Cliente Link", phone: "11944443333",
    fulfillment: "delivery",
    address: { street: "Rua C", number: "30", neighborhood: "centro" },
    paymentMethod: "pix",
    items: [{ productId: pizza.id, quantity: 1 }],
  };
  // Bairro fora da lista sem taxa padrão = 400.
  const wrongNeighborhood = await app.inject({
    method: "POST", url: `/public/delivery/${token}/orders`,
    payload: {
      ...orderPayload,
      address: { ...orderPayload.address, neighborhood: "Longe" },
    },
  });
  assert.equal(wrongNeighborhood.statusCode, 400,
    wrongNeighborhood.body);

  const placed = await app.inject({
    method: "POST", url: `/public/delivery/${token}/orders`,
    payload: orderPayload,
  });
  assert.equal(placed.statusCode, 201, placed.body);
  assert.equal(placed.json().deliveryOrder.deliveryFeeCents, 500);
  assert.equal(placed.json().deliveryOrder.totalCents, 5500);
  const trackingToken = placed.json().trackingToken;

  // Acompanhamento pelo token do pedido.
  const tracking = await app.inject({
    method: "GET",
    url: `/public/delivery/${token}/orders/${trackingToken}`,
  });
  assert.equal(tracking.statusCode, 200, tracking.body);
  assert.equal(tracking.json().status, "received");
  assert.equal(tracking.json().totalCents, 5500);
  assert.equal((await app.inject({
    method: "GET",
    url: `/public/delivery/${token}/orders/token-errado-123456`,
  })).statusCode, 404);

  // Abaixo do mínimo: produto barato de 1000 < 3000.
  const cheap = await makeProduct(app, owner, "Molho extra", 1000, "none");
  const belowMin = await app.inject({
    method: "POST", url: `/public/delivery/${token}/orders`,
    payload: {
      ...orderPayload, items: [{ productId: cheap.id, quantity: 1 }],
    },
  });
  assert.equal(belowMin.statusCode, 400, belowMin.body);
  assert.equal(belowMin.json().error.details.minOrderCents, 3000);

  // Retirada: sem taxa, sem endereço.
  const pickup = await app.inject({
    method: "POST", url: `/public/delivery/${token}/orders`,
    payload: {
      name: "Cliente Link", phone: "11944443333",
      fulfillment: "pickup",
      items: [{ productId: pizza.id, quantity: 1 }],
    },
  });
  assert.equal(pickup.statusCode, 201, pickup.body);
  assert.equal(pickup.json().deliveryOrder.deliveryFeeCents, 0);
  assert.equal(pickup.json().deliveryOrder.totalCents, 5000);

  // Horário fechado: só abre amanhã (UTC) -> pedido = 409.
  const channel = (await get(
    app, `${base}/delivery/channels`, owner.auth))
    .json().channels[0];
  const tomorrowUtc = (new Date().getUTCDay() + 1) % 7;
  await patch(app, `${base}/delivery/channels/${channel.id}`, owner.auth, {
    config: {
      minOrderCents: 0, timezone: "UTC",
      openingHours: [{ weekday: tomorrowUtc, open: "00:00",
                       close: "23:59" }],
    },
  });
  const closedMenu = await app.inject({
    method: "GET", url: `/public/delivery/${token}`,
  });
  assert.equal(closedMenu.json().config.open, false);
  const closedOrder = await app.inject({
    method: "POST", url: `/public/delivery/${token}/orders`,
    payload: orderPayload,
  });
  assert.equal(closedOrder.statusCode, 409, closedOrder.body);

  // Rotacionar o token invalida o link antigo.
  const rotated = await post(
    app, `${base}/delivery/public-token`, owner.auth, {});
  assert.notEqual(rotated.json().token, token);
  assert.equal((await app.inject({
    method: "GET", url: `/public/delivery/${token}`,
  })).statusCode, 404);
});

test("estoque/CMV: custo médio ponderado, ficha, baixa no fechamento, CMV do período e alerta estoque_baixo", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const pizza = await makeProduct(app, owner, "Pizza", 5000, "none");

  const flour = (await post(app, `${base}/ingredients`, owner.auth, {
    name: "Farinha", unit: "g", minStockQuantity: 1700,
  })).json().ingredient;
  const cheese = (await post(app, `${base}/ingredients`, owner.auth, {
    name: "Queijo", unit: "g", minStockQuantity: 0,
  })).json().ingredient;
  // Nome duplicado (case-insensitive) = 409.
  assert.equal((await post(app, `${base}/ingredients`, owner.auth, {
    name: "farinha", unit: "g",
  })).statusCode, 409);

  // Farinha: 1000 g por 300c (300 milésimos/g) + 1000 g por 500c
  // (500 milésimos/g) -> médio ponderado 400 milésimos/g, saldo 2000.
  await post(app, `${base}/ingredients/${flour.id}/entries`, owner.auth,
    { quantity: 1000, totalCostCents: 300 });
  const flourAfter = await post(
    app, `${base}/ingredients/${flour.id}/entries`, owner.auth,
    { quantity: 1000, totalCostCents: 500 });
  assert.equal(
    flourAfter.json().ingredient.costMillicentsPerUnit, 400);
  assert.equal(flourAfter.json().ingredient.stockQuantity, 2000);
  // Queijo: 500 g por 2000c -> 4000 milésimos/g (R$ 40/kg).
  await post(app, `${base}/ingredients/${cheese.id}/entries`, owner.auth,
    { quantity: 500, totalCostCents: 2000 });

  // Ficha: 200 g farinha (80c) + 100 g queijo (400c) = CMV 480c.
  const recipe = await put(
    app, `${base}/products/${pizza.id}/recipe`, owner.auth, {
      items: [
        { ingredientId: flour.id, quantity: 200 },
        { ingredientId: cheese.id, quantity: 100 },
      ],
    });
  assert.equal(recipe.statusCode, 200, recipe.body);
  assert.equal(recipe.json().recipe.cmvCents, 480);
  assert.equal(recipe.json().recipe.cmvPercent, 9.6);

  // Vende 2 pizzas no balcão e fecha: baixa 400 g/200 g, CMV 960c.
  const order = (await post(app, `${base}/orders`, owner.auth,
    { type: "counter" })).json().order;
  await post(app, `${base}/orders/${order.id}/items`, owner.auth,
    { productId: pizza.id, quantity: 2 });
  const closed = await post(
    app, `${base}/orders/${order.id}/close`, owner.auth, {
      payments: [{ method: "cash", amountCents: 10000 }],
    });
  assert.equal(closed.statusCode, 200, closed.body);

  const ingredients = (await get(
    app, `${base}/ingredients`, owner.auth)).json().ingredients;
  const flourNow = ingredients.find((i: any) => i.id === flour.id);
  const cheeseNow = ingredients.find((i: any) => i.id === cheese.id);
  assert.equal(flourNow.stockQuantity, 1600);
  assert.equal(cheeseNow.stockQuantity, 300);
  assert.equal(flourNow.lowStock, true); // 1600 <= mínimo 1700

  // Movimentos de saída ligados à comanda.
  const movements = (await get(
    app, `${base}/stock/movements?type=saida`, owner.auth))
    .json().movements;
  assert.equal(movements.length, 2);
  assert.ok(movements.every((m: any) => m.orderId === order.id));
  assert.equal(
    movements.reduce((s: number, m: any) => s + m.totalCostCents, 0),
    960);

  // CMV do período confere.
  const today = todaySP();
  const cmv = await get(
    app, `${base}/stock/cmv?from=${today}&to=${today}`, owner.auth);
  assert.equal(cmv.json().cmvCents, 960);
  assert.equal(cmv.json().grossRevenueCents, 10000);
  assert.equal(cmv.json().cmvPercentOfSales, 9.6);

  // Alerta estoque_baixo disparou no fechamento (dedupe: 1 só) e
  // resolve sozinho com a entrada de mercadoria.
  const alerts = (await get(app, `${base}/alerts`, owner.auth)).json();
  const low = alerts.filter((a: any) => a.type === "estoque_baixo");
  assert.equal(low.length, 1);
  assert.equal(low[0].ingredientId, flour.id);
  await app.evaluateAlerts(owner.tenant.id, new Date());
  const alertsAgain = (await get(app, `${base}/alerts`, owner.auth)).json();
  assert.equal(alertsAgain.filter(
    (a: any) => a.type === "estoque_baixo").length, 1);
  await post(app, `${base}/ingredients/${flour.id}/entries`, owner.auth,
    { quantity: 1000, totalCostCents: 400 });
  const alertsAfter = (await get(app, `${base}/alerts`, owner.auth)).json();
  assert.equal(alertsAfter.filter(
    (a: any) => a.type === "estoque_baixo").length, 0);

  // Perda e ajuste com motivo; estoque pode ficar negativo.
  const loss = await post(
    app, `${base}/ingredients/${cheese.id}/movements`, owner.auth,
    { type: "perda", quantity: 50, reason: "Queijo vencido" });
  assert.equal(loss.json().ingredient.stockQuantity, 250);
  assert.equal(loss.json().movement.totalCostCents, 200);
  const adjust = await post(
    app, `${base}/ingredients/${cheese.id}/movements`, owner.auth,
    { type: "ajuste", quantity: -300, reason: "Inventário" });
  assert.equal(adjust.json().ingredient.stockQuantity, -50);
  // Insumo em uso não exclui (409); desativar é o caminho.
  assert.equal((await del(
    app, `${base}/ingredients/${cheese.id}`, owner.auth)).statusCode, 409);
});

test("financeiro: DRE, fluxo, contas, vendas por canal e CSV com receita derivada das comandas", async () => {
  const { app } = setup();
  const owner = await register(app);
  const cashier = await register(app, "Caixa");
  await addMember(app, owner, cashier, "cashier");
  const base = `/tenants/${owner.tenant.id}`;
  const today = todaySP();
  const yesterday = new Date(Date.now() - 86_400_000);
  const yesterdaySP = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(yesterday);

  // Venda salão 10000 (mesa) + delivery iFood 5500 (5000 + taxa 500,
  // comissão 10% = 550 estimado).
  const dish = await makeProduct(app, owner, "Prato", 10000, "none");
  const table = (await post(app, `${base}/tables`, owner.auth,
    { label: "Mesa 1" })).json().table;
  const tableOrder = (await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: table.id })).json().order;
  await post(app, `${base}/orders/${tableOrder.id}/items`, owner.auth,
    { productId: dish.id, quantity: 1 });
  await post(app, `${base}/orders/${tableOrder.id}/close`, owner.auth,
    { payments: [{ method: "cash", amountCents: 10000 }] });

  await makeChannel(app, owner, "ifood",
    { autoAccept: true, feePercent: 10 });
  const burger = await makeProduct(app, owner, "Burger", 5000, "none");
  const webhook = await webhookDelivery(app, "ifood", {
    tenantId: owner.tenant.id, externalId: "ifood-fin-1",
    customer: { name: "Maria", phone: "11977776666" },
    deliveryFeeCents: 500, paymentChannel: "online",
    items: [{ productId: burger.id, quantity: 1, unitPriceCents: 5000 }],
  });
  const deliveryId = webhook.json().deliveryOrderId;
  for (let i = 0; i < 4; i++)
    await post(
      app, `${base}/delivery-orders/${deliveryId}/advance`,
      owner.auth, {});

  // Lançamentos manuais + um origin venda (informativo, fora das somas).
  const entry = (payload: object) =>
    post(app, `${base}/finance/entries`, owner.auth, payload);
  await entry({ type: "despesa", category: "aluguel",
    description: "Aluguel do salão", amountCents: 3000,
    dueDate: today, paidAt: today, paymentMethod: "pix" });
  await entry({ type: "despesa", category: "fornecedor",
    amountCents: 1500, dueDate: today });
  await entry({ type: "despesa", category: "energia",
    amountCents: 900, dueDate: yesterdaySP });
  await entry({ type: "receita", category: "eventos",
    description: "Catering", amountCents: 2000,
    dueDate: today, paidAt: today });
  await entry({ type: "receita", category: "vendas",
    description: "NAO DUPLICAR", amountCents: 9999,
    dueDate: today, paidAt: today, origin: "venda" });

  // Caixa não vê financeiro.
  assert.equal((await get(
    app, `${base}/finance/dre`, cashier.auth)).statusCode, 403);

  const dre = await get(
    app, `${base}/finance/dre?from=${today}&to=${today}`, owner.auth);
  assert.equal(dre.statusCode, 200, dre.body);
  assert.equal(dre.json().grossRevenueCents, 15500);
  assert.equal(dre.json().deliveryFeesCents, 500);
  assert.equal(dre.json().otherRevenueCents, 2000);
  assert.equal(dre.json().channelFeesCents, 550);
  assert.equal(dre.json().totalExpensesCents, 4500);
  assert.equal(dre.json().resultCents, 12450);

  const flow = await get(
    app, `${base}/finance/cash-flow?from=${today}&to=${today}`,
    owner.auth);
  assert.equal(flow.json().totalInflowCents, 17500);
  assert.equal(flow.json().totalOutflowCents, 3000);
  assert.equal(flow.json().balanceCents, 14500);
  assert.equal(flow.json().days.length, 1);
  assert.equal(flow.json().days[0].date, today);

  const accounts = await get(
    app, `${base}/finance/accounts`, owner.auth);
  assert.equal(accounts.json().payable.totalCents, 2400);
  assert.equal(accounts.json().payable.overdueCents, 900);
  assert.equal(accounts.json().payable.entries[0].overdue, true);
  assert.equal(accounts.json().receivable.totalCents, 0);

  const byChannel = await get(
    app, `${base}/finance/sales-by-channel?from=${today}&to=${today}`,
    owner.auth);
  const channels = byChannel.json().channels;
  const salao = channels.find((c: any) => c.channel === "salao");
  const ifood = channels.find((c: any) => c.channel === "ifood");
  assert.equal(salao.grossCents, 10000);
  assert.equal(ifood.grossCents, 5500);
  assert.equal(ifood.estimatedFeeCents, 550);
  assert.equal(ifood.netCents, 4950);
  assert.equal(byChannel.json().totalGrossCents, 15500);

  const csv = await get(
    app, `${base}/finance/export.csv?from=${today}&to=${today}`,
    owner.auth);
  assert.equal(csv.statusCode, 200, csv.body);
  assert.match(csv.headers["content-type"] ?? "", /text\/csv/);
  assert.match(csv.body, /aluguel/);
  assert.match(csv.body, /ifood/);
  assert.doesNotMatch(csv.body, /NAO DUPLICAR/);

  // CRUD de lançamento: patch paga a conta do fornecedor; delete some.
  const entries = (await get(
    app, `${base}/finance/entries?status=open`, owner.auth))
    .json().entries;
  const supplier = entries.find((e: any) => e.category === "fornecedor");
  const paid = await patch(
    app, `${base}/finance/entries/${supplier.id}`, owner.auth,
    { paidAt: today, paymentMethod: "pix" });
  assert.equal(paid.json().entry.status, "paid");
  assert.equal((await del(
    app, `${base}/finance/entries/${supplier.id}`,
    owner.auth)).statusCode, 204);
});

test("isolamento entre tenants e papéis na fase 6", async () => {
  const { app } = setup();
  const owner = await register(app);
  const outsider = await register(app, "Outro");
  const waiter = await register(app, "Garçom");
  await addMember(app, owner, waiter, "waiter");
  const base = `/tenants/${owner.tenant.id}`;
  const product = await makeProduct(app, owner, "Pizza", 5000, "none");
  const ingredient = (await post(app, `${base}/ingredients`, owner.auth,
    { name: "Massa", unit: "g" })).json().ingredient;
  const entry = (await post(app, `${base}/finance/entries`, owner.auth, {
    type: "despesa", category: "aluguel", amountCents: 1000,
    dueDate: todaySP(),
  })).json().entry;
  const simulated = await post(
    app, `${base}/simulator/delivery`, owner.auth,
    { channelType: "whatsapp" });
  const deliveryId = simulated.json().deliveryOrder.id;

  // Não-membro: tudo 404 (não vaza existência).
  for (const url of [
    `${base}/delivery-orders/${deliveryId}`,
    `${base}/ingredients`,
    `${base}/products/${product.id}/recipe`,
    `${base}/finance/entries`,
    `${base}/finance/dre`,
    `${base}/customers`,
  ]) {
    assert.equal((await get(app, url, outsider.auth)).statusCode, 404,
      url);
  }
  assert.equal((await patch(
    app, `${base}/finance/entries/${entry.id}`, outsider.auth,
    { amountCents: 1 })).statusCode, 404);
  assert.equal((await post(
    app, `${base}/ingredients/${ingredient.id}/entries`, outsider.auth,
    { quantity: 1, totalCostCents: 1 })).statusCode, 404);

  // Waiter opera delivery, mas não vê estoque/financeiro.
  assert.equal((await get(
    app, `${base}/delivery-orders`, waiter.auth)).statusCode, 200);
  assert.equal((await get(
    app, `${base}/ingredients`, waiter.auth)).statusCode, 403);
  assert.equal((await get(
    app, `${base}/finance/dre`, waiter.auth)).statusCode, 403);
  assert.equal((await post(
    app, `${base}/ingredients`, waiter.auth,
    { name: "X", unit: "g" })).statusCode, 403);
});
