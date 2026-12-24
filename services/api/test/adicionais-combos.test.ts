// Adicionais, opções e combos (0016): grupos por produto/categoria,
// preço calculado no servidor, obrigatório/min/max, combo com slot
// de escolha, pizza meio a meio (maior/média), isolamento, KDS,
// estoque (componentes/metades/opções), cardápio público QR
// (coletivo/individual), delivery próprio e sincronização offline.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
async function register(app: App, tenantName = "Bar dos Adicionais") {
  seq += 1;
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName, name: `Pessoa ${seq}`,
      email: `adicionais${seq}@exemplo.com`,
      password: "senha-forte-123",
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  return {
    ...body,
    auth: { authorization: `Bearer ${body.accessToken}` },
    email: `adicionais${seq}@exemplo.com`,
  };
}
type Person = Awaited<ReturnType<typeof register>>;
type Auth = Record<string, string>;

const post = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "POST", url, headers: auth, payload });
const get = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "GET", url, headers: auth });
const put = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "PUT", url, headers: auth, payload });
const patch = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "PATCH", url, headers: auth, payload });

async function makeCategory(app: App, owner: Person, name: string) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/categories`, owner.auth, { name });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().category;
}
async function makeProduct(
  app: App, owner: Person, name: string, priceCents: number,
  extra: object = {},
) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/products`, owner.auth,
    { name, priceCents, station: "kitchen", ...extra });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().product;
}
async function makeGroup(
  app: App, owner: Person, payload: object,
) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/modifier-groups`,
    owner.auth, payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json().group;
}
async function makeOption(
  app: App, owner: Person, groupId: string,
  name: string, priceCents: number,
) {
  const res = await post(
    app,
    `/tenants/${owner.tenant.id}/modifier-groups/${groupId}/options`,
    owner.auth, { name, priceCents });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().option;
}
async function openCounter(app: App, owner: Person) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/orders`, owner.auth,
    { type: "counter" });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().order;
}
const addItem = (
  app: App, owner: Person, orderId: string, payload: object,
) => post(
  app, `/tenants/${owner.tenant.id}/orders/${orderId}/items`,
  owner.auth, payload);

/** Burger com grupo obrigatório (categoria) + grupo opcional. */
async function burgerScenario(app: App, owner: Person) {
  const lanches = await makeCategory(app, owner, "Lanches");
  const burger = await makeProduct(app, owner, "Burger", 2000, {
    categoryId: lanches.id,
  });
  const extras = await makeGroup(app, owner, {
    name: "Adicionais", required: true, minSelect: 1, maxSelect: 2,
    categoryIds: [lanches.id],
  });
  const bacon = await makeOption(app, owner, extras.id, "Bacon", 500);
  const queijo = await makeOption(app, owner, extras.id, "Queijo", 300);
  const ovo = await makeOption(app, owner, extras.id, "Ovo", 200);
  const molhos = await makeGroup(app, owner, {
    name: "Molhos", required: false, minSelect: 0, maxSelect: null,
    productIds: [burger.id],
  });
  const maionese = await makeOption(
    app, owner, molhos.id, "Maionese da casa", 150);
  return { lanches, burger, extras, bacon, queijo, ovo, molhos, maionese };
}

test("adicionais: preço no servidor, obrigatório/min/max, snapshot e KDS", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const { burger, bacon, queijo, ovo, maionese } =
    await burgerScenario(app, owner);

  // Produto enriquecido traz os grupos efetivos (categoria+produto).
  const products = (await get(app, `${base}/products`, owner.auth))
    .json().products;
  const listed = products.find((p: any) => p.id === burger.id);
  assert.deepEqual(
    listed.modifierGroups.map((g: any) => g.name).sort(),
    ["Adicionais", "Molhos"]);
  assert.equal(listed.kind, "standard");

  const order = await openCounter(app, owner);
  // Obrigatório sem escolha = 400.
  const missing = await addItem(app, owner, order.id, {
    productId: burger.id, quantity: 1,
  });
  assert.equal(missing.statusCode, 400, missing.body);
  assert.match(missing.json().error.message, /Adicionais/);
  // Acima do máximo (2) = 400.
  const aboveMax = await addItem(app, owner, order.id, {
    productId: burger.id, quantity: 1,
    selection: { modifiers: [
      { optionId: bacon.id }, { optionId: queijo.id },
      { optionId: ovo.id },
    ] },
  });
  assert.equal(aboveMax.statusCode, 400, aboveMax.body);
  assert.match(aboveMax.json().error.message, /no máximo 2/);

  // Preço do cliente é ignorado: 2000 + 500 + 300 + 2×150 = 3100.
  const added = await addItem(app, owner, order.id, {
    productId: burger.id, quantity: 2, unitPriceCents: 1,
    selection: { modifiers: [
      { optionId: bacon.id }, { optionId: queijo.id },
      { optionId: maionese.id, quantity: 2 },
    ] },
  });
  assert.equal(added.statusCode, 201, added.body);
  const item = added.json().item;
  assert.equal(item.basePriceCents, 2000);
  assert.equal(item.unitPriceCents, 3100);
  assert.equal(item.modifiers.length, 3);
  assert.deepEqual(
    item.modifiers.map((m: any) => [m.optionName, m.priceCents]),
    [["Bacon", 500], ["Queijo", 300], ["Maionese da casa", 150]]);

  // KDS mostra os modificadores.
  const kds = (await get(app, `${base}/kds`, owner.auth)).json().items;
  assert.equal(kds.length, 1);
  assert.equal(kds[0].modifiers.length, 3);

  // Snapshot: mudar o preço da opção não muda a comanda lançada.
  await patch(app, `${base}/modifier-options/${bacon.id}`, owner.auth,
    { priceCents: 900 });
  const detail = (await get(
    app, `${base}/orders/${order.id}`, owner.auth)).json().order;
  assert.equal(detail.items[0].unitPriceCents, 3100);
  assert.equal(detail.items[0].modifiers[0].priceCents, 500);
  assert.equal(detail.totalCents, 6200);
});

test("isolamento e papéis: opção de outro tenant 404, waiter não escreve", async () => {
  const { app } = setup();
  const owner = await register(app);
  const other = await register(app, "Outro Bar");
  const waiter = await register(app, "Bar do Garçom");
  const base = `/tenants/${owner.tenant.id}`;
  await post(app, `${base}/members`, owner.auth,
    { email: waiter.email, role: "waiter" });

  const mine = await burgerScenario(app, owner);
  const theirs = await burgerScenario(app, other);

  const order = await openCounter(app, owner);
  // Opção do outro tenant: 404 (não vaza existência).
  const cross = await addItem(app, owner, order.id, {
    productId: mine.burger.id, quantity: 1,
    selection: { modifiers: [{ optionId: theirs.bacon.id }] },
  });
  assert.equal(cross.statusCode, 404, cross.body);
  // Grupo vinculado a produto de outro tenant: 404.
  const crossLink = await post(app, `${base}/modifier-groups`,
    owner.auth, { name: "X", productIds: [theirs.burger.id] });
  assert.equal(crossLink.statusCode, 404, crossLink.body);
  // Não-membro: 404 na leitura.
  assert.equal((await get(app, `${base}/modifier-groups`, other.auth))
    .statusCode, 404);
  // Waiter lê, mas não escreve (403).
  assert.equal((await get(app, `${base}/modifier-groups`, waiter.auth))
    .statusCode, 200);
  assert.equal((await post(app, `${base}/modifier-groups`, waiter.auth,
    { name: "Novo" })).statusCode, 403);
  assert.equal((await put(
    app, `${base}/products/${mine.burger.id}/combo`, waiter.auth, {}))
    .statusCode, 403);
  // Shape inválido: obrigatório com min 0 / max < min = 400.
  assert.equal((await post(app, `${base}/modifier-groups`, owner.auth,
    { name: "Ruim", required: true, minSelect: 0 })).statusCode, 400);
  assert.equal((await post(app, `${base}/modifier-groups`, owner.auth,
    { name: "Ruim 2", minSelect: 3, maxSelect: 2 })).statusCode, 400);
});

test("combo: preço fechado, componente fixo e slot de escolha com extra", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const fritas = await makeProduct(app, owner, "Fritas", 1200);
  const refri = await makeProduct(app, owner, "Refrigerante", 600,
    { station: "bar" });
  const suco = await makeProduct(app, owner, "Suco natural", 900,
    { station: "bar" });
  const combo = await makeProduct(app, owner, "Combo Burger", 3500,
    { kind: "combo" });

  // Combo só em produto combo.
  assert.equal((await put(
    app, `${base}/products/${fritas.id}/combo`, owner.auth, {}))
    .statusCode, 400);

  const saved = await put(
    app, `${base}/products/${combo.id}/combo`, owner.auth, {
      components: [{ componentProductId: fritas.id, quantity: 1 }],
      slots: [{
        name: "Escolha a bebida", required: true,
        minSelect: 1, maxSelect: 1,
        options: [
          { componentProductId: refri.id },
          { componentProductId: suco.id, extraPriceCents: 200 },
        ],
      }],
    });
  assert.equal(saved.statusCode, 200, saved.body);
  const slotId = saved.json().combo.slots[0].id;

  const order = await openCounter(app, owner);
  // Slot obrigatório sem escolha = 400.
  const missing = await addItem(app, owner, order.id, {
    productId: combo.id, quantity: 1,
  });
  assert.equal(missing.statusCode, 400, missing.body);
  // Escolha fora do slot = 400.
  const wrong = await addItem(app, owner, order.id, {
    productId: combo.id, quantity: 1,
    selection: { comboChoices: [{ slotId, productId: fritas.id }] },
  });
  assert.equal(wrong.statusCode, 400, wrong.body);

  // Preço fechado 3500 + extra do suco 200 = 3700 (fritas inclusa).
  const added = await addItem(app, owner, order.id, {
    productId: combo.id, quantity: 1,
    selection: { comboChoices: [{ slotId, productId: suco.id }] },
  });
  assert.equal(added.statusCode, 201, added.body);
  const item = added.json().item;
  assert.equal(item.basePriceCents, 3500);
  assert.equal(item.unitPriceCents, 3700);
  assert.deepEqual(
    item.components.map((c: any) =>
      [c.productName, c.slotName, c.extraPriceCents]),
    [["Fritas", null, 0], ["Suco natural", "Escolha a bebida", 200]]);

  const kds = (await get(app, `${base}/kds`, owner.auth)).json().items;
  assert.equal(kds[0].components.length, 2);
});

test("pizza meio a meio: maior, média, regra do produto e observação por metade", async () => {
  const { app } = setup();
  const owner = await register(app);
  const other = await register(app, "Pizzaria Vizinha");
  const base = `/tenants/${owner.tenant.id}`;
  const mussarela = await makeProduct(app, owner, "Pizza Mussarela", 4000,
    { kind: "pizza" });
  const calabresa = await makeProduct(app, owner, "Pizza Calabresa", 5001,
    { kind: "pizza" });
  const burger = await makeProduct(app, owner, "Burger", 2000);
  const foreign = await makeProduct(app, other, "Pizza Alheia", 3000,
    { kind: "pizza" });

  const order = await openCounter(app, owner);
  // Padrão da casa: maior sabor.
  const maior = await addItem(app, owner, order.id, {
    productId: mussarela.id, quantity: 1,
    selection: { pizza: {
      secondFlavorProductId: calabresa.id,
      firstNote: "sem orégano", secondNote: "bem passada",
    } },
  });
  assert.equal(maior.statusCode, 201, maior.body);
  assert.equal(maior.json().item.basePriceCents, 5001);
  assert.equal(maior.json().item.unitPriceCents, 5001);
  assert.deepEqual(
    maior.json().item.components.map((c: any) =>
      [c.kind, c.productName, c.note]),
    [["pizza_half", "Pizza Mussarela", "sem orégano"],
     ["pizza_half", "Pizza Calabresa", "bem passada"]]);
  assert.match(maior.json().item.productName, /meio a meio/);

  // Média da casa: ceil((4000+5001)/2) = 4501.
  const settings = await put(app, `${base}/settings`, owner.auth,
    { pizzaPricingMode: "average" });
  assert.equal(settings.statusCode, 200, settings.body);
  assert.equal(settings.json().settings.pizzaPricingMode, "average");
  const media = await addItem(app, owner, order.id, {
    productId: mussarela.id, quantity: 1,
    selection: { pizza: { secondFlavorProductId: calabresa.id } },
  });
  assert.equal(media.json().item.basePriceCents, 4501);

  // Regra do produto vence a da casa.
  await patch(app, `${base}/products/${mussarela.id}`, owner.auth,
    { pizzaPricingMode: "highest" });
  const produto = await addItem(app, owner, order.id, {
    productId: mussarela.id, quantity: 1,
    selection: { pizza: { secondFlavorProductId: calabresa.id } },
  });
  assert.equal(produto.json().item.basePriceCents, 5001);

  // Inteira: sem componentes, preço do sabor.
  const inteira = await addItem(app, owner, order.id, {
    productId: mussarela.id, quantity: 1,
  });
  assert.equal(inteira.json().item.basePriceCents, 4000);
  assert.deepEqual(inteira.json().item.components, []);

  // Segundo sabor que não é pizza = 400; de outro tenant = 404;
  // meio a meio em produto comum = 400.
  assert.equal((await addItem(app, owner, order.id, {
    productId: mussarela.id, quantity: 1,
    selection: { pizza: { secondFlavorProductId: burger.id } },
  })).statusCode, 400);
  assert.equal((await addItem(app, owner, order.id, {
    productId: mussarela.id, quantity: 1,
    selection: { pizza: { secondFlavorProductId: foreign.id } },
  })).statusCode, 404);
  assert.equal((await addItem(app, owner, order.id, {
    productId: burger.id, quantity: 1,
    selection: { pizza: { secondFlavorProductId: calabresa.id } },
  })).statusCode, 400);
});

test("estoque: baixa componentes do combo, metades e ficha da opção", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;

  const mkIngredient = async (name: string, qty: number) => {
    const ingredient = (await post(app, `${base}/ingredients`,
      owner.auth, { name, unit: "g" })).json().ingredient;
    await post(app, `${base}/ingredients/${ingredient.id}/entries`,
      owner.auth, { quantity: qty, totalCostCents: 1000 });
    return ingredient;
  };
  const batata = await mkIngredient("Batata", 5000);
  const massa = await mkIngredient("Massa", 5000);
  const baconIng = await mkIngredient("Bacon (insumo)", 1000);

  const fritas = await makeProduct(app, owner, "Fritas", 1200,
    { station: "none" });
  await put(app, `${base}/products/${fritas.id}/recipe`, owner.auth, {
    items: [{ ingredientId: batata.id, quantity: 200 }],
  });
  const combo = await makeProduct(app, owner, "Combo Fritas", 2000,
    { kind: "combo", station: "none" });
  await put(app, `${base}/products/${combo.id}/combo`, owner.auth, {
    components: [{ componentProductId: fritas.id, quantity: 2 }],
  });

  const mussarela = await makeProduct(app, owner, "Pizza Mussarela", 4000,
    { kind: "pizza", station: "none" });
  const calabresa = await makeProduct(app, owner, "Pizza Calabresa", 5000,
    { kind: "pizza", station: "none" });
  for (const [pizza, qty] of [[mussarela, 300], [calabresa, 100]] as const)
    await put(app, `${base}/products/${pizza.id}/recipe`, owner.auth, {
      items: [{ ingredientId: massa.id, quantity: qty }],
    });

  // Adicional com ficha própria.
  const burger = await makeProduct(app, owner, "Burger", 2000,
    { station: "none" });
  const group = await makeGroup(app, owner, {
    name: "Adicionais", productIds: [burger.id],
  });
  const bacon = await makeOption(app, owner, group.id, "Bacon", 500);
  const optionRecipe = await put(
    app, `${base}/modifier-options/${bacon.id}/recipe`, owner.auth, {
      items: [{ ingredientId: baconIng.id, quantity: 50 }],
    });
  assert.equal(optionRecipe.statusCode, 200, optionRecipe.body);

  const order = await openCounter(app, owner);
  await addItem(app, owner, order.id,
    { productId: combo.id, quantity: 1 });
  await addItem(app, owner, order.id, {
    productId: mussarela.id, quantity: 1,
    selection: { pizza: { secondFlavorProductId: calabresa.id } },
  });
  await addItem(app, owner, order.id, {
    productId: burger.id, quantity: 2,
    selection: { modifiers: [{ optionId: bacon.id, quantity: 2 }] },
  });
  const total = 2000 + 5000 + 2 * (2000 + 2 * 500);
  const closed = await post(
    app, `${base}/orders/${order.id}/close`, owner.auth,
    { payments: [{ method: "cash", amountCents: total }] });
  assert.equal(closed.statusCode, 200, closed.body);

  const ingredients = (await get(app, `${base}/ingredients`, owner.auth))
    .json().ingredients;
  const stock = (id: string) =>
    ingredients.find((i: any) => i.id === id).stockQuantity;
  // Combo: 2 fritas × 200 g = 400 g de batata.
  assert.equal(stock(batata.id), 4600);
  // Meio a meio: 0,5×300 + 0,5×100 = 200 g de massa.
  assert.equal(stock(massa.id), 4800);
  // Opção: 2 burgers × 2 escolhas × 50 g = 200 g de bacon.
  assert.equal(stock(baconIng.id), 800);
});

test("cardápio público QR (coletivo e individual) e delivery próprio", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const { burger, bacon } = await burgerScenario(app, owner);
  const mussarela = await makeProduct(app, owner, "Pizza Mussarela", 4000,
    { kind: "pizza" });
  const calabresa = await makeProduct(app, owner, "Pizza Calabresa", 5000,
    { kind: "pizza" });
  await put(app, `${base}/settings`, owner.auth, { menuMode: "both" });

  const table = (await post(app, `${base}/tables`, owner.auth,
    { label: "Mesa 3" })).json().table;
  const token = (await get(
    app, `${base}/tables/${table.id}/qr-token`, owner.auth)).json().token;

  const menu = await app.inject({
    method: "GET", url: `/public/menu/${token}`,
  });
  assert.equal(menu.statusCode, 200, menu.body);
  const menuBurger = menu.json().products
    .find((p: any) => p.id === burger.id);
  assert.equal(menuBurger.modifierGroups[0].name, "Adicionais");
  assert.equal(menu.json().settings.pizzaPricingMode, "highest");

  const join = async (payload: object) => {
    const res = await post(app, `/public/menu/${token}/join`, {}, payload);
    assert.equal(res.statusCode, 201, res.body);
    return { "x-participant-token": res.json().participantToken };
  };
  // Coletivo: burger com bacon; sem obrigatório = 400.
  const ana = await join({ name: "Ana", mode: "collective" });
  const bad = await post(app, `/public/menu/${token}/orders`, ana, {
    items: [{ productId: burger.id, quantity: 1 }],
  });
  assert.equal(bad.statusCode, 400, bad.body);
  const ok = await post(app, `/public/menu/${token}/orders`, ana, {
    items: [{
      productId: burger.id, quantity: 1,
      selection: { modifiers: [{ optionId: bacon.id }] },
    }],
  });
  assert.equal(ok.statusCode, 201, ok.body);
  assert.equal(ok.json().items[0].unitPriceCents, 2500);
  assert.equal(
    ok.json().session.order.items[0].modifiers[0].optionName, "Bacon");

  // Individual: pizza meio a meio na comanda da pessoa.
  const beto = await join({ name: "Beto", mode: "individual" });
  const pizza = await post(app, `/public/menu/${token}/orders`, beto, {
    items: [{
      productId: mussarela.id, quantity: 1,
      selection: { pizza: {
        secondFlavorProductId: calabresa.id,
        secondNote: "sem cebola",
      } },
    }],
  });
  assert.equal(pizza.statusCode, 201, pizza.body);
  assert.equal(pizza.json().items[0].unitPriceCents, 5000);
  assert.equal(pizza.json().session.order.items[0].components.length, 2);

  // Delivery próprio: combo/opções pelo link público + tracking.
  await post(app, `${base}/delivery/channels`, owner.auth, {
    type: "proprio", enabled: true,
    config: { minOrderCents: 0, defaultFeeCents: 0 },
  });
  const deliveryToken = (await post(
    app, `${base}/delivery/public-token`, owner.auth, {}))
    .json().token;
  const deliveryMenu = await app.inject({
    method: "GET", url: `/public/delivery/${deliveryToken}`,
  });
  assert.equal(deliveryMenu.statusCode, 200, deliveryMenu.body);
  assert.ok(deliveryMenu.json().products
    .find((p: any) => p.id === burger.id).modifierGroups.length > 0);
  const placed = await app.inject({
    method: "POST", url: `/public/delivery/${deliveryToken}/orders`,
    payload: {
      name: "Cliente", phone: "11944443333", fulfillment: "pickup",
      items: [{
        productId: burger.id, quantity: 1,
        selection: { modifiers: [{ optionId: bacon.id }] },
      }],
    },
  });
  assert.equal(placed.statusCode, 201, placed.body);
  assert.equal(placed.json().deliveryOrder.totalCents, 2500);
  const tracking = await app.inject({
    method: "GET",
    url: `/public/delivery/${deliveryToken}/orders/` +
      placed.json().trackingToken,
  });
  assert.equal(tracking.statusCode, 200, tracking.body);
  assert.equal(tracking.json().items[0].modifiers[0].optionName, "Bacon");
});

test("offline: item com modificadores sincroniza e servidor precifica", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const { burger, bacon } = await burgerScenario(app, owner);

  const create = {
    clientOperationId: randomUUID(), kind: "order.create",
    payload: { type: "counter" },
    clientCreatedAt: new Date().toISOString(),
  };
  const add = {
    clientOperationId: randomUUID(), kind: "order.add_item",
    payload: {
      orderClientOperationId: create.clientOperationId,
      productId: burger.id, quantity: 1,
      selection: { modifiers: [{ optionId: bacon.id }] },
    },
    clientCreatedAt: new Date().toISOString(),
  };
  const res = await post(app, `${base}/sync/operations`, owner.auth,
    { operations: [create, add] });
  assert.equal(res.statusCode, 200, res.body);
  const results = res.json().results;
  assert.deepEqual(results.map((r: any) => r.status),
    ["applied", "applied"]);
  const orderId = results[0].result.orderId ??
    results[0].result.order?.id;
  const detail = (await get(
    app, `${base}/orders/${orderId}`, owner.auth)).json().order;
  assert.equal(detail.items[0].unitPriceCents, 2500);
  assert.equal(detail.items[0].modifiers[0].optionName, "Bacon");

  // Seleção inválida offline (obrigatório sem escolha) é rejeitada
  // na sincronização p/ revisão, sem lançar o item.
  const badAdd = {
    clientOperationId: randomUUID(), kind: "order.add_item",
    payload: {
      orderId, productId: burger.id, quantity: 1, selection: {},
    },
    clientCreatedAt: new Date().toISOString(),
  };
  const bad = await post(app, `${base}/sync/operations`, owner.auth,
    { operations: [badAdd] });
  assert.equal(bad.json().results[0].status, "rejected");
});
