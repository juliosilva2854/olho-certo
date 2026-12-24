// Testes da lógica pura da fila offline (sem navegador):
// node --test test/queue-core.test.ts (type stripping do Node 24).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applySyncResults, backoffMs, isLocalOrderId, isNetworkError,
  localOrderId, nextBatch, parseLocalOrderId, projectOpenOrders,
  projectOrderDetail, sortQueue,
  type QueuedOperation,
} from "../src/offline/queue-core.ts";
import type { OrderDetail, OrderSummary } from "../src/types.ts";

let seq = 0;
function op(
  kind: QueuedOperation["kind"],
  payload: Record<string, unknown>,
  snapshot: QueuedOperation["snapshot"] = {},
): QueuedOperation {
  seq += 1;
  return {
    clientOperationId: `op-${seq}`,
    tenantId: "tenant-1",
    userId: "user-1",
    kind, payload, snapshot,
    summary: kind,
    clientCreatedAt: new Date(2026, 11, 23, 20, 0, seq).toISOString(),
    seq, attempts: 0, lastError: null,
  };
}

const serverOrder = (over: Partial<OrderSummary> = {}): OrderSummary => ({
  id: "order-1", type: "table", status: "open", tableId: "table-1",
  tableLabel: "Mesa 1", parentOrderId: null, participantName: null,
  customerName: null, waiterId: "user-1",
  openedAt: "2026-12-23T19:00:00.000Z", closedAt: null,
  itemCount: 1, totalCents: 500, billRequestedAt: null,
  ...over,
});

test("fila ordenada por seq e lote respeita a ordem", () => {
  const a = op("order.create", { type: "counter" });
  const b = op("order.add_item", { productId: "p1", quantity: 1 });
  const c = op("order.close", { payments: [] });
  assert.deepEqual(sortQueue([c, a, b]).map((o) => o.seq),
    [a.seq, b.seq, c.seq]);
  assert.deepEqual(nextBatch([c, b, a], 2).map((o) => o.seq),
    [a.seq, b.seq]);
});

test("backoff cresce e tem teto de 60s", () => {
  assert.equal(backoffMs(0), 1000);
  assert.equal(backoffMs(1), 2000);
  assert.equal(backoffMs(3), 8000);
  assert.equal(backoffMs(20), 60_000);
});

test("erro de rede × erro do servidor", () => {
  assert.equal(isNetworkError(new TypeError("fetch failed")), true);
  const apiError = new Error("conflito");
  apiError.name = "ApiError";
  assert.equal(isNetworkError(apiError), false);
  assert.equal(isNetworkError(new Error("outro")), false);
});

test("id local de comanda", () => {
  assert.equal(localOrderId("abc"), "local:abc");
  assert.equal(parseLocalOrderId("local:abc"), "abc");
  assert.equal(parseLocalOrderId("550e8400-e29b-41d4-a716-446655440000"),
    null);
  assert.equal(isLocalOrderId("local:abc"), true);
});

test("desfechos: aplicada/duplicada sai, rejeitada vai p/ revisão, in_progress fica", () => {
  const a = op("order.create", { type: "counter" });
  const b = op("order.add_item", { productId: "p1", quantity: 1 });
  const c = op("order.request_bill", {});
  const d = op("order.close", { payments: [] });
  const e = op("order.create", { type: "counter" });
  const outcome = applySyncResults([a, b, c, d, e], [
    { clientOperationId: a.clientOperationId, status: "applied",
      result: { order: { id: "order-9" } } },
    { clientOperationId: b.clientOperationId, status: "duplicate",
      result: { item: { id: "item-1" } } },
    { clientOperationId: c.clientOperationId, status: "rejected",
      error: { code: "conflict", message: "Mesa já fechada" } },
    { clientOperationId: d.clientOperationId, status: "in_progress" },
    // e sem desfecho: continua na fila
  ]);
  assert.deepEqual(outcome.applied.map((x) => x.op.seq), [a.seq, b.seq]);
  assert.equal(outcome.applied[1]!.duplicate, true);
  assert.deepEqual(outcome.rejected.map((x) => x.op.seq), [c.seq]);
  assert.equal(outcome.rejected[0]!.error.message, "Mesa já fechada");
  assert.deepEqual(outcome.remaining.map((o) => o.seq), [d.seq, e.seq]);
  assert.deepEqual(outcome.inProgress.map((o) => o.seq), [d.seq]);
});

test("projeção da lista: abertura local, item, conta pedida e fechamento", () => {
  const create = op("order.create",
    { type: "table", tableId: "table-7" }, { tableLabel: "Mesa 7" });
  const add = op("order.add_item", {
    orderClientOperationId: create.clientOperationId,
    productId: "p1", quantity: 2,
  }, { productName: "Porção", unitPriceCents: 5000, station: "kitchen" });
  const bill = op("order.request_bill", {
    orderClientOperationId: create.clientOperationId,
  });
  const projected = projectOpenOrders(
    [serverOrder()], [bill, add, create]);
  assert.equal(projected.length, 2);
  const local = projected.find(
    (o) => o.id === localOrderId(create.clientOperationId))!;
  assert.equal(local.tableLabel, "Mesa 7");
  assert.equal(local.itemCount, 2);
  assert.equal(local.totalCents, 10000);
  assert.ok(local.billRequestedAt);
  assert.equal(local.pendingSync, true);

  const close = op("order.close", {
    orderClientOperationId: create.clientOperationId,
    payments: [{ method: "cash", amountCents: 10000 }],
  });
  const afterClose = projectOpenOrders(
    [serverOrder()], [create, add, close]);
  assert.deepEqual(afterClose.map((o) => o.id), ["order-1"]);
});

test("projeção do detalhe local: itens, taxa, troco e status fechada", () => {
  const create = op("order.create",
    { type: "counter", customerName: "Maria" });
  const add = op("order.add_item", {
    orderClientOperationId: create.clientOperationId,
    productId: "p1", quantity: 2,
  }, { productName: "Porção", unitPriceCents: 5000, station: "kitchen" });
  const close = op("order.close", {
    orderClientOperationId: create.clientOperationId,
    serviceFeePercent: 10,
    payments: [{ method: "cash", amountCents: 12000 }],
    deliverPendingItems: true,
  });
  const detail = projectOrderDetail(
    null, [create, add, close], localOrderId(create.clientOperationId))!;
  assert.equal(detail.status, "closed");
  assert.equal(detail.subtotalCents, 10000);
  assert.equal(detail.serviceFeeCents, 1000);
  assert.equal(detail.totalCents, 11000);
  assert.equal(detail.paidCents, 12000);
  assert.equal(detail.changeCents, 1000);
  assert.equal(detail.remainingCents, 0);
  assert.equal(detail.items.length, 1);
  assert.equal(detail.items[0]!.status, "pending");
  assert.equal(detail.pendingSync, true);
});

test("projeção sobre detalhe do servidor soma item enfileirado", () => {
  const base: OrderDetail = {
    ...serverOrder(),
    items: [{
      id: "item-1", productId: "p0", productName: "Água",
      unitPriceCents: 500, quantity: 1, note: null, station: "none",
      status: "delivered", createdAt: "2026-12-23T19:01:00.000Z",
      source: "staff", authorName: null,
    }],
    payments: [], subtotalCents: 500, discountCents: 0,
    discountPercent: null, serviceFeePercent: null, serviceFeeCents: 0,
    paidCents: 0, remainingCents: 500, splitCount: null,
    changeCents: 0, perPersonCents: null,
  };
  const add = op("order.add_item",
    { orderId: "order-1", productId: "p1", quantity: 1 },
    { productName: "Cerveja", unitPriceCents: 2000, station: "bar" });
  const detail = projectOrderDetail(base, [add], "order-1")!;
  assert.equal(detail.items.length, 2);
  assert.equal(detail.subtotalCents, 2500);
  assert.equal(detail.totalCents, 2500);
  assert.equal(detail.remainingCents, 2500);
  assert.equal(detail.pendingSync, true);
  // Base não é mutada.
  assert.equal(base.items.length, 1);
});

test("comanda inexistente sem fila devolve null", () => {
  assert.equal(projectOrderDetail(null, [], "local:nada"), null);
});
