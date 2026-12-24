import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";

// Item 5: relatórios do dono + pacote do contador (0019).
// Motivo obrigatório em cancelamento e em desconto manual acima do
// limite configurável; relatórios com números conferidos de dados
// semeados (ABC, heatmap, garçom, margem, comparativo), papéis,
// isolamento e ZIP do contador com somas batendo.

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
const put = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "PUT", url, headers: auth, payload });
const del = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "DELETE", url, headers: auth, payload });

async function makeProduct(
  app: App, owner: Person, name: string, priceCents: number,
  station = "none",
) {
  const res = await post(app, `/tenants/${owner.tenant.id}/products`,
    owner.auth, { name, priceCents, station });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().product;
}

async function openOrder(
  app: App, person: Person, base: string,
  items: Array<{ productId: string; quantity: number }>,
  orderBody: object = { type: "counter" },
) {
  const order = (await post(app, `${base}/orders`, person.auth,
    orderBody)).json().order;
  for (const item of items) {
    const res = await post(app, `${base}/orders/${order.id}/items`,
      person.auth, item);
    assert.equal(res.statusCode, 201, res.body);
  }
  return order;
}

const todaySP = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const addDays = (dateStr: string, days: number) => {
  const [y, m, d] = dateStr.split("-").map(Number) as
    [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days))
    .toISOString().slice(0, 10);
};

test("motivo: cancelamento exige, desconto acima do limite exige, abaixo é opcional e grava autor/papel", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiter, "waiter");
  const base = `/tenants/${owner.tenant.id}`;
  const prato = await makeProduct(app, owner, "Prato", 3000, "kitchen");
  const pizza = await makeProduct(app, owner, "Pizza", 10000);

  // Item: sem motivo = 400 com reasonRequired; 'outro' sem texto idem.
  const order = await openOrder(app, waiter, base,
    [{ productId: prato.id, quantity: 1 }]);
  const item = (await get(app, `${base}/orders/${order.id}`,
    owner.auth)).json().order.items[0];
  const noReason = await del(app,
    `${base}/orders/${order.id}/items/${item.id}`, waiter.auth, {});
  assert.equal(noReason.statusCode, 400, noReason.body);
  assert.equal(noReason.json().error.details.reasonRequired, true);
  assert.ok(noReason.json().error.details.reasonCodes
    .includes("erro_lancamento"));
  const otherNoText = await del(app,
    `${base}/orders/${order.id}/items/${item.id}`, waiter.auth,
    { reasonCode: "outro" });
  assert.equal(otherNoText.statusCode, 400, otherNoText.body);
  const cancelledItem = await del(app,
    `${base}/orders/${order.id}/items/${item.id}`, waiter.auth,
    { reasonCode: "qualidade", reasonText: "veio frio" });
  assert.equal(cancelledItem.statusCode, 200, cancelledItem.body);
  const itemAdjustment = store.orderAdjustments.find(
    (a) => a.kind === "item_cancel");
  assert.equal(itemAdjustment?.reasonCode, "qualidade");
  assert.equal(itemAdjustment?.reasonText, "veio frio");
  assert.equal(itemAdjustment?.amountCents, 3000);
  assert.equal(itemAdjustment?.authorUserId, waiter.user.id);
  assert.equal(itemAdjustment?.authorRole, "waiter");

  // Comanda: sem motivo = 400; texto livre legado continua valendo.
  const order2 = await openOrder(app, owner, base,
    [{ productId: pizza.id, quantity: 1 }]);
  assert.equal((await post(app, `${base}/orders/${order2.id}/cancel`,
    owner.auth, {})).statusCode, 400);
  const cancelledOrder = await post(
    app, `${base}/orders/${order2.id}/cancel`, owner.auth,
    { reason: "cliente foi embora" });
  assert.equal(cancelledOrder.statusCode, 200, cancelledOrder.body);
  assert.equal(cancelledOrder.json().order.cancelReason,
    "cliente foi embora");
  const orderAdjustment = store.orderAdjustments.find(
    (a) => a.kind === "order_cancel");
  assert.equal(orderAdjustment?.reasonText, "cliente foi embora");
  assert.equal(orderAdjustment?.amountCents, 10000);
  assert.equal(orderAdjustment?.authorRole, "owner");

  // Desconto abaixo do limite (10% default): 5% sem motivo fecha e
  // grava o ajuste sem motivo (relatório por atendente).
  const order3 = await openOrder(app, owner, base,
    [{ productId: pizza.id, quantity: 1 }]);
  const closedSmall = await post(
    app, `${base}/orders/${order3.id}/close`, owner.auth, {
      discountCents: 500,
      payments: [{ method: "cash", amountCents: 9500 }],
    });
  assert.equal(closedSmall.statusCode, 200, closedSmall.body);
  const smallAdjustment = store.orderAdjustments.find(
    (a) => a.kind === "manual_discount" && a.orderId === order3.id);
  assert.equal(smallAdjustment?.amountCents, 500);
  assert.equal(smallAdjustment?.reasonCode, null);

  // Acima do limite: 20% sem motivo = 400; com motivo fecha.
  const order4 = await openOrder(app, owner, base,
    [{ productId: pizza.id, quantity: 1 }]);
  const noReasonDiscount = await post(
    app, `${base}/orders/${order4.id}/close`, owner.auth, {
      discountPercent: 20,
      payments: [{ method: "cash", amountCents: 8000 }],
    });
  assert.equal(noReasonDiscount.statusCode, 400,
    noReasonDiscount.body);
  assert.equal(
    noReasonDiscount.json().error.details.reasonRequired, true);
  // A comanda continua aberta depois do 400.
  const stillOpen = await get(app, `${base}/orders/${order4.id}`,
    owner.auth);
  assert.equal(stillOpen.json().order.status, "open");
  const closedBig = await post(
    app, `${base}/orders/${order4.id}/close`, owner.auth, {
      discountPercent: 20, discountReasonCode: "cortesia",
      discountReasonText: "aniversário do cliente",
      payments: [{ method: "cash", amountCents: 8000 }],
    });
  assert.equal(closedBig.statusCode, 200, closedBig.body);

  // Limite configurável: subir p/ 50% libera 20% sem motivo;
  // limite em R$ (com % em 100) volta a exigir acima do valor.
  const settings = await put(app, `${base}/settings`, owner.auth,
    { discountReasonThresholdPercent: 50 });
  assert.equal(settings.statusCode, 200, settings.body);
  assert.equal(
    settings.json().settings.discountReasonThresholdPercent, 50);
  const order5 = await openOrder(app, owner, base,
    [{ productId: pizza.id, quantity: 1 }]);
  assert.equal((await post(app, `${base}/orders/${order5.id}/close`,
    owner.auth, {
      discountPercent: 20,
      payments: [{ method: "cash", amountCents: 8000 }],
    })).statusCode, 200);
  await put(app, `${base}/settings`, owner.auth, {
    discountReasonThresholdPercent: 100,
    discountReasonThresholdCents: 1000,
  });
  const order6 = await openOrder(app, owner, base,
    [{ productId: pizza.id, quantity: 1 }]);
  // 15% de R$100 = R$15 > limite de R$10, mesmo com % liberado.
  assert.equal((await post(app, `${base}/orders/${order6.id}/close`,
    owner.auth, {
      discountCents: 1500,
      payments: [{ method: "cash", amountCents: 8500 }],
    })).statusCode, 400);
  assert.equal((await post(app, `${base}/orders/${order6.id}/close`,
    owner.auth, {
      discountCents: 1500, discountReasonCode: "fidelizacao",
      payments: [{ method: "cash", amountCents: 8500 }],
    })).statusCode, 200);

  // Delivery: recusar sem motivo = 400; com motivo cancela e grava.
  const simulated = await post(app, `${base}/simulator/delivery`,
    owner.auth, { channelType: "ifood" });
  assert.equal(simulated.statusCode, 201, simulated.body);
  const deliveryId = simulated.json().deliveryOrder.id;
  assert.equal((await post(
    app, `${base}/delivery-orders/${deliveryId}/reject`,
    owner.auth, {})).statusCode, 400);
  const rejected = await post(
    app, `${base}/delivery-orders/${deliveryId}/reject`,
    owner.auth, { reasonCode: "demora" });
  assert.equal(rejected.statusCode, 200, rejected.body);
  assert.equal(rejected.json().deliveryOrder.status, "cancelled");
  assert.ok(store.orderAdjustments.some(
    (a) => a.kind === "order_cancel" && a.reasonCode === "demora"));
  await app.close();
});

test("relatórios: ABC, heatmap, garçom, margem, mesas, canais e comparativo conferem", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiter, "waiter");
  const base = `/tenants/${owner.tenant.id}`;
  const pizza = await makeProduct(app, owner, "Pizza", 5000);
  const suco = await makeProduct(app, owner, "Suco", 1000);
  const bala = await makeProduct(app, owner, "Bala", 100);
  const prato = await makeProduct(app, owner, "Prato", 3000, "kitchen");

  // Ficha da pizza: 100 g de queijo a 3000 milésimos/g = 300c/un.
  const cheese = (await post(app, `${base}/ingredients`, owner.auth,
    { name: "Queijo", unit: "g", minStockQuantity: 0 }))
    .json().ingredient;
  await post(app, `${base}/ingredients/${cheese.id}/entries`,
    owner.auth, { quantity: 10000, totalCostCents: 30000 });
  await put(app, `${base}/products/${pizza.id}/recipe`, owner.auth,
    { items: [{ ingredientId: cheese.id, quantity: 100 }] });

  const table1 = (await post(app, `${base}/tables`, owner.auth,
    { label: "Mesa 1" })).json().table;
  await post(app, `${base}/tables`, owner.auth, { label: "Mesa 2" });

  // Comanda de mesa do garçom: 2 pizzas + 1 suco = 11000.
  const order1 = await openOrder(app, waiter, base, [
    { productId: pizza.id, quantity: 2 },
    { productId: suco.id, quantity: 1 },
  ], { type: "table", tableId: table1.id });
  await post(app, `${base}/orders/${order1.id}/close`, owner.auth,
    { payments: [{ method: "cash", amountCents: 11000 }] });
  // Balcão do dono: 1 pizza + 10 balas = 6000.
  const order2 = await openOrder(app, owner, base, [
    { productId: pizza.id, quantity: 1 },
    { productId: bala.id, quantity: 10 },
  ]);
  await post(app, `${base}/orders/${order2.id}/close`, owner.auth,
    { payments: [{ method: "pix", amountCents: 6000 }] });
  // Garçom: cancela o prato (qualidade) e fecha só o suco.
  const order3 = await openOrder(app, waiter, base, [
    { productId: suco.id, quantity: 1 },
    { productId: prato.id, quantity: 1 },
  ]);
  const pratoItem = (await get(app, `${base}/orders/${order3.id}`,
    owner.auth)).json().order.items
    .find((i: { productId: string }) => i.productId === prato.id);
  await del(app, `${base}/orders/${order3.id}/items/${pratoItem.id}`,
    waiter.auth, { reasonCode: "qualidade" });
  await post(app, `${base}/orders/${order3.id}/close`, owner.auth,
    { payments: [{ method: "card", amountCents: 1000 }] });
  // Dono: pizza com desconto manual de 1000 (cortesia), troco 1000.
  const order4 = await openOrder(app, owner, base,
    [{ productId: pizza.id, quantity: 1 }]);
  await post(app, `${base}/orders/${order4.id}/close`, owner.auth, {
    discountCents: 1000, discountReasonCode: "cortesia",
    payments: [{ method: "cash", amountCents: 5000 }],
  });
  // Comanda cancelada pelo dono.
  const order5 = await openOrder(app, owner, base,
    [{ productId: pizza.id, quantity: 1 }]);
  await post(app, `${base}/orders/${order5.id}/cancel`, owner.auth,
    { reasonCode: "cliente_desistiu" });
  // Período anterior: 1 suco fechado 10 dias atrás.
  const prevOrder = await openOrder(app, owner, base,
    [{ productId: suco.id, quantity: 1 }]);
  await post(app, `${base}/orders/${prevOrder.id}/close`, owner.auth,
    { payments: [{ method: "cash", amountCents: 1000 }] });

  // Datas controladas: período = últimos 7 dias (hoje incluso).
  const today = todaySP();
  const from = addDays(today, -6);
  const setClosed = (orderId: string, closedAt: Date,
    openedAt?: Date) => {
    const order = store.orders.find((o) => o.id === orderId)!;
    order.closedAt = closedAt;
    order.openedAt = openedAt ??
      new Date(closedAt.getTime() - 30 * 60_000);
  };
  // order1 e order2 no mesmo dia/hora de pico (19h SP = 22h UTC).
  const peakDay = addDays(from, 1);
  const [py, pm, pd] = peakDay.split("-").map(Number) as
    [number, number, number];
  setClosed(order1.id, new Date(Date.UTC(py, pm - 1, pd, 22, 30)),
    new Date(Date.UTC(py, pm - 1, pd, 21, 30))); // 60 min de mesa
  setClosed(order2.id, new Date(Date.UTC(py, pm - 1, pd, 22, 45)));
  setClosed(prevOrder.id,
    new Date(Date.now() - 10 * 86_400_000));

  const res = await get(app,
    `${base}/reports?from=${from}&to=${today}`, owner.auth);
  assert.equal(res.statusCode, 200, res.body);
  const reports = res.json();
  assert.equal(reports.period.tz, "America/Sao_Paulo");
  assert.equal(reports.previousPeriod.to, addDays(from, -1));

  // Resumo + comparativo: atual 22000/4, anterior 1000/1.
  assert.equal(reports.summary.revenueCents, 22000);
  assert.equal(reports.summary.orders, 4);
  assert.equal(reports.summary.avgTicketCents, 5500);
  assert.equal(reports.previousSummary.revenueCents, 1000);
  const revenueMetric = reports.comparison.find(
    (m: { key: string }) => m.key === "revenueCents");
  assert.equal(revenueMetric.changePct, 2100);

  // ABC: Pizza 20000 (A), Suco 2000 (B), Bala 1000 (C) de 23000.
  assert.equal(reports.abc.totalRevenueCents, 23000);
  const abcByName = Object.fromEntries(reports.abc.rows.map(
    (r: { name: string }) => [r.name, r]));
  assert.equal(abcByName.Pizza.abcClass, "A");
  assert.equal(abcByName.Pizza.quantity, 4);
  assert.equal(abcByName.Pizza.revenueCents, 20000);
  assert.equal(abcByName.Suco.abcClass, "B");
  assert.equal(abcByName.Bala.abcClass, "C");
  assert.equal(abcByName.Bala.quantity, 10);

  // Heatmap: pico no dia/hora semeados, 2 comandas, 17000.
  const peakWeekday = new Date(Date.UTC(py, pm - 1, pd)).getUTCDay();
  assert.equal(reports.heatmap.peak.weekday, peakWeekday);
  assert.equal(reports.heatmap.peak.hour, 19);
  assert.equal(reports.heatmap.peak.orders, 2);
  assert.equal(reports.heatmap.peak.revenueCents, 17000);
  assert.equal(reports.heatmap.cells.length, 7);
  assert.equal(reports.heatmap.cells[0].hours.length, 24);

  // Garçom: venda de quem abriu; cancelamento/desconto de quem fez.
  const waiterRow = reports.waiters.find(
    (w: { userId: string }) => w.userId === waiter.user.id);
  assert.equal(waiterRow.salesCents, 12000);
  assert.equal(waiterRow.orders, 2);
  assert.equal(waiterRow.avgTicketCents, 6000);
  assert.equal(waiterRow.itemCancellations, 1);
  assert.equal(waiterRow.itemCancellationCents, 3000);
  const ownerRow = reports.waiters.find(
    (w: { userId: string }) => w.userId === owner.user.id);
  assert.equal(ownerRow.salesCents, 10000);
  assert.equal(ownerRow.orderCancellations, 1);
  assert.equal(ownerRow.orderCancellationCents, 5000);
  assert.equal(ownerRow.discounts, 1);
  assert.equal(ownerRow.discountCents, 1000);

  // Cancelamentos/descontos com motivo.
  const byReason = Object.fromEntries(
    reports.adjustments.byReason.map(
      (r: { key: string }) => [r.key, r]));
  assert.equal(byReason.qualidade.amountCents, 3000);
  assert.equal(byReason.cliente_desistiu.amountCents, 5000);
  assert.equal(byReason.cortesia.amountCents, 1000);
  assert.equal(reports.adjustments.rows.length, 3);
  assert.ok(reports.adjustments.rows.every(
    (r: { legacy: boolean }) => !r.legacy));

  // Mesas: 1 comanda de mesa, 60 min, 2 mesas ativas, 7 dias.
  assert.equal(reports.tables.tableOrders, 1);
  assert.equal(reports.tables.avgMinutes, 60);
  assert.equal(reports.tables.medianMinutes, 60);
  assert.equal(reports.tables.activeTables, 2);
  assert.equal(reports.tables.turnsPerTablePerDay, 0.07);
  assert.equal(reports.tables.byTable[0].label, "Mesa 1");

  // Margem: pizza preço 5000, CMV ficha 300, margem 94%.
  const pizzaMargin = reports.margin.rows.find(
    (r: { name: string }) => r.name === "Pizza");
  assert.equal(pizzaMargin.unitCostCents, 300);
  assert.equal(pizzaMargin.marginPct, 94);
  assert.equal(pizzaMargin.quantitySold, 4);
  assert.equal(pizzaMargin.estimatedCostCents, 1200);
  assert.equal(pizzaMargin.estimatedMarginCents, 18800);
  const sucoMargin = reports.margin.rows.find(
    (r: { name: string }) => r.name === "Suco");
  assert.equal(sucoMargin.unitCostCents, null); // sem ficha

  // Canais: salão 11000, balcão 11000.
  const channels = Object.fromEntries(reports.channels.map(
    (c: { channel: string }) => [c.channel, c]));
  assert.equal(channels.salao.grossCents, 11000);
  assert.equal(channels.balcao.grossCents, 11000);
  await app.close();
});

test("relatórios: papéis, isolamento, CSV por relatório e anti-injeção de fórmula", async () => {
  const { app } = setup();
  const owner = await register(app);
  const manager = await register(app, "Bar Gerente");
  const cashier = await register(app, "Bar Caixa");
  const waiter = await register(app, "Bar Garçom");
  const kitchen = await register(app, "Bar Cozinha");
  const outsider = await register(app, "Outro Bar");
  await addMember(app, owner, manager, "manager");
  await addMember(app, owner, cashier, "cashier");
  await addMember(app, owner, waiter, "waiter");
  await addMember(app, owner, kitchen, "kitchen");
  const base = `/tenants/${owner.tenant.id}`;

  // Produto com nome que viraria fórmula na planilha.
  const evil = await makeProduct(app, owner, "=2+2", 1000);
  const order = await openOrder(app, owner, base,
    [{ productId: evil.id, quantity: 1 }]);
  await post(app, `${base}/orders/${order.id}/close`, owner.auth,
    { payments: [{ method: "cash", amountCents: 1000 }] });

  for (const person of [cashier, waiter, kitchen]) {
    assert.equal((await get(app, `${base}/reports`,
      person.auth)).statusCode, 403);
    assert.equal((await get(app, `${base}/reports/abc.csv`,
      person.auth)).statusCode, 403);
    assert.equal((await get(app,
      `${base}/reports/accountant-package.zip`,
      person.auth)).statusCode, 403);
  }
  assert.equal((await get(app, `${base}/reports`,
    outsider.auth)).statusCode, 404);
  assert.equal((await get(app, `${base}/reports`,
    manager.auth)).statusCode, 200);
  assert.equal((await get(app, `${base}/reports/inexistente.csv`,
    owner.auth)).statusCode, 404);

  const csv = await get(app, `${base}/reports/abc.csv`, owner.auth);
  assert.equal(csv.statusCode, 200, csv.body);
  assert.match(csv.headers["content-type"] as string, /text\/csv/);
  assert.ok(csv.body.startsWith("\uFEFFproduto;classe_abc;"));
  // Fórmula neutralizada com apóstrofo, nunca "=2+2" cru no início.
  assert.ok(csv.body.includes("'=2+2;A;1;1000"), csv.body);
  assert.ok(!/^=2\+2/m.test(csv.body));

  for (const kind of ["comparativo", "heatmap", "garcons",
    "cancelamentos-descontos", "mesas", "margem", "canais"]) {
    const res = await get(app, `${base}/reports/${kind}.csv`,
      owner.auth);
    assert.equal(res.statusCode, 200, `${kind}: ${res.body}`);
    assert.ok(res.body.includes(";"), kind);
  }
  await app.close();
});

/** Lê um ZIP "stored" pelos cabeçalhos locais (teste do pacote). */
function unzipStored(buffer: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  let offset = 0;
  while (offset + 30 <= buffer.length &&
      buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(
      offset + 30, offset + 30 + nameLen).toString("utf8");
    const start = offset + 30 + nameLen + extraLen;
    files.set(name, buffer.subarray(start, start + size)
      .toString("utf8").replace(/^\uFEFF/, ""));
    offset = start + size;
  }
  return files;
}

const csvRows = (text: string) => text.trim().split("\r\n")
  .map((line) => line.split(";"));
const sumColumn = (rows: string[][], header: string) => {
  const idx = rows[0]!.indexOf(header);
  assert.ok(idx >= 0, `coluna ${header} em ${rows[0]}`);
  return rows.slice(1).reduce(
    (sum, row) => sum + Number(row[idx] || 0), 0);
};

test("pacote do contador: ZIP com CSVs, somas batendo, fiscal simulado e auditoria", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const pizza = await makeProduct(app, owner, "Pizza", 5000);

  const cheese = (await post(app, `${base}/ingredients`, owner.auth,
    { name: "Queijo", unit: "g", minStockQuantity: 0 }))
    .json().ingredient;
  await post(app, `${base}/ingredients/${cheese.id}/entries`,
    owner.auth, { quantity: 10000, totalCostCents: 30000 });
  await put(app, `${base}/products/${pizza.id}/recipe`, owner.auth,
    { items: [{ ingredientId: cheese.id, quantity: 100 }] });

  // Cupom de 10% + telefone: desconto 1000, ganha 90 pontos.
  await post(app, `${base}/loyalty/coupons`, owner.auth, {
    code: "DEZ", discountType: "percent", discountValue: 10,
  });
  const order1 = await openOrder(app, owner, base,
    [{ productId: pizza.id, quantity: 2 }]);
  const closed1 = await post(app, `${base}/orders/${order1.id}/close`,
    owner.auth, {
      couponCode: "DEZ", customerPhone: "11988887777",
      customerName: "Ana",
      payments: [{ method: "pix", amountCents: 9000 }],
    });
  assert.equal(closed1.statusCode, 200, closed1.body);
  // Desconto manual 500 (cortesia) com troco de 500.
  const order2 = await openOrder(app, owner, base,
    [{ productId: pizza.id, quantity: 1 }]);
  await post(app, `${base}/orders/${order2.id}/close`, owner.auth, {
    discountCents: 500, discountReasonCode: "cortesia",
    payments: [{ method: "cash", amountCents: 5000 }],
  });

  // Fiscal simulado da primeira comanda.
  await put(app, `${base}/integrations/fiscal`, owner.auth, {
    provider: "simulated", enabled: true,
    config: {
      cnpj: "11222333000181", regime: "simples", uf: "SP",
      environment: "homologacao", documentType: "nfce",
    },
  });
  const fiscal = await post(app, `${base}/orders/${order1.id}/fiscal`,
    owner.auth, {});
  assert.equal(fiscal.statusCode, 201, fiscal.body);

  // Financeiro manual do mês.
  const today = todaySP();
  await post(app, `${base}/finance/entries`, owner.auth, {
    type: "receita", category: "Evento", description: "Festa",
    amountCents: 20000, dueDate: today, paidAt: today,
  });
  await post(app, `${base}/finance/entries`, owner.auth, {
    type: "despesa", category: "Aluguel", description: "",
    amountCents: 7000, dueDate: today,
  });

  const month = today.slice(0, 7);
  const res = await app.inject({
    method: "GET",
    url: `${base}/reports/accountant-package.zip?month=${month}`,
    headers: owner.auth,
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.match(res.headers["content-type"] as string,
    /application\/zip/);
  assert.match(res.headers["content-disposition"] as string,
    /pacote-contador-/);
  const files = unzipStored(res.rawPayload);
  assert.deepEqual([...files.keys()], [
    "README.txt",
    "01-vendas-por-dia.csv",
    "02-vendas-por-metodo-pagamento.csv",
    "03-taxas-canal-servico.csv",
    "04-documentos-fiscais-simulados.csv",
    "05-financeiro.csv",
    "06-estoque-cmv.csv",
    "07-cupons-pontos.csv",
    "08-cancelamentos-descontos.csv",
  ]);
  const readme = files.get("README.txt")!;
  assert.match(readme, /SIMULADOS/);
  assert.match(readme, /sem valor fiscal/);
  assert.match(readme, /01-vendas-por-dia\.csv/);

  // Vendas: 9000 + 4500 = 13500 em 2 comandas; somas conferem
  // entre 01 (dia), 02 (método líquido de troco) e 03 (canal).
  const byDay = csvRows(files.get("01-vendas-por-dia.csv")!);
  assert.equal(sumColumn(byDay, "total_centavos"), 13500);
  assert.equal(sumColumn(byDay, "comandas"), 2);
  assert.equal(sumColumn(byDay, "descontos_centavos"), 1500);
  const byMethod = csvRows(
    files.get("02-vendas-por-metodo-pagamento.csv")!);
  assert.equal(sumColumn(byMethod, "valor_liquido_centavos"), 13500);
  assert.equal(sumColumn(byMethod, "troco_centavos"), 500);
  const byChannel = csvRows(files.get("03-taxas-canal-servico.csv")!);
  assert.equal(sumColumn(byChannel, "bruto_centavos"), 13500);

  const fiscalRows = csvRows(
    files.get("04-documentos-fiscais-simulados.csv")!);
  assert.equal(fiscalRows.length, 2); // cabeçalho + 1 documento
  assert.equal(sumColumn(fiscalRows, "total_centavos"), 9000);
  assert.equal(fiscalRows[1]![fiscalRows[0]!.indexOf("simulado")],
    "sim");

  const financial = csvRows(files.get("05-financeiro.csv")!);
  assert.equal(sumColumn(financial, "valor_centavos"), 13000);

  // CMV: 3 pizzas × 100 g × 3c/g = 900; entrada 30000.
  const stock = csvRows(files.get("06-estoque-cmv.csv")!);
  assert.equal(sumColumn(stock, "saidas_cmv_centavos"), 900);
  assert.equal(sumColumn(stock, "entradas_centavos"), 30000);

  const loyalty = files.get("07-cupons-pontos.csv")!;
  assert.match(loyalty, /cupom;DEZ;1;;1000/);
  assert.match(loyalty, /pontos;ganho;1;90/);
  assert.ok(!loyalty.includes("11988887777")); // sem telefone

  const adjustments = files.get("08-cancelamentos-descontos.csv")!;
  assert.match(adjustments, /desconto_manual/);
  assert.match(adjustments, /Cortesia/);

  // Auditoria da exportação com totais.
  const audit = store.auditLog.find(
    (a) => a.action === "reports.accountant_export");
  assert.ok(audit, "auditoria da exportação");
  const metadata = audit!.metadata as {
    totals: { salesCents: number; paymentsCents: number };
  };
  assert.equal(metadata.totals.salesCents, 13500);
  assert.equal(metadata.totals.paymentsCents, 13500);
  await app.close();
});
