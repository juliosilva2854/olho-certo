import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";
import {
  SANDBOX_WEBHOOK_SECRET, buildDynamicPixBrCode, buildStaticPixBrCode,
  crc16, parsePixBrCode, signWebhookPayload,
} from "../src/integrations.js";

type App = ReturnType<typeof buildApp>;

function setup() {
  const store = new MemoryStore();
  // Sem pixWebhookSecret: webhook do provedor simulated usa o segredo
  // sandbox documentado; provedor real sem segredo -> 503.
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
const put = (app: App, url: string, auth: Auth, payload: object) =>
  app.inject({ method: "PUT", url, headers: auth, payload });
const patch = (app: App, url: string, auth: Auth, payload: object) =>
  app.inject({ method: "PATCH", url, headers: auth, payload });

async function configure(
  app: App, owner: Person, type: string, provider: string,
  config: object = {}, extra: object = {},
) {
  const res = await put(app,
    `/tenants/${owner.tenant.id}/integrations/${type}`, owner.auth,
    { provider, enabled: true, config, ...extra });
  assert.equal(res.statusCode, 200, res.body);
  return res.json().integration;
}

async function makeProduct(
  app: App, owner: Person, name: string, priceCents: number,
  station = "none", extra: object = {},
) {
  const res = await post(app, `/tenants/${owner.tenant.id}/products`,
    owner.auth, { name, priceCents, station, ...extra });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().product;
}

/** Comanda de balcão com um item já entregue (station none). */
async function makeOrder(app: App, owner: Person, amountCents: number) {
  seq += 1;
  const product = await makeProduct(
    app, owner, `Item ${seq}`, amountCents);
  const order = (await post(app, `/tenants/${owner.tenant.id}/orders`,
    owner.auth, { type: "counter" })).json().order;
  const item = await post(app,
    `/tenants/${owner.tenant.id}/orders/${order.id}/items`, owner.auth,
    { productId: product.id, quantity: 1 });
  assert.equal(item.statusCode, 201, item.body);
  return { order, product };
}

async function pixWebhook(
  app: App, provider: string, payload: object, secret: string,
) {
  const rawBody = JSON.stringify(payload);
  return app.inject({
    method: "POST", url: `/webhooks/pix/${provider}`,
    headers: {
      "content-type": "application/json",
      "x-signature": signWebhookPayload(secret, rawBody),
    },
    payload: rawBody,
  });
}

test("BR Code Pix: estático/dinâmico parseiam, CRC confere e adulterado é rejeitado", () => {
  const staticCode = buildStaticPixBrCode({
    pixKey: "loja@exemplo.com", merchantName: "Bar do Júlio",
    merchantCity: "São Paulo", amountCents: 12345, txid: "pedido123",
  });
  const parsed = parsePixBrCode(staticCode);
  assert.equal(parsed.gui, "br.gov.bcb.pix");
  assert.equal(parsed.pixKey, "loja@exemplo.com");
  assert.equal(parsed.url, null);
  assert.equal(parsed.merchantCategoryCode, "0000");
  assert.equal(parsed.currency, "986");
  assert.equal(parsed.amountCents, 12345);
  assert.equal(parsed.country, "BR");
  assert.equal(parsed.merchantName, "BAR DO JULIO"); // sem acento, maiúsculo
  assert.equal(parsed.merchantCity, "SAO PAULO");
  assert.equal(parsed.txid, "pedido123");
  assert.equal(parsed.pointOfInitiationMethod, "11");
  // CRC do campo 63 é o CRC16-CCITT de tudo até "6304".
  assert.equal(
    parsed.crc,
    crc16(staticCode.slice(0, -4)).toString(16).toUpperCase()
      .padStart(4, "0"));

  const dynamicCode = buildDynamicPixBrCode({
    url: "https://psp.exemplo.com/qr/abc123",
    merchantName: "Loja", merchantCity: "Campinas", amountCents: 5000,
  });
  const parsedDynamic = parsePixBrCode(dynamicCode);
  assert.equal(parsedDynamic.pointOfInitiationMethod, "12");
  assert.equal(parsedDynamic.url, "psp.exemplo.com/qr/abc123");
  assert.equal(parsedDynamic.pixKey, null);
  assert.equal(parsedDynamic.amountCents, 5000);
  assert.equal(parsedDynamic.txid, null);

  // Um dígito trocado no valor invalida o CRC.
  const tampered = staticCode.replace("123.45", "923.45");
  assert.notEqual(tampered, staticCode);
  assert.throws(() => parsePixBrCode(tampered), /CRC/);
  assert.throws(() => parsePixBrCode("lixo"), /BR Code/);
});

test("integrações: papéis, secretRef mascarado, Pix via webhook idempotente e fechamento com Pix registrado", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const waiter = await register(app, "Outro Bar");
  const outsider = await register(app, "Bar Estranho");
  await addMember(app, owner, waiter, "waiter");

  // Sem integração: intent = 409 orientando configurar.
  const { order } = await makeOrder(app, owner, 5000);
  const noIntegration = await post(app,
    `${base}/orders/${order.id}/pix/intents`, owner.auth,
    { amountCents: 5000 });
  assert.equal(noIntegration.statusCode, 409, noIntegration.body);
  assert.match(noIntegration.json().error.message, /integrations\/pix/);

  // Waiter não configura (403); não-membro nem vê (404).
  assert.equal((await put(app, `${base}/integrations/pix`, waiter.auth,
    { provider: "simulated", enabled: true, config: {} })).statusCode, 403);
  assert.equal((await get(app, `${base}/integrations`, outsider.auth))
    .statusCode, 404);
  assert.equal((await put(app, `${base}/integrations/pix`, outsider.auth,
    { provider: "simulated", enabled: true, config: {} })).statusCode, 404);
  // Segredo colado na config é recusado (config estrita).
  assert.equal((await put(app, `${base}/integrations/pix`, owner.auth, {
    provider: "simulated", enabled: true,
    config: { secret: "nao-pode" },
  })).statusCode, 400);

  const integration = await configure(app, owner, "pix", "simulated", {
    pixKey: "loja@exemplo.com", merchantName: "Bar do Julio",
    merchantCity: "Sao Paulo",
  }, { secretRef: "vault:pix/bar-do-julio" });
  assert.equal(integration.secretRef, "***"); // nunca volta em claro
  assert.equal(integration.simulated, true);
  const listed = await get(app, `${base}/integrations`, waiter.auth);
  assert.equal(listed.json().integrations[0].secretRef, "***");
  assert.equal(listed.json().integrations[0].config.pixKey,
    "loja@exemplo.com");

  // Waiter não cria cobrança (CASH_STAFF); owner cria.
  assert.equal((await post(app, `${base}/orders/${order.id}/pix/intents`,
    waiter.auth, { amountCents: 5000 })).statusCode, 403);
  const created = await post(app, `${base}/orders/${order.id}/pix/intents`,
    owner.auth, { amountCents: 5000 });
  assert.equal(created.statusCode, 201, created.body);
  const intent = created.json().intent;
  assert.equal(intent.status, "pending");
  assert.equal(intent.method, "pix");
  assert.equal(intent.simulated, true);
  assert.ok(intent.externalId && intent.txid && intent.expiresAt);
  const parsedPayload = parsePixBrCode(intent.payload);
  assert.match(parsedPayload.url ?? "", /simulado/);
  assert.equal(parsedPayload.amountCents, 5000);

  // Webhook: assinatura inválida 401; valor divergente 400; válido paga.
  const badSignature = await pixWebhook(app, "simulated",
    { externalId: intent.externalId, status: "paid", amountCents: 5000 },
    "segredo-errado");
  assert.equal(badSignature.statusCode, 401, badSignature.body);
  const wrongAmount = await pixWebhook(app, "simulated",
    { externalId: intent.externalId, status: "paid", amountCents: 4999 },
    SANDBOX_WEBHOOK_SECRET);
  assert.equal(wrongAmount.statusCode, 400, wrongAmount.body);
  const unknown = await pixWebhook(app, "simulated",
    { externalId: "sim-pix-inexistente", status: "paid" },
    SANDBOX_WEBHOOK_SECRET);
  assert.equal(unknown.statusCode, 404);
  // Provedor real sem segredo configurado = 503.
  const realProvider = await pixWebhook(app, "psp-real",
    { externalId: "x", status: "paid" }, "qualquer");
  assert.equal(realProvider.statusCode, 503);

  const paid = await pixWebhook(app, "simulated",
    { externalId: intent.externalId, status: "paid", amountCents: 5000 },
    SANDBOX_WEBHOOK_SECRET);
  assert.equal(paid.statusCode, 200, paid.body);
  assert.deepEqual(
    { ok: paid.json().ok, duplicate: paid.json().duplicate },
    { ok: true, duplicate: false });
  assert.equal(paid.json().intentId, intent.id);
  assert.equal(paid.json().orderId, order.id);

  // Repetido: idempotente, sem duplicar o pagamento.
  const duplicate = await pixWebhook(app, "simulated",
    { externalId: intent.externalId, status: "paid", amountCents: 5000 },
    SANDBOX_WEBHOOK_SECRET);
  assert.equal(duplicate.statusCode, 200);
  assert.equal(duplicate.json().duplicate, true);
  const detail = await get(app, `${base}/orders/${order.id}`, owner.auth);
  assert.equal(detail.json().order.payments.length, 1);
  assert.equal(detail.json().order.payments[0].method, "pix");
  assert.equal(detail.json().order.payments[0].provider, "simulated");
  assert.equal(detail.json().order.payments[0].paymentIntentId, intent.id);
  assert.equal(detail.json().order.paidCents, 5000);
  assert.equal(detail.json().order.remainingCents, 0);

  // Fecha sem payments no corpo: o Pix já registrado cobre o total.
  const closed = await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, {});
  assert.equal(closed.statusCode, 200, closed.body);
  assert.equal(closed.json().order.totalCents, 5000);
  assert.equal(closed.json().order.paidCents, 5000);
  assert.equal(closed.json().order.changeCents, 0);

  const intents = await get(app,
    `${base}/orders/${order.id}/payment-intents`, owner.auth);
  assert.equal(intents.json().intents[0].status, "paid");
  assert.ok(intents.json().intents[0].paidAt);
});

test("Pix estático, intent expirada, fechamento parcial, excesso eletrônico e estorno", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const waiter = await register(app, "Outro Bar");
  await addMember(app, owner, waiter, "waiter");
  await configure(app, owner, "pix", "static", {
    pixKey: "11999998888", merchantName: "Bar", merchantCity: "Osasco",
  });

  const { order } = await makeOrder(app, owner, 3000);
  // BR Code estático avulso com a chave configurada.
  const staticRes = await get(app,
    `${base}/orders/${order.id}/pix/static?amountCents=3000`, waiter.auth);
  assert.equal(staticRes.statusCode, 200, staticRes.body);
  const parsedStatic = parsePixBrCode(staticRes.json().brCode);
  assert.equal(parsedStatic.pixKey, "11999998888");
  assert.equal(parsedStatic.amountCents, 3000);
  assert.equal(staticRes.json().amountCents, 3000);

  // Intent estática carrega a chave no payload; cancelar funciona 1x.
  const staticIntent = (await post(app,
    `${base}/orders/${order.id}/pix/intents`, owner.auth,
    { amountCents: 1000 })).json().intent;
  assert.equal(parsePixBrCode(staticIntent.payload).pixKey, "11999998888");
  const cancelled = await post(app,
    `${base}/payment-intents/${staticIntent.id}/cancel`, owner.auth);
  assert.equal(cancelled.json().intent.status, "cancelled");
  assert.equal((await post(app,
    `${base}/payment-intents/${staticIntent.id}/cancel`, owner.auth))
    .statusCode, 409);

  // Expirada: webhook 409 e GET mostra expired.
  await configure(app, owner, "pix", "simulated", {
    merchantName: "Bar", merchantCity: "Osasco",
  });
  const expiring = (await post(app,
    `${base}/orders/${order.id}/pix/intents`, owner.auth,
    { amountCents: 3000, expiresInSeconds: 1 })).json().intent;
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const expiredWebhook = await pixWebhook(app, "simulated",
    { externalId: expiring.externalId, status: "paid" },
    SANDBOX_WEBHOOK_SECRET);
  assert.equal(expiredWebhook.statusCode, 409, expiredWebhook.body);
  const expiredGet = await get(app,
    `${base}/payment-intents/${expiring.id}`, owner.auth);
  assert.equal(expiredGet.json().intent.status, "expired");

  // Fechamento parcial: Pix 2000 confirmado + 1000 em dinheiro no corpo.
  const partial = (await post(app,
    `${base}/orders/${order.id}/pix/intents`, owner.auth,
    { amountCents: 2000 })).json().intent;
  const simulated = await post(app,
    `${base}/payment-intents/${partial.id}/simulate-pay`, owner.auth);
  assert.equal(simulated.statusCode, 200, simulated.body);
  assert.equal(simulated.json().intent.status, "paid");
  assert.equal(simulated.json().duplicate, false);
  const closed = await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, { payments: [{ method: "cash", amountCents: 1500 }] });
  assert.equal(closed.statusCode, 200, closed.body);
  assert.equal(closed.json().order.paidCents, 3500);
  assert.equal(closed.json().order.changeCents, 500); // troco do dinheiro

  // Excesso eletrônico não vira troco; estorno devolve o paidCents.
  const { order: order2 } = await makeOrder(app, owner, 3000);
  const overpaid = (await post(app,
    `${base}/orders/${order2.id}/pix/intents`, owner.auth,
    { amountCents: 4000 })).json().intent;
  await post(app, `${base}/payment-intents/${overpaid.id}/simulate-pay`,
    owner.auth);
  const excess = await post(app, `${base}/orders/${order2.id}/close`,
    owner.auth, {});
  assert.equal(excess.statusCode, 400, excess.body);
  assert.match(excess.json().error.message, /eletrônico excede/);
  // Waiter não estorna (owner/manager); owner estorna.
  assert.equal((await post(app,
    `${base}/payment-intents/${overpaid.id}/refund`, waiter.auth))
    .statusCode, 403);
  const refunded = await post(app,
    `${base}/payment-intents/${overpaid.id}/refund`, owner.auth);
  assert.equal(refunded.statusCode, 200, refunded.body);
  assert.equal(refunded.json().intent.status, "cancelled");
  assert.ok(refunded.json().intent.refundedAt);
  const detail2 = await get(app, `${base}/orders/${order2.id}`, owner.auth);
  assert.equal(detail2.json().order.paidCents, 0);
  assert.ok(detail2.json().order.payments[0].reversedAt);
  // Agora fecha em dinheiro normalmente.
  const closed2 = await post(app, `${base}/orders/${order2.id}/close`,
    owner.auth, { payments: [{ method: "cash", amountCents: 3000 }] });
  assert.equal(closed2.statusCode, 200, closed2.body);
  assert.equal(closed2.json().order.paidCents, 3000);
});

test("TEF simulado: aprovado com NSU/auth fecha a conta; recusado não gera pagamento", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const { order } = await makeOrder(app, owner, 4000);

  // Sem integração TEF = 409.
  assert.equal((await post(app, `${base}/orders/${order.id}/tef`,
    owner.auth, { amountCents: 4000 })).statusCode, 409);

  await configure(app, owner, "tef", "simulated", { terminalId: "TERM-01" });
  const approved = await post(app, `${base}/orders/${order.id}/tef`,
    owner.auth, { amountCents: 4000 });
  assert.equal(approved.statusCode, 201, approved.body);
  const intent = approved.json().intent;
  assert.equal(intent.method, "card");
  assert.equal(intent.status, "paid");
  assert.match(intent.nsu, /^\d{6}$/);
  assert.match(intent.authCode, /^[0-9A-F]{6}$/);
  const detail = await get(app, `${base}/orders/${order.id}`, owner.auth);
  assert.equal(detail.json().order.payments[0].method, "card");
  assert.equal(detail.json().order.payments[0].nsu, intent.nsu);
  assert.equal(detail.json().order.payments[0].authCode, intent.authCode);
  const closed = await post(app, `${base}/orders/${order.id}/close`,
    owner.auth, {});
  assert.equal(closed.statusCode, 200, closed.body);

  // Recusado (outcome no corpo): 201 com intent failed, sem pagamento.
  const { order: order2 } = await makeOrder(app, owner, 2500);
  const declined = await post(app, `${base}/orders/${order2.id}/tef`,
    owner.auth, { amountCents: 2500, simulateOutcome: "declined" });
  assert.equal(declined.statusCode, 201, declined.body);
  assert.equal(declined.json().intent.status, "failed");
  assert.match(declined.json().intent.failureReason, /recusada/i);
  assert.equal(declined.json().intent.nsu, null);
  const detail2 = await get(app, `${base}/orders/${order2.id}`, owner.auth);
  assert.equal(detail2.json().order.payments.length, 0);
  assert.equal(detail2.json().order.paidCents, 0);

  // Outcome da config vale quando o corpo não informa.
  await configure(app, owner, "tef", "simulated",
    { simulateOutcome: "declined" });
  const declinedByConfig = await post(app,
    `${base}/orders/${order2.id}/tef`, owner.auth, { amountCents: 2500 });
  assert.equal(declinedByConfig.json().intent.status, "failed");
});

test("fiscal simulado: autorizado com chave de 44 dígitos, rejeitado, contingência, cancelamento e DANFE", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;

  // Categoria com classificação; produto herda, outro tem a própria.
  const category = (await post(app, `${base}/categories`, owner.auth, {
    name: "Pratos", ncm: "12345678", cfop: "5102", csosn: "102",
  })).json().category;
  assert.equal(category.ncm, "12345678");
  const prato = await makeProduct(app, owner, "Prato <b>do dia</b>", 6000,
    "none", { categoryId: category.id });
  assert.equal(prato.ncm, null);
  const bebida = await makeProduct(app, owner, "Bebida", 1000, "none",
    { ncm: "87654321", cfop: "5102", csosn: "102" });
  // NCM malformado = 400.
  assert.equal((await post(app, `${base}/products`, owner.auth,
    { name: "X", priceCents: 100, ncm: "123" })).statusCode, 400);

  const order = (await post(app, `${base}/orders`, owner.auth,
    { type: "counter" })).json().order;
  const item1 = (await post(app, `${base}/orders/${order.id}/items`,
    owner.auth, { productId: prato.id, quantity: 1 })).json().item;
  assert.equal(item1.ncm, "12345678"); // snapshot herdado da categoria
  assert.equal(item1.csosn, "102");
  await post(app, `${base}/orders/${order.id}/items`, owner.auth,
    { productId: bebida.id, quantity: 2 });

  // Comanda aberta não emite; fechada sem integração = 409.
  assert.equal((await post(app, `${base}/orders/${order.id}/fiscal`,
    owner.auth, {})).statusCode, 409);
  await post(app, `${base}/orders/${order.id}/close`, owner.auth,
    { payments: [{ method: "cash", amountCents: 8000 }] });
  const noIntegration = await post(app,
    `${base}/orders/${order.id}/fiscal`, owner.auth, {});
  assert.equal(noIntegration.statusCode, 409);
  assert.match(noIntegration.json().error.message, /integrations\/fiscal/);

  await configure(app, owner, "fiscal", "simulated", {
    cnpj: "11222333000181", regime: "simples", uf: "SP",
    environment: "homologacao", documentType: "nfce",
  });
  const issued = await post(app, `${base}/orders/${order.id}/fiscal`,
    owner.auth, {});
  assert.equal(issued.statusCode, 201, issued.body);
  const document = issued.json().document;
  assert.equal(document.status, "authorized");
  assert.equal(document.type, "nfce");
  assert.match(document.accessKey, /^\d{44}$/);
  assert.ok(document.protocol);
  assert.equal(document.simulated, true);
  assert.equal(document.totalCents, 8000);
  assert.equal(document.items[0].ncm, "12345678");
  assert.equal(document.items[1].ncm, "87654321");
  assert.match(document.danfeText, /SEM VALOR FISCAL/);

  // DANFE texto/HTML contém chave e total; HTML escapa o nome do item.
  const danfe = await get(app,
    `${base}/fiscal-documents/${document.id}/danfe`, owner.auth);
  assert.equal(danfe.statusCode, 200, danfe.body);
  assert.match(danfe.json().text, /TOTAL: R\$ 80,00/);
  assert.ok(danfe.json().text.includes(
    document.accessKey.replace(/(.{4})/g, "$1 ").trim()));
  assert.match(danfe.json().html, /R\$ 80,00/);
  assert.ok(danfe.json().html.includes("&lt;b&gt;"));
  assert.ok(!danfe.json().html.includes("<b>do dia</b>"));

  // Cancelamento dentro do prazo.
  const cancelled = await post(app,
    `${base}/fiscal-documents/${document.id}/cancel`, owner.auth,
    { reason: "erro de digitação" });
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(cancelled.json().document.status, "cancelled");
  assert.ok(cancelled.json().document.cancelledAt);

  // Rejeitado: status/reason, sem protocolo, não cancela.
  await configure(app, owner, "fiscal", "simulated", {
    cnpj: "11222333000181", simulateOutcome: "reject",
  });
  const rejected = (await post(app, `${base}/orders/${order.id}/fiscal`,
    owner.auth, {})).json().document;
  assert.equal(rejected.status, "rejected");
  assert.match(rejected.reason, /[Rr]ejeição simulada/);
  assert.equal(rejected.protocol, null);
  assert.equal((await post(app,
    `${base}/fiscal-documents/${rejected.id}/cancel`, owner.auth, {}))
    .statusCode, 409);

  // Contingência (offline): chave presente, motivo registrado.
  await configure(app, owner, "fiscal", "simulated", {
    cnpj: "11222333000181", simulateOutcome: "offline",
  });
  const contingency = (await post(app,
    `${base}/orders/${order.id}/fiscal`, owner.auth, {})).json().document;
  assert.equal(contingency.status, "contingency");
  assert.match(contingency.accessKey, /^\d{44}$/);
  assert.match(contingency.reason, /contingência/i);

  // Fora do prazo (janela 0): cancelamento = 409.
  await configure(app, owner, "fiscal", "simulated", {
    cnpj: "11222333000181", cancelWindowMinutes: 0,
  });
  const late = (await post(app, `${base}/orders/${order.id}/fiscal`,
    owner.auth, {})).json().document;
  assert.equal(late.status, "authorized");
  assert.equal((await post(app,
    `${base}/fiscal-documents/${late.id}/cancel`, owner.auth, {}))
    .statusCode, 409);

  const documents = await get(app, `${base}/orders/${order.id}/fiscal`,
    owner.auth);
  assert.equal(documents.json().documents.length, 4);
});

test("impressão ESC/POS: comanda de praça, conta, reprint e PATCH printed", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const waiter = await register(app, "Outro Bar");
  await addMember(app, owner, waiter, "waiter");
  await configure(app, owner, "printer", "escpos", {
    stations: {
      kitchen: { name: "Impressora Cozinha", width: 32 },
      bill: { name: "Impressora Caixa", address: "192.168.0.50", width: 48 },
    },
  });

  const porcao = await makeProduct(app, owner, "Porção de fritas", 5000,
    "kitchen");
  const cerveja = await makeProduct(app, owner, "Cerveja", 2000, "bar");
  const order = (await post(app, `${base}/orders`, owner.auth,
    { type: "counter", customerName: "Ana" })).json().order;
  await post(app, `${base}/orders/${order.id}/items`, owner.auth,
    { productId: porcao.id, quantity: 1, note: "sem sal" });
  await post(app, `${base}/orders/${order.id}/items`, owner.auth,
    { productId: cerveja.id, quantity: 2 });

  // Waiter imprime (ORDER_STAFF); praça filtra só os itens dela.
  const kitchen = await post(app, `${base}/orders/${order.id}/print`,
    waiter.auth, { kind: "kitchen" });
  assert.equal(kitchen.statusCode, 201, kitchen.body);
  const kitchenJob = kitchen.json().job;
  assert.equal(kitchenJob.destination, "Impressora Cozinha");
  assert.equal(kitchenJob.status, "queued");
  assert.match(kitchenJob.contentText, /COZINHA/);
  assert.match(kitchenJob.contentText, /Porcao de fritas/);
  assert.match(kitchenJob.contentText, /obs: sem sal/);
  assert.doesNotMatch(kitchenJob.contentText, /Cerveja/);
  const bytes = Buffer.from(kitchenJob.contentBase64, "base64");
  assert.equal(bytes[0], 0x1b); // ESC @ init
  assert.equal(bytes[1], 0x40);
  assert.deepEqual([...bytes.subarray(-3)], [0x1d, 0x56, 0x00]); // corte

  // Conta: itens, total e destino com nome+endereço.
  const bill = await post(app, `${base}/orders/${order.id}/print`,
    owner.auth, { kind: "bill" });
  const billJob = bill.json().job;
  assert.equal(billJob.destination, "Impressora Caixa (192.168.0.50)");
  assert.match(billJob.contentText, /CONTA/);
  assert.match(billJob.contentText, /TOTAL\s+R\$ 90,00/);
  const billBytes = Buffer.from(billJob.contentBase64, "base64");
  assert.deepEqual([...billBytes.subarray(-3)], [0x1d, 0x56, 0x00]);

  // Lista filtrada, PATCH printed grava printedAt, reprint copia.
  const queued = await get(app, `${base}/print-jobs?status=queued`,
    owner.auth);
  assert.equal(queued.json().jobs.length, 2);
  const printed = await patch(app, `${base}/print-jobs/${kitchenJob.id}`,
    owner.auth, { status: "printed" });
  assert.equal(printed.statusCode, 200, printed.body);
  assert.equal(printed.json().job.status, "printed");
  assert.ok(printed.json().job.printedAt);
  const reprint = await post(app,
    `${base}/print-jobs/${kitchenJob.id}/reprint`, owner.auth);
  assert.equal(reprint.statusCode, 201, reprint.body);
  assert.notEqual(reprint.json().job.id, kitchenJob.id);
  assert.equal(reprint.json().job.status, "queued");
  assert.equal(reprint.json().job.contentText, kitchenJob.contentText);
  assert.equal(reprint.json().job.contentBase64, kitchenJob.contentBase64);
  assert.equal((await get(app, `${base}/print-jobs?status=voando`,
    owner.auth)).statusCode, 400);
});

test("isolamento entre tenants: intent/fiscal/print de outro tenant = 404", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const outsider = await register(app, "Bar Estranho");
  const outsiderBase = `/tenants/${outsider.tenant.id}`;

  await configure(app, owner, "pix", "simulated", {});
  await configure(app, owner, "fiscal", "simulated",
    { cnpj: "11222333000181" });
  const { order } = await makeOrder(app, owner, 3000);
  const intent = (await post(app, `${base}/orders/${order.id}/pix/intents`,
    owner.auth, { amountCents: 3000 })).json().intent;
  const job = (await post(app, `${base}/orders/${order.id}/print`,
    owner.auth, { kind: "bill" })).json().job;
  assert.equal(job.destination, "Impressora simulada (sandbox)");
  await post(app, `${base}/orders/${order.id}/close`, owner.auth,
    { payments: [{ method: "cash", amountCents: 3000 }] });
  const document = (await post(app, `${base}/orders/${order.id}/fiscal`,
    owner.auth, {})).json().document;

  // Não-membro na rota do tenant alheio: 404 em tudo.
  for (const url of [
    `${base}/integrations`,
    `${base}/payment-intents/${intent.id}`,
    `${base}/orders/${order.id}/payment-intents`,
    `${base}/orders/${order.id}/fiscal`,
    `${base}/fiscal-documents/${document.id}`,
    `${base}/fiscal-documents/${document.id}/danfe`,
    `${base}/print-jobs`,
  ])
    assert.equal((await get(app, url, outsider.auth)).statusCode, 404, url);
  for (const url of [
    `${base}/payment-intents/${intent.id}/cancel`,
    `${base}/payment-intents/${intent.id}/simulate-pay`,
    `${base}/payment-intents/${intent.id}/refund`,
    `${base}/fiscal-documents/${document.id}/cancel`,
    `${base}/print-jobs/${job.id}/reprint`,
    `${base}/orders/${order.id}/print`,
    `${base}/orders/${order.id}/tef`,
    `${base}/orders/${order.id}/fiscal`,
  ])
    assert.equal((await post(app, url, outsider.auth, {})).statusCode, 404,
      url);
  assert.equal((await patch(app, `${base}/print-jobs/${job.id}`,
    outsider.auth, { status: "printed" })).statusCode, 404);

  // Membro do próprio tenant, mas id de outro tenant: também 404.
  for (const url of [
    `${outsiderBase}/payment-intents/${intent.id}`,
    `${outsiderBase}/fiscal-documents/${document.id}`,
  ])
    assert.equal((await get(app, url, outsider.auth)).statusCode, 404, url);
  assert.equal((await post(app,
    `${outsiderBase}/print-jobs/${job.id}/reprint`, outsider.auth))
    .statusCode, 404);
  const ownJobs = await get(app, `${outsiderBase}/print-jobs`,
    outsider.auth);
  assert.equal(ownJobs.json().jobs.length, 0);
});
