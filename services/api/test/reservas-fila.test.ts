// Reservas e fila de espera (0017): configuração e papéis,
// disponibilidade real por capacidade/janela, antecedência, fluxo
// reservar -> confirmar -> sentar -> comanda, fila posição/chamar/
// sentar, no-show com tolerância, lembrete simulado registrado,
// sugestão mesa_vaga -> chamar próximo, isolamento e público sem
// enumeração. Relógio injetado: 2026-12-24T15:00Z = 12:00 em
// America/Sao_Paulo (UTC-3).
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";

type App = ReturnType<typeof buildApp>;

function setup(start = "2026-12-24T15:00:00.000Z") {
  const store = new MemoryStore();
  let clock = new Date(start);
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    now: () => new Date(clock),
  });
  return {
    store, app,
    setClock: (iso: string) => { clock = new Date(iso); },
    advanceMinutes: (min: number) => {
      clock = new Date(clock.getTime() + min * 60_000);
    },
  };
}

let seq = 0;
async function register(app: App, tenantName = "Bar das Reservas") {
  seq += 1;
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName, name: `Pessoa ${seq}`,
      email: `reservas${seq}@exemplo.com`, password: "senha-forte-123",
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  return {
    ...body,
    auth: { authorization: `Bearer ${body.accessToken}` },
    email: `reservas${seq}@exemplo.com`,
  };
}
type Person = Awaited<ReturnType<typeof register>>;
type Auth = Record<string, string>;

const post = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "POST", url, headers: auth, payload });
const get = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "GET", url, headers: auth });
const put = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "PUT", url, headers: auth, payload });
const patch = (app: App, url: string, auth: Auth, payload?: object) =>
  app.inject({ method: "PATCH", url, headers: auth, payload });
const pub = (app: App, url: string) => app.inject({ method: "GET", url });
const pubPost = (app: App, url: string, payload?: object) =>
  app.inject({ method: "POST", url, payload });

async function addMember(
  app: App, owner: Person, member: Person, role: string,
) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/members`, owner.auth,
    { email: member.email, role });
  assert.equal(res.statusCode, 201, res.body);
}
async function makeTable(app: App, owner: Person, label: string) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/tables`, owner.auth, { label });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().table;
}
async function publicToken(app: App, owner: Person): Promise<string> {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/reservations/public-token`,
    owner.auth, {});
  assert.equal(res.statusCode, 200, res.body);
  return res.json().token;
}
async function setConfig(
  app: App, owner: Person, payload: object,
) {
  const res = await put(
    app, `/tenants/${owner.tenant.id}/reservations/config`,
    owner.auth, payload);
  assert.equal(res.statusCode, 200, res.body);
  return res.json().config;
}
/** 19:00 em São Paulo = 22:00Z. */
const at19 = (date = "2026-12-24") => `${date}T22:00:00.000Z`;

test("reservas: config com defaults, papéis (cozinha fora) e validação", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Bar do Garçom");
  const kitchen = await register(app, "Bar da Cozinha");
  const manager = await register(app, "Bar do Gerente");
  await addMember(app, owner, waiter, "waiter");
  await addMember(app, owner, kitchen, "kitchen");
  await addMember(app, owner, manager, "manager");
  const base = `/tenants/${owner.tenant.id}`;

  const res = await get(app, `${base}/reservations/config`, owner.auth);
  assert.equal(res.statusCode, 200, res.body);
  const config = res.json().config;
  assert.equal(config.reservationsEnabled, true);
  assert.equal(config.waitlistEnabled, true);
  assert.equal(config.capacityPeople, 40);
  assert.equal(config.timezone, "America/Sao_Paulo");
  assert.equal(config.hasPublicToken, false);
  assert.equal("publicTokenHash" in config, false);

  // Garçom lê e opera; configurar é dono/gerente.
  assert.equal(
    (await get(app, `${base}/reservations/config`, waiter.auth))
      .statusCode, 200);
  assert.equal(
    (await put(app, `${base}/reservations/config`, waiter.auth,
      { capacityPeople: 10 })).statusCode, 403);
  assert.equal(
    (await put(app, `${base}/reservations/config`, manager.auth,
      { capacityPeople: 30 })).statusCode, 200);

  // Cozinha sem acesso a reservas/fila/config.
  for (const url of [
    `${base}/reservations/config`, `${base}/reservations`,
    `${base}/waitlist`,
  ]) {
    assert.equal((await get(app, url, kitchen.auth)).statusCode, 403, url);
  }
  assert.equal(
    (await post(app, `${base}/waitlist`, kitchen.auth,
      { name: "X", partySize: 2 })).statusCode, 403);

  // Validação cruzada e campo desconhecido.
  assert.equal(
    (await put(app, `${base}/reservations/config`, owner.auth,
      { opensAt: "23:00", closesAt: "10:00" })).statusCode, 400);
  assert.equal(
    (await put(app, `${base}/reservations/config`, owner.auth,
      { maxPartySize: 99 })).statusCode, 400); // > capacidade 30
  assert.equal(
    (await put(app, `${base}/reservations/config`, owner.auth,
      { campoInventado: true })).statusCode, 400);
  assert.equal(
    (await put(app, `${base}/reservations/config`, owner.auth,
      { timezone: "Fuso/Invalido" })).statusCode, 400);

  // Token público: só gerente gira; GET nunca devolve o token.
  assert.equal(
    (await post(app, `${base}/reservations/public-token`,
      waiter.auth, {})).statusCode, 403);
  const token = await publicToken(app, owner);
  assert.ok(token.length >= 20);
  const tokenState = await get(
    app, `${base}/reservations/public-token`, owner.auth);
  assert.deepEqual(tokenState.json(), { exists: true });
  const after = await get(app, `${base}/reservations/config`, owner.auth);
  assert.equal(after.json().config.hasPublicToken, true);
});

test("público: disponibilidade real, reservar, acompanhar e cancelar sem enumerar", async () => {
  const { app } = setup();
  const owner = await register(app);
  const other = await register(app, "Outro Bar");
  const token = await publicToken(app, owner);
  const otherToken = await publicToken(app, other);

  const info = await pub(app, `/public/reservations/${token}`);
  assert.equal(info.statusCode, 200, info.body);
  assert.equal(info.json().config.reservationsEnabled, true);
  assert.equal(info.json().waitlist.waitingCount, 0);
  assert.equal(
    (await pub(app, "/public/reservations/token-invalido-123456"))
      .statusCode, 404);

  const avail = await pub(app,
    `/public/reservations/${token}/availability` +
    "?date=2026-12-24&partySize=4");
  assert.equal(avail.statusCode, 200, avail.body);
  const slots = avail.json().slots;
  const slot19 = slots.find((s: any) => s.time === "19:00");
  assert.equal(slot19.available, true);
  assert.equal(slot19.remainingPeople, 40);
  assert.equal(slot19.startsAt, at19());
  // 12:30 está dentro da antecedência mínima de 60 min (agora 12:00).
  const slot1230 = slots.find((s: any) => s.time === "12:30");
  assert.equal(slot1230.available, false);
  assert.equal(slot1230.reason, "min_advance");

  const created = await pubPost(
    app, `/public/reservations/${token}/reservations`, {
      name: "Ana Cliente", phone: "(11) 98765-4321", partySize: 4,
      reservedAt: at19(), notes: "Perto da janela",
    });
  assert.equal(created.statusCode, 201, created.body);
  const { reservation, trackingToken } = created.json();
  assert.equal(reservation.status, "confirmada"); // autoConfirm
  assert.match(reservation.code, /^R-/);
  assert.equal(reservation.phone, "11987654321");
  assert.equal(reservation.reminder.status, "scheduled");
  assert.equal(reservation.reminder.simulated, true);

  // Capacidade da janela cai de verdade.
  const avail2 = await pub(app,
    `/public/reservations/${token}/availability` +
    "?date=2026-12-24&partySize=4");
  assert.equal(
    avail2.json().slots.find((s: any) => s.time === "19:00")
      .remainingPeople, 36);

  // Acompanhamento só com o tracking token certo, no tenant certo.
  const tracked = await pub(app,
    `/public/reservations/${token}/reservations/${trackingToken}`);
  assert.equal(tracked.statusCode, 200, tracked.body);
  assert.equal(tracked.json().reservation.code, reservation.code);
  assert.equal((await pub(app,
    `/public/reservations/${token}/reservations/${"x".repeat(32)}`))
    .statusCode, 404);
  assert.equal((await pub(app,
    `/public/reservations/${otherToken}/reservations/${trackingToken}`))
    .statusCode, 404);
  // Código curto sozinho não abre nada.
  assert.equal((await pub(app,
    `/public/reservations/${token}/reservations/${reservation.code}`))
    .statusCode, 404);

  // Cancelar pelo link libera a capacidade; repetir é idempotente.
  const cancelled = await pubPost(app,
    `/public/reservations/${token}/reservations/${trackingToken}/cancel`,
    {});
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(cancelled.json().reservation.status, "cancelada");
  const again = await pubPost(app,
    `/public/reservations/${token}/reservations/${trackingToken}/cancel`,
    {});
  assert.equal(again.statusCode, 200, again.body);
  const avail3 = await pub(app,
    `/public/reservations/${token}/availability` +
    "?date=2026-12-24&partySize=4");
  assert.equal(
    avail3.json().slots.find((s: any) => s.time === "19:00")
      .remainingPeople, 40);
});

test("capacidade: conflito na janela, janela seguinte livre, override só gerente", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Bar do Garçom");
  await addMember(app, owner, waiter, "waiter");
  const base = `/tenants/${owner.tenant.id}`;
  await setConfig(app, owner, { capacityPeople: 6, maxPartySize: 6 });
  const token = await publicToken(app, owner);
  const book = (phone: string, partySize: number, reservedAt = at19()) =>
    pubPost(app, `/public/reservations/${token}/reservations`, {
      name: "Cliente", phone, partySize, reservedAt,
    });

  assert.equal((await book("11911110001", 4)).statusCode, 201);
  const conflictRes = await book("11911110002", 4);
  assert.equal(conflictRes.statusCode, 409, conflictRes.body);
  assert.equal(conflictRes.json().error.details.remainingPeople, 2);
  assert.equal((await book("11911110003", 2)).statusCode, 201);
  assert.equal((await book("11911110004", 1)).statusCode, 409);
  // Duplicidade: mesmo telefone, mesmo horário.
  assert.equal((await book("11911110001", 1)).statusCode, 409);
  // 21:00 = fim da janela de 120 min das 19:00: livre.
  assert.equal(
    (await book("11911110005", 6, "2026-12-25T00:00:00.000Z"))
      .statusCode, 201);

  // Equipe também respeita; furar é só gerente/dono.
  const staffBook = (auth: Auth, overrideCapacity: boolean) =>
    post(app, `${base}/reservations`, auth, {
      name: "Telefone", phone: "11911110009", partySize: 2,
      reservedAt: at19(), overrideCapacity,
    });
  assert.equal((await staffBook(owner.auth, false)).statusCode, 409);
  assert.equal((await staffBook(waiter.auth, true)).statusCode, 403);
  assert.equal((await staffBook(owner.auth, true)).statusCode, 201);
});

test("antecedência, horário, grupo e telefone validados no link público", async () => {
  const { app } = setup();
  const owner = await register(app);
  const token = await publicToken(app, owner);
  const book = (payload: object) => pubPost(
    app, `/public/reservations/${token}/reservations`, payload);
  const basePayload = {
    name: "Cliente", phone: "11922220001", partySize: 2,
  };
  // Passado (11:00 SP) e dentro da antecedência mínima (12:30 SP).
  assert.equal((await book({
    ...basePayload, reservedAt: "2026-12-24T14:00:00.000Z",
  })).statusCode, 400);
  assert.equal((await book({
    ...basePayload, reservedAt: "2026-12-24T15:30:00.000Z",
  })).statusCode, 400);
  // Além de 30 dias.
  assert.equal((await book({
    ...basePayload, reservedAt: "2027-02-01T22:00:00.000Z",
  })).statusCode, 400);
  // Fora do horário (09:00 SP, abre 10:00) em dia válido.
  assert.equal((await book({
    ...basePayload, reservedAt: "2026-12-26T12:00:00.000Z",
  })).statusCode, 400);
  // Fora da grade de 30 min (19:15 SP).
  assert.equal((await book({
    ...basePayload, reservedAt: "2026-12-24T22:15:00.000Z",
  })).statusCode, 400);
  // Grupo acima do máximo (12) e telefone inválido.
  assert.equal((await book({
    ...basePayload, partySize: 13, reservedAt: at19(),
  })).statusCode, 400);
  assert.equal((await book({
    ...basePayload, phone: "123", reservedAt: at19(),
  })).statusCode, 400);
  // Disponibilidade fora da antecedência: sem slots, sem erro.
  const far = await pub(app,
    `/public/reservations/${token}/availability?date=2027-03-01`);
  assert.equal(far.statusCode, 200, far.body);
  assert.deepEqual(far.json().slots, []);
  assert.equal(far.json().withinAdvance, false);

  // Reservas desligadas: link recusa, equipe continua anotando.
  await setConfig(app, owner, { reservationsEnabled: false });
  assert.equal((await book({
    ...basePayload, reservedAt: at19(),
  })).statusCode, 409);
  const staff = await post(
    app, `/tenants/${owner.tenant.id}/reservations`, owner.auth, {
      name: "Balcão", phone: "11922220002", partySize: 2,
      reservedAt: at19(),
    });
  assert.equal(staff.statusCode, 201, staff.body);
});

test("fluxo: pendente -> confirmar -> sentar abre comanda na mesa", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  await setConfig(app, owner, { autoConfirm: false });
  const token = await publicToken(app, owner);
  const table = await makeTable(app, owner, "Mesa 7");
  const otherTable = await makeTable(app, owner, "Mesa 8");

  const created = await pubPost(
    app, `/public/reservations/${token}/reservations`, {
      name: "Bruno", phone: "11933330001", partySize: 3,
      reservedAt: at19(),
    });
  assert.equal(created.statusCode, 201, created.body);
  const reservation = created.json().reservation;
  assert.equal(reservation.status, "pendente");

  // Agenda do dia enxerga; outro tenant não.
  const agenda = await get(
    app, `${base}/reservations?date=2026-12-24`, owner.auth);
  assert.equal(agenda.statusCode, 200, agenda.body);
  assert.equal(agenda.json().reservations.length, 1);
  const outsider = await register(app, "Outro Bar");
  assert.equal((await get(app,
    `/tenants/${outsider.tenant.id}/reservations/${reservation.id}`,
    outsider.auth)).statusCode, 404);
  assert.equal((await post(app,
    `${base}/reservations/${reservation.id}/confirm`,
    outsider.auth, {})).statusCode, 404);

  const confirmed = await post(app,
    `${base}/reservations/${reservation.id}/confirm`, owner.auth, {});
  assert.equal(confirmed.statusCode, 200, confirmed.body);
  assert.equal(confirmed.json().reservation.status, "confirmada");
  assert.ok(confirmed.json().reservation.confirmedAt);

  // Mesa ocupada por outra comanda não senta.
  const busy = await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: otherTable.id });
  assert.equal(busy.statusCode, 201, busy.body);
  assert.equal((await post(app,
    `${base}/reservations/${reservation.id}/seat`, owner.auth,
    { tableId: otherTable.id })).statusCode, 409);

  const seated = await post(app,
    `${base}/reservations/${reservation.id}/seat`, owner.auth,
    { tableId: table.id });
  assert.equal(seated.statusCode, 200, seated.body);
  assert.equal(seated.json().reservation.status, "sentada");
  assert.equal(seated.json().reservation.tableLabel, "Mesa 7");
  assert.equal(seated.json().order.tableId, table.id);
  assert.equal(seated.json().order.customerName, "Bruno");
  assert.equal(seated.json().order.status, "open");
  assert.equal(
    seated.json().reservation.orderId, seated.json().order.id);

  // Sentada não senta/cancela de novo; mesa consta ocupada.
  assert.equal((await post(app,
    `${base}/reservations/${reservation.id}/seat`, owner.auth,
    { tableId: table.id })).statusCode, 409);
  assert.equal((await post(app,
    `${base}/reservations/${reservation.id}/cancel`, owner.auth, {}))
    .statusCode, 409);
  const tables = await get(app, `${base}/tables`, owner.auth);
  assert.equal(
    tables.json().tables.find((t: any) => t.id === table.id).status,
    "occupied");

  // Avisos simulados registrados: confirmação + lembrete.
  const detail = await get(
    app, `${base}/reservations/${reservation.id}`, owner.auth);
  const kinds = detail.json().notifications.map((n: any) => n.kind);
  assert.ok(kinds.includes("confirmation"));
  assert.ok(kinds.includes("reminder"));
  assert.ok(detail.json().notifications.every(
    (n: any) => n.simulated === true && n.channel === "simulated"));
});

test("no-show só após a tolerância; lembrete simulado vence e registra", async () => {
  const { app, setClock } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const token = await publicToken(app, owner);

  // Reserva amanhã 19:00 SP: lembrete agendado p/ 17:00 SP.
  const created = await pubPost(
    app, `/public/reservations/${token}/reservations`, {
      name: "Carla", phone: "11944440001", partySize: 2,
      reservedAt: at19("2026-12-25"),
    });
  assert.equal(created.statusCode, 201, created.body);
  const reservation = created.json().reservation;
  assert.equal(reservation.reminder.status, "scheduled");
  assert.equal(
    reservation.reminder.scheduledAt, "2026-12-25T20:00:00.000Z");

  // No-show antes da hora+tolerância: 409 com o prazo.
  const early = await post(app,
    `${base}/reservations/${reservation.id}/no-show`, owner.auth, {});
  assert.equal(early.statusCode, 409, early.body);
  assert.equal(
    early.json().error.details.toleranceUntil,
    "2026-12-25T22:15:00.000Z");

  // Relógio passa do lembrete: leitura da agenda registra o simulado.
  setClock("2026-12-25T20:30:00.000Z"); // 17:30 SP
  const agenda = await get(
    app, `${base}/reservations?date=2026-12-25`, owner.auth);
  assert.equal(
    agenda.json().reservations[0].reminder.status, "recorded");
  assert.ok(agenda.json().reservations[0].reminder.recordedAt);

  // Passou horário + tolerância (19:15 SP): no-show vale e é final.
  setClock("2026-12-25T22:20:00.000Z"); // 19:20 SP
  const lateAgenda = await get(
    app, `${base}/reservations?date=2026-12-25`, owner.auth);
  assert.equal(lateAgenda.json().reservations[0].late, true);
  const noShow = await post(app,
    `${base}/reservations/${reservation.id}/no-show`, owner.auth, {});
  assert.equal(noShow.statusCode, 200, noShow.body);
  assert.equal(noShow.json().reservation.status, "no_show");
  assert.ok(noShow.json().reservation.noShowAt);
  const again = await post(app,
    `${base}/reservations/${reservation.id}/no-show`, owner.auth, {});
  assert.equal(again.statusCode, 200, again.body);
});

test("fila: posição, estimativa, chamar, voltar, sentar e sair pelo link", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const token = await publicToken(app, owner);
  const table = await makeTable(app, owner, "Mesa 1");
  await makeTable(app, owner, "Mesa 2");

  const addStaff = (name: string, phone: string) => post(
    app, `${base}/waitlist`, owner.auth, { name, phone, partySize: 2 });
  const first = await addStaff("Diego", "11955550001");
  assert.equal(first.statusCode, 201, first.body);
  assert.equal(first.json().entry.position, 1);
  assert.equal(first.json().entry.estimatedWaitMinutes, 0); // mesa livre
  const second = await addStaff("Elisa", "11955550002");
  assert.equal(second.json().entry.position, 2);

  // Fila virtual pelo link da porta.
  const virtual = await pubPost(
    app, `/public/reservations/${token}/waitlist`, {
      name: "Fábio", phone: "11955550003", partySize: 4,
    });
  assert.equal(virtual.statusCode, 201, virtual.body);
  assert.equal(virtual.json().entry.position, 3);
  assert.match(virtual.json().entry.code, /^F-/);
  const fabioTracking = virtual.json().trackingToken;

  // Mesmo telefone de novo na fila: 409 (um lugar por telefone).
  assert.equal((await pubPost(
    app, `/public/reservations/${token}/waitlist`, {
      name: "Fábio de novo", phone: "11955550003", partySize: 2,
    })).statusCode, 409);

  const list = await get(app, `${base}/waitlist`, owner.auth);
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().summary.waiting, 3);
  assert.equal(list.json().summary.freeTables, 2);
  assert.equal(
    list.json().summary.nextEntryId, first.json().entry.id);

  // Chamar o próximo: Diego vira chamado; posição dos outros anda.
  const called = await post(
    app, `${base}/waitlist/call-next`, owner.auth, {});
  assert.equal(called.statusCode, 200, called.body);
  assert.equal(called.json().entry.id, first.json().entry.id);
  assert.equal(called.json().entry.status, "chamado");
  assert.equal(called.json().entry.position, null);
  assert.ok(called.json().entry.calledAt);

  // Acompanhamento do Fábio: posição 2 agora.
  const tracked = await pub(app,
    `/public/reservations/${token}/waitlist/${fabioTracking}`);
  assert.equal(tracked.statusCode, 200, tracked.body);
  assert.equal(tracked.json().entry.position, 2);
  assert.equal(tracked.json().waitlist.waitingCount, 2);

  // Diego não apareceu: volta p/ fila e recupera a frente.
  const requeued = await post(app,
    `${base}/waitlist/${first.json().entry.id}/requeue`,
    owner.auth, {});
  assert.equal(requeued.statusCode, 200, requeued.body);
  assert.equal(requeued.json().entry.position, 1);
  assert.equal(requeued.json().entry.calledAt, null);

  // Chama de novo e senta: comanda abre na mesa.
  await post(app, `${base}/waitlist/call-next`, owner.auth, {});
  const seated = await post(app,
    `${base}/waitlist/${first.json().entry.id}/seat`, owner.auth,
    { tableId: table.id });
  assert.equal(seated.statusCode, 200, seated.body);
  assert.equal(seated.json().entry.status, "sentado");
  assert.equal(seated.json().order.tableId, table.id);
  assert.equal(seated.json().order.customerName, "Diego");

  // Fábio desiste pelo link; Elisa é a próxima.
  const left = await pubPost(app,
    `/public/reservations/${token}/waitlist/${fabioTracking}/cancel`,
    {});
  assert.equal(left.statusCode, 200, left.body);
  assert.equal(left.json().entry.status, "cancelado");
  const final = await get(app, `${base}/waitlist`, owner.auth);
  assert.equal(final.json().summary.waiting, 1);
  assert.equal(
    final.json().summary.nextEntryId, second.json().entry.id);

  // Fila vazia de aguardando depois de chamar a Elisa: call-next 409.
  await post(app, `${base}/waitlist/call-next`, owner.auth, {});
  assert.equal((await post(
    app, `${base}/waitlist/call-next`, owner.auth, {})).statusCode, 409);
});

test("câmera: mesa_vaga com fila sugere chamar o próximo (humano confirma)", async () => {
  const { app, advanceMinutes } = setup();
  const owner = await register(app);
  const kitchen = await register(app, "Bar da Cozinha");
  await addMember(app, owner, kitchen, "kitchen");
  const base = `/tenants/${owner.tenant.id}`;
  const table = await makeTable(app, owner, "Mesa 9");

  // Mesa com comanda aberta, câmera vê ninguém: mesa_vaga após 10 min.
  const order = await post(app, `${base}/orders`, owner.auth,
    { type: "table", tableId: table.id });
  assert.equal(order.statusCode, 201, order.body);
  const occupancy = await post(
    app, `${base}/simulator/occupancy`, owner.auth,
    { tableId: table.id, people: 0 });
  assert.equal(occupancy.statusCode, 201, occupancy.body);

  const entry = await post(app, `${base}/waitlist`, owner.auth, {
    name: "Gabi", phone: "11966660001", partySize: 2,
  });
  assert.equal(entry.statusCode, 201, entry.body);

  advanceMinutes(11);
  await app.evaluateAlerts(owner.tenant.id, new Date(
    "2026-12-24T15:11:00.000Z"));

  const alerts = await get(app, `${base}/alerts`, owner.auth);
  assert.equal(alerts.statusCode, 200, alerts.body);
  const mesaVaga = alerts.json().find(
    (a: any) => a.type === "mesa_vaga");
  assert.ok(mesaVaga, JSON.stringify(alerts.json()));
  assert.equal(mesaVaga.waitlistSuggestion.customerName, "Gabi");
  assert.equal(
    mesaVaga.waitlistSuggestion.entryId, entry.json().entry.id);
  assert.equal(mesaVaga.waitlistSuggestion.waitingCount, 1);

  // Cozinha vê o alerta, mas não quem está na fila.
  const kitchenAlerts = await get(app, `${base}/alerts`, kitchen.auth);
  const kitchenMesaVaga = kitchenAlerts.json().find(
    (a: any) => a.type === "mesa_vaga");
  assert.ok(kitchenMesaVaga);
  assert.equal(kitchenMesaVaga.waitlistSuggestion, null);

  // Na tela da fila, o card da mesa vaga aparece p/ ação humana.
  const waitlist = await get(app, `${base}/waitlist`, owner.auth);
  assert.equal(waitlist.json().freeTableAlerts.length, 1);
  assert.equal(waitlist.json().freeTableAlerts[0].tableLabel, "Mesa 9");

  // Nada foi chamado sozinho: só após o clique da equipe.
  assert.equal(waitlist.json().entries[0].status, "aguardando");
  const called = await post(app, `${base}/waitlist/call-next`,
    owner.auth, { tableId: table.id });
  assert.equal(called.statusCode, 200, called.body);
  assert.equal(called.json().entry.status, "chamado");
  assert.equal(called.json().tableId, table.id);
});

test("público: anti-abuso por telefone e fila desligada", async () => {
  const { app } = setup();
  const owner = await register(app);
  const token = await publicToken(app, owner);
  // 5 reservas do mesmo telefone em dias diferentes: ok.
  for (let day = 25; day <= 29; day += 1) {
    const res = await pubPost(
      app, `/public/reservations/${token}/reservations`, {
        name: "Cliente", phone: "11977770001", partySize: 1,
        reservedAt: at19(`2026-12-${day}`),
      });
    assert.equal(res.statusCode, 201, res.body);
  }
  // A 6ª em 15 min estoura o rate-limit por IP+telefone.
  const sixth = await pubPost(
    app, `/public/reservations/${token}/reservations`, {
      name: "Cliente", phone: "11977770001", partySize: 1,
      reservedAt: at19("2026-12-30"),
    });
  assert.equal(sixth.statusCode, 429, sixth.body);

  // Fila desligada: virtual recusa, presencial continua.
  await setConfig(app, owner, { waitlistEnabled: false });
  assert.equal((await pubPost(
    app, `/public/reservations/${token}/waitlist`, {
      name: "Hugo", phone: "11977770002", partySize: 2,
    })).statusCode, 409);
  assert.equal((await post(
    app, `/tenants/${owner.tenant.id}/waitlist`, owner.auth, {
      name: "Hugo", phone: "11977770002", partySize: 2,
    })).statusCode, 201);
});
