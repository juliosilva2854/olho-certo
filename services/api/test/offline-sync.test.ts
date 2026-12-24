// Offline-first (0015): sincronização da fila local do PDV.
// Dedupe por client_operation_id, ordem do lote, conflito rejeitado
// (servidor vence) e limites (só dinheiro/manual no fechamento).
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
async function register(app: App, tenantName = "Bar Offline") {
  seq += 1;
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName, name: `Pessoa ${seq}`,
      email: `offline${seq}@exemplo.com`, password: "senha-forte-123",
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  return {
    ...body,
    auth: { authorization: `Bearer ${body.accessToken}` },
    email: `offline${seq}@exemplo.com`,
  };
}
type Person = Awaited<ReturnType<typeof register>>;
type Auth = Record<string, string>;

const post = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "POST", url, headers: auth, payload });
const get = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "GET", url, headers: auth });

async function makeProduct(
  app: App, owner: Person, name: string, priceCents: number,
  station: string,
) {
  const res = await post(app, `/tenants/${owner.tenant.id}/products`,
    owner.auth, { name, priceCents, station });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().product;
}
async function makeTable(app: App, owner: Person, label: string) {
  const res = await post(app, `/tenants/${owner.tenant.id}/tables`,
    owner.auth, { label });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().table;
}

interface SyncOp {
  clientOperationId: string;
  kind: string;
  payload: Record<string, unknown>;
  clientCreatedAt?: string;
  createdByUserId?: string;
}
const op = (kind: string, payload: Record<string, unknown>): SyncOp => ({
  clientOperationId: randomUUID(), kind, payload,
  clientCreatedAt: new Date().toISOString(),
});

async function sync(app: App, person: Person, operations: SyncOp[]) {
  const res = await post(
    app, `/tenants/${person.tenant.id}/sync/operations`,
    person.auth, { operations });
  assert.equal(res.statusCode, 200, res.body);
  return res.json().results as Array<{
    clientOperationId: string; status: string;
    result?: any; error?: { code: string; message: string };
  }>;
}

test("lote offline completo em ordem: abrir mesa, item, conta, fechar em dinheiro", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const porcao = await makeProduct(app, owner, "Porção", 5000, "kitchen");
  const mesa = await makeTable(app, owner, "Mesa 1");

  const create = op("order.create", { type: "table", tableId: mesa.id });
  const add = op("order.add_item", {
    orderClientOperationId: create.clientOperationId,
    productId: porcao.id, quantity: 2,
  });
  const bill = op("order.request_bill", {
    orderClientOperationId: create.clientOperationId,
  });
  // Item de cozinha ainda "pendente" no sistema: o cliente pagou em
  // dinheiro e saiu durante a queda (deliverPendingItems).
  const close = op("order.close", {
    orderClientOperationId: create.clientOperationId,
    serviceFeePercent: 10,
    payments: [{ method: "cash", amountCents: 12000 }],
    deliverPendingItems: true,
  });
  const results = await sync(app, owner, [create, add, bill, close]);
  assert.deepEqual(results.map((r) => r.status),
    ["applied", "applied", "applied", "applied"]);

  const orderId = results[0]!.result.order.id;
  const detail = (await get(app, `${base}/orders/${orderId}`, owner.auth))
    .json().order;
  assert.equal(detail.status, "closed");
  assert.equal(detail.subtotalCents, 10000);
  assert.equal(detail.totalCents, 11000); // +10% taxa
  assert.equal(detail.changeCents, 1000);
  assert.equal(detail.payments.length, 1);
  assert.equal(detail.payments[0].method, "cash");
  assert.equal(detail.items.length, 1);
  assert.equal(detail.items[0].status, "delivered");
  const tables = (await get(app, `${base}/tables`, owner.auth))
    .json().tables;
  assert.equal(tables[0].status, "free");
});

test("dedupe: reenviar o mesmo lote não duplica venda, item nem pagamento", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const agua = await makeProduct(app, owner, "Água", 500, "none");

  const create = op("order.create",
    { type: "counter", customerName: "Balcão" });
  const add = op("order.add_item", {
    orderClientOperationId: create.clientOperationId,
    productId: agua.id, quantity: 1,
  });
  const close = op("order.close", {
    orderClientOperationId: create.clientOperationId,
    payments: [{ method: "cash", amountCents: 500 }],
  });
  const batch = [create, add, close];
  const first = await sync(app, owner, batch);
  assert.deepEqual(first.map((r) => r.status),
    ["applied", "applied", "applied"]);
  const orderId = first[0]!.result.order.id;

  // Aparelho não viu a resposta (conexão caiu de novo) e reenvia tudo.
  const second = await sync(app, owner, batch);
  assert.deepEqual(second.map((r) => r.status),
    ["duplicate", "duplicate", "duplicate"]);
  assert.equal(second[0]!.result.order.id, orderId);

  const closed = (await get(app, `${base}/orders?status=closed`, owner.auth))
    .json().orders;
  assert.equal(closed.length, 1);
  const detail = (await get(app, `${base}/orders/${orderId}`, owner.auth))
    .json().order;
  assert.equal(detail.items.length, 1);
  assert.equal(detail.payments.length, 1);
  assert.equal(detail.totalCents, 500);
});

test("conflito: mesa já com comanda aberta rejeita a abertura e o dependente, sem travar o lote", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const agua = await makeProduct(app, owner, "Água", 500, "none");
  const mesa = await makeTable(app, owner, "Mesa 7");
  // Outro terminal abriu a mesa enquanto este estava offline.
  const online = await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: mesa.id });
  assert.equal(online.statusCode, 201, online.body);

  const create = op("order.create", { type: "table", tableId: mesa.id });
  const add = op("order.add_item", {
    orderClientOperationId: create.clientOperationId,
    productId: agua.id, quantity: 1,
  });
  const counter = op("order.create", { type: "counter" });
  const results = await sync(app, owner, [create, add, counter]);
  assert.equal(results[0]!.status, "rejected");
  assert.match(results[0]!.error!.message, /comanda aberta/i);
  assert.equal(results[1]!.status, "rejected");
  assert.match(results[1]!.error!.message, /não foi aceita/i);
  assert.equal(results[2]!.status, "applied");

  // Reenvio da rejeitada devolve a mesma rejeição (não reexecuta),
  // mesmo depois de a mesa liberar: revisão humana decide de novo.
  const onlineId = online.json().order.id;
  const closeOnline = await post(
    app, `${base}/orders/${onlineId}/close`, owner.auth,
    { payments: [] });
  assert.equal(closeOnline.statusCode, 200, closeOnline.body);
  const retry = await sync(app, owner, [create]);
  assert.equal(retry[0]!.status, "rejected");
  const open = (await get(app, `${base}/orders?status=open`, owner.auth))
    .json().orders;
  assert.equal(open.length, 1); // só a de balcão
  assert.equal(open[0].type, "counter");
});

test("conflito: item e fechamento em comanda já fechada por outro são rejeitados", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const agua = await makeProduct(app, owner, "Água", 500, "none");
  const created = await post(app, `${base}/orders`, owner.auth,
    { type: "counter" });
  const orderId = created.json().order.id;
  await post(app, `${base}/orders/${orderId}/items`, owner.auth,
    { productId: agua.id, quantity: 1 });
  const closed = await post(app, `${base}/orders/${orderId}/close`,
    owner.auth, { payments: [{ method: "cash", amountCents: 500 }] });
  assert.equal(closed.statusCode, 200, closed.body);

  const results = await sync(app, owner, [
    op("order.add_item",
      { orderId, productId: agua.id, quantity: 1 }),
    op("order.close", {
      orderId, payments: [{ method: "cash", amountCents: 500 }],
    }),
    op("order.request_bill", { orderId }),
  ]);
  assert.deepEqual(results.map((r) => r.status),
    ["rejected", "rejected", "rejected"]);
  const detail = (await get(app, `${base}/orders/${orderId}`, owner.auth))
    .json().order;
  assert.equal(detail.items.length, 1);
  assert.equal(detail.payments.length, 1); // nada duplicou
});

test("limites offline: Pix/cartão no fechamento e pagamento insuficiente são rejeitados", async () => {
  const { app } = setup();
  const owner = await register(app);
  const agua = await makeProduct(app, owner, "Água", 500, "none");
  const create = op("order.create", { type: "counter" });
  const add = op("order.add_item", {
    orderClientOperationId: create.clientOperationId,
    productId: agua.id, quantity: 2,
  });
  const pixClose = op("order.close", {
    orderClientOperationId: create.clientOperationId,
    payments: [{ method: "pix", amountCents: 1000 }],
  });
  const shortClose = op("order.close", {
    orderClientOperationId: create.clientOperationId,
    payments: [{ method: "cash", amountCents: 100 }],
  });
  const results = await sync(app, owner,
    [create, add, pixClose, shortClose]);
  assert.deepEqual(results.map((r) => r.status),
    ["applied", "applied", "rejected", "rejected"]);
  assert.equal(results[2]!.error!.code, "validation_error");
  assert.match(results[3]!.error!.message, /insuficiente/i);
});

test("papel: garçom abre e lança, mas o fechamento dele é rejeitado", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Outro bar");
  const addMember = await post(
    app, `/tenants/${owner.tenant.id}/members`, owner.auth,
    { email: waiter.email, role: "waiter" });
  assert.equal(addMember.statusCode, 201, addMember.body);
  const agua = await makeProduct(app, owner, "Água", 500, "none");
  // O garçom sincroniza no tenant do dono (não no dele).
  const asWaiter: Person = { ...waiter, tenant: owner.tenant };
  const create = op("order.create", { type: "counter" });
  const add = op("order.add_item", {
    orderClientOperationId: create.clientOperationId,
    productId: agua.id, quantity: 1,
  });
  const close = op("order.close", {
    orderClientOperationId: create.clientOperationId,
    payments: [{ method: "cash", amountCents: 500 }],
  });
  const results = await sync(app, asWaiter, [create, add, close]);
  assert.deepEqual(results.map((r) => r.status),
    ["applied", "applied", "rejected"]);
  assert.equal(results[2]!.error!.code, "forbidden");
});

test("mesmo id com outro conteúdo não executa de novo; outro tenant é independente", async () => {
  const { app } = setup();
  const owner = await register(app);
  const other = await register(app, "Bar Vizinho");
  const create = op("order.create", { type: "counter" });
  const first = await sync(app, owner, [create]);
  assert.equal(first[0]!.status, "applied");

  const reused = await sync(app, owner, [{
    ...create, payload: { type: "counter", customerName: "Outro" },
  }]);
  assert.equal(reused[0]!.status, "rejected");
  assert.equal(reused[0]!.error!.code, "operation_id_reused");
  const open = (await get(
    app, `/tenants/${owner.tenant.id}/orders?status=open`, owner.auth))
    .json().orders;
  assert.equal(open.length, 1);

  // O mesmo clientOperationId em outro estabelecimento é outra operação.
  const elsewhere = await sync(app, other, [create]);
  assert.equal(elsewhere[0]!.status, "applied");
  assert.notEqual(elsewhere[0]!.result.order.id, first[0]!.result.order.id);

  // Não-membro nem enxerga a rota do tenant.
  const stranger = await post(
    app, `/tenants/${owner.tenant.id}/sync/operations`, other.auth,
    { operations: [op("order.create", { type: "counter" })] });
  assert.equal(stranger.statusCode, 404, stranger.body);
});

test("operação em andamento (processing) responde in_progress sem executar", async () => {
  const { app, store } = setup();
  const owner = await register(app);
  const create = op("order.create", { type: "counter" });
  // Simula outra sincronização executando (ou API que caiu no meio):
  // reivindica sem concluir, com o mesmo hash que a rota calcularia.
  const { createHash } = await import("node:crypto");
  const payloadHash = createHash("sha256")
    .update('{"kind":"order.create","payload":{"type":"counter"}}')
    .digest("hex");
  await store.claimClientOperation({
    tenantId: owner.tenant.id, userId: owner.user.id,
    clientOperationId: create.clientOperationId, kind: "order.create",
    payloadHash, clientCreatedAt: null,
  });
  const results = await sync(app, owner, [create]);
  assert.equal(results[0]!.status, "in_progress");
  const open = (await get(
    app, `/tenants/${owner.tenant.id}/orders?status=open`, owner.auth))
    .json().orders;
  assert.equal(open.length, 0); // nada executou por cima
});

test("ordem do lote manda: dependente antes da abertura é rejeitado", async () => {
  const { app } = setup();
  const owner = await register(app);
  const agua = await makeProduct(app, owner, "Água", 500, "none");
  const create = op("order.create", { type: "counter" });
  const add = op("order.add_item", {
    orderClientOperationId: create.clientOperationId,
    productId: agua.id, quantity: 1,
  });
  const results = await sync(app, owner, [add, create]);
  assert.deepEqual(results.map((r) => r.status),
    ["rejected", "applied"]);
});
