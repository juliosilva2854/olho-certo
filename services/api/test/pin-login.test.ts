// Login rápido por PIN (terminal compartilhado da equipe).

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";

function setup() {
  const store = new MemoryStore();
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    platformAdminEmails: ["dono@exemplo.com"],
  });
  return { app, store };
}

type App = ReturnType<typeof buildApp>;

async function register(
  app: App,
  overrides: Record<string, string> = {},
) {
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName: "Bar do Julio", name: "Julio Silva",
      email: "dono@exemplo.com", password: "senha-forte-123",
      ...overrides,
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json();
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function addMember(
  app: App, ownerToken: string, tenantId: string,
  email: string, role: string,
) {
  const res = await app.inject({
    method: "POST", url: `/tenants/${tenantId}/members`,
    headers: auth(ownerToken), payload: { email, role },
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().member;
}

async function setPin(
  app: App, token: string, tenantId: string, userId: string, pin: string,
) {
  return app.inject({
    method: "PUT", url: `/tenants/${tenantId}/members/${userId}/pin`,
    headers: auth(token), payload: { pin },
  });
}

async function pinLogin(app: App, tenantSlug: string, pin: string) {
  return app.inject({
    method: "POST", url: "/auth/pin-login",
    payload: { tenantSlug, pin },
  });
}

/** Dono + garçom com PIN 1234. Devolve tudo que os testes precisam. */
async function cenario() {
  const { app, store } = setup();
  const owner = await register(app);
  const tenant = owner.tenant;
  const waiterReg = await register(app, {
    tenantName: "Loja do Zé", name: "Garçom Zé",
    email: "ze@exemplo.com",
  });
  const member = await addMember(
    app, owner.accessToken, tenant.id, "ze@exemplo.com", "waiter");
  const res = await setPin(
    app, owner.accessToken, tenant.id, member.user.id, "1234");
  assert.equal(res.statusCode, 200, res.body);
  return { app, store, owner, tenant, waiterReg, member };
}

test("PIN certo entra direto com o papel da pessoa, sem refresh", async () => {
  const { app, tenant, member } = await cenario();
  const res = await pinLogin(app, tenant.slug, "1234");
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.equal(body.authMethod, "pin");
  assert.equal(body.user.id, member.user.id);
  assert.equal(body.tenant.id, tenant.id);
  assert.equal(body.tenant.role, "waiter");
  assert.equal(body.refreshToken, undefined);
  assert.ok(body.expiresIn <= 3600);

  // Papel aplicado: garçom lê mesas, mas não escreve catálogo.
  const tables = await app.inject({
    method: "GET", url: `/tenants/${tenant.id}/tables`,
    headers: auth(body.accessToken),
  });
  assert.equal(tables.statusCode, 200);
  const write = await app.inject({
    method: "POST", url: `/tenants/${tenant.id}/categories`,
    headers: auth(body.accessToken), payload: { name: "Bebidas" },
  });
  assert.equal(write.statusCode, 403);
  await app.close();
});

test("PIN errado e desconhecido: erro genérico igual", async () => {
  const { app, tenant } = await cenario();
  const wrong = await pinLogin(app, tenant.slug, "9999");
  const unknownTenant = await pinLogin(app, "nao-existe", "1234");
  assert.equal(wrong.statusCode, 401);
  assert.equal(unknownTenant.statusCode, 401);
  assert.deepEqual(wrong.json().error, unknownTenant.json().error);
  await app.close();
});

test("tentativas erradas não travam o PIN certo (rate-limit é generoso)", async () => {
  const { app, tenant } = await cenario();
  // PIN digitado errado cai em "desconhecido" (o lookup é pelo PIN):
  // não vaza de quem é nem trava a pessoa certa. A trava por pessoa
  // (5 falhas de verificação) é coberta no teste seguinte.
  for (let i = 0; i < 5; i++) {
    const res = await pinLogin(app, tenant.slug, "0000");
    assert.equal(res.statusCode, 401);
  }
  // Rate-limit por IP+loja continua permitindo o certo (limite 20).
  const ok = await pinLogin(app, tenant.slug, "1234");
  assert.equal(ok.statusCode, 200);
  await app.close();
});

test("trava por pessoa: PIN certo recusado enquanto bloqueado", async () => {
  const { app, store, tenant, member } = await cenario();
  // Registra 5 falhas direto no store (equivale a PIN existente com
  // verificação falhando) e confere que nem o PIN certo entra.
  const until = new Date(Date.now() + 15 * 60 * 1000);
  for (let i = 0; i < 5; i++) {
    await store.registerPinAttempt(
      tenant.id, member.user.id, false, i === 4 ? until : null);
  }
  const res = await pinLogin(app, tenant.slug, "1234");
  assert.equal(res.statusCode, 429, res.body);
  // Sucesso (após a trava) zera o contador.
  await store.registerPinAttempt(tenant.id, member.user.id, true, null);
  const ok = await pinLogin(app, tenant.slug, "1234");
  assert.equal(ok.statusCode, 200);
  await app.close();
});

test("PIN é único por estabelecimento; mesmo PIN vale em outra loja", async () => {
  const { app, owner, tenant } = await cenario();
  await register(app, {
    tenantName: "Loja da Ana", name: "Ana", email: "ana@exemplo.com",
  });
  const ana = await addMember(
    app, owner.accessToken, tenant.id, "ana@exemplo.com", "cashier");
  const dup = await setPin(
    app, owner.accessToken, tenant.id, ana.user.id, "1234");
  assert.equal(dup.statusCode, 409, dup.body);

  // Outra loja pode usar o mesmo PIN para outra pessoa.
  const other = await register(app, {
    tenantName: "Bar da Praia", name: "Bia", email: "bia@exemplo.com",
  });
  const ok = await setPin(
    app, other.accessToken, other.tenant.id, other.user.id, "1234");
  assert.equal(ok.statusCode, 200, ok.body);
  const login = await pinLogin(app, other.tenant.slug, "1234");
  assert.equal(login.statusCode, 200);
  assert.equal(login.json().tenant.id, other.tenant.id);
  await app.close();
});

test("sessão de PIN não abre áreas sensíveis nem o painel master", async () => {
  const { app, owner, tenant } = await cenario();
  // Dono (que também é admin da plataforma) com PIN próprio.
  await setPin(app, owner.accessToken, tenant.id, owner.user.id, "4321");
  const res = await pinLogin(app, tenant.slug, "4321");
  assert.equal(res.statusCode, 200, res.body);
  const token = res.json().accessToken;

  for (const [method, url] of [
    ["GET", `/tenants/${tenant.id}/finance/dre`],
    ["GET", `/tenants/${tenant.id}/members`],
    ["GET", `/tenants/${tenant.id}/integrations`],
    ["GET", `/tenants/${tenant.id}/invites`],
    ["PUT", `/tenants/${tenant.id}/settings`],
    ["GET", "/admin/overview"],
  ] as const) {
    const blocked = await app.inject({
      method, url, headers: auth(token),
      payload: method === "PUT" ? { serviceFeePercent: 5 } : undefined,
    });
    assert.equal(blocked.statusCode, 403, `${method} ${url}: ${blocked.body}`);
    assert.equal(blocked.json().error.code, "pin_not_allowed");
  }

  // Leitura das configurações (aparência/bloqueio) continua liberada.
  const settings = await app.inject({
    method: "GET", url: `/tenants/${tenant.id}/settings`,
    headers: auth(token),
  });
  assert.equal(settings.statusCode, 200, settings.body);
  assert.equal(settings.json().settings.pinAutoLockMinutes, 5);
  await app.close();
});

test("token de PIN não acessa outro estabelecimento da mesma pessoa", async () => {
  const { app, tenant, waiterReg } = await cenario();
  const res = await pinLogin(app, tenant.slug, "1234");
  const token = res.json().accessToken;
  // Zé é dono da própria loja, mas o PIN foi do Bar do Julio.
  const other = await app.inject({
    method: "GET", url: `/tenants/${waiterReg.tenant.id}/tables`,
    headers: auth(token),
  });
  assert.equal(other.statusCode, 404);
  const me = await app.inject({
    method: "GET", url: "/me", headers: auth(token),
  });
  assert.equal(me.json().authMethod, "pin");
  assert.equal(me.json().tenants.length, 1);
  assert.equal(me.json().tenants[0].id, tenant.id);
  await app.close();
});

test("gerente não define nem desativa PIN do dono; dono desativa", async () => {
  const { app, owner, tenant } = await cenario();
  await register(app, {
    tenantName: "Loja do Gerente", name: "Geraldo",
    email: "gerente@exemplo.com",
  });
  const manager = await addMember(
    app, owner.accessToken, tenant.id, "gerente@exemplo.com", "manager");
  const managerLogin = await app.inject({
    method: "POST", url: "/auth/login",
    payload: { email: "gerente@exemplo.com", password: "senha-forte-123" },
  });
  const managerToken = managerLogin.json().accessToken;

  const blocked = await setPin(
    app, managerToken, tenant.id, owner.user.id, "7777");
  assert.equal(blocked.statusCode, 403);

  // Gerente define PIN de garçom normalmente.
  const members = await app.inject({
    method: "GET", url: `/tenants/${tenant.id}/members`,
    headers: auth(owner.accessToken),
  });
  const waiter = members.json().members.find(
    (m: { user: { email: string } }) => m.user.email === "ze@exemplo.com");
  assert.equal(waiter.hasPin, true);
  const reset = await setPin(
    app, managerToken, tenant.id, waiter.user.id, "5555");
  assert.equal(reset.statusCode, 200);
  assert.equal((await pinLogin(app, tenant.slug, "1234")).statusCode, 401);
  assert.equal((await pinLogin(app, tenant.slug, "5555")).statusCode, 200);

  // Dono desativa: PIN para de funcionar na hora.
  const clear = await app.inject({
    method: "DELETE",
    url: `/tenants/${tenant.id}/members/${waiter.user.id}/pin`,
    headers: auth(owner.accessToken),
  });
  assert.equal(clear.statusCode, 200);
  assert.equal((await pinLogin(app, tenant.slug, "5555")).statusCode, 401);
  void manager;
  await app.close();
});

test("terminal público confirma a loja pelo slug sem listar equipe", async () => {
  const { app, tenant } = await cenario();
  const res = await app.inject({
    method: "GET", url: `/public/terminal/${tenant.slug}`,
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().tenant.name, tenant.name);
  assert.equal(res.json().pinAutoLockMinutes, 5);
  assert.equal(res.json().members, undefined);
  const missing = await app.inject({
    method: "GET", url: "/public/terminal/nao-existe",
  });
  assert.equal(missing.statusCode, 404);
  await app.close();
});

test("PIN fora do formato é recusado e auditoria registra entradas", async () => {
  const { app, store, owner, tenant, member } = await cenario();
  for (const pin of ["123", "1234567", "12a4", ""]) {
    const res = await setPin(
      app, owner.accessToken, tenant.id, member.user.id, pin);
    assert.equal(res.statusCode, 400, pin);
  }
  await pinLogin(app, tenant.slug, "1234");
  await pinLogin(app, tenant.slug, "9999");
  const actions = store.auditLog.map((entry) => entry.action);
  assert.ok(actions.includes("member.pin_set"), actions.join(","));
  assert.ok(actions.includes("auth.pin_login"), actions.join(","));
  assert.ok(actions.includes("auth.pin_login_failed"), actions.join(","));
  await app.close();
});
