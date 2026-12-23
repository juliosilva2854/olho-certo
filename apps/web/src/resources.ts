// Chamadas tipadas aos recursos das fases 2 (catálogo + salão + equipe)
// e 3 (comandas, KDS, caixa, QR de mesa e cardápio público).
// Todas as rotas são escopadas pelo tenant: /tenants/:tid/...

import { api, unwrapItem, unwrapList } from "./api";
import type {
  Area,
  CashCurrent,
  CashSession,
  CashSummary,
  Category,
  DiningTable,
  KdsItem,
  Member,
  OrderDetail,
  OrderItem,
  OrderSummary,
  OrderType,
  PaymentMethod,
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
}

export async function listCategories(tenantId: string): Promise<Category[]> {
  const data = await api<unknown>(`${base(tenantId)}/categories`);
  return unwrapList<Category>(data, "categories")
    .map((c) => ({ ...c, sortOrder: Number(c.sortOrder) || 0, productCount: Number(c.productCount) || 0 }))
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
}

export async function listProducts(tenantId: string): Promise<Product[]> {
  const data = await api<unknown>(`${base(tenantId)}/products`);
  return unwrapList<Product>(data, "products")
    .map((p) => ({ ...p, priceCents: Number(p.priceCents) || 0, description: p.description ?? null }))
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
      ? raw.payments.map((p) => ({ ...p, amountCents: num(p.amountCents) }))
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
