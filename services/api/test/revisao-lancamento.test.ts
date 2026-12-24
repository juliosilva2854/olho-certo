// Revisão de lançamento: regressões dos achados de QA — CORS do
// participante, headers de segurança, gate de plano (alertas/QR),
// caixa por papel, produção sem pagamento simulado nem segredo
// sandbox, foto no delivery público e mensagens em português.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";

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
async function register(app: App, tenantName = "Bar do Julio", email?: string) {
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

async function addMember(app: App, owner: Person, person: Person, role: string) {
  const res = await post(app, `/tenants/${owner.tenant.id}/members`,
    owner.auth, { email: person.email, role });
  assert.equal(res.statusCode, 201, res.body);
}

test("CORS: preflight libera X-Participant-Token (cardápio no celular)", async () => {
  const { app } = setup();
  const res = await app.inject({
    method: "OPTIONS", url: "/public/menu/abc/session",
    headers: {
      origin: "http://localhost:5173",
      "access-control-request-method": "GET",
      "access-control-request-headers": "x-participant-token",
    },
  });
  assert.equal(res.statusCode, 204);
  assert.match(
    String(res.headers["access-control-allow-headers"]),
    /X-Participant-Token/,
  );
});

test("headers de segurança e no-store em toda resposta", async () => {
  const { app } = setup();
  const owner = await register(app);
  for (const res of [
    await get(app, "/health"),
    await get(app, `/tenants/${owner.tenant.id}/products`, owner.auth),
    await get(app, "/rota-que-nao-existe"),
  ]) {
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    assert.equal(res.headers["x-frame-options"], "DENY");
    assert.equal(res.headers["referrer-policy"], "no-referrer");
    assert.equal(res.headers["cache-control"], "no-store");
  }
});

test("caixa atual: garçom e cozinha não veem; caixa e dono veem", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Loja do Garçom");
  const kitchen = await register(app, "Loja da Cozinha");
  const cashier = await register(app, "Loja do Caixa");
  await addMember(app, owner, waiter, "waiter");
  await addMember(app, owner, kitchen, "kitchen");
  await addMember(app, owner, cashier, "cashier");
  const url = `/tenants/${owner.tenant.id}/cash/current`;
  assert.equal((await get(app, url, waiter.auth)).statusCode, 403);
  assert.equal((await get(app, url, kitchen.auth)).statusCode, 403);
  assert.equal((await get(app, url, cashier.auth)).statusCode, 200);
  assert.equal((await get(app, url, owner.auth)).statusCode, 200);
});

test("gate de plano cobre alertas (câmeras) e folha de QR (qr)", async () => {
  const { app } = setup();
  const admin = await register(app, "Plataforma", "admin@exemplo.com");
  const client = await register(app);
  const planRes = await post(app, "/admin/plans", admin.auth, {
    name: "Sem Câmera Nem QR", slug: "sem-camera-qr", priceCents: 4990,
    features: { cameras: false, qr: false },
  });
  assert.equal(planRes.statusCode, 201, planRes.body);
  const assign = await post(
    app, `/admin/tenants/${client.tenant.id}/subscription`, admin.auth,
    { planSlug: "sem-camera-qr" });
  assert.equal(assign.statusCode, 200, assign.body);
  const tid = client.tenant.id;
  for (const [method, url] of [
    ["GET", `/tenants/${tid}/alerts`],
    ["POST", `/tenants/${tid}/tables/qr-print`],
  ] as const) {
    const res = method === "GET"
      ? await get(app, url, client.auth)
      : await post(app, url, client.auth, {});
    assert.equal(res.statusCode, 403, url);
    assert.equal(res.json().error.code, "PLAN_FEATURE", url);
  }
});

test("produção: pagamento simulado desligado (público, equipe e TEF)", async () => {
  const { app } = setup({ nodeEnv: "production" });
  const owner = await register(app);
  const tid = owner.tenant.id;
  const cases: [string, Auth | undefined][] = [
    [`/public/menu/token-qualquer/pix/${randomUUID()}/simulate-pay`, undefined],
    [`/tenants/${tid}/payment-intents/${randomUUID()}/simulate-pay`, owner.auth],
    [`/tenants/${tid}/orders/${randomUUID()}/tef`, owner.auth],
  ];
  for (const [url, auth] of cases) {
    const res = await post(app, url, auth, {});
    assert.equal(res.statusCode, 403, `${url} -> ${res.body}`);
    assert.equal(res.json().error.code, "simulated_disabled", url);
  }
});

test("produção: webhook sem segredo real responde 503, não aceita sandbox", async () => {
  const { app } = setup({ nodeEnv: "production" });
  // Pix, billing e delivery: sem segredo configurado, nenhum dos três
  // pode aceitar a assinatura do segredo sandbox documentado.
  for (const url of [
    "/webhooks/pix/simulated", "/webhooks/billing/simulated",
    "/webhooks/delivery/ifood",
  ]) {
    const res = await app.inject({
      method: "POST", url,
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ event: "teste" }),
    });
    assert.equal(res.statusCode, 503, `${url} -> ${res.body}`);
    assert.equal(res.json().error.code, "webhook_not_configured", url);
  }
});

test("delivery público expõe a foto do produto (imageUrl)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const tid = owner.tenant.id;
  const product = await post(app, `/tenants/${tid}/products`, owner.auth, {
    name: "Burger", priceCents: 3000, station: "kitchen",
    imageUrl: "https://exemplo.com/burger.jpg",
  });
  assert.equal(product.statusCode, 201, product.body);
  const tokenRes = await post(
    app, `/tenants/${tid}/delivery/public-token`, owner.auth, {});
  assert.equal(tokenRes.statusCode, 200, tokenRes.body);
  const token = tokenRes.json().token ?? tokenRes.json().publicToken;
  assert.ok(token, tokenRes.body);
  const menu = await get(app, `/public/delivery/${token}`);
  assert.equal(menu.statusCode, 200, menu.body);
  const found = menu.json().products.find(
    (p: { name: string }) => p.name === "Burger");
  assert.equal(found.imageUrl, "https://exemplo.com/burger.jpg");
});

test("mensagens de papel em português (dono/gerente, não owner/manager)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Loja do Garçom");
  await addMember(app, owner, waiter, "waiter");
  const res = await post(
    app, `/tenants/${owner.tenant.id}/products`, waiter.auth,
    { name: "X", priceCents: 100, station: "bar" });
  assert.equal(res.statusCode, 403, res.body);
  assert.match(res.json().error.message, /dono ou gerente/);
  assert.doesNotMatch(res.json().error.message, /owner|manager/);
});
