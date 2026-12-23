import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";

function setup() {
  const store = new MemoryStore();
  const app = buildApp(store, { jwtSecret: "segredo-de-teste-com-32-caracteres!!" });
  return { store, app };
}

async function register(
  app: ReturnType<typeof buildApp>,
  overrides: Record<string, string> = {},
) {
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName: "Bar do Julio", name: "Julio Silva",
      email: "julio@exemplo.com", password: "senha-forte-123",
      ...overrides,
    },
  });
  return res;
}

test("healthcheck responde ok", async () => {
  const { app } = setup();
  const res = await app.inject({ method: "GET", url: "/health" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().status, "ok");
});

test("registro cria tenant + owner e login funciona", async () => {
  const { app } = setup();
  const res = await register(app);
  assert.equal(res.statusCode, 201);
  const body = res.json();
  assert.equal(body.tenant.role, "owner");
  assert.ok(body.accessToken && body.refreshToken);

  const me = await app.inject({
    method: "GET", url: "/me",
    headers: { authorization: `Bearer ${body.accessToken}` },
  });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().tenants.length, 1);
  assert.equal(me.json().tenants[0].role, "owner");

  const login = await app.inject({
    method: "POST", url: "/auth/login",
    payload: { email: "julio@exemplo.com", password: "senha-forte-123" },
  });
  assert.equal(login.statusCode, 200);
  assert.ok(login.json().accessToken);

  const wrong = await app.inject({
    method: "POST", url: "/auth/login",
    payload: { email: "julio@exemplo.com", password: "senha-errada" },
  });
  assert.equal(wrong.statusCode, 401);
  assert.equal(wrong.json().error.code, "unauthorized");

  const duplicate = await register(app);
  assert.equal(duplicate.statusCode, 409);
});

test("refresh rotaciona e reuso do antigo revoga a sessão", async () => {
  const { app } = setup();
  const { refreshToken: first } = (await register(app)).json();

  const rotated = await app.inject({
    method: "POST", url: "/auth/refresh", payload: { refreshToken: first },
  });
  assert.equal(rotated.statusCode, 200);
  const second = rotated.json().refreshToken;
  assert.notEqual(second, first);

  // Reuso do token antigo (já rotacionado) é recusado...
  const reuse = await app.inject({
    method: "POST", url: "/auth/refresh", payload: { refreshToken: first },
  });
  assert.equal(reuse.statusCode, 401);

  // ...e revoga também o token novo (possível roubo).
  const afterReuse = await app.inject({
    method: "POST", url: "/auth/refresh", payload: { refreshToken: second },
  });
  assert.equal(afterReuse.statusCode, 401);
});

test("logout revoga o refresh token", async () => {
  const { app } = setup();
  const { refreshToken } = (await register(app)).json();
  const out = await app.inject({
    method: "POST", url: "/auth/logout", payload: { refreshToken },
  });
  assert.equal(out.statusCode, 204);
  const refresh = await app.inject({
    method: "POST", url: "/auth/refresh", payload: { refreshToken },
  });
  assert.equal(refresh.statusCode, 401);
});

test("isolamento multi-tenant: membro de outro tenant não acessa", async () => {
  const { app } = setup();
  const a = (await register(app)).json();
  const b = (await register(app, {
    tenantName: "Restaurante da Ana", name: "Ana",
    email: "ana@exemplo.com",
  })).json();

  // Ana tenta listar membros do tenant do Julio: 404, sem vazar existência.
  const list = await app.inject({
    method: "GET", url: `/tenants/${a.tenant.id}/members`,
    headers: { authorization: `Bearer ${b.accessToken}` },
  });
  assert.equal(list.statusCode, 404);

  const add = await app.inject({
    method: "POST", url: `/tenants/${a.tenant.id}/members`,
    headers: { authorization: `Bearer ${b.accessToken}` },
    payload: { email: "ana@exemplo.com", role: "owner" },
  });
  assert.equal(add.statusCode, 404);

  // Cada um só enxerga o próprio estabelecimento.
  const tenantsB = await app.inject({
    method: "GET", url: "/tenants",
    headers: { authorization: `Bearer ${b.accessToken}` },
  });
  assert.deepEqual(
    tenantsB.json().tenants.map((t: { id: string }) => t.id), [b.tenant.id],
  );
});

test("autorização por papel e último owner protegido", async () => {
  const { app } = setup();
  const owner = (await register(app)).json();
  const waiter = (await register(app, {
    tenantName: "Outro Lugar", name: "Garçom Zé",
    email: "ze@exemplo.com",
  })).json();
  const auth = { authorization: `Bearer ${owner.accessToken}` };
  const membersUrl = `/tenants/${owner.tenant.id}/members`;

  // Owner adiciona garçom (conta já existente) com papel waiter.
  const added = await app.inject({
    method: "POST", url: membersUrl, headers: auth,
    payload: { email: "ze@exemplo.com", role: "waiter" },
  });
  assert.equal(added.statusCode, 201);
  assert.equal(added.json().member.role, "waiter");

  // Waiter enxerga a lista, mas não gerencia membros.
  const waiterAuth = { authorization: `Bearer ${waiter.accessToken}` };
  const list = await app.inject({
    method: "GET", url: membersUrl, headers: waiterAuth,
  });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().members.length, 2);

  const waiterAdd = await app.inject({
    method: "POST", url: membersUrl, headers: waiterAuth,
    payload: { email: "ana@exemplo.com", role: "waiter" },
  });
  assert.equal(waiterAdd.statusCode, 403);

  const waiterPatch = await app.inject({
    method: "PATCH", url: `${membersUrl}/${owner.user.id}`,
    headers: waiterAuth, payload: { role: "waiter" },
  });
  assert.equal(waiterPatch.statusCode, 403);

  // Último owner não pode ser rebaixado nem removido, nem por ele mesmo.
  const demote = await app.inject({
    method: "PATCH", url: `${membersUrl}/${owner.user.id}`,
    headers: auth, payload: { role: "manager" },
  });
  assert.equal(demote.statusCode, 409);

  const remove = await app.inject({
    method: "DELETE", url: `${membersUrl}/${owner.user.id}`, headers: auth,
  });
  assert.equal(remove.statusCode, 409);

  // Promovendo o garçom a owner, o rebaixamento do primeiro passa a valer.
  const promote = await app.inject({
    method: "PATCH", url: `${membersUrl}/${waiter.user.id}`,
    headers: auth, payload: { role: "owner" },
  });
  assert.equal(promote.statusCode, 200);
  const demoteNow = await app.inject({
    method: "PATCH", url: `${membersUrl}/${owner.user.id}`,
    headers: auth, payload: { role: "manager" },
  });
  assert.equal(demoteNow.statusCode, 200);
  assert.equal(demoteNow.json().member.role, "manager");
});

test("usuário logado cria outro estabelecimento e vira owner dele", async () => {
  const { app } = setup();
  const first = (await register(app)).json();
  const created = await app.inject({
    method: "POST", url: "/tenants",
    headers: { authorization: `Bearer ${first.accessToken}` },
    payload: { name: "Filial Centro" },
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().tenant.role, "owner");

  const me = await app.inject({
    method: "GET", url: "/me",
    headers: { authorization: `Bearer ${first.accessToken}` },
  });
  assert.equal(me.json().tenants.length, 2);
});

test("sem token ou com token inválido recebe 401; validação recebe 400", async () => {
  const { app } = setup();
  const noToken = await app.inject({ method: "GET", url: "/me" });
  assert.equal(noToken.statusCode, 401);
  const badToken = await app.inject({
    method: "GET", url: "/me",
    headers: { authorization: "Bearer token-invalido" },
  });
  assert.equal(badToken.statusCode, 401);
  const invalid = await app.inject({
    method: "POST", url: "/auth/register",
    payload: { tenantName: "X", name: "Y", email: "nao-e-email", password: "curta" },
  });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json().error.code, "validation_error");
});
