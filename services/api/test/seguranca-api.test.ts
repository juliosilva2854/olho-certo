// Auditoria de segurança (frente API): regressões de brute force
// (PIN/login), tenant suspenso em rota pública, barras de sessão
// PIN/impersonação, segredo fraco em produção, webhook sandbox,
// idempotência de cobrança, merchantId ambíguo, SSRF via URL de
// imagem/RTSP, CSV injection, JWT e rotação de refresh.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { SANDBOX_BILLING_WEBHOOK_SECRET } from "../src/billing.js";
import { loadConfig } from "../src/config.js";
import { buildFinanceCsv, financePeriod } from "../src/finance.js";
import {
  SANDBOX_DELIVERY_WEBHOOK_SECRET, SANDBOX_WEBHOOK_SECRET,
  signWebhookPayload,
} from "../src/integrations.js";
import { MemoryStore } from "../src/memory-store.js";
import {
  signAccessToken, verifyAccessToken, verifyPassword,
} from "../src/security.js";

type App = ReturnType<typeof buildApp>;
type Auth = Record<string, string>;

// Admin dos testes: cadastro por senha NÃO promove mais (0014 —
// só login Google verificado). O helper promove direto no store
// p/ simular o admin que já entrou com Google antes.
let currentStore: MemoryStore;
function setup(extra: object = {}) {
  const store = new MemoryStore();
  currentStore = store;
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    platformAdminEmails: ["admin@exemplo.com"],
    ...extra,
  });
  return { store, app };
}

let seq = 0;
async function register(app: App, tenantName = "Bar Seguro", email?: string) {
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

async function addMember(
  app: App, owner: Person, person: Person, role: string,
) {
  const res = await post(app, `/tenants/${owner.tenant.id}/members`,
    owner.auth, { email: person.email, role });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().member;
}

test("PIN: força bruta trava por IP e pelo estabelecimento (IP rotativo não fura)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiter, "waiter");
  const set = await app.inject({
    method: "PUT",
    url: `/tenants/${owner.tenant.id}/members/${waiter.user.id}/pin`,
    headers: owner.auth, payload: { pin: "48214821" },
  });
  assert.equal(set.statusCode, 200, set.body);
  const slug = owner.tenant.slug;
  const attempt = (pin: string, ip: string) => app.inject({
    method: "POST", url: "/auth/pin-login", remoteAddress: ip,
    payload: { tenantSlug: slug, pin },
  });

  // 10 falhas do mesmo IP: nem o PIN certo entra mais (429).
  for (let i = 0; i < 10; i++)
    assert.equal((await attempt("00000000", "10.0.0.1")).statusCode, 401);
  assert.equal((await attempt("48214821", "10.0.0.1")).statusCode, 429);
  // Outro IP ainda entra (teto do estabelecimento não atingido).
  assert.equal((await attempt("48214821", "10.0.0.2")).statusCode, 200);

  // Falhas distribuídas somam no teto do estabelecimento (20):
  // 10 já foram; mais 10 de IPs variados travam p/ todo mundo.
  for (let i = 0; i < 10; i++)
    assert.equal(
      (await attempt("00000000", `10.0.1.${i}`)).statusCode, 401);
  assert.equal((await attempt("48214821", "10.0.9.9")).statusCode, 429);
  await app.close();
});

test("login: credential stuffing por IP trava; senha comum é recusada", async () => {
  const { app } = setup();
  const owner = await register(app);
  const weak = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName: "Bar Fraco", name: "Fraco",
      email: "fraco@exemplo.com", password: "senha123",
    },
  });
  assert.equal(weak.statusCode, 400, weak.body);

  // 30 falhas com e-mails variados do mesmo IP (stuffing).
  for (let i = 0; i < 30; i++) {
    const res = await app.inject({
      method: "POST", url: "/auth/login", remoteAddress: "10.1.0.1",
      payload: { email: `vitima${i}@exemplo.com`, password: "errada-123" },
    });
    assert.equal(res.statusCode, 401, res.body);
  }
  const blocked = await app.inject({
    method: "POST", url: "/auth/login", remoteAddress: "10.1.0.1",
    payload: { email: owner.email, password: "senha-forte-123" },
  });
  assert.equal(blocked.statusCode, 429, blocked.body);
  // De outro IP, o dono entra normalmente.
  const ok = await app.inject({
    method: "POST", url: "/auth/login", remoteAddress: "10.1.0.2",
    payload: { email: owner.email, password: "senha-forte-123" },
  });
  assert.equal(ok.statusCode, 200, ok.body);
  await app.close();
});

test("forgot: teto global por e-mail (IP rotativo não bomba a caixa)", async () => {
  const { app } = setup();
  await register(app, "Bar Esquecido", "esquecido@exemplo.com");
  for (let i = 0; i < 10; i++) {
    const res = await app.inject({
      method: "POST", url: "/auth/forgot", remoteAddress: `10.2.0.${i}`,
      payload: { email: "esquecido@exemplo.com" },
    });
    assert.equal(res.statusCode, 200, res.body);
  }
  const blocked = await app.inject({
    method: "POST", url: "/auth/forgot", remoteAddress: "10.2.9.9",
    payload: { email: "esquecido@exemplo.com" },
  });
  assert.equal(blocked.statusCode, 429, blocked.body);
  await app.close();
});

test("tenant suspenso: QR público e convite respondem 404", async () => {
  const { app } = setup();
  const admin = await register(app, "Plataforma", "admin@exemplo.com");
  const client = await register(app);
  const tid = client.tenant.id;
  const table = (await post(app, `/tenants/${tid}/tables`, client.auth,
    { label: "1" })).json().table;
  const qr = await get(
    app, `/tenants/${tid}/tables/${table.id}/qr-token`, client.auth);
  assert.equal(qr.statusCode, 200, qr.body);
  const invite = await post(app, `/tenants/${tid}/invites`, client.auth,
    { email: "novo@exemplo.com", role: "waiter" });
  assert.equal(invite.statusCode, 201, invite.body);

  assert.equal((await get(
    app, `/public/menu/${qr.json().token}`)).statusCode, 200);
  const suspend = await app.inject({
    method: "PATCH", url: `/admin/tenants/${tid}`, headers: admin.auth,
    payload: { status: "suspended" },
  });
  assert.equal(suspend.statusCode, 200, suspend.body);
  assert.equal((await get(
    app, `/public/menu/${qr.json().token}`)).statusCode, 404);
  assert.equal((await get(
    app, `/public/invites/${invite.json().token}`)).statusCode, 404);
  await app.close();
});

test("sessão PIN não cria tenant, não aceita convite e só lista o próprio tenant", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiter, "waiter");
  await app.inject({
    method: "PUT",
    url: `/tenants/${owner.tenant.id}/members/${waiter.user.id}/pin`,
    headers: owner.auth, payload: { pin: "48214821" },
  });
  const pinLogin = await post(app, "/auth/pin-login", undefined,
    { tenantSlug: owner.tenant.slug, pin: "48214821" });
  assert.equal(pinLogin.statusCode, 200, pinLogin.body);
  const pinAuth = {
    authorization: `Bearer ${pinLogin.json().accessToken}`,
  } as Auth;

  const create = await post(app, "/tenants", pinAuth, { name: "Loja Nova" });
  assert.equal(create.statusCode, 403, create.body);
  assert.equal(create.json().error.code, "pin_not_allowed");

  const tenants = await get(app, "/tenants", pinAuth);
  assert.equal(tenants.statusCode, 200, tenants.body);
  assert.deepEqual(
    tenants.json().tenants.map((t: { id: string }) => t.id),
    [owner.tenant.id]);

  const other = await register(app, "Outra Loja");
  const invite = await post(
    app, `/tenants/${other.tenant.id}/invites`, other.auth,
    { email: waiter.email, role: "owner" });
  assert.equal(invite.statusCode, 201, invite.body);
  const accept = await post(
    app, `/public/invites/${invite.json().token}/accept`, pinAuth, {});
  assert.equal(accept.statusCode, 403, accept.body);
  await app.close();
});

test("impersonação não abre /me nem /tenants (só rotas do tenant)", async () => {
  const { app } = setup();
  const admin = await register(app, "Plataforma", "admin@exemplo.com");
  const client = await register(app);
  const issued = await post(
    app, `/admin/tenants/${client.tenant.id}/impersonate`, admin.auth);
  assert.equal(issued.statusCode, 200, issued.body);
  const viewAuth = {
    authorization: `Bearer ${issued.json().token}`,
  } as Auth;
  assert.equal((await get(app, "/me", viewAuth)).statusCode, 404);
  assert.equal((await get(app, "/tenants", viewAuth)).statusCode, 404);
  assert.equal((await get(
    app, `/tenants/${client.tenant.id}/tables`, viewAuth)).statusCode, 200);
  await app.close();
});

test("produção recusa segredo fraco/de exemplo/sandbox na config", () => {
  const strong = "kX9f2mQ7vR4tY8wZ1pL6sD3hJ5nB0cVe";
  assert.throws(() => loadConfig({
    NODE_ENV: "production", JWT_SECRET: "troque-por-um-segredo-bem-longo-123456",
  } as NodeJS.ProcessEnv), /JWT_SECRET/);
  assert.throws(() => loadConfig({
    NODE_ENV: "production", JWT_SECRET: strong,
    PIX_WEBHOOK_SECRET: SANDBOX_WEBHOOK_SECRET,
  } as NodeJS.ProcessEnv), /PIX_WEBHOOK_SECRET/);
  assert.throws(() => loadConfig({
    NODE_ENV: "production", JWT_SECRET: strong,
    BILLING_WEBHOOK_SECRET: "curto",
  } as NodeJS.ProcessEnv), /BILLING_WEBHOOK_SECRET/);
  assert.throws(() => loadConfig({
    NODE_ENV: "production", JWT_SECRET: strong, CORS_ORIGINS: "*",
  } as NodeJS.ProcessEnv), /CORS_ORIGINS/);
  const ok = loadConfig({
    NODE_ENV: "production", JWT_SECRET: strong,
    PIX_WEBHOOK_SECRET: "p".repeat(32),
  } as NodeJS.ProcessEnv);
  assert.equal(ok.jwtSecret, strong);
});

test("webhook com segredo sandbox configurado em produção responde 503", async () => {
  const { app } = setup({
    nodeEnv: "production",
    pixWebhookSecret: SANDBOX_WEBHOOK_SECRET,
  });
  const raw = JSON.stringify({ externalId: "x1", status: "paid" });
  const res = await app.inject({
    method: "POST", url: "/webhooks/pix/simulated",
    headers: {
      "content-type": "application/json",
      "x-signature": signWebhookPayload(SANDBOX_WEBHOOK_SECRET, raw),
    },
    payload: raw,
  });
  assert.equal(res.statusCode, 503, res.body);
  await app.close();
});

test("webhook billing de fatura cancelada: 409 no replay, nunca duplicate", async () => {
  const { app } = setup();
  const admin = await register(app, "Plataforma", "admin@exemplo.com");
  const client = await register(app);
  const tid = client.tenant.id;
  await post(app, `/admin/tenants/${tid}/subscription`, admin.auth,
    { planSlug: "basico", paymentMethod: "pix" });
  const invoice = (await post(
    app, `/admin/tenants/${tid}/invoices`, admin.auth, {})).json().invoice;
  const cancel = await post(
    app, `/admin/invoices/${invoice.id}/cancel`, admin.auth, {});
  assert.equal(cancel.statusCode, 200, cancel.body);

  const payload = {
    eventId: "evt-cancelada-1", type: "invoice.paid",
    externalId: invoice.externalId, amountCents: invoice.amountCents,
  };
  const raw = JSON.stringify(payload);
  const send = () => app.inject({
    method: "POST", url: "/webhooks/billing/simulated",
    headers: {
      "content-type": "application/json",
      "x-signature": createHmac("sha256", SANDBOX_BILLING_WEBHOOK_SECRET)
        .update(raw).digest("hex"),
    },
    payload: raw,
  });
  assert.equal((await send()).statusCode, 409);
  assert.equal((await send()).statusCode, 409);
  await app.close();
});

test("delivery: merchantId repetido em 2 tenants não entrega na loja errada", async () => {
  const { app } = setup();
  const a = await register(app, "Loja A");
  const b = await register(app, "Loja B");
  for (const owner of [a, b]) {
    const res = await post(
      app, `/tenants/${owner.tenant.id}/delivery/channels`, owner.auth,
      { type: "ifood", enabled: true, config: { merchantId: "mesma-loja" } });
    assert.equal(res.statusCode, 201, res.body);
  }
  const payload = {
    merchantId: "mesma-loja", externalId: "ped-1",
    customer: { name: "Cliente", phone: "11999998888" },
    items: [{ name: "Pizza", quantity: 1, unitPriceCents: 5000 }],
  };
  const send = (body: object) => {
    const raw = JSON.stringify(body);
    return app.inject({
      method: "POST", url: "/webhooks/delivery/ifood",
      headers: {
        "content-type": "application/json",
        "x-signature": signWebhookPayload(
          SANDBOX_DELIVERY_WEBHOOK_SECRET, raw),
      },
      payload: raw,
    });
  };
  // Ambíguo sem tenantId: 404. Com tenantId: cai na loja certa.
  assert.equal((await send(payload)).statusCode, 404);
  const routed = await send({ ...payload, tenantId: b.tenant.id });
  assert.equal(routed.statusCode, 201, routed.body);
  const ordersB = await get(
    app, `/tenants/${b.tenant.id}/delivery-orders`, b.auth);
  assert.equal(ordersB.json().deliveryOrders.length, 1);
  const ordersA = await get(
    app, `/tenants/${a.tenant.id}/delivery-orders`, a.auth);
  assert.equal(ordersA.json().deliveryOrders.length, 0);
  await app.close();
});

test("URL de imagem/logo interna ou com credencial é recusada", async () => {
  const { app } = setup();
  const owner = await register(app);
  const tid = owner.tenant.id;
  for (const imageUrl of [
    "http://169.254.169.254/latest/meta-data/",
    "http://192.168.0.10/admin.png",
    "https://user:pass@exemplo.com/x.png",
    "http://localhost:3333/health",
  ]) {
    const res = await post(app, `/tenants/${tid}/products`, owner.auth,
      { name: "Produto", priceCents: 100, imageUrl });
    assert.equal(res.statusCode, 400, `${imageUrl}: ${res.body}`);
  }
  const ok = await post(app, `/tenants/${tid}/products`, owner.auth,
    { name: "Produto", priceCents: 100,
      imageUrl: "https://exemplo.com/x.png" });
  assert.equal(ok.statusCode, 201, ok.body);
  const logo = await app.inject({
    method: "PUT", url: `/tenants/${tid}/settings`, headers: owner.auth,
    payload: { logoUrl: "http://10.0.0.5/logo.png" },
  });
  assert.equal(logo.statusCode, 400, logo.body);
  await app.close();
});

test("RTSP: metadata e credencial na query recusados; câmera LAN ok", async () => {
  const { app } = setup();
  const owner = await register(app);
  const tid = owner.tenant.id;
  for (const body of [
    { name: "Cam", rtspHost: "169.254.169.254" },
    { name: "Cam", rtspHost: "192.168.0.20:99999" },
    { name: "Cam", rtspHost: "192.168.0.20",
      rtspPath: "/stream?password=abc" },
    { name: "Cam", rtspUrl: "rtsp://192.168.0.20/stream?token=abc" },
  ]) {
    const res = await post(app, `/tenants/${tid}/cameras`, owner.auth, body);
    assert.equal(res.statusCode, 400, `${JSON.stringify(body)}: ${res.body}`);
  }
  const ok = await post(app, `/tenants/${tid}/cameras`, owner.auth,
    { name: "Cam salão", rtspHost: "192.168.0.20:554",
      rtspPath: "/stream1" });
  assert.equal(ok.statusCode, 201, ok.body);
  await app.close();
});

test("CSV financeiro neutraliza fórmula e quebra de linha", () => {
  const csv = buildFinanceCsv([], [{
    id: "00000000-0000-4000-8000-000000000001",
    tenantId: "t", type: "despesa", category: "=2+2",
    description: "@SUM(A1:A9)\r\ninjetado", amountCents: 100,
    dueDate: "2026-12-01", paidAt: null, paymentMethod: null,
    origin: "manual", orderId: null, createdBy: null,
    createdAt: new Date(), updatedAt: new Date(),
  } as never], financePeriod("2026-12-01", "2026-12-31", "UTC"));
  assert.ok(csv.includes("'=2+2"), csv);
  assert.ok(csv.includes('"\'@SUM(A1:A9)\r\ninjetado"'), csv);
});

test("JWT: alg divergente e iat futuro recusados; scrypt absurdo não trava", async () => {
  const secret = "segredo-de-teste-com-32-caracteres!!";
  const now = Math.floor(Date.now() / 1000);
  const b64 = (v: object) =>
    Buffer.from(JSON.stringify(v)).toString("base64url");
  const header = b64({ alg: "none", typ: "JWT" });
  const payload = b64({ sub: "u1", iat: now, exp: now + 600 });
  const sig = createHmac("sha256", secret)
    .update(`${header}.${payload}`).digest("base64url");
  assert.equal(
    verifyAccessToken(`${header}.${payload}.${sig}`, secret), null);
  const future = signAccessToken("u1", secret, 600, now + 3600);
  assert.equal(verifyAccessToken(future, secret, now), null);
  assert.equal(await verifyPassword(
    "x", "scrypt$1073741824$8$1$" + "A".repeat(22) + "$" + "A".repeat(86)),
    false);
});

test("refresh simultâneo do mesmo token: só um vence e o reuso revoga tudo", async () => {
  const { app } = setup();
  const owner = await register(app);
  const refresh = (token: string) => post(
    app, "/auth/refresh", undefined, { refreshToken: token });
  const [r1, r2] = await Promise.all([
    refresh(owner.refreshToken), refresh(owner.refreshToken),
  ]);
  const statuses = [r1.statusCode, r2.statusCode].sort();
  assert.deepEqual(statuses, [200, 401]);
  const winner = r1.statusCode === 200 ? r1 : r2;
  // O perdedor foi tratado como reuso: nem o token novo sobrevive.
  const after = await refresh(winner.json().refreshToken);
  assert.equal(after.statusCode, 401, after.body);
  await app.close();
});

test("participante do QR expira em 24 h", async () => {
  const { app, store } = setup();
  const owner = await register(app);
  const tid = owner.tenant.id;
  const table = (await post(app, `/tenants/${tid}/tables`, owner.auth,
    { label: "1" })).json().table;
  const qr = await get(
    app, `/tenants/${tid}/tables/${table.id}/qr-token`, owner.auth);
  const token = qr.json().token;
  const joined = await post(app, `/public/menu/${token}/join`, undefined,
    { name: "Ana" });
  assert.equal(joined.statusCode, 201, joined.body);
  const participantAuth = {
    "x-participant-token": joined.json().participantToken,
  };
  const session = () => app.inject({
    method: "GET", url: `/public/menu/${token}/session`,
    headers: participantAuth,
  });
  assert.equal((await session()).statusCode, 200);
  const participants = (store as unknown as {
    orderParticipants: { createdAt: Date }[];
  }).orderParticipants;
  participants[0]!.createdAt = new Date(Date.now() - 25 * 3600 * 1000);
  assert.equal((await session()).statusCode, 404);
  await app.close();
});

test("headers CSP sempre; HSTS só em produção", async () => {
  const dev = setup();
  const resDev = await get(dev.app, "/health");
  assert.match(
    String(resDev.headers["content-security-policy"]),
    /default-src 'none'/);
  assert.equal(resDev.headers["strict-transport-security"], undefined);
  await dev.app.close();

  const prod = setup({ nodeEnv: "production" });
  const resProd = await get(prod.app, "/health");
  assert.match(
    String(resProd.headers["strict-transport-security"]), /max-age=/);
  await prod.app.close();
});
