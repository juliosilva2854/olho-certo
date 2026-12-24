// 2FA TOTP do admin da plataforma + poda de retenção + LGPD do
// cliente de delivery (exportar/anonimizar). Frente C da auditoria
// de segurança: painel master, privacidade.
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";
import {
  base32Decode, decryptTotpSecret, encryptTotpSecret,
  verifyTotpCode,
} from "../src/totp.js";
import type {
  Customer, DeliveryOrder, OccupancyEvent, Order, TenantAlert,
} from "../src/store.js";

type App = ReturnType<typeof buildApp>;
type Auth = Record<string, string>;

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
async function register(app: App, email?: string) {
  seq += 1;
  const finalEmail = email ?? `pessoa${seq}@exemplo.com`;
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName: `Bar ${seq}`, name: `Pessoa ${seq}`,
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

/** Código TOTP atual, calculado no teste (não usa código de produção). */
function currentCode(secretBase32: string): string {
  const secret = base32Decode(secretBase32)!;
  const counter = Math.floor(Date.now() / 30_000);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secret).update(msg).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

const post = (app: App, url: string, auth: Auth | undefined,
  payload?: object) =>
  app.inject({ method: "POST", url, headers: auth, payload });
const get = (app: App, url: string, auth?: Auth) =>
  app.inject({ method: "GET", url, headers: auth });

async function login(app: App, email: string) {
  return post(app, "/auth/login", undefined,
    { email, password: "senha-forte-123" });
}

/** Ativa o 2FA do admin e devolve segredo + códigos de recuperação. */
async function enableTotp(app: App, adminAuth: Auth) {
  const setupRes = await post(app, "/admin/totp/setup", adminAuth,
    { password: "senha-forte-123" });
  assert.equal(setupRes.statusCode, 200, setupRes.body);
  const { secret, otpauthUri } = setupRes.json();
  assert.match(otpauthUri, /^otpauth:\/\/totp\//);
  const confirm = await post(app, "/admin/totp/confirm", adminAuth,
    { code: currentCode(secret) });
  assert.equal(confirm.statusCode, 200, confirm.body);
  const { recoveryCodes } = confirm.json();
  assert.equal(recoveryCodes.length, 8);
  return { secret, recoveryCodes: recoveryCodes as string[] };
}

test("TOTP: vetores da RFC 6238 e cifra do segredo", () => {
  // Segredo ASCII "12345678901234567890" em base32.
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(verifyTotpCode(secret, "287082", 59_000), 1);
  assert.equal(verifyTotpCode(secret, "081804", 1_111_111_109_000),
    Math.floor(1_111_111_109 / 30));
  assert.equal(verifyTotpCode(secret, "000000", 59_000), null);
  assert.equal(verifyTotpCode(secret, "28708", 59_000), null);
  const encrypted = encryptTotpSecret(secret, "chave-de-teste");
  assert.ok(!encrypted.includes(secret));
  assert.equal(decryptTotpSecret(encrypted, "chave-de-teste"), secret);
  assert.equal(decryptTotpSecret(encrypted, "outra-chave"), null);
  assert.equal(decryptTotpSecret("lixo", "chave-de-teste"), null);
});

test("TOTP: setup exige admin + senha; pendente não trava o login", async () => {
  const { app } = setup();
  const admin = await register(app, "admin@exemplo.com");
  const comum = await register(app);
  // Não-admin nem vê a área.
  assert.equal((await get(app, "/admin/totp", comum.auth)).statusCode, 404);
  assert.equal((await post(app, "/admin/totp/setup", comum.auth,
    { password: "senha-forte-123" })).statusCode, 404);
  // Senha errada não inicia setup.
  assert.equal((await post(app, "/admin/totp/setup", admin.auth,
    { password: "errada" })).statusCode, 401);
  const res = await post(app, "/admin/totp/setup", admin.auth,
    { password: "senha-forte-123" });
  assert.equal(res.statusCode, 200, res.body);
  const status = await get(app, "/admin/totp", admin.auth);
  assert.equal(status.json().enabled, false);
  // Setup pendente (sem confirmar) não exige código no login.
  const loginRes = await login(app, "admin@exemplo.com");
  assert.equal(loginRes.statusCode, 200);
  assert.ok(loginRes.json().accessToken);
});

test("TOTP: login exige código, anti-replay e recuperação de uso único", async () => {
  const { app } = setup();
  const admin = await register(app, "admin@exemplo.com");
  const { secret, recoveryCodes } = await enableTotp(app, admin.auth);
  // Ativar revogou o refresh antigo.
  const refresh = await post(app, "/auth/refresh", undefined,
    { refreshToken: admin.refreshToken });
  assert.equal(refresh.statusCode, 401);
  // Setup de novo com 2FA ativo: conflito (desativar antes).
  assert.equal((await post(app, "/admin/totp/setup", admin.auth,
    { password: "senha-forte-123" })).statusCode, 409);

  // Senha certa devolve desafio, SEM tokens.
  const challenge = await login(app, "admin@exemplo.com");
  assert.equal(challenge.statusCode, 200, challenge.body);
  const { totpRequired, challengeToken, accessToken } = challenge.json();
  assert.equal(totpRequired, true);
  assert.ok(challengeToken);
  assert.equal(accessToken, undefined);

  // Código errado e desafio adulterado falham.
  assert.equal((await post(app, "/auth/login/totp", undefined,
    { challengeToken, code: "000000" })).statusCode, 401);
  assert.equal((await post(app, "/auth/login/totp", undefined,
    { challengeToken: `${challengeToken}x`, code: currentCode(secret) }))
    .statusCode, 401);

  // Código certo fecha o login.
  const code = currentCode(secret);
  const ok = await post(app, "/auth/login/totp", undefined,
    { challengeToken, code });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.ok(ok.json().accessToken);
  assert.equal(ok.json().user.platformRole, "admin");

  // Replay do MESMO código num desafio novo: recusado.
  const challenge2 = (await login(app, "admin@exemplo.com")).json();
  assert.equal((await post(app, "/auth/login/totp", undefined,
    { challengeToken: challenge2.challengeToken, code })).statusCode, 401);

  // Código de recuperação entra uma vez só.
  const recovery = recoveryCodes[0]!;
  const viaRecovery = await post(app, "/auth/login/totp", undefined,
    { challengeToken: challenge2.challengeToken, code: recovery });
  assert.equal(viaRecovery.statusCode, 200, viaRecovery.body);
  const challenge3 = (await login(app, "admin@exemplo.com")).json();
  assert.equal((await post(app, "/auth/login/totp", undefined,
    { challengeToken: challenge3.challengeToken, code: recovery }))
    .statusCode, 401);
  const status = await get(app, "/admin/totp", {
    authorization: `Bearer ${viaRecovery.json().accessToken}`,
  });
  assert.equal(status.json().enabled, true);
  assert.equal(status.json().recoveryCodesRemaining, 7);
});

test("TOTP: desativar e regenerar exigem senha + código", async () => {
  const { app } = setup();
  const admin = await register(app, "admin@exemplo.com");
  const { secret, recoveryCodes } = await enableTotp(app, admin.auth);
  // Entra com recuperação p/ ter sessão fresca.
  const challenge = (await login(app, "admin@exemplo.com")).json();
  const session = (await post(app, "/auth/login/totp", undefined, {
    challengeToken: challenge.challengeToken, code: recoveryCodes[0],
  })).json();
  const auth = { authorization: `Bearer ${session.accessToken}` };

  // Regenerar: senha errada e código errado falham; certo devolve 8.
  assert.equal((await post(app, "/admin/totp/recovery-codes", auth,
    { password: "errada", code: currentCode(secret) })).statusCode, 401);
  assert.equal((await post(app, "/admin/totp/recovery-codes", auth,
    { password: "senha-forte-123", code: "000000" })).statusCode, 401);
  const regen = await post(app, "/admin/totp/recovery-codes", auth,
    { password: "senha-forte-123", code: currentCode(secret) });
  assert.equal(regen.statusCode, 200, regen.body);
  assert.equal(regen.json().recoveryCodes.length, 8);

  // Desativar sem o segundo fator não vai.
  assert.equal((await post(app, "/admin/totp/disable", auth,
    { password: "senha-forte-123", code: "000000" })).statusCode, 401);
  const disabled = await post(app, "/admin/totp/disable", auth, {
    password: "senha-forte-123",
    code: regen.json().recoveryCodes[0],
  });
  assert.equal(disabled.statusCode, 200, disabled.body);
  // Login volta ao normal (só senha) e o status mostra desligado.
  const loginRes = await login(app, "admin@exemplo.com");
  assert.ok(loginRes.json().accessToken);
  const status = await get(app, "/admin/totp", {
    authorization: `Bearer ${loginRes.json().accessToken}`,
  });
  assert.equal(status.json().enabled, false);
});

test("retenção: poda ocupação/alertas/auditoria velhos, mantém novos", async () => {
  const { store, app } = setup();
  const admin = await register(app, "admin@exemplo.com");
  const comum = await register(app);
  const tenantId = admin.tenant.id as string;
  const old = new Date(Date.now() - 400 * 24 * 3600 * 1000);
  const recent = new Date();
  const occupancy = (createdAt: Date): OccupancyEvent => ({
    id: randomUUID(), tenantId, tableId: randomUUID(), zoneId: null,
    cameraId: null, people: 2, confidence: 0.9, source: "simulated",
    createdAt,
  });
  store.occupancyEvents.push(occupancy(old), occupancy(recent));
  const alert = (resolvedAt: Date | null): TenantAlert => ({
    id: randomUUID(), tenantId, type: "mesa_vaga", tableId: null,
    cameraId: null, ingredientId: null,
    status: resolvedAt ? "resolved" : "active", severity: "warning",
    message: "teste", createdAt: old, updatedAt: old, resolvedAt,
    acknowledgedBy: null, acknowledgedAt: null, silencedUntil: null,
  });
  store.alerts.push(alert(old), alert(recent), alert(null));
  store.auditLog.push(
    { tenantId, userId: null, action: "velha", metadata: {}, at: old },
    { tenantId, userId: null, action: "nova", metadata: {}, at: recent },
  );
  // Não-admin não roda a poda.
  assert.equal((await post(app, "/admin/retention/run", comum.auth, {}))
    .statusCode, 404);
  const res = await post(app, "/admin/retention/run", admin.auth, {});
  assert.equal(res.statusCode, 200, res.body);
  const pruned = res.json().pruned;
  assert.equal(pruned.occupancyEvents, 1);
  assert.equal(pruned.resolvedAlerts, 1);
  assert.equal(pruned.auditLog, 1);
  assert.equal(store.occupancyEvents.length, 1);
  assert.equal(store.alerts.length, 2); // resolvido novo + ativo velho
});

test("LGPD: exportar e anonimizar cliente de delivery (dono/gerente)", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const tenantId = owner.tenant.id as string;
  const now = new Date();
  const customer: Customer = {
    id: randomUUID(), tenantId, name: "Maria Cliente",
    phone: "11999998888",
    address: { street: "Rua A", number: "10", neighborhood: "Centro" },
    ordersCount: 0, totalSpentCents: 0, lastOrderAt: null,
    createdAt: now, updatedAt: now,
  };
  store.customers.push(customer);
  const order: Order = {
    id: randomUUID(), tenantId, type: "delivery", status: "closed",
    tableId: null, parentOrderId: null, participantName: null,
    customerName: "Maria Cliente", customerPhone: "11999998888",
    loyaltyAccountId: null, couponId: null, couponCode: null,
    couponDiscountCents: 0, loyaltyPointsRedeemed: 0,
    loyaltyDiscountCents: 0, loyaltyPointsEarned: 0,
    waiterId: null, cashSessionId: null,
    billRequestedAt: null, discountCents: 0, discountPercent: null,
    serviceFeePercent: 0, serviceFeeCents: 0, subtotalCents: 5000,
    totalCents: 5000, splitCount: 1, changeCents: 0, cancelReason: null,
    openedAt: now, closedAt: now, cancelledAt: null,
    createdAt: now, updatedAt: now,
  };
  store.orders.push(order);
  const delivery: DeliveryOrder = {
    id: randomUUID(), tenantId, orderId: order.id,
    channelId: randomUUID(), channelType: "proprio", externalId: null,
    customerId: customer.id, fulfillment: "delivery",
    address: { street: "Rua A", number: "10" }, neighborhood: "Centro",
    deliveryFeeCents: 500, channelFeePercent: 0,
    paymentChannel: "on_delivery", paymentMethod: "pix",
    status: "delivered", courierId: null, estimatedMinutes: 40,
    code: "OC-TESTE1", trackingTokenHash: null, sandbox: false,
    note: "tocar a campainha", cancelReason: null, receivedAt: now,
    acceptedAt: now, preparingAt: now, readyAt: now, dispatchedAt: now,
    deliveredAt: now, cancelledAt: null, createdAt: now, updatedAt: now,
  };
  store.deliveryOrders.push(delivery);

  const exported = await get(
    app, `/tenants/${tenantId}/customers/${customer.id}/export`,
    owner.auth);
  assert.equal(exported.statusCode, 200, exported.body);
  assert.equal(exported.json().customer.phone, "11999998888");
  assert.equal(exported.json().deliveryOrders.length, 1);
  assert.equal(exported.json().deliveryOrders[0].note,
    "tocar a campainha");

  const anonymized = await post(
    app, `/tenants/${tenantId}/customers/${customer.id}/anonymize`,
    owner.auth, {});
  assert.equal(anonymized.statusCode, 200, anonymized.body);
  const after = anonymized.json().customer;
  assert.equal(after.name, "Cliente anonimizado");
  assert.notEqual(after.phone, "11999998888");
  assert.deepEqual(after.address, {});
  // Snapshots limpos; histórico financeiro preservado.
  assert.deepEqual(store.deliveryOrders[0]!.address, {});
  assert.equal(store.deliveryOrders[0]!.note, "");
  assert.equal(store.deliveryOrders[0]!.neighborhood, null);
  assert.equal(store.orders[0]!.customerName, "Cliente anonimizado");
  assert.equal(store.orders[0]!.totalCents, 5000);
  // Cliente de outro tenant / inexistente: 404.
  assert.equal((await post(
    app, `/tenants/${tenantId}/customers/${randomUUID()}/anonymize`,
    owner.auth, {})).statusCode, 404);
});
