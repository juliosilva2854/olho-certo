import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { dashboardPeriod } from "../src/analytics.js";
import { LogEmailAdapter, type PasswordResetEmail } from "../src/email.js";
import { MemoryStore } from "../src/memory-store.js";
import type { Order, OrderItem } from "../src/store.js";

type App = ReturnType<typeof buildApp>;
type Auth = Record<string, string>;

function setup(options: {
  platformAdminEmails?: string[];
  sentResets?: PasswordResetEmail[];
} = {}) {
  const store = new MemoryStore();
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    platformAdminEmails: options.platformAdminEmails,
    emailAdapter: options.sentResets
      ? { sendPasswordReset: async (input) => {
          options.sentResets!.push(input);
        } }
      : undefined,
  });
  return { store, app };
}

let seq = 0;
async function register(
  app: App, tenantName = "Bar do Julio", email?: string,
) {
  seq += 1;
  const finalEmail = email ?? `pessoa${seq}@exemplo.com`;
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName, name: `Pessoa ${seq}`,
      email: finalEmail, password: "senha-forte-123",
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  return {
    ...body, email: finalEmail,
    auth: { authorization: `Bearer ${body.accessToken}` } as Auth,
  };
}
type Person = Awaited<ReturnType<typeof register>>;

const get = (app: App, url: string, auth?: Auth) =>
  app.inject({ method: "GET", url, headers: auth });
const post = (app: App, url: string, auth: Auth | undefined, payload?: object) =>
  app.inject({ method: "POST", url, headers: auth, payload });
const patch = (app: App, url: string, auth: Auth, payload: object) =>
  app.inject({ method: "PATCH", url, headers: auth, payload });
const del = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "DELETE", url, headers: auth });

async function addMember(
  app: App, owner: Person, member: Person, role: string,
) {
  const res = await post(app, `/tenants/${owner.tenant.id}/members`,
    owner.auth, { email: member.email, role });
  assert.equal(res.statusCode, 201, res.body);
}

// ---- Seed direto no store p/ números determinísticos do dashboard ----

function seedOrder(
  store: MemoryStore, tenantId: string,
  input: Partial<Order> & { closedAt?: Date | null },
): Order {
  const now = new Date();
  const order: Order = {
    id: randomUUID(), tenantId, type: "counter",
    status: input.closedAt ? "closed" : "open",
    tableId: null, parentOrderId: null, participantName: null,
    customerName: null, customerPhone: null, loyaltyAccountId: null,
    couponId: null, couponCode: null, couponDiscountCents: 0,
    loyaltyPointsRedeemed: 0, loyaltyDiscountCents: 0,
    loyaltyPointsEarned: 0, waiterId: null,
    cashSessionId: null, billRequestedAt: null,
    discountCents: 0, discountPercent: null, serviceFeePercent: 0,
    serviceFeeCents: 0, subtotalCents: input.totalCents ?? 0,
    totalCents: input.totalCents ?? 0, splitCount: 1, changeCents: 0,
    cancelReason: null, openedAt: now, closedAt: null,
    cancelledAt: null, createdAt: now, updatedAt: now,
    ...input,
  };
  store.orders.push(order);
  return order;
}

function seedItem(
  store: MemoryStore, tenantId: string, orderId: string,
  input: Partial<OrderItem> = {},
): OrderItem {
  const now = new Date();
  const item: OrderItem = {
    id: randomUUID(), tenantId, orderId,
    productId: randomUUID(), productName: "Item",
    unitPriceCents: 1000, basePriceCents: 1000, quantity: 1, note: "",
    station: "kitchen", status: "delivered", source: "staff",
    modifiers: [], components: [],
    authorName: null, authorParticipantId: null,
    ncm: null, cfop: null, csosn: null,
    createdAt: now, startedAt: null, readyAt: null,
    deliveredAt: now, cancelledAt: null, updatedAt: now,
    ...input,
  };
  store.orderItems.push(item);
  return item;
}

function seedPayment(
  store: MemoryStore, tenantId: string, orderId: string,
  method: "cash" | "pix" | "card" | "other", amountCents: number,
) {
  store.payments.push({
    id: randomUUID(), tenantId, orderId, method, amountCents,
    provider: null, externalId: null, nsu: null, authCode: null,
    paymentIntentId: null, reversedAt: null, createdAt: new Date(),
  });
}

test("dashboard: números de hoje/7d/30d, série, top, pagamentos, cozinha, caixa", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const tenantId = owner.tenant.id as string;
  const now = new Date();
  const period = dashboardPeriod("hoje", "America/Sao_Paulo", now);
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

  // Caixa aberto vinculado à primeira venda de hoje.
  const sessionId = randomUUID();
  store.cashSessions.push({
    id: sessionId, tenantId, status: "open",
    openingFloatCents: 10_000, countedCents: null,
    openedBy: owner.user.id, closedBy: null,
    openedAt: minutesAgo(180), closedAt: null,
    createdAt: minutesAgo(180), updatedAt: minutesAgo(180),
  });
  store.cashMovements.push({
    id: randomUUID(), tenantId, sessionId, kind: "withdrawal",
    amountCents: 1000, note: "", createdBy: owner.user.id,
    createdAt: minutesAgo(60),
  });

  // Hoje: 2 comandas fechadas (10_000 c/ troco 2_000 + 5_000).
  const sale1 = seedOrder(store, tenantId, {
    totalCents: 10_000, changeCents: 2000,
    closedAt: minutesAgo(10), cashSessionId: sessionId,
  });
  seedPayment(store, tenantId, sale1.id, "cash", 8000);
  seedPayment(store, tenantId, sale1.id, "pix", 4000);
  const productX = randomUUID();
  const productY = randomUUID();
  seedItem(store, tenantId, sale1.id, {
    productId: productX, productName: "Burger",
    quantity: 2, unitPriceCents: 3000,
  });
  seedItem(store, tenantId, sale1.id, {
    productId: productY, productName: "Suco",
    quantity: 1, unitPriceCents: 4000, station: "bar",
  });
  const sale2 = seedOrder(store, tenantId, {
    totalCents: 5000, closedAt: minutesAgo(5),
  });
  seedPayment(store, tenantId, sale2.id, "card", 5000);
  seedItem(store, tenantId, sale2.id, {
    productId: productX, productName: "Burger",
    quantity: 1, unitPriceCents: 3000,
  });
  // Ontem (período anterior de 'hoje'): 10_000.
  const yesterday = seedOrder(store, tenantId, {
    totalCents: 10_000,
    closedAt: new Date(period.previousFrom.getTime() + 3600_000),
  });
  seedPayment(store, tenantId, yesterday.id, "cash", 10_000);

  // Comanda aberta (7_000) + fila da cozinha + tempos de preparo.
  const open = seedOrder(store, tenantId, {});
  seedItem(store, tenantId, open.id, {
    productName: "Pizza", quantity: 1, unitPriceCents: 7000,
    status: "pending",
  });
  seedItem(store, tenantId, open.id, { status: "preparing", unitPriceCents: 0 });
  seedItem(store, tenantId, open.id, { station: "bar", status: "ready", unitPriceCents: 0 });
  seedItem(store, tenantId, open.id, { station: "counter", unitPriceCents: 0 });
  seedItem(store, tenantId, open.id, { station: "none", unitPriceCents: 0 });
  // Preparos de hoje: 600s e 300s -> média 450s (itens entregues).
  seedItem(store, tenantId, open.id, {
    startedAt: minutesAgo(40), readyAt: minutesAgo(30), unitPriceCents: 0,
  });
  seedItem(store, tenantId, open.id, {
    startedAt: minutesAgo(25), readyAt: minutesAgo(20), unitPriceCents: 0,
  });

  // Mesas: 2 em atendimento, 1 livre, 1 inativa (fora da conta).
  for (const [label, status, active] of [
    ["Mesa 1", "occupied", true],
    ["Mesa 2", "waiting_service", true],
    ["Mesa 3", "free", true],
    ["Mesa 4", "occupied", false],
  ] as const) {
    store.tables.push({
      id: randomUUID(), tenantId, areaId: null, label, seats: 4,
      shape: "square", posX: 0, posY: 0, status, active,
      menuMode: null,
      createdAt: now, updatedAt: now,
    });
  }

  const res = await get(app,
    `/tenants/${tenantId}/dashboard?range=hoje&tz=America/Sao_Paulo`,
    owner.auth);
  assert.equal(res.statusCode, 200, res.body);
  const d = res.json();
  assert.equal(d.range, "hoje");
  assert.equal(d.tz, "America/Sao_Paulo");
  assert.equal(d.period.from, period.from.toISOString());
  assert.equal(d.period.to, period.to.toISOString());
  assert.equal(d.previousPeriod.from, period.previousFrom.toISOString());
  assert.deepEqual(d.sales, {
    totalCents: 15_000, previousTotalCents: 10_000, changePct: 50,
    ordersClosed: 2, previousOrdersClosed: 1, avgTicketCents: 7500,
  });
  assert.deepEqual(d.openOrders, { count: 1, totalCents: 7000 });
  assert.deepEqual(d.tables, { occupied: 2, total: 3 });
  // cash líquido de troco: 8_000 - 2_000 = 6_000; soma = total vendido.
  assert.deepEqual(d.paymentsByMethod, [
    { method: "cash", totalCents: 6000, count: 1 },
    { method: "card", totalCents: 5000, count: 1 },
    { method: "pix", totalCents: 4000, count: 1 },
  ]);
  // Série por hora: todas as horas do dia até agora, soma = vendas.
  assert.equal(d.salesSeries.length, period.buckets.length);
  assert.equal(
    d.salesSeries.reduce(
      (s: number, b: { totalCents: number }) => s + b.totalCents, 0),
    15_000);
  assert.equal(
    d.salesSeries.reduce(
      (s: number, b: { orders: number }) => s + b.orders, 0), 2);
  assert.deepEqual(d.topProducts, [
    { productId: productX, name: "Burger", quantity: 3, revenueCents: 9000 },
    { productId: productY, name: "Suco", quantity: 1, revenueCents: 4000 },
  ]);
  assert.deepEqual(d.kitchen.itemsByStation, [
    { station: "kitchen", pending: 1, preparing: 1, ready: 0, delivered: 2 },
    { station: "bar", pending: 0, preparing: 0, ready: 1, delivered: 0 },
    { station: "counter", pending: 0, preparing: 0, ready: 0, delivered: 1 },
  ]);
  assert.equal(d.kitchen.avgPrepSeconds, 450);
  // Esperado em caixa: fundo 10_000 + cash líquido 6_000 - sangria 1_000.
  assert.equal(d.cash.open, true);
  assert.equal(d.cash.sessionId, sessionId);
  assert.equal(d.cash.expectedCents, 15_000);
  assert.ok(d.cash.openedAt);

  // 7d inclui ontem; período anterior vazio -> changePct null.
  const week = (await get(app,
    `/tenants/${tenantId}/dashboard?range=7d`, owner.auth)).json();
  assert.equal(week.sales.totalCents, 25_000);
  assert.equal(week.sales.ordersClosed, 3);
  assert.equal(week.sales.previousTotalCents, 0);
  assert.equal(week.sales.changePct, null);
  assert.equal(week.salesSeries.length, 7);
  assert.equal(week.salesSeries[6].totalCents, 15_000);
  assert.equal(week.salesSeries[5].totalCents, 10_000);

  const month = (await get(app,
    `/tenants/${tenantId}/dashboard?range=30d`, owner.auth)).json();
  assert.equal(month.sales.totalCents, 25_000);
  assert.equal(month.salesSeries.length, 30);

  // Sem range = hoje; tz inválido e range inválido = 400.
  const padrao = (await get(app,
    `/tenants/${tenantId}/dashboard`, owner.auth)).json();
  assert.equal(padrao.range, "hoje");
  assert.equal((await get(app,
    `/tenants/${tenantId}/dashboard?tz=Nao/Existe`, owner.auth)).statusCode,
    400);
  assert.equal((await get(app,
    `/tenants/${tenantId}/dashboard?range=ano`, owner.auth)).statusCode, 400);
});

test("dashboard: cashier só hoje, waiter/kitchen 403, manager tudo, isolamento 404", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const manager = await register(app, "Loja do Gerente");
  const cashier = await register(app, "Loja do Caixa");
  const waiter = await register(app, "Loja do Garçom");
  const kitchen = await register(app, "Loja da Cozinha");
  const outsider = await register(app, "Loja de Fora");
  await addMember(app, owner, manager, "manager");
  await addMember(app, owner, cashier, "cashier");
  await addMember(app, owner, waiter, "waiter");
  await addMember(app, owner, kitchen, "kitchen");
  // Venda do tenant de fora não vaza p/ o dashboard do owner.
  seedOrder(store, outsider.tenant.id, {
    totalCents: 999_999, closedAt: new Date(),
  });

  const url = (range: string) =>
    `/tenants/${owner.tenant.id}/dashboard?range=${range}`;
  assert.equal((await get(app, url("hoje"), cashier.auth)).statusCode, 200);
  assert.equal((await get(app, url("7d"), cashier.auth)).statusCode, 403);
  assert.equal((await get(app, url("30d"), cashier.auth)).statusCode, 403);
  assert.equal((await get(app, url("hoje"), waiter.auth)).statusCode, 403);
  assert.equal((await get(app, url("hoje"), kitchen.auth)).statusCode, 403);
  assert.equal((await get(app, url("30d"), manager.auth)).statusCode, 200);
  assert.equal((await get(app, url("hoje"), outsider.auth)).statusCode, 404);
  const mine = (await get(app, url("hoje"), owner.auth)).json();
  assert.equal(mine.sales.totalCents, 0);
  assert.deepEqual(mine.cash, { open: false });
});

test("admin: senha não promove (0014), 404 p/ não-admin, overview/tenants/PATCH, suspender e reativar", async () => {
  const { store, app } = setup({
    platformAdminEmails: ["Admin@Exemplo.com"],
  });
  const admin = await register(app, "Plataforma", "admin@exemplo.com");
  // Cadastro por senha com e-mail da lista NÃO vira admin: a
  // promoção exige login Google com e-mail verificado (0014).
  assert.equal(admin.user.platformRole, "none");
  assert.equal((await get(app, "/admin/overview",
    admin.auth)).statusCode, 404);
  // Simula o admin já promovido pelo Google p/ seguir o fluxo.
  await store.setPlatformRole(admin.user.id, "admin");
  const owner = await register(app, "Bar do Julio");
  assert.equal(owner.user.platformRole, "none");
  const other = await register(app, "Restaurante da Ana");

  // Não-admin (mesmo owner) = 404 em tudo de /admin; sem token = 401.
  for (const [method, url] of [
    ["GET", "/admin/overview"],
    ["GET", "/admin/tenants"],
    ["GET", `/admin/tenants/${owner.tenant.id}`],
  ] as const) {
    const res = await app.inject({ method, url, headers: owner.auth });
    assert.equal(res.statusCode, 404, `${method} ${url}`);
  }
  assert.equal((await patch(app, `/admin/tenants/${owner.tenant.id}`,
    owner.auth, { status: "suspended" })).statusCode, 404);
  assert.equal((await get(app, "/admin/overview")).statusCode, 401);

  // Vendas: hoje 12_345, há 10 dias 10_000, há 40 dias fora da janela.
  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000);
  seedOrder(store, owner.tenant.id, {
    totalCents: 12_345, closedAt: now,
  });
  seedOrder(store, owner.tenant.id, {
    totalCents: 10_000, closedAt: daysAgo(10),
  });
  seedOrder(store, owner.tenant.id, {
    totalCents: 99_999, closedAt: daysAgo(40),
  });

  const overview = (await get(app, "/admin/overview", admin.auth)).json();
  assert.deepEqual(overview.tenants, {
    total: 3, active: 3, suspended: 0,
    byPlan: { trial: 3, basico: 0, pro: 0 },
  });
  assert.deepEqual(overview.users, { total: 3 });
  assert.deepEqual(overview.orders, { today: 1, last30d: 2 });
  assert.deepEqual(overview.volumeCents, { today: 12_345, last30d: 22_345 });

  const list = (await get(app,
    "/admin/tenants?search=bar%20do", admin.auth)).json();
  assert.equal(list.total, 1);
  assert.equal(list.page, 1);
  assert.equal(list.pageSize, 20);
  const item = list.items[0];
  assert.equal(item.id, owner.tenant.id);
  assert.equal(item.status, "active");
  assert.equal(item.plan, "trial");
  assert.equal(item.trialEndsAt, null);
  assert.equal(item.owner.email, owner.email);
  assert.equal(item.membersCount, 1);
  assert.equal(item.tablesCount, 0);
  assert.equal(item.sales30dCents, 22_345);
  assert.ok(item.createdAt && item.lastActivityAt);

  const paged = (await get(app,
    "/admin/tenants?page=2&pageSize=2", admin.auth)).json();
  assert.equal(paged.total, 3);
  assert.equal(paged.items.length, 1);
  assert.equal((await get(app,
    "/admin/tenants?status=suspended", admin.auth)).json().total, 0);
  assert.equal((await get(app,
    "/admin/tenants?plan=pro", admin.auth)).json().total, 0);
  assert.equal((await get(app,
    "/admin/tenants?plan=enterprise", admin.auth)).statusCode, 400);

  const detail = (await get(app,
    `/admin/tenants/${owner.tenant.id}`, admin.auth)).json();
  assert.equal(detail.tenant.members.length, 1);
  assert.equal(detail.tenant.members[0].role, "owner");
  assert.equal((await get(app,
    `/admin/tenants/${randomUUID()}`, admin.auth)).statusCode, 404);

  // PATCH plano + trial, com auditoria por campo.
  const trialEndsAt = new Date(now.getTime() + 14 * 86400_000).toISOString();
  const patched = await patch(app, `/admin/tenants/${owner.tenant.id}`,
    admin.auth, { plan: "pro", trialEndsAt });
  assert.equal(patched.statusCode, 200, patched.body);
  assert.equal(patched.json().tenant.plan, "pro");
  assert.equal(patched.json().tenant.trialEndsAt, trialEndsAt);
  const auditFields = store.auditLog
    .filter((a) => a.action === "admin.tenant_update")
    .map((a) => (a.metadata as { field: string }).field);
  assert.deepEqual(auditFields.sort(), ["plan", "trialEndsAt"]);
  assert.equal((await patch(app, `/admin/tenants/${owner.tenant.id}`,
    admin.auth, {})).statusCode, 400);
  assert.equal((await patch(app, `/admin/tenants/${owner.tenant.id}`,
    admin.auth, { plan: "enterprise" })).statusCode, 400);

  // Suspender: rotas do tenant bloqueadas p/ membro, /me e login ok.
  const suspended = await patch(app, `/admin/tenants/${owner.tenant.id}`,
    admin.auth, { status: "suspended" });
  assert.equal(suspended.json().tenant.status, "suspended");
  for (const url of [
    `/tenants/${owner.tenant.id}/members`,
    `/tenants/${owner.tenant.id}/products`,
    `/tenants/${owner.tenant.id}/dashboard`,
    `/tenants/${owner.tenant.id}/invites`,
  ]) {
    const res = await get(app, url, owner.auth);
    assert.equal(res.statusCode, 403, url);
    assert.equal(res.json().error.code, "TENANT_SUSPENDED", url);
  }
  // Não-membro continua 404 (não vaza a suspensão).
  assert.equal((await get(app,
    `/tenants/${owner.tenant.id}/members`, other.auth)).statusCode, 404);
  // Admin continua enxergando o tenant suspenso.
  assert.equal((await get(app,
    `/admin/tenants/${owner.tenant.id}`, admin.auth)).statusCode, 200);
  assert.equal((await get(app,
    "/admin/tenants?status=suspended", admin.auth)).json().total, 1);

  const me = (await get(app, "/me", owner.auth)).json();
  assert.equal(me.user.platformRole, "none");
  assert.equal(me.tenants[0].status, "suspended");
  assert.equal(me.tenants[0].plan, "pro");
  assert.equal(me.tenants[0].trialEndsAt, trialEndsAt);
  const login = await post(app, "/auth/login", undefined, {
    email: owner.email, password: "senha-forte-123",
  });
  assert.equal(login.statusCode, 200);
  assert.equal(login.json().tenants[0].status, "suspended");

  // Reativar libera as rotas de novo (dados preservados).
  await patch(app, `/admin/tenants/${owner.tenant.id}`,
    admin.auth, { status: "active" });
  assert.equal((await get(app,
    `/tenants/${owner.tenant.id}/members`, owner.auth)).statusCode, 200);
});

test("admin: login por senha não promove conta da lista (0014)", async () => {
  const store = new MemoryStore();
  const appSemAdmin = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
  });
  const user = await register(appSemAdmin, "Loja", "chef@exemplo.com");
  assert.equal(user.user.platformRole, "none");
  assert.equal((await get(appSemAdmin, "/admin/overview",
    user.auth)).statusCode, 404);

  const appComAdmin = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    platformAdminEmails: ["CHEF@exemplo.com"],
  });
  // Mesmo com o e-mail na lista, login por senha não promove:
  // só o login Google com e-mail verificado promove (0014).
  const login = await post(appComAdmin, "/auth/login", undefined, {
    email: "chef@exemplo.com", password: "senha-forte-123",
  });
  assert.equal(login.json().user.platformRole, "none");
  const auth = { authorization: `Bearer ${login.json().accessToken}` };
  assert.equal((await get(appComAdmin, "/admin/overview",
    auth)).statusCode, 404);
  // Quem já é admin continua admin (tirar da lista não rebaixa).
  await store.setPlatformRole(user.user.id, "admin");
  assert.equal((await get(appComAdmin, "/admin/overview",
    auth)).statusCode, 200);
});

test("convites: fluxo completo, papéis, expirado/revogado, e-mail divergente, já membro", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const manager = await register(app, "Loja do Gerente");
  const waiter = await register(app, "Loja do Garçom");
  const outsider = await register(app, "Loja de Fora");
  await addMember(app, owner, manager, "manager");
  await addMember(app, owner, waiter, "waiter");
  const invitesUrl = `/tenants/${owner.tenant.id}/invites`;

  // Papéis: waiter não convida, manager não convida owner, fora = 404.
  assert.equal((await post(app, invitesUrl, waiter.auth,
    { email: "novo@exemplo.com", role: "waiter" })).statusCode, 403);
  assert.equal((await post(app, invitesUrl, manager.auth,
    { email: "novo@exemplo.com", role: "owner" })).statusCode, 403);
  assert.equal((await post(app, invitesUrl, outsider.auth,
    { email: "novo@exemplo.com", role: "waiter" })).statusCode, 404);
  // Quem já é membro não recebe convite.
  assert.equal((await post(app, invitesUrl, owner.auth,
    { email: waiter.email, role: "cashier" })).statusCode, 409);

  const created = await post(app, invitesUrl, manager.auth,
    { email: "Novo@Exemplo.com", role: "waiter" });
  assert.equal(created.statusCode, 201, created.body);
  const { invite, token } = created.json();
  assert.equal(invite.email, "novo@exemplo.com");
  assert.equal(invite.role, "waiter");
  assert.ok(invite.expiresAt && invite.createdAt);
  assert.ok(typeof token === "string" && token.length >= 20);

  const listed = (await get(app, invitesUrl, owner.auth)).json();
  assert.equal(listed.invites.length, 1);
  assert.equal(listed.invites[0].id, invite.id);
  assert.ok(!JSON.stringify(listed).includes(token));
  assert.equal((await get(app, invitesUrl, waiter.auth)).statusCode, 403);

  const publicView = await get(app, `/public/invites/${token}`);
  assert.equal(publicView.statusCode, 200);
  assert.deepEqual(
    (({ tenantName, email, role }) => ({ tenantName, email, role }))(
      publicView.json()),
    { tenantName: "Bar do Julio", email: "novo@exemplo.com",
      role: "waiter" });
  assert.equal((await get(app,
    "/public/invites/token-inexistente-123")).statusCode, 404);

  // Aceite: sem login 401, e-mail divergente 403.
  assert.equal((await post(app,
    `/public/invites/${token}/accept`, undefined)).statusCode, 401);
  assert.equal((await post(app,
    `/public/invites/${token}/accept`, outsider.auth)).statusCode, 403);

  const invited = await register(app, "Loja do Novo", "novo@exemplo.com");
  const accepted = await post(app,
    `/public/invites/${token}/accept`, invited.auth);
  assert.equal(accepted.statusCode, 201, accepted.body);
  assert.equal(accepted.json().role, "waiter");
  assert.equal(accepted.json().tenant.id, owner.tenant.id);
  // Membership vale na hora; convite usado some e o link morre.
  assert.equal((await get(app,
    `/tenants/${owner.tenant.id}/members`, invited.auth)).statusCode, 200);
  assert.equal((await get(app, invitesUrl, owner.auth))
    .json().invites.length, 0);
  assert.equal((await get(app, `/public/invites/${token}`)).statusCode, 404);
  assert.equal((await post(app,
    `/public/invites/${token}/accept`, invited.auth)).statusCode, 404);

  // Já membro no aceite (entrou por outro caminho) = 409.
  const late = await register(app, "Loja do Atrasado", "tarde@exemplo.com");
  const lateInvite = (await post(app, invitesUrl, owner.auth,
    { email: "tarde@exemplo.com", role: "cashier" })).json();
  await addMember(app, owner, late, "cashier");
  assert.equal((await post(app,
    `/public/invites/${lateInvite.token}/accept`,
    late.auth)).statusCode, 409);

  // Revogado e expirado: 404 genérico no público e no aceite.
  const revoked = (await post(app, invitesUrl, owner.auth,
    { email: "revogado@exemplo.com", role: "waiter" })).json();
  assert.equal((await del(app,
    `${invitesUrl}/${revoked.invite.id}`, owner.auth)).statusCode, 204);
  assert.equal((await get(app,
    `/public/invites/${revoked.token}`)).statusCode, 404);
  assert.equal((await del(app,
    `${invitesUrl}/${revoked.invite.id}`, owner.auth)).statusCode, 404);

  const expired = (await post(app, invitesUrl, owner.auth,
    { email: "expirado@exemplo.com", role: "waiter" })).json();
  const stored = store.memberInvites.find((i) => i.id === expired.invite.id)!;
  stored.expiresAt = new Date(Date.now() - 1000);
  assert.equal((await get(app,
    `/public/invites/${expired.token}`)).statusCode, 404);
  const expiredUser = await register(
    app, "Loja do Expirado", "expirado@exemplo.com");
  assert.equal((await post(app,
    `/public/invites/${expired.token}/accept`,
    expiredUser.auth)).statusCode, 404);
  const pending = (await get(app, invitesUrl, owner.auth)).json().invites;
  assert.ok(!pending.some(
    (i: { id: string }) => i.id === expired.invite.id));

  // Novo convite p/ o mesmo e-mail revoga o anterior; só o novo vale.
  const first = (await post(app, invitesUrl, owner.auth,
    { email: "troca@exemplo.com", role: "waiter" })).json();
  const second = (await post(app, invitesUrl, owner.auth,
    { email: "troca@exemplo.com", role: "cashier" })).json();
  assert.equal((await get(app,
    `/public/invites/${first.token}`)).statusCode, 404);
  const secondView = (await get(app, `/public/invites/${second.token}`))
    .json();
  assert.equal(secondView.role, "cashier");

  // Convite de owner: manager não revoga, owner revoga.
  const ownerInvite = (await post(app, invitesUrl, owner.auth,
    { email: "socio@exemplo.com", role: "owner" })).json();
  assert.equal((await del(app,
    `${invitesUrl}/${ownerInvite.invite.id}`, manager.auth)).statusCode, 403);
  assert.equal((await del(app,
    `${invitesUrl}/${ownerInvite.invite.id}`, owner.auth)).statusCode, 204);
});

test("recuperação de senha: forgot genérico, reset troca senha, revoga sessões, token único", async () => {
  const sent: PasswordResetEmail[] = [];
  const { store, app } = setup({ sentResets: sent });
  const user = await register(app, "Bar do Julio", "julio@exemplo.com");

  // E-mail inexistente: mesma resposta, nenhum e-mail.
  const unknown = await post(app, "/auth/forgot", undefined,
    { email: "ninguem@exemplo.com" });
  assert.equal(unknown.statusCode, 200);
  assert.deepEqual(unknown.json(), { ok: true });
  assert.equal(sent.length, 0);

  const forgot = await post(app, "/auth/forgot", undefined,
    { email: "julio@exemplo.com" });
  assert.equal(forgot.statusCode, 200);
  assert.deepEqual(forgot.json(), { ok: true });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "julio@exemplo.com");
  const token = sent[0]!.token;

  // Token errado = 400 genérico; senha fraca = 400 validação.
  const wrong = await post(app, "/auth/reset", undefined,
    { token: "token-errado-123456", newPassword: "nova-senha-456" });
  assert.equal(wrong.statusCode, 400);
  assert.equal(wrong.json().error.code, "invalid_token");
  assert.equal((await post(app, "/auth/reset", undefined,
    { token, newPassword: "curta" })).statusCode, 400);

  const reset = await post(app, "/auth/reset", undefined,
    { token, newPassword: "nova-senha-456" });
  assert.equal(reset.statusCode, 200, reset.body);
  assert.deepEqual(reset.json(), { ok: true });

  // Senha antiga não entra, nova entra; refresh antigo revogado.
  assert.equal((await post(app, "/auth/login", undefined, {
    email: "julio@exemplo.com", password: "senha-forte-123",
  })).statusCode, 401);
  assert.equal((await post(app, "/auth/login", undefined, {
    email: "julio@exemplo.com", password: "nova-senha-456",
  })).statusCode, 200);
  assert.equal((await post(app, "/auth/refresh", undefined,
    { refreshToken: user.refreshToken })).statusCode, 401);
  // Token reusado falha.
  assert.equal((await post(app, "/auth/reset", undefined,
    { token, newPassword: "outra-senha-789" })).statusCode, 400);

  // Só o link mais novo vale.
  await post(app, "/auth/forgot", undefined, { email: "julio@exemplo.com" });
  await post(app, "/auth/forgot", undefined, { email: "julio@exemplo.com" });
  const [, second, third] = sent;
  assert.equal((await post(app, "/auth/reset", undefined,
    { token: second!.token, newPassword: "senha-final-000" }))
    .statusCode, 400);
  assert.equal((await post(app, "/auth/reset", undefined,
    { token: third!.token, newPassword: "senha-final-000" }))
    .statusCode, 200);

  // Expirado falha.
  await post(app, "/auth/forgot", undefined, { email: "julio@exemplo.com" });
  const last = sent[sent.length - 1]!;
  const stored = store.passwordResets[store.passwordResets.length - 1]!;
  stored.expiresAt = new Date(Date.now() - 1000);
  assert.equal((await post(app, "/auth/reset", undefined,
    { token: last.token, newPassword: "senha-expirada-1" }))
    .statusCode, 400);
});

test("adaptador de e-mail: dev loga link, produção só avisa sem token", async () => {
  const infos: string[] = [];
  const warns: string[] = [];
  const logger = {
    info: (msg: string) => infos.push(msg),
    warn: (msg: string) => warns.push(msg),
  };
  const input = {
    to: "julio@exemplo.com", name: "Julio", token: "token-secreto-123",
    expiresAt: new Date(Date.now() + 3600_000),
  };
  await new LogEmailAdapter({
    production: false, appBaseUrl: "http://localhost:5173/", logger,
  }).sendPasswordReset(input);
  assert.equal(infos.length, 1);
  assert.ok(infos[0]!.includes(
    "http://localhost:5173/redefinir-senha/token-secreto-123"));

  await new LogEmailAdapter({ production: true, logger })
    .sendPasswordReset(input);
  assert.equal(warns.length, 1);
  assert.ok(!warns[0]!.includes("token-secreto-123"));
  assert.ok(!warns[0]!.includes("julio@exemplo.com"));
});

test("forgot tem rate-limit por IP+e-mail", async () => {
  const { app } = setup();
  let lastStatus = 0;
  for (let i = 0; i < 11; i++) {
    const res = await post(app, "/auth/forgot", undefined,
      { email: "ninguem@exemplo.com" });
    lastStatus = res.statusCode;
  }
  assert.equal(lastStatus, 429);
});
