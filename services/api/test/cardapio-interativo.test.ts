// Cardápio interativo configurável (migration 0011): coletivo x
// individual x ambos, participantes por token, Pix pelo celular,
// divisão igualitária, PDV agrupado, KDS com pessoa, isolamento e
// rate-limit. Store em memória, como o restante da suíte.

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
  };
}
type Person = Awaited<ReturnType<typeof register>>;
type Auth = Record<string, string>;

const post = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "POST", url, headers: auth, payload });
const get = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "GET", url, headers: auth });
const put = (app: App, url: string, auth: Auth, payload: object) =>
  app.inject({ method: "PUT", url, headers: auth, payload });
const patch = (app: App, url: string, auth: Auth, payload: object) =>
  app.inject({ method: "PATCH", url, headers: auth, payload });

/** Cenário: tenant + 2 produtos + mesa com QR (+ modo, se pedido). */
async function scenario(app: App, owner: Person, menuMode?: string) {
  const tid = owner.tenant.id;
  if (menuMode) {
    const res = await put(app, `/tenants/${tid}/settings`, owner.auth,
      { menuMode });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().settings.menuMode, menuMode);
  }
  const mk = async (name: string, priceCents: number, station: string,
    extra: object = {}) => {
    const res = await post(app, `/tenants/${tid}/products`, owner.auth,
      { name, priceCents, station, ...extra });
    assert.equal(res.statusCode, 201, res.body);
    return res.json().product;
  };
  const burger = await mk("Burger", 3000, "kitchen", {
    description: "Blend 180g",
    imageUrl: "https://exemplo.com/burger.jpg",
  });
  const suco = await mk("Suco", 1000, "bar");
  const tableRes = await post(app, `/tenants/${tid}/tables`, owner.auth,
    { label: "Mesa 7" });
  assert.equal(tableRes.statusCode, 201, tableRes.body);
  const table = tableRes.json().table;
  const qrRes = await get(
    app, `/tenants/${tid}/tables/${table.id}/qr-token`, owner.auth);
  assert.equal(qrRes.statusCode, 200, qrRes.body);
  const token = qrRes.json().token as string;
  return { tid, burger, suco, table, token };
}

async function join(app: App, token: string, payload: object) {
  const res = await post(app, `/public/menu/${token}/join`, {}, payload);
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  return {
    ...body,
    headers: { "x-participant-token": body.participantToken as string },
  };
}
const sessionOf = async (app: App, token: string, headers: Auth) => {
  const res = await get(app, `/public/menu/${token}/session`, headers);
  assert.equal(res.statusCode, 200, res.body);
  return res.json().session;
};
const orderItems = (
  app: App, token: string, headers: Auth, items: object[],
) => post(app, `/public/menu/${token}/orders`, headers, { items });

async function deliverAll(app: App, owner: Person, tid: string) {
  const kds = await get(app, `/tenants/${tid}/kds`, owner.auth);
  for (const item of kds.json().items) {
    let status = item.status;
    while (status !== "delivered") {
      const res = await post(
        app, `/tenants/${tid}/kds/items/${item.id}/advance`, owner.auth);
      assert.equal(res.statusCode, 200, res.body);
      status = res.json().item.status;
    }
  }
}

test("coletivo: dois clientes na mesma comanda veem os itens um do outro", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { tid, burger, suco, token } = await scenario(app, owner);

  const menu = await get(app, `/public/menu/${token}`, {});
  assert.equal(menu.json().settings.menuMode, "collective");
  assert.equal(menu.json().products
    .find((p: { id: string }) => p.id === burger.id).imageUrl,
  "https://exemplo.com/burger.jpg");

  const ana = await join(app, token, { name: "Ana" });
  const beto = await join(app, token, { name: "Beto" });
  assert.equal(ana.session.mode, "collective");
  // Mesma comanda raiz p/ os dois.
  assert.equal(ana.session.order.id, beto.session.order.id);

  const r1 = await orderItems(app, token, ana.headers,
    [{ productId: burger.id, quantity: 1, note: "sem cebola" }]);
  assert.equal(r1.statusCode, 201, r1.body);
  const r2 = await orderItems(app, token, beto.headers,
    [{ productId: suco.id, quantity: 2 }]);
  assert.equal(r2.statusCode, 201, r2.body);

  // Beto enxerga o item da Ana (com autor) e o total da mesa.
  const betoView = await sessionOf(app, token, beto.headers);
  assert.equal(betoView.order.items.length, 2);
  const anaItem = betoView.order.items
    .find((i: { productName: string }) => i.productName === "Burger");
  assert.equal(anaItem.authorName, "Ana");
  assert.equal(anaItem.note, "sem cebola");
  assert.equal(anaItem.status, "pending");
  assert.equal(betoView.order.subtotalCents, 5000);
  // Taxa de serviço padrão 10% exibida.
  assert.equal(betoView.order.totalCents, 5500);
  assert.deepEqual(
    betoView.participants.map((p: { name: string }) => p.name).sort(),
    ["Ana", "Beto"]);

  // Pedir conta com divisão igualitária p/ 2.
  const bill = await post(app, `/public/menu/${token}/bill`, ana.headers,
    { splitCount: 2 });
  assert.equal(bill.statusCode, 200, bill.body);
  assert.equal(bill.json().split.splitCount, 2);
  assert.equal(bill.json().split.totalCents, 5500);
  assert.equal(bill.json().split.perPersonCents, 2750);
  assert.ok(bill.json().session.order.billRequestedAt);

  // PDV vê uma comanda só, com split registrado.
  const orders = await get(app, `/tenants/${tid}/orders`, owner.auth);
  assert.equal(orders.json().orders.length, 1);
  assert.equal(orders.json().orders[0].parentOrderId, null);
});

test("individual: contas separadas; fechar/pagar uma não fecha a outra", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { tid, burger, suco, table, token } =
    await scenario(app, owner, "individual");

  // Sem nome não entra; modo coletivo é recusado; QR legado idem.
  assert.equal((await post(app, `/public/menu/${token}/join`, {}, {}))
    .statusCode, 400);
  assert.equal((await post(app, `/public/menu/${token}/join`, {},
    { name: "Ana", mode: "collective" })).statusCode, 409);
  assert.equal((await orderItems(app, token, {},
    [{ productId: burger.id, quantity: 1 }])).statusCode, 409);

  const ana = await join(app, token, { name: "Ana" });
  const beto = await join(app, token, { name: "Beto" });
  assert.notEqual(ana.session.order.id, beto.session.order.id);
  assert.equal(ana.session.order.participantName, "Ana");
  assert.equal(ana.session.tableOrder, null);

  await orderItems(app, token, ana.headers,
    [{ productId: burger.id, quantity: 1 }]);
  await orderItems(app, token, beto.headers,
    [{ productId: suco.id, quantity: 1 }]);

  // Cada um só vê o seu.
  const anaView = await sessionOf(app, token, ana.headers);
  assert.equal(anaView.order.items.length, 1);
  assert.equal(anaView.order.subtotalCents, 3000);
  const betoView = await sessionOf(app, token, beto.headers);
  assert.equal(betoView.order.subtotalCents, 1000);

  // Ana pede a conta dela; a do Beto segue sem conta pedida.
  const bill = await post(app, `/public/menu/${token}/bill`, ana.headers, {});
  assert.equal(bill.statusCode, 200, bill.body);
  assert.equal((await sessionOf(app, token, beto.headers))
    .order.billRequestedAt, null);

  // PDV agrupado: raiz + 2 individuais com nome/total/status.
  const grouped = await get(
    app, `/tenants/${tid}/tables/${table.id}/session`, owner.auth);
  assert.equal(grouped.statusCode, 200, grouped.body);
  const session = grouped.json().session;
  assert.equal(session.participantOrders.length, 2);
  assert.equal(session.openTotalCents, 4000);
  assert.deepEqual(
    session.participantOrders
      .map((o: { participantName: string }) => o.participantName).sort(),
    ["Ana", "Beto"]);

  // Fechar a raiz com individuais abertas: 409 orientando.
  await deliverAll(app, owner, tid);
  const closeRoot = await post(
    app, `/tenants/${tid}/orders/${session.root.id}/close`, owner.auth,
    { payments: [] });
  assert.equal(closeRoot.statusCode, 409, closeRoot.body);

  // Fecha só a Ana (3000 + 10% = 3300); Beto continua aberto.
  const anaOrderId = ana.session.order.id;
  const closeAna = await post(
    app, `/tenants/${tid}/orders/${anaOrderId}/close`, owner.auth,
    { serviceFeePercent: 10,
      payments: [{ method: "cash", amountCents: 3300 }] });
  assert.equal(closeAna.statusCode, 200, closeAna.body);
  assert.equal(closeAna.json().order.status, "closed");
  assert.equal((await sessionOf(app, token, ana.headers)).order.status,
    "closed");
  assert.equal((await sessionOf(app, token, beto.headers)).order.status,
    "open");
  // Mesa continua ocupada (Beto aberto).
  const tables = await get(app, `/tenants/${tid}/tables`, owner.auth);
  assert.notEqual(tables.json().tables[0].status, "free");

  // Beto ainda consegue pedir depois do fechamento da Ana.
  const more = await orderItems(app, token, beto.headers,
    [{ productId: suco.id, quantity: 1 }]);
  assert.equal(more.statusCode, 201, more.body);
});

test("individual: Pix pelo celular marca a comanda da pessoa como paga e fecha", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { tid, burger, token } = await scenario(app, owner, "individual");
  const pixCfg = await put(app, `/tenants/${tid}/integrations/pix`,
    owner.auth, { provider: "simulated", enabled: true, config: {} });
  assert.equal(pixCfg.statusCode, 200, pixCfg.body);

  const ana = await join(app, token, { name: "Ana" });
  const beto = await join(app, token, { name: "Beto" });
  await orderItems(app, token, ana.headers,
    [{ productId: burger.id, quantity: 1 }]);
  await orderItems(app, token, beto.headers,
    [{ productId: burger.id, quantity: 1 }]);
  await deliverAll(app, owner, tid);

  // Cobrança do restante da Ana: 3000 + 10% = 3300.
  const charge = await post(app, `/public/menu/${token}/pix`, ana.headers, {});
  assert.equal(charge.statusCode, 201, charge.body);
  const intent = charge.json().intent;
  assert.equal(intent.amountCents, 3300);
  assert.ok(intent.payload);

  // Beto não acessa a cobrança da Ana.
  const stolen = await get(
    app, `/public/menu/${token}/pix/${intent.id}`, beto.headers);
  assert.equal(stolen.statusCode, 404);

  const paid = await post(
    app, `/public/menu/${token}/pix/${intent.id}/simulate-pay`,
    ana.headers, {});
  assert.equal(paid.statusCode, 200, paid.body);
  assert.equal(paid.json().paid, true);
  assert.equal(paid.json().closed, true);
  assert.equal(paid.json().session.order.status, "closed");
  assert.equal(paid.json().session.order.paidCents, 3300);
  assert.equal(paid.json().session.order.remainingCents, 0);
  // Beto intacto.
  assert.equal((await sessionOf(app, token, beto.headers)).order.status,
    "open");
});

test("ambos: cliente escolhe; coletivo e individual coexistem na mesa", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { burger, suco, token } = await scenario(app, owner, "both");
  const ana = await join(app, token, { name: "Ana", mode: "collective" });
  const beto = await join(app, token, { name: "Beto", mode: "individual" });
  await orderItems(app, token, ana.headers,
    [{ productId: burger.id, quantity: 1 }]);
  await orderItems(app, token, beto.headers,
    [{ productId: suco.id, quantity: 1 }]);
  const anaView = await sessionOf(app, token, ana.headers);
  assert.equal(anaView.order.items.length, 1); // só o coletivo
  assert.equal(anaView.order.subtotalCents, 3000);
  const betoView = await sessionOf(app, token, beto.headers);
  assert.equal(betoView.order.subtotalCents, 1000);
  assert.equal(betoView.participants.length, 2);
});

test("troca de modo pelo tenant e override por mesa", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { tid, table, token } = await scenario(app, owner);
  assert.equal((await get(app, `/public/menu/${token}`, {}))
    .json().settings.menuMode, "collective");

  const changed = await put(app, `/tenants/${tid}/settings`, owner.auth,
    { menuMode: "individual" });
  assert.equal(changed.json().settings.menuMode, "individual");
  assert.equal((await get(app, `/public/menu/${token}`, {}))
    .json().settings.menuMode, "individual");

  // Override da mesa vence o tenant; null volta a herdar.
  const overridden = await patch(
    app, `/tenants/${tid}/tables/${table.id}`, owner.auth,
    { menuMode: "collective" });
  assert.equal(overridden.statusCode, 200, overridden.body);
  assert.equal(overridden.json().table.menuMode, "collective");
  assert.equal((await get(app, `/public/menu/${token}`, {}))
    .json().settings.menuMode, "collective");
  await patch(app, `/tenants/${tid}/tables/${table.id}`, owner.auth,
    { menuMode: null });
  assert.equal((await get(app, `/public/menu/${token}`, {}))
    .json().settings.menuMode, "individual");

  // Modo inválido é 400 (validação estrita das settings).
  assert.equal((await put(app, `/tenants/${tid}/settings`, owner.auth,
    { menuMode: "separado" })).statusCode, 400);
});

test("isolamento: token de outra mesa/pessoa não acessa; sem token 401", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { tid, token } = await scenario(app, owner, "individual");
  const ana = await join(app, token, { name: "Ana" });

  // Outra mesa do mesmo tenant.
  const t2 = await post(app, `/tenants/${tid}/tables`, owner.auth,
    { label: "Mesa 8" });
  const qr2 = await get(app,
    `/tenants/${tid}/tables/${t2.json().table.id}/qr-token`, owner.auth);
  const token2 = qr2.json().token as string;
  assert.equal((await get(app, `/public/menu/${token2}/session`,
    ana.headers)).statusCode, 404);
  assert.equal((await post(app, `/public/menu/${token2}/bill`,
    ana.headers, {})).statusCode, 404);

  // Token inventado e ausência de token.
  assert.equal((await get(app, `/public/menu/${token}/session`,
    { "x-participant-token": "token-inventado-123456" })).statusCode, 404);
  assert.equal((await get(app, `/public/menu/${token}/session`, {}))
    .statusCode, 401);
});

test("rate-limit público continua valendo no join", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { token } = await scenario(app, owner);
  let last = 0;
  for (let i = 0; i < 65; i++) {
    const res = await post(app, `/public/menu/${token}/join`, {},
      { name: `Cliente ${i}` });
    last = res.statusCode;
    if (last === 429) break;
  }
  assert.equal(last, 429);
});

test("PDV: fechar a mesa inteira fecha individuais + raiz e libera a mesa", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { tid, burger, suco, table, token } =
    await scenario(app, owner, "individual");
  const ana = await join(app, token, { name: "Ana" });
  const beto = await join(app, token, { name: "Beto" });
  await orderItems(app, token, ana.headers,
    [{ productId: burger.id, quantity: 1 }]); // 3000
  await orderItems(app, token, beto.headers,
    [{ productId: suco.id, quantity: 2 }]); // 2000

  // Item não entregue bloqueia o fechamento da mesa.
  const blocked = await post(
    app, `/tenants/${tid}/tables/${table.id}/close-session`, owner.auth,
    { method: "pix" });
  assert.equal(blocked.statusCode, 409, blocked.body);

  await deliverAll(app, owner, tid);
  const closed = await post(
    app, `/tenants/${tid}/tables/${table.id}/close-session`, owner.auth,
    { method: "pix" });
  assert.equal(closed.statusCode, 200, closed.body);
  const orders = closed.json().closed;
  // 2 individuais + raiz (zero, fechada junto ou na lista).
  const totals = orders.map((o: { totalCents: number }) => o.totalCents)
    .sort((a: number, b: number) => a - b);
  assert.ok(totals.includes(3300)); // Ana + 10%
  assert.ok(totals.includes(2200)); // Beto + 10%
  assert.equal((await sessionOf(app, token, ana.headers)).order.status,
    "closed");
  assert.equal((await sessionOf(app, token, beto.headers)).order.status,
    "closed");
  const tables = await get(app, `/tenants/${tid}/tables`, owner.auth);
  assert.equal(tables.json().tables[0].status, "free");
  const grouped = await get(
    app, `/tenants/${tid}/tables/${table.id}/session`, owner.auth);
  assert.equal(grouped.json().session, null);
});

test("KDS mostra pessoa e mesa nos itens individuais e coletivos", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { tid, burger, token } = await scenario(app, owner, "both");
  const ana = await join(app, token, { name: "Ana", mode: "individual" });
  const beto = await join(app, token, { name: "Beto", mode: "collective" });
  await orderItems(app, token, ana.headers,
    [{ productId: burger.id, quantity: 1 }]);
  await orderItems(app, token, beto.headers,
    [{ productId: burger.id, quantity: 1 }]);
  const kds = await get(app, `/tenants/${tid}/kds`, owner.auth);
  const items = kds.json().items;
  assert.equal(items.length, 2);
  assert.deepEqual(
    items.map((i: { participantName: string }) => i.participantName).sort(),
    ["Ana", "Beto"]);
  assert.ok(items.every(
    (i: { tableLabel: string }) => i.tableLabel === "Mesa 7"));
  assert.ok(items.every(
    (i: { authorName: string }) => ["Ana", "Beto"].includes(i.authorName)));
});

test("impressão de QRs: gera p/ quem não tem, rotaciona só se pedir", async () => {
  const { app } = setup();
  const owner = await register(app);
  const { tid, table, token } = await scenario(app, owner);
  await post(app, `/tenants/${tid}/tables`, owner.auth, { label: "Mesa 9" });

  const first = await post(app, `/tenants/${tid}/tables/qr-print`,
    owner.auth, {});
  assert.equal(first.statusCode, 200, first.body);
  const entries = first.json().tables;
  assert.equal(entries.length, 2);
  const existing = entries.find(
    (e: { tableId: string }) => e.tableId === table.id);
  assert.equal(existing.token, null); // já tinha: não recuperável
  const fresh = entries.find(
    (e: { tableId: string }) => e.tableId !== table.id);
  assert.ok(fresh.token);
  assert.equal(fresh.path, `/menu/${fresh.token}`);
  assert.equal(first.json().settings.menuMode, "collective");
  // QR antigo continua valendo.
  assert.equal((await get(app, `/public/menu/${token}`, {})).statusCode, 200);

  const rotated = await post(app, `/tenants/${tid}/tables/qr-print`,
    owner.auth, { rotateExisting: true });
  const all = rotated.json().tables;
  assert.ok(all.every((e: { token: string | null }) => e.token));
  // O antigo parou de funcionar.
  assert.equal((await get(app, `/public/menu/${token}`, {})).statusCode, 404);
});
