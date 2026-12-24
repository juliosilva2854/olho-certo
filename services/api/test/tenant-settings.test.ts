import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";

type App = ReturnType<typeof buildApp>;
type Auth = Record<string, string>;

function setup() {
  const store = new MemoryStore();
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
  });
  return { store, app };
}

let seq = 0;
async function register(app: App, tenantName = "Bar do Julio") {
  seq += 1;
  const email = `pessoa${seq}@exemplo.com`;
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName, name: `Pessoa ${seq}`,
      email, password: "senha-forte-123",
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  return {
    ...body, email,
    auth: { authorization: `Bearer ${body.accessToken}` } as Auth,
  };
}
type Person = Awaited<ReturnType<typeof register>>;

const get = (app: App, url: string, auth?: Auth) =>
  app.inject({ method: "GET", url, headers: auth });
const put = (app: App, url: string, auth: Auth, payload: object) =>
  app.inject({ method: "PUT", url, headers: auth, payload });

async function addMember(
  app: App, owner: Person, member: Person, role: string,
) {
  const res = await app.inject({
    method: "POST", url: `/tenants/${owner.tenant.id}/members`,
    headers: owner.auth, payload: { email: member.email, role },
  });
  assert.equal(res.statusCode, 201, res.body);
}

const DEFAULT_SETTINGS = {
  displayName: "Bar do Julio", logoUrl: null, accentColor: "verde",
  defaultTheme: "auto", density: "comfortable", serviceFeePercent: 10,
  qrMessage: null, showServiceFee: true, suggestedTipPercent: null,
  menuMode: "collective", pinAutoLockMinutes: 5,
  pizzaPricingMode: "highest",
  discountReasonThresholdPercent: 10,
  discountReasonThresholdCents: null,
};

test("settings: defaults sem linha (displayName = nome do tenant)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const res = await get(app, `/tenants/${owner.tenant.id}/settings`, owner.auth);
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json().settings, {
    tenantId: owner.tenant.id, ...DEFAULT_SETTINGS,
  });
});

test("settings: PUT parcial mescla, devolve completo e audita", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const url = `/tenants/${owner.tenant.id}/settings`;

  const first = await put(app, url, owner.auth, {
    accentColor: "terracota", serviceFeePercent: 10.5,
    qrMessage: "Peça pelo QR e relaxe :)",
  });
  assert.equal(first.statusCode, 200, first.body);
  assert.deepEqual(first.json().settings, {
    tenantId: owner.tenant.id, ...DEFAULT_SETTINGS,
    accentColor: "terracota", serviceFeePercent: 10.5,
    qrMessage: "Peça pelo QR e relaxe :)",
  });

  // Segundo PUT parcial não apaga o que o primeiro gravou.
  const second = await put(app, url, owner.auth, {
    displayName: "Bar do Julio — Centro",
    logoUrl: "https://exemplo.com/logo.png",
    defaultTheme: "dark", density: "compact",
    showServiceFee: false, suggestedTipPercent: 15,
  });
  assert.equal(second.statusCode, 200, second.body);
  const settings = second.json().settings;
  assert.equal(settings.accentColor, "terracota");
  assert.equal(settings.serviceFeePercent, 10.5);
  assert.equal(settings.displayName, "Bar do Julio — Centro");
  assert.equal(settings.logoUrl, "https://exemplo.com/logo.png");
  assert.equal(settings.defaultTheme, "dark");
  assert.equal(settings.density, "compact");
  assert.equal(settings.showServiceFee, false);
  assert.equal(settings.suggestedTipPercent, 15);

  const read = await get(app, url, owner.auth);
  assert.deepEqual(read.json().settings, settings);

  // null limpa: displayName volta p/ o nome do tenant.
  const cleared = await put(app, url, owner.auth, {
    displayName: null, logoUrl: null, qrMessage: null,
    suggestedTipPercent: null,
  });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(cleared.json().settings.displayName, "Bar do Julio");
  assert.equal(cleared.json().settings.logoUrl, null);
  assert.equal(cleared.json().settings.qrMessage, null);
  assert.equal(cleared.json().settings.suggestedTipPercent, null);
  assert.equal(cleared.json().settings.accentColor, "terracota");

  const audits = store.auditLog.filter(
    (a) => a.action === "tenant.settings_update");
  assert.equal(audits.length, 3);
  assert.equal(audits[0].tenantId, owner.tenant.id);
});

test("settings: waiter lê mas PUT é 403; manager pode PUT", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Outro Bar");
  const manager = await register(app, "Terceiro Bar");
  await addMember(app, owner, waiter, "waiter");
  await addMember(app, owner, manager, "manager");
  const url = `/tenants/${owner.tenant.id}/settings`;

  const read = await get(app, url, waiter.auth);
  assert.equal(read.statusCode, 200, read.body);

  const denied = await put(app, url, waiter.auth, { accentColor: "azul" });
  assert.equal(denied.statusCode, 403, denied.body);
  assert.equal(denied.json().error.code, "forbidden");

  const allowed = await put(app, url, manager.auth, { accentColor: "azul" });
  assert.equal(allowed.statusCode, 200, allowed.body);
  assert.equal(allowed.json().settings.accentColor, "azul");
});

test("settings: não-membro recebe 404 em GET e PUT (isolamento)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const outsider = await register(app, "Bar de Fora");
  const url = `/tenants/${owner.tenant.id}/settings`;

  assert.equal((await get(app, url, outsider.auth)).statusCode, 404);
  assert.equal(
    (await put(app, url, outsider.auth, { accentColor: "rosa" })).statusCode,
    404);
  // Sem token: 401.
  assert.equal((await get(app, url)).statusCode, 401);
  // Settings do outro tenant não vazam p/ este.
  await put(app, `/tenants/${outsider.tenant.id}/settings`,
    outsider.auth, { accentColor: "rosa", displayName: "Bar de Fora!" });
  const mine = await get(app, url, owner.auth);
  assert.equal(mine.json().settings.accentColor, "verde");
  assert.equal(mine.json().settings.displayName, "Bar do Julio");
});

test("settings: tenant suspenso segue a regra existente (403)", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  store.tenants.get(owner.tenant.id)!.status = "suspended";
  const url = `/tenants/${owner.tenant.id}/settings`;
  const read = await get(app, url, owner.auth);
  assert.equal(read.statusCode, 403, read.body);
  assert.equal(read.json().error.code, "TENANT_SUSPENDED");
  const write = await put(app, url, owner.auth, { accentColor: "azul" });
  assert.equal(write.statusCode, 403, write.body);
  assert.equal(write.json().error.code, "TENANT_SUSPENDED");
});

test("settings: validação estrita (accent, campo desconhecido, faixas)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const url = `/tenants/${owner.tenant.id}/settings`;
  const invalid: object[] = [
    { accentColor: "vermelho" },
    { campoDesconhecido: true },
    { tenantId: owner.tenant.id },
    { defaultTheme: "sepia" },
    { density: "spacious" },
    { serviceFeePercent: 31 },
    { serviceFeePercent: -1 },
    { suggestedTipPercent: 51 },
    { suggestedTipPercent: 10.5 },
    { displayName: "" },
    { displayName: "x".repeat(81) },
    { logoUrl: "ftp://exemplo.com/logo.png" },
    { logoUrl: "nao-e-url" },
    { logoUrl: `https://exemplo.com/${"a".repeat(500)}` },
    { qrMessage: "x".repeat(281) },
    { showServiceFee: "sim" },
  ];
  for (const payload of invalid) {
    const res = await put(app, url, owner.auth, payload);
    assert.equal(res.statusCode, 400, `${JSON.stringify(payload)}: ${res.body}`);
    assert.equal(res.json().error.code, "validation_error");
  }
  // Nada foi gravado pelas tentativas inválidas.
  const read = await get(app, url, owner.auth);
  assert.deepEqual(read.json().settings, {
    tenantId: owner.tenant.id, ...DEFAULT_SETTINGS,
  });
});

test("preferências: defaults, PUT parcial e isolamento por usuário", async () => {
  const { store, app } = setup();
  const ana = await register(app);
  const beto = await register(app, "Bar do Beto");

  const defaults = await get(app, "/me/preferences", ana.auth);
  assert.equal(defaults.statusCode, 200, defaults.body);
  assert.deepEqual(defaults.json().preferences, {
    theme: "auto", density: null, sidebarCollapsed: false,
  });

  const updated = await put(app, "/me/preferences", ana.auth, {
    theme: "dark", sidebarCollapsed: true,
  });
  assert.equal(updated.statusCode, 200, updated.body);
  assert.deepEqual(updated.json().preferences, {
    theme: "dark", density: null, sidebarCollapsed: true,
  });

  const again = await put(app, "/me/preferences", ana.auth, {
    density: "compact",
  });
  assert.deepEqual(again.json().preferences, {
    theme: "dark", density: "compact", sidebarCollapsed: true,
  });
  assert.deepEqual(
    (await get(app, "/me/preferences", ana.auth)).json().preferences,
    again.json().preferences);

  // density null limpa a preferência (volta a herdar do tenant).
  const cleared = await put(app, "/me/preferences", ana.auth, {
    density: null,
  });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.deepEqual(cleared.json().preferences, {
    theme: "dark", density: null, sidebarCollapsed: true,
  });

  // Outro usuário continua nos defaults.
  assert.deepEqual(
    (await get(app, "/me/preferences", beto.auth)).json().preferences,
    { theme: "auto", density: null, sidebarCollapsed: false });

  // Validação estrita + auth.
  for (const payload of [
    { theme: "sepia" }, { density: "spacious" },
    { sidebarCollapsed: "sim" }, { desconhecido: 1 },
  ]) {
    const res = await put(app, "/me/preferences", ana.auth, payload);
    assert.equal(res.statusCode, 400, `${JSON.stringify(payload)}: ${res.body}`);
  }
  assert.equal((await get(app, "/me/preferences")).statusCode, 401);

  const audits = store.auditLog.filter(
    (a) => a.action === "user.preferences_update");
  assert.equal(audits.length, 3);
});

test("menu público QR traz settings públicas (defaults e customizadas)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const tenantId = owner.tenant.id as string;

  const tableRes = await app.inject({
    method: "POST", url: `/tenants/${tenantId}/tables`,
    headers: owner.auth, payload: { label: "Mesa 1" },
  });
  assert.equal(tableRes.statusCode, 201, tableRes.body);
  const tableId = tableRes.json().table.id;
  const qrRes = await get(
    app, `/tenants/${tenantId}/tables/${tableId}/qr-token`, owner.auth);
  assert.equal(qrRes.statusCode, 200, qrRes.body);
  const token = qrRes.json().token as string;

  const before = await get(app, `/public/menu/${token}`);
  assert.equal(before.statusCode, 200, before.body);
  assert.deepEqual(before.json().settings, {
    displayName: "Bar do Julio", logoUrl: null, accentColor: "verde",
    qrMessage: null, showServiceFee: true, serviceFeePercent: 10,
    suggestedTipPercent: null, menuMode: "collective",
    pizzaPricingMode: "highest",
    loyalty: {
      enabled: true, pointsPerReal: 1, pointValueCents: 5,
      minRedeemPoints: 100, pointsExpiryDays: 180,
      allowCombineCouponPoints: true,
    },
  });
  assert.equal(before.json().tenant.name, "Bar do Julio");
  assert.equal(before.json().table.label, "Mesa 1");

  await put(app, `/tenants/${tenantId}/settings`, owner.auth, {
    displayName: "Julio's Bar", accentColor: "ambar",
    qrMessage: "Bem-vindo! Peça pelo QR.",
    showServiceFee: false, serviceFeePercent: 12.5,
    suggestedTipPercent: 10,
    logoUrl: "https://exemplo.com/logo.png", defaultTheme: "dark",
  });
  const after = await get(app, `/public/menu/${token}`);
  assert.equal(after.statusCode, 200, after.body);
  // Exatamente o subconjunto público — nada além disso vaza.
  assert.deepEqual(after.json().settings, {
    displayName: "Julio's Bar", logoUrl: "https://exemplo.com/logo.png",
    accentColor: "ambar", qrMessage: "Bem-vindo! Peça pelo QR.",
    showServiceFee: false, serviceFeePercent: 12.5,
    suggestedTipPercent: 10, menuMode: "collective",
    pizzaPricingMode: "highest",
    loyalty: {
      enabled: true, pointsPerReal: 1, pointValueCents: 5,
      minRedeemPoints: 100, pointsExpiryDays: 180,
      allowCombineCouponPoints: true,
    },
  });
});
