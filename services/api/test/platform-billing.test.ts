import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { SANDBOX_BILLING_WEBHOOK_SECRET } from "../src/billing.js";
import { MemoryStore } from "../src/memory-store.js";

type App = ReturnType<typeof buildApp>;
type Auth = Record<string, string>;
const DAY = 24 * 3600 * 1000;

// Admin dos testes: cadastro por senha NÃO promove mais (0014 —
// só login Google verificado). O helper promove direto no store
// p/ simular o admin que já entrou com Google antes.
let currentStore: MemoryStore;
function setup() {
  const store = new MemoryStore();
  currentStore = store;
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    platformAdminEmails: ["admin@exemplo.com"],
  });
  return { store, app };
}

let seq = 0;
async function register(app: App, tenantName = "Bar do Cliente", email?: string) {
  seq += 1;
  const finalEmail = email ?? `cliente${seq}@exemplo.com`;
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName, name: `Cliente ${seq}`,
      email: finalEmail, password: "senha-forte-123",
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  if (finalEmail === "admin@exemplo.com") {
    await currentStore.setPlatformRole(body.user.id, "admin");
    body.user.platformRole = "admin";
  }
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

async function adminAndClient(app: App) {
  const admin = await register(app, "Plataforma", "admin@exemplo.com");
  const client = await register(app);
  return { admin, client };
}

async function detail(app: App, admin: Person, tenantId: string) {
  const res = await get(app, `/admin/tenants/${tenantId}`, admin.auth);
  assert.equal(res.statusCode, 200, res.body);
  return res.json().tenant;
}

function signBilling(payload: object, secret = SANDBOX_BILLING_WEBHOOK_SECRET) {
  const raw = JSON.stringify(payload);
  return {
    payload: raw,
    headers: {
      "content-type": "application/json",
      "x-signature": createHmac("sha256", secret).update(raw).digest("hex"),
    },
  };
}

test("planos seed, trial automático do tenant novo e métricas do painel", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);

  const plans = (await get(app, "/admin/plans", admin.auth)).json().plans;
  assert.deepEqual(plans.map((p: { slug: string }) => p.slug),
    ["trial", "basico", "pro"]);
  const basico = plans.find((p: { slug: string }) => p.slug === "basico");
  assert.equal(basico.priceCents, 9990);
  assert.equal(basico.features.cameras, false);
  assert.equal(basico.limits.tables, 20);
  const pro = plans.find((p: { slug: string }) => p.slug === "pro");
  assert.equal(pro.limits.tables, null); // ilimitado

  // Tenant novo nasce em trial de 14 dias, com uso x limites na ficha.
  const ficha = await detail(app, admin, client.tenant.id);
  assert.equal(ficha.subscription.status, "trial");
  assert.equal(ficha.planDetail.slug, "trial");
  const trialDays = (Date.parse(ficha.subscription.trialEndsAt) -
    Date.now()) / DAY;
  assert.ok(trialDays > 13 && trialDays <= 14, String(trialDays));
  assert.equal(ficha.usage.users, 1);
  assert.equal(ficha.usage.limits.tables, 50);
  assert.deepEqual(ficha.invoices, []);
  assert.deepEqual(ficha.notes, []);

  // Assina básico: MRR e status refletem; receita do mês ainda zero.
  const assigned = await post(
    app, `/admin/tenants/${client.tenant.id}/subscription`, admin.auth,
    { planSlug: "basico", paymentMethod: "pix" });
  assert.equal(assigned.statusCode, 200, assigned.body);
  assert.equal(assigned.json().subscription.status, "ativa");
  const metrics = (await get(
    app, "/admin/platform/overview", admin.auth)).json();
  assert.equal(metrics.mrrCents, 9990);
  assert.equal(metrics.revenueMonthCents, 0);
  assert.equal(metrics.subscriptionsByStatus.ativa, 1);
  assert.equal(metrics.subscriptionsByStatus.trial, 1); // tenant do admin
  assert.equal(metrics.simulated, true);
  assert.equal(metrics.growth.length, 12);
  assert.equal(metrics.growth[11].totalTenants, 2);
});

test("ciclo completo: ativa -> fatura vencida -> inadimplente -> graça -> suspensa -> paga -> reativada", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);
  const t0 = new Date();
  await post(app, `/admin/tenants/${client.tenant.id}/subscription`,
    admin.auth, { planSlug: "basico", paymentMethod: "boleto" });

  // Cobrança manual simulada vencendo em t0+1d.
  const created = await post(
    app, `/admin/tenants/${client.tenant.id}/invoices`, admin.auth,
    { dueAt: new Date(t0.getTime() + DAY).toISOString() });
  assert.equal(created.statusCode, 201, created.body);
  const invoice = created.json().invoice;
  assert.equal(invoice.amountCents, 9990);
  assert.equal(invoice.method, "boleto");
  assert.equal(invoice.simulated, true);
  assert.match(invoice.paymentInstructions, /SIMULADO/);
  assert.ok(invoice.externalId.startsWith("sim_"));

  // Antes do vencimento a régua não mexe.
  let sweep = await app.evaluateBilling(new Date(t0.getTime() + 12 * 3600e3));
  assert.equal(sweep.invoicesOverdue, 0);
  assert.equal((await detail(app, admin, client.tenant.id))
    .subscription.status, "ativa");

  // Venceu: fatura vencida + inadimplente, mas acesso continua (graça).
  sweep = await app.evaluateBilling(new Date(t0.getTime() + 2 * DAY));
  assert.equal(sweep.invoicesOverdue, 1);
  let ficha = await detail(app, admin, client.tenant.id);
  assert.equal(ficha.subscription.status, "inadimplente");
  assert.equal(ficha.invoices[0].status, "vencida");
  assert.equal(ficha.status, "active");
  assert.equal((await get(
    app, `/tenants/${client.tenant.id}/members`, client.auth)).statusCode,
    200);

  // Graça de 7 dias após o vencimento (t0+1d): em t0+7d ainda não,
  // em t0+9d suspende assinatura e tenant.
  sweep = await app.evaluateBilling(new Date(t0.getTime() + 7 * DAY));
  assert.equal(sweep.subscriptionsSuspended, 0);
  sweep = await app.evaluateBilling(new Date(t0.getTime() + 9 * DAY));
  assert.equal(sweep.subscriptionsSuspended, 1);
  ficha = await detail(app, admin, client.tenant.id);
  assert.equal(ficha.subscription.status, "suspensa");
  assert.equal(ficha.status, "suspended");
  const blocked = await get(
    app, `/tenants/${client.tenant.id}/members`, client.auth);
  assert.equal(blocked.statusCode, 403);
  assert.equal(blocked.json().error.code, "TENANT_SUSPENDED");

  // Webhook de pagamento (simulado, HMAC) reativa tudo sozinho.
  const signed = signBilling({
    eventId: "evt-pagamento-1", type: "invoice.paid",
    externalId: invoice.externalId, amountCents: 9990, method: "boleto",
  });
  const hook = await app.inject({
    method: "POST", url: "/webhooks/billing/simulated", ...signed,
  });
  assert.equal(hook.statusCode, 200, hook.body);
  assert.equal(hook.json().duplicate, false);
  ficha = await detail(app, admin, client.tenant.id);
  assert.equal(ficha.subscription.status, "ativa");
  assert.equal(ficha.status, "active");
  assert.equal(ficha.invoices[0].status, "paga");
  assert.ok(ficha.invoices[0].paidAt);
  assert.equal((await get(
    app, `/tenants/${client.tenant.id}/members`, client.auth)).statusCode,
    200);

  // Receita do mês e inadimplentes zerados no painel.
  const metrics = (await get(
    app, "/admin/platform/overview", admin.auth)).json();
  assert.equal(metrics.revenueMonthCents, 9990);
  assert.equal(metrics.overdue.length, 0);

  // Régua gera a fatura do próximo ciclo quando nextBillingAt chega.
  const nextBilling = Date.parse(ficha.subscription.nextBillingAt);
  sweep = await app.evaluateBilling(new Date(nextBilling + 1000));
  assert.equal(sweep.invoicesCreated, 1);
  ficha = await detail(app, admin, client.tenant.id);
  assert.equal(ficha.invoices.length, 2);
  assert.equal(ficha.invoices[0].status, "aberta");
  // Rodar de novo não duplica.
  sweep = await app.evaluateBilling(new Date(nextBilling + 2000));
  assert.equal(sweep.invoicesCreated, 0);
});

test("trial expirado segue a régua e estender trial reativa", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);
  const ficha0 = await detail(app, admin, client.tenant.id);
  const trialEnd = Date.parse(ficha0.subscription.trialEndsAt);

  // Fim do trial: inadimplente (sem fatura), acesso ainda na graça.
  let sweep = await app.evaluateBilling(new Date(trialEnd + DAY));
  assert.ok(sweep.trialsExpired >= 1); // cliente (+ tenant do admin)
  let ficha = await detail(app, admin, client.tenant.id);
  assert.equal(ficha.subscription.status, "inadimplente");
  assert.equal(ficha.invoices.length, 0);
  assert.equal(ficha.status, "active");

  // Passou a graça (7d do fim do trial): suspenso.
  sweep = await app.evaluateBilling(new Date(trialEnd + 8 * DAY));
  assert.ok(sweep.subscriptionsSuspended >= 1);
  ficha = await detail(app, admin, client.tenant.id);
  assert.equal(ficha.status, "suspended");

  // Estender o trial pelo painel devolve o acesso.
  const extended = await post(
    app, `/admin/tenants/${client.tenant.id}/extend-trial`, admin.auth,
    { days: 14 });
  assert.equal(extended.statusCode, 200, extended.body);
  ficha = await detail(app, admin, client.tenant.id);
  assert.equal(ficha.subscription.status, "trial");
  assert.equal(ficha.status, "active");
  assert.ok(Date.parse(ficha.subscription.trialEndsAt) > Date.now());
});

test("webhook de cobrança: assinatura inválida, valor divergente e idempotência", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);
  await post(app, `/admin/tenants/${client.tenant.id}/subscription`,
    admin.auth, { planSlug: "pro" });
  const invoice = (await post(
    app, `/admin/tenants/${client.tenant.id}/invoices`, admin.auth,
    { method: "pix" })).json().invoice;

  const payload = {
    eventId: "evt-1", type: "invoice.paid",
    externalId: invoice.externalId, amountCents: invoice.amountCents,
  };
  // Assinatura errada = 401, fatura continua aberta.
  const bad = signBilling(payload, "segredo-errado");
  assert.equal((await app.inject({
    method: "POST", url: "/webhooks/billing/simulated", ...bad,
  })).statusCode, 401);
  // Valor divergente = 400.
  const divergent = signBilling({ ...payload, amountCents: 1 });
  assert.equal((await app.inject({
    method: "POST", url: "/webhooks/billing/simulated", ...divergent,
  })).statusCode, 400);
  // External desconhecido = 404.
  const unknown = signBilling({ ...payload, externalId: "sim_nada" });
  assert.equal((await app.inject({
    method: "POST", url: "/webhooks/billing/simulated", ...unknown,
  })).statusCode, 404);

  const signed = signBilling(payload);
  const first = await app.inject({
    method: "POST", url: "/webhooks/billing/simulated", ...signed,
  });
  assert.equal(first.json().duplicate, false);
  // Mesmo evento reenviado: duplicate, sem baixar duas vezes.
  const again = await app.inject({
    method: "POST", url: "/webhooks/billing/simulated", ...signed,
  });
  assert.equal(again.statusCode, 200);
  assert.equal(again.json().duplicate, true);
  // Evento novo p/ fatura já paga também é duplicate.
  const otherEvent = signBilling({ ...payload, eventId: "evt-2" });
  assert.equal((await app.inject({
    method: "POST", url: "/webhooks/billing/simulated", ...otherEvent,
  })).json().duplicate, true);

  const audit = (await get(
    app, "/admin/audit?action=billing.invoice_paid", admin.auth)).json();
  assert.equal(audit.total, 1);
  const ficha = await detail(app, admin, client.tenant.id);
  assert.equal(ficha.invoices.filter(
    (i: { status: string }) => i.status === "paga").length, 1);
});

test("limites e recursos do plano aplicados (mesa/usuário/câmera/recurso), bypass do admin", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);
  // Plano enxuto: 1 mesa, 1 usuário, sem câmeras/delivery/estoque/
  // financeiro/qr.
  const planRes = await post(app, "/admin/plans", admin.auth, {
    name: "Enxuto", slug: "enxuto", priceCents: 4990,
    limits: { tables: 1, users: 1, tenantsPerOwner: 1, cameras: 0 },
    features: {
      delivery: false, cameras: false, estoque: false,
      financeiro: false, qr: false,
    },
    graceDays: 5,
  });
  assert.equal(planRes.statusCode, 201, planRes.body);
  await post(app, `/admin/tenants/${client.tenant.id}/subscription`,
    admin.auth, { planSlug: "enxuto" });
  const tid = client.tenant.id;

  const table1 = await post(app, `/tenants/${tid}/tables`, client.auth,
    { label: "1" });
  assert.equal(table1.statusCode, 201, table1.body);
  const table2 = await post(app, `/tenants/${tid}/tables`, client.auth,
    { label: "2" });
  assert.equal(table2.statusCode, 409);
  assert.equal(table2.json().error.code, "PLAN_LIMIT");
  assert.match(table2.json().error.message, /upgrade/i);

  // Usuário: dono já ocupa a vaga; adicionar outro estoura.
  const other = await register(app, "Loja do Outro");
  const addMember = await post(app, `/tenants/${tid}/members`, client.auth,
    { email: other.email, role: "waiter" });
  assert.equal(addMember.statusCode, 409);
  assert.equal(addMember.json().error.code, "PLAN_LIMIT");
  const invite = await post(app, `/tenants/${tid}/invites`, client.auth,
    { email: "novo@exemplo.com", role: "waiter" });
  assert.equal(invite.statusCode, 409);

  // Recursos desligados: 403 PLAN_FEATURE nas rotas do recurso.
  for (const url of [
    `/tenants/${tid}/cameras`,
    `/tenants/${tid}/delivery/channels`,
    `/tenants/${tid}/delivery-orders`,
    `/tenants/${tid}/ingredients`,
    `/tenants/${tid}/finance/entries`,
    `/tenants/${tid}/tables/${table1.json().table.id}/qr-token`,
  ]) {
    const res = await get(app, url, client.auth);
    assert.equal(res.statusCode, 403, url);
    assert.equal(res.json().error.code, "PLAN_FEATURE", url);
    assert.match(res.json().error.message, /upgrade/i, url);
  }
  // Rota fora de recurso continua normal; não-membro segue 404.
  assert.equal((await get(
    app, `/tenants/${tid}/products`, client.auth)).statusCode, 200);
  assert.equal((await get(
    app, `/tenants/${tid}/cameras`, other.auth)).statusCode, 404);

  // Bypass: admin da plataforma membro do tenant cria além do limite
  // e enxerga recurso desligado.
  const toPro = await post(app, `/admin/tenants/${tid}/subscription`, admin.auth,
    { planSlug: "pro" });
  assert.equal(toPro.statusCode, 200, toPro.body);
  const addAdmin = await post(app, `/tenants/${tid}/members`, client.auth,
    { email: admin.email, role: "manager" });
  assert.equal(addAdmin.statusCode, 201, addAdmin.body);
  const back = await post(app, `/admin/tenants/${tid}/subscription`, admin.auth,
    { planSlug: "enxuto" });
  assert.equal(back.statusCode, 200, back.body);
  const adminTable = await post(app, `/tenants/${tid}/tables`, admin.auth,
    { label: "2" });
  assert.equal(adminTable.statusCode, 201, adminTable.body);
  assert.equal((await get(
    app, `/tenants/${tid}/cameras`, admin.auth)).statusCode, 200);
});

test("limite de estabelecimentos por dono", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);
  // Trial permite 3 estabelecimentos por dono.
  assert.equal((await post(app, "/tenants", client.auth,
    { name: "Filial 2" })).statusCode, 201);
  assert.equal((await post(app, "/tenants", client.auth,
    { name: "Filial 3" })).statusCode, 201);
  const fourth = await post(app, "/tenants", client.auth,
    { name: "Filial 4" });
  assert.equal(fourth.statusCode, 409);
  assert.equal(fourth.json().error.code, "PLAN_LIMIT");
  // Admin não tem limite.
  for (let i = 0; i < 4; i++)
    assert.equal((await post(app, "/tenants", admin.auth,
      { name: `Loja Admin ${i}` })).statusCode, 201);
});

test("só admin acessa o painel: 404 p/ owner de tenant, 401 sem token", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);
  const tid = client.tenant.id;
  const routes: Array<[string, string, object?]> = [
    ["GET", "/admin/platform/overview"],
    ["POST", "/admin/billing/evaluate"],
    ["GET", "/admin/plans"],
    ["POST", "/admin/plans", { name: "X", slug: "x-plan", priceCents: 1 }],
    ["PATCH", `/admin/plans/${randomUUID()}`, { priceCents: 2 }],
    ["GET", "/admin/audit"],
    ["POST", `/admin/tenants/${tid}/subscription`, { planSlug: "pro" }],
    ["POST", `/admin/tenants/${tid}/extend-trial`, { days: 7 }],
    ["POST", `/admin/tenants/${tid}/cancel-subscription`],
    ["POST", `/admin/tenants/${tid}/invoices`, {}],
    ["POST", `/admin/invoices/${randomUUID()}/mark-paid`, {}],
    ["POST", `/admin/invoices/${randomUUID()}/cancel`],
    ["POST", `/admin/tenants/${tid}/notes`, { body: "oi" }],
    ["DELETE", `/admin/tenants/${tid}/notes/${randomUUID()}`],
    ["POST", `/admin/tenants/${tid}/impersonate`],
  ];
  for (const [method, url, payload] of routes) {
    const res = await app.inject({
      method: method as "GET", url, headers: client.auth, payload,
    });
    assert.equal(res.statusCode, 404, `${method} ${url}`);
    const anon = await app.inject({
      method: method as "GET", url, payload,
    });
    assert.equal(anon.statusCode, 401, `anon ${method} ${url}`);
  }
  assert.equal((await get(
    app, "/admin/platform/overview", admin.auth)).statusCode, 200);
});

test("auditoria da plataforma registrada nas ações, com filtro", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);
  const tid = client.tenant.id;
  await post(app, "/admin/plans", admin.auth, {
    name: "Promo", slug: "promo", priceCents: 100,
  });
  await post(app, `/admin/tenants/${tid}/subscription`, admin.auth,
    { planSlug: "promo" });
  const invoice = (await post(app, `/admin/tenants/${tid}/invoices`,
    admin.auth, {})).json().invoice;
  await post(app, `/admin/invoices/${invoice.id}/mark-paid`, admin.auth, {});
  await post(app, `/admin/tenants/${tid}/notes`, admin.auth,
    { body: "Cliente pediu desconto na renovação." });
  await patch(app, `/admin/tenants/${tid}`, admin.auth,
    { status: "suspended" });
  await patch(app, `/admin/tenants/${tid}`, admin.auth,
    { status: "active" });

  const all = (await get(app, "/admin/audit", admin.auth)).json();
  const actions = all.items.map((i: { action: string }) => i.action);
  for (const expected of [
    "platform.plan_create", "platform.subscription_change",
    "billing.invoice_created_manual", "billing.invoice_paid",
    "platform.tenant_note_create", "platform.tenant_update",
  ]) assert.ok(actions.includes(expected), expected);
  const entry = all.items.find(
    (i: { action: string }) => i.action === "billing.invoice_paid");
  assert.equal(entry.actorEmail, "admin@exemplo.com");
  assert.equal(entry.tenantName, client.tenant.name);

  const filtered = (await get(
    app, `/admin/audit?tenantId=${tid}&action=platform.tenant_update`,
    admin.auth)).json();
  assert.equal(filtered.total, 2); // suspendeu + reativou
  const ficha = await detail(app, admin, tid);
  assert.equal(ficha.notes.length, 1);
  assert.match(ficha.notes[0].body, /desconto/);
  // Nota é interna: não aparece p/ o tenant.
  const me = (await get(app, "/me", client.auth)).json();
  assert.ok(!JSON.stringify(me).includes("desconto"));
});

test("impersonação somente-leitura: lê o tenant, não escreve, não vaza p/ outro tenant nem p/ o painel", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);
  const other = await register(app, "Loja Vizinha");
  const tid = client.tenant.id;
  await post(app, `/tenants/${tid}/tables`, client.auth, { label: "7" });

  const issued = await post(
    app, `/admin/tenants/${tid}/impersonate`, admin.auth);
  assert.equal(issued.statusCode, 200, issued.body);
  assert.equal(issued.json().readOnly, true);
  assert.equal(issued.json().expiresIn, 900);
  const viewAuth = {
    authorization: `Bearer ${issued.json().token}`,
  } as Auth;

  // Leitura do tenant alvo funciona (inclusive dashboard/membros).
  assert.equal((await get(
    app, `/tenants/${tid}/tables`, viewAuth)).statusCode, 200);
  assert.equal((await get(
    app, `/tenants/${tid}/dashboard`, viewAuth)).statusCode, 200);
  assert.equal((await get(
    app, `/tenants/${tid}/members`, viewAuth)).statusCode, 200);

  // Escrita bloqueada no servidor, em qualquer rota.
  for (const [method, url, payload] of [
    ["POST", `/tenants/${tid}/tables`, { label: "8" }],
    ["POST", `/tenants/${tid}/orders`, { type: "counter" }],
    ["PUT", `/tenants/${tid}/settings`, { displayName: "Hack" }],
    ["DELETE", `/tenants/${tid}/members/${client.user.id}`, undefined],
    ["POST", "/tenants", { name: "Loja do Impostor" }],
  ] as const) {
    const res = await app.inject({
      method, url, headers: viewAuth, payload,
    });
    assert.equal(res.statusCode, 403, `${method} ${url}`);
    assert.equal(res.json().error.code, "IMPERSONATION_READ_ONLY");
  }
  // Outro tenant e o painel da plataforma: 404.
  assert.equal((await get(
    app, `/tenants/${other.tenant.id}/tables`, viewAuth)).statusCode, 404);
  assert.equal((await get(
    app, "/admin/platform/overview", viewAuth)).statusCode, 404);
  assert.equal((await get(
    app, "/admin/tenants", viewAuth)).statusCode, 404);
  // Token adulterado: 401.
  const tampered = {
    authorization: `Bearer ${issued.json().token}x`,
  } as Auth;
  assert.equal((await get(
    app, `/tenants/${tid}/tables`, tampered)).statusCode, 401);

  // Emissão auditada.
  const audit = (await get(
    app, "/admin/audit?action=platform.impersonate_start",
    admin.auth)).json();
  assert.equal(audit.total, 1);
  assert.equal(audit.items[0].details.readOnly, true);
});

test("gestão de planos, cancelamento/churn e smoke do painel via API", async () => {
  const { app } = setup();
  const { admin, client } = await adminAndClient(app);
  const tid = client.tenant.id;

  // Criar/editar plano; slug duplicado 409; preço negativo 400.
  const created = await post(app, "/admin/plans", admin.auth, {
    name: "Rede", slug: "rede", priceCents: 29990,
    limits: { tables: null, users: 30, tenantsPerOwner: 10, cameras: 8 },
    features: { delivery: true, cameras: true },
    graceDays: 10,
  });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().plan.features.estoque, false);
  assert.equal((await post(app, "/admin/plans", admin.auth, {
    name: "Rede 2", slug: "rede", priceCents: 1,
  })).statusCode, 409);
  assert.equal((await post(app, "/admin/plans", admin.auth, {
    name: "Negativo", slug: "negativo", priceCents: -5,
  })).statusCode, 400);
  const edited = await patch(
    app, `/admin/plans/${created.json().plan.id}`, admin.auth,
    { priceCents: 24990, features: { estoque: true } });
  assert.equal(edited.json().plan.priceCents, 24990);
  assert.equal(edited.json().plan.features.estoque, true);
  assert.equal(edited.json().plan.features.delivery, true);

  // Smoke: assinar -> cobrar -> pagar -> suspender -> reativar.
  await post(app, `/admin/tenants/${tid}/subscription`, admin.auth,
    { planSlug: "rede", paymentMethod: "cartao" });
  const invoice = (await post(app, `/admin/tenants/${tid}/invoices`,
    admin.auth, {})).json().invoice;
  assert.equal(invoice.amountCents, 24990);
  assert.match(invoice.paymentInstructions, /CARTÃO SIMULADO/);
  const paid = await post(
    app, `/admin/invoices/${invoice.id}/mark-paid`, admin.auth, {});
  assert.equal(paid.json().invoice.status, "paga");
  assert.equal(paid.json().duplicate, false);
  const paidAgain = await post(
    app, `/admin/invoices/${invoice.id}/mark-paid`, admin.auth, {});
  assert.equal(paidAgain.json().duplicate, true);
  await patch(app, `/admin/tenants/${tid}`, admin.auth,
    { status: "suspended" });
  assert.equal((await get(
    app, `/tenants/${tid}/members`, client.auth)).statusCode, 403);
  await patch(app, `/admin/tenants/${tid}`, admin.auth,
    { status: "active" });
  assert.equal((await get(
    app, `/tenants/${tid}/members`, client.auth)).statusCode, 200);

  // Filtros da lista de clientes por plano e status da assinatura.
  const byPlan = (await get(
    app, "/admin/tenants?plan=rede", admin.auth)).json();
  assert.equal(byPlan.total, 1);
  assert.equal(byPlan.items[0].subscriptionStatus, "ativa");
  assert.equal(byPlan.items[0].planName, "Rede");
  assert.equal((await get(
    app, "/admin/tenants?plan=nao-existe", admin.auth)).statusCode, 400);
  assert.equal((await get(
    app, "/admin/tenants?subscriptionStatus=ativa", admin.auth))
    .json().total, 1);

  // Cancelar: churn conta, acesso até o fim do período; régua depois
  // do período suspende o tenant.
  const cancelled = await post(
    app, `/admin/tenants/${tid}/cancel-subscription`, admin.auth);
  assert.equal(cancelled.json().subscription.status, "cancelada");
  assert.ok(cancelled.json().subscription.cancelledAt);
  assert.equal((await post(
    app, `/admin/tenants/${tid}/cancel-subscription`, admin.auth))
    .statusCode, 409);
  const metrics = (await get(
    app, "/admin/platform/overview", admin.auth)).json();
  assert.equal(metrics.churn30d.cancelled, 1);
  assert.equal(metrics.mrrCents, 0);
  const periodEnd = Date.parse(
    cancelled.json().subscription.currentPeriodEnd);
  await app.evaluateBilling(new Date(periodEnd + DAY));
  const ficha = await detail(app, admin, tid);
  assert.equal(ficha.status, "suspended");
});
