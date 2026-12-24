// Login com Google (OAuth code + PKCE, migration 0014) com mock
// injetável de token endpoint/JWKS: par RSA gerado no próprio
// teste, id_tokens assinados aqui, nenhuma rede. Cobre vínculo
// por sub/e-mail, convite, promoção de admin só com e-mail
// verificado, app=admin, ticket de uso único/expiração,
// needsTenant -> complete e TOTP depois do Google.
import assert from "node:assert/strict";
import {
  createHmac, generateKeyPairSync, sign as cryptoSign,
  type KeyObject,
} from "node:crypto";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MemoryStore } from "../src/memory-store.js";
import { base32Decode } from "../src/totp.js";

type App = ReturnType<typeof buildApp>;
type Auth = Record<string, string>;

const CLIENT_ID = "cliente-teste.apps.googleusercontent.com";
const KID = "chave-teste-1";

const keyPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const otherKeyPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicJwk = {
  ...keyPair.publicKey.export({ format: "jwk" }),
  kid: KID, alg: "RS256", use: "sig",
};

const b64url = (data: string) =>
  Buffer.from(data).toString("base64url");

function signIdToken(
  claims: Record<string, unknown>,
  key: KeyObject = keyPair.privateKey,
): string {
  const header = b64url(JSON.stringify(
    { alg: "RS256", typ: "JWT", kid: KID }));
  const payload = b64url(JSON.stringify(claims));
  const signature = cryptoSign(
    "RSA-SHA256", Buffer.from(`${header}.${payload}`), key,
  ).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

interface SetupOptions {
  google?: boolean;
  platformAdminEmails?: string[];
  nodeEnv?: string;
  corsOrigins?: string[];
  allowedReturnOrigins?: string[];
  now?: () => Date;
}

function setup(options: SetupOptions = {}) {
  const store = new MemoryStore();
  // Claims que o próximo callback vai receber (o nonce do start é
  // injetado pelo googleFlow, salvo override explícito no teste).
  const pending: {
    claims: Record<string, unknown>;
    signWith?: KeyObject;
    lastExchange: Record<string, unknown> | null;
  } = { claims: {}, lastExchange: null };
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    platformAdminEmails: options.platformAdminEmails,
    nodeEnv: options.nodeEnv,
    corsOrigins: options.corsOrigins ??
      ["http://localhost:5173", "https://app.exemplo.com"],
    now: options.now,
    googleAuth: options.google === false ? undefined : {
      clientId: CLIENT_ID,
      clientSecret: "segredo-google-de-teste",
      redirectUri: "http://localhost:3333/auth/google/callback",
      allowedReturnOrigins: options.allowedReturnOrigins,
    },
    googleAuthDeps: {
      exchangeCode: async (input) => {
        pending.lastExchange = { ...input };
        const now = Math.floor(Date.now() / 1000);
        return {
          idToken: signIdToken({
            iss: "https://accounts.google.com",
            aud: CLIENT_ID, exp: now + 3600, iat: now,
            sub: "google-sub-1", email: "pessoa@exemplo.com",
            email_verified: true, name: "Pessoa Google",
            ...pending.claims,
          }, pending.signWith),
        };
      },
      fetchJwks: async () => ({ keys: [publicJwk] }),
    },
  });
  return { store, app, pending };
}

/** start -> callback com as claims dadas; devolve o redirect final. */
async function googleFlow(
  ctx: ReturnType<typeof setup>,
  input: {
    app?: "web" | "admin";
    returnOrigin?: string;
    invite?: string;
    claims?: Record<string, unknown>;
    signWith?: KeyObject;
  } = {},
) {
  const returnOrigin = input.returnOrigin ?? "http://localhost:5173";
  const params = new URLSearchParams({
    app: input.app ?? "web", returnOrigin,
    ...(input.invite ? { invite: input.invite } : {}),
  });
  const start = await ctx.app.inject({
    method: "GET", url: `/auth/google/start?${params}`,
  });
  assert.equal(start.statusCode, 302, start.body);
  const authorize = new URL(start.headers.location as string);
  const state = authorize.searchParams.get("state")!;
  const nonce = authorize.searchParams.get("nonce")!;
  ctx.pending.claims = { nonce, ...(input.claims ?? {}) };
  ctx.pending.signWith = input.signWith;
  const callback = await ctx.app.inject({
    method: "GET",
    url: "/auth/google/callback?" + new URLSearchParams({
      code: "codigo-de-teste", state,
    }),
  });
  assert.equal(callback.statusCode, 302, callback.body);
  const location = new URL(callback.headers.location as string);
  return { start, authorize, callback, location };
}

const post = (app: App, url: string, payload: object, auth?: Auth) =>
  app.inject({ method: "POST", url, payload, headers: auth });
const get = (app: App, url: string, auth?: Auth) =>
  app.inject({ method: "GET", url, headers: auth });

async function exchange(app: App, ticket: string) {
  return post(app, "/auth/google/exchange", { ticket });
}

let seq = 0;
async function register(app: App, email?: string) {
  seq += 1;
  const finalEmail = email ?? `pessoa${seq}@exemplo.com`;
  const res = await post(app, "/auth/register", {
    tenantName: `Bar ${seq}`, name: `Pessoa ${seq}`,
    email: finalEmail, password: "senha-forte-123",
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  return {
    ...body, email: finalEmail,
    auth: { authorization: `Bearer ${body.accessToken}` } as Auth,
  };
}

test("config/start: enabled só configurado, PKCE S256 e returnOrigin validada", async () => {
  const semGoogle = setup({ google: false });
  assert.deepEqual(
    (await get(semGoogle.app, "/auth/google/config")).json(),
    { enabled: false });
  const startSem = await get(semGoogle.app,
    "/auth/google/start?app=web&returnOrigin=http://localhost:5173");
  assert.equal(startSem.statusCode, 503);
  assert.equal(startSem.json().error.code, "google_not_configured");
  await semGoogle.app.close();

  const ctx = setup();
  assert.deepEqual(
    (await get(ctx.app, "/auth/google/config")).json(),
    { enabled: true });
  const start = await get(ctx.app,
    "/auth/google/start?app=admin&returnOrigin=http://localhost:5174");
  assert.equal(start.statusCode, 302, start.body);
  const authorize = new URL(start.headers.location as string);
  assert.equal(authorize.origin + authorize.pathname,
    "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(authorize.searchParams.get("client_id"), CLIENT_ID);
  assert.equal(authorize.searchParams.get("redirect_uri"),
    "http://localhost:3333/auth/google/callback");
  assert.equal(authorize.searchParams.get("response_type"), "code");
  assert.equal(authorize.searchParams.get("scope"),
    "openid email profile");
  assert.equal(
    authorize.searchParams.get("code_challenge_method"), "S256");
  assert.ok(authorize.searchParams.get("code_challenge"));
  assert.ok(authorize.searchParams.get("state"));
  assert.ok(authorize.searchParams.get("nonce"));
  // State cifrado: o code_verifier não aparece na URL.
  assert.ok(!(start.headers.location as string)
    .includes("code_verifier"));

  // Dev: IP privado e *.local em qualquer porta valem; origem
  // pública fora da lista, caminho e app inválido não.
  for (const origin of ["http://192.168.0.10:5173",
                        "http://loja.local:5174",
                        "http://127.0.0.1:9999"]) {
    const res = await get(ctx.app,
      `/auth/google/start?app=web&returnOrigin=${encodeURIComponent(origin)}`);
    assert.equal(res.statusCode, 302, origin);
  }
  for (const [url, code] of [
    ["/auth/google/start?app=web&returnOrigin=https://evil.example.com",
     "google_invalid_return_origin"],
    ["/auth/google/start?app=web&returnOrigin=" +
     encodeURIComponent("http://localhost:5173/caminho"),
     "google_invalid_return_origin"],
    ["/auth/google/start?app=web", "google_invalid_return_origin"],
    ["/auth/google/start?app=outro&returnOrigin=http://localhost:5173",
     "google_invalid_app"],
  ] as const) {
    const res = await get(ctx.app, url);
    assert.equal(res.statusCode, 400, url);
    assert.equal(res.json().error.code, code, url);
    assert.equal(res.headers.location, undefined);
  }
  await ctx.app.close();

  // Produção: só CORS_ORIGINS + GOOGLE_ALLOWED_RETURN_ORIGINS.
  const prod = setup({
    nodeEnv: "production",
    corsOrigins: ["https://app.exemplo.com"],
    allowedReturnOrigins: ["https://admin.exemplo.com"],
  });
  for (const [origin, status] of [
    ["https://app.exemplo.com", 302],
    ["https://admin.exemplo.com", 302],
    ["http://localhost:5173", 400],
    ["http://192.168.0.10:5173", 400],
    ["https://evil.example.com", 400],
  ] as const) {
    const res = await get(prod.app,
      `/auth/google/start?app=web&returnOrigin=${encodeURIComponent(origin)}`);
    assert.equal(res.statusCode, status, origin);
  }
  await prod.app.close();
});

test("novo sem convite: needsTenant, exchange 409 sem consumir, complete cria conta+tenant", async () => {
  const ctx = setup();
  const { location } = await googleFlow(ctx);
  assert.equal(location.origin + location.pathname,
    "http://localhost:5173/auth/google");
  assert.equal(location.searchParams.get("needsTenant"), "1");
  const ticket = location.searchParams.get("ticket")!;
  assert.ok(ticket);
  // Nenhum usuário antes do complete.
  assert.equal(ctx.store.users.size, 0);
  // A troca do code mandou PKCE + client_secret ao token endpoint.
  assert.equal(ctx.pending.lastExchange?.clientId, CLIENT_ID);
  assert.ok(ctx.pending.lastExchange?.codeVerifier);

  const early = await exchange(ctx.app, ticket);
  assert.equal(early.statusCode, 409);
  assert.equal(early.json().error.code, "google_needs_tenant");

  const complete = await post(ctx.app, "/auth/google/complete",
    { ticket, tenantName: "Bar da Pessoa" });
  assert.equal(complete.statusCode, 201, complete.body);
  const body = complete.json();
  assert.equal(body.user.email, "pessoa@exemplo.com");
  assert.equal(body.user.platformRole, "none");
  assert.equal(body.tenant.name, "Bar da Pessoa");
  assert.equal(body.tenant.role, "owner");
  assert.equal(body.tenants.length, 1);
  assert.ok(body.accessToken && body.refreshToken);
  const stored = await ctx.store.findUserByEmail("pessoa@exemplo.com");
  assert.equal(stored?.googleSub, "google-sub-1");
  assert.ok(stored?.emailVerifiedAt instanceof Date);

  // Ticket de cadastro é uso único.
  assert.equal((await post(ctx.app, "/auth/google/complete",
    { ticket, tenantName: "Outro" })).statusCode, 401);
  assert.equal((await exchange(ctx.app, ticket)).statusCode, 401);

  // Conta só-Google não entra por senha (nenhuma senha vale).
  const senha = await post(ctx.app, "/auth/login", {
    email: "pessoa@exemplo.com", password: "senha-forte-123",
  });
  assert.equal(senha.statusCode, 401);
  await ctx.app.close();
});

test("existente: vínculo por e-mail verificado sem duplicar; depois vale o sub", async () => {
  const ctx = setup();
  const existing = await register(ctx.app, "dona@exemplo.com");
  const { location } = await googleFlow(ctx, {
    claims: { sub: "sub-dona", email: "dona@exemplo.com",
              name: "Dona Google" },
  });
  assert.equal(location.searchParams.get("needsTenant"), null);
  const res = await exchange(
    ctx.app, location.searchParams.get("ticket")!);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().user.id, existing.user.id);
  assert.equal(res.json().tenants.length, 1);
  assert.equal(ctx.store.users.size, 1);
  assert.equal(
    (await ctx.store.findUserById(existing.user.id))?.googleSub,
    "sub-dona");

  // E-mail mudou no Google, sub é o mesmo: entra na mesma conta.
  const again = await googleFlow(ctx, {
    claims: { sub: "sub-dona", email: "novo@exemplo.com" },
  });
  const res2 = await exchange(
    ctx.app, again.location.searchParams.get("ticket")!);
  assert.equal(res2.json().user.id, existing.user.id);
  assert.equal(res2.json().user.email, "dona@exemplo.com");
  await ctx.app.close();
});

test("conflito: e-mail vinculado a outro sub (e sub/e-mail de contas distintas)", async () => {
  const ctx = setup();
  await register(ctx.app, "a@exemplo.com");
  const link = await googleFlow(ctx, {
    claims: { sub: "sub-a", email: "a@exemplo.com" },
  });
  await exchange(ctx.app, link.location.searchParams.get("ticket")!);

  const conflict = await googleFlow(ctx, {
    claims: { sub: "sub-b", email: "a@exemplo.com" },
  });
  assert.equal(conflict.location.searchParams.get("error"),
    "google_account_conflict");
  assert.equal(conflict.location.searchParams.get("ticket"), null);

  // sub de uma conta + e-mail de outra também é conflito.
  await register(ctx.app, "b@exemplo.com");
  const cross = await googleFlow(ctx, {
    claims: { sub: "sub-a", email: "b@exemplo.com" },
  });
  assert.equal(cross.location.searchParams.get("error"),
    "google_account_conflict");
  await ctx.app.close();
});

test("id_token inválido: aud, expiração, assinatura, e-mail não verificado, nonce, iss", async () => {
  const ctx = setup();
  const now = Math.floor(Date.now() / 1000);
  const cases: Array<[Record<string, unknown>, string, KeyObject?]> = [
    [{ aud: "outro-cliente" }, "google_invalid_token"],
    [{ exp: now - 10 }, "google_invalid_token"],
    [{}, "google_invalid_token", otherKeyPair.privateKey],
    [{ email_verified: false }, "google_email_unverified"],
    [{ email_verified: "true" }, "google_email_unverified"],
    [{ nonce: "nonce-errado" }, "google_invalid_token"],
    [{ iss: "https://evil.example.com" }, "google_invalid_token"],
  ];
  for (const [claims, code, signWith] of cases) {
    const { location } = await googleFlow(ctx, { claims, signWith });
    assert.equal(location.searchParams.get("error"), code,
      JSON.stringify(claims));
    assert.equal(location.searchParams.get("ticket"), null);
  }
  assert.equal(ctx.store.users.size, 0);
  await ctx.app.close();
});

test("state adulterado/ausente: 400 JSON, nunca redirect aberto; cancelamento volta com erro", async () => {
  const ctx = setup();
  const start = await get(ctx.app,
    "/auth/google/start?app=web&returnOrigin=http://localhost:5173");
  const state = new URL(start.headers.location as string)
    .searchParams.get("state")!;
  const tampered = state.slice(0, -2) +
    (state.endsWith("aa") ? "bb" : "aa");
  for (const url of [
    `/auth/google/callback?code=x&state=${tampered}`,
    "/auth/google/callback?code=x",
    "/auth/google/callback?code=x&state=lixo",
  ]) {
    const res = await get(ctx.app, url);
    assert.equal(res.statusCode, 400, url);
    assert.equal(res.json().error.code, "google_state_invalid");
    assert.equal(res.headers.location, undefined);
  }
  const cancelled = await get(ctx.app,
    `/auth/google/callback?error=access_denied&state=${state}`);
  assert.equal(cancelled.statusCode, 302);
  const location = new URL(cancelled.headers.location as string);
  assert.equal(location.origin, "http://localhost:5173");
  assert.equal(location.searchParams.get("error"), "google_cancelled");
  await ctx.app.close();
});

test("convite: e-mail igual aceita sem pedir tenant; diferente é mismatch e não consome", async () => {
  const ctx = setup();
  const owner = await register(ctx.app, "dono@exemplo.com");
  const inviteRes = await post(ctx.app,
    `/tenants/${owner.tenant.id}/invites`,
    { email: "convidado@exemplo.com", role: "waiter" }, owner.auth);
  assert.equal(inviteRes.statusCode, 201, inviteRes.body);
  const inviteToken = inviteRes.json().token as string;

  const mismatch = await googleFlow(ctx, {
    invite: inviteToken,
    claims: { sub: "sub-outro", email: "outro@exemplo.com" },
  });
  assert.equal(mismatch.location.searchParams.get("error"),
    "google_invite_email_mismatch");
  assert.equal(ctx.store.users.size, 1); // só o dono

  const ok = await googleFlow(ctx, {
    invite: inviteToken,
    claims: { sub: "sub-convidado", email: "convidado@exemplo.com",
              name: "Convidado" },
  });
  assert.equal(ok.location.searchParams.get("needsTenant"), null);
  const res = await exchange(
    ctx.app, ok.location.searchParams.get("ticket")!);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().user.email, "convidado@exemplo.com");
  assert.deepEqual(
    res.json().tenants.map((t: { id: string; role: string }) =>
      [t.id, t.role]),
    [[owner.tenant.id, "waiter"]]);

  // Convite usado não aceita de novo.
  const reuse = await googleFlow(ctx, {
    invite: inviteToken,
    claims: { sub: "sub-convidado", email: "convidado@exemplo.com" },
  });
  assert.equal(reuse.location.searchParams.get("error"),
    "google_invite_invalid");
  await ctx.app.close();
});

test("admin: promoção só com Google verificado; senha não promove; app=admin recusa comum", async () => {
  const ctx = setup({ platformAdminEmails: ["chef@exemplo.com"] });
  const chef = await register(ctx.app, "chef@exemplo.com");
  assert.equal(chef.user.platformRole, "none");
  const loginSenha = await post(ctx.app, "/auth/login", {
    email: "chef@exemplo.com", password: "senha-forte-123",
  });
  assert.equal(loginSenha.json().user.platformRole, "none");
  assert.equal((await get(ctx.app, "/admin/overview",
    chef.auth)).statusCode, 404);

  // app=admin antes da promoção: e-mail da lista + verificado
  // promove e completa.
  const adminFlow = await googleFlow(ctx, {
    app: "admin", returnOrigin: "http://localhost:5174",
    claims: { sub: "sub-chef", email: "chef@exemplo.com" },
  });
  const adminRes = await exchange(
    ctx.app, adminFlow.location.searchParams.get("ticket")!);
  assert.equal(adminRes.statusCode, 200, adminRes.body);
  assert.equal(adminRes.json().user.platformRole, "admin");
  const stored = await ctx.store.findUserById(chef.user.id);
  assert.ok(stored?.emailVerifiedAt instanceof Date);
  const adminAuth = {
    authorization: `Bearer ${adminRes.json().accessToken}`,
  };
  assert.equal((await get(ctx.app, "/admin/overview",
    adminAuth)).statusCode, 200);

  // Comum no app=admin: recusado, sem sessão e sem criar conta.
  const comum = await googleFlow(ctx, {
    app: "admin", returnOrigin: "http://localhost:5174",
    claims: { sub: "sub-comum", email: "comum@exemplo.com" },
  });
  assert.equal(comum.location.searchParams.get("error"),
    "google_not_admin");
  assert.equal(comum.location.searchParams.get("ticket"), null);
  assert.equal(await ctx.store.findUserByEmail("comum@exemplo.com"),
    null);
  await ctx.app.close();

  // Novo admin (sem conta) no app=admin: nasce promovido, sem
  // precisar de tenant; no web depois, complete cria só o tenant.
  const novo = setup({ platformAdminEmails: ["novo@exemplo.com"] });
  const flow = await googleFlow(novo, {
    app: "admin", returnOrigin: "http://localhost:5174",
    claims: { sub: "sub-novo", email: "novo@exemplo.com" },
  });
  const res = await exchange(
    novo.app, flow.location.searchParams.get("ticket")!);
  assert.equal(res.json().user.platformRole, "admin");
  assert.deepEqual(res.json().tenants, []);
  const webFlow = await googleFlow(novo, {
    claims: { sub: "sub-novo", email: "novo@exemplo.com" },
  });
  assert.equal(webFlow.location.searchParams.get("needsTenant"), "1");
  const complete = await post(novo.app, "/auth/google/complete", {
    ticket: webFlow.location.searchParams.get("ticket"),
    tenantName: "Loja do Novo",
  });
  assert.equal(complete.statusCode, 201, complete.body);
  assert.equal(complete.json().user.id, res.json().user.id);
  assert.equal(complete.json().tenant.role, "owner");
  assert.equal(novo.store.users.size, 1);
  await novo.app.close();
});

test("ticket: reuso e expiração recusam; complete com ticket de sessão é 409", async () => {
  let clock = new Date();
  const ctx = setup({ now: () => clock });
  const existing = await register(ctx.app, "dona@exemplo.com");
  const flow = await googleFlow(ctx, {
    claims: { sub: "sub-dona", email: "dona@exemplo.com" },
  });
  const ticket = flow.location.searchParams.get("ticket")!;
  const wrongKind = await post(ctx.app, "/auth/google/complete",
    { ticket, tenantName: "Loja" });
  assert.equal(wrongKind.statusCode, 409);
  assert.equal(wrongKind.json().error.code,
    "google_ticket_not_pending");
  assert.equal((await exchange(ctx.app, ticket)).statusCode, 200);
  const reuse = await exchange(ctx.app, ticket);
  assert.equal(reuse.statusCode, 401);
  assert.equal(reuse.json().error.code, "google_ticket_invalid");
  assert.equal((await exchange(ctx.app, "ticket-lixo-123456"))
    .statusCode, 401);
  void existing;

  // Ticket novo, relógio avança além dos 2 minutos: expira.
  const flow2 = await googleFlow(ctx, {
    claims: { sub: "sub-dona", email: "dona@exemplo.com" },
  });
  clock = new Date(clock.getTime() + 2 * 60 * 1000 + 1000);
  const expired = await exchange(
    ctx.app, flow2.location.searchParams.get("ticket")!);
  assert.equal(expired.statusCode, 401);
  assert.equal(expired.json().error.code, "google_ticket_invalid");
  await ctx.app.close();
});

/** Código TOTP atual, calculado no teste. */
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

test("TOTP depois do Google: exchange devolve desafio no web e no admin", async () => {
  const ctx = setup({ platformAdminEmails: ["chef@exemplo.com"] });
  await register(ctx.app, "chef@exemplo.com");
  const promote = await googleFlow(ctx, {
    claims: { sub: "sub-chef", email: "chef@exemplo.com" },
  });
  const session = await exchange(
    ctx.app, promote.location.searchParams.get("ticket")!);
  const auth = {
    authorization: `Bearer ${session.json().accessToken}`,
  };
  const setupRes = await post(ctx.app, "/admin/totp/setup",
    { password: "senha-forte-123" }, auth);
  assert.equal(setupRes.statusCode, 200, setupRes.body);
  const confirm = await post(ctx.app, "/admin/totp/confirm",
    { code: currentCode(setupRes.json().secret) }, auth);
  assert.equal(confirm.statusCode, 200, confirm.body);
  const recoveryCodes = confirm.json().recoveryCodes as string[];

  for (const [index, appParam] of
       (["web", "admin"] as const).entries()) {
    const flow = await googleFlow(ctx, {
      app: appParam,
      returnOrigin: appParam === "admin"
        ? "http://localhost:5174" : "http://localhost:5173",
      claims: { sub: "sub-chef", email: "chef@exemplo.com" },
    });
    const res = await exchange(
      ctx.app, flow.location.searchParams.get("ticket")!);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().totpRequired, true, appParam);
    assert.equal(res.json().accessToken, undefined);
    const totpLogin = await post(ctx.app, "/auth/login/totp", {
      challengeToken: res.json().challengeToken,
      code: recoveryCodes[index],
    });
    assert.equal(totpLogin.statusCode, 200, totpLogin.body);
    assert.ok(totpLogin.json().accessToken);
    assert.equal(totpLogin.json().user.platformRole, "admin");
  }
  await ctx.app.close();
});

test("loadConfig: Google parcial é fail-fast; completo monta; nenhum desliga", () => {
  assert.equal(loadConfig({} as NodeJS.ProcessEnv).googleAuth,
    undefined);
  assert.throws(() => loadConfig({
    GOOGLE_CLIENT_ID: "id",
  } as NodeJS.ProcessEnv), /parcialmente configurado/);
  assert.throws(() => loadConfig({
    NODE_ENV: "production",
    JWT_SECRET: "x".repeat(40),
    GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "segredo",
  } as NodeJS.ProcessEnv), /GOOGLE_REDIRECT_URI/);
  assert.throws(() => loadConfig({
    GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "segredo",
    GOOGLE_REDIRECT_URI: "nao-e-url",
  } as NodeJS.ProcessEnv), /GOOGLE_REDIRECT_URI inválida/);
  assert.throws(() => loadConfig({
    GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "segredo",
    GOOGLE_REDIRECT_URI: "http://localhost:3333/auth/google/callback",
    GOOGLE_ALLOWED_RETURN_ORIGINS: "https://app.exemplo.com/caminho",
  } as NodeJS.ProcessEnv), /GOOGLE_ALLOWED_RETURN_ORIGINS inválida/);
  const ok = loadConfig({
    GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "segredo",
    GOOGLE_REDIRECT_URI: "http://localhost:3333/auth/google/callback",
    GOOGLE_ALLOWED_RETURN_ORIGINS:
      "https://admin.exemplo.com/, https://app.exemplo.com",
  } as NodeJS.ProcessEnv);
  assert.equal(ok.googleAuth?.clientId, "id");
  assert.deepEqual(ok.googleAuth?.allowedReturnOrigins,
    ["https://admin.exemplo.com", "https://app.exemplo.com"]);
});
