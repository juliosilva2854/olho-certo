// Núcleo puro da fila offline do PDV (sem DOM/IndexedDB/React):
// ordenação, aplicação dos desfechos da sincronização, backoff e a
// projeção otimista das comandas (o que a tela mostra enquanto a
// operação ainda não chegou ao servidor). Testado em
// apps/web/test/queue-core.test.ts com o runner do Node.
// Ver docs/offline-pwa.md.

import type {
  OrderDetail, OrderItem, OrderSummary, PaymentMethod, Station,
} from "../types";

export type OfflineOpKind =
  | "order.create" | "order.add_item"
  | "order.request_bill" | "order.close";

/**
 * Dados só p/ exibição/projeção local (nome e preço do produto,
 * rótulo da mesa). NUNCA vão no payload: o servidor valida o
 * payload de forma estrita e usa o preço atual do catálogo dele.
 */
export interface OperationSnapshot {
  tableLabel?: string | null;
  customerName?: string | null;
  productName?: string;
  unitPriceCents?: number;
  station?: Station;
  /** Resumo das escolhas (adicionais/combo/metades) p/ exibição. */
  selectionSummary?: string;
}

export interface QueuedOperation {
  clientOperationId: string;
  tenantId: string;
  /** Quem lançou offline (auditoria; quem sincroniza pode ser outro). */
  userId: string | null;
  kind: OfflineOpKind;
  payload: Record<string, unknown>;
  snapshot: OperationSnapshot;
  /** Texto curto p/ o painel ("2× Porção · Mesa 7"). */
  summary: string;
  clientCreatedAt: string;
  /** Ordem de lançamento neste aparelho (crescente, por aparelho). */
  seq: number;
  attempts: number;
  lastError: string | null;
}

export interface RejectedOperation extends QueuedOperation {
  rejectedAt: string;
  error: { code: string; message: string };
}

export interface SyncResultEntry {
  clientOperationId: string;
  status: "applied" | "duplicate" | "rejected" | "in_progress";
  result?: Record<string, unknown>;
  error?: { code: string; message: string };
}

/** Comanda aberta offline: id local até o servidor confirmar. */
export const localOrderId = (clientOperationId: string): string =>
  `local:${clientOperationId}`;

export function parseLocalOrderId(orderId: string): string | null {
  return orderId.startsWith("local:") && orderId.length > 6
    ? orderId.slice(6) : null;
}
export const isLocalOrderId = (orderId: string): boolean =>
  parseLocalOrderId(orderId) !== null;

/** Fila ordenada: ordem de lançamento (seq), desempate estável. */
export function sortQueue<T extends QueuedOperation>(ops: T[]): T[] {
  return [...ops].sort((a, b) =>
    a.seq - b.seq ||
    a.clientCreatedAt.localeCompare(b.clientCreatedAt) ||
    a.clientOperationId.localeCompare(b.clientOperationId));
}

export const SYNC_BATCH_SIZE = 50;

export function nextBatch(
  ops: QueuedOperation[], size: number = SYNC_BATCH_SIZE,
): QueuedOperation[] {
  return sortQueue(ops).slice(0, size);
}

/**
 * Backoff entre tentativas de sincronização: 1s, 2s, 4s… teto de
 * 60s. O chamador soma um jitter pequeno p/ terminais da mesma loja
 * não baterem todos no mesmo segundo quando a rede volta.
 */
export function backoffMs(consecutiveFailures: number): number {
  const exponent = Math.min(Math.max(consecutiveFailures, 0), 6);
  return Math.min(60_000, 1000 * 2 ** exponent);
}

/**
 * Falha de rede (API/internet fora) × erro de regra do servidor.
 * fetch rejeita com TypeError quando não alcança o servidor;
 * ApiError (name próprio) é resposta do servidor e não enfileira.
 */
export function isNetworkError(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  return err instanceof Error && err.name === "AbortError";
}

export interface AppliedOutcome {
  op: QueuedOperation;
  result: Record<string, unknown>;
  duplicate: boolean;
}
export interface ApplyResultsOutcome {
  /** Continuam na fila (in_progress ou sem desfecho no lote). */
  remaining: QueuedOperation[];
  applied: AppliedOutcome[];
  rejected: Array<{
    op: QueuedOperation;
    error: { code: string; message: string };
  }>;
  inProgress: QueuedOperation[];
}

/**
 * Aplica os desfechos do servidor à fila: applied/duplicate saem,
 * rejected sai da fila p/ revisão humana (nada some em silêncio),
 * in_progress e operações sem desfecho continuam pendentes.
 */
export function applySyncResults(
  queue: QueuedOperation[], results: SyncResultEntry[],
): ApplyResultsOutcome {
  const byId = new Map(results.map((r) => [r.clientOperationId, r]));
  const outcome: ApplyResultsOutcome = {
    remaining: [], applied: [], rejected: [], inProgress: [],
  };
  for (const op of sortQueue(queue)) {
    const entry = byId.get(op.clientOperationId);
    if (!entry) {
      outcome.remaining.push(op);
    } else if (entry.status === "applied" || entry.status === "duplicate") {
      outcome.applied.push({
        op, result: entry.result ?? {},
        duplicate: entry.status === "duplicate",
      });
    } else if (entry.status === "rejected") {
      outcome.rejected.push({
        op,
        error: entry.error ?? {
          code: "rejected",
          message: "Operação recusada pelo servidor.",
        },
      });
    } else {
      outcome.inProgress.push(op);
      outcome.remaining.push(op);
    }
  }
  return outcome;
}

/** A operação mira esta comanda? (id do servidor ou abertura local) */
function targetsOrder(
  op: QueuedOperation, orderId: string,
  createOpToOrderId: ReadonlyMap<string, string>,
): boolean {
  const payloadOrderId = op.payload.orderId;
  if (typeof payloadOrderId === "string" && payloadOrderId === orderId)
    return true;
  const dependency = op.payload.orderClientOperationId;
  if (typeof dependency !== "string") return false;
  if (localOrderId(dependency) === orderId) return true;
  return createOpToOrderId.get(dependency) === orderId;
}

export type ProjectedOrderSummary = OrderSummary & {
  /** Tem operação aguardando sincronização neste aparelho. */
  pendingSync?: boolean;
};

/**
 * Lista de comandas abertas como a tela deve mostrar: as do
 * servidor (ou do cache de leitura) com as operações da fila
 * aplicadas por cima, em ordem. Fechamento enfileirado tira a
 * comanda da lista; abertura offline entra com id local.
 */
export function projectOpenOrders(
  serverOrders: OrderSummary[],
  queue: QueuedOperation[],
  createOpToOrderId: ReadonlyMap<string, string> = new Map(),
): ProjectedOrderSummary[] {
  const byId = new Map<string, ProjectedOrderSummary>(
    serverOrders.map((o) => [o.id, { ...o }]),
  );
  for (const op of sortQueue(queue)) {
    if (op.kind === "order.create") {
      const serverId = createOpToOrderId.get(op.clientOperationId);
      const id = serverId ?? localOrderId(op.clientOperationId);
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          type: op.payload.type === "table" ? "table" : "counter",
          status: "open",
          tableId: typeof op.payload.tableId === "string"
            ? op.payload.tableId : null,
          tableLabel: op.snapshot.tableLabel ?? null,
          parentOrderId: null,
          participantName: null,
          customerName: op.snapshot.customerName ??
            (typeof op.payload.customerName === "string"
              ? op.payload.customerName : null),
          waiterId: op.userId,
          openedAt: op.clientCreatedAt,
          closedAt: null,
          itemCount: 0,
          totalCents: 0,
          billRequestedAt: null,
          pendingSync: true,
        });
      } else {
        byId.get(id)!.pendingSync = true;
      }
      continue;
    }
    const targetId = [...byId.keys()].find((id) =>
      targetsOrder(op, id, createOpToOrderId));
    if (!targetId) continue;
    const order = byId.get(targetId)!;
    order.pendingSync = true;
    if (op.kind === "order.add_item") {
      const quantity = Number(op.payload.quantity) || 0;
      order.itemCount += quantity;
      order.totalCents += quantity * (op.snapshot.unitPriceCents ?? 0);
    } else if (op.kind === "order.request_bill") {
      order.billRequestedAt ??= op.clientCreatedAt;
    } else if (op.kind === "order.close") {
      byId.delete(targetId);
    }
  }
  return [...byId.values()]
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt));
}

export type ProjectedOrderDetail = OrderDetail & { pendingSync?: boolean };

function emptyDetail(op: QueuedOperation): ProjectedOrderDetail {
  return {
    id: localOrderId(op.clientOperationId),
    type: op.payload.type === "table" ? "table" : "counter",
    status: "open",
    tableId: typeof op.payload.tableId === "string"
      ? op.payload.tableId : null,
    tableLabel: op.snapshot.tableLabel ?? null,
    parentOrderId: null,
    participantName: null,
    customerName: op.snapshot.customerName ??
      (typeof op.payload.customerName === "string"
        ? op.payload.customerName : null),
    waiterId: op.userId,
    openedAt: op.clientCreatedAt,
    closedAt: null,
    itemCount: 0,
    totalCents: 0,
    billRequestedAt: null,
    items: [],
    payments: [],
    subtotalCents: 0,
    discountCents: 0,
    discountPercent: null,
    serviceFeePercent: null,
    serviceFeeCents: 0,
    paidCents: 0,
    remainingCents: 0,
    splitCount: null,
    changeCents: 0,
    perPersonCents: null,
    pendingSync: true,
  };
}

/**
 * Detalhe da comanda com a fila aplicada: parte do detalhe do
 * servidor/cache (ou da abertura offline) e soma itens, conta
 * pedida e fechamento enfileirados. Totais recalculados com a
 * mesma regra do servidor (desconto, taxa sobre o líquido).
 * Devolve null se a comanda não existe nem local nem na base.
 */
export function projectOrderDetail(
  base: OrderDetail | null,
  queue: QueuedOperation[],
  orderId: string,
  createOpToOrderId: ReadonlyMap<string, string> = new Map(),
): ProjectedOrderDetail | null {
  let detail: ProjectedOrderDetail | null = base
    ? { ...base, items: [...base.items], payments: [...base.payments] }
    : null;
  for (const op of sortQueue(queue)) {
    if (op.kind === "order.create") {
      const serverId = createOpToOrderId.get(op.clientOperationId);
      const id = serverId ?? localOrderId(op.clientOperationId);
      if (id === orderId && !detail) detail = emptyDetail(op);
      else if (id === orderId && detail) detail.pendingSync = true;
      continue;
    }
    if (!detail || !targetsOrder(op, orderId, createOpToOrderId))
      continue;
    detail.pendingSync = true;
    if (op.kind === "order.add_item") {
      const quantity = Number(op.payload.quantity) || 0;
      const station = op.snapshot.station ?? "none";
      const item: OrderItem = {
        id: `local-item:${op.clientOperationId}`,
        productId: String(op.payload.productId ?? ""),
        productName: op.snapshot.productName ?? "Item",
        unitPriceCents: op.snapshot.unitPriceCents ?? 0,
        quantity,
        note: [
          typeof op.payload.note === "string" ? op.payload.note : null,
          op.snapshot.selectionSummary ?? null,
        ].filter(Boolean).join(" · ") || null,
        station,
        // Igual ao servidor: estação "none" nasce entregue.
        status: station === "none" ? "delivered" : "pending",
        createdAt: op.clientCreatedAt,
        source: "staff",
        authorName: null,
      };
      detail.items.push(item);
    } else if (op.kind === "order.request_bill") {
      detail.billRequestedAt ??= op.clientCreatedAt;
      if (typeof op.payload.splitCount === "number")
        detail.splitCount = op.payload.splitCount;
    } else if (op.kind === "order.close") {
      detail.status = "closed";
      detail.closedAt = op.clientCreatedAt;
      const discountPercent =
        typeof op.payload.discountPercent === "number"
          ? op.payload.discountPercent : null;
      const subtotal = detail.items
        .filter((i) => i.status !== "cancelled")
        .reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0);
      detail.discountPercent = discountPercent;
      detail.discountCents = discountPercent
        ? Math.round(subtotal * discountPercent / 100)
        : (typeof op.payload.discountCents === "number"
            ? op.payload.discountCents : 0);
      const serviceFeePercent =
        typeof op.payload.serviceFeePercent === "number"
          ? op.payload.serviceFeePercent : 0;
      detail.serviceFeePercent = serviceFeePercent;
      detail.serviceFeeCents = Math.round(
        (subtotal - detail.discountCents) * serviceFeePercent / 100);
      if (typeof op.payload.splitCount === "number")
        detail.splitCount = op.payload.splitCount;
      const payments = Array.isArray(op.payload.payments)
        ? op.payload.payments as Array<{
            method: PaymentMethod; amountCents: number;
          }>
        : [];
      for (const payment of payments) {
        detail.payments.push({
          id: `local-payment:${op.clientOperationId}:${payment.method}`,
          method: payment.method,
          amountCents: payment.amountCents,
          createdAt: op.clientCreatedAt,
          provider: null, externalId: null, nsu: null, authCode: null,
          paymentIntentId: null, reversedAt: null,
        });
      }
    }
  }
  if (!detail) return null;
  const subtotal = detail.items
    .filter((i) => i.status !== "cancelled")
    .reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0);
  detail.itemCount = detail.items
    .filter((i) => i.status !== "cancelled")
    .reduce((sum, i) => sum + i.quantity, 0);
  detail.subtotalCents = subtotal;
  detail.totalCents = detail.status === "closed"
    ? subtotal - detail.discountCents + detail.serviceFeeCents
    : subtotal;
  detail.paidCents = detail.payments
    .filter((p) => !p.reversedAt)
    .reduce((sum, p) => sum + p.amountCents, 0);
  detail.remainingCents = Math.max(0, detail.totalCents - detail.paidCents);
  detail.changeCents = detail.status === "closed"
    ? Math.max(0, detail.paidCents - detail.totalCents) : 0;
  detail.perPersonCents = detail.splitCount && detail.splitCount > 1
    ? Math.ceil(detail.totalCents / detail.splitCount) : null;
  return detail;
}
