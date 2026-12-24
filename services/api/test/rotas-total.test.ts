// TESTE TOTAL DAS ROTAS DA API (matriz rota × cenário).
//
// Enumera TODAS as rotas registradas em src/app.ts e exercita cada
// uma via app.inject + MemoryStore nos cenários: fluxo feliz
// (dono/admin/participante/link público conforme a rota), sem auth,
// token inválido, não-membro (tenant alheio), papéis baixos
// (waiter/kitchen/cashier), payload lixo de tipos, ids inexistentes
// (UUID válido e não-UUID), query lixo e entidade de outro tenant
// acessada pela rota do próprio tenant (cross-entity).
//
// O MANIFESTO abaixo é a cobertura mínima exigida: rota nova em
// src/app.ts sem entrada aqui (ou entrada órfã) QUEBRA este teste —
// quem adicionar rota precisa classificá-la e garantir que a matriz
// a exercita (payload feliz em happyPayload/prepare, papel esperado
// nas listas WAITER_OK/KITCHEN_OK/CASHIER_OK quando for do tenant).
//
// Limites honestos: MemoryStore (o PgStore é exercitado pela suíte
// existente e pela validação local com PostgreSQL; divergências
// conhecidas viram regressão aqui quando achadas). Login Google
// feliz e TOTP de login têm teste próprio (google-login.test.ts,
// totp-retention-lgpd.test.ts) porque exigem provedor/segredo
// injetado; aqui eles entram como erro tratado (503/400/401) e o
// TOTP do admin roda feliz de ponta a ponta no teste dedicado.
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";
import {
  SANDBOX_DELIVERY_WEBHOOK_SECRET, SANDBOX_WEBHOOK_SECRET,
  signWebhookPayload,
} from "../src/integrations.js";
import { SANDBOX_BILLING_WEBHOOK_SECRET } from "../src/billing.js";
import { base32Decode } from "../src/totp.js";

type App = ReturnType<typeof buildApp>;

// ------------------------------------------------------------------
// Manifesto: todas as rotas registradas (264). Ordem = registro.
// ------------------------------------------------------------------
const MANIFEST: string[] = [
  "GET /health", "POST /auth/register", "POST /auth/login",
  "POST /auth/login/totp", "GET /auth/google/config", "GET /auth/google/start",
  "GET /auth/google/callback", "POST /auth/google/exchange", "POST /auth/google/complete",
  "POST /auth/refresh", "POST /auth/logout", "GET /me",
  "GET /me/preferences", "PUT /me/preferences", "GET /tenants",
  "POST /tenants", "GET /tenants/:id/members", "POST /tenants/:id/members",
  "PATCH /tenants/:id/members/:userId", "DELETE /tenants/:id/members/:userId", "PUT /tenants/:id/members/:userId/pin",
  "DELETE /tenants/:id/members/:userId/pin", "GET /public/terminal/:slug", "POST /auth/pin-login",
  "GET /tenants/:tenantId/settings", "PUT /tenants/:tenantId/settings", "GET /tenants/:tenantId/categories",
  "POST /tenants/:tenantId/categories", "PATCH /tenants/:tenantId/categories/:id", "DELETE /tenants/:tenantId/categories/:id",
  "GET /tenants/:tenantId/products", "POST /tenants/:tenantId/products", "PATCH /tenants/:tenantId/products/:id",
  "DELETE /tenants/:tenantId/products/:id", "GET /tenants/:tenantId/modifier-groups", "POST /tenants/:tenantId/modifier-groups",
  "PATCH /tenants/:tenantId/modifier-groups/:id", "DELETE /tenants/:tenantId/modifier-groups/:id", "POST /tenants/:tenantId/modifier-groups/:id/options",
  "PATCH /tenants/:tenantId/modifier-options/:id", "DELETE /tenants/:tenantId/modifier-options/:id", "GET /tenants/:tenantId/products/:productId/combo",
  "PUT /tenants/:tenantId/products/:productId/combo", "GET /tenants/:tenantId/areas", "POST /tenants/:tenantId/areas",
  "PATCH /tenants/:tenantId/areas/:id", "DELETE /tenants/:tenantId/areas/:id", "GET /tenants/:tenantId/tables",
  "POST /tenants/:tenantId/tables", "PATCH /tenants/:tenantId/tables/:id", "DELETE /tenants/:tenantId/tables/:id",
  "POST /tenants/:tenantId/orders", "GET /tenants/:tenantId/orders", "GET /tenants/:tenantId/orders/:id",
  "POST /tenants/:tenantId/orders/:id/items", "DELETE /tenants/:tenantId/orders/:id/items/:itemId", "POST /tenants/:tenantId/orders/:id/transfer",
  "POST /tenants/:tenantId/orders/:id/request-bill", "POST /tenants/:tenantId/orders/:id/close", "POST /tenants/:tenantId/orders/:id/cancel",
  "POST /tenants/:tenantId/sync/operations", "GET /tenants/:tenantId/kds", "POST /tenants/:tenantId/kds/items/:itemId/advance",
  "GET /tenants/:tenantId/cash/current", "POST /tenants/:tenantId/cash/open", "POST /tenants/:tenantId/cash/movements",
  "POST /tenants/:tenantId/cash/close", "GET /tenants/:tenantId/tables/:id/qr-token", "POST /tenants/:tenantId/tables/:id/qr-token",
  "GET /tenants/:tenantId/tables/:id/session", "POST /tenants/:tenantId/tables/:id/close-session", "POST /tenants/:tenantId/tables/qr-print",
  "GET /public/menu/:token", "POST /public/menu/:token/join", "GET /public/menu/:token/session",
  "POST /public/menu/:token/orders", "POST /public/menu/:token/bill", "POST /public/menu/:token/loyalty/identify",
  "POST /public/menu/:token/loyalty/preview", "POST /public/menu/:token/loyalty/apply", "DELETE /public/menu/:token/loyalty/apply",
  "POST /public/menu/:token/call", "POST /public/menu/:token/pix", "GET /public/menu/:token/pix/:intentId",
  "POST /public/menu/:token/pix/:intentId/simulate-pay", "POST /tenants/:tenantId/events/ticket", "GET /tenants/:tenantId/events",
  "GET /tenants/:tenantId/integrations", "PUT /tenants/:tenantId/integrations/:type", "POST /tenants/:tenantId/orders/:id/pix/intents",
  "GET /tenants/:tenantId/orders/:id/pix/static", "GET /tenants/:tenantId/orders/:id/payment-intents", "GET /tenants/:tenantId/payment-intents/:id",
  "POST /tenants/:tenantId/payment-intents/:id/cancel", "POST /tenants/:tenantId/payment-intents/:id/simulate-pay", "POST /tenants/:tenantId/payment-intents/:id/refund",
  "POST /tenants/:tenantId/orders/:id/tef", "POST /webhooks/pix/:provider", "POST /tenants/:tenantId/orders/:id/fiscal",
  "GET /tenants/:tenantId/orders/:id/fiscal", "GET /tenants/:tenantId/fiscal-documents/:id", "GET /tenants/:tenantId/fiscal-documents/:id/danfe",
  "POST /tenants/:tenantId/fiscal-documents/:id/cancel", "POST /tenants/:tenantId/orders/:id/print", "GET /tenants/:tenantId/print-jobs",
  "PATCH /tenants/:tenantId/print-jobs/:id", "POST /tenants/:tenantId/print-jobs/:id/reprint", "GET /tenants/:tenantId/dashboard",
  "POST /tenants/:tenantId/invites", "GET /tenants/:tenantId/invites", "DELETE /tenants/:tenantId/invites/:inviteId",
  "GET /public/invites/:token", "POST /public/invites/:token/accept", "GET /admin/overview",
  "GET /admin/platform/overview", "POST /admin/billing/evaluate", "POST /admin/retention/run",
  "GET /admin/totp", "POST /admin/totp/setup", "POST /admin/totp/confirm",
  "POST /admin/totp/disable", "POST /admin/totp/recovery-codes", "GET /admin/plans",
  "POST /admin/plans", "PATCH /admin/plans/:id", "GET /admin/tenants",
  "GET /admin/tenants/:id", "PATCH /admin/tenants/:id", "POST /admin/tenants/:id/subscription",
  "POST /admin/tenants/:id/extend-trial", "POST /admin/tenants/:id/cancel-subscription", "POST /admin/tenants/:id/invoices",
  "POST /admin/invoices/:id/mark-paid", "POST /admin/invoices/:id/cancel", "POST /admin/tenants/:id/notes",
  "DELETE /admin/tenants/:id/notes/:noteId", "GET /admin/audit", "POST /admin/tenants/:id/impersonate",
  "POST /webhooks/billing/:provider", "POST /auth/forgot", "POST /auth/reset",
  "GET /tenants/:tenantId/cameras", "POST /tenants/:tenantId/cameras", "PATCH /tenants/:tenantId/cameras/:cameraId",
  "DELETE /tenants/:tenantId/cameras/:cameraId", "GET /tenants/:tenantId/camera-zones", "POST /tenants/:tenantId/camera-zones",
  "PATCH /tenants/:tenantId/camera-zones/:zoneId", "DELETE /tenants/:tenantId/camera-zones/:zoneId", "GET /tenants/:tenantId/alert-rules",
  "PUT /tenants/:tenantId/alert-rules", "GET /tenants/:tenantId/alerts", "POST /tenants/:tenantId/alerts/:alertId/ack",
  "POST /tenants/:tenantId/alerts/:alertId/resolve", "GET /tenants/:tenantId/occupancy", "GET /tenants/:tenantId/edge-devices",
  "POST /tenants/:tenantId/edge-devices", "DELETE /tenants/:tenantId/edge-devices/:deviceId", "POST /tenants/:tenantId/simulator/occupancy",
  "POST /tenants/:tenantId/simulator/camera", "POST /edge/heartbeat", "POST /edge/occupancy",
  "POST /edge/camera-status", "GET /tenants/:tenantId/delivery/channels", "POST /tenants/:tenantId/delivery/channels",
  "PATCH /tenants/:tenantId/delivery/channels/:channelId", "DELETE /tenants/:tenantId/delivery/channels/:channelId", "GET /tenants/:tenantId/delivery/couriers",
  "POST /tenants/:tenantId/delivery/couriers", "PATCH /tenants/:tenantId/delivery/couriers/:courierId", "DELETE /tenants/:tenantId/delivery/couriers/:courierId",
  "GET /tenants/:tenantId/customers", "GET /tenants/:tenantId/customers/:id", "GET /tenants/:tenantId/customers/:id/export",
  "POST /tenants/:tenantId/customers/:id/anonymize", "GET /tenants/:tenantId/delivery-orders", "GET /tenants/:tenantId/delivery-orders/:id",
  "POST /tenants/:tenantId/delivery-orders/:id/accept", "POST /tenants/:tenantId/delivery-orders/:id/reject", "POST /tenants/:tenantId/delivery-orders/:id/advance",
  "POST /tenants/:tenantId/delivery-orders/:id/cancel", "POST /tenants/:tenantId/delivery-orders/:id/assign-courier", "POST /tenants/:tenantId/simulator/delivery",
  "POST /webhooks/delivery/:channelType", "GET /tenants/:tenantId/delivery/public-token", "POST /tenants/:tenantId/delivery/public-token",
  "GET /public/delivery/:token", "POST /public/delivery/:token/loyalty/preview", "POST /public/delivery/:token/orders",
  "GET /public/delivery/:token/orders/:trackingToken", "GET /tenants/:tenantId/ingredients", "POST /tenants/:tenantId/ingredients",
  "PATCH /tenants/:tenantId/ingredients/:id", "DELETE /tenants/:tenantId/ingredients/:id", "GET /tenants/:tenantId/products/:productId/recipe",
  "PUT /tenants/:tenantId/products/:productId/recipe", "GET /tenants/:tenantId/modifier-options/:optionId/recipe", "PUT /tenants/:tenantId/modifier-options/:optionId/recipe",
  "POST /tenants/:tenantId/ingredients/:id/entries", "POST /tenants/:tenantId/ingredients/:id/movements", "GET /tenants/:tenantId/stock/movements",
  "GET /tenants/:tenantId/finance/entries", "POST /tenants/:tenantId/finance/entries", "PATCH /tenants/:tenantId/finance/entries/:id",
  "DELETE /tenants/:tenantId/finance/entries/:id", "GET /tenants/:tenantId/finance/accounts", "GET /tenants/:tenantId/finance/dre",
  "GET /tenants/:tenantId/finance/cash-flow", "GET /tenants/:tenantId/finance/sales-by-channel", "GET /tenants/:tenantId/finance/export.csv",
  "GET /tenants/:tenantId/stock/cmv", "GET /tenants/:tenantId/reports", "GET /tenants/:tenantId/reports/:report.csv",
  "GET /tenants/:tenantId/reports/accountant-package.zip", "GET /tenants/:tenantId/reservations/config", "PUT /tenants/:tenantId/reservations/config",
  "GET /tenants/:tenantId/reservations/public-token", "POST /tenants/:tenantId/reservations/public-token", "GET /tenants/:tenantId/reservations",
  "POST /tenants/:tenantId/reservations", "GET /tenants/:tenantId/reservations/:id", "PATCH /tenants/:tenantId/reservations/:id",
  "POST /tenants/:tenantId/reservations/:id/confirm", "POST /tenants/:tenantId/reservations/:id/seat", "POST /tenants/:tenantId/reservations/:id/no-show",
  "POST /tenants/:tenantId/reservations/:id/cancel", "GET /tenants/:tenantId/waitlist", "POST /tenants/:tenantId/waitlist",
  "PATCH /tenants/:tenantId/waitlist/:id", "POST /tenants/:tenantId/waitlist/call-next", "POST /tenants/:tenantId/waitlist/:id/call",
  "POST /tenants/:tenantId/waitlist/:id/requeue", "POST /tenants/:tenantId/waitlist/:id/seat", "POST /tenants/:tenantId/waitlist/:id/cancel",
  "GET /public/reservations/:token", "GET /public/reservations/:token/availability", "POST /public/reservations/:token/reservations",
  "GET /public/reservations/:token/reservations/:trackingToken", "POST /public/reservations/:token/reservations/:trackingToken/cancel", "POST /public/reservations/:token/waitlist",
  "GET /public/reservations/:token/waitlist/:trackingToken", "POST /public/reservations/:token/waitlist/:trackingToken/cancel", "GET /tenants/:tenantId/loyalty/config",
  "PUT /tenants/:tenantId/loyalty/config", "GET /tenants/:tenantId/loyalty/public-token", "POST /tenants/:tenantId/loyalty/public-token",
  "GET /tenants/:tenantId/loyalty/coupons", "POST /tenants/:tenantId/loyalty/coupons", "PATCH /tenants/:tenantId/loyalty/coupons/:id",
  "DELETE /tenants/:tenantId/loyalty/coupons/:id", "GET /tenants/:tenantId/loyalty/accounts", "POST /tenants/:tenantId/loyalty/accounts",
  "GET /tenants/:tenantId/loyalty/accounts/:id", "PATCH /tenants/:tenantId/loyalty/accounts/:id", "POST /tenants/:tenantId/loyalty/accounts/:id/adjust",
  "POST /tenants/:tenantId/loyalty/accounts/:id/access-code", "GET /tenants/:tenantId/loyalty/lapsed", "POST /tenants/:tenantId/loyalty/accounts/:id/return-coupon",
  "POST /tenants/:tenantId/loyalty/preview", "POST /tenants/:tenantId/orders/:id/benefits", "DELETE /tenants/:tenantId/orders/:id/benefits",
  "POST /tenants/:tenantId/orders/:id/identify", "GET /public/loyalty/:token", "POST /public/loyalty/:token/balance",
];

function registeredRoutes(): string[] {
  const src = readFileSync(
    new URL("../src/app.ts", import.meta.url), "utf8");
  const routes: string[] = [];
  for (const m of src.matchAll(
    /app\.(get|post|put|patch|delete)\b.*?"(\/[^"]*)"/gs))
    routes.push(`${m[1]!.toUpperCase()} ${m[2]}`);
  return routes;
}

test("manifesto cobre exatamente as rotas registradas", () => {
  const registered = registeredRoutes();
  assert.equal(new Set(registered).size, registered.length,
    "rota duplicada registrada em src/app.ts");
  assert.deepEqual([...MANIFEST].sort(), [...registered].sort(),
    "rota nova sem cobertura mínima na matriz (ou manifesto órfão): " +
    "classifique a rota e exercite na matriz de rotas-total.test.ts");
});

// Classificação por prefixo; o resto é rota de tenant.
const isAdmin = (r: string) => r.split(" ")[1]!.startsWith("/admin/");
const isTenant = (r: string) =>
  /^\/tenants\/:/.test(r.split(" ")[1]!);
const USER_ROUTES = new Set([
  "GET /me", "GET /me/preferences", "PUT /me/preferences",
  "GET /tenants", "POST /tenants",
  "POST /public/invites/:token/accept",
]);
const isProtected = (r: string) =>
  isAdmin(r) || isTenant(r) || USER_ROUTES.has(r);

// Papéis baixos: rotas de tenant que waiter/kitchen/cashier PODEM
// usar (guardas requireMembership/ORDER_STAFF/STOCK_READ/CASH_STAFF
// conferidas uma a uma). Fora da lista, o esperado é 403 exato.
const WAITER_OK = new Set([
  "GET /tenants/:id/members",
  "GET /tenants/:tenantId/settings",
  "GET /tenants/:tenantId/categories",
  "GET /tenants/:tenantId/products",
  "GET /tenants/:tenantId/modifier-groups",
  "GET /tenants/:tenantId/products/:productId/combo",
  "GET /tenants/:tenantId/areas",
  "GET /tenants/:tenantId/tables",
  "POST /tenants/:tenantId/orders",
  "GET /tenants/:tenantId/orders",
  "GET /tenants/:tenantId/orders/:id",
  "POST /tenants/:tenantId/orders/:id/items",
  "DELETE /tenants/:tenantId/orders/:id/items/:itemId",
  "POST /tenants/:tenantId/orders/:id/transfer",
  "POST /tenants/:tenantId/orders/:id/request-bill",
  "POST /tenants/:tenantId/sync/operations",
  "GET /tenants/:tenantId/kds",
  "POST /tenants/:tenantId/kds/items/:itemId/advance",
  "GET /tenants/:tenantId/tables/:id/session",
  "POST /tenants/:tenantId/events/ticket",
  "GET /tenants/:tenantId/events",
  "GET /tenants/:tenantId/integrations",
  "GET /tenants/:tenantId/orders/:id/pix/static",
  "GET /tenants/:tenantId/orders/:id/payment-intents",
  "GET /tenants/:tenantId/payment-intents/:id",
  "GET /tenants/:tenantId/orders/:id/fiscal",
  "GET /tenants/:tenantId/fiscal-documents/:id",
  "GET /tenants/:tenantId/fiscal-documents/:id/danfe",
  "POST /tenants/:tenantId/orders/:id/print",
  "GET /tenants/:tenantId/print-jobs",
  "PATCH /tenants/:tenantId/print-jobs/:id",
  "POST /tenants/:tenantId/print-jobs/:id/reprint",
  "GET /tenants/:tenantId/cameras",
  "GET /tenants/:tenantId/camera-zones",
  "GET /tenants/:tenantId/alert-rules",
  "GET /tenants/:tenantId/alerts",
  "POST /tenants/:tenantId/alerts/:alertId/ack",
  "POST /tenants/:tenantId/alerts/:alertId/resolve",
  "GET /tenants/:tenantId/occupancy",
  "GET /tenants/:tenantId/edge-devices",
  "GET /tenants/:tenantId/delivery/couriers",
  "GET /tenants/:tenantId/customers",
  "GET /tenants/:tenantId/customers/:id",
  "GET /tenants/:tenantId/delivery-orders",
  "GET /tenants/:tenantId/delivery-orders/:id",
  "POST /tenants/:tenantId/delivery-orders/:id/accept",
  "POST /tenants/:tenantId/delivery-orders/:id/reject",
  "POST /tenants/:tenantId/delivery-orders/:id/advance",
  "POST /tenants/:tenantId/delivery-orders/:id/cancel",
  "POST /tenants/:tenantId/delivery-orders/:id/assign-courier",
  "GET /tenants/:tenantId/reservations/config",
  "GET /tenants/:tenantId/reservations",
  "POST /tenants/:tenantId/reservations",
  "GET /tenants/:tenantId/reservations/:id",
  "PATCH /tenants/:tenantId/reservations/:id",
  "POST /tenants/:tenantId/reservations/:id/confirm",
  "POST /tenants/:tenantId/reservations/:id/seat",
  "POST /tenants/:tenantId/reservations/:id/no-show",
  "POST /tenants/:tenantId/reservations/:id/cancel",
  "GET /tenants/:tenantId/waitlist",
  "POST /tenants/:tenantId/waitlist",
  "PATCH /tenants/:tenantId/waitlist/:id",
  "POST /tenants/:tenantId/waitlist/call-next",
  "POST /tenants/:tenantId/waitlist/:id/call",
  "POST /tenants/:tenantId/waitlist/:id/requeue",
  "POST /tenants/:tenantId/waitlist/:id/seat",
  "POST /tenants/:tenantId/waitlist/:id/cancel",
  "GET /tenants/:tenantId/loyalty/config",
  "POST /tenants/:tenantId/loyalty/preview",
  "POST /tenants/:tenantId/orders/:id/benefits",
  "DELETE /tenants/:tenantId/orders/:id/benefits",
  "POST /tenants/:tenantId/orders/:id/identify",
]);
const KITCHEN_OK = new Set([
  "GET /tenants/:id/members",
  "GET /tenants/:tenantId/settings",
  "GET /tenants/:tenantId/categories",
  "GET /tenants/:tenantId/products",
  "GET /tenants/:tenantId/modifier-groups",
  "GET /tenants/:tenantId/products/:productId/combo",
  "GET /tenants/:tenantId/areas",
  "GET /tenants/:tenantId/tables",
  "GET /tenants/:tenantId/orders",
  "GET /tenants/:tenantId/orders/:id",
  // Sync responde 200 com a operação REJEITADA por papel dentro do
  // lote (assert específico no teste de papéis); não executa nada.
  "POST /tenants/:tenantId/sync/operations",
  "GET /tenants/:tenantId/kds",
  "POST /tenants/:tenantId/kds/items/:itemId/advance",
  "GET /tenants/:tenantId/tables/:id/session",
  "POST /tenants/:tenantId/events/ticket",
  "GET /tenants/:tenantId/events",
  "GET /tenants/:tenantId/integrations",
  "GET /tenants/:tenantId/orders/:id/pix/static",
  "GET /tenants/:tenantId/orders/:id/payment-intents",
  "GET /tenants/:tenantId/payment-intents/:id",
  "GET /tenants/:tenantId/orders/:id/fiscal",
  "GET /tenants/:tenantId/fiscal-documents/:id",
  "GET /tenants/:tenantId/fiscal-documents/:id/danfe",
  "GET /tenants/:tenantId/print-jobs",
  "PATCH /tenants/:tenantId/print-jobs/:id",
  "GET /tenants/:tenantId/cameras",
  "GET /tenants/:tenantId/camera-zones",
  "GET /tenants/:tenantId/alert-rules",
  "GET /tenants/:tenantId/alerts",
  "POST /tenants/:tenantId/alerts/:alertId/ack",
  "POST /tenants/:tenantId/alerts/:alertId/resolve",
  "GET /tenants/:tenantId/occupancy",
  "GET /tenants/:tenantId/edge-devices",
  "GET /tenants/:tenantId/ingredients",
  "GET /tenants/:tenantId/products/:productId/recipe",
  "GET /tenants/:tenantId/modifier-options/:optionId/recipe",
]);
const CASHIER_OK = new Set([
  ...WAITER_OK,
  "POST /tenants/:tenantId/orders/:id/close",
  "GET /tenants/:tenantId/cash/current",
  "POST /tenants/:tenantId/cash/open",
  "POST /tenants/:tenantId/cash/movements",
  "POST /tenants/:tenantId/cash/close",
  "POST /tenants/:tenantId/tables/:id/close-session",
  "POST /tenants/:tenantId/orders/:id/pix/intents",
  "POST /tenants/:tenantId/payment-intents/:id/cancel",
  "POST /tenants/:tenantId/payment-intents/:id/simulate-pay",
  "POST /tenants/:tenantId/orders/:id/tef",
  "POST /tenants/:tenantId/orders/:id/fiscal",
  "GET /tenants/:tenantId/dashboard",
  "GET /tenants/:tenantId/ingredients",
  "GET /tenants/:tenantId/products/:productId/recipe",
  "GET /tenants/:tenantId/modifier-options/:optionId/recipe",
]);

// Rotas POST/PUT/PATCH sem schema de corpo (ação pura: o corpo é
// ignorado por desenho). Payload lixo nelas não é 400 — é a ação
// executando com authz normal. Todas as demais com corpo têm schema
// e lixo de tipos tem que ser 400.
const NO_BODY_ROUTES = new Set([
  "POST /tenants/:tenantId/orders/:id/request-bill",
  "POST /tenants/:tenantId/kds/items/:itemId/advance",
  "POST /tenants/:tenantId/tables/:id/qr-token",
  "POST /public/menu/:token/pix",
  "POST /public/menu/:token/pix/:intentId/simulate-pay",
  "POST /tenants/:tenantId/events/ticket",
  "POST /tenants/:tenantId/payment-intents/:id/cancel",
  "POST /tenants/:tenantId/payment-intents/:id/simulate-pay",
  "POST /tenants/:tenantId/payment-intents/:id/refund",
  "POST /tenants/:tenantId/print-jobs/:id/reprint",
  "POST /public/invites/:token/accept",
  "POST /admin/billing/evaluate",
  "POST /admin/retention/run",
  "POST /admin/tenants/:id/cancel-subscription",
  "POST /admin/invoices/:id/cancel",
  "POST /admin/tenants/:id/impersonate",
  "POST /tenants/:tenantId/alerts/:alertId/resolve",
  "POST /tenants/:tenantId/customers/:id/anonymize",
  "POST /tenants/:tenantId/delivery-orders/:id/accept",
  "POST /tenants/:tenantId/delivery/public-token",
  "POST /tenants/:tenantId/reservations/public-token",
  "POST /tenants/:tenantId/reservations/:id/confirm",
  "POST /tenants/:tenantId/waitlist/:id/call",
  "POST /tenants/:tenantId/waitlist/:id/requeue",
  "POST /public/reservations/:token/reservations/:trackingToken/cancel",
  "POST /public/reservations/:token/waitlist/:trackingToken/cancel",
  "POST /tenants/:tenantId/loyalty/public-token",
  "POST /tenants/:tenantId/loyalty/accounts/:id/access-code",
]);
// GET com schema de query: query lixo tem que ser 400. Nas demais o
// parâmetro desconhecido é ignorado (200), comportamento aceito.
const QUERY_SCHEMA_ROUTES = new Set([
  "GET /tenants/:tenantId/products",
  "GET /tenants/:tenantId/tables",
  "GET /tenants/:tenantId/orders",
  "GET /tenants/:tenantId/kds",
  "GET /tenants/:tenantId/orders/:id/pix/static",
  "GET /tenants/:tenantId/print-jobs",
  "GET /tenants/:tenantId/dashboard",
  "GET /admin/tenants",
  "GET /admin/audit",
  "GET /tenants/:tenantId/alerts",
  "GET /tenants/:tenantId/customers",
  "GET /tenants/:tenantId/delivery-orders",
  "GET /tenants/:tenantId/stock/movements",
  "GET /tenants/:tenantId/finance/entries",
  "GET /tenants/:tenantId/finance/accounts",
  "GET /tenants/:tenantId/finance/dre",
  "GET /tenants/:tenantId/finance/cash-flow",
  "GET /tenants/:tenantId/finance/sales-by-channel",
  "GET /tenants/:tenantId/finance/export.csv",
  "GET /tenants/:tenantId/stock/cmv",
  "GET /tenants/:tenantId/reports",
  "GET /tenants/:tenantId/reports/:report.csv",
  "GET /tenants/:tenantId/reports/accountant-package.zip",
  "GET /tenants/:tenantId/reservations",
  "GET /tenants/:tenantId/waitlist",
  "GET /public/reservations/:token/availability",
  "GET /tenants/:tenantId/loyalty/accounts",
  "GET /tenants/:tenantId/loyalty/lapsed",
]);

// ------------------------------------------------------------------
// Seed rico: dono + papéis + não-membro + admin + entidades de todas
// as famílias + tokens públicos + participante do QR.
// ------------------------------------------------------------------
let seq = 0;
async function seed() {
  seq += 1;
  const store = new MemoryStore();
  const sentResets: { to: string; token: string }[] = [];
  const app = buildApp(store, {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    emailAdapter: {
      async sendPasswordReset(input: any) {
        sentResets.push({ to: input.to, token: input.token });
      },
    },
  });
  const reg = async (tenantName: string, email: string) => {
    const r = await app.inject({
      method: "POST", url: "/auth/register",
      payload: {
        tenantName, name: `Pessoa ${email}`, email,
        password: "senha-forte-123",
      },
    });
    assert.equal(r.statusCode, 201, r.body);
    const b = r.json();
    return { ...b, email, auth: { authorization: `Bearer ${b.accessToken}` } };
  };
  const owner = await reg(`Bar Matriz ${seq}`, `dono${seq}@exemplo.com`);
  const waiter = await reg(`Bar Garcom ${seq}`, `garcom${seq}@exemplo.com`);
  const kitchen = await reg(`Bar Cozinha ${seq}`, `cozinha${seq}@exemplo.com`);
  const cashier = await reg(`Bar Caixa ${seq}`, `caixa${seq}@exemplo.com`);
  const outsider = await reg(`Bar Fora ${seq}`, `fora${seq}@exemplo.com`);
  const admin = await reg(`Bar Admin ${seq}`, `admin${seq}@exemplo.com`);
  const sacrificial = await reg(
    `Bar Sacrificio ${seq}`, `sacrificio${seq}@exemplo.com`);
  const invited = await reg(
    `Bar Convidado ${seq}`, `convidado${seq}@exemplo.com`);
  await store.setPlatformRole(admin.user.id, "admin");
  const T = `/tenants/${owner.tenant.id}`;
  const call = (method: string, url: string, auth: any,
    payload?: any, headers: any = {}) =>
    app.inject({
      method: method as any, url,
      headers: { ...(auth ?? {}), ...headers }, payload,
    });
  const must = async (method: string, url: string, auth: any,
    payload?: any, headers: any = {}) => {
    const r = await call(method, url, auth, payload, headers);
    assert.ok(r.statusCode < 300,
      `seed ${method} ${url} -> ${r.statusCode} ${r.body}`);
    return r;
  };
  for (const [person, role] of [
    [waiter, "waiter"], [kitchen, "kitchen"], [cashier, "cashier"],
    [sacrificial, "cashier"],
  ] as const)
    await must("POST", `${T}/members`, owner.auth,
      { email: person.email, role });
  // Dono também é gerente do tenant do outsider: cross-entity usa
  // entidade do tenant A pela rota do tenant B (membro dos dois).
  await must("POST", `/tenants/${outsider.tenant.id}/members`,
    outsider.auth, { email: owner.email, role: "manager" });

  const category = (await must("POST", `${T}/categories`, owner.auth,
    { name: "Bebidas" })).json().category;
  const product = (await must("POST", `${T}/products`, owner.auth,
    { name: "Suco", priceCents: 1000, categoryId: category.id }))
    .json().product;
  const product2 = (await must("POST", `${T}/products`, owner.auth,
    { name: "Bolo", priceCents: 1500 })).json().product;
  const group = (await must("POST", `${T}/modifier-groups`, owner.auth,
    { name: "Extras", productIds: [product.id] })).json().group;
  const option = (await must(
    "POST", `${T}/modifier-groups/${group.id}/options`, owner.auth,
    { name: "Gelo", priceCents: 100 })).json().option;
  const area = (await must("POST", `${T}/areas`, owner.auth,
    { name: "Salão" })).json().area;
  const table = (await must("POST", `${T}/tables`, owner.auth,
    { label: "M1", seats: 4, areaId: area.id })).json().table;
  const table2 = (await must("POST", `${T}/tables`, owner.auth,
    { label: "M2", seats: 2, areaId: area.id })).json().table;
  const order = (await must("POST", `${T}/orders`, owner.auth,
    { type: "table", tableId: table.id })).json().order;
  const item = (await must(
    "POST", `${T}/orders/${order.id}/items`, owner.auth,
    { productId: product.id, quantity: 2 })).json().item;
  await must("PUT", `${T}/integrations/pix`, owner.auth, {
    provider: "simulated", enabled: true,
    config: {
      pixKey: "loja@exemplo.com", merchantName: "Bar",
      merchantCity: "Sao Paulo",
    },
  });
  await must("PUT", `${T}/integrations/fiscal`, owner.auth,
    { provider: "simulated", enabled: true, config: {} });
  await must("PUT", `${T}/integrations/tef`, owner.auth,
    { provider: "simulated", enabled: true, config: {} });
  await must("PUT", `${T}/integrations/printer`, owner.auth,
    { provider: "escpos", enabled: true, config: {} });
  const intent = (await must(
    "POST", `${T}/orders/${order.id}/pix/intents`, owner.auth,
    { amountCents: 500 })).json().intent;
  const closedOrder = (await must("POST", `${T}/orders`, owner.auth,
    { type: "counter" })).json().order;
  const closedItem = (await must(
    "POST", `${T}/orders/${closedOrder.id}/items`, owner.auth,
    { productId: product.id, quantity: 1 })).json().item;
  for (let i = 0; i < 3; i++)
    await must("POST", `${T}/kds/items/${closedItem.id}/advance`,
      owner.auth, {});
  await must("POST", `${T}/orders/${closedOrder.id}/close`, owner.auth,
    { payments: [{ method: "cash", amountCents: 100000 }] });
  const fiscal = (await must(
    "POST", `${T}/orders/${closedOrder.id}/fiscal`, owner.auth, {}))
    .json().document;
  const printJob = (await must(
    "POST", `${T}/orders/${order.id}/print`, owner.auth,
    { kind: "kitchen" })).json().job;
  const inviteRes = await must("POST", `${T}/invites`, owner.auth,
    { email: invited.email, role: "waiter" });
  const invite = {
    ...inviteRes.json().invite, token: inviteRes.json().token,
  };
  const camera = (await must("POST", `${T}/cameras`, owner.auth,
    { name: "Cam 1" })).json().camera;
  const zone = (await must("POST", `${T}/camera-zones`, owner.auth, {
    cameraId: camera.id, tableId: table.id,
    polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
  })).json().zone;
  const edge = (await must("POST", `${T}/edge-devices`, owner.auth,
    { name: "Mini-PC" })).json();
  const channel = (await must(
    "POST", `${T}/delivery/channels`, owner.auth,
    { type: "ifood", enabled: true, config: { merchantId: "loja-123" } }))
    .json().channel;
  const courier = (await must(
    "POST", `${T}/delivery/couriers`, owner.auth,
    { name: "Motoboy", phone: "11999998888" })).json().courier;
  const ingredient = (await must("POST", `${T}/ingredients`, owner.auth, {
    name: "Laranja", unit: "un", initialQuantity: 100,
    initialTotalCostCents: 5000,
  })).json().ingredient;
  const finEntry = (await must("POST", `${T}/finance/entries`, owner.auth, {
    type: "despesa", category: "Aluguel", amountCents: 100000,
    dueDate: "2026-12-31",
  })).json().entry;
  const future = new Date(Date.now() + 2 * 86400e3).toISOString();
  const reservation = (await must("POST", `${T}/reservations`, owner.auth, {
    name: "Cliente Reserva", phone: "11988887777", partySize: 2,
    reservedAt: future,
  })).json().reservation;
  const waitlist = (await must("POST", `${T}/waitlist`, owner.auth, {
    name: "Cliente Fila", phone: "11977776666", partySize: 3,
  })).json().entry;
  const coupon = (await must("POST", `${T}/loyalty/coupons`, owner.auth, {
    code: "BEMVINDO10", discountType: "percent", discountValue: 10,
  })).json().coupon;
  const loyalty = (await must("POST", `${T}/loyalty/accounts`, owner.auth,
    { phone: "11966665555", name: "Fiel" })).json().account;
  const menuToken = (await must(
    "POST", `${T}/tables/${table.id}/qr-token`, owner.auth, {}))
    .json().token;
  const participantToken = (await must(
    "POST", `/public/menu/${menuToken}/join`, null,
    { name: "Cliente QR" })).json().participantToken;
  const deliveryToken = (await must(
    "POST", `${T}/delivery/public-token`, owner.auth, {})).json().token;
  const reservationsToken = (await must(
    "POST", `${T}/reservations/public-token`, owner.auth, {}))
    .json().token;
  const loyaltyToken = (await must(
    "POST", `${T}/loyalty/public-token`, owner.auth, {})).json().token;
  const loyaltyCode = (await must(
    "POST", `${T}/loyalty/accounts/${loyalty.id}/access-code`,
    owner.auth, {})).json().accessCode;
  const availDate = new Date(Date.now() + 2 * 86400e3)
    .toISOString().slice(0, 10);
  const avail = (await must("GET",
    `/public/reservations/${reservationsToken}/availability` +
    `?date=${availDate}&partySize=2`, null)).json();
  const slotStartsAt =
    (avail.slots ?? []).find((x: any) => x.available)?.startsAt ?? future;
  const reservationTracking = (await must(
    "POST", `/public/reservations/${reservationsToken}/reservations`,
    null, {
      name: "Cliente Publico", phone: "11912121212", partySize: 2,
      reservedAt: slotStartsAt,
    })).json().trackingToken;
  const waitlistTracking = (await must(
    "POST", `/public/reservations/${reservationsToken}/waitlist`, null,
    { name: "Fila Publica", phone: "11913131313", partySize: 2 }))
    .json().trackingToken;
  const pubOrder = await must(
    "POST", `/public/delivery/${deliveryToken}/orders`, null, {
      name: "Cliente Delivery", phone: "11955554444",
      fulfillment: "pickup",
      items: [{ productId: product.id, quantity: 1 }],
    });
  const deliveryTracking = pubOrder.json().trackingToken;
  const deliveryOrder = (await must(
    "GET", `${T}/delivery-orders`, owner.auth))
    .json().deliveryOrders[0];
  const customer = (await must("GET", `${T}/customers`, owner.auth))
    .json().customers[0];
  await must("PUT", `${T}/alert-rules`, owner.auth, {
    rules: [{ type: "esperando_atendimento", thresholdMinutes: 0 }],
  });
  await must("POST", `${T}/simulator/occupancy`, owner.auth,
    { tableId: table2.id, people: 3 });
  const alert = (await must("GET", `${T}/alerts?status=all`, owner.auth))
    .json()[0];
  assert.ok(alert, "seed deveria ter gerado um alerta");
  const plan = (await must("POST", "/admin/plans", admin.auth, {
    name: `Plano X${seq}`, slug: `plano-x${seq}`, priceCents: 5000,
  })).json().plan;
  const invoice = (await must(
    "POST", `/admin/tenants/${owner.tenant.id}/invoices`, admin.auth,
    { amountCents: 5000 })).json().invoice;
  const note = (await must(
    "POST", `/admin/tenants/${owner.tenant.id}/notes`, admin.auth,
    { body: "nota teste" })).json().note;
  const ticket = (await must("POST", `${T}/events/ticket`, owner.auth, {}))
    .json().ticket;
  await must("PUT",
    `/tenants/${owner.tenant.id}/members/${waiter.user.id}/pin`,
    owner.auth, { pin: "12345678" });

  return {
    store, app, sentResets, owner, waiter, kitchen, cashier, outsider,
    admin, sacrificial, invited, T, category, product, product2, group,
    option, area, table, table2, order, item, intent, fiscal, printJob,
    invite, camera, zone, edge, channel, courier, ingredient, finEntry,
    reservation, waitlist, coupon, loyalty, menuToken, participantToken,
    deliveryToken, reservationsToken, loyaltyToken, loyaltyCode,
    slotStartsAt, reservationTracking, waitlistTracking,
    deliveryTracking, deliveryOrder, customer, alert, plan, invoice,
    note, ticket, call, must,
    // Estado capturado durante a matriz feliz (rotações etc.).
    state: {} as Record<string, any>,
  };
}
type Seed = Awaited<ReturnType<typeof seed>>;

function urlFor(s: Seed, path: string, mode: string): string {
  const bogusUuid = randomUUID();
  const real = mode !== "bogus";
  const pick = (v: any) => real ? String(v ?? bogusUuid) : bogusUuid;
  const tok = (v: any) =>
    real ? String(v ?? "token-inexistente-123456")
      : "token-inexistente-123456";
  let p = path;
  p = p.replace(/\/tenants\/:id\//, `/tenants/${pick(s.owner.tenant.id)}/`);
  p = p.replace(":tenantId", pick(s.owner.tenant.id));
  const idBySegment: Record<string, any> = {
    categories: s.category?.id, products: s.product?.id,
    "modifier-groups": s.group?.id, "modifier-options": s.option?.id,
    areas: s.area?.id, tables: s.table?.id, orders: s.order?.id,
    "payment-intents": s.intent?.id,
    "fiscal-documents": s.fiscal?.id, "print-jobs": s.printJob?.id,
    customers: s.customer?.id, "delivery-orders": s.deliveryOrder?.id,
    ingredients: s.ingredient?.id, entries: s.finEntry?.id,
    reservations: s.reservation?.id, waitlist: s.waitlist?.id,
    coupons: s.coupon?.id, accounts: s.loyalty?.id,
    plans: s.plan?.id, invoices: s.invoice?.id,
    tenants: s.owner.tenant.id,
  };
  p = p.replace(/\/([a-z-]+)\/:id\b/g,
    (_m, seg) => `/${seg}/${pick(idBySegment[seg])}`);
  p = p.replace(":userId", pick(s.sacrificial.user.id));
  p = p.replace(":productId", pick(s.product?.id));
  p = p.replace(":optionId", pick(s.option?.id));
  p = p.replace(":itemId", pick(s.item?.id));
  p = p.replace(":inviteId", pick(s.invite?.id));
  p = p.replace(":noteId", pick(s.note?.id));
  p = p.replace(":cameraId", pick(s.camera?.id));
  p = p.replace(":zoneId", pick(s.zone?.id));
  p = p.replace(":alertId", pick(s.alert?.id));
  p = p.replace(":deviceId", pick(s.edge?.device?.id));
  p = p.replace(":channelId", pick(s.channel?.id));
  p = p.replace(":courierId", pick(s.courier?.id));
  p = p.replace(":intentId",
    pick(s.state.menuIntentId ?? s.intent?.id));
  p = p.replace(":slug",
    real ? s.owner.tenant.slug : "slug-inexistente-xyz");
  p = p.replace(":type", real ? "pix" : "tipo-lixo");
  p = p.replace(":provider", real ? "simulated" : "provedor-lixo");
  p = p.replace(":channelType", real ? "ifood" : "canal-lixo");
  p = p.replace(":report", real ? "abc" : "relatorio-lixo");
  if (p.includes("/public/menu/"))
    p = p.replace(":token", tok(s.state.menuToken ?? s.menuToken));
  else if (p.includes("/public/delivery/"))
    p = p.replace(":token", tok(s.state.deliveryToken ?? s.deliveryToken));
  else if (p.includes("/public/reservations/"))
    p = p.replace(":token",
      tok(s.state.reservationsToken ?? s.reservationsToken));
  else if (p.includes("/public/loyalty/"))
    p = p.replace(":token", tok(s.state.loyaltyToken ?? s.loyaltyToken));
  else if (p.includes("/public/invites/"))
    p = p.replace(":token", tok(s.state.inviteToken ?? s.invite?.token));
  p = p.replace(":trackingToken", tok(
    path.includes("delivery") ? s.deliveryTracking
      : path.includes("waitlist")
        ? (s.state.waitlistTracking ?? s.waitlistTracking)
        : (s.state.reservationTracking ?? s.reservationTracking)));
  if (mode === "cross")
    p = p.replace(s.owner.tenant.id, s.outsider.tenant.id);
  if (mode === "paramgarbage") {
    p = p.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, "lixo-nao-uuid");
    for (const known of [
      s.owner.tenant.slug, s.menuToken, s.deliveryToken,
      s.reservationsToken, s.loyaltyToken, s.invite?.token,
      s.deliveryTracking, s.reservationTracking, s.waitlistTracking,
    ])
      if (known) p = p.split(known).join("lixo-nao-token");
    if (path.includes(":type")) p = p.replace("/pix", "/tipo-lixo");
    if (path.includes(":provider"))
      p = p.replace("/simulated", "/provedor-lixo");
    if (path.includes(":channelType"))
      p = p.replace("/ifood", "/canal-lixo");
    if (path.includes(":report")) p = p.replace("/abc", "/lixo");
  }
  return p;
}

function happyPayload(s: Seed, route: string): any {
  const [method] = route.split(" ");
  if (method === "GET") return undefined;
  const future = new Date(Date.now() + 3 * 86400e3).toISOString();
  const uniq = randomUUID().slice(0, 6);
  const map: Record<string, any> = {
    "POST /auth/register": {
      tenantName: `Novo Bar ${uniq}`, name: "Novo",
      email: `novo${uniq}@exemplo.com`, password: "senha-forte-123",
    },
    "POST /auth/login": {
      email: s.owner.email, password: "senha-forte-123",
    },
    "POST /auth/login/totp": {
      challengeToken: "lixo-lixo-lixo", code: "123456",
    },
    "POST /auth/google/exchange": { ticket: "lixo-lixo-lixo-lixo" },
    "POST /auth/google/complete": {
      ticket: "lixo-lixo-lixo-lixo", tenantName: "Bar Google",
    },
    "POST /auth/refresh": { refreshToken: s.owner.refreshToken },
    "POST /auth/logout": { refreshToken: "token-qualquer-123456" },
    "PUT /me/preferences": { sidebarCollapsed: true },
    "POST /tenants": { name: `Filial ${uniq}` },
    "POST /tenants/:id/members": {
      email: s.outsider.email, role: "cashier",
    },
    "PATCH /tenants/:id/members/:userId": { role: "waiter" },
    "PUT /tenants/:id/members/:userId/pin": { pin: "87654321" },
    "POST /auth/pin-login": {
      tenantSlug: s.owner.tenant.slug, pin: "12345678",
    },
    "PUT /tenants/:tenantId/settings": { displayName: "Bar Matriz" },
    "POST /tenants/:tenantId/categories": { name: `Cat ${uniq}` },
    "PATCH /tenants/:tenantId/categories/:id": { name: "Bebidas 2" },
    "POST /tenants/:tenantId/products": {
      name: `Prod ${uniq}`, priceCents: 500,
    },
    "PATCH /tenants/:tenantId/products/:id": { priceCents: 1100 },
    "POST /tenants/:tenantId/modifier-groups": { name: `Grupo ${uniq}` },
    "PATCH /tenants/:tenantId/modifier-groups/:id": { name: "Extras 2" },
    "POST /tenants/:tenantId/modifier-groups/:id/options": {
      name: `Op ${uniq}`, priceCents: 50,
    },
    "PATCH /tenants/:tenantId/modifier-options/:id": { priceCents: 120 },
    "PUT /tenants/:tenantId/products/:productId/combo": {
      components: [{ componentProductId: s.product2.id, quantity: 1 }],
    },
    "POST /tenants/:tenantId/areas": { name: `Area ${uniq}` },
    "PATCH /tenants/:tenantId/areas/:id": { name: "Salão 2" },
    "POST /tenants/:tenantId/tables": {
      label: `M${Math.floor(Math.random() * 900 + 100)}`, seats: 2,
    },
    "PATCH /tenants/:tenantId/tables/:id": { seats: 5 },
    "POST /tenants/:tenantId/orders": { type: "counter" },
    "POST /tenants/:tenantId/orders/:id/items": {
      productId: s.product2.id, quantity: 1,
    },
    "DELETE /tenants/:tenantId/orders/:id/items/:itemId": {
      reasonText: "teste matriz",
    },
    "POST /tenants/:tenantId/orders/:id/transfer": {
      tableId: s.table2.id,
    },
    "POST /tenants/:tenantId/orders/:id/close": {
      payments: [{ method: "cash", amountCents: 100000 }],
    },
    "POST /tenants/:tenantId/orders/:id/cancel": {
      reasonText: "teste matriz",
    },
    "POST /tenants/:tenantId/sync/operations": {
      operations: [{
        clientOperationId: randomUUID(), kind: "order.create",
        payload: { type: "counter" },
      }],
    },
    "POST /tenants/:tenantId/cash/open": { openingFloatCents: 5000 },
    "POST /tenants/:tenantId/cash/movements": {
      kind: "supply", amountCents: 1000,
    },
    "POST /tenants/:tenantId/cash/close": { countedCents: 10000 },
    "POST /tenants/:tenantId/tables/:id/close-session": {
      method: "cash",
    },
    "POST /tenants/:tenantId/tables/qr-print": {},
    "POST /public/menu/:token/join": { name: "Outro Cliente" },
    "POST /public/menu/:token/orders": {
      items: [{ productId: s.product.id, quantity: 1 }],
    },
    "POST /public/menu/:token/bill": {},
    "POST /public/menu/:token/loyalty/identify": {
      phone: "11966665555",
    },
    "POST /public/menu/:token/loyalty/preview": {
      phone: "11966665555", couponCode: "BEMVINDO10",
    },
    "POST /public/menu/:token/loyalty/apply": {
      phone: "11966665555", couponCode: "BEMVINDO10",
    },
    "POST /public/menu/:token/call": { kind: "waiter" },
    "PUT /tenants/:tenantId/integrations/:type": {
      provider: "simulated", enabled: true,
      config: { pixKey: "loja@exemplo.com" },
    },
    "POST /tenants/:tenantId/orders/:id/pix/intents": {
      amountCents: 100,
    },
    "POST /tenants/:tenantId/orders/:id/tef": { amountCents: 100 },
    "POST /tenants/:tenantId/fiscal-documents/:id/cancel": {
      reason: "teste",
    },
    "POST /tenants/:tenantId/orders/:id/print": { kind: "bill" },
    "PATCH /tenants/:tenantId/print-jobs/:id": { status: "printed" },
    "POST /tenants/:tenantId/invites": {
      email: `conv${uniq}@exemplo.com`, role: "waiter",
    },
    "POST /admin/totp/setup": { password: "senha-forte-123" },
    "POST /admin/plans": {
      name: "Plano Y", slug: `plano-y-${uniq}`, priceCents: 1000,
    },
    "PATCH /admin/plans/:id": { priceCents: 6000 },
    "PATCH /admin/tenants/:id": { status: "active" },
    "POST /admin/tenants/:id/subscription": { planSlug: "trial" },
    "POST /admin/tenants/:id/extend-trial": { days: 7 },
    "POST /admin/tenants/:id/invoices": { amountCents: 1000 },
    "POST /admin/invoices/:id/mark-paid": {},
    "POST /admin/tenants/:id/notes": { body: "outra nota" },
    "POST /auth/forgot": { email: s.sacrificial.email },
    "POST /auth/reset": {
      token: s.state.resetToken ?? "token-lixo-123456789",
      newPassword: "nova-senha-123",
    },
    "POST /tenants/:tenantId/cameras": { name: `Cam ${uniq}` },
    "PATCH /tenants/:tenantId/cameras/:cameraId": { name: "Cam 1b" },
    "POST /tenants/:tenantId/camera-zones": {
      cameraId: s.camera.id, tableId: s.table2.id,
      polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
    },
    "PATCH /tenants/:tenantId/camera-zones/:zoneId": {
      polygon: [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0, y: 0.5 }],
    },
    "PUT /tenants/:tenantId/alert-rules": {
      rules: [{ type: "mesa_vaga", enabled: true }],
    },
    "POST /tenants/:tenantId/alerts/:alertId/ack": {},
    "POST /tenants/:tenantId/edge-devices": { name: `Edge ${uniq}` },
    "POST /tenants/:tenantId/simulator/occupancy": {
      tableId: s.table.id, people: 2,
    },
    "POST /tenants/:tenantId/simulator/camera": {
      cameraId: s.camera.id, status: "online",
    },
    "POST /edge/heartbeat": { version: "1.0.0" },
    "POST /edge/occupancy": { tableId: s.table.id, people: 2 },
    "POST /edge/camera-status": {
      cameraId: s.camera.id, status: "online",
    },
    "POST /tenants/:tenantId/delivery/channels": {
      type: "99food", enabled: true,
    },
    "PATCH /tenants/:tenantId/delivery/channels/:channelId": {
      enabled: true,
    },
    "POST /tenants/:tenantId/delivery/couriers": {
      name: `Courier ${uniq}`,
    },
    "PATCH /tenants/:tenantId/delivery/couriers/:courierId": {
      name: "Motoboy 2",
    },
    "POST /tenants/:tenantId/delivery-orders/:id/reject": {
      reasonText: "teste",
    },
    "POST /tenants/:tenantId/delivery-orders/:id/advance": {},
    "POST /tenants/:tenantId/delivery-orders/:id/cancel": {
      reasonText: "teste",
    },
    "POST /tenants/:tenantId/delivery-orders/:id/assign-courier": {
      courierId: s.courier.id,
    },
    "POST /tenants/:tenantId/simulator/delivery": {
      channelType: "ifood",
    },
    "POST /public/delivery/:token/loyalty/preview": {
      phone: "11966665555", couponCode: "BEMVINDO10",
      items: [{ productId: s.product.id, quantity: 1 }],
    },
    "POST /public/delivery/:token/orders": {
      name: "Cliente 2", phone: "11944443333", fulfillment: "pickup",
      items: [{ productId: s.product.id, quantity: 1 }],
    },
    "POST /tenants/:tenantId/ingredients": {
      name: `Ing ${uniq}`, unit: "g",
    },
    "PATCH /tenants/:tenantId/ingredients/:id": { name: "Laranja 2" },
    "PUT /tenants/:tenantId/products/:productId/recipe": {
      items: [{ ingredientId: s.ingredient.id, quantity: 1 }],
    },
    "PUT /tenants/:tenantId/modifier-options/:optionId/recipe": {
      items: [{ ingredientId: s.ingredient.id, quantity: 1 }],
    },
    "POST /tenants/:tenantId/ingredients/:id/entries": {
      quantity: 10, totalCostCents: 500,
    },
    "POST /tenants/:tenantId/ingredients/:id/movements": {
      type: "ajuste", quantity: -1, reason: "contagem",
    },
    "POST /tenants/:tenantId/finance/entries": {
      type: "receita", category: "Outros", amountCents: 1000,
      dueDate: "2026-12-31",
    },
    "PATCH /tenants/:tenantId/finance/entries/:id": {
      amountCents: 110000,
    },
    "PUT /tenants/:tenantId/reservations/config": {
      reservationsEnabled: true,
    },
    "POST /tenants/:tenantId/reservations": {
      name: `Res ${uniq}`,
      phone: `119${Math.floor(10000000 + Math.random() * 89999999)}`,
      partySize: 2,
      reservedAt: future,
    },
    "PATCH /tenants/:tenantId/reservations/:id": { partySize: 4 },
    "POST /tenants/:tenantId/reservations/:id/no-show": { force: true },
    "POST /tenants/:tenantId/reservations/:id/cancel": {},
    "POST /tenants/:tenantId/waitlist": {
      name: `Fila ${uniq}`,
      phone: `119${Math.floor(10000000 + Math.random() * 89999999)}`,
      partySize: 2,
    },
    "PATCH /tenants/:tenantId/waitlist/:id": { partySize: 5 },
    "POST /tenants/:tenantId/waitlist/call-next": {},
    "POST /public/reservations/:token/reservations": {
      name: "Pub Res", phone: "11911110000", partySize: 2,
      reservedAt: s.slotStartsAt,
    },
    "POST /public/reservations/:token/waitlist": {
      name: "Pub Fila", phone: "11900009999", partySize: 2,
    },
    "PUT /tenants/:tenantId/loyalty/config": { enabled: true },
    "POST /tenants/:tenantId/loyalty/coupons": {
      code: `CUP${uniq.toUpperCase()}`, discountType: "fixed",
      discountValue: 500,
    },
    "PATCH /tenants/:tenantId/loyalty/coupons/:id": {
      discountValue: 15,
    },
    "POST /tenants/:tenantId/loyalty/accounts": {
      phone: `119${Math.floor(10000000 + Math.random() * 89999999)}`,
      name: "Novo Fiel",
    },
    "PATCH /tenants/:tenantId/loyalty/accounts/:id": { name: "Fiel 2" },
    "POST /tenants/:tenantId/loyalty/accounts/:id/adjust": {
      points: 100, reason: "bonus teste",
    },
    "POST /tenants/:tenantId/loyalty/accounts/:id/return-coupon": {},
    "POST /tenants/:tenantId/loyalty/preview": {
      phone: "11966665555", subtotalCents: 2000,
      couponCode: "BEMVINDO10",
    },
    "POST /tenants/:tenantId/orders/:id/benefits": {
      phone: "11966665555", couponCode: "BEMVINDO10",
    },
    "POST /tenants/:tenantId/orders/:id/identify": {
      phone: "11966665555",
    },
    "POST /public/loyalty/:token/balance": {
      phone: "11966665555",
      code: s.state.loyaltyCode ?? s.loyaltyCode,
    },
  };
  return route in map ? map[route] : {};
}

const GARBAGE = {
  name: 12345, priceCents: "caro", quantity: -9,
  email: "nao-e-email", role: "superadmin", amountCents: 1.5,
  items: "x", operations: {}, rules: "x", polygon: "x", type: 42,
  status: 42, phone: 123, partySize: "muitos", reservedAt: "ontem",
  code: 123, pin: 123, password: 123, refreshToken: 123, token: 123,
  tableId: "nao-uuid", productId: "nao-uuid", cameraId: "nao-uuid",
  courierId: "nao-uuid", ingredientId: "nao-uuid", channelType: 42,
  kind: 42, method: 42, discountType: 42, discountValue: "x",
  points: "x", reason: 42, body: 42, slug: 42, planSlug: 42,
  days: "x", people: "x", enabled: "sim", config: "x", provider: 42,
  externalId: 42, eventId: 42, dueDate: "31/12/2026", unit: 42,
  label: 42, seats: "x", openingFloatCents: "x", countedCents: "x",
  splitCount: "x", customerName: 42, tenantName: 42, tenantSlug: 42,
  userId: "nao-uuid", challengeToken: 42, ticket: 42,
  newPassword: 42, couponCode: 42, subtotalCents: "x",
  redeemPoints: "x", force: "sim", to: 42, components: "x",
  slots: "x", productIds: "x", categoryIds: "x",
  simulateOutcome: 42, category: 42, description: 42,
  validDays: "x", minOrderCents: "x", silenceMinutes: "x",
  rotateExisting: "sim", expiresInSeconds: "x", reasonText: 42,
  reasonCode: 42, discountPercent: "x", serviceFeePercent: "x",
  payments: "x", operations2: 1, displayName: 42,
  sidebarCollapsed: "sim", theme: 42, accentColor: 42,
  reservationsEnabled: "sim", pointsPerReal: "x",
  openingFloat: "x", version: 42, confidence: "x",
  fulfillment: 42, address: "x", note: 42, customer: "x",
  tenantId: "nao-uuid", merchantId: 42, estimatedMinutes: "x",
  deliveryFeeCents: "x", paymentChannel: 42, paymentMethod: 42,
  totalCostCents: "x", initialQuantity: "x", minStockQuantity: "x",
  costMillicentsPerUnit: "x", sortOrder: "x", active: "sim",
  categoryId: "nao-uuid", areaId: "nao-uuid", station: 42,
  imageUrl: 42, ncm: 42, required: "sim", minSelect: "x",
  maxSelect: "x", posX: "x", posY: "x", shape: 42, menuMode: 42,
  secretRef: 42, rtspUrl: 42, thresholdMinutes: "x", severity: 42,
  graceDays: "x", limits: "x", features: "x", trialDays: "x",
  dueAt: 42, paidAt: 42, origin: 42, orderId: "nao-uuid",
  capacityPeople: "x", slotMinutes: "x", opensAt: 42,
  pointValueCents: "x", minRedeemPoints: "x", channels: "x",
  startsAt: 42, endsAt: 42, birthday: 42, customerPhone: 42,
  customerBirthday: 42, loyaltyCode: 42, accessCode: 42,
};

function headersFor(s: Seed, route: string, who: string): any {
  const path = route.split(" ")[1]!;
  const h: any = {};
  if (who === "owner")
    Object.assign(h, isAdmin(route) ? s.admin.auth : s.owner.auth);
  if (who === "waiter") Object.assign(h, s.waiter.auth);
  if (who === "kitchen") Object.assign(h, s.kitchen.auth);
  if (who === "cashier") Object.assign(h, s.cashier.auth);
  if (who === "outsider") Object.assign(h, s.outsider.auth);
  if (who === "bad") h.authorization = "Bearer <redacted>";
  if (path.startsWith("/public/menu/") &&
      who !== "anon" && who !== "bad")
    h["x-participant-token"] =
      s.state.participantToken ?? s.participantToken;
  if (path.startsWith("/edge/") && who === "owner")
    h["x-edge-token"] = s.edge.token;
  return h;
}

function totpCode(secretBase32: string): string {
  const secret = base32Decode(secretBase32)!;
  const counter = Math.floor(Date.now() / 30_000);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secret).update(buf).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const code = ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) | digest[offset + 3]!;
  return String(code % 1_000_000).padStart(6, "0");
}

// Prepara entidade fresca p/ rotas destrutivas/terminais (a matriz
// feliz não pode depender da ordem de registro nem de estado que
// uma rota anterior consumiu). Roda como dono mesmo nas matrizes de
// papel: quem é testado é o papel chamando a rota, não o preparo.
async function prepare(
  s: Seed, route: string, who: string,
): Promise<{ url?: string; payload?: any; headers?: any } | null> {
  const T = s.T;
  const uniq = randomUUID().slice(0, 6);
  const freshOrder = async (delivered = false) => {
    const o = (await s.must("POST", `${T}/orders`, s.owner.auth,
      { type: "counter" })).json().order;
    const it = (await s.must(
      "POST", `${T}/orders/${o.id}/items`, s.owner.auth,
      { productId: s.product.id, quantity: 1 })).json().item;
    if (delivered)
      for (let i = 0; i < 3; i++)
        await s.must("POST", `${T}/kds/items/${it.id}/advance`,
          s.owner.auth, {});
    return { order: o, item: it };
  };
  const freshDelivery = async () => {
    const before = (await s.must("GET", `${T}/delivery-orders`,
      s.owner.auth)).json().deliveryOrders.map((d: any) => d.id);
    await s.must("POST",
      `/public/delivery/${s.state.deliveryToken ?? s.deliveryToken}` +
      "/orders", null, {
        name: "Cliente Matriz",
        phone: `119${Math.floor(10000000 + Math.random() * 89999999)}`,
        fulfillment: "pickup",
        items: [{ productId: s.product.id, quantity: 1 }],
      });
    const after = (await s.must("GET", `${T}/delivery-orders`,
      s.owner.auth)).json().deliveryOrders;
    return after.find((d: any) => !before.includes(d.id)) ?? after[0];
  };
  const freshReservation = async () =>
    (await s.must("POST", `${T}/reservations`, s.owner.auth, {
      name: `Res ${uniq}`,
      phone: `119${Math.floor(10000000 + Math.random() * 89999999)}`,
      partySize: 2,
      reservedAt: new Date(Date.now() + 3 * 86400e3).toISOString(),
    })).json().reservation;
  const freshWaitlist = async () =>
    (await s.must("POST", `${T}/waitlist`, s.owner.auth, {
      name: `Fila ${uniq}`,
      phone: `119${Math.floor(10000000 + Math.random() * 89999999)}`,
      partySize: 2,
    })).json().entry;
  const freshTable = async () =>
    (await s.must("POST", `${T}/tables`, s.owner.auth,
      { label: `T${uniq}`, seats: 2 })).json().table;
  const freshInvoice = async () => {
    await s.must("POST",
      `/admin/tenants/${s.owner.tenant.id}/subscription`, s.admin.auth,
      { planSlug: "trial" });
    return (await s.must("POST",
      `/admin/tenants/${s.owner.tenant.id}/invoices`, s.admin.auth,
      { amountCents: 1000 })).json().invoice;
  };

  switch (route) {
    case "DELETE /tenants/:id/members/:userId/pin":
      // Alvo é o garçom (tem PIN do seed); o sacrificável já saiu
      // na rota DELETE member anterior da mesma fase.
      return {
        url: `/tenants/${s.owner.tenant.id}/members/` +
          `${s.waiter.user.id}/pin`,
      };
    case "PUT /tenants/:tenantId/products/:productId/combo": {
      const combo = (await s.must("POST", `${T}/products`, s.owner.auth,
        { name: `Combo ${uniq}`, priceCents: 2000, kind: "combo" }))
        .json().product;
      return { url: `${T}/products/${combo.id}/combo` };
    }
    case "DELETE /tenants/:tenantId/orders/:id/items/:itemId": {
      const { order, item } = await freshOrder();
      return { url: `${T}/orders/${order.id}/items/${item.id}` };
    }
    case "POST /tenants/:tenantId/orders/:id/close": {
      const { order } = await freshOrder(true);
      return { url: `${T}/orders/${order.id}/close` };
    }
    case "POST /tenants/:tenantId/orders/:id/cancel":
    case "POST /tenants/:tenantId/orders/:id/benefits":
    case "POST /tenants/:tenantId/orders/:id/identify":
    case "POST /tenants/:tenantId/orders/:id/pix/intents":
    case "POST /tenants/:tenantId/orders/:id/tef":
    case "POST /tenants/:tenantId/orders/:id/print":
    case "POST /tenants/:tenantId/orders/:id/transfer":
    case "POST /tenants/:tenantId/orders/:id/request-bill":
    case "POST /tenants/:tenantId/orders/:id/items": {
      const { order } = await freshOrder();
      const suffix = route.split("/orders/:id")[1];
      return { url: `${T}/orders/${order.id}${suffix}` };
    }
    case "DELETE /tenants/:tenantId/orders/:id/benefits": {
      const { order } = await freshOrder();
      await s.must("POST", `${T}/orders/${order.id}/benefits`,
        s.owner.auth,
        { phone: "11966665555", couponCode: "BEMVINDO10" });
      return { url: `${T}/orders/${order.id}/benefits` };
    }
    case "POST /tenants/:tenantId/orders/:id/fiscal": {
      const { order } = await freshOrder(true);
      await s.must("POST", `${T}/orders/${order.id}/close`,
        s.owner.auth,
        { payments: [{ method: "cash", amountCents: 100000 }] });
      return { url: `${T}/orders/${order.id}/fiscal`, payload: {} };
    }
    case "POST /tenants/:tenantId/kds/items/:itemId/advance": {
      const { item } = await freshOrder();
      return { url: `${T}/kds/items/${item.id}/advance` };
    }
    case "POST /tenants/:tenantId/tables/:id/close-session": {
      const tbl = await freshTable();
      const o = (await s.must("POST", `${T}/orders`, s.owner.auth,
        { type: "table", tableId: tbl.id })).json().order;
      const it = (await s.must(
        "POST", `${T}/orders/${o.id}/items`, s.owner.auth,
        { productId: s.product.id, quantity: 1 })).json().item;
      for (let i = 0; i < 3; i++)
        await s.must("POST", `${T}/kds/items/${it.id}/advance`,
          s.owner.auth, {});
      return { url: `${T}/tables/${tbl.id}/close-session` };
    }
    case "POST /tenants/:tenantId/payment-intents/:id/cancel":
    case "POST /tenants/:tenantId/payment-intents/:id/simulate-pay":
    case "POST /tenants/:tenantId/payment-intents/:id/refund": {
      const { order } = await freshOrder();
      const intent = (await s.must(
        "POST", `${T}/orders/${order.id}/pix/intents`, s.owner.auth,
        { amountCents: 100 })).json().intent;
      if (route.endsWith("/refund"))
        await s.must("POST",
          `${T}/payment-intents/${intent.id}/simulate-pay`,
          s.owner.auth, {});
      const action = route.split("/").pop();
      return { url: `${T}/payment-intents/${intent.id}/${action}` };
    }
    case "POST /tenants/:tenantId/fiscal-documents/:id/cancel": {
      const { order } = await freshOrder(true);
      await s.must("POST", `${T}/orders/${order.id}/close`,
        s.owner.auth,
        { payments: [{ method: "cash", amountCents: 100000 }] });
      const doc = (await s.must(
        "POST", `${T}/orders/${order.id}/fiscal`, s.owner.auth, {}))
        .json().document;
      return { url: `${T}/fiscal-documents/${doc.id}/cancel` };
    }
    case "PATCH /tenants/:tenantId/print-jobs/:id":
    case "POST /tenants/:tenantId/print-jobs/:id/reprint": {
      const { order } = await freshOrder();
      const job = (await s.must(
        "POST", `${T}/orders/${order.id}/print`, s.owner.auth,
        { kind: "bill" })).json().job;
      return {
        url: `${T}/print-jobs/${job.id}` +
          (route.endsWith("/reprint") ? "/reprint" : ""),
      };
    }
    case "POST /tenants/:tenantId/delivery-orders/:id/accept":
    case "POST /tenants/:tenantId/delivery-orders/:id/reject":
    case "POST /tenants/:tenantId/delivery-orders/:id/cancel":
    case "POST /tenants/:tenantId/delivery-orders/:id/assign-courier": {
      const d = await freshDelivery();
      const action = route.split("/").pop();
      return { url: `${T}/delivery-orders/${d.id}/${action}` };
    }
    case "POST /tenants/:tenantId/delivery-orders/:id/advance": {
      const d = await freshDelivery();
      await s.must("POST", `${T}/delivery-orders/${d.id}/accept`,
        s.owner.auth, {});
      return { url: `${T}/delivery-orders/${d.id}/advance` };
    }
    case "POST /tenants/:tenantId/reservations/:id/confirm":
    case "POST /tenants/:tenantId/reservations/:id/no-show":
    case "POST /tenants/:tenantId/reservations/:id/cancel": {
      const r = await freshReservation();
      const action = route.split("/").pop();
      return { url: `${T}/reservations/${r.id}/${action}` };
    }
    case "POST /tenants/:tenantId/reservations/:id/seat": {
      const r = await freshReservation();
      const tbl = await freshTable();
      return {
        url: `${T}/reservations/${r.id}/seat`,
        payload: { tableId: tbl.id },
      };
    }
    case "POST /tenants/:tenantId/waitlist/:id/call":
    case "POST /tenants/:tenantId/waitlist/:id/cancel": {
      const e = await freshWaitlist();
      const action = route.split("/").pop();
      return { url: `${T}/waitlist/${e.id}/${action}` };
    }
    case "POST /tenants/:tenantId/waitlist/:id/requeue": {
      const e = await freshWaitlist();
      await s.must("POST", `${T}/waitlist/${e.id}/call`,
        s.owner.auth, {});
      return { url: `${T}/waitlist/${e.id}/requeue` };
    }
    case "POST /tenants/:tenantId/waitlist/:id/seat": {
      const e = await freshWaitlist();
      const tbl = await freshTable();
      return {
        url: `${T}/waitlist/${e.id}/seat`,
        payload: { tableId: tbl.id },
      };
    }
    case "POST /tenants/:tenantId/waitlist/call-next": {
      await freshWaitlist();
      return null;
    }
    case "POST /admin/invoices/:id/mark-paid":
    case "POST /admin/invoices/:id/cancel": {
      const inv = await freshInvoice();
      const action = route.split("/").pop();
      return { url: `/admin/invoices/${inv.id}/${action}` };
    }
    case "DELETE /admin/tenants/:id/notes/:noteId": {
      const n = (await s.must("POST",
        `/admin/tenants/${s.owner.tenant.id}/notes`, s.admin.auth,
        { body: "nota descartável" })).json().note;
      return {
        url: `/admin/tenants/${s.owner.tenant.id}/notes/${n.id}`,
      };
    }
    case "POST /admin/totp/confirm":
      return who === "owner"
        ? { payload: { code: totpCode(s.state.totpSecret) } }
        : null;
    case "POST /admin/totp/recovery-codes":
      return {
        payload: {
          password: "senha-forte-123",
          code: s.state.totpRecovery?.[0] ?? "000000",
        },
      };
    case "POST /admin/totp/disable":
      return {
        payload: {
          password: "senha-forte-123",
          code: s.state.totpRecovery2?.[0] ?? "000000",
        },
      };
    case "POST /tenants/:tenantId/alerts/:alertId/ack":
    case "POST /tenants/:tenantId/alerts/:alertId/resolve": {
      const tbl = await freshTable();
      await s.must("POST", `${T}/simulator/occupancy`, s.owner.auth,
        { tableId: tbl.id, people: 2 });
      const alerts = (await s.must("GET", `${T}/alerts?status=all`,
        s.owner.auth)).json();
      const alert = alerts.find((a: any) =>
        a.tableId === tbl.id && a.status !== "resolved");
      const action = route.split("/").pop();
      return { url: `${T}/alerts/${alert.id}/${action}` };
    }
    case "POST /public/invites/:token/accept": {
      if (who !== "owner") return null;
      const inv = await s.must("POST", `${T}/invites`, s.owner.auth,
        { email: s.invited.email, role: "waiter" });
      return {
        url: `/public/invites/${inv.json().token}/accept`,
        headers: s.invited.auth,
      };
    }
    case "POST /tenants/:tenantId/customers/:id/anonymize": {
      const phone =
        `119${Math.floor(10000000 + Math.random() * 89999999)}`;
      await s.must("POST",
        `/public/delivery/${s.state.deliveryToken ?? s.deliveryToken}` +
        "/orders", null, {
          name: "Cliente Anonimizar", phone, fulfillment: "pickup",
          items: [{ productId: s.product.id, quantity: 1 }],
        });
      const found = (await s.must("GET",
        `${T}/customers?q=${phone}`, s.owner.auth)).json().customers;
      return { url: `${T}/customers/${found[0].id}/anonymize` };
    }
    case "DELETE /tenants/:tenantId/categories/:id": {
      const c = (await s.must("POST", `${T}/categories`, s.owner.auth,
        { name: `Cat Del ${uniq}` })).json().category;
      return { url: `${T}/categories/${c.id}` };
    }
    case "DELETE /tenants/:tenantId/products/:id": {
      const p = (await s.must("POST", `${T}/products`, s.owner.auth,
        { name: `Prod Del ${uniq}`, priceCents: 1 })).json().product;
      return { url: `${T}/products/${p.id}` };
    }
    case "DELETE /tenants/:tenantId/modifier-groups/:id": {
      const g = (await s.must("POST", `${T}/modifier-groups`,
        s.owner.auth, { name: `Grupo Del ${uniq}` })).json().group;
      return { url: `${T}/modifier-groups/${g.id}` };
    }
    case "DELETE /tenants/:tenantId/modifier-options/:id": {
      const g = (await s.must("POST", `${T}/modifier-groups`,
        s.owner.auth, { name: `Grupo Op ${uniq}` })).json().group;
      const o = (await s.must(
        "POST", `${T}/modifier-groups/${g.id}/options`, s.owner.auth,
        { name: "Op Del", priceCents: 1 })).json().option;
      return { url: `${T}/modifier-options/${o.id}` };
    }
    case "DELETE /tenants/:tenantId/areas/:id": {
      const a = (await s.must("POST", `${T}/areas`, s.owner.auth,
        { name: `Area Del ${uniq}` })).json().area;
      return { url: `${T}/areas/${a.id}` };
    }
    case "DELETE /tenants/:tenantId/tables/:id": {
      const tbl = await freshTable();
      return { url: `${T}/tables/${tbl.id}` };
    }
    case "DELETE /tenants/:tenantId/cameras/:cameraId": {
      const c = (await s.must("POST", `${T}/cameras`, s.owner.auth,
        { name: `Cam Del ${uniq}` })).json().camera;
      return { url: `${T}/cameras/${c.id}` };
    }
    case "DELETE /tenants/:tenantId/camera-zones/:zoneId": {
      const z = (await s.must("POST", `${T}/camera-zones`, s.owner.auth, {
        cameraId: s.camera.id, tableId: s.table2.id,
        polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
      })).json().zone;
      return { url: `${T}/camera-zones/${z.id}` };
    }
    case "DELETE /tenants/:tenantId/edge-devices/:deviceId": {
      const d = (await s.must("POST", `${T}/edge-devices`, s.owner.auth,
        { name: `Edge Del ${uniq}` })).json().device;
      return { url: `${T}/edge-devices/${d.id}` };
    }
    case "DELETE /tenants/:tenantId/delivery/channels/:channelId": {
      const channels = (await s.must("GET", `${T}/delivery/channels`,
        s.owner.auth)).json().channels;
      const target = channels.find((c: any) => c.type === "99food") ??
        (await s.must("POST", `${T}/delivery/channels`, s.owner.auth,
          { type: "99food", enabled: true })).json().channel;
      return { url: `${T}/delivery/channels/${target.id}` };
    }
    case "DELETE /tenants/:tenantId/delivery/couriers/:courierId": {
      const c = (await s.must("POST", `${T}/delivery/couriers`,
        s.owner.auth, { name: `Courier Del ${uniq}` })).json().courier;
      return { url: `${T}/delivery/couriers/${c.id}` };
    }
    case "DELETE /tenants/:tenantId/ingredients/:id": {
      const i = (await s.must("POST", `${T}/ingredients`, s.owner.auth,
        { name: `Ing Del ${uniq}`, unit: "g" })).json().ingredient;
      return { url: `${T}/ingredients/${i.id}` };
    }
    case "DELETE /tenants/:tenantId/finance/entries/:id": {
      const e = (await s.must("POST", `${T}/finance/entries`,
        s.owner.auth, {
          type: "despesa", category: "Del", amountCents: 1,
          dueDate: "2026-12-31",
        })).json().entry;
      return { url: `${T}/finance/entries/${e.id}` };
    }
    case "DELETE /tenants/:tenantId/loyalty/coupons/:id": {
      const c = (await s.must("POST", `${T}/loyalty/coupons`,
        s.owner.auth, {
          code: `DEL${uniq.toUpperCase()}`, discountType: "fixed",
          discountValue: 100,
        })).json().coupon;
      return { url: `${T}/loyalty/coupons/${c.id}` };
    }
    case "DELETE /tenants/:tenantId/invites/:inviteId": {
      const inv = (await s.must("POST", `${T}/invites`, s.owner.auth,
        { email: `del${uniq}@exemplo.com`, role: "waiter" }))
        .json().invite;
      return { url: `${T}/invites/${inv.id}` };
    }
    case "POST /public/reservations/:token/reservations/:trackingToken/cancel": {
      const r = await s.must("POST",
        `/public/reservations/${s.state.reservationsToken ??
          s.reservationsToken}/reservations`, null, {
          name: "Pub Cancel", phone: "11910101010", partySize: 2,
          reservedAt: s.slotStartsAt,
        });
      s.state.reservationTracking = r.json().trackingToken;
      return null;
    }
    case "POST /public/reservations/:token/waitlist/:trackingToken/cancel": {
      const r = await s.must("POST",
        `/public/reservations/${s.state.reservationsToken ??
          s.reservationsToken}/waitlist`, null,
        { name: "Pub Fila Cancel", phone: "11910101011", partySize: 2 });
      s.state.waitlistTracking = r.json().trackingToken;
      return null;
    }
    default:
      return null;
  }
}

// Captura estado que rotas seguintes precisam (token rotacionado,
// segredo TOTP, código de acesso, token de reset/convite...).
async function capture(
  s: Seed, route: string, res: any,
): Promise<void> {
  if (res.statusCode >= 300) return;
  let body: any = {};
  try { body = res.json(); } catch { return; }
  switch (route) {
    case "POST /tenants/:tenantId/tables/:id/qr-token":
      s.state.menuToken = body.token;
      s.state.participantToken = (await s.must("POST",
        `/public/menu/${body.token}/join`, null,
        { name: "Cliente QR 2" })).json().participantToken;
      break;
    case "POST /tenants/:tenantId/delivery/public-token":
      s.state.deliveryToken = body.token; break;
    case "POST /tenants/:tenantId/reservations/public-token":
      s.state.reservationsToken = body.token; break;
    case "POST /tenants/:tenantId/loyalty/public-token":
      s.state.loyaltyToken = body.token; break;
    case "POST /tenants/:tenantId/loyalty/accounts/:id/access-code":
      s.state.loyaltyCode = body.accessCode; break;
    case "POST /tenants/:tenantId/invites":
      s.state.inviteToken = body.token; break;
    case "POST /public/menu/:token/pix":
      s.state.menuIntentId = body.intent?.id ?? body.id; break;
    case "POST /admin/totp/setup":
      s.state.totpSecret = body.secret; break;
    case "POST /admin/totp/confirm":
      s.state.totpRecovery = body.recoveryCodes; break;
    case "POST /admin/totp/recovery-codes":
      s.state.totpRecovery2 = body.recoveryCodes; break;
    case "POST /auth/forgot":
      s.state.resetToken =
        s.sentResets[s.sentResets.length - 1]?.token; break;
  }
}

interface RunOptions {
  who: string;
  mode?: string; // real | bogus | cross | paramgarbage | querygarbage
  payload?: "happy" | "garbage" | "array";
  phased?: boolean;
  only?: (route: string) => boolean;
  signWebhooks?: boolean;
}

async function runMatrix(
  s: Seed, opts: RunOptions,
): Promise<Map<string, { status: number; body: string }>> {
  const mode = opts.mode ?? "real";
  const payloadKind = opts.payload ?? "happy";
  const terminal = new Set([
    "POST /tenants/:tenantId/orders/:id/close",
    "POST /tenants/:tenantId/orders/:id/cancel",
    "POST /tenants/:tenantId/tables/:id/close-session",
    "POST /tenants/:tenantId/cash/close",
    "POST /tenants/:tenantId/payment-intents/:id/cancel",
    "POST /tenants/:tenantId/payment-intents/:id/simulate-pay",
    "POST /tenants/:tenantId/payment-intents/:id/refund",
    "POST /tenants/:tenantId/fiscal-documents/:id/cancel",
    "POST /tenants/:tenantId/delivery-orders/:id/reject",
    "POST /tenants/:tenantId/delivery-orders/:id/advance",
    "POST /tenants/:tenantId/delivery-orders/:id/cancel",
    "POST /tenants/:tenantId/reservations/:id/seat",
    "POST /tenants/:tenantId/reservations/:id/no-show",
    "POST /tenants/:tenantId/reservations/:id/cancel",
    "POST /tenants/:tenantId/waitlist/:id/seat",
    "POST /tenants/:tenantId/waitlist/:id/cancel",
    "POST /tenants/:tenantId/waitlist/call-next",
    "POST /admin/invoices/:id/mark-paid",
    "POST /admin/invoices/:id/cancel",
    "POST /admin/totp/recovery-codes",
    "POST /public/menu/:token/pix/:intentId/simulate-pay",
    "POST /public/reservations/:token/reservations/:trackingToken/cancel",
    "POST /public/reservations/:token/waitlist/:trackingToken/cancel",
  ]);
  const phaseOf = (route: string): number => {
    if (!opts.phased) return 0;
    if (route === "POST /admin/tenants/:id/cancel-subscription" ||
        route === "POST /admin/totp/disable") return 4;
    if (route === "DELETE /public/menu/:token/loyalty/apply") return 2;
    if (route.startsWith("GET ")) return 1;
    if (route.startsWith("DELETE ") || terminal.has(route)) return 3;
    return 2;
  };
  const routes = MANIFEST
    .filter((r) => !opts.only || opts.only(r))
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      // Payload lixo: rotas com schema primeiro; ação sem corpo
      // (rotação de token, delete) depois, p/ não invalidar o
      // token/entidade que a rota com schema ainda vai exercitar.
      if (payloadKind !== "happy") {
        const late = (r: string) =>
          NO_BODY_ROUTES.has(r) || r.startsWith("DELETE ") ? 1 : 0;
        return late(a.r) - late(b.r) || a.i - b.i;
      }
      return phaseOf(a.r) - phaseOf(b.r) || a.i - b.i;
    })
    .map(({ r }) => r);
  const results = new Map<string, { status: number; body: string }>();
  for (const route of routes) {
    const [method, path] = route.split(" ") as [string, string];
    let url = urlFor(s, path, mode);
    if (path === "/tenants/:tenantId/events")
      // Ticket é a credencial do SSE: sem auth/papel, ticket lixo
      // (senão o stream abre e o inject nunca termina).
      url += `?ticket=${mode === "real" &&
        !["anon", "bad", "outsider"].includes(opts.who)
        ? s.ticket : "lixo.lixo"}`;
    if (path === "/public/reservations/:token/availability")
      url += mode === "querygarbage"
        ? "?date=lixo&partySize=abc"
        : `?date=${new Date(Date.now() + 86400e3)
            .toISOString().slice(0, 10)}&partySize=2`;
    if (path === "/tenants/:tenantId/reports/accountant-package.zip" &&
        mode !== "querygarbage")
      url += `?month=${new Date().toISOString().slice(0, 7)}`;
    if (mode === "querygarbage" && method === "GET" &&
        !url.includes("?"))
      url += "?status=lixo&page=abc&pageSize=-5&from=lixo" +
        "&to=9999-99-99&tz=Foo/Bar&range=lixo&date=lixo&month=lixo" +
        "&categoryId=lixo&areaId=lixo&active=talvez&q=" +
        "x".repeat(500) +
        "&station=lixo&ingredientId=lixo&type=lixo&tenantId=lixo" +
        "&plan=!!&subscriptionStatus=lixo&partySize=abc&days=abc" +
        "&includeFinished=talvez&amountCents=abc";
    const headers = headersFor(s, route, opts.who);
    let payload: any;
    if (method !== "GET") {
      if (payloadKind === "happy") payload = happyPayload(s, route);
      else if (payloadKind === "garbage") payload = { ...GARBAGE };
      else payload = [1, "x", null];
    }
    if (payloadKind === "happy" && opts.phased) {
      const prep = await prepare(s, route, opts.who);
      if (prep?.url) url = prep.url;
      if (prep?.payload !== undefined) payload = prep.payload;
      if (prep?.headers) Object.assign(headers, prep.headers);
      // URL pode ter mudado p/ entidade fresca; token público idem.
      if (!prep?.url) url = urlFor(s, path, mode) +
        (url.includes("?") ? `?${url.split("?")[1]}` : "");
    }
    if (path.startsWith("/webhooks/") && payloadKind === "happy" &&
        opts.signWebhooks !== false) {
      if (path.includes("pix"))
        payload = {
          externalId: s.intent.externalId, status: "paid",
          amountCents: 500,
        };
      if (path.includes("billing"))
        payload = {
          eventId: `evt-${randomUUID()}`, type: "invoice.paid",
          externalId: s.invoice.externalId ?? "ext-billing-1",
          amountCents: 5000,
        };
      if (path.includes("delivery"))
        payload = {
          merchantId: "loja-123",
          externalId: `ext-${randomUUID().slice(0, 8)}`,
          customer: { name: "Cli Webhook", phone: "11912345678" },
          fulfillment: "pickup",
          items: [{ productId: s.product.id, quantity: 1 }],
        };
      const secret = path.includes("pix")
        ? SANDBOX_WEBHOOK_SECRET
        : path.includes("billing")
          ? SANDBOX_BILLING_WEBHOOK_SECRET
          : SANDBOX_DELIVERY_WEBHOOK_SECRET;
      const raw = JSON.stringify(payload);
      headers["content-type"] = "application/json";
      headers["x-signature"] = signWebhookPayload(secret, raw);
      payload = raw;
    }
    if (path === "/tenants/:tenantId/events" && mode === "real" &&
        opts.who !== "anon" && opts.who !== "bad" &&
        opts.who !== "outsider") {
      // SSE: inject nunca fecha; lê o primeiro chunk via HTTP real.
      const address = await s.app.listen({ port: 0, host: "127.0.0.1" });
      const ctrl = new AbortController();
      try {
        const resp = await fetch(address + url,
          { signal: ctrl.signal });
        const reader = resp.body!.getReader();
        const first = await reader.read();
        results.set(route, {
          status: resp.status,
          body: new TextDecoder().decode(first.value ?? new Uint8Array()),
        });
      } finally {
        ctrl.abort();
      }
      continue;
    }
    const res = await s.app.inject({
      method: method as any, url, headers, payload,
    });
    results.set(route, { status: res.statusCode, body: res.body });
    if (payloadKind === "happy" && opts.phased)
      await capture(s, route, res);
  }
  return results;
}

function assertNo500(
  results: Map<string, { status: number; body: string }>,
  label: string,
) {
  for (const [route, r] of results) {
    // 503 tratado de provedor não configurado (Google/webhook sem
    // segredo) é resposta de desenho, não erro interno.
    const treated503 = r.status === 503 &&
      /"(google_not_configured|webhook_not_configured)"/.test(r.body);
    assert.ok(r.status < 500 || treated503,
      `${label}: ${route} -> ${r.status} ${r.body.slice(0, 300)}`);
  }
}

// ------------------------------------------------------------------
// Matrizes
// ------------------------------------------------------------------
test("feliz: toda rota responde 2xx (exceto Google/TOTP-login sem provedor)", async () => {
  const s = await seed();
  try {
    const results = await runMatrix(s, { who: "owner", phased: true });
    assert.equal(results.size, MANIFEST.length);
    // Sem Google configurado neste app de teste: erro tratado, e o
    // fluxo feliz é coberto em google-login.test.ts. TOTP de login
    // feliz é coberto no teste dedicado abaixo.
    const exceptions: Record<string, number> = {
      "GET /auth/google/start": 503,
      "GET /auth/google/callback": 400,
      "POST /auth/google/exchange": 401,
      "POST /auth/google/complete": 401,
      "POST /auth/login/totp": 401,
    };
    for (const [route, r] of results) {
      if (route in exceptions)
        assert.equal(r.status, exceptions[route],
          `${route} -> ${r.status} ${r.body.slice(0, 200)}`);
      else
        assert.ok(r.status >= 200 && r.status < 300,
          `feliz ${route} -> ${r.status} ${r.body.slice(0, 300)}`);
    }
    // Nenhuma resposta vaza hash/segredo.
    for (const [route, r] of results) {
      assert.ok(
        !/"(passwordHash|tokenHash|pinHash|accessCodeHash|publicTokenHash|qrTokenHash|trackingTokenHash|secretEncrypted)"/.test(r.body),
        `${route} vazou hash: ${r.body.slice(0, 200)}`);
      const secretRefs = [...r.body.matchAll(/"secretRef":"([^"]*)"/g)];
      for (const m of secretRefs)
        assert.equal(m[1], "***", `${route} vazou secretRef`);
    }
  } finally {
    await s.app.close();
  }
});

test("sem auth e token inválido: protegida é 401, pública não quebra", async () => {
  for (const who of ["anon", "bad"] as const) {
    const s = await seed();
    try {
      const results = await runMatrix(s, {
        who, signWebhooks: false,
      });
      assertNo500(results, who);
      for (const [route, r] of results) {
        if (isProtected(route))
          assert.equal(r.status, 401,
            `${who} ${route} -> ${r.status} ${r.body.slice(0, 200)}`);
        if (route.startsWith("POST /edge/") ||
            route.startsWith("POST /webhooks/"))
          assert.ok([401, 403].includes(r.status),
            `${who} ${route} -> ${r.status} ${r.body.slice(0, 200)}`);
      }
      // Participante do QR é credencial própria: sem ele, sessão do
      // cardápio não abre mesmo com o link da mesa.
      assert.equal(
        results.get("GET /public/menu/:token/session")!.status, 401);
      assert.equal(results.get("GET /health")!.status, 200);
    } finally {
      await s.app.close();
    }
  }
});

test("não-membro: tenant alheio é 404 e admin é 404 (sem vazar existência)", async () => {
  const s = await seed();
  try {
    const results = await runMatrix(s, {
      who: "outsider", signWebhooks: false,
    });
    assertNo500(results, "outsider");
    for (const [route, r] of results) {
      if (isTenant(route) || isAdmin(route))
        // SSE com ticket lixo: 401 do ticket antes da membership.
        assert.equal(r.status,
          route === "GET /tenants/:tenantId/events" ? 401 : 404,
          `outsider ${route} -> ${r.status} ${r.body.slice(0, 200)}`);
    }
  } finally {
    await s.app.close();
  }
});

test("papéis baixos: waiter/kitchen/cashier só onde a guarda permite", async () => {
  const cases = [
    ["waiter", WAITER_OK],
    ["kitchen", KITCHEN_OK],
    ["cashier", CASHIER_OK],
  ] as const;
  for (const [who, ok] of cases) {
    const s = await seed();
    try {
      const results = await runMatrix(s, { who, phased: true });
      assertNo500(results, who);
      for (const [route, r] of results) {
        if (isAdmin(route))
          assert.equal(r.status, 404,
            `${who} ${route} -> ${r.status}`);
        if (isTenant(route)) {
          if (ok.has(route))
            assert.notEqual(r.status, 403,
              `${who} deveria poder ${route} -> 403 ${r.body.slice(0, 200)}`);
          else
            assert.equal(r.status, 403,
              `${who} NÃO deveria poder ${route} -> ${r.status} ` +
              r.body.slice(0, 200));
        }
      }
      if (who === "kitchen") {
        // Sync da cozinha: 200 no lote, operação rejeitada por papel.
        const sync = JSON.parse(
          results.get("POST /tenants/:tenantId/sync/operations")!.body);
        assert.equal(sync.results[0].status, "rejected");
      }
    } finally {
      await s.app.close();
    }
  }
});

test("payload lixo de tipos: schema é 400, ação sem corpo não quebra", async () => {
  for (const payload of ["garbage", "array"] as const) {
    const s = await seed();
    try {
      const results = await runMatrix(s, {
        who: "owner", payload, signWebhooks: false,
      });
      assertNo500(results, payload);
      for (const [route, r] of results) {
        const method = route.split(" ")[0]!;
        if (method === "GET" || method === "DELETE") continue;
        if (route.startsWith("POST /webhooks/")) {
          assert.ok([401, 403].includes(r.status),
            `${payload} ${route} -> ${r.status}`);
          continue;
        }
        if (NO_BODY_ROUTES.has(route)) continue;
        assert.equal(r.status, 400,
          `${payload} ${route} -> ${r.status} ${r.body.slice(0, 250)}`);
      }
    } finally {
      await s.app.close();
    }
  }
});

test("ids inexistentes e não-UUID: entidade não abre nem vaza", async () => {
  const s = await seed();
  try {
    for (const mode of ["bogus", "paramgarbage"] as const) {
      const results = await runMatrix(s, {
        who: "owner", mode, signWebhooks: false,
      });
      assertNo500(results, mode);
      for (const [route, r] of results) {
        const path = route.split(" ")[1]!;
        if (!path.includes(":")) continue;
        assert.ok(r.status >= 400,
          `${mode} ${route} -> ${r.status} ${r.body.slice(0, 200)}`);
      }
    }
  } finally {
    await s.app.close();
  }
});

test("query lixo: schema de query é 400, resto ignora sem quebrar", async () => {
  const s = await seed();
  try {
    const results = await runMatrix(s, {
      who: "owner", mode: "querygarbage",
      only: (r) => r.startsWith("GET "),
    });
    assertNo500(results, "querygarbage");
    for (const [route, r] of results) {
      if (QUERY_SCHEMA_ROUTES.has(route))
        assert.equal(r.status, 400,
          `query ${route} -> ${r.status} ${r.body.slice(0, 200)}`);
    }
  } finally {
    await s.app.close();
  }
});

test("cross-entity: entidade do tenant A pela rota do tenant B é 404", async () => {
  const s = await seed();
  try {
    const results = await runMatrix(s, {
      who: "owner", mode: "cross", signWebhooks: false,
    });
    assertNo500(results, "cross");
    for (const [route, r] of results) {
      const path = route.split(" ")[1]!;
      // Só rotas de tenant com id de ENTIDADE (além do tenant):
      // as demais operam no tenant B, onde o dono é gerente.
      if (!isTenant(route)) continue;
      const entityParams = path.match(/:[a-zA-Z]+/g) ?? [];
      const idLike = new Set([
        ":userId", ":productId", ":optionId", ":itemId", ":inviteId",
        ":noteId", ":cameraId", ":zoneId", ":alertId", ":deviceId",
        ":channelId", ":courierId", ":intentId",
      ]);
      const hasEntity = entityParams.some((p) => idLike.has(p)) ||
        /\/tenants\/:tenantId\/[a-z-]+\/:id/.test(path);
      if (hasEntity)
        assert.equal(r.status, 404,
          `cross ${route} -> ${r.status} ${r.body.slice(0, 200)}`);
    }
  } finally {
    await s.app.close();
  }
});

// ------------------------------------------------------------------
// Testes dirigidos (IDOR no corpo, PIN, impersonation, suspensão,
// plano, webhook, TOTP/reset feliz, regressões)
// ------------------------------------------------------------------
test("IDOR no corpo: referência a entidade de outro tenant é 404", async () => {
  const s = await seed();
  try {
    const TB = `/tenants/${s.outsider.tenant.id}`;
    const mkB = async (path: string, payload: any, key: string) =>
      (await s.must("POST", `${TB}${path}`, s.outsider.auth, payload))
        .json()[key];
    const bCat = await mkB("/categories", { name: "Cat B" }, "category");
    const bProd = await mkB("/products",
      { name: "Prod B", priceCents: 100 }, "product");
    const bPizza = await mkB("/products",
      { name: "Pizza B", priceCents: 3000, kind: "pizza" }, "product");
    const bArea = await mkB("/areas", { name: "Area B" }, "area");
    const bTable = await mkB("/tables", { label: "MB" }, "table");
    const bOrder = await mkB("/orders", { type: "counter" }, "order");
    const bIng = await mkB("/ingredients",
      { name: "Ing B", unit: "g" }, "ingredient");
    const bCourier = await mkB("/delivery/couriers",
      { name: "Courier B" }, "courier");
    const bCamera = await mkB("/cameras", { name: "Cam B" }, "camera");
    const bGroup = await mkB("/modifier-groups",
      { name: "Grupo B", productIds: [bProd.id] }, "group");
    const bOption = (await s.must(
      "POST", `${TB}/modifier-groups/${bGroup.id}/options`,
      s.outsider.auth, { name: "Op B", priceCents: 10 })).json().option;
    const aCombo = (await s.must("POST", `${s.T}/products`, s.owner.auth,
      { name: "Combo A", priceCents: 2000, kind: "combo" })).json().product;
    const aPizza = (await s.must("POST", `${s.T}/products`, s.owner.auth,
      { name: "Pizza A", priceCents: 3000, kind: "pizza" })).json().product;
    const aOrder = (await s.must("POST", `${s.T}/orders`, s.owner.auth,
      { type: "counter" })).json().order;
    const cases: [string, string, any][] = [
      ["POST", `${s.T}/products`,
        { name: "X", priceCents: 1, categoryId: bCat.id }],
      ["POST", `${s.T}/tables`, { label: "MX", areaId: bArea.id }],
      ["POST", `${s.T}/orders`, { type: "table", tableId: bTable.id }],
      ["POST", `${s.T}/orders/${aOrder.id}/items`,
        { productId: bProd.id, quantity: 1 }],
      ["POST", `${s.T}/orders/${aOrder.id}/items`, {
        productId: s.product.id, quantity: 1,
        selection: { modifiers: [{ optionId: bOption.id }] },
      }],
      ["POST", `${s.T}/orders/${aOrder.id}/items`, {
        productId: aPizza.id, quantity: 1,
        selection: { pizza: { secondFlavorProductId: bPizza.id } },
      }],
      ["POST", `${s.T}/orders/${aOrder.id}/transfer`,
        { tableId: bTable.id }],
      ["POST", `${s.T}/modifier-groups`,
        { name: "G", productIds: [bProd.id] }],
      ["POST", `${s.T}/modifier-groups`,
        { name: "G2", categoryIds: [bCat.id] }],
      ["PUT", `${s.T}/products/${aCombo.id}/combo`,
        { components: [{ componentProductId: bProd.id }] }],
      ["PUT", `${s.T}/products/${s.product.id}/recipe`,
        { items: [{ ingredientId: bIng.id, quantity: 1 }] }],
      ["POST", `${s.T}/cameras`, { name: "Cam X", areaId: bArea.id }],
      ["POST", `${s.T}/camera-zones`, {
        cameraId: s.camera.id, tableId: bTable.id,
        polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
      }],
      ["POST", `${s.T}/camera-zones`, {
        cameraId: bCamera.id, tableId: s.table.id,
        polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
      }],
      ["POST", `${s.T}/simulator/occupancy`,
        { tableId: bTable.id, people: 2 }],
      ["POST", `${s.T}/simulator/camera`,
        { cameraId: bCamera.id, status: "online" }],
      ["POST", `${s.T}/finance/entries`, {
        type: "receita", category: "X", amountCents: 100,
        dueDate: "2026-12-31", orderId: bOrder.id,
      }],
      ["POST", `${s.T}/reservations`, {
        name: "R", phone: "11988887777", partySize: 2,
        reservedAt: new Date(Date.now() + 86400e3).toISOString(),
        tableId: bTable.id,
      }],
      ["POST", `${s.T}/delivery-orders/${s.deliveryOrder.id}` +
        "/assign-courier", { courierId: bCourier.id }],
      ["POST", "/edge/occupancy", { tableId: bTable.id, people: 2 }],
      ["POST", "/edge/camera-status",
        { cameraId: bCamera.id, status: "online" }],
    ];
    for (const [method, url, payload] of cases) {
      const headers = url.startsWith("/edge/")
        ? { "x-edge-token": s.edge.token } : s.owner.auth;
      const r = await s.call(method, url, headers, payload);
      assert.equal(r.statusCode, 404,
        `IDOR ${method} ${url} -> ${r.statusCode} ${r.body}`);
    }
    // Participante do QR de uma mesa não abre sessão de outra.
    const menuB = (await s.must(
      "POST", `${TB}/tables/${bTable.id}/qr-token`, s.outsider.auth, {}))
      .json().token;
    const crossParticipant = await s.call(
      "GET", `/public/menu/${menuB}/session`, null, undefined,
      { "x-participant-token": s.participantToken });
    assert.equal(crossParticipant.statusCode, 404);
  } finally {
    await s.app.close();
  }
});

test("PIN, impersonation, suspensão e plano fecham o que devem", async () => {
  const s = await seed();
  try {
    const pinLogin = (await s.must("POST", "/auth/pin-login", null, {
      tenantSlug: s.owner.tenant.slug, pin: "12345678",
    })).json();
    const pinAuth = { authorization: `Bearer ${pinLogin.accessToken}` };
    for (const [method, url, payload] of [
      ["GET", `${s.T}/finance/entries`, undefined],
      ["GET", `/tenants/${s.owner.tenant.id}/members`, undefined],
      ["PUT", `${s.T}/settings`, { displayName: "X" }],
      ["GET", "/admin/overview", undefined],
      ["POST", "/tenants", { name: "Nova" }],
      ["GET", `${s.T}/integrations`, undefined],
      ["GET", `${s.T}/loyalty/coupons`, undefined],
      ["PUT", `${s.T}/reservations/config`,
        { reservationsEnabled: true }],
      ["POST", `${s.T}/reservations/public-token`, {}],
    ] as const) {
      const r = await s.call(method, url, pinAuth, payload);
      assert.equal(r.statusCode, 403, `PIN ${method} ${url}`);
      assert.equal(r.json().error.code, "pin_not_allowed");
    }
    assert.equal(
      (await s.call("GET", `${s.T}/orders`, pinAuth)).statusCode, 200);
    assert.equal((await s.call("GET",
      `/tenants/${s.outsider.tenant.id}/products`, pinAuth))
      .statusCode, 404);

    const imp = (await s.must("POST",
      `/admin/tenants/${s.outsider.tenant.id}/impersonate`,
      s.admin.auth, {})).json();
    const impAuth = { authorization: `Bearer ${imp.token}` };
    assert.equal((await s.call("GET",
      `/tenants/${s.outsider.tenant.id}/products`, impAuth))
      .statusCode, 200);
    assert.equal((await s.call("POST",
      `/tenants/${s.outsider.tenant.id}/products`, impAuth,
      { name: "X", priceCents: 1 })).statusCode, 403);
    assert.equal(
      (await s.call("GET", `${s.T}/products`, impAuth)).statusCode, 404);
    assert.equal(
      (await s.call("GET", "/me", impAuth)).statusCode, 404);
    assert.equal(
      (await s.call("GET", "/admin/overview", impAuth)).statusCode, 404);

    await s.store.updateTenantAdmin(
      s.outsider.tenant.id, { status: "suspended" });
    assert.equal((await s.call("GET",
      `/tenants/${s.outsider.tenant.id}/products`, s.outsider.auth))
      .statusCode, 403);
    assert.equal((await s.call("GET",
      `/tenants/${s.outsider.tenant.id}/products`, s.waiter.auth))
      .statusCode, 404);
    await s.store.updateTenantAdmin(
      s.outsider.tenant.id, { status: "active" });

    // Plano básico sem delivery/câmeras: rota do tenant 403 de
    // upgrade e link público 404 genérico.
    await s.must("POST",
      `/admin/tenants/${s.owner.tenant.id}/subscription`, s.admin.auth,
      { planSlug: "basico" });
    assert.equal(
      (await s.call("GET", `${s.T}/cameras`, s.owner.auth)).statusCode,
      403);
    assert.equal((await s.call(
      "GET", `${s.T}/delivery/channels`, s.owner.auth)).statusCode, 403);
    assert.equal((await s.call(
      "GET", `/public/delivery/${s.deliveryToken}`, null)).statusCode,
      404);
    assert.equal(
      (await s.call("GET", `${s.T}/products`, s.owner.auth)).statusCode,
      200);
  } finally {
    await s.app.close();
  }
});

test("webhook Pix: assinatura, valor, replay e provedor desconhecido", async () => {
  const s = await seed();
  try {
    const hook = async (payload: any, secret = SANDBOX_WEBHOOK_SECRET,
      provider = "simulated") => {
      const raw = JSON.stringify(payload);
      return s.app.inject({
        method: "POST", url: `/webhooks/pix/${provider}`,
        headers: {
          "content-type": "application/json",
          "x-signature": signWebhookPayload(secret, raw),
        },
        payload: raw,
      });
    };
    assert.equal((await hook({
      externalId: s.intent.externalId, status: "paid", amountCents: 1,
    })).statusCode, 400);
    assert.equal((await hook({
      externalId: s.intent.externalId, status: "paid", amountCents: 500,
    })).statusCode, 200);
    const replay = await hook({
      externalId: s.intent.externalId, status: "paid", amountCents: 500,
    });
    assert.equal(replay.statusCode, 200);
    assert.equal(replay.json().duplicate, true);
    assert.equal((await hook(
      { externalId: s.intent.externalId, status: "paid" },
      "segredo-errado")).statusCode, 401);
    assert.equal((await hook(
      { externalId: s.intent.externalId, status: "paid" },
      SANDBOX_WEBHOOK_SECRET, "provedor-x")).statusCode, 503);
    assert.equal((await hook(
      { externalId: "nao-existe", status: "paid" })).statusCode, 404);
  } finally {
    await s.app.close();
  }
});

test("TOTP do admin e reset de senha: fluxo feliz completo", async () => {
  const s = await seed();
  try {
    const setupRes = await s.must("POST", "/admin/totp/setup",
      s.admin.auth, { password: "senha-forte-123" });
    const secret = setupRes.json().secret;
    const confirm = await s.must("POST", "/admin/totp/confirm",
      s.admin.auth, { code: totpCode(secret) });
    const recovery = confirm.json().recoveryCodes;
    assert.equal(recovery.length, 8);
    // Login do admin agora exige o segundo fator.
    const login = await s.must("POST", "/auth/login", null, {
      email: s.admin.email, password: "senha-forte-123",
    });
    assert.equal(login.json().totpRequired, true);
    const totpLogin = await s.must("POST", "/auth/login/totp", null, {
      challengeToken: login.json().challengeToken,
      code: recovery[0],
    });
    assert.ok(totpLogin.json().accessToken);
    // Reset: token capturado do adaptador de e-mail injetado.
    await s.must("POST", "/auth/forgot", null,
      { email: s.sacrificial.email });
    const token = s.sentResets[s.sentResets.length - 1]!.token;
    await s.must("POST", "/auth/reset", null,
      { token, newPassword: "nova-senha-123" });
    const relogin = await s.must("POST", "/auth/login", null, {
      email: s.sacrificial.email, password: "nova-senha-123",
    });
    assert.ok(relogin.json().accessToken);
    // Token de reset é de uso único.
    assert.equal((await s.call("POST", "/auth/reset", null,
      { token, newPassword: "outra-senha-123" })).statusCode, 400);
  } finally {
    await s.app.close();
  }
});

test("regressões: busca de clientes, NUL e aniversário inválido", async () => {
  const s = await seed();
  try {
    // Busca só por nome (sem dígito) não pode trazer todos os
    // clientes: o telefone casava com includes("")/LIKE '%%'.
    const byName = await s.must("GET",
      `${s.T}/customers?q=zzz-nao-existe`, s.owner.auth);
    assert.deepEqual(byName.json().customers, []);
    const byPhone = await s.must("GET",
      `${s.T}/customers?q=55554444`, s.owner.auth);
    assert.equal(byPhone.json().customers.length, 1);
    // NUL no corpo e na URL: 400 tratado (no Postgres seria 500).
    const nulBody = await s.app.inject({
      method: "POST", url: "/auth/register",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({
        tenantName: "Bar\u0000X", name: "A",
        email: "nul@exemplo.com", password: "senha-forte-123",
      }),
    });
    assert.equal(nulBody.statusCode, 400, nulBody.body);
    const nulQuery = await s.call("GET",
      `${s.T}/customers?q=%00abc`, s.owner.auth);
    assert.equal(nulQuery.statusCode, 400, nulQuery.body);
    // Aniversário impossível/futuro não grava mais na fidelidade,
    // nem pelo fechamento nem pelo delivery público.
    const order = (await s.must("POST", `${s.T}/orders`, s.owner.auth,
      { type: "counter" })).json().order;
    const item = (await s.must(
      "POST", `${s.T}/orders/${order.id}/items`, s.owner.auth,
      { productId: s.product.id, quantity: 1 })).json().item;
    for (let i = 0; i < 3; i++)
      await s.must("POST", `${s.T}/kds/items/${item.id}/advance`,
        s.owner.auth, {});
    for (const birthday of ["2026-02-30", "2999-01-01"]) {
      const close = await s.call(
        "POST", `${s.T}/orders/${order.id}/close`, s.owner.auth, {
          customerPhone: "11966665555", customerBirthday: birthday,
          payments: [{ method: "cash", amountCents: 100000 }],
        });
      assert.equal(close.statusCode, 400,
        `close birthday ${birthday} -> ${close.body}`);
      const delivery = await s.call(
        "POST", `/public/delivery/${s.deliveryToken}/orders`, null, {
          name: "Cli", phone: "11955554444", birthday,
          fulfillment: "pickup",
          items: [{ productId: s.product.id, quantity: 1 }],
        });
      assert.equal(delivery.statusCode, 400,
        `delivery birthday ${birthday} -> ${delivery.body}`);
    }
  } finally {
    await s.app.close();
  }
});

test("auth adulterada, corpo malformado e extremos de dinheiro", async () => {
  const s = await seed();
  try {
    const [h, p, sig] = s.owner.accessToken.split(".");
    const tampered = Buffer.from(JSON.stringify(
      { sub: s.outsider.user.id, exp: 9999999999 })).toString("base64url");
    for (const header of [
      `Bearer ${h}.${tampered}.${sig}`,
      `Bearer ${Buffer.from('{"alg":"none"}').toString("base64url")}.${p}.`,
      `Bearer ${s.owner.accessToken}.extra`,
      `bearer ${s.owner.accessToken}`,
    ]) {
      const r = await s.call("GET", "/me", { authorization: header });
      assert.equal(r.statusCode, 401, header.slice(0, 40));
    }
    const malformed = await s.app.inject({
      method: "POST", url: "/auth/login",
      headers: { "content-type": "application/json" },
      payload: "{oops",
    });
    assert.equal(malformed.statusCode, 400);
    const huge = await s.app.inject({
      method: "POST", url: "/auth/login",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({
        email: "a@b.com", password: "x".repeat(1_100_000),
      }),
    });
    assert.equal(huge.statusCode, 413);
    // __proto__ não polui o processo.
    await s.must("POST", `${s.T}/categories`, s.owner.auth,
      JSON.parse('{"name":"Proto","__proto__":{"polluted":true}}'));
    assert.equal(({} as any).polluted, undefined);
    // Desconto maior que o subtotal e pagamento insuficiente: 400.
    const order = (await s.must("POST", `${s.T}/orders`, s.owner.auth,
      { type: "counter" })).json().order;
    const item = (await s.must(
      "POST", `${s.T}/orders/${order.id}/items`, s.owner.auth,
      { productId: s.product.id, quantity: 1 })).json().item;
    for (let i = 0; i < 3; i++)
      await s.must("POST", `${s.T}/kds/items/${item.id}/advance`,
        s.owner.auth, {});
    assert.equal((await s.call(
      "POST", `${s.T}/orders/${order.id}/close`, s.owner.auth, {
        discountCents: 999999,
        payments: [{ method: "cash", amountCents: 1 }],
      })).statusCode, 400);
    assert.equal((await s.call(
      "POST", `${s.T}/orders/${order.id}/close`, s.owner.auth, {
        payments: [{ method: "cash", amountCents: 1 }],
      })).statusCode, 400);
    assert.equal((await s.call(
      "POST", `${s.T}/loyalty/accounts/${s.loyalty.id}/adjust`,
      s.owner.auth,
      { points: -10_000_000, reason: "teste extremo" })).statusCode,
      409);
    assert.equal((await s.call("GET",
      `${s.T}/finance/dre?from=2026-12-31&to=2026-01-01`,
      s.owner.auth)).statusCode, 400);
  } finally {
    await s.app.close();
  }
});
