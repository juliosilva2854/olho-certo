import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";

type App = ReturnType<typeof buildApp>;

function setup(config: { corsOrigins?: string[]; nodeEnv?: string } = {}) {
  const store = new MemoryStore();
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    ...config,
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

async function addMember(
  app: App, owner: Awaited<ReturnType<typeof register>>,
  email: string, role: string,
) {
  const res = await app.inject({
    method: "POST", url: `/tenants/${owner.tenant.id}/members`,
    headers: owner.auth, payload: { email, role },
  });
  assert.equal(res.statusCode, 201, res.body);
}

type Auth = Record<string, string>;
type Payload = Record<string, unknown>;
const post = (app: App, url: string, auth: Auth, payload: Payload) =>
  app.inject({ method: "POST", url, headers: auth, payload });
const get = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "GET", url, headers: auth });
const patch = (app: App, url: string, auth: Auth, payload: Payload) =>
  app.inject({ method: "PATCH", url, headers: auth, payload });
const del = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "DELETE", url, headers: auth });

test("CRUD de categorias e produtos, com filtros e productCount", async () => {
  const { app, store } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;

  // Categorias: criação, defaults e ordenação sortOrder -> nome.
  const bebidas = await post(app, `${base}/categories`, owner.auth,
    { name: "Bebidas", sortOrder: 2 });
  assert.equal(bebidas.statusCode, 201, bebidas.body);
  const bebidasCat = bebidas.json().category;
  assert.equal(bebidasCat.active, true);
  assert.equal(bebidasCat.productCount, 0);
  assert.ok(bebidasCat.createdAt && bebidasCat.updatedAt);

  await post(app, `${base}/categories`, owner.auth,
    { name: "Porções", sortOrder: 1 });
  await post(app, `${base}/categories`, owner.auth, { name: "Doces" });

  const list = await get(app, `${base}/categories`, owner.auth);
  assert.equal(list.statusCode, 200);
  assert.deepEqual(
    list.json().categories.map((c: { name: string }) => c.name),
    ["Doces", "Porções", "Bebidas"], // sortOrder 0, 1, 2
  );

  // PATCH parcial + desativar.
  const patched = await patch(
    app, `${base}/categories/${bebidasCat.id}`, owner.auth,
    { sortOrder: 0, active: false },
  );
  assert.equal(patched.statusCode, 200, patched.body);
  assert.equal(patched.json().category.sortOrder, 0);
  assert.equal(patched.json().category.active, false);
  assert.equal(patched.json().category.name, "Bebidas"); // não mexeu
  await patch(app, `${base}/categories/${bebidasCat.id}`, owner.auth,
    { active: true });

  // Produtos: defaults (kitchen, ativo, descrição vazia) e vínculo.
  const suco = await post(app, `${base}/products`, owner.auth, {
    name: "Suco de laranja", priceCents: 1200, categoryId: bebidasCat.id,
  });
  assert.equal(suco.statusCode, 201, suco.body);
  const sucoProduct = suco.json().product;
  assert.equal(sucoProduct.station, "kitchen");
  assert.equal(sucoProduct.active, true);
  assert.equal(sucoProduct.description, "");
  assert.equal(sucoProduct.categoryId, bebidasCat.id);

  const cerveja = await post(app, `${base}/products`, owner.auth, {
    name: "Cerveja artesanal", description: "IPA 473ml", priceCents: 2500,
    categoryId: bebidasCat.id, station: "bar",
  });
  assert.equal(cerveja.statusCode, 201, cerveja.body);

  const avulso = await post(app, `${base}/products`, owner.auth, {
    name: "Água mineral", priceCents: 500, categoryId: null, active: false,
  });
  assert.equal(avulso.statusCode, 201, avulso.body);
  assert.equal(avulso.json().product.categoryId, null);

  // productCount reflete os produtos da categoria.
  const cats = (await get(app, `${base}/categories`, owner.auth)).json();
  assert.equal(
    cats.categories.find((c: { id: string }) => c.id === bebidasCat.id)
      .productCount, 2,
  );

  // Filtros: categoryId, active e q (nome/descrição, case-insensitive).
  const byCategory = await get(
    app, `${base}/products?categoryId=${bebidasCat.id}`, owner.auth);
  assert.equal(byCategory.json().products.length, 2);

  const inactive = await get(app, `${base}/products?active=false`, owner.auth);
  assert.deepEqual(
    inactive.json().products.map((p: { name: string }) => p.name),
    ["Água mineral"],
  );
  const active = await get(app, `${base}/products?active=true`, owner.auth);
  assert.equal(active.json().products.length, 2);

  const search = await get(app, `${base}/products?q=IPA`, owner.auth);
  assert.deepEqual(
    search.json().products.map((p: { name: string }) => p.name),
    ["Cerveja artesanal"],
  );
  const searchName = await get(app, `${base}/products?q=suco`, owner.auth);
  assert.equal(searchName.json().products.length, 1);

  // PATCH de produto: preço, descategorizar (null) e limpar descrição.
  const repriced = await patch(
    app, `${base}/products/${sucoProduct.id}`, owner.auth,
    { priceCents: 1500, categoryId: null },
  );
  assert.equal(repriced.statusCode, 200, repriced.body);
  assert.equal(repriced.json().product.priceCents, 1500);
  assert.equal(repriced.json().product.categoryId, null);

  const cleared = await patch(
    app, `${base}/products/${cerveja.json().product.id}`, owner.auth,
    { description: null },
  );
  assert.equal(cleared.json().product.description, "");

  // DELETE produto e categoria (já sem produtos) -> 204.
  const removed = await del(
    app, `${base}/products/${sucoProduct.id}`, owner.auth);
  assert.equal(removed.statusCode, 204);
  const removedCat = await del(
    app, `${base}/categories/${bebidasCat.id}`, owner.auth);
  // Cerveja ainda está na categoria: bloqueado.
  assert.equal(removedCat.statusCode, 409);
  await del(app, `${base}/products/${cerveja.json().product.id}`, owner.auth);
  const removedCatNow = await del(
    app, `${base}/categories/${bebidasCat.id}`, owner.auth);
  assert.equal(removedCatNow.statusCode, 204);

  const remaining = await get(app, `${base}/products`, owner.auth);
  assert.deepEqual(
    remaining.json().products.map((p: { name: string }) => p.name),
    ["Água mineral"],
  );

  // Auditoria de todas as escritas.
  const actions = store.auditLog.map((a) => a.action);
  for (const action of [
    "category.create", "category.update", "category.delete",
    "product.create", "product.update", "product.delete",
  ]) assert.ok(actions.includes(action), `auditoria sem ${action}`);
});

test("CRUD de áreas e mesas, com mapa (posX/posY) e filtro por área", async () => {
  const { app, store } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;

  const salao = await post(app, `${base}/areas`, owner.auth,
    { name: "Salão", sortOrder: 1 });
  assert.equal(salao.statusCode, 201, salao.body);
  const salaoArea = salao.json().area;
  assert.equal(salaoArea.tableCount, 0);
  await post(app, `${base}/areas`, owner.auth, { name: "Varanda" });

  const areas = await get(app, `${base}/areas`, owner.auth);
  assert.deepEqual(
    areas.json().areas.map((a: { name: string }) => a.name),
    ["Varanda", "Salão"], // sortOrder 0 antes de 1
  );

  const renamed = await patch(
    app, `${base}/areas/${salaoArea.id}`, owner.auth, { name: "Salão principal" });
  assert.equal(renamed.statusCode, 200, renamed.body);
  assert.equal(renamed.json().area.name, "Salão principal");
  assert.equal(renamed.json().area.sortOrder, 1);

  // Mesa com defaults.
  const mesa1 = await post(app, `${base}/tables`, owner.auth,
    { label: "Mesa 1", areaId: salaoArea.id });
  assert.equal(mesa1.statusCode, 201, mesa1.body);
  const table1 = mesa1.json().table;
  assert.equal(table1.seats, 4);
  assert.equal(table1.shape, "square");
  assert.equal(table1.posX, 0);
  assert.equal(table1.posY, 0);
  assert.equal(table1.status, "free");
  assert.equal(table1.active, true);

  const balcao = await post(app, `${base}/tables`, owner.auth, {
    label: "Balcão", seats: 8, shape: "counter", posX: 10.5, posY: 3.25,
    status: "occupied",
  });
  assert.equal(balcao.statusCode, 201, balcao.body);
  assert.equal(balcao.json().table.areaId, null);
  assert.equal(balcao.json().table.posX, 10.5);

  // tableCount e filtro por área.
  const areasNow = (await get(app, `${base}/areas`, owner.auth)).json();
  assert.equal(
    areasNow.areas.find((a: { id: string }) => a.id === salaoArea.id)
      .tableCount, 1,
  );
  const inArea = await get(
    app, `${base}/tables?areaId=${salaoArea.id}`, owner.auth);
  assert.deepEqual(
    inArea.json().tables.map((t: { label: string }) => t.label), ["Mesa 1"]);
  const all = await get(app, `${base}/tables`, owner.auth);
  assert.equal(all.json().tables.length, 2);

  // Arrastar no mapa = PATCH posX/posY; também status/lugares/formato.
  const dragged = await patch(
    app, `${base}/tables/${table1.id}`, owner.auth,
    { posX: 42.5, posY: 17, status: "waiting_order", seats: 6,
      shape: "round" },
  );
  assert.equal(dragged.statusCode, 200, dragged.body);
  assert.equal(dragged.json().table.posX, 42.5);
  assert.equal(dragged.json().table.posY, 17);
  assert.equal(dragged.json().table.status, "waiting_order");
  assert.equal(dragged.json().table.seats, 6);
  assert.equal(dragged.json().table.shape, "round");
  assert.equal(dragged.json().table.label, "Mesa 1");

  // Tirar da área (null) e excluir mesa/área.
  const unassigned = await patch(
    app, `${base}/tables/${table1.id}`, owner.auth, { areaId: null });
  assert.equal(unassigned.json().table.areaId, null);

  assert.equal(
    (await del(app, `${base}/tables/${table1.id}`, owner.auth)).statusCode,
    204);
  assert.equal(
    (await del(app, `${base}/areas/${salaoArea.id}`, owner.auth)).statusCode,
    204);

  const actions = store.auditLog.map((a) => a.action);
  for (const action of [
    "area.create", "area.update", "area.delete",
    "table.create", "table.update", "table.delete",
  ]) assert.ok(actions.includes(action), `auditoria sem ${action}`);
});

test("isolamento multi-tenant: 404 e nada vaza nas listas", async () => {
  const { app } = setup();
  const a = await register(app, "Bar do Julio");
  const b = await register(app, "Restaurante da Ana");
  const baseA = `/tenants/${a.tenant.id}`;
  const baseB = `/tenants/${b.tenant.id}`;

  const catA = (await post(app, `${baseA}/categories`, a.auth,
    { name: "Bebidas" })).json().category;
  const prodA = (await post(app, `${baseA}/products`, a.auth,
    { name: "Suco", priceCents: 1000, categoryId: catA.id })).json().product;
  const areaA = (await post(app, `${baseA}/areas`, a.auth,
    { name: "Salão" })).json().area;
  const tableA = (await post(app, `${baseA}/tables`, a.auth,
    { label: "Mesa 1", areaId: areaA.id })).json().table;
  const catB = (await post(app, `${baseB}/categories`, b.auth,
    { name: "Bebidas" })).json().category; // mesmo nome, outro tenant: ok
  const areaB = (await post(app, `${baseB}/areas`, b.auth,
    { name: "Salão" })).json().area;

  // B não é membro de A: leitura e escrita no tenant de A = 404.
  for (const resource of ["categories", "products", "areas", "tables"]) {
    const res = await get(app, `${baseA}/${resource}`, b.auth);
    assert.equal(res.statusCode, 404, resource);
  }
  assert.equal((await post(app, `${baseA}/categories`, b.auth,
    { name: "Invasão" })).statusCode, 404);
  assert.equal((await patch(app, `${baseA}/products/${prodA.id}`, b.auth,
    { priceCents: 1 })).statusCode, 404);
  assert.equal((await del(app, `${baseA}/tables/${tableA.id}`, b.auth))
    .statusCode, 404);

  // Listas de B não contêm nada de A.
  const productsB = await get(app, `${baseB}/products`, b.auth);
  assert.deepEqual(productsB.json().products, []);
  const tablesB = await get(app, `${baseB}/tables`, b.auth);
  assert.deepEqual(tablesB.json().tables, []);
  const categoriesB = await get(app, `${baseB}/categories`, b.auth);
  assert.deepEqual(
    categoriesB.json().categories.map((c: { id: string }) => c.id),
    [catB.id]);

  // Id de A dentro da rota de B = 404 (não existe naquele tenant).
  assert.equal((await patch(app, `${baseB}/categories/${catA.id}`, b.auth,
    { name: "X" })).statusCode, 404);
  assert.equal((await del(app, `${baseB}/products/${prodA.id}`, b.auth))
    .statusCode, 404);
  assert.equal((await patch(app, `${baseB}/areas/${areaA.id}`, b.auth,
    { name: "X" })).statusCode, 404);
  assert.equal((await del(app, `${baseB}/tables/${tableA.id}`, b.auth))
    .statusCode, 404);

  // Referência cruzada na criação/edição = 404 com mensagem clara.
  const crossProduct = await post(app, `${baseB}/products`, b.auth,
    { name: "Invasor", priceCents: 100, categoryId: catA.id });
  assert.equal(crossProduct.statusCode, 404);
  assert.equal(crossProduct.json().error.message, "Categoria não encontrada");

  const prodB = (await post(app, `${baseB}/products`, b.auth,
    { name: "Prato", priceCents: 3000 })).json().product;
  const crossPatch = await patch(app, `${baseB}/products/${prodB.id}`, b.auth,
    { categoryId: catA.id });
  assert.equal(crossPatch.statusCode, 404);
  assert.equal(crossPatch.json().error.message, "Categoria não encontrada");

  const crossTable = await post(app, `${baseB}/tables`, b.auth,
    { label: "Mesa 9", areaId: areaA.id });
  assert.equal(crossTable.statusCode, 404);
  assert.equal(crossTable.json().error.message, "Área não encontrada");

  const tableB = (await post(app, `${baseB}/tables`, b.auth,
    { label: "Mesa 1", areaId: areaB.id })).json().table;
  const crossTablePatch = await patch(
    app, `${baseB}/tables/${tableB.id}`, b.auth, { areaId: areaA.id });
  assert.equal(crossTablePatch.statusCode, 404);

  // Categoria/área inexistente (uuid válido, sem dono) também é 404.
  const ghost = await post(app, `${baseB}/products`, b.auth, {
    name: "Fantasma", priceCents: 100,
    categoryId: "00000000-0000-4000-8000-000000000000",
  });
  assert.equal(ghost.statusCode, 404);
});

test("waiter lê mas não escreve (403); manager escreve", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Outro Lugar");
  const manager = await register(app, "Terceiro Lugar");
  await addMember(app, owner, waiter.email, "waiter");
  await addMember(app, owner, manager.email, "manager");
  const base = `/tenants/${owner.tenant.id}`;

  const cat = (await post(app, `${base}/categories`, owner.auth,
    { name: "Bebidas" })).json().category;
  const prod = (await post(app, `${base}/products`, owner.auth,
    { name: "Suco", priceCents: 1000, categoryId: cat.id })).json().product;
  const area = (await post(app, `${base}/areas`, owner.auth,
    { name: "Salão" })).json().area;
  const table = (await post(app, `${base}/tables`, owner.auth,
    { label: "Mesa 1", areaId: area.id })).json().table;

  // Leitura liberada para waiter nos 4 recursos.
  for (const resource of ["categories", "products", "areas", "tables"]) {
    const res = await get(app, `${base}/${resource}`, waiter.auth);
    assert.equal(res.statusCode, 200, resource);
  }

  // Escrita bloqueada: POST, PATCH e DELETE.
  const writes: Array<Promise<{ statusCode: number }>> = [
    post(app, `${base}/categories`, waiter.auth, { name: "Nova" }),
    post(app, `${base}/products`, waiter.auth,
      { name: "Novo", priceCents: 100 }),
    post(app, `${base}/areas`, waiter.auth, { name: "Nova" }),
    post(app, `${base}/tables`, waiter.auth, { label: "Mesa 2" }),
    patch(app, `${base}/categories/${cat.id}`, waiter.auth, { active: false }),
    patch(app, `${base}/products/${prod.id}`, waiter.auth, { priceCents: 1 }),
    patch(app, `${base}/areas/${area.id}`, waiter.auth, { name: "X" }),
    patch(app, `${base}/tables/${table.id}`, waiter.auth, { posX: 5 }),
    del(app, `${base}/categories/${cat.id}`, waiter.auth),
    del(app, `${base}/products/${prod.id}`, waiter.auth),
    del(app, `${base}/areas/${area.id}`, waiter.auth),
    del(app, `${base}/tables/${table.id}`, waiter.auth),
  ];
  for (const res of await Promise.all(writes))
    assert.equal(res.statusCode, 403);

  // Manager escreve normalmente.
  const byManager = await post(app, `${base}/categories`, manager.auth,
    { name: "Sobremesas" });
  assert.equal(byManager.statusCode, 201, byManager.body);
  const managerPatch = await patch(
    app, `${base}/tables/${table.id}`, manager.auth, { posX: 9 });
  assert.equal(managerPatch.statusCode, 200, managerPatch.body);
});

test("delete bloqueado com filhos (409) e duplicidade case-insensitive (409)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;

  const cat = (await post(app, `${base}/categories`, owner.auth,
    { name: "Bebidas" })).json().category;
  await post(app, `${base}/products`, owner.auth,
    { name: "Suco", priceCents: 1000, categoryId: cat.id });
  const blockedCat = await del(app, `${base}/categories/${cat.id}`, owner.auth);
  assert.equal(blockedCat.statusCode, 409);
  assert.equal(blockedCat.json().error.code, "conflict");
  assert.match(blockedCat.json().error.message, /desative/i);

  const area = (await post(app, `${base}/areas`, owner.auth,
    { name: "Salão" })).json().area;
  await post(app, `${base}/tables`, owner.auth,
    { label: "Mesa 1", areaId: area.id });
  const blockedArea = await del(app, `${base}/areas/${area.id}`, owner.auth);
  assert.equal(blockedArea.statusCode, 409);
  assert.match(blockedArea.json().error.message, /mesas/i);

  // Duplicidade no mesmo tenant, ignorando maiúsculas/minúsculas.
  assert.equal((await post(app, `${base}/categories`, owner.auth,
    { name: "bebidas" })).statusCode, 409);
  assert.equal((await post(app, `${base}/categories`, owner.auth,
    { name: "  BEBIDAS  " })).statusCode, 409); // trim antes de comparar
  assert.equal((await post(app, `${base}/areas`, owner.auth,
    { name: "SALÃO" })).statusCode, 409);
  assert.equal((await post(app, `${base}/tables`, owner.auth,
    { label: "mesa 1" })).statusCode, 409);

  // Renomear para nome já usado também é 409; manter o próprio nome, ok.
  const other = (await post(app, `${base}/categories`, owner.auth,
    { name: "Doces" })).json().category;
  assert.equal((await patch(app, `${base}/categories/${other.id}`, owner.auth,
    { name: "Bebidas" })).statusCode, 409);
  assert.equal((await patch(app, `${base}/categories/${cat.id}`, owner.auth,
    { name: "BEBIDAS" })).statusCode, 200);

  const table2 = (await post(app, `${base}/tables`, owner.auth,
    { label: "Mesa 2" })).json().table;
  assert.equal((await patch(app, `${base}/tables/${table2.id}`, owner.auth,
    { label: "MESA 1" })).statusCode, 409);
});

test("validação (400) nos 4 recursos e nas queries", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;

  const invalid: Array<[string, Payload]> = [
    [`${base}/categories`, { name: "" }],
    [`${base}/categories`, { name: "x".repeat(81) }],
    [`${base}/categories`, { name: "Ok", sortOrder: 1.5 }],
    [`${base}/categories`, {}],
    [`${base}/products`, { name: "Sem preço" }],
    [`${base}/products`, { name: "Negativo", priceCents: -1 }],
    [`${base}/products`, { name: "Quebrado", priceCents: 10.5 }],
    [`${base}/products`, { name: "x".repeat(121), priceCents: 100 }],
    [`${base}/products`, { name: "Praça", priceCents: 100, station: "grill" }],
    [`${base}/products`, { name: "Cat", priceCents: 100, categoryId: "abc" }],
    [`${base}/areas`, { name: "" }],
    [`${base}/areas`, { name: "x".repeat(81) }],
    [`${base}/tables`, { label: "" }],
    [`${base}/tables`, { label: "x".repeat(41) }],
    [`${base}/tables`, { label: "Mesa", seats: 0 }],
    [`${base}/tables`, { label: "Mesa", seats: 51 }],
    [`${base}/tables`, { label: "Mesa", seats: 2.5 }],
    [`${base}/tables`, { label: "Mesa", shape: "triangle" }],
    [`${base}/tables`, { label: "Mesa", status: "dormindo" }],
    [`${base}/tables`, { label: "Mesa", posX: "10" }],
    [`${base}/tables`, { label: "Mesa", areaId: "abc" }],
  ];
  for (const [url, payload] of invalid) {
    const res = await post(app, url, owner.auth, payload);
    assert.equal(res.statusCode, 400, `${url} ${JSON.stringify(payload)}`);
    assert.equal(res.json().error.code, "validation_error");
  }

  // PATCH vazio e PATCH inválido.
  const cat = (await post(app, `${base}/categories`, owner.auth,
    { name: "Bebidas" })).json().category;
  assert.equal((await patch(app, `${base}/categories/${cat.id}`, owner.auth,
    {})).statusCode, 400);
  assert.equal((await patch(app, `${base}/categories/${cat.id}`, owner.auth,
    { name: "" })).statusCode, 400);

  // Query inválida.
  assert.equal((await get(app, `${base}/products?active=banana`, owner.auth))
    .statusCode, 400);
  assert.equal((await get(app, `${base}/products?categoryId=abc`, owner.auth))
    .statusCode, 400);
  assert.equal((await get(app, `${base}/tables?areaId=abc`, owner.auth))
    .statusCode, 400);

  // Id malformado no path = 404 (não vaza, não quebra).
  assert.equal((await patch(app, `${base}/products/abc`, owner.auth,
    { priceCents: 1 })).statusCode, 404);
  assert.equal((await del(app, `${base}/tables/abc`, owner.auth))
    .statusCode, 404);

  // Sem token = 401 também nas rotas novas.
  const noToken = await app.inject({ method: "GET", url: `${base}/products` });
  assert.equal(noToken.statusCode, 401);
});

test("CORS: preflight e resposta para origem liberada; outras sem header", async () => {
  const { app } = setup();
  const owner = await register(app);
  const url = `/tenants/${owner.tenant.id}/categories`;

  const preflight = await app.inject({
    method: "OPTIONS", url,
    headers: {
      origin: "http://localhost:5173",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization,content-type",
    },
  });
  assert.equal(preflight.statusCode, 204);
  assert.equal(
    preflight.headers["access-control-allow-origin"],
    "http://localhost:5173",
  );
  assert.match(
    String(preflight.headers["access-control-allow-methods"]), /PATCH/);
  assert.match(
    String(preflight.headers["access-control-allow-headers"]),
    /Authorization/);

  // Resposta real também carrega o header (inclusive erro de auth).
  const real = await app.inject({
    method: "GET", url,
    headers: { ...owner.auth, origin: "http://localhost:5173" },
  });
  assert.equal(real.statusCode, 200);
  assert.equal(
    real.headers["access-control-allow-origin"], "http://localhost:5173");

  // Origem fora da lista: sem header de liberação.
  const evil = await app.inject({
    method: "OPTIONS", url,
    headers: {
      origin: "https://site-malicioso.example",
      "access-control-request-method": "POST",
    },
  });
  assert.equal(evil.headers["access-control-allow-origin"], undefined);
  const evilReal = await app.inject({
    method: "GET", url,
    headers: { ...owner.auth, origin: "https://site-malicioso.example" },
  });
  assert.equal(evilReal.headers["access-control-allow-origin"], undefined);

  // Lista customizada substitui o padrão em produção. (Fora de
  // produção, origens da rede local são liberadas automaticamente —
  // ver rede-local.test.ts.)
  const { app: custom } = setup({
    corsOrigins: ["https://app.exemplo.com"], nodeEnv: "production",
  });
  const customPreflight = await custom.inject({
    method: "OPTIONS", url: "/health",
    headers: {
      origin: "https://app.exemplo.com",
      "access-control-request-method": "GET",
    },
  });
  assert.equal(
    customPreflight.headers["access-control-allow-origin"],
    "https://app.exemplo.com",
  );
  const defaultNowBlocked = await custom.inject({
    method: "OPTIONS", url: "/health",
    headers: {
      origin: "http://localhost:5173",
      "access-control-request-method": "GET",
    },
  });
  assert.equal(
    defaultNowBlocked.headers["access-control-allow-origin"], undefined);
});
