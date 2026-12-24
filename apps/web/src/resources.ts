// Chamadas tipadas aos recursos das fases 2 (catálogo + salão + equipe), 5
// (dashboard, convites, senha),
// 3 (comandas, KDS, caixa, QR de mesa e cardápio público) e 4
// (integrações, Pix/TEF, fiscal e impressão — modo simulado/sandbox).
// Todas as rotas são escopadas pelo tenant: /tenants/:tid/...

import {
  ApiError, api, apiBlob, apiText, unwrapItem, unwrapList,
} from "./api";
import { BUSINESS_TIME_ZONE, businessToday, formatPrice } from "./lib";
import {
  getOrderMappings, getReadCache, listQueue, putReadCache,
} from "./offline/db";
import {
  isLocalOrderId, isNetworkError, parseLocalOrderId,
  projectOpenOrders, projectOrderDetail,
} from "./offline/queue-core";
import { enqueueOfflineOperation } from "./offline/sync";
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
  Area,
  DashboardData,
  DashboardRange,
  Invite,
  PublicInvite,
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
  MenuMode,
  ParticipantMode,
  Product,
  PublicMenu,
  PublicSession,
  QrPrintResult,
  TableSession,
  Role,
  Station,
  TableQrToken,
  Density,
  PublicMenuSettings,
  TableShape,
  TableStatus,
  TenantSettings,
  TenantSettingsPatch,
  AdjustmentReasonCode,
  OwnerReports,
  ReasonInput,
  ThemeMode,
  UserPreferences,
  UserPreferencesPatch,
  Courier,
  DeliveryChannel,
  DeliveryChannelConfig,
  DeliveryChannelType,
  DeliveryCustomer,
  DeliveryAddress,
  DeliveryOrder,
  DeliveryOrderItem,
  DeliveryOrderStatus,
  DeliveryPublicToken,
  FinancialEntry,
  FinancialEntryType,
  FinancialSummary,
  FulfillmentType,
  Ingredient,
  ProductRecipe,
  PublicDelivery,
  PublicDeliveryOrderResult,
  PublicDeliveryTracking,
  RecipeItem,
  StockCmv,
  StockMovement,
  StockMovementType,
  AvailabilitySlot,
  GuestNotification,
  PublicReservationsInfo,
  Reservation,
  ReservationConfig,
  ReservationConfigPatch,
  ReservationStatus,
  WaitlistBoard,
  WaitlistEntry,
  BenefitInput,
  BenefitPreview,
  Coupon,
  CouponInput,
  LoyaltyAccount,
  LoyaltyConfig,
  LoyaltyConfigPatch,
  LoyaltyMovement,
  LoyaltyRules,
  PublicLoyaltyBalance,
  PublicLoyaltyInfo,
} from "./types";
import type {
  ComboDefinitionView as ComboDefinitionViewType,
  ItemSelection as ItemSelectionType,
  ModifierGroup as ModifierGroupType,
} from "./types";
import { ACCENT_COLORS, DELIVERY_CHANNEL_ORDER } from "./types";

const base = (tenantId: string) => `/tenants/${tenantId}`;

// ---- Offline-first: cache de leitura + fila de operações ----
// Leituras do PDV (catálogo, salão, comandas) guardam a última
// resposta boa por tenant e a devolvem quando a rede cai.
// Escritas da comanda (abrir/lançar/pedir conta/fechar em
// dinheiro/manual) entram na fila local e sincronizam depois;
// o retorno é a projeção otimista. Ver docs/offline-pwa.md.

async function cachedRead<T>(
  tenantId: string, resource: string, load: () => Promise<T>,
): Promise<T> {
  try {
    const data = await load();
    void putReadCache(tenantId, resource, data).catch(() => undefined);
    return data;
  } catch (err) {
    if (isNetworkError(err)) {
      const cached = await getReadCache<T>(tenantId, resource)
        .catch(() => null);
      if (cached) return cached.data;
    }
    throw err;
  }
}

const offlineUnsupported = (message: string): ApiError =>
  new ApiError(0, "offline_unsupported", message);

/** Referência à comanda no payload da fila (servidor ou local). */
function orderRefPayload(
  orderId: string,
): { orderId: string } | { orderClientOperationId: string } {
  const local = parseLocalOrderId(orderId);
  return local ? { orderClientOperationId: local } : { orderId };
}

/**
 * Já há operação desta comanda na fila? Então a próxima também
 * entra na fila: ir online furaria a ordem (ex.: fechar no
 * servidor antes do item enfileirado chegar).
 */
async function hasPendingForOrder(
  tenantId: string, orderId: string,
): Promise<boolean> {
  const [queue, mappings] = await Promise.all([
    listQueue(tenantId).catch(() => []),
    getOrderMappings(tenantId).catch(() => new Map<string, string>()),
  ]);
  const localOpId = parseLocalOrderId(orderId);
  const serverId = localOpId ? mappings.get(localOpId) : orderId;
  return queue.some((op) => {
    if (op.kind === "order.create")
      return op.clientOperationId === localOpId ||
        (serverId !== undefined &&
          mappings.get(op.clientOperationId) === serverId);
    if (op.payload.orderId === orderId) return true;
    const dependency = op.payload.orderClientOperationId;
    return typeof dependency === "string" &&
      (dependency === localOpId ||
        (serverId !== undefined && mappings.get(dependency) === serverId));
  });
}

/** Atualiza caches de leitura após escrita online (sem travar a tela). */
function refreshOrderCaches(tenantId: string, orderId?: string): void {
  void listOpenOrders(tenantId).catch(() => undefined);
  if (orderId && !isLocalOrderId(orderId))
    void getOrder(tenantId, orderId).catch(() => undefined);
}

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
  return cachedRead(tenantId, "categories", async () => {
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
  });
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
  imageUrl?: string | null;
  kind?: Product["kind"];
  pizzaPricingMode?: Product["pizzaPricingMode"];
  /** Classificação fiscal (fase 4, opcional). */
  ncm?: string | null;
  cfop?: string | null;
  csosn?: string | null;
}

export async function listProducts(tenantId: string): Promise<Product[]> {
  return cachedRead(tenantId, "products", async () => {
    const data = await api<unknown>(`${base(tenantId)}/products`);
    return unwrapList<Product>(data, "products")
      .map((p) => ({
        ...p,
        priceCents: Number(p.priceCents) || 0,
        description: p.description ?? null,
        imageUrl: p.imageUrl ?? null,
        ncm: p.ncm ?? null,
        cfop: p.cfop ?? null,
        csosn: p.csosn ?? null,
        kind: p.kind ?? "standard",
        pizzaPricingMode: p.pizzaPricingMode ?? null,
        modifierGroups: p.modifierGroups ?? [],
        combo: p.combo ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  });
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

// ---- Adicionais/opções/combos (0016) ----

export interface ModifierGroupInput {
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number | null;
  sortOrder: number;
  active: boolean;
  productIds: string[];
  categoryIds: string[];
}

export async function listModifierGroups(
  tenantId: string,
): Promise<ModifierGroupType[]> {
  return cachedRead(tenantId, "modifier-groups", async () => {
    const data = await api<unknown>(`${base(tenantId)}/modifier-groups`);
    return unwrapList<ModifierGroupType>(data, "groups");
  });
}

export async function createModifierGroup(
  tenantId: string, input: ModifierGroupInput,
): Promise<ModifierGroupType> {
  const data = await api<unknown>(`${base(tenantId)}/modifier-groups`, {
    method: "POST", body: input,
  });
  return unwrapItem<ModifierGroupType>(data, "group");
}

export async function updateModifierGroup(
  tenantId: string, id: string, input: Partial<ModifierGroupInput>,
): Promise<ModifierGroupType> {
  const data = await api<unknown>(
    `${base(tenantId)}/modifier-groups/${id}`,
    { method: "PATCH", body: input });
  return unwrapItem<ModifierGroupType>(data, "group");
}

export async function deleteModifierGroup(
  tenantId: string, id: string,
): Promise<void> {
  await api(`${base(tenantId)}/modifier-groups/${id}`,
    { method: "DELETE" });
}

export interface ModifierOptionInput {
  name: string;
  priceCents: number;
  sortOrder?: number;
  active?: boolean;
}

export async function createModifierOption(
  tenantId: string, groupId: string, input: ModifierOptionInput,
): Promise<void> {
  await api(`${base(tenantId)}/modifier-groups/${groupId}/options`, {
    method: "POST", body: input,
  });
}

export async function updateModifierOption(
  tenantId: string, id: string, input: Partial<ModifierOptionInput>,
): Promise<void> {
  await api(`${base(tenantId)}/modifier-options/${id}`, {
    method: "PATCH", body: input,
  });
}

export async function deleteModifierOption(
  tenantId: string, id: string,
): Promise<void> {
  await api(`${base(tenantId)}/modifier-options/${id}`,
    { method: "DELETE" });
}

export interface ComboDefinitionInput {
  components: Array<{ componentProductId: string; quantity: number }>;
  slots: Array<{
    name: string;
    required: boolean;
    minSelect: number;
    maxSelect: number | null;
    options: Array<{
      componentProductId: string;
      quantity: number;
      extraPriceCents: number;
    }>;
  }>;
}

export async function getComboDefinition(
  tenantId: string, productId: string,
): Promise<ComboDefinitionViewType> {
  const data = await api<unknown>(
    `${base(tenantId)}/products/${productId}/combo`);
  return unwrapItem<ComboDefinitionViewType>(data, "combo");
}

export async function putComboDefinition(
  tenantId: string, productId: string, input: ComboDefinitionInput,
): Promise<ComboDefinitionViewType> {
  const data = await api<unknown>(
    `${base(tenantId)}/products/${productId}/combo`,
    { method: "PUT", body: input });
  return unwrapItem<ComboDefinitionViewType>(data, "combo");
}

/** Ficha técnica da opção (estoque): mesmo formato da do produto. */
export interface OptionRecipeItemView {
  ingredientId: string;
  ingredientName: string | null;
  unit: string | null;
  quantity: number;
}

export async function getOptionRecipe(
  tenantId: string, optionId: string,
): Promise<OptionRecipeItemView[]> {
  const data = await api<unknown>(
    `${base(tenantId)}/modifier-options/${optionId}/recipe`);
  const recipe = unwrapItem<{ items?: OptionRecipeItemView[] }>(
    data, "recipe");
  return Array.isArray(recipe?.items) ? recipe.items : [];
}

export async function putOptionRecipe(
  tenantId: string, optionId: string,
  items: Array<{ ingredientId: string; quantity: number }>,
): Promise<unknown> {
  const data = await api<unknown>(
    `${base(tenantId)}/modifier-options/${optionId}/recipe`,
    { method: "PUT", body: { items } });
  return unwrapItem<unknown>(data, "recipe");
}

// ---- Áreas / setores ----

export interface AreaInput {
  name: string;
  sortOrder: number;
}

export async function listAreas(tenantId: string): Promise<Area[]> {
  return cachedRead(tenantId, "areas", async () => {
    const data = await api<unknown>(`${base(tenantId)}/areas`);
    return unwrapList<Area>(data, "areas")
      .map((a) => ({ ...a, sortOrder: Number(a.sortOrder) || 0 }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "pt-BR"));
  });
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
  menuMode?: MenuMode | null;
}

function normalizeTable(t: DiningTable): DiningTable {
  return {
    ...t,
    menuMode: t.menuMode ?? null,
    hasQrToken: t.hasQrToken === true,
    seats: Number(t.seats) || 0,
    posX: Number(t.posX) || 0,
    posY: Number(t.posY) || 0,
  };
}

export async function listTables(tenantId: string): Promise<DiningTable[]> {
  return cachedRead(tenantId, "tables", async () => {
    const data = await api<unknown>(`${base(tenantId)}/tables`);
    return unwrapList<DiningTable>(data, "tables")
      .map(normalizeTable)
      .sort((a, b) =>
        a.label.localeCompare(b.label, "pt-BR", { numeric: true }),
      );
  });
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

/** Define/troca o PIN de terminal do membro (dono/gerente). */
export async function setMemberPin(
  tenantId: string, userId: string, pin: string,
): Promise<void> {
  await api(`${base(tenantId)}/members/${userId}/pin`, {
    method: "PUT", body: { pin },
  });
}

/** Desativa o PIN de terminal do membro. */
export async function clearMemberPin(
  tenantId: string, userId: string,
): Promise<void> {
  await api(`${base(tenantId)}/members/${userId}/pin`, { method: "DELETE" });
}

/** Terminal: confirma o estabelecimento pelo slug (sem listar equipe). */
export async function getTerminal(slug: string): Promise<{
  tenant: { id: string; name: string; slug: string };
  pinAutoLockMinutes: number;
}> {
  return api(`/public/terminal/${encodeURIComponent(slug)}`, {
    auth: false,
  });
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
    customerPhone: strOrNull(raw.customerPhone),
    couponCode: strOrNull(raw.couponCode),
    couponDiscountCents: num(raw.couponDiscountCents),
    loyaltyPointsRedeemed: num(raw.loyaltyPointsRedeemed),
    loyaltyDiscountCents: num(raw.loyaltyDiscountCents),
    loyaltyPointsEarned: num(raw.loyaltyPointsEarned),
    manualDiscountCents: num(raw.manualDiscountCents),
    loyalty: raw.loyalty ?? null,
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

/**
 * 409 quando a mesa já tem comanda aberta (details.orderId).
 * Sem conexão, mesa/balcão entram na fila offline e a comanda
 * volta com id local (local:...) até sincronizar.
 */
export async function createOrder(
  tenantId: string,
  input: CreateOrderInput,
): Promise<OrderSummary> {
  try {
    const data = await api<unknown>(`${base(tenantId)}/orders`, {
      method: "POST",
      body: input,
    });
    const order = normalizeOrderSummary(
      unwrapItem<OrderSummary>(data, "order"));
    refreshOrderCaches(tenantId, order.id);
    return order;
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    if (input.type !== "table" && input.type !== "counter")
      throw offlineUnsupported(
        "Sem conexão: comanda de retirada/delivery não abre offline. " +
        "Mesa e balcão funcionam e sincronizam depois.");
    const tables = await getReadCache<DiningTable[]>(tenantId, "tables")
      .catch(() => null);
    const tableLabel = input.tableId
      ? tables?.data.find((t) => t.id === input.tableId)?.label ?? null
      : null;
    const op = await enqueueOfflineOperation({
      tenantId,
      kind: "order.create",
      payload: {
        type: input.type,
        ...(input.tableId ? { tableId: input.tableId } : {}),
        ...(input.customerName
          ? { customerName: input.customerName } : {}),
      },
      snapshot: {
        tableLabel, customerName: input.customerName ?? null,
      },
      summary: tableLabel ?? (input.customerName
        ? `Balcão · ${input.customerName}` : "Balcão"),
    });
    return projectOpenOrders([], [op])[0]!;
  }
}

export async function listOpenOrders(
  tenantId: string,
): Promise<OrderSummary[]> {
  const [queue, mappings] = await Promise.all([
    listQueue(tenantId).catch(() => []),
    getOrderMappings(tenantId).catch(() => new Map<string, string>()),
  ]);
  try {
    const server = await cachedRead(tenantId, "open-orders", async () => {
      const data = await api<unknown>(
        `${base(tenantId)}/orders?status=open`);
      return unwrapList<OrderSummary>(data, "orders")
        .map(normalizeOrderSummary)
        .sort((a, b) => a.openedAt.localeCompare(b.openedAt));
    });
    return projectOpenOrders(server, queue, mappings);
  } catch (err) {
    // Sem rede e sem cache: pelo menos as comandas da fila aparecem.
    if (isNetworkError(err) && queue.length > 0)
      return projectOpenOrders([], queue, mappings);
    throw err;
  }
}

export async function getOrder(
  tenantId: string, orderId: string,
): Promise<OrderDetail> {
  const [queue, mappings] = await Promise.all([
    listQueue(tenantId).catch(() => []),
    getOrderMappings(tenantId).catch(() => new Map<string, string>()),
  ]);
  const localOpId = parseLocalOrderId(orderId);
  const serverId = localOpId ? mappings.get(localOpId) : orderId;
  if (!serverId) {
    // Comanda que só existe neste aparelho (ainda não sincronizou).
    const projected = projectOrderDetail(null, queue, orderId, mappings);
    if (projected) return projected;
    throw new ApiError(404, "not_found",
      "Comanda não encontrada neste aparelho. Ela pode ter sido " +
      "recusada na sincronização — confira o painel de sincronização.");
  }
  const baseDetail = await cachedRead(
    tenantId, `order:${serverId}`, async () => {
      const data = await api<unknown>(
        `${base(tenantId)}/orders/${serverId}`);
      return normalizeOrderDetail(unwrapItem<OrderDetail>(data, "order"));
    });
  return projectOrderDetail(baseDetail, queue, serverId, mappings)
    ?? baseDetail;
}

export async function addOrderItem(
  tenantId: string,
  orderId: string,
  input: {
    productId: string; quantity: number; note?: string;
    selection?: ItemSelectionType;
    /** Preço estimado c/ adicionais p/ projeção offline (exibição). */
    estimatedUnitPriceCents?: number;
    /** Resumo das escolhas p/ projeção offline (exibição). */
    selectionSummary?: string;
  },
): Promise<OrderItem> {
  const localOpId = parseLocalOrderId(orderId);
  const mappings = localOpId
    ? await getOrderMappings(tenantId).catch(() => new Map())
    : new Map<string, string>();
  const serverId = localOpId ? mappings.get(localOpId) : orderId;
  if (serverId && !(await hasPendingForOrder(tenantId, orderId))) {
    try {
      const data = await api<unknown>(
        `${base(tenantId)}/orders/${serverId}/items`, {
          method: "POST",
          body: {
            productId: input.productId, quantity: input.quantity,
            ...(input.note ? { note: input.note } : {}),
            ...(input.selection ? { selection: input.selection } : {}),
          },
        });
      const item = normalizeOrderItem(unwrapItem<OrderItem>(data, "item"));
      refreshOrderCaches(tenantId, serverId);
      return item;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }
  // Offline (ou comanda ainda local): entra na fila em ordem.
  const products = await getReadCache<Product[]>(tenantId, "products")
    .catch(() => null);
  const product = products?.data.find((p) => p.id === input.productId);
  const op = await enqueueOfflineOperation({
    tenantId,
    kind: "order.add_item",
    payload: {
      ...orderRefPayload(orderId),
      productId: input.productId,
      quantity: input.quantity,
      ...(input.note ? { note: input.note } : {}),
      // Escolhas vão no payload: o servidor valida/precifica ao
      // sincronizar (o preço estimado abaixo é só exibição local).
      ...(input.selection ? { selection: input.selection } : {}),
    },
    snapshot: {
      productName: product?.name ?? "Item",
      unitPriceCents: input.estimatedUnitPriceCents ??
        product?.priceCents ?? 0,
      station: product?.station ?? "none",
      selectionSummary: input.selectionSummary,
    },
    summary: `${input.quantity}× ${product?.name ?? "item"}` +
      (input.selectionSummary ? ` (${input.selectionSummary})` : ""),
  });
  return {
    id: `local-item:${op.clientOperationId}`,
    productId: input.productId,
    productName: product?.name ?? "Item",
    unitPriceCents: input.estimatedUnitPriceCents ??
      product?.priceCents ?? 0,
    quantity: input.quantity,
    note: input.note ?? null,
    station: product?.station ?? "none",
    status: (product?.station ?? "none") === "none"
      ? "delivered" : "pending",
    createdAt: op.clientCreatedAt,
    source: "staff",
    authorName: null,
  };
}

/** Cancela o item pendente; motivo é obrigatório (0019). */
export async function cancelOrderItem(
  tenantId: string,
  orderId: string,
  itemId: string,
  reason: ReasonInput,
): Promise<OrderItem> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/items/${itemId}`,
    { method: "DELETE", body: reason },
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
  const localOpId = parseLocalOrderId(orderId);
  const mappings = localOpId
    ? await getOrderMappings(tenantId).catch(() => new Map())
    : new Map<string, string>();
  const serverId = localOpId ? mappings.get(localOpId) : orderId;
  if (serverId && !(await hasPendingForOrder(tenantId, orderId))) {
    try {
      const data = await api<unknown>(
        `${base(tenantId)}/orders/${serverId}/request-bill`,
        { method: "POST", body: {} },
      );
      const detail = normalizeOrderDetail(
        unwrapItem<OrderDetail>(data, "order"));
      refreshOrderCaches(tenantId, serverId);
      return detail;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }
  await enqueueOfflineOperation({
    tenantId,
    kind: "order.request_bill",
    payload: { ...orderRefPayload(orderId) },
    snapshot: {},
    summary: "Conta pedida",
  });
  return getOrder(tenantId, orderId);
}

/** Cancelar comanda: só dono/gerente, motivo obrigatório (0019). */
export async function cancelOrder(
  tenantId: string,
  orderId: string,
  reason: ReasonInput,
): Promise<OrderDetail> {
  const data = await api<unknown>(`${base(tenantId)}/orders/${orderId}/cancel`, {
    method: "POST",
    body: reason,
  });
  return normalizeOrderDetail(unwrapItem<OrderDetail>(data, "order"));
}

export interface CloseOrderInput {
  discountPercent?: number;
  discountCents?: number;
  /** Motivo do desconto manual (obrigatório acima do limite). */
  discountReasonCode?: AdjustmentReasonCode;
  discountReasonText?: string;
  serviceFeePercent?: number;
  splitCount?: number;
  payments: { method: PaymentMethod; amountCents: number }[];
  /** Fidelidade (0018): telefone ganha pontos; cupom/pontos só online. */
  customerPhone?: string;
  customerName?: string;
  customerBirthday?: string;
  couponCode?: string;
  redeemPoints?: number;
}

/**
 * Fechar: dono/gerente/caixa; 409 se houver item não entregue.
 * Sem conexão, só dinheiro/manual entra na fila (Pix/cartão
 * exigem provedor); itens ainda pendentes são marcados entregues
 * na sincronização — o cliente pagou e saiu durante a queda.
 */
export async function closeOrder(
  tenantId: string,
  orderId: string,
  input: CloseOrderInput,
): Promise<OrderDetail> {
  const localOpId = parseLocalOrderId(orderId);
  const mappings = localOpId
    ? await getOrderMappings(tenantId).catch(() => new Map())
    : new Map<string, string>();
  const serverId = localOpId ? mappings.get(localOpId) : orderId;
  if (serverId && !(await hasPendingForOrder(tenantId, orderId))) {
    try {
      const data = await api<unknown>(
        `${base(tenantId)}/orders/${serverId}/close`, {
          method: "POST",
          body: input,
        });
      const detail = normalizeOrderDetail(
        unwrapItem<OrderDetail>(data, "order"));
      refreshOrderCaches(tenantId);
      return detail;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }
  if (input.couponCode || (input.redeemPoints ?? 0) > 0)
    throw offlineUnsupported(
      "Sem conexão: cupom e resgate de pontos não validam offline " +
      "(saldo, limites e validade são conferidos no servidor). " +
      "Remova o cupom/pontos para fechar offline ou aguarde a " +
      "conexão — nada foi lançado na fila.");
  if (input.payments.some(
    (p) => p.method === "pix" || p.method === "card"))
    throw offlineUnsupported(
      "Sem conexão: Pix e cartão não fecham offline. Troque o " +
      "pagamento para dinheiro/manual (“Outro”) ou aguarde a " +
      "conexão voltar — nada foi lançado na fila.");
  const paidCents = input.payments
    .reduce((sum, p) => sum + p.amountCents, 0);
  await enqueueOfflineOperation({
    tenantId,
    kind: "order.close",
    payload: {
      ...orderRefPayload(orderId),
      ...(input.discountPercent !== undefined
        ? { discountPercent: input.discountPercent } : {}),
      ...(input.discountCents !== undefined
        ? { discountCents: input.discountCents } : {}),
      ...(input.discountReasonCode
        ? { discountReasonCode: input.discountReasonCode } : {}),
      ...(input.discountReasonText
        ? { discountReasonText: input.discountReasonText } : {}),
      ...(input.serviceFeePercent !== undefined
        ? { serviceFeePercent: input.serviceFeePercent } : {}),
      ...(input.splitCount !== undefined
        ? { splitCount: input.splitCount } : {}),
      ...(input.customerPhone
        ? { customerPhone: input.customerPhone } : {}),
      ...(input.customerName
        ? { customerName: input.customerName } : {}),
      payments: input.payments,
      deliverPendingItems: true,
    },
    snapshot: {},
    summary: `Fechamento · ${formatPrice(paidCents)} em ` +
      "dinheiro/manual",
  });
  return getOrder(tenantId, orderId);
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
    table: {
      label: data.table?.label ?? "Mesa",
      menuMode: data.table?.menuMode ?? data.settings?.menuMode,
    },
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
      imageUrl: strOrNull(p.imageUrl),
      kind: p.kind ?? "standard",
      pizzaPricingMode: p.pizzaPricingMode ?? null,
      modifierGroups: p.modifierGroups ?? [],
      combo: p.combo ?? null,
    })),
  };
}

const participantHeaders = (participantToken?: string | null) =>
  participantToken
    ? { "x-participant-token": participantToken }
    : undefined;

export async function submitPublicOrder(
  token: string,
  items: Array<{
    productId: string; quantity: number; note?: string;
    selection?: ItemSelectionType;
  }>,
  participantToken?: string | null,
): Promise<{ session: PublicSession | null }> {
  const data = await api<{ session: PublicSession | null }>(
    `/public/menu/${encodeURIComponent(token)}/orders`, {
      method: "POST",
      body: { items },
      auth: false,
      headers: participantHeaders(participantToken),
    });
  return { session: data.session ?? null };
}

export async function callFromTable(
  token: string,
  kind: "waiter" | "bill",
  participantToken?: string | null,
): Promise<void> {
  await api(`/public/menu/${encodeURIComponent(token)}/call`, {
    method: "POST",
    body: { kind },
    auth: false,
    headers: participantHeaders(participantToken),
  });
}

// ---- Cardápio interativo (0011): entrar, sessão, conta, Pix ----

export async function joinPublicTable(
  token: string,
  input: { name?: string; mode?: ParticipantMode },
): Promise<{ participantToken: string; session: PublicSession }> {
  return api(`/public/menu/${encodeURIComponent(token)}/join`, {
    method: "POST", body: input, auth: false,
  });
}

export async function getPublicSession(
  token: string,
  participantToken: string,
): Promise<PublicSession> {
  const data = await api<{ session: PublicSession }>(
    `/public/menu/${encodeURIComponent(token)}/session`, {
      auth: false, headers: participantHeaders(participantToken),
    });
  return data.session;
}

export async function requestPublicBill(
  token: string,
  participantToken: string,
  splitCount?: number,
): Promise<{
  split: { splitCount: number; totalCents: number; perPersonCents: number };
  session: PublicSession;
}> {
  return api(`/public/menu/${encodeURIComponent(token)}/bill`, {
    method: "POST",
    body: splitCount ? { splitCount } : {},
    auth: false,
    headers: participantHeaders(participantToken),
  });
}

export async function createPublicPix(
  token: string,
  participantToken: string,
): Promise<{ intent: PaymentIntent; session: PublicSession }> {
  return api(`/public/menu/${encodeURIComponent(token)}/pix`, {
    method: "POST", body: {}, auth: false,
    headers: participantHeaders(participantToken),
  });
}

export async function getPublicPix(
  token: string,
  participantToken: string,
  intentId: string,
): Promise<{ intent: PaymentIntent; session: PublicSession }> {
  return api(
    `/public/menu/${encodeURIComponent(token)}/pix/${intentId}`, {
      auth: false, headers: participantHeaders(participantToken),
    });
}

/** Sandbox: confirma o Pix simulado (provedor real confirma via webhook). */
export async function simulatePublicPixPay(
  token: string,
  participantToken: string,
  intentId: string,
): Promise<{
  intent: PaymentIntent; paid: boolean; closed: boolean;
  session: PublicSession;
}> {
  return api(
    `/public/menu/${encodeURIComponent(token)}/pix/${intentId}/simulate-pay`,
    {
      method: "POST", body: {}, auth: false,
      headers: participantHeaders(participantToken),
    });
}

// ---- Sessão da mesa no PDV + impressão de QRs (0011) ----

export async function getTableSession(
  tenantId: string,
  tableId: string,
): Promise<TableSession | null> {
  const data = await api<{ session: TableSession | null }>(
    `${base(tenantId)}/tables/${tableId}/session`);
  if (!data.session) return null;
  return {
    ...data.session,
    root: normalizeOrderDetail(data.session.root),
    participantOrders: data.session.participantOrders
      .map(normalizeOrderDetail),
    openTotalCents: num(data.session.openTotalCents),
  };
}

export async function closeTableSession(
  tenantId: string,
  tableId: string,
  input: { method: PaymentMethod; serviceFeePercent?: number },
): Promise<OrderDetail[]> {
  const data = await api<{ closed: OrderDetail[] }>(
    `${base(tenantId)}/tables/${tableId}/close-session`,
    { method: "POST", body: input });
  return (data.closed ?? []).map(normalizeOrderDetail);
}

export async function printTableQrs(
  tenantId: string,
  rotateExisting: boolean,
): Promise<QrPrintResult> {
  return api<QrPrintResult>(`${base(tenantId)}/tables/qr-print`, {
    method: "POST", body: { rotateExisting },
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
  // "Hoje" e as horas do gráfico são do fuso da casa
  // (America/Sao_Paulo), não do aparelho de quem está olhando.
  const params = new URLSearchParams({ range, tz: BUSINESS_TIME_ZONE });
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

// O painel master (vendedor) saiu daqui: virou plataforma separada
// em apps/admin. Nenhuma chamada /admin/* existe no app do cliente.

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
    menuMode: normalizeMenuMode(data.menuMode),
    pizzaPricingMode: data.pizzaPricingMode === "average"
      ? "average" : "highest",
    discountReasonThresholdPercent:
      typeof data.discountReasonThresholdPercent === "number" &&
      Number.isFinite(data.discountReasonThresholdPercent)
        ? data.discountReasonThresholdPercent
        : 10,
    discountReasonThresholdCents:
      typeof data.discountReasonThresholdCents === "number" &&
      Number.isFinite(data.discountReasonThresholdCents)
        ? data.discountReasonThresholdCents
        : null,
    pinAutoLockMinutes:
      typeof data.pinAutoLockMinutes === "number" &&
      Number.isInteger(data.pinAutoLockMinutes) &&
      data.pinAutoLockMinutes >= 0 && data.pinAutoLockMinutes <= 60
        ? data.pinAutoLockMinutes
        : 5,
  };
}

export function normalizeMenuMode(value: unknown): MenuMode {
  return value === "individual" || value === "both"
    ? value : "collective";
}

function normalizePublicMenuSettings(
  raw: Partial<PublicMenuSettings>,
): PublicMenuSettings {
  return {
    displayName: strOrNull(raw.displayName),
    logoUrl: strOrNull(raw.logoUrl),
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
    menuMode: normalizeMenuMode(raw.menuMode),
    pizzaPricingMode: raw.pizzaPricingMode === "average"
      ? "average" : "highest",
    loyalty: raw.loyalty,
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
    waitlistSuggestion:
      raw.waitlistSuggestion &&
      typeof raw.waitlistSuggestion === "object"
        ? (raw.waitlistSuggestion as SalonAlert["waitlistSuggestion"])
        : null,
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


// ---- Fase 6: delivery, estoque e financeiro ----
// Contrato real da API (migration 0009). Pontos que divergiam do
// assumido na construção em paralelo e foram alinhados aqui:
// - canais: POST/PATCH por canal (não há PUT em massa); config estrita
//   com nomes reais (deliveryFees/defaultFeeCents/openingHours/
//   acceptsDelivery/acceptsPickup) — chave desconhecida = 400.
// - pedidos em /delivery-orders (ações accept/reject/advance/cancel e
//   assign-courier); simulador em /simulator/delivery; entregadores em
//   /delivery/couriers (só nome/telefone/ativo).
// - público: POST com name/phone/fulfillment/address{...neighborhood}
//   (o bairro vai em address.neighborhood: é dele que a API extrai a
//   taxa) e acompanhamento com token da loja + trackingToken do pedido.
// - estoque: entrada é POST .../entries {quantity,totalCostCents}
//   (custo médio ponderado); ajuste/perda é POST .../movements com
//   quantity = DELTA com sinal no ajuste (a UI pede o saldo contado e
//   a conversão acontece aqui); custo em milésimos de centavo/unidade.
// - CMV/financeiro por from/to/tz (sem "range"): o período hoje/7d/30d
//   da UI vira datas aqui; o resumo financeiro é montado de
//   dre + cash-flow + sales-by-channel + accounts.

type Rec = Record<string, unknown>;

const rec = (value: unknown): Rec =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Rec)
    : {};

const pick = (obj: Rec, ...keys: string[]): unknown => {
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
};

const pickStr = (obj: Rec, ...keys: string[]): string | null =>
  strOrNull(pick(obj, ...keys) as string | null | undefined);

const pickNum = (obj: Rec, ...keys: string[]): number =>
  num(pick(obj, ...keys));

const pickNumOrNull = (obj: Rec, ...keys: string[]): number | null => {
  const value = pick(obj, ...keys);
  return value === undefined ? null : num(value);
};

const pickBool = (obj: Rec, ...keys: string[]): boolean | undefined => {
  const value = pick(obj, ...keys);
  return typeof value === "boolean" ? value : undefined;
};

/** Período hoje/7d/30d -> from/to no calendário da casa + tz. */
function periodParams(range: DashboardRange): URLSearchParams {
  const days = range === "hoje" ? 1 : range === "7d" ? 7 : 30;
  const to = businessToday();
  const fromDate = new Date(`${to}T12:00:00Z`);
  fromDate.setUTCDate(fromDate.getUTCDate() - (days - 1));
  const from = fromDate.toISOString().slice(0, 10);
  return new URLSearchParams({ from, to, tz: BUSINESS_TIME_ZONE });
}

// ---- Canais de delivery ----

/** Canal canônico a partir de qualquer alias ("99", "own", "direct"…). */
export function normalizeChannelType(value: unknown): DeliveryChannelType {
  const raw = String(value ?? "")
    .toLowerCase()
    .replace(/[\s_-]/g, "");
  if (raw === "ifood") return "ifood";
  if (raw === "99food" || raw === "99" || raw === "food99") return "99food";
  if (raw === "whatsapp" || raw === "whats" || raw === "zap") return "whatsapp";
  return "proprio";
}

function normalizeDeliveryStatus(value: unknown): DeliveryOrderStatus {
  const raw = String(value ?? "").toLowerCase();
  const known: DeliveryOrderStatus[] = [
    "received", "accepted", "preparing", "ready",
    "dispatched", "delivered", "cancelled",
  ];
  return known.includes(raw as DeliveryOrderStatus)
    ? (raw as DeliveryOrderStatus)
    : "received";
}

/** Abre/fecha de hoje (no fuso do canal) a partir de openingHours. */
function todayHours(
  openingHours: { weekday: number; open: string; close: string }[],
  timezone?: string,
): { opensAt: string | null; closesAt: string | null } {
  if (openingHours.length === 0) return { opensAt: null, closesAt: null };
  let weekday = new Date().getDay();
  try {
    const short = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || "America/Sao_Paulo",
      weekday: "short",
    }).format(new Date());
    const map: Record<string, number> = {
      Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
    };
    weekday = map[short] ?? weekday;
  } catch {
    // fuso inválido: usa o dia local
  }
  const today = openingHours.find((hour) => hour.weekday === weekday);
  const chosen = today ?? openingHours[0];
  return { opensAt: chosen?.open ?? null, closesAt: chosen?.close ?? null };
}

function normalizeChannelConfig(raw: Rec): DeliveryChannelConfig {
  const config = rec(raw.config);
  const openingHours = Array.isArray(config.openingHours)
    ? (config.openingHours as Rec[])
        .map((hour) => ({
          weekday: pickNum(hour, "weekday"),
          open: pickStr(hour, "open") ?? "",
          close: pickStr(hour, "close") ?? "",
        }))
        .filter((hour) => hour.open !== "" && hour.close !== "")
    : undefined;
  const timezone = pickStr(config, "timezone") ?? undefined;
  const { opensAt, closesAt } = todayHours(openingHours ?? [], timezone);
  return {
    autoAccept: pickBool(config, "autoAccept"),
    estimatedMinutes: pickNumOrNull(config, "estimatedMinutes") ?? undefined,
    feePercent: pickNumOrNull(config, "feePercent") ?? undefined,
    merchantId: pickStr(config, "merchantId") ?? undefined,
    productMap:
      config.productMap && typeof config.productMap === "object"
        ? (config.productMap as Record<string, string>)
        : undefined,
    minOrderCents: pickNumOrNull(config, "minOrderCents") ?? undefined,
    deliveryFees: Array.isArray(config.deliveryFees)
      ? (config.deliveryFees as Rec[])
          .map((fee) => ({
            neighborhood: pickStr(fee, "neighborhood") ?? "",
            feeCents: pickNum(fee, "feeCents"),
          }))
          .filter((fee) => fee.neighborhood !== "")
      : undefined,
    // null é significativo (bairro fora da lista não atendido): preserva.
    defaultFeeCents:
      config.defaultFeeCents === null
        ? null
        : (pickNumOrNull(config, "defaultFeeCents") ?? undefined),
    openingHours,
    timezone,
    acceptsDelivery: pickBool(config, "acceptsDelivery"),
    acceptsPickup: pickBool(config, "acceptsPickup"),
    opensAt,
    closesAt,
  };
}

/** Config da UI -> config estrita da API (sem chaves desconhecidas). */
function toApiChannelConfig(config: DeliveryChannelConfig): Rec {
  const api: Rec = {};
  if (config.autoAccept !== undefined) api.autoAccept = config.autoAccept;
  if (config.estimatedMinutes !== undefined && config.estimatedMinutes >= 1) {
    api.estimatedMinutes = Math.round(config.estimatedMinutes);
  }
  if (config.feePercent !== undefined) api.feePercent = config.feePercent;
  if (config.merchantId) api.merchantId = config.merchantId;
  if (config.productMap && Object.keys(config.productMap).length > 0) {
    api.productMap = config.productMap;
  }
  if (config.minOrderCents !== undefined) {
    api.minOrderCents = Math.max(0, Math.round(config.minOrderCents));
  }
  const fees = (config.deliveryFees ?? [])
    .map((fee) => ({
      neighborhood: fee.neighborhood.trim(),
      feeCents: Math.max(0, Math.round(fee.feeCents)),
    }))
    .filter((fee) => fee.neighborhood !== "");
  if (fees.length > 0) api.deliveryFees = fees;
  if (config.defaultFeeCents !== undefined) {
    api.defaultFeeCents =
      config.defaultFeeCents === null
        ? null
        : Math.max(0, Math.round(config.defaultFeeCents));
  }
  // Horário da UI (abre/fecha) vira openingHours todos os dias. Sem os
  // dois, mantém o openingHours que veio da API (round-trip); a tela
  // valida o par antes de salvar. Limpar os dois = sem restrição.
  if (config.opensAt && config.closesAt) {
    api.openingHours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      open: config.opensAt,
      close: config.closesAt,
    }));
    api.timezone = config.timezone ?? BUSINESS_TIME_ZONE;
  } else if (!config.opensAt && !config.closesAt) {
    // Sem horário na UI: só preserva openingHours se ele não era
    // derivável de abre/fecha (ex.: horários variados por dia vindos
    // de fora) — mas a UI mostra abre/fecha de hoje, então limpar os
    // campos é intenção de abrir sem restrição.
    if (config.timezone) api.timezone = config.timezone;
  } else if (config.openingHours && config.openingHours.length > 0) {
    api.openingHours = config.openingHours;
    if (config.timezone) api.timezone = config.timezone;
  }
  if (config.acceptsDelivery !== undefined) {
    api.acceptsDelivery = config.acceptsDelivery;
  }
  if (config.acceptsPickup !== undefined) {
    api.acceptsPickup = config.acceptsPickup;
  }
  return api;
}

function normalizeDeliveryChannel(raw: unknown): DeliveryChannel {
  const item = rec(raw);
  const type = normalizeChannelType(pick(item, "type"));
  return {
    id: pickStr(item, "id"),
    type,
    enabled: pickBool(item, "enabled") ?? false,
    config: normalizeChannelConfig(item),
    simulated: type !== "proprio",
    hasPublicToken: pickBool(item, "hasPublicToken") ?? false,
  };
}

/** Canais sempre na ordem canônica; canal ausente entra desligado. */
export async function getDeliveryChannels(
  tenantId: string,
): Promise<DeliveryChannel[]> {
  const data = await api<unknown>(`${base(tenantId)}/delivery/channels`);
  const list = unwrapList<unknown>(data, "channels");
  const byType = new Map<DeliveryChannelType, DeliveryChannel>();
  for (const raw of list) {
    const channel = normalizeDeliveryChannel(raw);
    byType.set(channel.type, channel);
  }
  return DELIVERY_CHANNEL_ORDER.map(
    (type) =>
      byType.get(type) ?? {
        id: null,
        type,
        enabled: false,
        config: {},
        simulated: type !== "proprio",
        hasPublicToken: false,
      },
  );
}

/**
 * Salva os canais um a um (a API não tem PUT em massa): PATCH quem já
 * existe, POST quem foi configurado/ligado pela primeira vez. Canal
 * ausente, desligado e sem config não é criado à toa. Só dono/gerente.
 */
export async function updateDeliveryChannels(
  tenantId: string,
  channels: DeliveryChannel[],
): Promise<DeliveryChannel[]> {
  for (const channel of channels) {
    const config = toApiChannelConfig(channel.config);
    if (channel.id) {
      await api(`${base(tenantId)}/delivery/channels/${channel.id}`, {
        method: "PATCH",
        body: { enabled: channel.enabled, config },
      });
    } else if (channel.enabled || Object.keys(config).length > 0) {
      await api(`${base(tenantId)}/delivery/channels`, {
        method: "POST",
        body: { type: channel.type, enabled: channel.enabled, config },
      });
    }
  }
  return getDeliveryChannels(tenantId);
}

// ---- Entregadores e clientes ----

function normalizeCourier(raw: unknown): Courier {
  const item = rec(raw);
  return {
    id: String(item.id ?? ""),
    name: pickStr(item, "name") ?? "Entregador",
    phone: pickStr(item, "phone"),
    active: pickBool(item, "active") ?? true,
  };
}

export interface CourierInput {
  name: string;
  phone: string | null;
  active: boolean;
}

export async function listCouriers(tenantId: string): Promise<Courier[]> {
  const data = await api<unknown>(`${base(tenantId)}/delivery/couriers`);
  return unwrapList<unknown>(data, "couriers")
    .map(normalizeCourier)
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export async function createCourier(
  tenantId: string,
  input: CourierInput,
): Promise<Courier> {
  const data = await api<unknown>(`${base(tenantId)}/delivery/couriers`, {
    method: "POST",
    body: input,
  });
  return normalizeCourier(unwrapItem<unknown>(data, "courier"));
}

export async function updateCourier(
  tenantId: string,
  id: string,
  input: Partial<CourierInput>,
): Promise<Courier> {
  const data = await api<unknown>(
    `${base(tenantId)}/delivery/couriers/${id}`,
    { method: "PATCH", body: input },
  );
  return normalizeCourier(unwrapItem<unknown>(data, "courier"));
}

export async function listDeliveryCustomers(
  tenantId: string,
  query?: string,
): Promise<DeliveryCustomer[]> {
  const params = query?.trim()
    ? `?q=${encodeURIComponent(query.trim())}`
    : "";
  const data = await api<unknown>(`${base(tenantId)}/customers${params}`);
  return unwrapList<unknown>(data, "customers").map((raw) => {
    const item = rec(raw);
    const address = normalizeDeliveryAddress(item);
    return {
      id: String(item.id ?? ""),
      name: pickStr(item, "name") ?? "Cliente",
      phone: pickStr(item, "phone"),
      addressText: address.text,
      neighborhood: address.neighborhood,
      ordersCount: pickNumOrNull(item, "ordersCount"),
      totalSpentCents: pickNumOrNull(item, "totalSpentCents"),
      lastOrderAt: pickStr(item, "lastOrderAt"),
    };
  });
}

/**
 * LGPD: exporta os dados de um cliente (cadastro + pedidos) em
 * JSON. Só dono/gerente; a API audita a exportação.
 */
export async function exportDeliveryCustomer(
  tenantId: string, customerId: string,
): Promise<unknown> {
  return api<unknown>(
    `${base(tenantId)}/customers/${encodeURIComponent(customerId)}/export`);
}

/**
 * LGPD: anonimiza o cliente (nome/telefone/endereço e snapshots
 * dos pedidos). Irreversível; histórico financeiro fica.
 */
export async function anonymizeDeliveryCustomer(
  tenantId: string, customerId: string,
): Promise<void> {
  await api(
    `${base(tenantId)}/customers/${encodeURIComponent(customerId)}/anonymize`,
    { method: "POST", body: {} });
}

// ---- Pedidos de delivery ----

function normalizeDeliveryItems(
  value: unknown,
  deliveryFeeCents: number,
): DeliveryOrderItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((raw) => {
      const item = rec(raw);
      return {
        id: pickStr(item, "id"),
        productId: pickStr(item, "productId"),
        name: pickStr(item, "productName", "name") ?? "Item",
        quantity: Math.max(1, pickNum(item, "quantity") || 1),
        unitPriceCents: pickNum(item, "unitPriceCents"),
        note: pickStr(item, "note"),
        status: pickStr(item, "status"),
        modifiers: Array.isArray(item.modifiers)
          ? item.modifiers : [],
        components: Array.isArray(item.components)
          ? item.components : [],
      };
    })
    .filter((item) => item.status !== "cancelled")
    // A taxa de entrega entra na comanda como item (station none):
    // fora da lista de itens, ela já aparece na linha da taxa.
    .filter(
      (item) =>
        !(
          item.productId === null &&
          item.name === "Taxa de entrega" &&
          item.unitPriceCents === deliveryFeeCents
        ),
    )
    .map(({ status: _status, ...item }) => item);
}

function normalizeDeliveryAddress(raw: Rec): DeliveryAddress {
  const address = rec(raw.address);
  const street = pickStr(address, "street");
  const number = pickStr(address, "number");
  const complement = pickStr(address, "complement");
  const neighborhood =
    pickStr(address, "neighborhood") ?? pickStr(raw, "neighborhood");
  const city = pickStr(address, "city");
  const reference = pickStr(address, "reference");
  const parts = [
    street && number ? `${street}, ${number}` : street,
    complement,
    neighborhood,
    city,
  ].filter(Boolean);
  return {
    street,
    number,
    complement,
    neighborhood,
    city,
    reference,
    text: parts.length > 0 ? parts.join(" · ") : null,
  };
}

function normalizeDeliveryOrder(raw: unknown): DeliveryOrder {
  const item = rec(raw);
  const customer = rec(item.customer);
  const courier = rec(item.courier);
  const order = rec(item.order);
  const deliveryFeeCents = pickNum(item, "deliveryFeeCents");
  const items = normalizeDeliveryItems(order.items, deliveryFeeCents);
  const itemsTotal = items.reduce(
    (sum, line) => sum + line.unitPriceCents * line.quantity,
    0,
  );
  const totalCents =
    pickNumOrNull(item, "totalCents") ?? itemsTotal + deliveryFeeCents;
  return {
    id: String(pick(item, "id") ?? ""),
    orderId: pickStr(item, "orderId"),
    channelType: normalizeChannelType(pick(item, "channelType")),
    status: normalizeDeliveryStatus(pick(item, "status")),
    fulfillmentType:
      pickStr(item, "fulfillment") === "pickup" ? "pickup" : "delivery",
    customerName: pickStr(customer, "name"),
    customerPhone: pickStr(customer, "phone"),
    address: normalizeDeliveryAddress(item),
    items,
    subtotalCents: totalCents - deliveryFeeCents +
      pickNum(order, "discountCents"),
    deliveryFeeCents,
    discountCents: pickNum(order, "discountCents"),
    couponCode: pickStr(order, "couponCode"),
    couponDiscountCents: pickNum(order, "couponDiscountCents"),
    loyaltyPointsRedeemed: pickNum(order, "loyaltyPointsRedeemed"),
    loyaltyDiscountCents: pickNum(order, "loyaltyDiscountCents"),
    loyaltyPointsEarned: pickNum(order, "loyaltyPointsEarned"),
    totalCents,
    paymentMethod: pickStr(item, "paymentMethod"),
    prepaid: pickStr(item, "paymentChannel") === "online",
    courierId: pickStr(item, "courierId") ?? pickStr(courier, "id"),
    courierName: pickStr(courier, "name"),
    code: pickStr(item, "code"),
    externalId: pickStr(item, "externalId"),
    note: pickStr(item, "note"),
    cancelReason: pickStr(item, "cancelReason"),
    simulated: pickBool(item, "sandbox") ?? false,
    createdAt: pickStr(item, "receivedAt", "createdAt") ?? "",
    updatedAt: pickStr(item, "updatedAt"),
    estimatedMinutes: pickNumOrNull(item, "estimatedMinutes"),
  };
}

export async function listDeliveryOrders(
  tenantId: string,
  status?: DeliveryOrderStatus,
): Promise<DeliveryOrder[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  const data = await api<unknown>(
    `${base(tenantId)}/delivery-orders${query}`,
  );
  return unwrapList<unknown>(data, "deliveryOrders")
    .map(normalizeDeliveryOrder)
    .filter((order) => order.id !== "")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export type DeliveryOrderAction = "accept" | "reject" | "advance" | "cancel";

export async function deliveryOrderAction(
  tenantId: string,
  orderId: string,
  action: DeliveryOrderAction,
  reason?: ReasonInput,
): Promise<DeliveryOrder | null> {
  const data = await api<unknown>(
    `${base(tenantId)}/delivery-orders/${orderId}/${action}`,
    { method: "POST", body: reason ?? {} },
  );
  const normalized = normalizeDeliveryOrder(
    unwrapItem<unknown>(data, "deliveryOrder"),
  );
  return normalized.id ? normalized : null;
}

export async function assignDeliveryCourier(
  tenantId: string,
  orderId: string,
  courierId: string | null,
): Promise<void> {
  await api(
    `${base(tenantId)}/delivery-orders/${orderId}/assign-courier`,
    { method: "POST", body: { courierId } },
  );
}

/** Sandbox: gera um pedido simulado do canal (iFood/99/WhatsApp). */
export async function simulateDeliveryOrder(
  tenantId: string,
  channelType: DeliveryChannelType,
): Promise<DeliveryOrder | null> {
  const data = await api<unknown>(`${base(tenantId)}/simulator/delivery`, {
    method: "POST",
    body: { channelType },
  });
  const normalized = normalizeDeliveryOrder(
    unwrapItem<unknown>(data, "deliveryOrder"),
  );
  return normalized.id ? normalized : null;
}

/** Gera/rotaciona o token do delivery próprio (retornado uma única vez). */
export async function createDeliveryPublicToken(
  tenantId: string,
): Promise<DeliveryPublicToken> {
  const data = rec(
    await api<unknown>(`${base(tenantId)}/delivery/public-token`, {
      method: "POST",
      body: {},
    }),
  );
  return {
    token: pickStr(data, "token"),
    path: pickStr(data, "path"),
    url: null,
    exists: pickBool(data, "exists") ?? true,
  };
}

// ---- Delivery próprio público (sem login) ----

export async function getPublicDelivery(
  token: string,
): Promise<PublicDelivery> {
  const data = await api<unknown>(
    `/public/delivery/${encodeURIComponent(token)}`,
    { auth: false },
  );
  const root = rec(data);
  const tenant = rec(root.tenant);
  const settingsRaw = rec(root.settings);
  const config = rec(root.config);
  const openingHours = Array.isArray(config.openingHours)
    ? (config.openingHours as Rec[]).map((hour) => ({
        weekday: pickNum(hour, "weekday"),
        open: pickStr(hour, "open") ?? "",
        close: pickStr(hour, "close") ?? "",
      }))
    : [];
  const timezone = pickStr(config, "timezone") ?? "America/Sao_Paulo";
  const { opensAt, closesAt } = todayHours(openingHours, timezone);
  return {
    tenant: { name: pickStr(tenant, "name") ?? "Estabelecimento" },
    settings:
      Object.keys(settingsRaw).length > 0
        ? normalizePublicMenuSettings(
            settingsRaw as Partial<PublicMenuSettings>,
          )
        : undefined,
    config: {
      enabled: pickBool(config, "enabled") ?? true,
      acceptingOrders: pickBool(config, "open") ?? true,
      acceptsDelivery: pickBool(config, "acceptsDelivery") ?? true,
      acceptsPickup: pickBool(config, "acceptsPickup") ?? true,
      defaultFeeCents:
        config.defaultFeeCents === null
          ? null
          : pickNumOrNull(config, "defaultFeeCents"),
      minOrderCents: pickNum(config, "minOrderCents"),
      deliveryFees: Array.isArray(config.deliveryFees)
        ? (config.deliveryFees as Rec[]).map((fee) => ({
            neighborhood: pickStr(fee, "neighborhood") ?? "",
            feeCents: pickNum(fee, "feeCents"),
          }))
        : [],
      openingHours,
      timezone,
      opensAt,
      closesAt,
      estimatedMinutes: pickNumOrNull(config, "estimatedMinutes"),
      loyalty: (config.loyalty ?? undefined) as
        LoyaltyRules | undefined,
    },
    categories: unwrapList<unknown>(root.categories, "categories")
      .map((raw) => {
        const category = rec(raw);
        return {
          id: String(category.id ?? ""),
          name: pickStr(category, "name") ?? "Categoria",
          sortOrder: pickNum(category, "sortOrder"),
        };
      })
      .filter((category) => category.id !== ""),
    products: unwrapList<unknown>(root.products, "products")
      .map((raw) => {
        const product = rec(raw);
        return {
          id: String(product.id ?? ""),
          categoryId: String(product.categoryId ?? ""),
          name: pickStr(product, "name") ?? "Produto",
          description: pickStr(product, "description"),
          priceCents: pickNum(product, "priceCents"),
          active: true,
          imageUrl: pickStr(product, "imageUrl"),
          kind: (pickStr(product, "kind") ?? "standard") as
            Product["kind"],
          pizzaPricingMode:
            (product.pizzaPricingMode ?? null) as
              Product["pizzaPricingMode"],
          modifierGroups: Array.isArray(product.modifierGroups)
            ? product.modifierGroups : [],
          combo: (product.combo ?? null) as Product["combo"],
        };
      })
      .filter((product) => product.id !== ""),
  };
}

export interface PublicDeliveryOrderInput {
  customerName: string;
  customerPhone: string;
  fulfillmentType: FulfillmentType;
  address: {
    street: string;
    number: string;
    complement?: string;
    neighborhood: string;
    reference?: string;
  } | null;
  paymentMethod?: string;
  note?: string;
  birthday?: string;
  couponCode?: string;
  redeemPoints?: number;
  loyaltyCode?: string;
  items: Array<{
    productId: string; quantity: number; note?: string;
    selection?: ItemSelectionType;
  }>;
}

export async function submitPublicDeliveryOrder(
  token: string,
  input: PublicDeliveryOrderInput,
): Promise<PublicDeliveryOrderResult> {
  const data = await api<unknown>(
    `/public/delivery/${encodeURIComponent(token)}/orders`,
    {
      method: "POST",
      auth: false,
      body: {
        name: input.customerName,
        phone: input.customerPhone,
        fulfillment: input.fulfillmentType,
        // Endereço estruturado; o bairro em address.neighborhood é de
        // onde a API extrai a taxa de entrega. Retirada omite o campo
        // (o schema não aceita null).
        ...(input.address ? { address: input.address } : {}),
        ...(input.paymentMethod
          ? { paymentMethod: input.paymentMethod }
          : {}),
        ...(input.note ? { note: input.note } : {}),
        ...(input.birthday ? { birthday: input.birthday } : {}),
        ...(input.couponCode ? { couponCode: input.couponCode } : {}),
        ...(input.redeemPoints
          ? { redeemPoints: input.redeemPoints } : {}),
        ...(input.loyaltyCode
          ? { loyaltyCode: input.loyaltyCode } : {}),
        items: input.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          ...(item.note ? { note: item.note } : {}),
          ...(item.selection ? { selection: item.selection } : {}),
        })),
      },
    },
  );
  const root = rec(data);
  const order = rec(root.deliveryOrder);
  return {
    trackingToken: pickStr(root, "trackingToken"),
    code: pickStr(order, "code"),
    trackingPath: pickStr(root, "trackingPath"),
    status:
      pick(order, "status") !== undefined
        ? normalizeDeliveryStatus(pick(order, "status"))
        : null,
    totalCents: pickNumOrNull(order, "totalCents"),
    estimatedMinutes: pickNumOrNull(order, "estimatedMinutes"),
    discountCents: pickNum(order, "discountCents"),
    couponCode: pickStr(order, "couponCode"),
    couponDiscountCents: pickNum(order, "couponDiscountCents"),
    loyaltyPointsRedeemed: pickNum(order, "loyaltyPointsRedeemed"),
    loyaltyDiscountCents: pickNum(order, "loyaltyDiscountCents"),
    pointsToEarnEstimate: pickNum(order, "pointsToEarnEstimate"),
  };
}

export async function getPublicDeliveryTracking(
  token: string,
  trackingToken: string,
): Promise<PublicDeliveryTracking> {
  const data = await api<unknown>(
    `/public/delivery/${encodeURIComponent(token)}/orders/${encodeURIComponent(trackingToken)}`,
    { auth: false },
  );
  const root = rec(data);
  const tenant = rec(root.tenant);
  const deliveryFeeCents = pickNum(root, "deliveryFeeCents");
  const items = normalizeDeliveryItems(root.items, deliveryFeeCents);
  const totalCents = pickNum(root, "totalCents");
  return {
    code: pickStr(root, "code") ?? "",
    status: normalizeDeliveryStatus(pick(root, "status")),
    tenantName: pickStr(tenant, "name"),
    fulfillmentType:
      pickStr(root, "fulfillment") === "pickup" ? "pickup" : "delivery",
    items,
    subtotalCents: totalCents - deliveryFeeCents +
      pickNum(root, "discountCents"),
    deliveryFeeCents,
    discountCents: pickNum(root, "discountCents"),
    couponCode: pickStr(root, "couponCode"),
    couponDiscountCents: pickNum(root, "couponDiscountCents"),
    loyaltyPointsRedeemed: pickNum(root, "loyaltyPointsRedeemed"),
    loyaltyDiscountCents: pickNum(root, "loyaltyDiscountCents"),
    loyaltyPointsEarned: pickNum(root, "loyaltyPointsEarned"),
    totalCents,
    estimatedMinutes: pickNumOrNull(root, "estimatedMinutes"),
    courierName: pickStr(rec(root.courier), "name"),
    createdAt: pickStr(root, "receivedAt"),
    updatedAt: null,
  };
}

// ---- Estoque ----

function normalizeIngredient(raw: unknown): Ingredient {
  const item = rec(raw);
  const stockQuantity = pickNum(item, "stockQuantity");
  const minStock = pickNum(item, "minStockQuantity");
  const active = pickBool(item, "active") ?? true;
  // Custo da API em milésimos de centavo/unidade -> centavos (fracionário).
  const unitCostCents =
    pickNumOrNull(item, "costMillicentsPerUnit") !== null
      ? pickNum(item, "costMillicentsPerUnit") / 1000
      : pickNum(item, "costCentsPerUnit");
  return {
    id: String(item.id ?? ""),
    name: pickStr(item, "name") ?? "Insumo",
    unit: pickStr(item, "unit") ?? "un",
    stockQuantity,
    minStock,
    unitCostCents,
    stockValueCents:
      pickNumOrNull(item, "stockValueCents") ??
      Math.round(stockQuantity * unitCostCents),
    lowStock:
      pickBool(item, "lowStock") ??
      (active &&
        (stockQuantity < 0 || (minStock > 0 && stockQuantity <= minStock))),
    active,
  };
}

export interface IngredientInput {
  name: string;
  unit: string;
  minStock: number;
  /** Custo por unidade em centavos (pode ser fracionário, ex.: 0,4/g). */
  unitCostCents: number;
  active: boolean;
  /** Saldo inicial, só na criação. */
  stockQuantity?: number;
}

function toApiIngredient(input: Partial<IngredientInput>): Rec {
  const api: Rec = {};
  if (input.name !== undefined) api.name = input.name;
  if (input.unit !== undefined) api.unit = input.unit;
  if (input.minStock !== undefined) api.minStockQuantity = input.minStock;
  if (input.unitCostCents !== undefined) {
    api.costMillicentsPerUnit = Math.round(input.unitCostCents * 1000);
  }
  if (input.active !== undefined) api.active = input.active;
  return api;
}

export async function listIngredients(
  tenantId: string,
): Promise<Ingredient[]> {
  const data = await api<unknown>(`${base(tenantId)}/ingredients`);
  return unwrapList<unknown>(data, "ingredients")
    .map(normalizeIngredient)
    .filter((ingredient) => ingredient.id !== "")
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export async function createIngredient(
  tenantId: string,
  input: IngredientInput,
): Promise<Ingredient> {
  const body = toApiIngredient(input);
  if (input.stockQuantity !== undefined && input.stockQuantity > 0) {
    body.initialQuantity = input.stockQuantity;
    body.initialTotalCostCents = Math.round(
      input.stockQuantity * input.unitCostCents,
    );
  }
  const data = await api<unknown>(`${base(tenantId)}/ingredients`, {
    method: "POST",
    body,
  });
  return normalizeIngredient(unwrapItem<unknown>(data, "ingredient"));
}

export async function updateIngredient(
  tenantId: string,
  id: string,
  input: Partial<IngredientInput>,
): Promise<Ingredient> {
  const data = await api<unknown>(`${base(tenantId)}/ingredients/${id}`, {
    method: "PATCH",
    body: toApiIngredient(input),
  });
  return normalizeIngredient(unwrapItem<unknown>(data, "ingredient"));
}

export async function deleteIngredient(
  tenantId: string,
  id: string,
): Promise<void> {
  await api(`${base(tenantId)}/ingredients/${id}`, { method: "DELETE" });
}

function normalizeRecipe(raw: unknown, productId: string): ProductRecipe {
  const root = rec(raw);
  const recipe = rec(root.recipe ?? root);
  const itemsRaw = recipe.items;
  const items: RecipeItem[] = Array.isArray(itemsRaw)
    ? itemsRaw
        .map((entry) => {
          const item = rec(entry);
          return {
            ingredientId: pickStr(item, "ingredientId") ?? "",
            ingredientName: pickStr(item, "ingredientName"),
            unit: pickStr(item, "unit"),
            quantity: pickNum(item, "quantity"),
            costCents: pickNumOrNull(item, "costCents"),
          };
        })
        .filter((item) => item.ingredientId !== "")
    : [];
  return {
    productId: pickStr(recipe, "productId") ?? productId,
    items,
    cmvCents: pickNumOrNull(recipe, "cmvCents"),
  };
}

export async function getProductRecipe(
  tenantId: string,
  productId: string,
): Promise<ProductRecipe> {
  const data = await api<unknown>(
    `${base(tenantId)}/products/${productId}/recipe`,
  );
  return normalizeRecipe(data, productId);
}

export async function updateProductRecipe(
  tenantId: string,
  productId: string,
  items: { ingredientId: string; quantity: number }[],
): Promise<ProductRecipe> {
  const data = await api<unknown>(
    `${base(tenantId)}/products/${productId}/recipe`,
    { method: "PUT", body: { items } },
  );
  return normalizeRecipe(data, productId);
}

function normalizeMovementType(value: unknown): StockMovementType {
  switch (String(value ?? "").toLowerCase()) {
    case "perda":
      return "loss";
    case "ajuste":
      return "adjustment";
    case "saida":
      return "out";
    default:
      return "in";
  }
}

function normalizeStockMovement(
  raw: unknown,
  ingredientById?: Map<string, Ingredient>,
): StockMovement {
  const item = rec(raw);
  const ingredientId = pickStr(item, "ingredientId");
  const ingredient = ingredientId
    ? ingredientById?.get(ingredientId)
    : undefined;
  return {
    id: String(item.id ?? ""),
    ingredientId,
    ingredientName: ingredient?.name ?? null,
    type: normalizeMovementType(pick(item, "type")),
    quantity: pickNum(item, "quantity"),
    unit: ingredient?.unit ?? null,
    reason: pickStr(item, "reason"),
    totalCostCents: pickNumOrNull(item, "totalCostCents"),
    createdAt: pickStr(item, "createdAt") ?? "",
  };
}

export interface StockMovementInput {
  type: "in" | "adjustment" | "loss";
  /**
   * in/loss: quantidade movimentada. adjustment: saldo contado final
   * (a API recebe o delta com sinal, calculado com currentStock).
   */
  quantity: number;
  reason?: string;
  /** Custo por unidade desta entrada, em centavos (fracionário ok). */
  unitCostCents?: number;
  /** Saldo atual, obrigatório para converter ajuste em delta. */
  currentStock?: number;
}

export async function createStockMovement(
  tenantId: string,
  ingredientId: string,
  input: StockMovementInput,
): Promise<StockMovement> {
  if (input.type === "in") {
    // Entrada recalcula o custo médio ponderado na API.
    const data = await api<unknown>(
      `${base(tenantId)}/ingredients/${ingredientId}/entries`,
      {
        method: "POST",
        body: {
          quantity: input.quantity,
          totalCostCents: Math.round(
            input.quantity * (input.unitCostCents ?? 0),
          ),
          ...(input.reason ? { reason: input.reason } : {}),
        },
      },
    );
    return normalizeStockMovement(unwrapItem<unknown>(data, "movement"));
  }
  const quantity =
    input.type === "adjustment"
      ? Math.round((input.quantity - (input.currentStock ?? 0)) * 1000) /
        1000
      : input.quantity;
  const data = await api<unknown>(
    `${base(tenantId)}/ingredients/${ingredientId}/movements`,
    {
      method: "POST",
      body: {
        type: input.type === "adjustment" ? "ajuste" : "perda",
        quantity,
        reason: input.reason ?? "",
      },
    },
  );
  return normalizeStockMovement(unwrapItem<unknown>(data, "movement"));
}

export async function listStockMovements(
  tenantId: string,
): Promise<StockMovement[]> {
  const [data, ingredients] = await Promise.all([
    api<unknown>(`${base(tenantId)}/stock/movements`),
    listIngredients(tenantId).catch(() => [] as Ingredient[]),
  ]);
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  return unwrapList<unknown>(data, "movements")
    .map((raw) => normalizeStockMovement(raw, byId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getStockCmv(
  tenantId: string,
  range: DashboardRange,
): Promise<StockCmv> {
  const data = await api<unknown>(
    `${base(tenantId)}/stock/cmv?${periodParams(range).toString()}`,
  );
  const root = rec(data);
  const byIngredientRaw = root.byIngredient;
  return {
    range,
    cmvCents: pickNum(root, "cmvCents"),
    lossCents: pickNum(root, "lossCents"),
    revenueCents: pickNumOrNull(root, "grossRevenueCents"),
    cmvPercent: pickNumOrNull(root, "cmvPercentOfSales"),
    byIngredient: Array.isArray(byIngredientRaw)
      ? byIngredientRaw.map((entry) => {
          const item = rec(entry);
          return {
            ingredientId: pickStr(item, "ingredientId"),
            name: pickStr(item, "ingredientName") ?? "Insumo",
            unit: pickStr(item, "unit"),
            quantity: pickNum(item, "quantity"),
            cmvCents: pickNum(item, "cmvCents"),
            lossCents: pickNum(item, "lossCents"),
          };
        })
      : [],
  };
}

// ---- Financeiro ----

function normalizeFinancialEntry(raw: unknown): FinancialEntry {
  const item = rec(raw);
  return {
    id: String(item.id ?? ""),
    type: pickStr(item, "type") === "despesa" ? "expense" : "income",
    category: pickStr(item, "category"),
    description:
      pickStr(item, "description") ||
      pickStr(item, "category") ||
      "Lançamento",
    amountCents: Math.abs(pickNum(item, "amountCents")),
    dueDate: pickStr(item, "dueDate"),
    paidAt: pickStr(item, "paidAt"),
    createdAt: pickStr(item, "createdAt"),
  };
}

export interface FinancialEntryInput {
  type: FinancialEntryType;
  category: string | null;
  description: string;
  amountCents: number;
  dueDate: string | null;
  /** YYYY-MM-DD ou ISO; a API guarda só a data. */
  paidAt: string | null;
}

function toApiFinancialEntry(
  input: Partial<FinancialEntryInput>,
  creating: boolean,
): Rec {
  const api: Rec = {};
  if (input.type !== undefined) {
    api.type = input.type === "expense" ? "despesa" : "receita";
  }
  if (input.category !== undefined || creating) {
    // Categoria é obrigatória na API: sem ela, usa a descrição/tipo.
    api.category =
      input.category?.trim() ||
      input.description?.trim() ||
      (input.type === "income" ? "Outras receitas" : "Outras despesas");
  }
  if (input.description !== undefined) api.description = input.description;
  if (input.amountCents !== undefined) {
    api.amountCents = Math.round(input.amountCents);
  }
  if (input.dueDate !== undefined || creating) {
    api.dueDate = (input.dueDate ?? businessToday()).slice(0, 10);
  }
  if (input.paidAt !== undefined) {
    api.paidAt = input.paidAt ? input.paidAt.slice(0, 10) : null;
  }
  return api;
}

export async function listFinancialEntries(
  tenantId: string,
): Promise<FinancialEntry[]> {
  const data = await api<unknown>(`${base(tenantId)}/finance/entries`);
  return unwrapList<unknown>(data, "entries")
    .map(normalizeFinancialEntry)
    .filter((entry) => entry.id !== "")
    .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
}

export async function createFinancialEntry(
  tenantId: string,
  input: FinancialEntryInput,
): Promise<FinancialEntry> {
  const data = await api<unknown>(`${base(tenantId)}/finance/entries`, {
    method: "POST",
    body: toApiFinancialEntry(input, true),
  });
  return normalizeFinancialEntry(unwrapItem<unknown>(data, "entry"));
}

export async function updateFinancialEntry(
  tenantId: string,
  id: string,
  input: Partial<FinancialEntryInput>,
): Promise<FinancialEntry> {
  const data = await api<unknown>(
    `${base(tenantId)}/finance/entries/${id}`,
    { method: "PATCH", body: toApiFinancialEntry(input, false) },
  );
  return normalizeFinancialEntry(unwrapItem<unknown>(data, "entry"));
}

export async function deleteFinancialEntry(
  tenantId: string,
  id: string,
): Promise<void> {
  await api(`${base(tenantId)}/finance/entries/${id}`, {
    method: "DELETE",
  });
}

const SALES_CHANNEL_LABELS: Record<string, string> = {
  salao: "Salão",
  balcao: "Balcão",
  retirada: "Retirada",
  delivery: "Delivery (manual)",
  ifood: "iFood",
  "99food": "99Food",
  whatsapp: "WhatsApp",
  proprio: "Delivery próprio",
};

/**
 * Resumo financeiro montado dos quatro endpoints reais:
 * dre (competência) + cash-flow (caixa) + sales-by-channel + accounts.
 */
export async function getFinancialSummary(
  tenantId: string,
  range: DashboardRange,
): Promise<FinancialSummary> {
  const params = periodParams(range).toString();
  const tz = BUSINESS_TIME_ZONE;
  const [dreData, flowData, channelData, accountsData] = await Promise.all([
    api<unknown>(`${base(tenantId)}/finance/dre?${params}`),
    api<unknown>(`${base(tenantId)}/finance/cash-flow?${params}`),
    api<unknown>(`${base(tenantId)}/finance/sales-by-channel?${params}`),
    api<unknown>(
      `${base(tenantId)}/finance/accounts?tz=${encodeURIComponent(tz)}`,
    ),
  ]);
  const dre = rec(dreData);
  const grossRevenueCents = pickNum(dre, "grossRevenueCents");
  const otherRevenueCents = pickNum(dre, "otherRevenueCents");
  const revenueCents =
    pickNumOrNull(dre, "totalRevenueCents") ??
    grossRevenueCents + otherRevenueCents;
  const cmvCents = pickNum(dre, "cmvCents");
  const lossCents = pickNum(dre, "lossCents");
  const channelFeesCents = pickNum(dre, "channelFeesCents");
  const expensesCents = pickNum(dre, "totalExpensesCents");
  const resultCents =
    pickNumOrNull(dre, "resultCents") ??
    revenueCents - cmvCents - lossCents - channelFeesCents - expensesCents;

  const expensesByCategory = Array.isArray(dre.expensesByCategory)
    ? (dre.expensesByCategory as Rec[]).map((row) => ({
        category: pickStr(row, "category") ?? "Despesa",
        totalCents: pickNum(row, "totalCents"),
      }))
    : [];
  const dreLines: FinancialSummary["dre"] = [
    { label: "Receita de vendas", amountCents: grossRevenueCents, kind: "in" },
    ...(otherRevenueCents !== 0
      ? [
          {
            label: "Outras receitas",
            amountCents: otherRevenueCents,
            kind: "in" as const,
          },
        ]
      : []),
    { label: "CMV (custo da mercadoria)", amountCents: -cmvCents, kind: "out" },
    ...(lossCents !== 0
      ? [{ label: "Perdas de estoque", amountCents: -lossCents, kind: "out" as const }]
      : []),
    ...(channelFeesCents !== 0
      ? [
          {
            label: "Taxas de canal (delivery)",
            amountCents: -channelFeesCents,
            kind: "out" as const,
          },
        ]
      : []),
    ...(expensesByCategory.length > 0
      ? expensesByCategory.map((row) => ({
          label: `Despesa: ${row.category}`,
          amountCents: -row.totalCents,
          kind: "out" as const,
        }))
      : expensesCents !== 0
        ? [
            {
              label: "Despesas operacionais",
              amountCents: -expensesCents,
              kind: "out" as const,
            },
          ]
        : []),
    { label: "Resultado do período", amountCents: resultCents, kind: "total" },
  ];

  const flow = rec(flowData);
  const cashFlow = Array.isArray(flow.days)
    ? (flow.days as Rec[]).map((day) => ({
        bucket: pickStr(day, "date") ?? "",
        incomeCents: pickNum(day, "inflowCents"),
        expenseCents: pickNum(day, "outflowCents"),
        netCents: pickNum(day, "balanceCents"),
      }))
    : [];

  const channelsRoot = rec(channelData);
  const salesByChannel = Array.isArray(channelsRoot.channels)
    ? (channelsRoot.channels as Rec[]).map((row) => {
        const channel = pickStr(row, "channel") ?? "delivery";
        return {
          channelType: channel as FinancialSummary["salesByChannel"][number]["channelType"],
          label: SALES_CHANNEL_LABELS[channel] ?? channel,
          orders: pickNum(row, "orders"),
          totalCents: pickNum(row, "grossCents"),
          feePercent: pickNumOrNull(row, "feePercent"),
          feeCents: pickNum(row, "estimatedFeeCents"),
        };
      })
    : [];

  const accounts = rec(accountsData);
  const upcoming = [
    ...unwrapList<unknown>(rec(accounts.payable).entries, "entries"),
    ...unwrapList<unknown>(rec(accounts.receivable).entries, "entries"),
  ]
    .map(normalizeFinancialEntry)
    .filter((entry) => entry.id !== "" && !entry.paidAt)
    .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));

  return {
    range,
    revenueCents,
    cmvCents,
    expensesCents,
    channelFeesCents,
    resultCents,
    dre: dreLines,
    cashFlow,
    salesByChannel,
    upcoming,
  };
}

/** Baixa o CSV do período (download no navegador). */
export async function downloadFinancialCsv(
  tenantId: string,
  range: DashboardRange,
): Promise<void> {
  const csv = await apiText(
    `${base(tenantId)}/finance/export.csv?${periodParams(range).toString()}`,
  );
  // A API já manda BOM p/ Excel pt-BR; não duplica.
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `olho-certo-financeiro-${range}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- Reservas e fila de espera (0017) ----

export async function getReservationConfig(
  tenantId: string,
): Promise<ReservationConfig> {
  const data = await api<{ config: ReservationConfig }>(
    `${base(tenantId)}/reservations/config`);
  return data.config;
}

export async function updateReservationConfig(
  tenantId: string, patch: ReservationConfigPatch,
): Promise<ReservationConfig> {
  const data = await api<{ config: ReservationConfig }>(
    `${base(tenantId)}/reservations/config`,
    { method: "PUT", body: patch });
  return data.config;
}

export async function getReservationPublicTokenState(
  tenantId: string,
): Promise<{ exists: boolean }> {
  return api(`${base(tenantId)}/reservations/public-token`);
}

/** Gira o link público; o token em claro só vem nesta resposta. */
export async function rotateReservationPublicToken(
  tenantId: string,
): Promise<{ token: string; path: string; exists: boolean }> {
  return api(`${base(tenantId)}/reservations/public-token`, {
    method: "POST", body: {},
  });
}

export interface ReservationListResult {
  date: string | null;
  from: string;
  to: string;
  timezone: string;
  reservations: Reservation[];
}

export async function listReservations(
  tenantId: string,
  opts: { date?: string; from?: string; to?: string;
          status?: ReservationStatus | "all" } = {},
): Promise<ReservationListResult> {
  const params = new URLSearchParams();
  if (opts.date) params.set("date", opts.date);
  if (opts.from) params.set("from", opts.from);
  if (opts.to) params.set("to", opts.to);
  if (opts.status) params.set("status", opts.status);
  const query = params.toString();
  return api(
    `${base(tenantId)}/reservations${query ? `?${query}` : ""}`);
}

export interface ReservationInput {
  name: string;
  phone: string;
  partySize: number;
  reservedAt: string;
  notes?: string;
  tableId?: string | null;
  status?: "pendente" | "confirmada";
  overrideCapacity?: boolean;
}

export async function createReservation(
  tenantId: string, input: ReservationInput,
): Promise<{ reservation: Reservation; trackingToken: string }> {
  return api(`${base(tenantId)}/reservations`, {
    method: "POST", body: input,
  });
}

export async function getReservationDetail(
  tenantId: string, id: string,
): Promise<{ reservation: Reservation;
             notifications: GuestNotification[] }> {
  return api(`${base(tenantId)}/reservations/${id}`);
}

export async function updateReservation(
  tenantId: string, id: string,
  patch: Partial<ReservationInput>,
): Promise<Reservation> {
  const data = await api<{ reservation: Reservation }>(
    `${base(tenantId)}/reservations/${id}`,
    { method: "PATCH", body: patch });
  return data.reservation;
}

export type ReservationAction = "confirm" | "no-show" | "cancel";

export async function reservationAction(
  tenantId: string, id: string, action: ReservationAction,
  body: { reason?: string; force?: boolean } = {},
): Promise<Reservation> {
  const data = await api<{ reservation: Reservation }>(
    `${base(tenantId)}/reservations/${id}/${action}`,
    { method: "POST", body });
  return data.reservation;
}

export async function seatReservation(
  tenantId: string, id: string, tableId?: string,
): Promise<{ reservation: Reservation; order: OrderDetail }> {
  return api(`${base(tenantId)}/reservations/${id}/seat`, {
    method: "POST", body: tableId ? { tableId } : {},
  });
}

export async function getWaitlistBoard(
  tenantId: string, includeFinished = false,
): Promise<WaitlistBoard> {
  return api(
    `${base(tenantId)}/waitlist` +
    (includeFinished ? "?includeFinished=true" : ""));
}

export interface WaitlistInput {
  name: string;
  phone?: string | null;
  partySize: number;
  notes?: string;
}

export async function createWaitlistEntry(
  tenantId: string, input: WaitlistInput,
): Promise<{ entry: WaitlistEntry; trackingToken: string }> {
  return api(`${base(tenantId)}/waitlist`, {
    method: "POST", body: input,
  });
}

export async function updateWaitlistEntry(
  tenantId: string, id: string, patch: Partial<WaitlistInput>,
): Promise<WaitlistEntry> {
  const data = await api<{ entry: WaitlistEntry }>(
    `${base(tenantId)}/waitlist/${id}`,
    { method: "PATCH", body: patch });
  return data.entry;
}

export async function callNextWaitlist(
  tenantId: string, tableId?: string,
): Promise<{ entry: WaitlistEntry; tableId: string | null }> {
  return api(`${base(tenantId)}/waitlist/call-next`, {
    method: "POST", body: tableId ? { tableId } : {},
  });
}

export type WaitlistAction = "call" | "requeue" | "cancel";

export async function waitlistAction(
  tenantId: string, id: string, action: WaitlistAction,
): Promise<WaitlistEntry> {
  const data = await api<{ entry: WaitlistEntry }>(
    `${base(tenantId)}/waitlist/${id}/${action}`,
    { method: "POST", body: {} });
  return data.entry;
}

export async function seatWaitlistEntry(
  tenantId: string, id: string, tableId: string,
): Promise<{ entry: WaitlistEntry; order: OrderDetail }> {
  return api(`${base(tenantId)}/waitlist/${id}/seat`, {
    method: "POST", body: { tableId },
  });
}

// ---- Público: reserva + fila da porta (sem login) ----

const publicReservationsBase = (token: string) =>
  `/public/reservations/${encodeURIComponent(token)}`;

export async function getPublicReservationsInfo(
  token: string,
): Promise<PublicReservationsInfo> {
  return api(publicReservationsBase(token), { auth: false });
}

export async function getPublicAvailability(
  token: string, date: string, partySize: number,
): Promise<{ date: string; timezone: string;
             reservationsEnabled: boolean; withinAdvance: boolean;
             slots: AvailabilitySlot[] }> {
  const params = new URLSearchParams({
    date, partySize: String(partySize),
  });
  return api(
    `${publicReservationsBase(token)}/availability?${params}`,
    { auth: false });
}

export async function submitPublicReservation(
  token: string,
  input: { name: string; phone: string; partySize: number;
           reservedAt: string; notes?: string },
): Promise<{ reservation: Reservation; trackingToken: string;
             trackingPath: string }> {
  return api(`${publicReservationsBase(token)}/reservations`, {
    method: "POST", body: input, auth: false,
  });
}

export async function getPublicReservationTracking(
  token: string, trackingToken: string,
): Promise<{ tenant: { name: string };
             settings: PublicReservationsInfo["settings"];
             reservation: Reservation; toleranceMinutes: number;
             timezone: string }> {
  return api(
    `${publicReservationsBase(token)}/reservations/` +
    encodeURIComponent(trackingToken),
    { auth: false });
}

export async function cancelPublicReservation(
  token: string, trackingToken: string,
): Promise<{ reservation: Reservation }> {
  return api(
    `${publicReservationsBase(token)}/reservations/` +
    `${encodeURIComponent(trackingToken)}/cancel`,
    { method: "POST", body: {}, auth: false });
}

export async function submitPublicWaitlist(
  token: string,
  input: { name: string; phone: string; partySize: number;
           notes?: string },
): Promise<{ entry: WaitlistEntry; trackingToken: string;
             trackingPath: string }> {
  return api(`${publicReservationsBase(token)}/waitlist`, {
    method: "POST", body: input, auth: false,
  });
}

export async function getPublicWaitlistTracking(
  token: string, trackingToken: string,
): Promise<{ tenant: { name: string };
             settings: PublicReservationsInfo["settings"];
             entry: WaitlistEntry;
             waitlist: PublicReservationsInfo["waitlist"] }> {
  return api(
    `${publicReservationsBase(token)}/waitlist/` +
    encodeURIComponent(trackingToken),
    { auth: false });
}

export async function cancelPublicWaitlist(
  token: string, trackingToken: string,
): Promise<{ entry: WaitlistEntry }> {
  return api(
    `${publicReservationsBase(token)}/waitlist/` +
    `${encodeURIComponent(trackingToken)}/cancel`,
    { method: "POST", body: {}, auth: false });
}

// ---- Fidelidade e cupons (0018) ----
// Gestão (config/cupons/clientes/sumidos/link): dono/gerente.
// Aplicar na comanda: dono/gerente/caixa/garçom. Cozinha: 403.
// Saldo público só com telefone + código de acesso.

export async function getLoyaltyConfig(
  tenantId: string,
): Promise<LoyaltyConfig> {
  const data = await api<{ config: LoyaltyConfig }>(
    `${base(tenantId)}/loyalty/config`);
  return data.config;
}
export async function updateLoyaltyConfig(
  tenantId: string, patch: LoyaltyConfigPatch,
): Promise<LoyaltyConfig> {
  const data = await api<{ config: LoyaltyConfig }>(
    `${base(tenantId)}/loyalty/config`,
    { method: "PUT", body: patch });
  return data.config;
}
export async function getLoyaltyPublicTokenState(
  tenantId: string,
): Promise<{ exists: boolean }> {
  return api(`${base(tenantId)}/loyalty/public-token`);
}
export async function rotateLoyaltyPublicToken(
  tenantId: string,
): Promise<{ token: string; path: string; exists: boolean }> {
  return api(`${base(tenantId)}/loyalty/public-token`,
    { method: "POST", body: {} });
}

export async function listCoupons(
  tenantId: string,
): Promise<Coupon[]> {
  const data = await api<{ coupons: Coupon[] }>(
    `${base(tenantId)}/loyalty/coupons`);
  return data.coupons;
}
export async function createCoupon(
  tenantId: string, input: CouponInput,
): Promise<Coupon> {
  const data = await api<{ coupon: Coupon }>(
    `${base(tenantId)}/loyalty/coupons`,
    { method: "POST", body: input });
  return data.coupon;
}
export async function updateCoupon(
  tenantId: string, id: string, patch: Partial<CouponInput>,
): Promise<Coupon> {
  const data = await api<{ coupon: Coupon }>(
    `${base(tenantId)}/loyalty/coupons/${id}`,
    { method: "PATCH", body: patch });
  return data.coupon;
}
export async function deleteCoupon(
  tenantId: string, id: string,
): Promise<void> {
  await api(`${base(tenantId)}/loyalty/coupons/${id}`,
    { method: "DELETE" });
}

export async function listLoyaltyAccounts(
  tenantId: string, q?: string,
): Promise<LoyaltyAccount[]> {
  const query = q?.trim()
    ? `?q=${encodeURIComponent(q.trim())}` : "";
  const data = await api<{ accounts: LoyaltyAccount[] }>(
    `${base(tenantId)}/loyalty/accounts${query}`);
  return data.accounts;
}
export async function createLoyaltyAccount(
  tenantId: string,
  input: { phone: string; name?: string | null;
           birthday?: string | null },
): Promise<{ account: LoyaltyAccount; accessCode: string }> {
  return api(`${base(tenantId)}/loyalty/accounts`,
    { method: "POST", body: input });
}
export async function getLoyaltyAccount(
  tenantId: string, id: string,
): Promise<{ account: LoyaltyAccount;
             movements: LoyaltyMovement[] }> {
  return api(`${base(tenantId)}/loyalty/accounts/${id}`);
}
export async function updateLoyaltyAccount(
  tenantId: string, id: string,
  patch: { name?: string | null; birthday?: string | null },
): Promise<LoyaltyAccount> {
  const data = await api<{ account: LoyaltyAccount }>(
    `${base(tenantId)}/loyalty/accounts/${id}`,
    { method: "PATCH", body: patch });
  return data.account;
}
export async function adjustLoyaltyPoints(
  tenantId: string, id: string,
  input: { points: number; reason: string },
): Promise<{ account: LoyaltyAccount;
             movement: LoyaltyMovement }> {
  return api(`${base(tenantId)}/loyalty/accounts/${id}/adjust`,
    { method: "POST", body: input });
}
export async function resetLoyaltyAccessCode(
  tenantId: string, id: string,
): Promise<{ account: LoyaltyAccount; accessCode: string }> {
  return api(
    `${base(tenantId)}/loyalty/accounts/${id}/access-code`,
    { method: "POST", body: {} });
}
export async function listLapsedLoyaltyAccounts(
  tenantId: string, days: number,
): Promise<{ days: number; accounts: LoyaltyAccount[] }> {
  return api(`${base(tenantId)}/loyalty/lapsed?days=${days}`);
}
export async function createReturnCoupon(
  tenantId: string, accountId: string,
  input: { discountType?: "percent" | "fixed";
           discountValue?: number; minOrderCents?: number;
           validDays?: number } = {},
): Promise<{ coupon: Coupon; message: string }> {
  return api(
    `${base(tenantId)}/loyalty/accounts/${accountId}/return-coupon`,
    { method: "POST", body: input });
}

/** Confere cupom/pontos sem gravar (equipe). */
export async function previewBenefits(
  tenantId: string,
  input: BenefitInput & { orderId?: string;
    subtotalCents?: number;
    channel?: "salao" | "qr" | "delivery" },
): Promise<BenefitPreview> {
  return api(`${base(tenantId)}/loyalty/preview`,
    { method: "POST", body: input });
}
export async function applyOrderBenefits(
  tenantId: string, orderId: string, input: BenefitInput,
): Promise<OrderDetail> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/benefits`,
    { method: "POST", body: input });
  const detail = normalizeOrderDetail(
    unwrapItem<OrderDetail>(data, "order"));
  refreshOrderCaches(tenantId, orderId);
  return detail;
}
export async function removeOrderBenefits(
  tenantId: string, orderId: string,
): Promise<OrderDetail> {
  const data = await api<unknown>(
    `${base(tenantId)}/orders/${orderId}/benefits`,
    { method: "DELETE" });
  const detail = normalizeOrderDetail(
    unwrapItem<OrderDetail>(data, "order"));
  refreshOrderCaches(tenantId, orderId);
  return detail;
}
export async function identifyOrderCustomer(
  tenantId: string, orderId: string,
  input: { phone: string; name?: string | null;
           birthday?: string | null },
): Promise<{ order: OrderDetail; accessCode: string | null;
             created: boolean }> {
  const data = await api<{ order: OrderDetail;
    accessCode: string | null; created: boolean }>(
    `${base(tenantId)}/orders/${orderId}/identify`,
    { method: "POST", body: input });
  refreshOrderCaches(tenantId, orderId);
  return { order: normalizeOrderDetail(data.order),
           accessCode: data.accessCode, created: data.created };
}

// Público: cardápio QR (identificar/conferir/aplicar/remover).
export async function identifyPublicMenuCustomer(
  token: string, participantToken: string,
  input: { phone: string; name?: string | null;
           birthday?: string | null;
           loyaltyCode?: string | null },
): Promise<{ identified: boolean; phoneMasked: string;
             pointsBalance: number | null;
             loyalty: LoyaltyRules; session: PublicSession }> {
  return api(
    `/public/menu/${encodeURIComponent(token)}/loyalty/identify`,
    { method: "POST", body: input, auth: false,
      headers: participantHeaders(participantToken) });
}
export async function previewPublicMenuBenefits(
  token: string, participantToken: string,
  input: BenefitInput & { loyaltyCode?: string | null },
): Promise<BenefitPreview> {
  return api(
    `/public/menu/${encodeURIComponent(token)}/loyalty/preview`,
    { method: "POST", body: input, auth: false,
      headers: participantHeaders(participantToken) });
}
export async function applyPublicMenuBenefits(
  token: string, participantToken: string,
  input: BenefitInput & { loyaltyCode?: string | null },
): Promise<{ session: PublicSession }> {
  return api(
    `/public/menu/${encodeURIComponent(token)}/loyalty/apply`,
    { method: "POST", body: input, auth: false,
      headers: participantHeaders(participantToken) });
}
export async function removePublicMenuBenefits(
  token: string, participantToken: string,
): Promise<{ session: PublicSession }> {
  return api(
    `/public/menu/${encodeURIComponent(token)}/loyalty/apply`,
    { method: "DELETE", auth: false,
      headers: participantHeaders(participantToken) });
}

// Público: delivery (conferir antes de enviar).
export async function previewPublicDeliveryBenefits(
  token: string,
  input: BenefitInput & { loyaltyCode?: string | null;
    items: Array<{ productId: string; quantity: number;
                   selection?: ItemSelectionType }> },
): Promise<BenefitPreview & { subtotalCents: number;
                              discountCents: number }> {
  return api(
    `/public/delivery/${encodeURIComponent(token)}/loyalty/preview`,
    { method: "POST", body: input, auth: false });
}

// Público: link de saldo (/fidelidade/:token), telefone + código.
export async function getPublicLoyaltyInfo(
  token: string,
): Promise<PublicLoyaltyInfo> {
  return api(`/public/loyalty/${encodeURIComponent(token)}`,
    { auth: false });
}
export async function getPublicLoyaltyBalance(
  token: string, phone: string, code: string,
): Promise<PublicLoyaltyBalance> {
  return api(
    `/public/loyalty/${encodeURIComponent(token)}/balance`,
    { method: "POST", body: { phone, code }, auth: false });
}

// ---- Relatórios do dono + pacote do contador (0019) ----

export type ReportCsvKind =
  | "comparativo" | "abc" | "heatmap" | "garcons"
  | "cancelamentos-descontos" | "mesas" | "margem" | "canais";

const reportParams = (from: string, to: string) =>
  new URLSearchParams({ from, to, tz: BUSINESS_TIME_ZONE });

/** Relatórios do período com comparativo (só dono/gerente). */
export async function getOwnerReports(
  tenantId: string, from: string, to: string,
): Promise<OwnerReports> {
  return api<OwnerReports>(
    `${base(tenantId)}/reports?${reportParams(from, to).toString()}`);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Baixa o CSV de um relatório (servidor neutraliza fórmula). */
export async function downloadReportCsv(
  tenantId: string, kind: ReportCsvKind, from: string, to: string,
): Promise<void> {
  const csv = await apiText(
    `${base(tenantId)}/reports/${kind}.csv?` +
    reportParams(from, to).toString());
  downloadBlob(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    `olho-certo-relatorio-${kind}-${from}-a-${to}.csv`);
}

/** Baixa o ZIP mensal do contador (CSVs + README; fiscal simulado). */
export async function downloadAccountantPackage(
  tenantId: string, month: string,
): Promise<void> {
  const params = new URLSearchParams({
    month, tz: BUSINESS_TIME_ZONE,
  });
  const blob = await apiBlob(
    `${base(tenantId)}/reports/accountant-package.zip?` +
    params.toString());
  downloadBlob(blob, `olho-certo-pacote-contador-${month}.zip`);
}
