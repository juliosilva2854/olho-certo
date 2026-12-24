import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";

// Fase 5 (câmeras/edge/alertas): CRUD, pareamento do edge, ingestão
// isolada por tenant, motor de alertas com relógio injetado
// (app.evaluateAlerts(tenantId, now)), dedupe, ack/silêncio,
// simulador sandbox e eventos SSE novos. Varredura periódica fica
// desligada nos testes (alertScanSeconds ausente = 0).

type App = ReturnType<typeof buildApp>;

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
const del = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "DELETE", url, headers: auth });

const inMin = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000);

async function makeTable(app: App, owner: Person, label: string) {
  const res = await post(app, `/tenants/${owner.tenant.id}/tables`,
    owner.auth, { label });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().table;
}
async function makeCamera(
  app: App, owner: Person, name = "Câmera salão", extra: object = {},
) {
  const res = await post(app, `/tenants/${owner.tenant.id}/cameras`,
    owner.auth, { name, ...extra });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().camera;
}
async function simulatePeople(
  app: App, owner: Person, tableId: string, people: number,
) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/simulator/occupancy`, owner.auth,
    { tableId, people });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().occupancy;
}
async function listAlerts(
  app: App, owner: Person, status?: string,
): Promise<any[]> {
  const res = await get(app,
    `/tenants/${owner.tenant.id}/alerts${status ? `?status=${status}` : ""}`,
    owner.auth);
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}
const byType = (alerts: any[], type: string) =>
  alerts.filter((a) => a.type === type);

test("câmeras/zonas: CRUD, rtspUrl sem credencial, secretRef mascarado, papéis e isolamento", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const waiterPerson = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiterPerson, "waiter");
  const outsider = await register(app, "Outro Bar");
  const base = `/tenants/${owner.tenant.id}`;

  // rtspUrl sem credencial vira host/path; secretRef volta mascarado.
  const camera = await makeCamera(app, owner, "Câmera entrada", {
    rtspUrl: "rtsp://192.168.0.10:554/stream1",
    secretRef: "cofre://camera-entrada",
  });
  assert.equal(camera.tenantId, owner.tenant.id);
  assert.equal(camera.rtspHost, "192.168.0.10:554");
  assert.equal(camera.rtspPath, "/stream1");
  assert.equal(camera.secretRef, "***");
  assert.equal(camera.status, "unknown");
  assert.equal(camera.lastHeartbeatAt, null);
  assert.equal(camera.areaId, null);

  // Credencial embutida na URL: 400 orientando secretRef.
  const withCred = await post(app, `${base}/cameras`, owner.auth, {
    name: "Câmera ruim",
    rtspUrl: "rtsp://admin:senha123@192.168.0.11/stream1",
  });
  assert.equal(withCred.statusCode, 400, withCred.body);
  assert.match(withCred.json().error.message, /secretRef/);

  // rtspHost com credencial/caminho também é recusado.
  const badHost = await post(app, `${base}/cameras`, owner.auth, {
    name: "Câmera ruim 2", rtspHost: "admin@192.168.0.11",
  });
  assert.equal(badHost.statusCode, 400, badHost.body);

  // Área de outro tenant = 404.
  const otherArea = await post(
    app, `/tenants/${outsider.tenant.id}/areas`, outsider.auth,
    { name: "Salão" });
  const badArea = await post(app, `${base}/cameras`, owner.auth, {
    name: "Câmera área", areaId: otherArea.json().area.id,
  });
  assert.equal(badArea.statusCode, 404, badArea.body);

  // Papéis: waiter lê, não escreve; não-membro recebe 404.
  assert.equal((await get(app, `${base}/cameras`, waiterPerson.auth))
    .statusCode, 200);
  assert.equal((await post(app, `${base}/cameras`, waiterPerson.auth,
    { name: "X" })).statusCode, 403);
  assert.equal((await get(app, `${base}/cameras`, outsider.auth))
    .statusCode, 404);

  // PATCH + zona válida/inválida.
  const patched = await app.inject({
    method: "PATCH", url: `${base}/cameras/${camera.id}`,
    headers: owner.auth, payload: { name: "Câmera porta" },
  });
  assert.equal(patched.statusCode, 200, patched.body);
  assert.equal(patched.json().camera.name, "Câmera porta");

  const mesa = await makeTable(app, owner, "Mesa 1");
  const zoneRes = await post(app, `${base}/camera-zones`, owner.auth, {
    cameraId: camera.id, tableId: mesa.id,
    polygon: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 },
              { x: 0.5, y: 0.6 }, { x: 0.1, y: 0.6 }],
  });
  assert.equal(zoneRes.statusCode, 201, zoneRes.body);
  const zone = zoneRes.json().zone;
  assert.equal(zone.tenantId, owner.tenant.id);
  assert.equal(zone.polygon.length, 4);

  const badPolygon = await post(app, `${base}/camera-zones`, owner.auth, {
    cameraId: camera.id, tableId: mesa.id,
    polygon: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
  });
  assert.equal(badPolygon.statusCode, 400, badPolygon.body);
  const outOfRange = await post(app, `${base}/camera-zones`, owner.auth, {
    cameraId: camera.id, tableId: mesa.id,
    polygon: [{ x: 0, y: 0 }, { x: 1.2, y: 0 }, { x: 0, y: 1 }],
  });
  assert.equal(outOfRange.statusCode, 400, outOfRange.body);
  // Câmera de outro tenant na zona = 404.
  const otherCamera = await makeCamera(app, outsider, "Câmera alheia");
  const crossZone = await post(app, `${base}/camera-zones`, owner.auth, {
    cameraId: otherCamera.id, tableId: mesa.id,
    polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
  });
  assert.equal(crossZone.statusCode, 404, crossZone.body);

  assert.equal((await get(app, `${base}/camera-zones`, owner.auth))
    .json().zones.length, 1);
  assert.equal((await del(app, `${base}/camera-zones/${zone.id}`,
    owner.auth)).statusCode, 204);
  assert.equal((await del(app, `${base}/cameras/${camera.id}`,
    owner.auth)).statusCode, 204);
  assert.equal((await get(app, `${base}/cameras`, owner.auth))
    .json().cameras.length, 0);

  // Tenant suspenso segue a regra existente (403 TENANT_SUSPENDED).
  await store.updateTenantAdmin(owner.tenant.id, { status: "suspended" });
  const suspended = await get(app, `${base}/cameras`, owner.auth);
  assert.equal(suspended.statusCode, 403, suspended.body);
  assert.equal(suspended.json().error.code, "TENANT_SUSPENDED");
});

test("edge: pareamento mostra token uma vez, ingestão isolada, revogação e token inválido", async () => {
  const { store, app } = setup();
  const owner = await register(app);
  const other = await register(app, "Outro Bar");
  const waiterPerson = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiterPerson, "waiter");
  const base = `/tenants/${owner.tenant.id}`;

  // Waiter não pareia (403), mas lê a lista.
  assert.equal((await post(app, `${base}/edge-devices`,
    waiterPerson.auth, { name: "Mini-PC" })).statusCode, 403);

  const paired = await post(app, `${base}/edge-devices`, owner.auth,
    { name: "Mini-PC salão" });
  assert.equal(paired.statusCode, 201, paired.body);
  const { device, token } = paired.json();
  assert.equal(device.tenantId, owner.tenant.id);
  assert.equal(device.lastSeenAt, null);
  assert.equal(device.version, null);
  assert.equal(device.revokedAt, null);
  assert.ok(token.startsWith("oc_edge_"));
  // Token guardado só como hash: lista não expõe token nem hash.
  const listed = await get(app, `${base}/edge-devices`, waiterPerson.auth);
  assert.equal(listed.statusCode, 200, listed.body);
  assert.equal(listed.json().devices.length, 1);
  assert.ok(!("tokenHash" in listed.json().devices[0]));
  assert.ok(!JSON.stringify(listed.json()).includes(token));
  assert.ok(store.auditLog.some(
    (a) => a.action === "edge_device.pair"));

  const edge = { "x-edge-token": token };
  const mesa = await makeTable(app, owner, "Mesa 1");
  const camera = await makeCamera(app, owner);
  const zone = (await post(app, `${base}/camera-zones`, owner.auth, {
    cameraId: camera.id, tableId: mesa.id,
    polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
  })).json().zone;

  // Heartbeat atualiza lastSeen/version e status da câmera.
  const heartbeat = await app.inject({
    method: "POST", url: "/edge/heartbeat", headers: edge,
    payload: {
      version: "0.1.0",
      cameras: [{ cameraId: camera.id, status: "online" }],
    },
  });
  assert.equal(heartbeat.statusCode, 200, heartbeat.body);
  assert.equal(heartbeat.json().tenantId, owner.tenant.id);
  const devices = (await get(app, `${base}/edge-devices`, owner.auth))
    .json().devices;
  assert.equal(devices[0].version, "0.1.0");
  assert.ok(devices[0].lastSeenAt);
  const cameras = (await get(app, `${base}/cameras`, owner.auth))
    .json().cameras;
  assert.equal(cameras[0].status, "online");
  assert.ok(cameras[0].lastHeartbeatAt);

  // Ocupação via zona resolve a mesa; origem edge.
  const occ = await app.inject({
    method: "POST", url: "/edge/occupancy", headers: edge,
    payload: { zoneId: zone.id, people: 3, confidence: 0.9 },
  });
  assert.equal(occ.statusCode, 201, occ.body);
  assert.equal(occ.json().occupancy.tableId, mesa.id);
  assert.equal(occ.json().occupancy.zoneId, zone.id);
  assert.equal(occ.json().occupancy.source, "edge");
  const occupancy = await get(app, `${base}/occupancy`, owner.auth);
  assert.equal(occupancy.json().length, 1);
  assert.equal(occupancy.json()[0].people, 3);

  // Isolamento: token deste tenant não escreve no outro (404) e
  // nada vaza para a ocupação do outro tenant.
  const otherMesa = await makeTable(app, other, "Mesa alheia");
  const otherCamera = await makeCamera(app, other, "Câmera alheia");
  const otherZone = (await post(
    app, `/tenants/${other.tenant.id}/camera-zones`, other.auth, {
      cameraId: otherCamera.id, tableId: otherMesa.id,
      polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
    })).json().zone;
  for (const payload of [
    { zoneId: otherZone.id, people: 2 },
    { tableId: otherMesa.id, people: 2 },
  ]) {
    const res = await app.inject({
      method: "POST", url: "/edge/occupancy", headers: edge, payload,
    });
    assert.equal(res.statusCode, 404, res.body);
  }
  const crossStatus = await app.inject({
    method: "POST", url: "/edge/camera-status", headers: edge,
    payload: { cameraId: otherCamera.id, status: "offline" },
  });
  assert.equal(crossStatus.statusCode, 404, crossStatus.body);
  const crossHeartbeat = await app.inject({
    method: "POST", url: "/edge/heartbeat", headers: edge,
    payload: { cameras: [{ cameraId: otherCamera.id, status: "online" }] },
  });
  assert.equal(crossHeartbeat.statusCode, 404, crossHeartbeat.body);
  assert.equal((await get(app,
    `/tenants/${other.tenant.id}/occupancy`, other.auth)).json().length, 0);

  // Sem zona nem mesa = 400; token inválido/ausente = 401.
  assert.equal((await app.inject({
    method: "POST", url: "/edge/occupancy", headers: edge,
    payload: { people: 1 },
  })).statusCode, 400);
  assert.equal((await app.inject({
    method: "POST", url: "/edge/heartbeat",
    headers: { "x-edge-token": "oc_edge_token-errado" }, payload: {},
  })).statusCode, 401);
  assert.equal((await app.inject({
    method: "POST", url: "/edge/heartbeat", payload: {},
  })).statusCode, 401);

  // Revogar invalida o token na hora (e audita).
  assert.equal((await del(app, `${base}/edge-devices/${device.id}`,
    owner.auth)).statusCode, 204);
  assert.ok(store.auditLog.some(
    (a) => a.action === "edge_device.revoke"));
  assert.equal((await app.inject({
    method: "POST", url: "/edge/heartbeat", headers: edge, payload: {},
  })).statusCode, 401);
  const after = (await get(app, `${base}/edge-devices`, owner.auth))
    .json().devices;
  assert.ok(after[0].revokedAt);
});

test("regras: defaults dos 8 tipos, PUT parcial, validação do percentual e desligar resolve", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiterPerson = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiterPerson, "waiter");
  const base = `/tenants/${owner.tenant.id}`;

  const defaults = await get(app, `${base}/alert-rules`, owner.auth);
  assert.equal(defaults.statusCode, 200, defaults.body);
  assert.deepEqual(defaults.json(), [
    { type: "mesa_vaga", enabled: true, thresholdMinutes: 10, severity: "info" },
    { type: "esperando_atendimento", enabled: true, thresholdMinutes: 5, severity: "warning" },
    { type: "esperando_pedido", enabled: true, thresholdMinutes: 15, severity: "warning" },
    { type: "mesa_ociosa", enabled: true, thresholdMinutes: 30, severity: "info" },
    { type: "conta_pedida_sem_pagamento", enabled: true, thresholdMinutes: 5, severity: "warning" },
    { type: "camera_offline", enabled: true, thresholdMinutes: 3, severity: "critical" },
    { type: "salao_cheio", enabled: true, thresholdMinutes: 90, severity: "info" },
    { type: "estoque_baixo", enabled: true, thresholdMinutes: 0, severity: "warning" },
  ]);

  // Waiter lê, não altera.
  assert.equal((await app.inject({
    method: "PUT", url: `${base}/alert-rules`,
    headers: waiterPerson.auth,
    payload: { rules: [{ type: "mesa_vaga", thresholdMinutes: 1 }] },
  })).statusCode, 403);

  // salao_cheio: thresholdMinutes é percentual (1–100).
  const badPct = await app.inject({
    method: "PUT", url: `${base}/alert-rules`, headers: owner.auth,
    payload: { rules: [{ type: "salao_cheio", thresholdMinutes: 101 }] },
  });
  assert.equal(badPct.statusCode, 400, badPct.body);
  // Tipo duplicado no payload = 400.
  const dup = await app.inject({
    method: "PUT", url: `${base}/alert-rules`, headers: owner.auth,
    payload: { rules: [
      { type: "mesa_vaga", thresholdMinutes: 1 },
      { type: "mesa_vaga", thresholdMinutes: 2 },
    ] },
  });
  assert.equal(dup.statusCode, 400, dup.body);

  // Limiar 0: esperando_atendimento dispara já na ingestão simulada.
  const put = await app.inject({
    method: "PUT", url: `${base}/alert-rules`, headers: owner.auth,
    payload: { rules: [
      { type: "esperando_atendimento", thresholdMinutes: 0 },
    ] },
  });
  assert.equal(put.statusCode, 200, put.body);
  assert.equal(put.json().length, 8);
  assert.equal(put.json().find(
    (r: any) => r.type === "esperando_atendimento").thresholdMinutes, 0);
  // Os demais defaults continuam.
  assert.equal(put.json().find(
    (r: any) => r.type === "mesa_vaga").thresholdMinutes, 10);

  const mesa = await makeTable(app, owner, "Mesa 1");
  await makeTable(app, owner, "Mesa 2"); // salão não fica 100%
  await simulatePeople(app, owner, mesa.id, 2);
  let alerts = byType(await listAlerts(app, owner),
    "esperando_atendimento");
  assert.equal(alerts.length, 1);

  // Desligar a regra resolve o alerta aberto na avaliação do PUT.
  const off = await app.inject({
    method: "PUT", url: `${base}/alert-rules`, headers: owner.auth,
    payload: { rules: [
      { type: "esperando_atendimento", enabled: false },
    ] },
  });
  assert.equal(off.statusCode, 200, off.body);
  alerts = byType(await listAlerts(app, owner), "esperando_atendimento");
  assert.equal(alerts.length, 0);
  const resolved = byType(await listAlerts(app, owner, "resolved"),
    "esperando_atendimento");
  assert.equal(resolved.length, 1);
});

test("esperando_atendimento e mesa_vaga disparam/resolvem com relógio injetado (dedupe)", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const mesaA = await makeTable(app, owner, "Mesa A");
  const mesaB = await makeTable(app, owner, "Mesa B");

  // Gente sem comanda: antes do limiar nada, depois dispara.
  await simulatePeople(app, owner, mesaA.id, 2);
  await app.evaluateAlerts(owner.tenant.id, inMin(4));
  assert.equal(byType(await listAlerts(app, owner),
    "esperando_atendimento").length, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(6));
  let waiting = byType(await listAlerts(app, owner),
    "esperando_atendimento");
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].tableId, mesaA.id);
  assert.equal(waiting[0].severity, "warning");
  assert.equal(waiting[0].status, "active");
  // Dedupe: avaliar de novo não cria outro.
  await app.evaluateAlerts(owner.tenant.id, inMin(7));
  waiting = byType(await listAlerts(app, owner),
    "esperando_atendimento");
  assert.equal(waiting.length, 1);

  // Abrir comanda resolve por evento (hook), sem avaliar na mão.
  const order = await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: mesaA.id });
  assert.equal(order.statusCode, 201, order.body);
  assert.equal(byType(await listAlerts(app, owner),
    "esperando_atendimento").length, 0);

  // Mesa B com comanda aberta e ninguém: mesa_vaga após o limiar.
  const orderB = await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: mesaB.id });
  assert.equal(orderB.statusCode, 201, orderB.body);
  await simulatePeople(app, owner, mesaB.id, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(9));
  assert.equal(byType(await listAlerts(app, owner), "mesa_vaga").length, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(11));
  const vaga = byType(await listAlerts(app, owner), "mesa_vaga");
  assert.equal(vaga.length, 1);
  assert.equal(vaga[0].tableId, mesaB.id);
  assert.equal(vaga[0].severity, "info");
  // Gente volta: resolve sozinho.
  await simulatePeople(app, owner, mesaB.id, 2);
  await app.evaluateAlerts(owner.tenant.id, inMin(11));
  assert.equal(byType(await listAlerts(app, owner), "mesa_vaga").length, 0);
  assert.ok(byType(await listAlerts(app, owner, "resolved"), "mesa_vaga")
    .some((a) => a.id === vaga[0].id));
});

test("esperando_pedido: item na fila além do limiar dispara e resolve ao ficar pronto", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const product = (await post(app, `${base}/products`, owner.auth, {
    name: "Porção", priceCents: 5000, station: "kitchen",
  })).json().product;
  const mesa = await makeTable(app, owner, "Mesa 1");
  const order = (await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: mesa.id })).json().order;
  const item = (await post(app, `${base}/orders/${order.id}/items`,
    owner.auth, { productId: product.id, quantity: 1 })).json().item;

  await app.evaluateAlerts(owner.tenant.id, inMin(14));
  assert.equal(byType(await listAlerts(app, owner),
    "esperando_pedido").length, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(16));
  const alerts = byType(await listAlerts(app, owner), "esperando_pedido");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].tableId, mesa.id);

  // Preparando continua esperando; pronto resolve.
  await post(app, `${base}/kds/items/${item.id}/advance`, owner.auth);
  await app.evaluateAlerts(owner.tenant.id, inMin(17));
  assert.equal(byType(await listAlerts(app, owner),
    "esperando_pedido").length, 1);
  await post(app, `${base}/kds/items/${item.id}/advance`, owner.auth);
  await app.evaluateAlerts(owner.tenant.id, inMin(17));
  assert.equal(byType(await listAlerts(app, owner),
    "esperando_pedido").length, 0);
});

test("mesa_ociosa e conta_pedida_sem_pagamento disparam/resolvem", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const agua = (await post(app, `${base}/products`, owner.auth, {
    name: "Água", priceCents: 500, station: "none",
  })).json().product;
  const mesa = await makeTable(app, owner, "Mesa 1");
  await makeTable(app, owner, "Mesa 2");
  const order = (await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: mesa.id })).json().order;
  await post(app, `${base}/orders/${order.id}/items`, owner.auth,
    { productId: agua.id, quantity: 1 });
  await simulatePeople(app, owner, mesa.id, 2);

  await app.evaluateAlerts(owner.tenant.id, inMin(29));
  assert.equal(byType(await listAlerts(app, owner),
    "mesa_ociosa").length, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(31));
  assert.equal(byType(await listAlerts(app, owner),
    "mesa_ociosa").length, 1);
  // Mesa esvazia: mesa_ociosa resolve (mesa_vaga pode assumir).
  await simulatePeople(app, owner, mesa.id, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(31));
  assert.equal(byType(await listAlerts(app, owner),
    "mesa_ociosa").length, 0);

  // Conta pedida sem pagamento.
  await post(app, `${base}/orders/${order.id}/request-bill`, owner.auth);
  await app.evaluateAlerts(owner.tenant.id, inMin(4));
  assert.equal(byType(await listAlerts(app, owner),
    "conta_pedida_sem_pagamento").length, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(6));
  const bill = byType(await listAlerts(app, owner),
    "conta_pedida_sem_pagamento");
  assert.equal(bill.length, 1);
  assert.equal(bill[0].severity, "warning");
  // Cancelar a comanda resolve por evento.
  await post(app, `${base}/orders/${order.id}/cancel`, owner.auth,
    { reasonCode: "cliente_desistiu" });
  assert.equal(byType(await listAlerts(app, owner),
    "conta_pedida_sem_pagamento").length, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(6));
  assert.equal(byType(await listAlerts(app, owner),
    "conta_pedida_sem_pagamento").length, 0);
});

test("camera_offline (status e heartbeat velho) e salao_cheio percentual", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const camera = await makeCamera(app, owner);

  // Simulador marca offline: dispara após o limiar, critical.
  const sim = await post(app, `${base}/simulator/camera`, owner.auth,
    { cameraId: camera.id, status: "offline" });
  assert.equal(sim.statusCode, 200, sim.body);
  assert.equal(sim.json().camera.status, "offline");
  await app.evaluateAlerts(owner.tenant.id, inMin(2));
  assert.equal(byType(await listAlerts(app, owner),
    "camera_offline").length, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(4));
  let offline = byType(await listAlerts(app, owner), "camera_offline");
  assert.equal(offline.length, 1);
  assert.equal(offline[0].cameraId, camera.id);
  assert.equal(offline[0].tableId, null);
  assert.equal(offline[0].severity, "critical");

  // Volta online: resolve. Heartbeat envelhece: dispara de novo.
  await post(app, `${base}/simulator/camera`, owner.auth,
    { cameraId: camera.id, status: "online" });
  assert.equal(byType(await listAlerts(app, owner),
    "camera_offline").length, 0);
  await app.evaluateAlerts(owner.tenant.id, inMin(4));
  offline = byType(await listAlerts(app, owner), "camera_offline");
  assert.equal(offline.length, 1);

  // Salão cheio: 2/2 mesas com gente = 100% >= 90% dispara por
  // evento; 1/2 = 50% resolve.
  const mesa1 = await makeTable(app, owner, "Mesa 1");
  const mesa2 = await makeTable(app, owner, "Mesa 2");
  await simulatePeople(app, owner, mesa1.id, 2);
  assert.equal(byType(await listAlerts(app, owner),
    "salao_cheio").length, 0);
  await simulatePeople(app, owner, mesa2.id, 3);
  const full = byType(await listAlerts(app, owner), "salao_cheio");
  assert.equal(full.length, 1);
  assert.equal(full[0].tableId, null);
  assert.equal(full[0].cameraId, null);
  await simulatePeople(app, owner, mesa2.id, 0);
  assert.equal(byType(await listAlerts(app, owner),
    "salao_cheio").length, 0);
});

test("ack com silêncio expira e volta a active; ack sem prazo segura; resolve manual recria se persistir", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiterPerson = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiterPerson, "waiter");
  const base = `/tenants/${owner.tenant.id}`;
  const mesa = await makeTable(app, owner, "Mesa 1");
  await makeTable(app, owner, "Mesa 2");
  await simulatePeople(app, owner, mesa.id, 2);
  await app.evaluateAlerts(owner.tenant.id, inMin(6));
  const [alert] = byType(await listAlerts(app, owner),
    "esperando_atendimento");
  assert.ok(alert);

  // Ack é operacional: waiter pode reconhecer, com silêncio de 30min.
  const ack = await post(app, `${base}/alerts/${alert.id}/ack`,
    waiterPerson.auth, { silenceMinutes: 30 });
  assert.equal(ack.statusCode, 200, ack.body);
  assert.equal(ack.json().alert.status, "acknowledged");
  assert.equal(ack.json().alert.acknowledgedBy, waiterPerson.user.id);
  assert.ok(ack.json().alert.silencedUntil);

  // Dentro do silêncio: continua acknowledged, sem duplicar.
  await app.evaluateAlerts(owner.tenant.id, inMin(10));
  let current = byType(await listAlerts(app, owner),
    "esperando_atendimento");
  assert.equal(current.length, 1);
  assert.equal(current[0].id, alert.id);
  assert.equal(current[0].status, "acknowledged");

  // Silêncio expirado e condição persistindo: MESMO alerta volta
  // para active.
  await app.evaluateAlerts(owner.tenant.id, inMin(40));
  current = byType(await listAlerts(app, owner),
    "esperando_atendimento");
  assert.equal(current.length, 1);
  assert.equal(current[0].id, alert.id);
  assert.equal(current[0].status, "active");
  assert.equal(current[0].silencedUntil, null);

  // Ack sem prazo segura acknowledged enquanto a condição persistir.
  await post(app, `${base}/alerts/${alert.id}/ack`, owner.auth, {});
  await app.evaluateAlerts(owner.tenant.id, inMin(180));
  current = byType(await listAlerts(app, owner),
    "esperando_atendimento");
  assert.equal(current[0].status, "acknowledged");

  // Resolve manual: some da lista aberta; ack em resolvido = 409;
  // condição persistindo recria alerta NOVO na próxima avaliação.
  const resolved = await post(
    app, `${base}/alerts/${alert.id}/resolve`, owner.auth);
  assert.equal(resolved.statusCode, 200, resolved.body);
  assert.equal(resolved.json().alert.status, "resolved");
  assert.ok(resolved.json().alert.resolvedAt);
  assert.equal((await post(app, `${base}/alerts/${alert.id}/ack`,
    owner.auth, {})).statusCode, 409);
  // Resolve de novo é idempotente.
  assert.equal((await post(app, `${base}/alerts/${alert.id}/resolve`,
    owner.auth)).statusCode, 200);
  await app.evaluateAlerts(owner.tenant.id, inMin(180));
  current = byType(await listAlerts(app, owner),
    "esperando_atendimento");
  assert.equal(current.length, 1);
  assert.notEqual(current[0].id, alert.id);
  assert.equal(current[0].status, "active");

  // Filtro status=all traz abertos + resolvidos; inválido = 400.
  const all = await listAlerts(app, owner, "all");
  assert.ok(all.length >= 2);
  assert.equal((await get(app, `${base}/alerts?status=lixo`,
    owner.auth)).statusCode, 400);
});

test("simulador: só owner/manager, origem simulated marcada, ocupação mais recente por mesa", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiterPerson = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiterPerson, "waiter");
  const base = `/tenants/${owner.tenant.id}`;
  const mesa = await makeTable(app, owner, "Mesa 1");
  const camera = await makeCamera(app, owner);

  assert.equal((await post(app, `${base}/simulator/occupancy`,
    waiterPerson.auth, { tableId: mesa.id, people: 2 })).statusCode, 403);
  assert.equal((await post(app, `${base}/simulator/camera`,
    waiterPerson.auth,
    { cameraId: camera.id, status: "offline" })).statusCode, 403);

  const occ = await simulatePeople(app, owner, mesa.id, 4);
  assert.equal(occ.source, "simulated");
  assert.equal(occ.zoneId, null);
  await simulatePeople(app, owner, mesa.id, 1);
  const occupancy = await get(app, `${base}/occupancy`, owner.auth);
  assert.equal(occupancy.json().length, 1);
  assert.equal(occupancy.json()[0].people, 1);
  assert.equal(occupancy.json()[0].source, "simulated");
});

test("SSE: occupancy.updated, alert.created e camera.updated chegam no stream", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const mesa = await makeTable(app, owner, "Mesa 1");
  const camera = await makeCamera(app, owner);
  const ticket = (await post(app, `${base}/events/ticket`, owner.auth))
    .json().ticket;

  const address = await app.listen({ port: 0, host: "127.0.0.1" });
  const controller = new AbortController();
  try {
    const res = await fetch(`${address}${base}/events?ticket=${ticket}`, {
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let received = "";
    const wanted = ["occupancy.updated", "alert.created", "camera.updated"];
    const reading = (async () => {
      while (!wanted.every((w) => received.includes(`event: ${w}`))) {
        const { done, value } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
      }
    })();
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Mesa única com gente = salão 100% -> alert.created por evento.
    await simulatePeople(app, owner, mesa.id, 2);
    await post(app, `${base}/simulator/camera`, owner.auth,
      { cameraId: camera.id, status: "offline" });
    await Promise.race([
      reading,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(
          `sem eventos; recebido: ${received}`)), 3000)),
    ]);
    for (const w of wanted)
      assert.match(received, new RegExp(`event: ${w.replace(".", "\\.")}`));
  } finally {
    controller.abort();
    await app.close();
  }
});
