// Regressões da revisão geral (docs/revisao-geral.md): cada teste
// aqui nasceu de um bug achado na auditoria — em especial os que só
// apareciam no Postgres (500 "erro interno") e divergiam da memória.
import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";
import { PgStore } from "../src/pg-store.js";
import { loadConfig } from "../src/config.js";

function setup() {
  const store = new MemoryStore();
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
  });
  return { store, app };
}

async function register(app: ReturnType<typeof buildApp>) {
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: {
      tenantName: "Revisão Lanches", name: "Dona",
      email: "dona@revisao.test", password: "senha-forte-123",
    },
  });
  assert.equal(res.statusCode, 201);
  const body = res.json();
  return {
    token: body.accessToken as string,
    tenantId: body.tenant.id as string,
    headers: { authorization: `Bearer ${body.accessToken}` },
  };
}

test("corpo grande demais vira 413 amigável, nunca 500", async () => {
  const { app } = setup();
  const res = await app.inject({
    method: "POST", url: "/auth/login",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ email: "x".repeat(2_000_000) }),
  });
  assert.equal(res.statusCode, 413);
  assert.match(res.json().error.message, /grandes demais/);
  await app.close();
});

test("rota inexistente responde 404 no formato da API, em português", async () => {
  const { app } = setup();
  const res = await app.inject({ method: "GET", url: "/nao-existe" });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error.code, "not_found");
  assert.match(res.json().error.message, /não encontrada/);
  await app.close();
});

test("validação 400 traz detalhe em português na mensagem", async () => {
  const { app } = setup();
  const res = await app.inject({
    method: "POST", url: "/auth/register",
    payload: { tenantName: "X", name: "Y", email: "invalido", password: "123" },
  });
  assert.equal(res.statusCode, 400);
  const { error } = res.json();
  assert.equal(error.code, "validation_error");
  assert.match(error.message, /Dados inválidos/);
  assert.doesNotMatch(error.message, /Invalid|expected|Too small/i);
  assert.ok(Array.isArray(error.details) && error.details.length > 0);
  await app.close();
});

test("excluir mesa com comanda no histórico é 409 (não 500 no Postgres)", async () => {
  const { app } = setup();
  const { tenantId, headers } = await register(app);
  const T = `/tenants/${tenantId}`;
  const table = (await app.inject({
    method: "POST", url: `${T}/tables`, headers, payload: { label: "M1" },
  })).json().table;
  const order = (await app.inject({
    method: "POST", url: `${T}/orders`, headers,
    payload: { type: "table", tableId: table.id },
  })).json().order;
  // Mesa livre sem comandas exclui normalmente.
  const free = (await app.inject({
    method: "POST", url: `${T}/tables`, headers, payload: { label: "M2" },
  })).json().table;
  assert.equal((await app.inject({
    method: "DELETE", url: `${T}/tables/${free.id}`, headers,
  })).statusCode, 204);
  // Com comanda aberta: 409 orientando desativar.
  const blocked = await app.inject({
    method: "DELETE", url: `${T}/tables/${table.id}`, headers,
  });
  assert.equal(blocked.statusCode, 409);
  assert.match(blocked.json().error.message, /desative a mesa/);
  // Mesmo depois de cancelar a comanda, o histórico segura a mesa.
  await app.inject({
    method: "POST", url: `${T}/orders/${order.id}/cancel`,
    headers, payload: { reasonCode: "cliente_desistiu" },
  });
  assert.equal((await app.inject({
    method: "DELETE", url: `${T}/tables/${table.id}`, headers,
  })).statusCode, 409);
  await app.close();
});

test("chave Pix longa demais é recusada na configuração e no QR", async () => {
  const { app, store } = setup();
  const { tenantId, headers } = await register(app);
  const T = `/tenants/${tenantId}`;
  const longKey = `${"a".repeat(100)}@exemplo.com.br`;
  const put = await app.inject({
    method: "PUT", url: `${T}/integrations/pix`, headers,
    payload: {
      provider: "static", enabled: true, config: { pixKey: longKey },
    },
  });
  assert.equal(put.statusCode, 400);
  assert.match(put.json().error.message, /Chave Pix longa demais/);
  // Chave longa já gravada (antes do limite): QR vira 409, nunca 500.
  await store.upsertIntegration(tenantId, {
    type: "pix", provider: "static", enabled: true,
    config: { pixKey: longKey }, secretRef: null,
  });
  const order = (await app.inject({
    method: "POST", url: `${T}/orders`, headers,
    payload: { type: "counter" },
  })).json().order;
  const intent = await app.inject({
    method: "POST", url: `${T}/orders/${order.id}/pix/intents`,
    headers, payload: { amountCents: 1000 },
  });
  assert.equal(intent.statusCode, 409);
  assert.match(intent.json().error.message, /Chave Pix longa demais/);
  const staticQr = await app.inject({
    method: "GET", url: `${T}/orders/${order.id}/pix/static?amountCents=1000`,
    headers,
  });
  assert.equal(staticQr.statusCode, 409);
  await app.close();
});

test("destino de impressão nunca passa de 200 caracteres (CHECK do banco)", async () => {
  const { app } = setup();
  const { tenantId, headers } = await register(app);
  const T = `/tenants/${tenantId}`;
  await app.inject({
    method: "PUT", url: `${T}/integrations/printer`, headers,
    payload: {
      provider: "escpos", enabled: true,
      config: { stations: { bill: {
        name: "n".repeat(80), address: "a".repeat(200), width: 42,
      } } },
    },
  });
  const order = (await app.inject({
    method: "POST", url: `${T}/orders`, headers,
    payload: { type: "counter" },
  })).json().order;
  const print = await app.inject({
    method: "POST", url: `${T}/orders/${order.id}/print`,
    headers, payload: { kind: "bill" },
  });
  assert.equal(print.statusCode, 201);
  assert.ok(print.json().job.destination.length <= 200);
  await app.close();
});

test("rtspUrl com caminho longo demais é 400, não 500 no banco", async () => {
  const { app } = setup();
  const { tenantId, headers } = await register(app);
  const res = await app.inject({
    method: "POST", url: `/tenants/${tenantId}/cameras`, headers,
    payload: {
      name: "Cam", rtspUrl: `rtsp://192.168.0.1/${"a".repeat(600)}`,
    },
  });
  assert.equal(res.statusCode, 400);
  assert.match(res.json().error.message, /longa demais/);
  await app.close();
});

test("quantidade de estoque/ficha que arredonda p/ zero é 400", async () => {
  const { app } = setup();
  const { tenantId, headers } = await register(app);
  const T = `/tenants/${tenantId}`;
  const ingredient = (await app.inject({
    method: "POST", url: `${T}/ingredients`, headers,
    payload: { name: "Farinha", unit: "g" },
  })).json().ingredient;
  const product = (await app.inject({
    method: "POST", url: `${T}/products`, headers,
    payload: { name: "Pão", priceCents: 100 },
  })).json().product;
  const recipe = await app.inject({
    method: "PUT", url: `${T}/products/${product.id}/recipe`, headers,
    payload: { items: [{ ingredientId: ingredient.id, quantity: 0.0001 }] },
  });
  assert.equal(recipe.statusCode, 400);
  const entry = await app.inject({
    method: "POST", url: `${T}/ingredients/${ingredient.id}/entries`,
    headers, payload: { quantity: 0.0001, totalCostCents: 100 },
  });
  assert.equal(entry.statusCode, 400);
  // 0,001 (mínimo do numeric(14,3)) continua válido.
  const ok = await app.inject({
    method: "POST", url: `${T}/ingredients/${ingredient.id}/entries`,
    headers, payload: { quantity: 0.001, totalCostCents: 100 },
  });
  assert.equal(ok.statusCode, 201);
  await app.close();
});

test("percentuais são arredondados p/ 2 casas (numeric(5,2))", async () => {
  const { app } = setup();
  const { tenantId, headers } = await register(app);
  const T = `/tenants/${tenantId}`;
  const settings = await app.inject({
    method: "PUT", url: `${T}/settings`, headers,
    payload: { serviceFeePercent: 10.555 },
  });
  assert.equal(settings.json().settings.serviceFeePercent, 10.56);
  const product = (await app.inject({
    method: "POST", url: `${T}/products`, headers,
    payload: { name: "Prato", priceCents: 10000 },
  })).json().product;
  const order = (await app.inject({
    method: "POST", url: `${T}/orders`, headers,
    payload: { type: "counter" },
  })).json().order;
  const item = (await app.inject({
    method: "POST", url: `${T}/orders/${order.id}/items`, headers,
    payload: { productId: product.id, quantity: 1 },
  })).json().item;
  for (let i = 0; i < 3; i++)
    await app.inject({
      method: "POST", url: `${T}/kds/items/${item.id}/advance`,
      headers, payload: {},
    });
  const closed = await app.inject({
    method: "POST", url: `${T}/orders/${order.id}/close`, headers,
    payload: {
      discountPercent: 33.333, discountReasonCode: "cortesia",
      payments: [{ method: "cash", amountCents: 10000 }],
    },
  });
  assert.equal(closed.statusCode, 200);
  assert.equal(closed.json().order.discountPercent, 33.33);
  await app.close();
});

test("fechar comanda acima do teto de centavos é 400, não overflow", async () => {
  const { app } = setup();
  const { tenantId, headers } = await register(app);
  const T = `/tenants/${tenantId}`;
  const product = (await app.inject({
    method: "POST", url: `${T}/products`, headers,
    payload: { name: "Caro", priceCents: 2_147_483_647 },
  })).json().product;
  const order = (await app.inject({
    method: "POST", url: `${T}/orders`, headers,
    payload: { type: "counter" },
  })).json().order;
  const item = (await app.inject({
    method: "POST", url: `${T}/orders/${order.id}/items`, headers,
    payload: { productId: product.id, quantity: 2 },
  })).json().item;
  for (let i = 0; i < 3; i++)
    await app.inject({
      method: "POST", url: `${T}/kds/items/${item.id}/advance`,
      headers, payload: {},
    });
  const closed = await app.inject({
    method: "POST", url: `${T}/orders/${order.id}/close`, headers,
    payload: { payments: [{ method: "cash", amountCents: 2_147_483_647 }] },
  });
  assert.equal(closed.statusCode, 400);
  assert.match(closed.json().error.message, /limite suportado/);
  await app.close();
});

test("login certo zera o rate-limit (não trava quem entra e sai)", async () => {
  const { app } = setup();
  await register(app);
  for (let i = 0; i < 12; i++) {
    const res = await app.inject({
      method: "POST", url: "/auth/login",
      payload: { email: "dona@revisao.test", password: "senha-forte-123" },
    });
    assert.equal(res.statusCode, 200, `login ${i + 1}`);
  }
  await app.close();
});

test("PgStore registra parsers de date/numeric/bigint", async () => {
  const store = new PgStore("postgres://u:p@localhost:1/db");
  try {
    // date volta como string crua (sem deslocar o dia por fuso).
    assert.equal(pg.types.getTypeParser(1082)("2026-12-31"), "2026-12-31");
    assert.equal(pg.types.getTypeParser(1700)("10.50"), 10.5);
    assert.equal(pg.types.getTypeParser(20)("42"), 42);
  } finally {
    await store.close();
  }
});

test("PORT inválida falha com mensagem clara na configuração", () => {
  assert.throws(
    () => loadConfig({ PORT: "abc" } as NodeJS.ProcessEnv),
    /PORT inválida/);
  assert.equal(loadConfig({ PORT: "4444" } as NodeJS.ProcessEnv).port, 4444);
});

test("smoke ponta a ponta: cadastro→catálogo→salão→comanda→KDS→caixa→Pix→dashboard→delivery→estoque→financeiro→alertas", async () => {
  const { app } = setup();
  const { tenantId, headers } = await register(app);
  const T = `/tenants/${tenantId}`;
  const call = async (
    method: string, url: string, payload?: unknown, expected = 200,
  ) => {
    const res = await app.inject({
      method: method as never, url, headers, payload: payload as never,
    });
    assert.equal(res.statusCode, expected,
      `${method} ${url}: ${res.body.slice(0, 200)}`);
    return res.json();
  };
  // Catálogo + salão
  const category = (await call("POST", `${T}/categories`,
    { name: "Lanches" }, 201)).category;
  const product = (await call("POST", `${T}/products`, {
    name: "X-Burger", priceCents: 2500, categoryId: category.id,
  }, 201)).product;
  const area = (await call("POST", `${T}/areas`,
    { name: "Salão" }, 201)).area;
  const table = (await call("POST", `${T}/tables`,
    { label: "Mesa 1", areaId: area.id }, 201)).table;
  // Estoque + ficha técnica
  const ingredient = (await call("POST", `${T}/ingredients`, {
    name: "Pão brioche", unit: "un",
    initialQuantity: 10, initialTotalCostCents: 2000,
  }, 201)).ingredient;
  await call("PUT", `${T}/products/${product.id}/recipe`,
    { items: [{ ingredientId: ingredient.id, quantity: 1 }] });
  // Caixa + comanda + KDS
  await call("POST", `${T}/cash/open`, { openingFloatCents: 10000 }, 201);
  const order = (await call("POST", `${T}/orders`,
    { type: "table", tableId: table.id }, 201)).order;
  const item = (await call("POST", `${T}/orders/${order.id}/items`,
    { productId: product.id, quantity: 2 }, 201)).item;
  for (let i = 0; i < 3; i++)
    await call("POST", `${T}/kds/items/${item.id}/advance`, {});
  // Pix simulado paga a comanda; fechamento consome o restante (0)
  await call("PUT", `${T}/integrations/pix`, {
    provider: "simulated", enabled: true,
    config: { pixKey: "loja@pix.test" },
  });
  const intent = (await call("POST",
    `${T}/orders/${order.id}/pix/intents`,
    { amountCents: 5000 }, 201)).intent;
  await call("POST", `${T}/payment-intents/${intent.id}/simulate-pay`, {});
  const closed = (await call("POST", `${T}/orders/${order.id}/close`,
    { payments: [] })).order;
  assert.equal(closed.status, "closed");
  assert.equal(closed.totalCents, 5000);
  // Estoque baixou pela ficha técnica (10 - 2)
  const ingredients = (await call("GET", `${T}/ingredients`)).ingredients;
  assert.equal(ingredients[0].stockQuantity, 8);
  // Caixa fecha conferindo
  const cash = await call("POST", `${T}/cash/close`,
    { countedCents: 10000 });
  assert.equal(cash.summary.salesTotalCents, 5000);
  // Dashboard enxerga a venda
  const dashboard = await call("GET", `${T}/dashboard?range=hoje`);
  assert.ok(JSON.stringify(dashboard).includes("5000"));
  // Delivery simulado até entregar
  const sim = await call("POST", `${T}/simulator/delivery`,
    { channelType: "ifood" }, 201);
  const deliveryId = sim.deliveryOrder.id;
  await call("POST", `${T}/delivery-orders/${deliveryId}/accept`, {});
  for (let i = 0; i < 4; i++)
    await call("POST", `${T}/delivery-orders/${deliveryId}/advance`, {});
  const delivered = (await call("GET",
    `${T}/delivery-orders/${deliveryId}`)).deliveryOrder;
  assert.equal(delivered.status, "delivered");
  // Financeiro: lançamento + DRE + export
  await call("POST", `${T}/finance/entries`, {
    type: "despesa", category: "Aluguel", amountCents: 100000,
    dueDate: "2026-12-31",
  }, 201);
  const dre = await call("GET", `${T}/finance/dre`);
  assert.ok(dre && typeof dre === "object");
  const csv = await app.inject({
    method: "GET", url: `${T}/finance/export.csv`, headers,
  });
  assert.equal(csv.statusCode, 200);
  assert.match(csv.headers["content-type"] as string, /text\/csv/);
  // Alertas pelo simulador de ocupação/câmera
  const camera = (await call("POST", `${T}/cameras`,
    { name: "Cam salão", rtspHost: "192.168.0.10", rtspPath: "/s" },
    201)).camera;
  await call("POST", `${T}/simulator/camera`,
    { cameraId: camera.id, status: "offline" });
  await call("POST", `${T}/simulator/occupancy`,
    { tableId: table.id, people: 0 }, 201);
  const alerts = await call("GET", `${T}/alerts`);
  assert.ok(Array.isArray(alerts));
  await app.close();
});
