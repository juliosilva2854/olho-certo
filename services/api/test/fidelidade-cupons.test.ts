// Fidelidade e cupons (0018): config/papéis, ganho/resgate/
// expiração de pontos (lotes FIFO, saldo nunca negativo), regras
// completas do cupom (mínimo, validade, limites total/por cliente,
// primeira compra, aniversário dia/mês, canal, restrito, reuso),
// aplicação no PDV/QR/delivery com snapshot, estorno no
// cancelamento, consulta de saldo telefone+código sem enumeração,
// clientes sumidos + cupom de retorno, offline rejeitando cupom e
// isolamento entre tenants. Relógio: 2026-12-24T15:00Z = 12:00 em
// America/Sao_Paulo.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
    advanceDays: (days: number) => {
      clock = new Date(clock.getTime() + days * 24 * 3600 * 1000);
    },
  };
}

let seq = 0;
async function register(app: App, tenantName = "Bar Fidelidade") {
  seq += 1;
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName, name: `Pessoa ${seq}`,
      email: `fidelidade${seq}@exemplo.com`,
      password: "senha-forte-123",
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json();
  return {
    ...body,
    auth: { authorization: `Bearer ${body.accessToken}` },
    email: `fidelidade${seq}@exemplo.com`,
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
const del = (app: App, url: string, auth: Auth) =>
  app.inject({ method: "DELETE", url, headers: auth });

async function addMember(
  app: App, owner: Person, member: Person, role: string,
) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/members`, owner.auth,
    { email: member.email, role });
  assert.equal(res.statusCode, 201, res.body);
}
async function makeProduct(
  app: App, owner: Person, name: string, priceCents: number,
  station = "none",
) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/products`, owner.auth,
    { name, priceCents, station });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().product;
}
/** Comanda de balcão com 1 item já entregue (station none). */
async function counterOrder(
  app: App, owner: Person, productId: string, quantity = 1,
  auth: Auth = owner.auth,
) {
  const base = `/tenants/${owner.tenant.id}`;
  const created = await post(app, `${base}/orders`, auth,
    { type: "counter" });
  assert.equal(created.statusCode, 201, created.body);
  const order = created.json().order;
  const item = await post(app, `${base}/orders/${order.id}/items`,
    auth, { productId, quantity });
  assert.equal(item.statusCode, 201, item.body);
  return order;
}
async function closeOrder(
  app: App, owner: Person, orderId: string, payload: object,
  auth: Auth = owner.auth,
) {
  return post(
    app, `/tenants/${owner.tenant.id}/orders/${orderId}/close`,
    auth, payload);
}
async function makeCoupon(
  app: App, owner: Person, payload: object,
) {
  const res = await post(
    app, `/tenants/${owner.tenant.id}/loyalty/coupons`, owner.auth,
    payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json().coupon;
}
async function preview(
  app: App, owner: Person, payload: object, auth: Auth = owner.auth,
) {
  return post(
    app, `/tenants/${owner.tenant.id}/loyalty/preview`, auth, payload);
}
async function accountByPhone(
  app: App, owner: Person, phone: string,
) {
  const res = await get(
    app, `/tenants/${owner.tenant.id}/loyalty/accounts?q=${phone}`,
    owner.auth);
  assert.equal(res.statusCode, 200, res.body);
  return res.json().accounts[0] ?? null;
}

test("config com defaults, papéis (cozinha fora) e cupom CRUD sem diferenciar caixa", async () => {
  const { app } = setup();
  const owner = await register(app);
  const manager = await register(app, "Bar Gerente");
  const waiter = await register(app, "Bar Garçom");
  const kitchen = await register(app, "Bar Cozinha");
  await addMember(app, owner, manager, "manager");
  await addMember(app, owner, waiter, "waiter");
  await addMember(app, owner, kitchen, "kitchen");
  const base = `/tenants/${owner.tenant.id}`;

  const config = (await get(app, `${base}/loyalty/config`, owner.auth))
    .json().config;
  assert.equal(config.enabled, true);
  assert.equal(config.pointsPerReal, 1);
  assert.equal(config.pointValueCents, 5);
  assert.equal(config.minRedeemPoints, 100);
  assert.equal(config.pointsExpiryDays, 180);
  assert.equal(config.allowCombineCouponPoints, true);
  assert.equal(config.hasPublicToken, false);
  assert.equal("publicTokenHash" in config, false);

  // Garçom lê config e aplica (preview), mas não gere nada.
  assert.equal(
    (await get(app, `${base}/loyalty/config`, waiter.auth))
      .statusCode, 200);
  assert.equal(
    (await put(app, `${base}/loyalty/config`, waiter.auth,
      { enabled: false })).statusCode, 403);
  assert.equal(
    (await get(app, `${base}/loyalty/coupons`, waiter.auth))
      .statusCode, 403);
  assert.equal(
    (await get(app, `${base}/loyalty/accounts`, waiter.auth))
      .statusCode, 403);
  assert.equal(
    (await put(app, `${base}/loyalty/config`, manager.auth,
      { minRedeemPoints: 50 })).statusCode, 200);

  // Cozinha sem acesso a nada de fidelidade.
  for (const url of [
    `${base}/loyalty/config`, `${base}/loyalty/coupons`,
    `${base}/loyalty/accounts`, `${base}/loyalty/lapsed`,
  ]) {
    assert.equal(
      (await get(app, url, kitchen.auth)).statusCode, 403, url);
  }
  assert.equal(
    (await preview(app, owner,
      { couponCode: "X10", subtotalCents: 1000 }, kitchen.auth))
      .statusCode, 403);

  // Validação estrita.
  assert.equal(
    (await put(app, `${base}/loyalty/config`, owner.auth,
      { pointsPerReal: 0 })).statusCode, 400);
  assert.equal(
    (await put(app, `${base}/loyalty/config`, owner.auth,
      { campoInventado: true })).statusCode, 400);

  // Cupom: código normalizado, duplicado sem caixa = 409.
  const coupon = await makeCoupon(app, owner, {
    code: "bemvindo10", discountType: "percent", discountValue: 10,
  });
  assert.equal(coupon.code, "BEMVINDO10");
  assert.deepEqual(coupon.channels, ["salao", "qr", "delivery"]);
  assert.equal(coupon.redemptionCount, 0);
  const dup = await post(app, `${base}/loyalty/coupons`, owner.auth, {
    code: "BemVindo10", discountType: "fixed", discountValue: 500,
  });
  assert.equal(dup.statusCode, 409, dup.body);
  assert.equal(
    (await post(app, `${base}/loyalty/coupons`, owner.auth, {
      code: "MUITO", discountType: "percent", discountValue: 150,
    })).statusCode, 400);
  assert.equal(
    (await post(app, `${base}/loyalty/coupons`, owner.auth, {
      code: "código com espaço", discountType: "fixed",
      discountValue: 100,
    })).statusCode, 400);

  const patched = await patch(
    app, `${base}/loyalty/coupons/${coupon.id}`, manager.auth,
    { active: false, description: "Pausado" });
  assert.equal(patched.statusCode, 200, patched.body);
  assert.equal(patched.json().coupon.active, false);

  // Excluir cupom sem uso funciona; inexistente = 404.
  assert.equal(
    (await del(app, `${base}/loyalty/coupons/${coupon.id}`,
      owner.auth)).statusCode, 204);
  assert.equal(
    (await del(app, `${base}/loyalty/coupons/${coupon.id}`,
      owner.auth)).statusCode, 404);
});

test("ganho automático, resgate no fechamento, mínimo, saldo e snapshot", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const prato = await makeProduct(app, owner, "Prato", 10000);
  const phone = "11988887777";

  // Compra de R$ 100 identificada: ganha 100 pontos, conta nasce
  // e o código de acesso volta p/ a equipe entregar.
  const o1 = await counterOrder(app, owner, prato.id);
  const closed1 = await closeOrder(app, owner, o1.id, {
    customerPhone: phone, customerName: "Ana",
    payments: [{ method: "cash", amountCents: 10000 }],
  });
  assert.equal(closed1.statusCode, 200, closed1.body);
  const order1 = closed1.json().order;
  assert.equal(order1.loyaltyPointsEarned, 100);
  assert.equal(order1.customerPhone, phone);
  assert.equal(order1.loyalty.pointsBalance, 100);
  assert.ok(order1.loyalty.accessCode?.length === 8);

  const account = await accountByPhone(app, owner, phone);
  assert.equal(account.pointsBalance, 100);
  assert.equal(account.purchasesCount, 1);
  assert.equal(account.totalSpentCents, 10000);
  assert.ok(account.lastPurchaseAt);

  // Preview do resgate: 100 pontos = R$ 5,00.
  const quote = await preview(app, owner, {
    phone, redeemPoints: 100, subtotalCents: 5000,
  });
  assert.equal(quote.statusCode, 200, quote.body);
  assert.equal(quote.json().quote.loyaltyDiscountCents, 500);
  assert.equal(quote.json().quote.account.pointsBalance, 100);

  // Abaixo do mínimo e acima do saldo: recusados.
  assert.equal((await preview(app, owner, {
    phone, redeemPoints: 50, subtotalCents: 5000,
  })).statusCode, 400);
  assert.equal((await preview(app, owner, {
    phone, redeemPoints: 200, subtotalCents: 5000,
  })).statusCode, 409);
  // Sem telefone não resgata.
  assert.equal((await preview(app, owner, {
    redeemPoints: 100, subtotalCents: 5000,
  })).statusCode, 400);

  // Segunda compra resgatando: paga 9500, saldo zera e ganha 95.
  const o2 = await counterOrder(app, owner, prato.id);
  const closed2 = await closeOrder(app, owner, o2.id, {
    customerPhone: phone, redeemPoints: 100,
    payments: [{ method: "pix", amountCents: 9500 }],
  });
  assert.equal(closed2.statusCode, 200, closed2.body);
  const order2 = closed2.json().order;
  assert.equal(order2.discountCents, 500);
  assert.equal(order2.loyaltyDiscountCents, 500);
  assert.equal(order2.loyaltyPointsRedeemed, 100);
  assert.equal(order2.manualDiscountCents, 0);
  assert.equal(order2.totalCents, 9500);
  assert.equal(order2.loyaltyPointsEarned, 95);
  assert.equal(order2.loyalty.pointsBalance, 95);
  assert.equal(order2.loyalty.accessCode, null);

  // Histórico: ganho, resgate, ganho — saldo após cada um.
  const detail = await get(
    app, `${base}/loyalty/accounts/${account.id}`, owner.auth);
  const movements = detail.json().movements;
  assert.deepEqual(movements.map((m: any) => m.type),
    ["ganho", "resgate", "ganho"]);
  assert.deepEqual(movements.map((m: any) => m.points),
    [95, -100, 100]);
  assert.deepEqual(movements.map((m: any) => m.balanceAfter),
    [95, 0, 100]);

  // Ajuste manual: gerente com motivo; nunca saldo negativo.
  const adjust = await post(
    app, `${base}/loyalty/accounts/${account.id}/adjust`,
    owner.auth, { points: 5, reason: "Cortesia do gerente" });
  assert.equal(adjust.statusCode, 200, adjust.body);
  assert.equal(adjust.json().account.pointsBalance, 100);
  const tooMuch = await post(
    app, `${base}/loyalty/accounts/${account.id}/adjust`,
    owner.auth, { points: -1000, reason: "Correção" });
  assert.equal(tooMuch.statusCode, 409, tooMuch.body);
  assert.equal(
    (await accountByPhone(app, owner, phone)).pointsBalance, 100);
});

test("expiração de pontos por lote e resgate vencido recusado", async () => {
  const { app, advanceDays } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  await put(app, `${base}/loyalty/config`, owner.auth,
    { pointsExpiryDays: 30, minRedeemPoints: 10 });
  const prato = await makeProduct(app, owner, "Prato", 10000);
  const phone = "11977776666";
  const o1 = await counterOrder(app, owner, prato.id);
  await closeOrder(app, owner, o1.id, {
    customerPhone: phone,
    payments: [{ method: "cash", amountCents: 10000 }],
  });
  assert.equal(
    (await accountByPhone(app, owner, phone)).pointsBalance, 100);

  advanceDays(31);
  // Leitura expira o lote vencido.
  const account = await accountByPhone(app, owner, phone);
  assert.equal(account.pointsBalance, 0);
  const detail = await get(
    app, `${base}/loyalty/accounts/${account.id}`, owner.auth);
  assert.equal(detail.json().movements[0].type, "expiracao");
  assert.equal(detail.json().movements[0].points, -100);
  // Resgatar ponto vencido não passa.
  assert.equal((await preview(app, owner, {
    phone, redeemPoints: 10, subtotalCents: 5000,
  })).statusCode, 409);
});

test("cupom: mínimo, validade, canal, inativo, desconhecido e teto no subtotal", async () => {
  const { app } = setup();
  const owner = await register(app);
  await makeCoupon(app, owner, {
    code: "MIN50", discountType: "percent", discountValue: 10,
    minOrderCents: 5000,
  });
  await makeCoupon(app, owner, {
    code: "FUTURO", discountType: "fixed", discountValue: 1000,
    startsAt: "2026-12-25T03:00:00.000Z",
  });
  await makeCoupon(app, owner, {
    code: "VENCIDO", discountType: "fixed", discountValue: 1000,
    endsAt: "2026-12-24T14:00:00.000Z",
  });
  await makeCoupon(app, owner, {
    code: "SOQR", discountType: "percent", discountValue: 20,
    channels: ["qr"],
  });
  await makeCoupon(app, owner, {
    code: "DESLIGADO", discountType: "fixed", discountValue: 1000,
    active: false,
  });
  await makeCoupon(app, owner, {
    code: "GRANDE", discountType: "fixed", discountValue: 999999,
  });

  const tryCoupon = (code: string, extra: object = {}) =>
    preview(app, owner,
      { couponCode: code, subtotalCents: 10000, ...extra });

  assert.equal((await tryCoupon("NAOEXISTE")).statusCode, 400);
  assert.equal((await tryCoupon("DESLIGADO")).statusCode, 409);
  assert.equal((await tryCoupon("FUTURO")).statusCode, 409);
  assert.equal((await tryCoupon("VENCIDO")).statusCode, 409);
  assert.equal((await tryCoupon("SOQR")).statusCode, 409);
  assert.equal(
    (await tryCoupon("SOQR", { channel: "qr" })).statusCode, 200);
  // Abaixo da compra mínima.
  const belowMin = await preview(app, owner, {
    couponCode: "MIN50", subtotalCents: 4999,
  });
  assert.equal(belowMin.statusCode, 400, belowMin.body);
  assert.equal(belowMin.json().error.details.minOrderCents, 5000);
  // Caixa não importa e percentual incide na base.
  const ok = await tryCoupon("min50");
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().quote.coupon.discountCents, 1000);
  // Fixo maior que a compra: desconto limitado à base (nunca
  // negativo).
  const capped = await tryCoupon("GRANDE");
  assert.equal(capped.json().quote.coupon.discountCents, 10000);
  assert.equal(capped.json().quote.totalDiscountCents, 10000);
});

test("cupom: limite total, por cliente, primeira compra, aniversário e restrito", async () => {
  const { app } = setup();
  const owner = await register(app);
  const prato = await makeProduct(app, owner, "Prato", 10000);
  const phoneA = "11911112222";
  const phoneB = "11933334444";

  await makeCoupon(app, owner, {
    code: "TOTAL1", discountType: "fixed", discountValue: 1000,
    totalLimit: 1,
  });
  await makeCoupon(app, owner, {
    code: "PORCLIENTE", discountType: "fixed", discountValue: 1000,
    perCustomerLimit: 1,
  });
  await makeCoupon(app, owner, {
    code: "PRIMEIRA", discountType: "percent", discountValue: 15,
    firstPurchaseOnly: true,
  });
  await makeCoupon(app, owner, {
    code: "NIVERDIA", discountType: "percent", discountValue: 20,
    birthdayOnly: true, birthdayWindow: "day",
  });
  await makeCoupon(app, owner, {
    code: "NIVERMES", discountType: "percent", discountValue: 20,
    birthdayOnly: true, birthdayWindow: "month",
  });
  await makeCoupon(app, owner, {
    code: "SODELA", discountType: "fixed", discountValue: 2000,
    restrictedPhone: phoneA,
  });

  const buyWith = async (payload: object) => {
    const order = await counterOrder(app, owner, prato.id);
    return closeOrder(app, owner, order.id, payload);
  };

  // Primeira compra: sem telefone recusa; com telefone novo vale;
  // depois de comprar, não vale mais p/ o mesmo telefone.
  assert.equal((await preview(app, owner, {
    couponCode: "PRIMEIRA", subtotalCents: 10000,
  })).statusCode, 400);
  const first = await buyWith({
    customerPhone: phoneA, couponCode: "PRIMEIRA",
    payments: [{ method: "cash", amountCents: 8500 }],
  });
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().order.couponDiscountCents, 1500);
  assert.equal((await preview(app, owner, {
    phone: phoneA, couponCode: "PRIMEIRA", subtotalCents: 10000,
  })).statusCode, 409);
  assert.equal((await preview(app, owner, {
    phone: phoneB, couponCode: "PRIMEIRA", subtotalCents: 10000,
  })).statusCode, 200);

  // Aniversário: hoje é 24/12 (São Paulo).
  assert.equal((await preview(app, owner, {
    phone: phoneB, birthday: "1990-12-24",
    couponCode: "NIVERDIA", subtotalCents: 10000,
  })).statusCode, 200);
  assert.equal((await preview(app, owner, {
    phone: phoneB, birthday: "1990-12-10",
    couponCode: "NIVERDIA", subtotalCents: 10000,
  })).statusCode, 409);
  assert.equal((await preview(app, owner, {
    phone: phoneB, birthday: "1990-12-10",
    couponCode: "NIVERMES", subtotalCents: 10000,
  })).statusCode, 200);
  assert.equal((await preview(app, owner, {
    phone: phoneB, birthday: "1990-11-24",
    couponCode: "NIVERMES", subtotalCents: 10000,
  })).statusCode, 409);
  // Sem aniversário cadastrado: pede o cadastro.
  assert.equal((await preview(app, owner, {
    phone: "11955556666", couponCode: "NIVERMES",
    subtotalCents: 10000,
  })).statusCode, 400);

  // Restrito: outro telefone não usa; o dono usa.
  assert.equal((await preview(app, owner, {
    phone: phoneB, couponCode: "SODELA", subtotalCents: 10000,
  })).statusCode, 409);
  assert.equal((await preview(app, owner, {
    phone: phoneA, couponCode: "SODELA", subtotalCents: 10000,
  })).statusCode, 200);

  // Limite por cliente: usa uma vez, segunda recusa; outro pode.
  const use1 = await buyWith({
    customerPhone: phoneA, couponCode: "PORCLIENTE",
    payments: [{ method: "cash", amountCents: 9000 }],
  });
  assert.equal(use1.statusCode, 200, use1.body);
  assert.equal((await preview(app, owner, {
    phone: phoneA, couponCode: "PORCLIENTE", subtotalCents: 10000,
  })).statusCode, 409);
  assert.equal((await preview(app, owner, {
    phone: phoneB, couponCode: "PORCLIENTE", subtotalCents: 10000,
  })).statusCode, 200);

  // Limite total: um uso consome p/ todo mundo.
  const useTotal = await buyWith({
    customerPhone: phoneB, couponCode: "TOTAL1",
    payments: [{ method: "cash", amountCents: 9000 }],
  });
  assert.equal(useTotal.statusCode, 200, useTotal.body);
  assert.equal((await preview(app, owner, {
    phone: phoneA, couponCode: "TOTAL1", subtotalCents: 10000,
  })).statusCode, 409);
  // Reuso na mesma comanda fechada não existe; cupom com uso não
  // pode ser excluído (desativa).
  const coupons = (await get(
    app, `/tenants/${owner.tenant.id}/loyalty/coupons`, owner.auth))
    .json().coupons;
  const total1 = coupons.find((c: any) => c.code === "TOTAL1");
  assert.equal(total1.redemptionCount, 1);
  assert.equal((await del(
    app, `/tenants/${owner.tenant.id}/loyalty/coupons/${total1.id}`,
    owner.auth)).statusCode, 409);
});

test("aplicar/remover na comanda, combinação cupom+pontos e estorno no cancelamento", async () => {
  const { app } = setup();
  const owner = await register(app);
  const waiter = await register(app, "Bar Garçom 2");
  await addMember(app, owner, waiter, "waiter");
  const base = `/tenants/${owner.tenant.id}`;
  const prato = await makeProduct(app, owner, "Prato", 10000);
  const phone = "11966667777";
  await makeCoupon(app, owner, {
    code: "DEZ", discountType: "percent", discountValue: 10,
    perCustomerLimit: 1,
  });
  // Conta com 200 pontos via ajuste.
  const created = await post(app, `${base}/loyalty/accounts`,
    owner.auth, { phone, name: "Beto" });
  const accountId = created.json().account.id;
  await post(app, `${base}/loyalty/accounts/${accountId}/adjust`,
    owner.auth, { points: 200, reason: "Saldo inicial" });

  // Garçom aplica cupom + pontos na comanda aberta.
  const order = await counterOrder(app, owner, prato.id, 1, waiter.auth);
  const applied = await post(
    app, `${base}/orders/${order.id}/benefits`, waiter.auth,
    { phone, couponCode: "DEZ", redeemPoints: 100 });
  assert.equal(applied.statusCode, 200, applied.body);
  assert.equal(applied.json().order.couponDiscountCents, 1000);
  assert.equal(applied.json().order.loyaltyDiscountCents, 500);
  assert.equal(applied.json().order.discountCents, 1500);
  assert.equal(applied.json().order.totalCents, 8500);
  assert.equal(
    (await accountByPhone(app, owner, phone)).pointsBalance, 100);
  // Segundo benefício na mesma comanda: 409.
  assert.equal((await post(
    app, `${base}/orders/${order.id}/benefits`, waiter.auth,
    { phone, couponCode: "DEZ" })).statusCode, 409);

  // Remover estorna pontos e libera o cupom.
  const removed = await del(
    app, `${base}/orders/${order.id}/benefits`, waiter.auth);
  assert.equal(removed.statusCode, 200, removed.body);
  assert.equal(removed.json().order.discountCents, 0);
  assert.equal(removed.json().order.couponCode, null);
  assert.equal(
    (await accountByPhone(app, owner, phone)).pointsBalance, 200);

  // Aplica de novo e cancela a comanda: estorna igual.
  await post(app, `${base}/orders/${order.id}/benefits`, owner.auth,
    { phone, couponCode: "DEZ", redeemPoints: 100 });
  const cancelled = await post(
    app, `${base}/orders/${order.id}/cancel`, owner.auth,
    { reason: "Cliente desistiu" });
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(
    (await accountByPhone(app, owner, phone)).pointsBalance, 200);
  // Cupom por-cliente voltou a valer (uso estornado não conta).
  assert.equal((await preview(app, owner, {
    phone, couponCode: "DEZ", subtotalCents: 10000,
  })).statusCode, 200);

  // Combinação desligada: cupom + pontos juntos recusam.
  await put(app, `${base}/loyalty/config`, owner.auth,
    { allowCombineCouponPoints: false });
  assert.equal((await preview(app, owner, {
    phone, couponCode: "DEZ", redeemPoints: 100,
    subtotalCents: 10000,
  })).statusCode, 409);
  assert.equal((await preview(app, owner, {
    phone, couponCode: "DEZ", subtotalCents: 10000,
  })).statusCode, 200);
});

test("QR: identificar, cupom no canal qr, resgate só com código de acesso", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const prato = await makeProduct(app, owner, "Prato QR", 10000);
  const phone = "11922223333";
  await makeCoupon(app, owner, {
    code: "QR10", discountType: "percent", discountValue: 10,
    channels: ["qr"],
  });
  const created = await post(app, `${base}/loyalty/accounts`,
    owner.auth, { phone, name: "Carla" });
  const accessCode = created.json().accessCode;
  await post(
    app,
    `${base}/loyalty/accounts/${created.json().account.id}/adjust`,
    owner.auth, { points: 200, reason: "Saldo inicial" });

  const table = (await post(app, `${base}/tables`, owner.auth,
    { label: "Mesa 1" })).json().table;
  const token = (await get(
    app, `${base}/tables/${table.id}/qr-token`, owner.auth))
    .json().token;
  const menu = await app.inject({
    method: "GET", url: `/public/menu/${token}`,
  });
  assert.equal(menu.json().settings.loyalty.enabled, true);
  const joined = await app.inject({
    method: "POST", url: `/public/menu/${token}/join`,
    payload: { name: "Carla" },
  });
  assert.equal(joined.statusCode, 201, joined.body);
  const headers = {
    "x-participant-token": joined.json().participantToken,
  };
  await app.inject({
    method: "POST", url: `/public/menu/${token}/orders`, headers,
    payload: { items: [{ productId: prato.id, quantity: 1 }] },
  });

  // Identificar sem código: confirma, mas não vaza saldo.
  const identified = await app.inject({
    method: "POST", url: `/public/menu/${token}/loyalty/identify`,
    headers, payload: { phone },
  });
  assert.equal(identified.statusCode, 200, identified.body);
  assert.equal(identified.json().pointsBalance, null);
  assert.equal(identified.json().phoneMasked, "••••3333");

  // Resgatar sem código / código errado: recusado.
  for (const loyaltyCode of [undefined, "ERRADO99"]) {
    const res = await app.inject({
      method: "POST", url: `/public/menu/${token}/loyalty/apply`,
      headers,
      payload: { phone, redeemPoints: 100, loyaltyCode },
    });
    assert.equal(res.statusCode, 400, res.body);
  }
  // Cupom QR + pontos com código: aplica e a sessão desconta.
  const applied = await app.inject({
    method: "POST", url: `/public/menu/${token}/loyalty/apply`,
    headers,
    payload: {
      phone, couponCode: "QR10", redeemPoints: 100, loyaltyCode: accessCode,
    },
  });
  assert.equal(applied.statusCode, 200, applied.body);
  const sessionOrder = applied.json().session.order;
  assert.equal(sessionOrder.discountCents, 1500);
  // Total da sessão inclui a taxa de serviço (10% sobre o líquido).
  assert.equal(sessionOrder.serviceFeeCents, 850);
  assert.equal(sessionOrder.totalCents, 9350);
  assert.equal(sessionOrder.loyalty.couponCode, "QR10");

  // Caixa fecha: total com desconto e ganho sobre o pago.
  const orderId = sessionOrder.id;
  const closed = await closeOrder(app, owner, orderId, {
    payments: [{ method: "cash", amountCents: 8500 }],
  });
  assert.equal(closed.statusCode, 200, closed.body);
  assert.equal(closed.json().order.loyaltyPointsEarned, 85);
  assert.equal(
    (await accountByPhone(app, owner, phone)).pointsBalance, 185);
});

test("delivery público: cupom/pontos na criação, ganho na entrega e tracking", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const pizza = await makeProduct(app, owner, "Pizza", 10000);
  const phone = "11944445555";
  await makeCoupon(app, owner, {
    code: "DEL10", discountType: "percent", discountValue: 10,
    channels: ["delivery"], minOrderCents: 5000,
  });
  const created = await post(app, `${base}/loyalty/accounts`,
    owner.auth, { phone, name: "Davi" });
  const accessCode = created.json().accessCode;
  await post(
    app,
    `${base}/loyalty/accounts/${created.json().account.id}/adjust`,
    owner.auth, { points: 200, reason: "Saldo inicial" });
  await post(app, `${base}/delivery/channels`, owner.auth, {
    type: "proprio", enabled: true,
    config: {
      deliveryFees: [{ neighborhood: "Centro", feeCents: 500 }],
      defaultFeeCents: null,
    },
  });
  const token = (await post(
    app, `${base}/delivery/public-token`, owner.auth, {}))
    .json().token;

  // Preview calcula no servidor.
  const quote = await app.inject({
    method: "POST",
    url: `/public/delivery/${token}/loyalty/preview`,
    payload: {
      phone, couponCode: "DEL10", redeemPoints: 100,
      loyaltyCode: accessCode,
      items: [{ productId: pizza.id, quantity: 1 }],
    },
  });
  assert.equal(quote.statusCode, 200, quote.body);
  assert.equal(quote.json().discountCents, 1500);

  // Resgate sem código não cria pedido.
  const payload = {
    name: "Davi", phone, fulfillment: "delivery",
    address: { street: "Rua A", number: "1", neighborhood: "Centro" },
    paymentMethod: "cash",
    items: [{ productId: pizza.id, quantity: 1 }],
  };
  const noCode = await app.inject({
    method: "POST", url: `/public/delivery/${token}/orders`,
    payload: { ...payload, redeemPoints: 100 },
  });
  assert.equal(noCode.statusCode, 400, noCode.body);

  const placed = await app.inject({
    method: "POST", url: `/public/delivery/${token}/orders`,
    payload: {
      ...payload, couponCode: "DEL10", redeemPoints: 100,
      loyaltyCode: accessCode,
    },
  });
  assert.equal(placed.statusCode, 201, placed.body);
  const placedOrder = placed.json().deliveryOrder;
  assert.equal(placedOrder.subtotalCents, 10000);
  assert.equal(placedOrder.deliveryFeeCents, 500);
  assert.equal(placedOrder.discountCents, 1500);
  assert.equal(placedOrder.totalCents, 9000);
  assert.equal(placedOrder.pointsToEarnEstimate, 90);

  const tracking = await app.inject({
    method: "GET",
    url: `/public/delivery/${token}/orders/${placed.json().trackingToken}`,
  });
  assert.equal(tracking.json().totalCents, 9000);
  assert.equal(tracking.json().couponCode, "DEL10");

  // Equipe avança até entregar e fecha no PDV pelo total líquido.
  const list = await get(app, `${base}/delivery-orders`, owner.auth);
  const delivery = list.json().deliveryOrders[0];
  assert.equal(delivery.totalCents, 9000);
  for (const to of ["accepted", "preparing", "ready",
                    "dispatched", "delivered"]) {
    const res = to === "accepted"
      ? await post(app,
          `${base}/delivery-orders/${delivery.id}/accept`, owner.auth)
      : await post(app,
          `${base}/delivery-orders/${delivery.id}/advance`,
          owner.auth, { to });
    assert.equal(res.statusCode, 200, res.body);
  }
  const closed = await closeOrder(app, owner, delivery.order.id, {
    payments: [{ method: "cash", amountCents: 9000 }],
  });
  assert.equal(closed.statusCode, 200, closed.body);
  assert.equal(closed.json().order.totalCents, 9000);
  assert.equal(closed.json().order.loyaltyPointsEarned, 90);
  assert.equal(
    (await accountByPhone(app, owner, phone)).pointsBalance, 190);
});

test("saldo público só com telefone+código, sem enumeração e com rate-limit", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const phone = "11955550000";
  const created = await post(app, `${base}/loyalty/accounts`,
    owner.auth, { phone, name: "Elisa" });
  const accessCode = created.json().accessCode;
  await post(
    app,
    `${base}/loyalty/accounts/${created.json().account.id}/adjust`,
    owner.auth, { points: 300, reason: "Saldo inicial" });
  const token = (await post(
    app, `${base}/loyalty/public-token`, owner.auth, {}))
    .json().token;

  const info = await app.inject({
    method: "GET", url: `/public/loyalty/${token}`,
  });
  assert.equal(info.statusCode, 200, info.body);
  assert.equal(info.json().loyalty.enabled, true);
  assert.equal((await app.inject({
    method: "GET", url: "/public/loyalty/token-invalido-123456",
  })).statusCode, 404);

  const balance = (payload: object) => app.inject({
    method: "POST", url: `/public/loyalty/${token}/balance`, payload,
  });
  // Telefone certo + código errado e telefone inexistente:
  // mesma resposta genérica.
  const wrongCode = await balance({ phone, code: "ERRADO99" });
  const unknown = await balance(
    { phone: "11900001111", code: accessCode });
  assert.equal(wrongCode.statusCode, 400);
  assert.equal(unknown.statusCode, 400);
  assert.equal(
    wrongCode.json().error.message, unknown.json().error.message);

  const ok = await balance({ phone, code: accessCode.toLowerCase() });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().account.pointsBalance, 300);
  assert.equal(ok.json().account.pointsValueCents, 1500);
  assert.equal(ok.json().movements.length, 1);

  // Força bruta: depois de 10 falhas, 429 mesmo com código certo.
  for (let i = 0; i < 10; i++)
    await balance({ phone, code: "ERRADO99" });
  assert.equal(
    (await balance({ phone, code: accessCode })).statusCode, 429);
});

test("sumidos, cupom de retorno único restrito e mensagem pronta", async () => {
  const { app, advanceDays } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const prato = await makeProduct(app, owner, "Prato", 10000);
  const phone = "11933332222";
  const order = await counterOrder(app, owner, prato.id);
  await closeOrder(app, owner, order.id, {
    customerPhone: phone, customerName: "Fabio",
    payments: [{ method: "cash", amountCents: 10000 }],
  });
  // Recente: não aparece. 45 dias depois: sumido.
  let lapsed = await get(
    app, `${base}/loyalty/lapsed?days=30`, owner.auth);
  assert.equal(lapsed.json().accounts.length, 0);
  advanceDays(45);
  lapsed = await get(app, `${base}/loyalty/lapsed?days=30`, owner.auth);
  assert.equal(lapsed.json().accounts.length, 1);
  assert.equal(lapsed.json().accounts[0].daysSinceLastPurchase, 45);
  const accountId = lapsed.json().accounts[0].id;

  const generated = await post(
    app, `${base}/loyalty/accounts/${accountId}/return-coupon`,
    owner.auth, { discountType: "percent", discountValue: 15,
                  validDays: 15 });
  assert.equal(generated.statusCode, 201, generated.body);
  const coupon = generated.json().coupon;
  assert.match(coupon.code, /^VOLTA-/);
  assert.equal(coupon.restrictedPhone, phone);
  assert.equal(coupon.totalLimit, 1);
  assert.equal(coupon.perCustomerLimit, 1);
  assert.match(generated.json().message, new RegExp(coupon.code));
  assert.match(generated.json().message, /Fabio/);

  // Só ele usa, e uma vez só.
  assert.equal((await preview(app, owner, {
    phone: "11999990000", couponCode: coupon.code,
    subtotalCents: 10000,
  })).statusCode, 409);
  const order2 = await counterOrder(app, owner, prato.id);
  const closed = await closeOrder(app, owner, order2.id, {
    customerPhone: phone, couponCode: coupon.code,
    payments: [{ method: "cash", amountCents: 8500 }],
  });
  assert.equal(closed.statusCode, 200, closed.body);
  assert.equal((await preview(app, owner, {
    phone, couponCode: coupon.code, subtotalCents: 10000,
  })).statusCode, 409);
});

test("offline: cupom/pontos rejeitam na sincronização; telefone ganha pontos", async () => {
  const { app } = setup();
  const owner = await register(app);
  const base = `/tenants/${owner.tenant.id}`;
  const prato = await makeProduct(app, owner, "Prato", 10000, "none");
  await makeCoupon(app, owner, {
    code: "OFF10", discountType: "percent", discountValue: 10,
  });
  const order = await counterOrder(app, owner, prato.id);
  const sync = (operations: object[]) => post(
    app, `${base}/sync/operations`, owner.auth, { operations });

  const rejected = await sync([{
    clientOperationId: randomUUID(), kind: "order.close",
    payload: {
      orderId: order.id, couponCode: "OFF10",
      payments: [{ method: "cash", amountCents: 9000 }],
    },
  }]);
  assert.equal(rejected.statusCode, 200, rejected.body);
  assert.equal(rejected.json().results[0].status, "rejected");
  assert.match(
    rejected.json().results[0].error.message, /offline/i);
  // Comanda continua aberta (nada foi aplicado no escuro).
  const still = await get(app, `${base}/orders/${order.id}`, owner.auth);
  assert.equal(still.json().order.status, "open");
  assert.equal(still.json().order.discountCents, 0);

  // Fechar offline só com telefone: ganha pontos na sincronização.
  const applied = await sync([{
    clientOperationId: randomUUID(), kind: "order.close",
    payload: {
      orderId: order.id, customerPhone: "11912123434",
      payments: [{ method: "cash", amountCents: 10000 }],
    },
  }]);
  assert.equal(applied.json().results[0].status, "applied",
    applied.body);
  assert.equal(
    applied.json().results[0].result.order.loyaltyPointsEarned, 100);
});

test("isolamento entre tenants e programa desligado", async () => {
  const { app } = setup();
  const owner = await register(app);
  const other = await register(app, "Outro Bar");
  const base = `/tenants/${owner.tenant.id}`;
  const otherBase = `/tenants/${other.tenant.id}`;
  const prato = await makeProduct(app, owner, "Prato", 10000);
  const phone = "11977778888";
  await makeCoupon(app, owner, {
    code: "SOAQUI", discountType: "fixed", discountValue: 1000,
  });
  const order = await counterOrder(app, owner, prato.id);
  await closeOrder(app, owner, order.id, {
    customerPhone: phone,
    payments: [{ method: "cash", amountCents: 10000 }],
  });

  // Cupom/conta de um tenant não existem no outro.
  assert.equal((await preview(app, other, {
    couponCode: "SOAQUI", subtotalCents: 10000,
  })).statusCode, 400);
  assert.equal(await accountByPhone(app, other, phone), null);
  // Não-membro: 404 nas rotas de fidelidade.
  assert.equal(
    (await get(app, `${base}/loyalty/coupons`, other.auth))
      .statusCode, 404);
  assert.equal(
    (await get(app, `${otherBase}/loyalty/config`, owner.auth))
      .statusCode, 404);

  // Programa desligado: não ganha nem resgata; cupom continua.
  await put(app, `${base}/loyalty/config`, owner.auth,
    { enabled: false });
  assert.equal((await preview(app, owner, {
    phone, redeemPoints: 100, subtotalCents: 10000,
  })).statusCode, 409);
  assert.equal((await preview(app, owner, {
    couponCode: "SOAQUI", subtotalCents: 10000,
  })).statusCode, 200);
  const order2 = await counterOrder(app, owner, prato.id);
  const closed = await closeOrder(app, owner, order2.id, {
    customerPhone: phone,
    payments: [{ method: "cash", amountCents: 10000 }],
  });
  assert.equal(closed.json().order.loyaltyPointsEarned, 0);
  assert.equal(
    (await accountByPhone(app, owner, phone)).pointsBalance, 100);
});
