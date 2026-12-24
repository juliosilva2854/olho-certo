import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";

type App = ReturnType<typeof buildApp>;

function setup() {
  const store = new MemoryStore();
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
  });
  return { store, app };
}

let seq = 0;
async function register(app: App, tenantName = "Bar do Julio") {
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
const del = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "DELETE", url, headers: auth, payload });

async function makeProduct(
  app: App, owner: Person, name: string, priceCents: number,
  station: string, extra: object = {},
) {
  const res = await post(app, `/tenants/${owner.tenant.id}/products`,
    owner.auth, { name, priceCents, station, ...extra });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().product;
}
async function makeTable(app: App, owner: Person, label: string) {
  const res = await post(app, `/tenants/${owner.tenant.id}/tables`,
    owner.auth, { label });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().table;
}
async function tableStatus(app: App, owner: Person, tableId: string) {
  const res = await get(app, `/tenants/${owner.tenant.id}/tables`, owner.auth);
  return res.json().tables.find((t: { id: string }) => t.id === tableId)
    .status;
}
async function advanceAll(
  app: App, owner: Person, itemId: string, times = 3,
) {
  let item;
  for (let i = 0; i < times; i++) {
    const res = await post(app,
      `/tenants/${owner.tenant.id}/kds/items/${itemId}/advance`, owner.auth);
    assert.equal(res.statusCode, 200, res.body);
    item = res.json().item;
  }
  return item;
}

test("fluxo completo: mesa, itens, KDS, conta, fechamento com desconto/taxa/split/troco", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const porcao = await makeProduct(app, owner, "Porção de fritas", 5000, "kitchen");
  const cerveja = await makeProduct(app, owner, "Cerveja", 2000, "bar");
  const agua = await makeProduct(app, owner, "Água", 500, "none");
  const mesa = await makeTable(app, owner, "Mesa 1");
  await makeTable(app, owner, "Mesa 2");

  // Abrir comanda na mesa marca occupied; segunda na mesma mesa = 409.
  const created = await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: mesa.id, customerName: "Ana" });
  assert.equal(created.statusCode, 201, created.body);
  const order = created.json().order;
  assert.equal(order.status, "open");
  assert.equal(order.tableLabel, "Mesa 1");
  assert.equal(order.waiterId, owner.user.id);
  assert.equal(await tableStatus(app, owner, mesa.id), "occupied");

  const dup = await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: mesa.id });
  assert.equal(dup.statusCode, 409, dup.body);
  assert.equal(dup.json().error.details.orderId, order.id);

  // Itens com snapshot; station none nasce delivered.
  const itemCozinha = (await post(app, `${base}/orders/${order.id}/items`,
    owner.auth, { productId: porcao.id, quantity: 1, note: "sem sal" }))
    .json().item;
  assert.equal(itemCozinha.status, "pending");
  assert.equal(itemCozinha.productName, "Porção de fritas");
  assert.equal(itemCozinha.unitPriceCents, 5000);
  assert.equal(itemCozinha.source, "staff");
  const itemBar = (await post(app, `${base}/orders/${order.id}/items`,
    owner.auth, { productId: cerveja.id, quantity: 2 })).json().item;
  const itemAgua = (await post(app, `${base}/orders/${order.id}/items`,
    owner.auth, { productId: agua.id, quantity: 1 })).json().item;
  assert.equal(itemAgua.status, "delivered");
  assert.ok(itemAgua.deliveredAt);

  // Item extra cancelável enquanto pending; depois de preparing, não.
  const extra = (await post(app, `${base}/orders/${order.id}/items`,
    owner.auth, { productId: cerveja.id, quantity: 1 })).json().item;
  const cancelled = await del(app,
    `${base}/orders/${order.id}/items/${extra.id}`, owner.auth,
    { reasonCode: "erro_lancamento" });
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(cancelled.json().item.status, "cancelled");
  assert.ok(cancelled.json().item.cancelledAt);

  // Resumo: itemCount = quantidades não canceladas; total = subtotal.
  const list = await get(app, `${base}/orders`, owner.auth);
  assert.equal(list.json().orders.length, 1);
  assert.equal(list.json().orders[0].itemCount, 4);
  assert.equal(list.json().orders[0].totalCents, 9500);

  // KDS por praça, ordenado, com elapsedSeconds.
  const kdsKitchen = await get(app, `${base}/kds?station=kitchen`, owner.auth);
  assert.deepEqual(kdsKitchen.json().items.map((i: { id: string }) => i.id),
    [itemCozinha.id]);
  assert.equal(kdsKitchen.json().items[0].tableLabel, "Mesa 1");
  assert.equal(kdsKitchen.json().items[0].orderType, "table");
  assert.ok(kdsKitchen.json().items[0].elapsedSeconds >= 0);
  const kdsAll = await get(app, `${base}/kds`, owner.auth);
  assert.equal(kdsAll.json().items.length, 2); // água entregue fora da fila

  // Fechar com item pendente = 409 orientando entregar/cancelar.
  const earlyClose = await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, { payments: [{ method: "pix", amountCents: 99999 }] });
  assert.equal(earlyClose.statusCode, 409, earlyClose.body);
  assert.ok(earlyClose.json().error.details.itemIds.includes(itemCozinha.id));

  // Avança cozinha até entregue (timestamps), bar idem.
  const preparing = await advanceAll(app, owner, itemCozinha.id, 1);
  assert.equal(preparing.status, "preparing");
  assert.ok(preparing.startedAt);
  const cancelPreparing = await del(app,
    `${base}/orders/${order.id}/items/${itemCozinha.id}`, owner.auth);
  assert.equal(cancelPreparing.statusCode, 409);
  const delivered = await advanceAll(app, owner, itemCozinha.id, 2);
  assert.equal(delivered.status, "delivered");
  assert.ok(delivered.readyAt && delivered.deliveredAt);
  const advanceDelivered = await post(app,
    `${base}/kds/items/${itemCozinha.id}/advance`, owner.auth);
  assert.equal(advanceDelivered.statusCode, 409);
  await advanceAll(app, owner, itemBar.id);

  // Pedir a conta marca mesa bill_requested.
  const bill = await post(app, `${base}/orders/${order.id}/request-bill`,
    owner.auth);
  assert.equal(bill.statusCode, 200, bill.body);
  assert.ok(bill.json().order.billRequestedAt);
  assert.equal(await tableStatus(app, owner, mesa.id), "bill_requested");

  // Fechamento: subtotal 9500, desconto 10% = 950, taxa 10% s/ 8550 = 855,
  // total 9405, split 3 = 3135/pessoa, pago 10000, troco 595.
  const closed = await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, {
      discountPercent: 10, serviceFeePercent: 10, splitCount: 3,
      payments: [
        { method: "pix", amountCents: 5000 },
        { method: "cash", amountCents: 5000 },
      ],
    });
  assert.equal(closed.statusCode, 200, closed.body);
  const closedOrder = closed.json().order;
  assert.equal(closedOrder.status, "closed");
  assert.equal(closedOrder.subtotalCents, 9500);
  assert.equal(closedOrder.discountCents, 950);
  assert.equal(closedOrder.discountPercent, 10);
  assert.equal(closedOrder.serviceFeeCents, 855);
  assert.equal(closedOrder.totalCents, 9405);
  assert.equal(closedOrder.paidCents, 10000);
  assert.equal(closedOrder.remainingCents, 0);
  assert.equal(closedOrder.changeCents, 595);
  assert.equal(closedOrder.perPersonCents, 3135);
  assert.equal(closedOrder.payments.length, 2);
  assert.ok(closedOrder.closedAt);
  assert.equal(await tableStatus(app, owner, mesa.id), "free");

  // Lista por status e detalhe fechado.
  assert.equal((await get(app, `${base}/orders`, owner.auth))
    .json().orders.length, 0);
  const closedList = await get(app, `${base}/orders?status=closed`, owner.auth);
  assert.equal(closedList.json().orders[0].totalCents, 9405);
  const detail = await get(app, `${base}/orders/${order.id}`, owner.auth);
  assert.equal(detail.json().order.items.length, 4);

  // Comanda fechada não aceita item nem fecha de novo.
  assert.equal((await post(app, `${base}/orders/${order.id}/items`,
    owner.auth, { productId: agua.id, quantity: 1 })).statusCode, 409);
  assert.equal((await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, { payments: [] })).statusCode, 409);
});

test("desconto em reais, pagamento insuficiente, descontos conflitantes, transferência e cancelamento", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const suco = await makeProduct(app, owner, "Suco", 1000, "none");
  const mesa1 = await makeTable(app, owner, "Mesa 1");
  const mesa2 = await makeTable(app, owner, "Mesa 2");

  const order = (await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: mesa1.id })).json().order;
  await post(app, `${base}/orders/${order.id}/items`, owner.auth,
    { productId: suco.id, quantity: 3 });

  // Transferir libera a mesa antiga e ocupa a nova.
  const moved = await post(app, `${base}/orders/${order.id}/transfer`,
    owner.auth, { tableId: mesa2.id });
  assert.equal(moved.statusCode, 200, moved.body);
  assert.equal(moved.json().order.tableId, mesa2.id);
  assert.equal(await tableStatus(app, owner, mesa1.id), "free");
  assert.equal(await tableStatus(app, owner, mesa2.id), "occupied");

  // Destino com comanda aberta = 409 com orderId.
  const other = (await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: mesa1.id })).json().order;
  const blocked = await post(app, `${base}/orders/${other.id}/transfer`,
    owner.auth, { tableId: mesa2.id });
  assert.equal(blocked.statusCode, 409);
  assert.equal(blocked.json().error.details.orderId, order.id);

  // Desconto % + R$ juntos = 400; pagamento insuficiente = 400 c/ remaining.
  const both = await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, { discountPercent: 10, discountCents: 100,
      payments: [{ method: "cash", amountCents: 9999 }] });
  assert.equal(both.statusCode, 400, both.body);
  const insufficient = await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, { discountCents: 500,
      payments: [{ method: "cash", amountCents: 2000 }] });
  assert.equal(insufficient.statusCode, 400, insufficient.body);
  assert.equal(insufficient.json().error.details.remainingCents, 500);
  assert.equal(insufficient.json().error.details.totalCents, 2500);

  // Desconto em reais fecha: 3000 - 500 = 2500, sem troco.
  const closed = await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, { discountCents: 500, discountReasonCode: "cortesia",
      payments: [{ method: "card", amountCents: 2500 }] });
  assert.equal(closed.statusCode, 200, closed.body);
  assert.equal(closed.json().order.discountCents, 500);
  assert.equal(closed.json().order.discountPercent, null);
  assert.equal(closed.json().order.totalCents, 2500);
  assert.equal(closed.json().order.changeCents, 0);
  assert.equal(await tableStatus(app, owner, mesa2.id), "free");

  // Cancelar comanda libera a mesa e cancela itens pendentes.
  const prato = await makeProduct(app, owner, "Prato", 3000, "kitchen");
  await post(app, `${base}/orders/${other.id}/items`, owner.auth,
    { productId: prato.id, quantity: 1 });
  const cancelled = await post(app, `${base}/orders/${other.id}/cancel`,
    owner.auth, { reason: "cliente desistiu" });
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(cancelled.json().order.status, "cancelled");
  assert.equal(cancelled.json().order.cancelReason, "cliente desistiu");
  assert.equal(cancelled.json().order.items[0].status, "cancelled");
  assert.equal(await tableStatus(app, owner, mesa1.id), "free");
  assert.equal((await get(app, `${base}/kds`, owner.auth))
    .json().items.length, 0);

  // Balcão sem mesa; mesa sem tableId = 400; produto inativo = 409.
  const counter = await post(app, `${base}/orders`, owner.auth,
    { type: "counter", customerName: "Balcão 1" });
  assert.equal(counter.statusCode, 201, counter.body);
  assert.equal(counter.json().order.tableId, null);
  assert.equal((await post(app, `${base}/orders`, owner.auth,
    { type: "table" })).statusCode, 400);
  const inactive = await makeProduct(app, owner, "Fora do cardápio", 100,
    "none", { active: false });
  assert.equal((await post(app,
    `${base}/orders/${counter.json().order.id}/items`, owner.auth,
    { productId: inactive.id, quantity: 1 })).statusCode, 409);
  assert.equal((await get(app, `${base}/kds?status=voando`, owner.auth))
    .statusCode, 400);
});

test("isolamento entre tenants e papéis (waiter/kitchen/cashier)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const waiter = await register(app, "Outro Bar");
  const kitchen = await register(app, "Bar da Cozinha");
  const cashier = await register(app, "Bar do Caixa");
  const outsider = await register(app, "Bar Estranho");
  await addMember(app, owner, waiter, "waiter");
  await addMember(app, owner, kitchen, "kitchen");
  await addMember(app, owner, cashier, "cashier");

  const prato = await makeProduct(app, owner, "Prato", 3000, "kitchen");
  const mesa = await makeTable(app, owner, "Mesa 1");

  // Não-membro: 404 em tudo (não vaza existência).
  for (const url of [`${base}/orders`, `${base}/kds`, `${base}/cash/current`])
    assert.equal((await get(app, url, outsider.auth)).statusCode, 404, url);
  assert.equal((await post(app, `${base}/orders`, outsider.auth,
    { type: "counter" })).statusCode, 404);
  assert.equal((await post(app, `${base}/events/ticket`, outsider.auth))
    .statusCode, 404);

  // Waiter abre comanda e lança item; kitchen não abre.
  const order = (await post(app, `${base}/orders`, waiter.auth,
    { type: "table", tableId: mesa.id })).json().order;
  assert.equal(order.waiterId, waiter.user.id);
  const item = (await post(app, `${base}/orders/${order.id}/items`,
    waiter.auth, { productId: prato.id, quantity: 1 })).json().item;
  assert.equal((await post(app, `${base}/orders`, kitchen.auth,
    { type: "counter" })).statusCode, 403);

  // Kitchen avança o KDS; waiter marca entregue; nenhum dos dois fecha.
  const advanced = await post(app, `${base}/kds/items/${item.id}/advance`,
    kitchen.auth);
  assert.equal(advanced.statusCode, 200, advanced.body);
  assert.equal(advanced.json().item.status, "preparing");
  await post(app, `${base}/kds/items/${item.id}/advance`, kitchen.auth);
  const delivered = await post(app, `${base}/kds/items/${item.id}/advance`,
    waiter.auth);
  assert.equal(delivered.json().item.status, "delivered");

  const payments = [{ method: "cash", amountCents: 3000 }];
  assert.equal((await post(app, `${base}/orders/${order.id}/close`,
    waiter.auth, { payments })).statusCode, 403);
  assert.equal((await post(app, `${base}/orders/${order.id}/close`,
    kitchen.auth, { payments })).statusCode, 403);
  // Waiter não cancela comanda nem mexe no caixa; cashier fecha.
  assert.equal((await post(app, `${base}/orders/${order.id}/cancel`,
    waiter.auth, {})).statusCode, 403);
  assert.equal((await post(app, `${base}/cash/open`, waiter.auth,
    { openingFloatCents: 0 })).statusCode, 403);
  const closed = await post(app, `${base}/orders/${order.id}/close`,
    cashier.auth, { payments });
  assert.equal(closed.statusCode, 200, closed.body);

  // Produto/mesa/comanda de outro tenant = 404.
  const foreign = await post(app, `${base}/orders`, owner.auth,
    { type: "counter" });
  const foreignOrder = foreign.json().order;
  assert.equal((await get(app,
    `/tenants/${outsider.tenant.id}/orders/${foreignOrder.id}`,
    outsider.auth)).statusCode, 404);
  assert.equal((await post(app, `${base}/orders/${foreignOrder.id}/items`,
    owner.auth, { productId: prato.id, quantity: 1 })).statusCode, 201);
});

test("QR público: cardápio, pedido cria/reusa comanda, chamadas, rotação", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const waiter = await register(app, "Outro Bar");
  await addMember(app, owner, waiter, "waiter");
  const cat = (await post(app, `${base}/categories`, owner.auth,
    { name: "Bebidas" })).json().category;
  const suco = await makeProduct(app, owner, "Suco", 1200, "bar",
    { categoryId: cat.id, description: "Laranja" });
  await makeProduct(app, owner, "Oculto", 100, "bar", { active: false });
  const mesa = await makeTable(app, owner, "Mesa 7");

  // Waiter não gera token; owner gera; segundo GET não revela de novo.
  assert.equal((await get(app, `${base}/tables/${mesa.id}/qr-token`,
    waiter.auth)).statusCode, 403);
  const first = await get(app, `${base}/tables/${mesa.id}/qr-token`, owner.auth);
  assert.equal(first.statusCode, 200, first.body);
  const token = first.json().token;
  assert.ok(token && first.json().path === `/menu/${token}`);
  const second = await get(app, `${base}/tables/${mesa.id}/qr-token`, owner.auth);
  assert.deepEqual(second.json(), { token: null, path: null, exists: true });

  // Cardápio público: só ativos, sem ids de tenant.
  const menu = await app.inject({ method: "GET", url: `/public/menu/${token}` });
  assert.equal(menu.statusCode, 200, menu.body);
  assert.equal(menu.json().tenant.name, "Bar do Julio");
  assert.equal(menu.json().table.label, "Mesa 7");
  assert.deepEqual(menu.json().products.map((p: { name: string }) => p.name),
    ["Suco"]);
  assert.equal(menu.json().categories[0].name, "Bebidas");
  assert.equal((await app.inject({
    method: "GET", url: "/public/menu/token-invalido-123456",
  })).statusCode, 404);

  // Pedido público cria a comanda da mesa (source qr) e ocupa a mesa.
  const placed = await app.inject({
    method: "POST", url: `/public/menu/${token}/orders`,
    payload: { items: [{ productId: suco.id, quantity: 2, note: "gelo" }] },
  });
  assert.equal(placed.statusCode, 201, placed.body);
  assert.equal(placed.json().items[0].source, "qr");
  assert.equal(await tableStatus(app, owner, mesa.id), "occupied");
  const orderId = placed.json().orderId;

  // Segundo pedido reusa a mesma comanda.
  const again = await app.inject({
    method: "POST", url: `/public/menu/${token}/orders`,
    payload: { items: [{ productId: suco.id, quantity: 1 }] },
  });
  assert.equal(again.json().orderId, orderId);
  const detail = await get(app, `${base}/orders/${orderId}`, owner.auth);
  assert.equal(detail.json().order.itemCount, 3);
  assert.equal(detail.json().order.waiterId, null);

  // Chamar garçom e pedir a conta.
  const callWaiter = await app.inject({
    method: "POST", url: `/public/menu/${token}/call`,
    payload: { kind: "waiter" },
  });
  assert.equal(callWaiter.statusCode, 202);
  assert.equal(await tableStatus(app, owner, mesa.id), "waiting_service");
  const callBill = await app.inject({
    method: "POST", url: `/public/menu/${token}/call`,
    payload: { kind: "bill" },
  });
  assert.equal(callBill.statusCode, 202);
  assert.equal(await tableStatus(app, owner, mesa.id), "bill_requested");
  const afterBill = await get(app, `${base}/orders/${orderId}`, owner.auth);
  assert.ok(afterBill.json().order.billRequestedAt);

  // Rotação invalida o token antigo.
  const rotated = await post(app, `${base}/tables/${mesa.id}/qr-token`,
    owner.auth);
  const newToken = rotated.json().token;
  assert.ok(newToken && newToken !== token);
  assert.equal((await app.inject({
    method: "GET", url: `/public/menu/${token}`,
  })).statusCode, 404);
  assert.equal((await app.inject({
    method: "GET", url: `/public/menu/${newToken}`,
  })).statusCode, 200);
});

test("caixa: abrir, vincular fechamento, sangria/suprimento, resumo e diferença", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const agua = await makeProduct(app, owner, "Água", 3000, "none");

  const current0 = await get(app, `${base}/cash/current`, owner.auth);
  assert.deepEqual(current0.json(), { session: null, summary: null });
  // Movimento/fechamento sem caixa aberto = 409.
  assert.equal((await post(app, `${base}/cash/movements`, owner.auth,
    { kind: "withdrawal", amountCents: 100 })).statusCode, 409);
  assert.equal((await post(app, `${base}/cash/close`, owner.auth, {}))
    .statusCode, 409);

  const opened = await post(app, `${base}/cash/open`, owner.auth,
    { openingFloatCents: 10000 });
  assert.equal(opened.statusCode, 201, opened.body);
  assert.equal(opened.json().session.status, "open");
  const reopen = await post(app, `${base}/cash/open`, owner.auth,
    { openingFloatCents: 0 });
  assert.equal(reopen.statusCode, 409);
  assert.equal(reopen.json().error.details.sessionId,
    opened.json().session.id);

  // Fecha comanda pagando 5000 em dinheiro p/ total 3000 (troco 2000).
  const order = (await post(app, `${base}/orders`, owner.auth,
    { type: "counter" })).json().order;
  await post(app, `${base}/orders/${order.id}/items`, owner.auth,
    { productId: agua.id, quantity: 1 });
  const closed = await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, { payments: [{ method: "cash", amountCents: 5000 }] });
  assert.equal(closed.json().order.cashSessionId, opened.json().session.id);
  assert.equal(closed.json().order.changeCents, 2000);

  const sangria = await post(app, `${base}/cash/movements`, owner.auth,
    { kind: "withdrawal", amountCents: 1000, note: "banco" });
  assert.equal(sangria.statusCode, 201, sangria.body);
  assert.equal(sangria.json().movement.kind, "withdrawal");
  await post(app, `${base}/cash/movements`, owner.auth,
    { kind: "supply", amountCents: 500 });

  // Esperado: fundo 10000 + dinheiro líquido 3000 - 1000 + 500 = 12500.
  const current = await get(app, `${base}/cash/current`, owner.auth);
  const summary = current.json().summary;
  assert.equal(summary.salesByMethod.cash, 3000);
  assert.equal(summary.salesTotalCents, 3000);
  assert.equal(summary.withdrawalsCents, 1000);
  assert.equal(summary.suppliesCents, 500);
  assert.equal(summary.expectedCashCents, 12500);
  assert.equal(summary.ordersClosedCount, 1);
  assert.equal(summary.differenceCents, null);

  const closedCash = await post(app, `${base}/cash/close`, owner.auth,
    { countedCents: 12400 });
  assert.equal(closedCash.statusCode, 200, closedCash.body);
  assert.equal(closedCash.json().session.status, "closed");
  assert.ok(closedCash.json().session.closedAt);
  assert.equal(closedCash.json().summary.countedCents, 12400);
  assert.equal(closedCash.json().summary.differenceCents, -100);
  assert.equal((await get(app, `${base}/cash/current`, owner.auth))
    .json().session, null);
});

test("SSE: ticket, stream recebe evento, ticket inválido/de outro tenant recusado", async () => {
  const { app } = setup();
  const owner = await register(app);
  const other = await register(app, "Outro Bar");
  const base = `/tenants/${owner.tenant.id}`;

  const ticketRes = await post(app, `${base}/events/ticket`, owner.auth);
  assert.equal(ticketRes.statusCode, 200, ticketRes.body);
  const { ticket, expiresIn } = ticketRes.json();
  assert.ok(ticket);
  assert.equal(expiresIn, 60);

  // Ticket inválido = 401; ticket de outro tenant na rota = 404.
  const bad = await app.inject({
    method: "GET", url: `${base}/events?ticket=lixo.lixo`,
  });
  assert.equal(bad.statusCode, 401);
  const wrongTenant = await app.inject({
    method: "GET",
    url: `/tenants/${other.tenant.id}/events?ticket=${ticket}`,
  });
  assert.equal(wrongTenant.statusCode, 404);

  // Stream real em porta efêmera: conecta, dispara uma comanda e lê o
  // evento nomeado. (Heartbeat é a cada 25s; aqui validamos o
  // comentário inicial e o evento, sem esperar o heartbeat.)
  const address = await app.listen({ port: 0, host: "127.0.0.1" });
  const controller = new AbortController();
  try {
    const res = await fetch(`${address}${base}/events?ticket=${ticket}`, {
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let received = "";
    const reading = (async () => {
      while (!received.includes("order.updated")) {
        const { done, value } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
      }
    })();
    // Dá tempo da assinatura registrar antes de emitir.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const created = await post(app, `${base}/orders`, owner.auth,
      { type: "counter" });
    assert.equal(created.statusCode, 201, created.body);
    await Promise.race([
      reading,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`sem evento; recebido: ${received}`)),
          3000)),
    ]);
    assert.match(received, /: connected/);
    assert.match(received, /event: order\.updated/);
    const dataLine = received.split("\n")
      .find((line) => line.startsWith("data: "))!;
    const event = JSON.parse(dataLine.slice("data: ".length));
    assert.equal(event.type, "order.updated");
    assert.equal(event.tenantId, owner.tenant.id);
    assert.equal(event.orderId, created.json().order.id);
    assert.ok(event.at);
  } finally {
    controller.abort();
    await app.close();
  }
});
