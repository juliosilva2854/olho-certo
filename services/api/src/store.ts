export type Role = "owner" | "manager" | "cashier" | "waiter" | "kitchen";
export const ROLES: Role[] = ["owner", "manager", "cashier", "waiter", "kitchen"];

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: Date;
}
export interface Tenant {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
}
export interface Membership {
  tenantId: string;
  userId: string;
  role: Role;
  createdAt: Date;
}
export interface MemberView {
  user: { id: string; email: string; name: string };
  role: Role;
  createdAt: Date;
}
export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  createdAt: Date;
}

// ---- Catálogo e salão (fase 2) ----

export type Station = "kitchen" | "bar" | "counter" | "none";
export const STATIONS: Station[] = ["kitchen", "bar", "counter", "none"];

export type TableShape = "square" | "round" | "rectangle" | "counter";
export const TABLE_SHAPES: TableShape[] = [
  "square", "round", "rectangle", "counter",
];

export type TableStatus =
  | "free" | "occupied" | "waiting_service" | "waiting_order"
  | "bill_requested" | "reserved" | "cleaning";
export const TABLE_STATUSES: TableStatus[] = [
  "free", "occupied", "waiting_service", "waiting_order",
  "bill_requested", "reserved", "cleaning",
];

export interface Category {
  id: string;
  tenantId: string;
  name: string;
  sortOrder: number;
  active: boolean;
  productCount: number;
  createdAt: Date;
  updatedAt: Date;
}
export interface CategoryInput {
  name: string;
  sortOrder: number;
  active: boolean;
}
export type CategoryPatch = Partial<CategoryInput>;

export interface Product {
  id: string;
  tenantId: string;
  categoryId: string | null;
  name: string;
  description: string;
  priceCents: number;
  station: Station;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export interface ProductInput {
  categoryId: string | null;
  name: string;
  description: string;
  priceCents: number;
  station: Station;
  active: boolean;
}
export type ProductPatch = Partial<ProductInput>;
export interface ProductFilters {
  categoryId?: string;
  active?: boolean;
  q?: string;
}

export interface Area {
  id: string;
  tenantId: string;
  name: string;
  sortOrder: number;
  tableCount: number;
  createdAt: Date;
  updatedAt: Date;
}
export interface AreaInput {
  name: string;
  sortOrder: number;
}
export type AreaPatch = Partial<AreaInput>;

export interface DiningTable {
  id: string;
  tenantId: string;
  areaId: string | null;
  label: string;
  seats: number;
  shape: TableShape;
  posX: number;
  posY: number;
  status: TableStatus;
  active: boolean;
  /** Hash do token QR (interno; nunca exposto na API de mesas). */
  qrTokenHash?: string | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface TableInput {
  areaId: string | null;
  label: string;
  seats: number;
  shape: TableShape;
  posX: number;
  posY: number;
  status: TableStatus;
  active: boolean;
}
export type TablePatch = Partial<TableInput>;
export interface TableFilters {
  areaId?: string;
}


// ---- Pedidos/PDV/KDS/caixa (fase 3) ----

export type OrderType = "table" | "counter" | "takeout" | "delivery";
export const ORDER_TYPES: OrderType[] = [
  "table", "counter", "takeout", "delivery",
];
export type OrderStatus = "open" | "closed" | "cancelled";
export const ORDER_STATUSES: OrderStatus[] = ["open", "closed", "cancelled"];

export type ItemStatus =
  | "pending" | "preparing" | "ready" | "delivered" | "cancelled";
export const ITEM_STATUSES: ItemStatus[] = [
  "pending", "preparing", "ready", "delivered", "cancelled",
];
export type ItemSource = "staff" | "qr";

export type PaymentMethod = "cash" | "pix" | "card" | "other";
export const PAYMENT_METHODS: PaymentMethod[] = [
  "cash", "pix", "card", "other",
];

export interface Order {
  id: string;
  tenantId: string;
  type: OrderType;
  status: OrderStatus;
  tableId: string | null;
  customerName: string | null;
  waiterId: string | null;
  cashSessionId: string | null;
  billRequestedAt: Date | null;
  discountCents: number;
  discountPercent: number | null;
  serviceFeePercent: number;
  serviceFeeCents: number;
  /** Gravados no fechamento; em comanda aberta valem 0 (calcular dos itens). */
  subtotalCents: number;
  totalCents: number;
  splitCount: number;
  changeCents: number;
  cancelReason: string | null;
  openedAt: Date;
  closedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItem {
  id: string;
  tenantId: string;
  orderId: string;
  productId: string | null;
  productName: string;
  unitPriceCents: number;
  quantity: number;
  note: string;
  station: Station;
  status: ItemStatus;
  source: ItemSource;
  createdAt: Date;
  startedAt: Date | null;
  readyAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  updatedAt: Date;
}

export interface Payment {
  id: string;
  tenantId: string;
  orderId: string;
  method: PaymentMethod;
  amountCents: number;
  createdAt: Date;
}

/** Comanda + agregados dos itens não cancelados (resumo/detalhe). */
export interface OrderView {
  order: Order;
  tableLabel: string | null;
  /** Soma das quantidades dos itens não cancelados. */
  itemCount: number;
  /** Soma quantity*unitPriceCents dos itens não cancelados. */
  itemsSubtotalCents: number;
}
export interface OrderDetailView extends OrderView {
  items: OrderItem[];
  payments: Payment[];
}

export interface OrderItemInput {
  productId: string;
  productName: string;
  unitPriceCents: number;
  quantity: number;
  note: string;
  station: Station;
  source: ItemSource;
}

export interface KdsItemView {
  item: OrderItem;
  tableLabel: string | null;
  orderType: OrderType;
}

export type CashSessionStatus = "open" | "closed";
export interface CashSession {
  id: string;
  tenantId: string;
  status: CashSessionStatus;
  openingFloatCents: number;
  countedCents: number | null;
  openedBy: string | null;
  closedBy: string | null;
  openedAt: Date;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CashMovementKind = "withdrawal" | "supply";
export interface CashMovement {
  id: string;
  tenantId: string;
  sessionId: string;
  kind: CashMovementKind;
  amountCents: number;
  note: string;
  createdBy: string | null;
  createdAt: Date;
}

export interface CashSummary {
  openingFloatCents: number;
  /**
   * Vendas por método das comandas fechadas na sessão. `cash` é líquido
   * de troco (pagamentos em dinheiro menos o troco devolvido), para
   * expectedCashCents = fundo + cash - sangrias + suprimentos fechar.
   */
  salesByMethod: Record<PaymentMethod, number>;
  salesTotalCents: number;
  withdrawalsCents: number;
  suppliesCents: number;
  expectedCashCents: number;
  countedCents: number | null;
  differenceCents: number | null;
  ordersClosedCount: number;
}

export const OPEN_ORDER_ON_TABLE_MSG =
  "Mesa já possui comanda aberta";
export const ORDER_NOT_OPEN_MSG = "Comanda não está aberta";
export const CASH_ALREADY_OPEN_MSG = "Já existe uma sessão de caixa aberta";
export const CASH_NOT_OPEN_MSG = "Nenhuma sessão de caixa aberta";

/** Mensagens de conflito compartilhadas pelos dois stores (409). */
export const DUPLICATE_CATEGORY_MSG =
  "Já existe uma categoria com este nome neste estabelecimento";
export const DUPLICATE_AREA_MSG =
  "Já existe uma área com este nome neste estabelecimento";
export const DUPLICATE_TABLE_MSG =
  "Já existe uma mesa com esta identificação neste estabelecimento";
export const CATEGORY_HAS_PRODUCTS_MSG =
  "Categoria possui produtos; desative a categoria ou mova/exclua os " +
  "produtos antes de excluí-la";
export const AREA_HAS_TABLES_MSG =
  "Área possui mesas; mova/exclua as mesas antes de excluir a área";

/**
 * Camada de persistência. Produção: PgStore (DATABASE_URL).
 * Testes e experimento local: MemoryStore, mesma interface.
 * Operações compostas (criar conta, criar tenant) são atômicas aqui dentro:
 * no Postgres rodam em transação; na memória, de uma vez.
 */
export interface Store {
  ping(): Promise<boolean>;
  createAccount(input: {
    tenantName: string;
    tenantSlug: string;
    email: string;
    name: string;
    passwordHash: string;
  }): Promise<{ user: User; tenant: Tenant; membership: Membership }>;
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  listTenantsForUser(
    userId: string,
  ): Promise<Array<{ tenant: Tenant; role: Role }>>;
  createTenantForUser(
    userId: string,
    name: string,
    slug: string,
  ): Promise<{ tenant: Tenant; membership: Membership }>;
  getMembership(tenantId: string, userId: string): Promise<Membership | null>;
  listMembers(tenantId: string): Promise<MemberView[]>;
  addMemberByEmail(
    tenantId: string,
    email: string,
    role: Role,
  ): Promise<MemberView | null>; // null = e-mail sem conta
  updateMemberRole(
    tenantId: string,
    userId: string,
    role: Role,
  ): Promise<boolean>;
  removeMember(tenantId: string, userId: string): Promise<boolean>;
  countOwners(tenantId: string): Promise<number>;
  createRefreshToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<RefreshTokenRecord>;
  findRefreshTokenByHash(hash: string): Promise<RefreshTokenRecord | null>;
  revokeRefreshToken(id: string, replacedById?: string): Promise<void>;
  revokeAllRefreshTokens(userId: string): Promise<void>;
  audit(
    tenantId: string | null,
    userId: string | null,
    action: string,
    metadata?: Record<string, unknown>,
  ): Promise<void>;

  // Catálogo e salão (fase 2). Tudo tenant-scoped: id de outro tenant
  // equivale a inexistente (null/false). Nome de categoria/área e label
  // de mesa são únicos por tenant, case-insensitive (409 em duplicidade).
  listCategories(tenantId: string): Promise<Category[]>;
  getCategory(tenantId: string, id: string): Promise<Category | null>;
  createCategory(tenantId: string, input: CategoryInput): Promise<Category>;
  updateCategory(
    tenantId: string, id: string, patch: CategoryPatch,
  ): Promise<Category | null>;
  /** false = não existe; 409 se a categoria tiver produtos. */
  deleteCategory(tenantId: string, id: string): Promise<boolean>;

  listProducts(tenantId: string, filters: ProductFilters): Promise<Product[]>;
  createProduct(tenantId: string, input: ProductInput): Promise<Product>;
  updateProduct(
    tenantId: string, id: string, patch: ProductPatch,
  ): Promise<Product | null>;
  deleteProduct(tenantId: string, id: string): Promise<boolean>;

  listAreas(tenantId: string): Promise<Area[]>;
  getArea(tenantId: string, id: string): Promise<Area | null>;
  createArea(tenantId: string, input: AreaInput): Promise<Area>;
  updateArea(
    tenantId: string, id: string, patch: AreaPatch,
  ): Promise<Area | null>;
  /** false = não existe; 409 se a área tiver mesas. */
  deleteArea(tenantId: string, id: string): Promise<boolean>;

  listTables(tenantId: string, filters: TableFilters): Promise<DiningTable[]>;
  createTable(tenantId: string, input: TableInput): Promise<DiningTable>;
  updateTable(
    tenantId: string, id: string, patch: TablePatch,
  ): Promise<DiningTable | null>;
  deleteTable(tenantId: string, id: string): Promise<boolean>;

  // Pedidos/PDV/KDS/caixa (fase 3). Operações compostas são atômicas
  // aqui dentro (transação no Postgres): abrir comanda marca a mesa
  // ocupada, fechar grava pagamentos e libera a mesa, etc. Conflitos de
  // regra de negócio sobem como ApiError 409 com details quando úteis.
  getTenant(tenantId: string): Promise<Tenant | null>;
  getProduct(tenantId: string, id: string): Promise<Product | null>;
  getTable(tenantId: string, id: string): Promise<DiningTable | null>;
  /** Atualiza só o status da mesa (salão/alertas). null = não existe. */
  setTableStatus(
    tenantId: string, id: string, status: TableStatus,
  ): Promise<DiningTable | null>;

  /** 409 (details {orderId}) se a mesa já tiver comanda aberta. */
  createOrder(tenantId: string, input: {
    type: OrderType;
    tableId: string | null;
    customerName: string | null;
    waiterId: string | null;
  }): Promise<OrderDetailView>;
  listOrders(tenantId: string, status: OrderStatus): Promise<OrderView[]>;
  getOrder(tenantId: string, id: string): Promise<OrderDetailView | null>;
  getOpenOrderForTable(
    tenantId: string, tableId: string,
  ): Promise<OrderDetailView | null>;
  /** 409 se a comanda não estiver aberta. Item station "none" nasce delivered. */
  addOrderItem(
    tenantId: string, orderId: string, input: OrderItemInput,
  ): Promise<OrderItem | null>;
  /** null = comanda/item inexistente; 409 se item não estiver pending. */
  cancelOrderItem(
    tenantId: string, orderId: string, itemId: string,
  ): Promise<OrderItem | null>;
  /** 409 se destino tiver comanda aberta (details {orderId}). */
  transferOrder(
    tenantId: string, orderId: string, tableId: string,
  ): Promise<OrderDetailView | null>;
  requestBill(
    tenantId: string, orderId: string,
  ): Promise<OrderDetailView | null>;
  /**
   * Fecha a comanda com valores já calculados pela rota, grava os
   * pagamentos, vincula à sessão de caixa aberta (se houver) e libera
   * a mesa. 409 se não estiver aberta ou houver item não entregue.
   */
  closeOrder(tenantId: string, orderId: string, input: {
    discountCents: number;
    discountPercent: number | null;
    serviceFeePercent: number;
    serviceFeeCents: number;
    subtotalCents: number;
    totalCents: number;
    splitCount: number;
    changeCents: number;
    payments: Array<{ method: PaymentMethod; amountCents: number }>;
  }): Promise<OrderDetailView | null>;
  /** Cancela a comanda, os itens não entregues e libera a mesa. */
  cancelOrder(
    tenantId: string, orderId: string, reason: string | null,
  ): Promise<OrderDetailView | null>;

  listKdsItems(tenantId: string, filters: {
    station?: Station;
    statuses: ItemStatus[];
  }): Promise<KdsItemView[]>;
  /** pending->preparing->ready->delivered; 409 se delivered/cancelled. */
  advanceOrderItem(
    tenantId: string, itemId: string,
  ): Promise<OrderItem | null>;

  getCurrentCashSession(tenantId: string): Promise<CashSession | null>;
  /** 409 (details {sessionId}) se já houver sessão aberta. */
  openCashSession(tenantId: string, input: {
    openingFloatCents: number;
    openedBy: string;
  }): Promise<CashSession>;
  /** 409 se não houver sessão aberta. */
  addCashMovement(tenantId: string, input: {
    kind: CashMovementKind;
    amountCents: number;
    note: string;
    createdBy: string;
  }): Promise<CashMovement>;
  /** 409 se não houver sessão aberta. */
  closeCashSession(tenantId: string, input: {
    countedCents: number | null;
    closedBy: string;
  }): Promise<{ session: CashSession; summary: CashSummary }>;
  cashSummary(
    tenantId: string, session: CashSession,
  ): Promise<CashSummary>;

  /** Grava/substitui o hash do token QR da mesa. null = mesa inexistente. */
  setTableQrTokenHash(
    tenantId: string, tableId: string, hash: string,
  ): Promise<DiningTable | null>;
  /** Resolve o QR público: mesa ativa + tenant pelo hash do token. */
  findTableByQrTokenHash(
    hash: string,
  ): Promise<{ tenant: Tenant; table: DiningTable } | null>;
  /**
   * Pedido público via QR: usa a comanda aberta da mesa ou cria uma
   * (type table, waiter null), lança os itens com source "qr" e marca
   * a mesa ocupada — tudo atômico.
   */
  addQrOrderItems(
    tenantId: string, tableId: string, items: OrderItemInput[],
  ): Promise<{ order: Order; items: OrderItem[] }>;
}
