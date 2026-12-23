// Chamadas tipadas aos recursos das fases 2 (catálogo + salão + equipe),
// 3 (comandas, KDS, caixa, QR de mesa e cardápio público) e 4
// (integrações, Pix/TEF, fiscal e impressão — modo simulado/sandbox).
// Todas as rotas são escopadas pelo tenant: /tenants/:tid/...

import { api, unwrapItem, unwrapList } from "./api";
import type {
  Area,
  CashCurrent,
  CashSession,
  CashSummary,
  Category,
  DiningTable,
  FiscalDocument,
  FiscalDocumentType,
  Integration,
  IntegrationConfig,
  IntegrationType,
  KdsItem,
  Member,
  OrderDetail,
  OrderItem,
  OrderSummary,
  OrderType,
  PaymentIntent,
  PaymentMethod,
  PrintJob,
  PrintJobKind,
  PrintJobStatus,
  Product,
  PublicMenu,
  Role,
  Station,
  TableQrToken,
  TableShape,
  TableStatus,
} from "./types";

const base = (tenantId: string) => `/tenants/${tenantId}`;

// ---- Categorias ----

export interface CategoryInput {
  name: string;
  sortOrder: number;
  active: boolean;
  /** Classificação fiscal padrão (fase 4, opcional). */
  ncm?: string | null;
  cfop?: string | null;
  csosn?: string | null;
}

export async function listCategories(tenantId: string): Promise<Category[]> {
  const data = await api<unknown>(`${base(tenantId)}/categories`);
  return unwrapList<Category>(data, "categories")
    .map((c) => ({
      ...c,
      sortOrder: Number(c.sortOrder) || 0,
      productCount: Number(c.productCount) || 0,
      ncm: c.ncm ?? null,
      cfop: c.cfop ?? null,
      csosn: c.csosn ?? null,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "pt-BR"));
}

export async function createCategory(tenantId: string, input: CategoryInput): Promise<Category> {
  const data = await api<unknown>(`${base(tenantId)}/categories`, { method: "POST", body: input });
  return unwrapItem<Category>(data, "category");
}

export async function updateCategory(
  tenantId: string,
  id: string,
  input: Partial<CategoryInput>,
): Promise<Category> {
  const data = await api<unknown>(`${base(tenantId)}/categories/${id}`, { method: "PATCH", body: input });
  return unwrapItem<Category>(data, "category");
}

export async function deleteCategory(tenantId: string, id: string): Promise<void> {
  await api(`${base(tenantId)}/categories/${id}`, { method: "DELETE" });
}

// ---- Produtos ----

export interface ProductInput {
  categoryId: string;
  name: string;
  description: string | null;
  priceCents: number;
  station: Station;
  active: boolean;
  /** Classificação fiscal (fase 4, opcional). */
  ncm?: string | null;
  cfop?: string | null;
  csosn?: string | null;
}

export async function listProducts(tenantId: string): Promise<Product[]> {
  const data = await api<unknown>(`${base(tenantId)}/products`);
  return unwrapList<Product>(data, "products")
    .map((p) => ({
      ...p,
      priceCents: Number(p.priceCents) || 0,
      description: p.description ?? null,
      ncm: p.ncm ?? null,
      cfop: p.cfop ?? null,
      csosn: p.csosn ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export async function createProduct(tenantId: string, input: ProductInput): Promise<Product> {
  const data = await api<unknown>(`${base(tenantId)}/products`, { method: "POST", body: input });
  return unwrapItem<Product>(data, "product");
}

export async function updateProduct(
  tenantId: string,
  id: string,
  input: Partial<ProductInput>,
): Promise<Product> {
  const data = await api<unknown>(`${base(tenantId)}/products/${id}`, { method: "PATCH", body: input });
  return unwrapItem<Product>(data, "product");
}

export async function deleteProduct(tenantId: string, id: string): Promise<void> {
  await api(`${base(tenantId)}/products/${id}`, { method: "DELETE" });
}

// ---- Áreas / setores ----

export interface AreaInput {
  name: string;
  sortOrder: number;
}

export async function listAreas(tenantId: string): Promise<Area[]> {
  const data = await api<unknown>(`${base(tenantId)}/areas`);
  return unwrapList<Area>(data, "areas")
    .map((a) => ({ ...a, sortOrder: Number(a.sortOrder) || 0 }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "pt-BR"));
}

export async function createArea(tenantId: string, input: AreaInput): Promise<Area> {
  const data = await api<unknown>(`${base(tenantId)}/areas`, { method: "POST", body: input });
  return unwrapItem<Area>(data, "area");
}

export async function updateArea(tenantId: string, id: string, input: Partial<AreaInput>): Promise<Area> {
  const data = await api<unknown>(`${base(tenantId)}/areas/${id}`, { method: "PATCH", body: input });
  return unwrapItem<Area>(data, "area");
}

export async function deleteArea(tenantId: string, id: string): Promise<void> {
  await api(`${base(tenantId)}/areas/${id}`, { method: "DELETE" });
}

// ---- Mesas ----

export interface TableInput {
  areaId: string;
  label: string;
  seats: number;
  shape: TableShape;
  posX: number;
  posY: number;
  status: TableStatus;
  active: boolean;
}

function normalizeTable(t: DiningTable): DiningTable {
  return {
    ...t,
    seats: Number(t.seats) || 0,
    posX: Number(t.posX) || 0,
    posY: Number(t.posY) || 0,
  };
}

export async function listTables(tenantId: string): Promise<DiningTable[]> {
  const data = await api<unknown>(`${base(tenantId)}/tables`);
  return unwrapList<DiningTable>(data, "tables")
    .map(normalizeTable)
    .sort((a, b) =>
      a.label.localeCompare(b.label, "pt-BR", { numeric: true }),
    );
}

export async function createTable(tenantId: string, input: TableInput): Promise<DiningTable> {
  const data = await api<unknown>(`${base(tenantId)}/tables`, { method: "POST", body: input });
  return normalizeTable(unwrapItem<DiningTable>(data, "table"));
}

export async function updateTable(
  tenantId: string,
  id: string,
  input: Partial<TableInput>,
): Promise<DiningTable> {
  const data = await api<unknown>(`${base(tenantId)}/tables/${id}`, { method: "PATCH", body: input });
  return normalizeTable(unwrapItem<DiningTable>(data, "table"));
}

export async function deleteTable(tenantId: string, id: string): Promise<void> {
  await api(`${base(tenantId)}/tables/${id}`, { method: "DELETE" });
}

// ---- Equipe ----

export async function listMembers(tenantId: string): Promise<Member[]> {
  const data = await api<unknown>(`${base(tenantId)}/members`);
  return unwrapList<Member>(data, "members").sort((a, b) =>
    a.user.name.localeCompare(b.user.name, "pt-BR"),
  );
}

export async function addMember(tenantId: string, email: string, role: Role): Promise<Member> {
  const data = await api<unknown>(`${base(tenantId)}/members`, {
    method: "POST",
    body: { email, role },
  });
  return unwrapItem<Member>(data, "member");
}

export async function updateMemberRole(tenantId: string, userId: string, role: Role): Promise<Member> {
  const data = await api<unknown>(`${base(tenantId)}/members/${userId}`, {
    method: "PATCH",
    body: { role },
  });
  return unwrapItem<Member>(data, "member");
}

export async function removeMember(tenantId: string, userId: string): Promise<void> {
  await api(`${base(tenantId)}/members/${userId}`, { method: "DELETE" });
}

// ---- Fase 3: comandas ----

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (value: unknown): number | null =>
  value === null || value === undefined ? null : num(value);
const strOrNull = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

function normalizeOrderSummary(raw: OrderSummary): OrderSummary {
  return {
    ...raw,
    tableId: strOrNull(raw.tableId),
    tableLabel: strOrNull(raw.tableLabel),
    customerName: strOrNull(raw.customerName),
    waiterId: strOrNull(raw.waiterId),
    closedAt: strOrNull(raw.closedAt),
    billRequestedAt: strOrNull(raw.billRequestedAt),
    itemCount: num(raw.itemCount),
    totalCents: num(raw.totalCents),
  };
}

function normalizeOrderItem(raw: OrderItem): OrderItem {
  return {
    ...raw,
    note: strOrNull(raw.note),
    unitPriceCents: num(raw.unitPriceCents),
    quantity: num(raw.quantity),
    source: raw.source === "qr" ? "qr" : "staff",
  };
}

function normalizeOrderDetail(raw: OrderDetail): OrderDetail {
  return {
    ...normalizeOrderSummary(raw),
    items: Array.isArray(raw.items) ? raw.items.map(normalizeOrderItem) : [],
    payments: Array.isArray(raw.payments)
      ? raw.payments.map((p) => ({
          ...p,
          amountCents: num(p.amountCents),
          provider: strOrNull(p.provider),
          externalId: strOrNull(p.externalId),
          nsu: strOrNull(p.nsu),
          authCode: strOrNull(p.authCode),
          paymentIntentId: strOrNull(p.paymentIntentId),
          reversedAt: strOrNull(p.reversedAt),
        }))
      : [],
    subtotalCents: num(raw.subtotalCents),
    discountCents: num(raw.discountCents),
    discountPercent: numOrNull(raw.discountPercent),
    serviceFeePercent: numOrNull(raw.serviceFeePercent),
    serviceFeeCents: num(raw.serviceFeeCents),
    paidCents: num(raw.paidCents),
    remainingCents: num(raw.remainingCents),
    splitCount: numOrNull(raw.splitCount),
    changeCents: num(raw.changeCents),
    perPersonCents: numOrNull(raw.perPersonCents),
  };
}

export interface CreateOrderInput {
  type: OrderType;
  tableId?: string;
  customerName?: string;
}

/** 409 quando a mesa já tem comanda aberta (details.orderId). */
export async function createOrder(
  tenantId: string,
  input: CreateOrderInput,
): Promise<OrderSummary> {
  const data = await api<unknown>(`${base(tenantId)}/orders`, {
    method: "POST",
    body: input,
  });
  return normalizeOrderSummary(unwrapItem<OrderSummary>(data, "order"));
}

export async function listOpenOrders(tenantId: string): Promise<OrderSummary[]> {
  const data = await api<unknown>(`${base(tenantId)}/orders?status=open`);
  return unwrapList<OrderSummary>(data, "orders")
    .map(normalizeOrderSummary)
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt));
}

export async function getOrder(tenantId: string, orderId: string): Promise<OrderDetail> {
  const data = await api<unknown>(`${base(tenantId)}/orders/${orderId}`);
  return normalizeOrderDetail(unwrapItem<OrderDetail>(data, "order"));
}

export async function addOrderItem(
  tenantId: string,
  orderId: string,
  input: { productId: string; quantity: number; note?: string },
): Promise<OrderItem> {
  const data = await api<unknown>(`${base(tenantId)}/orders/${orderId}/items`, {
    method: "POST",
    body: input,
  });
  return normalizeOrderItem(unwrapItem<OrderItem>(data, "item"));
}

/** Cancela o item (o servidor só aceita se ainda estiver pendente). */
export async function cancelOrderItem(
  tenantId: string,
  orderId: string,
  itemId: string,
): Promise<OrderItem> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/items/${itemId}`,
    { method: "DELETE" },
  );
  return normalizeOrderItem(unwrapItem<OrderItem>(data, "item"));
}

export async function transferOrder(
  tenantId: string,
  orderId: string,
  tableId: string,
): Promise<OrderDetail> {
  const data = await api<unknown>(`${base(tenantId)}/orders/${orderId}/transfer`, {
    method: "POST",
    body: { tableId },
  });
  return normalizeOrderDetail(unwrapItem<OrderDetail>(data, "order"));
}

export async function requestBill(
  tenantId: string,
  orderId: string,
): Promise<OrderDetail> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/request-bill`,
    { method: "POST", body: {} },
  );
  return normalizeOrderDetail(unwrapItem<OrderDetail>(data, "order"));
}

/** Cancelar comanda: só dono/gerente (servidor impõe). */
export async function cancelOrder(
  tenantId: string,
  orderId: string,
  reason?: string,
): Promise<OrderDetail> {
  const data = await api<unknown>(`${base(tenantId)}/orders/${orderId}/cancel`, {
    method: "POST",
    body: reason ? { reason } : {},
  });
  return normalizeOrderDetail(unwrapItem<OrderDetail>(data, "order"));
}

export interface CloseOrderInput {
  discountPercent?: number;
  discountCents?: number;
  serviceFeePercent?: number;
  splitCount?: number;
  payments: { method: PaymentMethod; amountCents: number }[];
}

/** Fechar: dono/gerente/caixa; 409 se houver item não entregue. */
export async function closeOrder(
  tenantId: string,
  orderId: string,
  input: CloseOrderInput,
): Promise<OrderDetail> {
  const data = await api<unknown>(`${base(tenantId)}/orders/${orderId}/close`, {
    method: "POST",
    body: input,
  });
  return normalizeOrderDetail(unwrapItem<OrderDetail>(data, "order"));
}

// ---- Fase 3: KDS ----

export async function listKdsItems(
  tenantId: string,
  station?: "kitchen" | "bar" | "counter",
): Promise<KdsItem[]> {
  const query = station ? `?station=${station}` : "";
  const data = await api<unknown>(`${base(tenantId)}/kds${query}`);
  return unwrapList<KdsItem>(data, "items")
    .map((item) => ({
      ...normalizeOrderItem(item),
      orderId: item.orderId,
      tableLabel: strOrNull(item.tableLabel),
      orderType: item.orderType,
      elapsedSeconds: num(item.elapsedSeconds),
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Avança o item: pendente -> preparando -> pronto -> entregue. */
export async function advanceKdsItem(
  tenantId: string,
  itemId: string,
): Promise<OrderItem> {
  const data = await api<unknown>(`${base(tenantId)}/kds/items/${itemId}/advance`, {
    method: "POST",
    body: {},
  });
  return normalizeOrderItem(unwrapItem<OrderItem>(data, "item"));
}

// ---- Fase 3: caixa ----

function normalizeCashSummary(raw: CashSummary | null | undefined): CashSummary | null {
  if (!raw) return null;
  const byMethod = raw.salesByMethod ?? ({} as CashSummary["salesByMethod"]);
  return {
    openingFloatCents: num(raw.openingFloatCents),
    salesByMethod: {
      cash: num(byMethod.cash),
      pix: num(byMethod.pix),
      card: num(byMethod.card),
      other: num(byMethod.other),
    },
    salesTotalCents: num(raw.salesTotalCents),
    withdrawalsCents: num(raw.withdrawalsCents),
    suppliesCents: num(raw.suppliesCents),
    expectedCashCents: num(raw.expectedCashCents),
    countedCents: numOrNull(raw.countedCents),
    differenceCents: numOrNull(raw.differenceCents),
    ordersClosedCount: num(raw.ordersClosedCount),
  };
}

export async function getCurrentCash(tenantId: string): Promise<CashCurrent> {
  const data = await api<{ session: CashSession | null; summary?: CashSummary }>(
    `${base(tenantId)}/cash/current`,
  );
  return {
    session: data.session ?? null,
    summary: normalizeCashSummary(data.summary),
  };
}

export async function openCash(
  tenantId: string,
  openingFloatCents: number,
): Promise<void> {
  await api(`${base(tenantId)}/cash/open`, {
    method: "POST",
    body: { openingFloatCents },
  });
}

export async function addCashMovement(
  tenantId: string,
  input: { kind: "withdrawal" | "supply"; amountCents: number; note?: string },
): Promise<void> {
  await api(`${base(tenantId)}/cash/movements`, { method: "POST", body: input });
}

export async function closeCash(
  tenantId: string,
  countedCents?: number,
): Promise<{ session: CashSession | null; summary: CashSummary | null }> {
  const data = await api<{ session: CashSession | null; summary?: CashSummary }>(
    `${base(tenantId)}/cash/close`,
    {
      method: "POST",
      body: countedCents === undefined ? {} : { countedCents },
    },
  );
  return {
    session: data.session ?? null,
    summary: normalizeCashSummary(data.summary),
  };
}

// ---- Fase 3: QR da mesa e cardápio público ----

/** Dono/gerente. Token existente pode vir null (só rotacionando dá para ver). */
export async function getTableQrToken(
  tenantId: string,
  tableId: string,
): Promise<TableQrToken> {
  const data = await api<TableQrToken>(
    `${base(tenantId)}/tables/${tableId}/qr-token`,
  );
  return {
    token: strOrNull(data.token),
    path: strOrNull(data.path),
    exists: data.exists,
  };
}

/** Rotaciona: o link/QR antigo para de funcionar na hora. */
export async function rotateTableQrToken(
  tenantId: string,
  tableId: string,
): Promise<TableQrToken> {
  const data = await api<TableQrToken>(
    `${base(tenantId)}/tables/${tableId}/qr-token`,
    { method: "POST", body: {} },
  );
  return {
    token: strOrNull(data.token),
    path: strOrNull(data.path),
    exists: data.exists,
  };
}

export async function getPublicMenu(token: string): Promise<PublicMenu> {
  const data = await api<PublicMenu>(`/public/menu/${encodeURIComponent(token)}`, {
    auth: false,
  });
  return {
    tenant: { name: data.tenant?.name ?? "Estabelecimento" },
    table: { label: data.table?.label ?? "Mesa" },
    categories: (data.categories ?? [])
      .map((c) => ({ id: c.id, name: c.name, sortOrder: num(c.sortOrder) }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "pt-BR")),
    products: (data.products ?? []).map((p) => ({
      id: p.id,
      categoryId: p.categoryId,
      name: p.name,
      description: strOrNull(p.description),
      priceCents: num(p.priceCents),
      station: p.station ?? "none",
      active: p.active !== false,
    })),
  };
}

export async function submitPublicOrder(
  token: string,
  items: { productId: string; quantity: number; note?: string }[],
): Promise<void> {
  await api(`/public/menu/${encodeURIComponent(token)}/orders`, {
    method: "POST",
    body: { items },
    auth: false,
  });
}

export async function callFromTable(
  token: string,
  kind: "waiter" | "bill",
): Promise<void> {
  await api(`/public/menu/${encodeURIComponent(token)}/call`, {
    method: "POST",
    body: { kind },
    auth: false,
  });
}

// ---- Fase 3: tempo real (SSE) ----

export async function createEventsTicket(
  tenantId: string,
): Promise<{ ticket: string; expiresIn: number }> {
  return api<{ ticket: string; expiresIn: number }>(
    `${base(tenantId)}/events/ticket`,
    { method: "POST", body: {} },
  );
}

// ---- Fase 4: integrações (Pix, TEF, fiscal, impressoras) ----
// Modo simulado (sandbox): a API não chama nenhum provedor real.

function normalizeIntegration(raw: Integration): Integration {
  return {
    ...raw,
    provider: typeof raw.provider === "string" ? raw.provider : "",
    enabled: raw.enabled === true,
    config:
      raw.config && typeof raw.config === "object" ? raw.config : {},
    secretRef: strOrNull(raw.secretRef),
    simulated: raw.simulated !== false,
  };
}

export async function listIntegrations(
  tenantId: string,
): Promise<Integration[]> {
  const data = await api<unknown>(`${base(tenantId)}/integrations`);
  return unwrapList<Integration>(data, "integrations").map(
    normalizeIntegration,
  );
}

export interface IntegrationInput {
  provider: string;
  enabled: boolean;
  config: IntegrationConfig;
  secretRef?: string | null;
}

/** Salva (cria ou atualiza) a integração de um tipo. Só dono/gerente. */
export async function saveIntegration(
  tenantId: string,
  type: IntegrationType,
  input: IntegrationInput,
): Promise<Integration> {
  const data = await api<unknown>(`${base(tenantId)}/integrations/${type}`, {
    method: "PUT",
    body: input,
  });
  return normalizeIntegration(unwrapItem<Integration>(data, "integration"));
}

// ---- Fase 4: pagamentos eletrônicos (Pix / TEF simulados) ----

function normalizePaymentIntent(raw: PaymentIntent): PaymentIntent {
  return {
    ...raw,
    amountCents: num(raw.amountCents),
    provider: strOrNull(raw.provider),
    externalId: strOrNull(raw.externalId),
    txid: strOrNull(raw.txid),
    payload: strOrNull(raw.payload),
    expiresAt: strOrNull(raw.expiresAt),
    paidAt: strOrNull(raw.paidAt),
    refundedAt: strOrNull(raw.refundedAt),
    nsu: strOrNull(raw.nsu),
    authCode: strOrNull(raw.authCode),
    failureReason: strOrNull(raw.failureReason),
    simulated: raw.simulated !== false,
  };
}

export async function createPixIntent(
  tenantId: string,
  orderId: string,
  input: { amountCents: number; expiresInSeconds?: number },
): Promise<PaymentIntent> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/pix/intents`,
    { method: "POST", body: input },
  );
  return normalizePaymentIntent(unwrapItem<PaymentIntent>(data, "intent"));
}

export async function listOrderPaymentIntents(
  tenantId: string,
  orderId: string,
): Promise<PaymentIntent[]> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/payment-intents`,
  );
  return unwrapList<PaymentIntent>(data, "intents")
    .map(normalizePaymentIntent)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getPaymentIntent(
  tenantId: string,
  intentId: string,
): Promise<PaymentIntent> {
  const data = await api<unknown>(
    `${base(tenantId)}/payment-intents/${intentId}`,
  );
  return normalizePaymentIntent(unwrapItem<PaymentIntent>(data, "intent"));
}

export async function cancelPaymentIntent(
  tenantId: string,
  intentId: string,
): Promise<PaymentIntent> {
  const data = await api<unknown>(
    `${base(tenantId)}/payment-intents/${intentId}/cancel`,
    { method: "POST", body: {} },
  );
  return normalizePaymentIntent(unwrapItem<PaymentIntent>(data, "intent"));
}

/** Sandbox: confirma o Pix como se o cliente tivesse pago. */
export async function simulatePayPaymentIntent(
  tenantId: string,
  intentId: string,
): Promise<{ intent: PaymentIntent; duplicate: boolean }> {
  const data = await api<{ intent: PaymentIntent; duplicate?: boolean }>(
    `${base(tenantId)}/payment-intents/${intentId}/simulate-pay`,
    { method: "POST", body: {} },
  );
  return {
    intent: normalizePaymentIntent(data.intent),
    duplicate: data.duplicate === true,
  };
}

/** Estorna um pagamento eletrônico confirmado. Só dono/gerente. */
export async function refundPaymentIntent(
  tenantId: string,
  intentId: string,
): Promise<PaymentIntent> {
  const data = await api<unknown>(
    `${base(tenantId)}/payment-intents/${intentId}/refund`,
    { method: "POST", body: {} },
  );
  return normalizePaymentIntent(unwrapItem<PaymentIntent>(data, "intent"));
}

/** TEF simulado: aprova/recusa conforme a configuração da integração. */
export async function createTefPayment(
  tenantId: string,
  orderId: string,
  input: {
    amountCents: number;
    simulateOutcome?: "approved" | "declined";
  },
): Promise<PaymentIntent> {
  const data = await api<unknown>(`${base(tenantId)}/orders/${orderId}/tef`, {
    method: "POST",
    body: input,
  });
  return normalizePaymentIntent(unwrapItem<PaymentIntent>(data, "intent"));
}

// ---- Fase 4: documento fiscal (simulado) ----

function normalizeFiscalDocument(raw: FiscalDocument): FiscalDocument {
  return {
    ...raw,
    accessKey: strOrNull(raw.accessKey),
    protocol: strOrNull(raw.protocol),
    xmlRef: strOrNull(raw.xmlRef),
    reason: strOrNull(raw.reason),
    totalCents: num(raw.totalCents),
    items: Array.isArray(raw.items) ? raw.items : [],
    danfeText: typeof raw.danfeText === "string" ? raw.danfeText : null,
    simulated: raw.simulated !== false,
    issuedAt: strOrNull(raw.issuedAt),
    cancelledAt: strOrNull(raw.cancelledAt),
  };
}

export async function issueFiscalDocument(
  tenantId: string,
  orderId: string,
  type?: FiscalDocumentType,
): Promise<FiscalDocument> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/fiscal`,
    { method: "POST", body: type ? { type } : {} },
  );
  return normalizeFiscalDocument(
    unwrapItem<FiscalDocument>(data, "document"),
  );
}

export async function listOrderFiscalDocuments(
  tenantId: string,
  orderId: string,
): Promise<FiscalDocument[]> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/fiscal`,
  );
  return unwrapList<FiscalDocument>(data, "documents")
    .map(normalizeFiscalDocument)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getFiscalDanfe(
  tenantId: string,
  documentId: string,
): Promise<{ text: string; html: string }> {
  const data = await api<{ text?: string; html?: string }>(
    `${base(tenantId)}/fiscal-documents/${documentId}/danfe`,
  );
  return { text: data.text ?? "", html: data.html ?? "" };
}

/** Cancela o documento fiscal. Só dono/gerente. */
export async function cancelFiscalDocument(
  tenantId: string,
  documentId: string,
  reason?: string,
): Promise<FiscalDocument> {
  const data = await api<unknown>(
    `${base(tenantId)}/fiscal-documents/${documentId}/cancel`,
    { method: "POST", body: reason ? { reason } : {} },
  );
  return normalizeFiscalDocument(
    unwrapItem<FiscalDocument>(data, "document"),
  );
}

// ---- Fase 4: impressão (fila de jobs; agente local consome depois) ----

function normalizePrintJob(raw: PrintJob): PrintJob {
  return {
    ...raw,
    destination: strOrNull(raw.destination),
    contentText: typeof raw.contentText === "string" ? raw.contentText : "",
    contentBase64: strOrNull(raw.contentBase64),
    printedAt: strOrNull(raw.printedAt),
  };
}

export async function createPrintJob(
  tenantId: string,
  orderId: string,
  kind: PrintJobKind,
): Promise<PrintJob> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/print`,
    { method: "POST", body: { kind } },
  );
  return normalizePrintJob(unwrapItem<PrintJob>(data, "job"));
}

export async function listPrintJobs(
  tenantId: string,
  status?: PrintJobStatus,
): Promise<PrintJob[]> {
  const query = status ? `?status=${status}` : "";
  const data = await api<unknown>(`${base(tenantId)}/print-jobs${query}`);
  return unwrapList<PrintJob>(data, "jobs")
    .map(normalizePrintJob)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function updatePrintJobStatus(
  tenantId: string,
  jobId: string,
  status: "printed" | "failed",
): Promise<PrintJob> {
  const data = await api<unknown>(`${base(tenantId)}/print-jobs/${jobId}`, {
    method: "PATCH",
    body: { status },
  });
  return normalizePrintJob(unwrapItem<PrintJob>(data, "job"));
}

export async function reprintPrintJob(
  tenantId: string,
  jobId: string,
): Promise<PrintJob> {
  const data = await api<unknown>(
    `${base(tenantId)}/print-jobs/${jobId}/reprint`,
    { method: "POST", body: {} },
  );
  return normalizePrintJob(unwrapItem<PrintJob>(data, "job"));
}
