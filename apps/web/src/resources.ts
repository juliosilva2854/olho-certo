// Chamadas tipadas aos recursos das fases 2 (catálogo + salão + equipe), 5
// (dashboard, admin da plataforma, convites, senha),
// 3 (comandas, KDS, caixa, QR de mesa e cardápio público) e 4
// (integrações, Pix/TEF, fiscal e impressão — modo simulado/sandbox).
// Todas as rotas são escopadas pelo tenant: /tenants/:tid/...

import { api, unwrapItem, unwrapList } from "./api";
import type {
  AccentColor,
  AlertRule,
  AlertSeverity,
  AlertStatus,
  AlertType,
  Camera,
  CameraStatus,
  CameraZone,
  EdgeDevice,
  Occupancy,
  SalonAlert,
  ZonePoint,
  AdminOverview,
  AdminTenant,
  AdminTenantDetail,
  AdminTenantPage,
  Area,
  DashboardData,
  DashboardRange,
  Invite,
  PublicInvite,
  TenantPlan,
  TenantStatus,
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
  Density,
  PublicMenuSettings,
  TableShape,
  TableStatus,
  TenantSettings,
  TenantSettingsPatch,
  ThemeMode,
  UserPreferences,
  UserPreferencesPatch,
} from "./types";
import { ACCENT_COLORS } from "./types";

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
    settings: data.settings
      ? normalizePublicMenuSettings(data.settings)
      : undefined,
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

// ---- Fase 5: dashboard do estabelecimento ----
// owner/manager qualquer range; cashier só "hoje"; waiter/kitchen 403
// (a tela nem chama para esses papéis).

export async function getDashboard(
  tenantId: string,
  range: DashboardRange,
): Promise<DashboardData> {
  // A API aceita tz opcional (padrão America/Sao_Paulo): manda o fuso do
  // navegador para "hoje" e as horas do gráfico baterem com o relógio local.
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const params = new URLSearchParams({ range });
  if (tz) params.set("tz", tz);
  const data = await api<Partial<DashboardData>>(
    `${base(tenantId)}/dashboard?${params.toString()}`,
  );
  const sales = data.sales ?? ({} as DashboardData["sales"]);
  const kitchen = data.kitchen ?? ({} as DashboardData["kitchen"]);
  const cash = data.cash ?? ({} as DashboardData["cash"]);
  return {
    range: data.range === "7d" || data.range === "30d" ? data.range : "hoje",
    tz: typeof data.tz === "string" && data.tz ? data.tz : "America/Sao_Paulo",
    period: {
      from: data.period?.from ?? "",
      to: data.period?.to ?? "",
    },
    previousPeriod: {
      from: data.previousPeriod?.from ?? "",
      to: data.previousPeriod?.to ?? "",
    },
    sales: {
      totalCents: num(sales.totalCents),
      previousTotalCents: num(sales.previousTotalCents),
      changePct: numOrNull(sales.changePct),
      ordersClosed: num(sales.ordersClosed),
      previousOrdersClosed: num(sales.previousOrdersClosed),
      avgTicketCents: num(sales.avgTicketCents),
    },
    openOrders: {
      count: num(data.openOrders?.count),
      totalCents: num(data.openOrders?.totalCents),
    },
    tables: {
      occupied: num(data.tables?.occupied),
      total: num(data.tables?.total),
    },
    paymentsByMethod: (Array.isArray(data.paymentsByMethod)
      ? data.paymentsByMethod
      : []
    ).map((p) => ({
      method: p.method ?? "other",
      totalCents: num(p.totalCents),
      count: num(p.count),
    })),
    salesSeries: (Array.isArray(data.salesSeries) ? data.salesSeries : []).map(
      (point) => ({
        bucket: String(point.bucket ?? ""),
        totalCents: num(point.totalCents),
        orders: num(point.orders),
      }),
    ),
    topProducts: (Array.isArray(data.topProducts) ? data.topProducts : []).map(
      (p) => ({
        productId: String(p.productId ?? ""),
        name: p.name ?? "Produto",
        quantity: num(p.quantity),
        revenueCents: num(p.revenueCents),
      }),
    ),
    kitchen: {
      itemsByStation: (Array.isArray(kitchen.itemsByStation)
        ? kitchen.itemsByStation
        : []
      ).map((row) => ({
        station: row.station ?? "none",
        pending: num(row.pending),
        preparing: num(row.preparing),
        ready: num(row.ready),
        delivered: num(row.delivered),
      })),
      avgPrepSeconds: numOrNull(kitchen.avgPrepSeconds),
    },
    cash: {
      open: cash.open === true,
      sessionId: strOrNull(cash.sessionId),
      openedAt: strOrNull(cash.openedAt),
      expectedCents: numOrNull(cash.expectedCents),
    },
  };
}

// ---- Fase 5: admin da plataforma (só platformRole "admin"; resto 404) ----

function normalizeAdminTenant(raw: Partial<AdminTenant>): AdminTenant {
  return {
    id: String(raw.id ?? ""),
    name: raw.name ?? "Estabelecimento",
    status: raw.status === "suspended" ? "suspended" : "active",
    plan: raw.plan === "basico" || raw.plan === "pro" ? raw.plan : "trial",
    trialEndsAt: strOrNull(raw.trialEndsAt),
    createdAt: raw.createdAt ?? "",
    owner: raw.owner
      ? {
          id: String(raw.owner.id ?? ""),
          name: raw.owner.name ?? "",
          email: raw.owner.email ?? "",
        }
      : null,
    membersCount: num(raw.membersCount),
    tablesCount: num(raw.tablesCount),
    lastActivityAt: strOrNull(raw.lastActivityAt),
    sales30dCents: num(raw.sales30dCents),
  };
}

export async function getAdminOverview(): Promise<AdminOverview> {
  const data = await api<Partial<AdminOverview>>("/admin/overview");
  const byPlan = data.tenants?.byPlan;
  return {
    tenants: {
      total: num(data.tenants?.total),
      active: num(data.tenants?.active),
      suspended: num(data.tenants?.suspended),
      byPlan: {
        trial: num(byPlan?.trial),
        basico: num(byPlan?.basico),
        pro: num(byPlan?.pro),
      },
    },
    users: { total: num(data.users?.total) },
    orders: { today: num(data.orders?.today), last30d: num(data.orders?.last30d) },
    volumeCents: {
      today: num(data.volumeCents?.today),
      last30d: num(data.volumeCents?.last30d),
    },
  };
}

export interface AdminTenantFilters {
  search?: string;
  status?: TenantStatus | "";
  plan?: TenantPlan | "";
  page?: number;
  pageSize?: number;
}

export async function listAdminTenants(
  filters: AdminTenantFilters,
): Promise<AdminTenantPage> {
  const params = new URLSearchParams();
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  if (filters.status) params.set("status", filters.status);
  if (filters.plan) params.set("plan", filters.plan);
  params.set("page", String(filters.page ?? 1));
  params.set("pageSize", String(filters.pageSize ?? 20));
  const data = await api<Partial<AdminTenantPage>>(
    `/admin/tenants?${params.toString()}`,
  );
  const items = (Array.isArray(data.items) ? data.items : []).map(
    normalizeAdminTenant,
  );
  return {
    items,
    total: num(data.total) || items.length,
    page: num(data.page) || filters.page || 1,
    pageSize: num(data.pageSize) || filters.pageSize || 20,
  };
}

export async function getAdminTenant(id: string): Promise<AdminTenantDetail> {
  const data = await api<unknown>(`/admin/tenants/${encodeURIComponent(id)}`);
  const raw = unwrapItem<Partial<AdminTenantDetail>>(data, "tenant");
  return {
    ...normalizeAdminTenant(raw),
    members: (Array.isArray(raw.members) ? raw.members : []).map((m) => ({
      userId: String(m.userId ?? ""),
      name: m.name ?? "",
      email: m.email ?? "",
      role: m.role ?? "waiter",
    })),
  };
}

export interface AdminTenantPatch {
  status?: TenantStatus;
  plan?: TenantPlan;
  trialEndsAt?: string | null;
}

export async function patchAdminTenant(
  id: string,
  patch: AdminTenantPatch,
): Promise<AdminTenant> {
  const data = await api<unknown>(`/admin/tenants/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
  });
  return normalizeAdminTenant(unwrapItem<Partial<AdminTenant>>(data, "tenant"));
}

// ---- Fase 5: convites por link ----

function normalizeInvite(raw: Partial<Invite>): Invite {
  return {
    id: String(raw.id ?? ""),
    email: raw.email ?? "",
    role: raw.role ?? "waiter",
    expiresAt: raw.expiresAt ?? "",
    createdAt: raw.createdAt ?? "",
  };
}

/** Cria o convite; o token só aparece aqui (o link é montado na tela). */
export async function createInvite(
  tenantId: string,
  email: string,
  role: Role,
): Promise<{ invite: Invite; token: string }> {
  const data = await api<{ invite: Partial<Invite>; token: string }>(
    `${base(tenantId)}/invites`,
    { method: "POST", body: { email, role } },
  );
  return { invite: normalizeInvite(data.invite ?? {}), token: data.token ?? "" };
}

export async function listInvites(tenantId: string): Promise<Invite[]> {
  const data = await api<unknown>(`${base(tenantId)}/invites`);
  return unwrapList<Partial<Invite>>(data, "invites")
    .map(normalizeInvite)
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
}

export async function revokeInvite(
  tenantId: string,
  inviteId: string,
): Promise<void> {
  await api(`${base(tenantId)}/invites/${encodeURIComponent(inviteId)}`, {
    method: "DELETE",
  });
}

export async function getPublicInvite(token: string): Promise<PublicInvite> {
  const data = await api<Partial<PublicInvite>>(
    `/public/invites/${encodeURIComponent(token)}`,
    { auth: false },
  );
  return {
    tenantName: data.tenantName ?? "Estabelecimento",
    email: data.email ?? "",
    role: data.role ?? "waiter",
    expiresAt: data.expiresAt ?? "",
  };
}

/**
 * Aceita o convite (autenticado, mesmo e-mail). A resposta pode trazer o
 * tenant criado na membership; normalizamos o id quando vier.
 */
export async function acceptInvite(
  token: string,
): Promise<{ tenantId: string | null }> {
  const data = await api<{
    tenantId?: string;
    tenant?: { id?: string };
    membership?: { tenantId?: string };
  }>(`/public/invites/${encodeURIComponent(token)}/accept`, {
    method: "POST",
    body: {},
  });
  return {
    tenantId:
      strOrNull(data?.tenantId) ??
      strOrNull(data?.tenant?.id) ??
      strOrNull(data?.membership?.tenantId),
  };
}

// ---- Fase 5: esqueci / redefinir senha ----

/** Sempre { ok: true } — a tela mostra mensagem genérica de propósito. */
export async function forgotPassword(email: string): Promise<void> {
  await api("/auth/forgot", { method: "POST", body: { email }, auth: false });
}

export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<void> {
  await api("/auth/reset", {
    method: "POST",
    body: { token, newPassword },
    auth: false,
  });
}

// ---- Fase 6: customização do tenant + preferências do usuário ----
// Contrato: GET/PUT parcial retornando o objeto completo. As respostas
// são normalizadas com padrões seguros para a interface nunca quebrar
// com campo faltando (ex.: tenant antigo sem settings gravadas).

function normalizeAccent(value: unknown): AccentColor {
  return ACCENT_COLORS.includes(value as AccentColor)
    ? (value as AccentColor)
    : "verde";
}

function normalizeTheme(value: unknown): ThemeMode {
  return value === "light" || value === "dark" ? value : "auto";
}

function normalizeDensity(value: unknown): Density {
  return value === "compact" ? "compact" : "comfortable";
}

function normalizeTenantSettings(
  raw: Partial<TenantSettings> | null | undefined,
  tenantId: string,
): TenantSettings {
  const data = raw ?? {};
  return {
    tenantId: typeof data.tenantId === "string" ? data.tenantId : tenantId,
    displayName: strOrNull(data.displayName),
    logoUrl: strOrNull(data.logoUrl),
    accentColor: normalizeAccent(data.accentColor),
    defaultTheme: normalizeTheme(data.defaultTheme),
    density: normalizeDensity(data.density),
    serviceFeePercent:
      typeof data.serviceFeePercent === "number" &&
      Number.isFinite(data.serviceFeePercent)
        ? data.serviceFeePercent
        : 10,
    qrMessage: strOrNull(data.qrMessage),
    showServiceFee: data.showServiceFee !== false,
    suggestedTipPercent:
      typeof data.suggestedTipPercent === "number" &&
      Number.isFinite(data.suggestedTipPercent)
        ? data.suggestedTipPercent
        : 0,
  };
}

function normalizePublicMenuSettings(
  raw: Partial<PublicMenuSettings>,
): PublicMenuSettings {
  return {
    displayName: strOrNull(raw.displayName),
    accentColor: normalizeAccent(raw.accentColor),
    qrMessage: strOrNull(raw.qrMessage),
    showServiceFee: raw.showServiceFee !== false,
    serviceFeePercent:
      typeof raw.serviceFeePercent === "number" &&
      Number.isFinite(raw.serviceFeePercent)
        ? raw.serviceFeePercent
        : 10,
    suggestedTipPercent:
      typeof raw.suggestedTipPercent === "number" &&
      Number.isFinite(raw.suggestedTipPercent)
        ? raw.suggestedTipPercent
        : 0,
  };
}

function normalizePreferences(
  raw: Partial<UserPreferences> | null | undefined,
): UserPreferences {
  const data = raw ?? {};
  return {
    theme: normalizeTheme(data.theme),
    density:
      data.density === "compact" || data.density === "comfortable"
        ? data.density
        : null,
    sidebarCollapsed: data.sidebarCollapsed === true,
  };
}

export async function getTenantSettings(
  tenantId: string,
): Promise<TenantSettings> {
  const data = await api<unknown>(`${base(tenantId)}/settings`);
  return normalizeTenantSettings(
    unwrapItem<Partial<TenantSettings>>(data, "settings"),
    tenantId,
  );
}

/** PUT parcial (owner/manager); retorna as settings completas. */
export async function updateTenantSettings(
  tenantId: string,
  patch: TenantSettingsPatch,
): Promise<TenantSettings> {
  const data = await api<unknown>(`${base(tenantId)}/settings`, {
    method: "PUT",
    body: patch,
  });
  return normalizeTenantSettings(
    unwrapItem<Partial<TenantSettings>>(data, "settings"),
    tenantId,
  );
}

export async function getMyPreferences(): Promise<UserPreferences> {
  const data = await api<unknown>("/me/preferences");
  return normalizePreferences(
    unwrapItem<Partial<UserPreferences>>(data, "preferences"),
  );
}

/** PUT parcial; retorna as preferências completas. */
export async function updateMyPreferences(
  patch: UserPreferencesPatch,
): Promise<UserPreferences> {
  const data = await api<unknown>("/me/preferences", {
    method: "PUT",
    body: patch,
  });
  return normalizePreferences(
    unwrapItem<Partial<UserPreferences>>(data, "preferences"),
  );
}

// ---- Câmeras, zonas, regras, alertas, ocupação, edge e simulador ----
// A câmera guarda host/caminho RTSP + secretRef (referência do segredo
// no edge). URL RTSP com senha embutida é rejeitada pela API — e a tela
// nem deixa enviar, para a senha não trafegar.

/** Lista aceitando a chave do recurso ou variantes plausíveis do contrato. */
function unwrapAny<T>(data: unknown, keys: string[]): T[] {
  for (const key of keys) {
    const list = unwrapList<T>(data, key);
    if (list.length > 0) return list;
  }
  return unwrapList<T>(data, keys[0] ?? "items");
}

const ALERT_TYPES: AlertType[] = [
  "mesa_vaga",
  "esperando_atendimento",
  "esperando_pedido",
  "mesa_ociosa",
  "conta_pedida_sem_pagamento",
  "camera_offline",
  "salao_cheio",
];

function normalizeCamera(raw: Partial<Camera>, tenantId: string): Camera {
  return {
    id: String(raw.id ?? ""),
    tenantId: typeof raw.tenantId === "string" ? raw.tenantId : tenantId,
    name: raw.name ?? "Câmera",
    areaId: strOrNull(raw.areaId),
    rtspHost: raw.rtspHost ?? "",
    rtspPath: raw.rtspPath ?? "",
    secretRef: strOrNull(raw.secretRef),
    status:
      raw.status === "online" || raw.status === "offline"
        ? raw.status
        : "unknown",
    lastHeartbeatAt: strOrNull(raw.lastHeartbeatAt),
    createdAt: raw.createdAt ?? "",
    updatedAt: raw.updatedAt ?? "",
  };
}

export async function listCameras(tenantId: string): Promise<Camera[]> {
  const data = await api<unknown>(`${base(tenantId)}/cameras`);
  return unwrapList<Partial<Camera>>(data, "cameras")
    .map((c) => normalizeCamera(c, tenantId))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export interface CameraInput {
  name: string;
  areaId?: string | null;
  /** Alternativa a rtspHost/rtspPath — sem senha embutida. */
  rtspUrl?: string;
  rtspHost?: string;
  rtspPath?: string;
  secretRef?: string | null;
}

export async function createCamera(
  tenantId: string,
  input: CameraInput,
): Promise<Camera> {
  const data = await api<unknown>(`${base(tenantId)}/cameras`, {
    method: "POST",
    body: input,
  });
  return normalizeCamera(unwrapItem<Partial<Camera>>(data, "camera"), tenantId);
}

export async function updateCamera(
  tenantId: string,
  cameraId: string,
  input: Partial<CameraInput>,
): Promise<Camera> {
  const data = await api<unknown>(`${base(tenantId)}/cameras/${cameraId}`, {
    method: "PATCH",
    body: input,
  });
  return normalizeCamera(unwrapItem<Partial<Camera>>(data, "camera"), tenantId);
}

export async function deleteCamera(
  tenantId: string,
  cameraId: string,
): Promise<void> {
  await api(`${base(tenantId)}/cameras/${cameraId}`, { method: "DELETE" });
}

// Zonas: polígono normalizado 0–1 sobre a imagem, vinculado a uma mesa.

function normalizeZone(raw: Partial<CameraZone>, tenantId: string): CameraZone {
  const polygon = (Array.isArray(raw.polygon) ? raw.polygon : [])
    .map((point) => ({
      x: Math.min(1, Math.max(0, num((point as ZonePoint)?.x))),
      y: Math.min(1, Math.max(0, num((point as ZonePoint)?.y))),
    }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  return {
    id: String(raw.id ?? ""),
    tenantId: typeof raw.tenantId === "string" ? raw.tenantId : tenantId,
    cameraId: String(raw.cameraId ?? ""),
    tableId: String(raw.tableId ?? ""),
    polygon,
  };
}

export async function listCameraZones(
  tenantId: string,
): Promise<CameraZone[]> {
  const data = await api<unknown>(`${base(tenantId)}/camera-zones`);
  return unwrapAny<Partial<CameraZone>>(data, ["zones", "cameraZones"]).map((z) =>
    normalizeZone(z, tenantId),
  );
}

export interface CameraZoneInput {
  cameraId: string;
  tableId: string;
  polygon: ZonePoint[];
}

export async function createCameraZone(
  tenantId: string,
  input: CameraZoneInput,
): Promise<CameraZone> {
  const data = await api<unknown>(`${base(tenantId)}/camera-zones`, {
    method: "POST",
    body: input,
  });
  return normalizeZone(unwrapItem<Partial<CameraZone>>(data, "zone"), tenantId);
}

export async function updateCameraZone(
  tenantId: string,
  zoneId: string,
  input: Partial<CameraZoneInput>,
): Promise<CameraZone> {
  const data = await api<unknown>(
    `${base(tenantId)}/camera-zones/${zoneId}`,
    { method: "PATCH", body: input },
  );
  return normalizeZone(unwrapItem<Partial<CameraZone>>(data, "zone"), tenantId);
}

export async function deleteCameraZone(
  tenantId: string,
  zoneId: string,
): Promise<void> {
  await api(`${base(tenantId)}/camera-zones/${zoneId}`, { method: "DELETE" });
}

// Regras de alerta (7 tipos; em salao_cheio o limiar é percentual).

function normalizeAlertRule(raw: Partial<AlertRule>): AlertRule | null {
  if (!ALERT_TYPES.includes(raw.type as AlertType)) return null;
  return {
    type: raw.type as AlertType,
    enabled: raw.enabled === true,
    thresholdMinutes: Math.max(0, num(raw.thresholdMinutes)),
    severity:
      raw.severity === "warning" || raw.severity === "critical"
        ? raw.severity
        : "info",
  };
}

export async function getAlertRules(tenantId: string): Promise<AlertRule[]> {
  const data = await api<unknown>(`${base(tenantId)}/alert-rules`);
  return unwrapAny<Partial<AlertRule>>(data, ["rules", "alertRules"])
    .map(normalizeAlertRule)
    .filter((rule): rule is AlertRule => rule !== null);
}

export async function updateAlertRules(
  tenantId: string,
  rules: AlertRule[],
): Promise<AlertRule[]> {
  const data = await api<unknown>(`${base(tenantId)}/alert-rules`, {
    method: "PUT",
    body: { rules },
  });
  const saved = unwrapAny<Partial<AlertRule>>(data, ["rules", "alertRules"])
    .map(normalizeAlertRule)
    .filter((rule): rule is AlertRule => rule !== null);
  return saved.length > 0 ? saved : rules;
}

// Alertas gerados pelas regras.

function normalizeAlert(raw: Partial<SalonAlert>): SalonAlert {
  const acknowledgedBy =
    typeof raw.acknowledgedBy === "string"
      ? raw.acknowledgedBy
      : raw.acknowledgedBy && typeof raw.acknowledgedBy === "object"
        ? strOrNull(
            (raw.acknowledgedBy as Record<string, unknown>).name as string,
          )
        : null;
  return {
    id: String(raw.id ?? ""),
    type: ALERT_TYPES.includes(raw.type as AlertType)
      ? (raw.type as AlertType)
      : "mesa_vaga",
    tableId: strOrNull(raw.tableId),
    cameraId: strOrNull(raw.cameraId),
    status:
      raw.status === "acknowledged" || raw.status === "resolved"
        ? raw.status
        : "active",
    severity: (raw.severity === "warning" || raw.severity === "critical"
      ? raw.severity
      : "info") as AlertSeverity,
    message: typeof raw.message === "string" ? raw.message : "",
    createdAt: raw.createdAt ?? "",
    resolvedAt: strOrNull(raw.resolvedAt),
    acknowledgedBy,
    silencedUntil: strOrNull(raw.silencedUntil),
  };
}

export async function listAlerts(
  tenantId: string,
  status?: AlertStatus,
): Promise<SalonAlert[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  const data = await api<unknown>(`${base(tenantId)}/alerts${query}`);
  return unwrapList<Partial<SalonAlert>>(data, "alerts").map(normalizeAlert);
}

/** Reconhece o alerta; silenceMinutes silencia repetições por esse tempo. */
export async function ackAlert(
  tenantId: string,
  alertId: string,
  silenceMinutes?: number,
): Promise<void> {
  await api(`${base(tenantId)}/alerts/${alertId}/ack`, {
    method: "POST",
    body: silenceMinutes ? { silenceMinutes } : {},
  });
}

export async function resolveAlert(
  tenantId: string,
  alertId: string,
): Promise<void> {
  await api(`${base(tenantId)}/alerts/${alertId}/resolve`, {
    method: "POST",
    body: {},
  });
}

// Ocupação detectada por mesa (edge real ou simulador).

export async function listOccupancy(
  tenantId: string,
): Promise<Occupancy[]> {
  const data = await api<unknown>(`${base(tenantId)}/occupancy`);
  return unwrapAny<Partial<Occupancy>>(data, ["occupancy", "occupancies"]).map((row) => ({
    tableId: String(row.tableId ?? ""),
    zoneId: strOrNull(row.zoneId),
    people: Math.max(0, Math.round(num(row.people))),
    confidence: num(row.confidence),
    source: row.source === "simulated" ? "simulated" : "edge",
    updatedAt: row.updatedAt ?? "",
  }));
}

// Agentes edge pareados. O token só aparece na criação.

function normalizeEdgeDevice(raw: Record<string, unknown>): EdgeDevice {
  return {
    id: String(raw.id ?? ""),
    name: typeof raw.name === "string" && raw.name ? raw.name : "Agente edge",
    lastSeenAt:
      strOrNull(raw.lastSeenAt as string) ??
      strOrNull(raw.lastHeartbeatAt as string) ??
      strOrNull(raw.lastSeen as string),
    version:
      strOrNull(raw.version as string) ??
      strOrNull(raw.agentVersion as string) ??
      strOrNull(raw.appVersion as string),
    createdAt: strOrNull(raw.createdAt as string),
  };
}

export async function listEdgeDevices(
  tenantId: string,
): Promise<EdgeDevice[]> {
  const data = await api<unknown>(`${base(tenantId)}/edge-devices`);
  return unwrapAny<Record<string, unknown>>(data, ["devices", "edgeDevices"]).map(
    normalizeEdgeDevice,
  );
}

export async function createEdgeDevice(
  tenantId: string,
  name: string,
): Promise<{ device: EdgeDevice; token: string }> {
  const data = await api<Record<string, unknown>>(
    `${base(tenantId)}/edge-devices`,
    { method: "POST", body: { name } },
  );
  const deviceRaw =
    data.device && typeof data.device === "object"
      ? (data.device as Record<string, unknown>)
      : data;
  return {
    device: normalizeEdgeDevice(deviceRaw),
    token: typeof data.token === "string" ? data.token : "",
  };
}

export async function deleteEdgeDevice(
  tenantId: string,
  deviceId: string,
): Promise<void> {
  await api(`${base(tenantId)}/edge-devices/${deviceId}`, {
    method: "DELETE",
  });
}

// Simulador sandbox: ocupação e câmera sem hardware, para demonstração.

export async function simulateOccupancy(
  tenantId: string,
  tableId: string,
  people: number,
): Promise<void> {
  await api(`${base(tenantId)}/simulator/occupancy`, {
    method: "POST",
    body: { tableId, people },
  });
}

export async function simulateCamera(
  tenantId: string,
  cameraId: string,
  status: Extract<CameraStatus, "online" | "offline">,
): Promise<void> {
  await api(`${base(tenantId)}/simulator/camera`, {
    method: "POST",
    body: { cameraId, status },
  });
}
