import { randomUUID } from "node:crypto";
import { conflict } from "./errors.js";
import {
  AREA_HAS_TABLES_MSG, CASH_ALREADY_OPEN_MSG, CASH_NOT_OPEN_MSG,
  CATEGORY_HAS_PRODUCTS_MSG, DUPLICATE_AREA_MSG, DUPLICATE_CATEGORY_MSG,
  DUPLICATE_TABLE_MSG, OPEN_ORDER_ON_TABLE_MSG, ORDER_NOT_OPEN_MSG,
} from "./store.js";
import {
  adminWindows, computeAdminOverview, computeDashboard, dashboardPeriod,
  toAdminTenantSummary, type AdminTenantRaw,
} from "./analytics.js";
import type {
  AdminTenantFilters, AdminTenantPatch, AlertRuleSetting, AlertStatus,
  Area, AreaInput, AreaPatch,
  Camera, CameraInput, CameraPatch, CameraStatus, CameraZone,
  CameraZoneInput, CameraZonePatch, EdgeDevice, OccupancyEvent,
  OccupancySource, TenantAlert, TenantAlertInput, TenantAlertPatch,
  CashMovement, CashMovementKind, CashSession, DashboardRange,
  CashSummary, Category, CategoryInput, CategoryPatch, DiningTable,
  FiscalDocument, FiscalDocumentInput, FiscalDocumentPatch,
  IntegrationInput, IntegrationType, ItemStatus, KdsItemView, MemberInvite,
  MemberView, Membership, Order, OrderDetailView, OrderItem, OrderItemInput,
  PasswordReset, PlatformRole,
  OrderStatus, OrderType, OrderView, Payment, PaymentInput,
  PaymentIntent, PaymentIntentInput, PaymentMethod, PrintJob,
  PrintJobInput, PrintJobStatus, Product, ProductFilters, ProductInput,
  ProductPatch, RefreshTokenRecord, Role, Station, Store, TableFilters,
  TableInput, TablePatch, TableStatus, Tenant, TenantIntegration,
  TenantSettings, TenantSettingsPatch, User, UserPreferences,
  UserPreferencesPatch,
} from "./store.js";

const lower = (s: string) => s.toLowerCase();
const byName = (a: string, b: string) =>
  lower(a) < lower(b) ? -1 : lower(a) > lower(b) ? 1 : 0;
/** updatedAt sempre avança, mesmo em updates no mesmo milissegundo. */
const touch = (prev: Date) => new Date(Math.max(Date.now(), prev.getTime() + 1));
/** Patch parcial: chave undefined = não mexer (null é valor válido). */
const cleanPatch = <T extends object>(patch: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined),
  ) as Partial<T>;

/** Store em memória: testes e experimento local sem banco. */
export class MemoryStore implements Store {
  users = new Map<string, User>();
  tenants = new Map<string, Tenant>();
  memberships: Membership[] = [];
  refreshTokens = new Map<string, RefreshTokenRecord>();
  categories: Category[] = [];
  products: Product[] = [];
  areas: Area[] = [];
  tables: DiningTable[] = [];
  orders: Order[] = [];
  orderItems: OrderItem[] = [];
  payments: Payment[] = [];
  cashSessions: CashSession[] = [];
  cashMovements: CashMovement[] = [];
  integrations: TenantIntegration[] = [];
  paymentIntents: PaymentIntent[] = [];
  fiscalDocuments: FiscalDocument[] = [];
  printJobs: PrintJob[] = [];
  memberInvites: MemberInvite[] = [];
  passwordResets: PasswordReset[] = [];
  tenantSettings = new Map<string, TenantSettings>();
  userPreferences = new Map<string, UserPreferences>();
  cameras: Camera[] = [];
  cameraZones: CameraZone[] = [];
  edgeDevices: EdgeDevice[] = [];
  occupancyEvents: OccupancyEvent[] = [];
  alertRules: Array<AlertRuleSetting & { tenantId: string }> = [];
  alerts: TenantAlert[] = [];
  private occupancySeq = 0;
  auditLog: Array<Record<string, unknown>> = [];

  async ping() { return true; }

  async createAccount(input: {
    tenantName: string; tenantSlug: string; email: string;
    name: string; passwordHash: string;
  }) {
    if ([...this.users.values()].some((u) => u.email === input.email))
      throw conflict("E-mail já cadastrado");
    if ([...this.tenants.values()].some((t) => t.slug === input.tenantSlug))
      throw conflict("Slug de estabelecimento já em uso");
    const now = new Date();
    const user: User = {
      id: randomUUID(), email: input.email, name: input.name,
      passwordHash: input.passwordHash, platformRole: "none",
      createdAt: now,
    };
    const tenant: Tenant = {
      id: randomUUID(), name: input.tenantName, slug: input.tenantSlug,
      status: "active", plan: "trial", trialEndsAt: null,
      createdAt: now, updatedAt: now,
    };
    const membership: Membership = {
      tenantId: tenant.id, userId: user.id, role: "owner", createdAt: now,
    };
    this.users.set(user.id, user);
    this.tenants.set(tenant.id, tenant);
    this.memberships.push(membership);
    return { user, tenant, membership };
  }

  async findUserByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email) ?? null;
  }
  async findUserById(id: string) { return this.users.get(id) ?? null; }

  async listTenantsForUser(userId: string) {
    return this.memberships
      .filter((m) => m.userId === userId)
      .map((m) => ({ tenant: this.tenants.get(m.tenantId)!, role: m.role }))
      .sort((a, b) => a.tenant.name.localeCompare(b.tenant.name));
  }

  async createTenantForUser(userId: string, name: string, slug: string) {
    if ([...this.tenants.values()].some((t) => t.slug === slug))
      throw conflict("Slug de estabelecimento já em uso");
    const now = new Date();
    const tenant: Tenant = {
      id: randomUUID(), name, slug, status: "active", plan: "trial",
      trialEndsAt: null, createdAt: now, updatedAt: now,
    };
    const membership: Membership = {
      tenantId: tenant.id, userId, role: "owner", createdAt: now,
    };
    this.tenants.set(tenant.id, tenant);
    this.memberships.push(membership);
    return { tenant, membership };
  }

  async getMembership(tenantId: string, userId: string) {
    return (
      this.memberships.find(
        (m) => m.tenantId === tenantId && m.userId === userId,
      ) ?? null
    );
  }

  async listMembers(tenantId: string): Promise<MemberView[]> {
    return this.memberships
      .filter((m) => m.tenantId === tenantId)
      .map((m) => {
        const u = this.users.get(m.userId)!;
        return {
          user: { id: u.id, email: u.email, name: u.name },
          role: m.role, createdAt: m.createdAt,
        };
      })
      .sort((a, b) => a.user.name.localeCompare(b.user.name));
  }

  async addMemberByEmail(tenantId: string, email: string, role: Role) {
    const user = await this.findUserByEmail(email);
    if (!user) return null;
    if (await this.getMembership(tenantId, user.id))
      throw conflict("Usuário já é membro deste estabelecimento");
    const membership: Membership = {
      tenantId, userId: user.id, role, createdAt: new Date(),
    };
    this.memberships.push(membership);
    return {
      user: { id: user.id, email: user.email, name: user.name },
      role, createdAt: membership.createdAt,
    };
  }

  async updateMemberRole(tenantId: string, userId: string, role: Role) {
    const m = await this.getMembership(tenantId, userId);
    if (!m) return false;
    m.role = role;
    return true;
  }

  async removeMember(tenantId: string, userId: string) {
    const before = this.memberships.length;
    this.memberships = this.memberships.filter(
      (m) => !(m.tenantId === tenantId && m.userId === userId),
    );
    return this.memberships.length < before;
  }

  async countOwners(tenantId: string) {
    return this.memberships.filter(
      (m) => m.tenantId === tenantId && m.role === "owner",
    ).length;
  }

  async createRefreshToken(userId: string, tokenHash: string, expiresAt: Date) {
    const record: RefreshTokenRecord = {
      id: randomUUID(), userId, tokenHash, expiresAt,
      revokedAt: null, replacedById: null, createdAt: new Date(),
    };
    this.refreshTokens.set(record.id, record);
    return record;
  }

  async findRefreshTokenByHash(hash: string) {
    return (
      [...this.refreshTokens.values()].find((t) => t.tokenHash === hash) ??
      null
    );
  }

  async revokeRefreshToken(id: string, replacedById?: string) {
    const record = this.refreshTokens.get(id);
    if (record && !record.revokedAt) {
      record.revokedAt = new Date();
      record.replacedById = replacedById ?? null;
    }
  }

  async revokeAllRefreshTokens(userId: string) {
    for (const record of this.refreshTokens.values())
      if (record.userId === userId && !record.revokedAt)
        record.revokedAt = new Date();
  }

  // ---- Catálogo e salão (fase 2) ----

  private withProductCount(c: Category): Category {
    return {
      ...c,
      productCount: this.products.filter(
        (p) => p.tenantId === c.tenantId && p.categoryId === c.id,
      ).length,
    };
  }
  private withTableCount(a: Area): Area {
    return {
      ...a,
      tableCount: this.tables.filter(
        (t) => t.tenantId === a.tenantId && t.areaId === a.id,
      ).length,
    };
  }

  async listCategories(tenantId: string) {
    return this.categories
      .filter((c) => c.tenantId === tenantId)
      .sort((a, b) => a.sortOrder - b.sortOrder || byName(a.name, b.name))
      .map((c) => this.withProductCount(c));
  }

  async getCategory(tenantId: string, id: string) {
    const c = this.categories.find(
      (x) => x.tenantId === tenantId && x.id === id,
    );
    return c ? this.withProductCount(c) : null;
  }

  async createCategory(tenantId: string, input: CategoryInput) {
    if (this.categories.some(
      (c) => c.tenantId === tenantId && lower(c.name) === lower(input.name),
    )) throw conflict(DUPLICATE_CATEGORY_MSG);
    const now = new Date();
    const category: Category = {
      id: randomUUID(), tenantId, ...input, productCount: 0,
      createdAt: now, updatedAt: now,
    };
    this.categories.push(category);
    return this.withProductCount(category);
  }

  async updateCategory(tenantId: string, id: string, patch: CategoryPatch) {
    const c = this.categories.find(
      (x) => x.tenantId === tenantId && x.id === id,
    );
    if (!c) return null;
    if (patch.name !== undefined && this.categories.some(
      (x) => x.tenantId === tenantId && x.id !== id &&
        lower(x.name) === lower(patch.name!),
    )) throw conflict(DUPLICATE_CATEGORY_MSG);
    Object.assign(c, cleanPatch(patch), { updatedAt: touch(c.updatedAt) });
    return this.withProductCount(c);
  }

  async deleteCategory(tenantId: string, id: string) {
    const c = this.categories.find(
      (x) => x.tenantId === tenantId && x.id === id,
    );
    if (!c) return false;
    if (this.products.some(
      (p) => p.tenantId === tenantId && p.categoryId === id,
    )) throw conflict(CATEGORY_HAS_PRODUCTS_MSG);
    this.categories = this.categories.filter((x) => x !== c);
    return true;
  }

  async listProducts(tenantId: string, filters: ProductFilters) {
    const q = filters.q ? lower(filters.q) : null;
    return this.products
      .filter((p) => p.tenantId === tenantId)
      .filter((p) =>
        filters.categoryId === undefined || p.categoryId === filters.categoryId)
      .filter((p) =>
        filters.active === undefined || p.active === filters.active)
      .filter((p) => !q ||
        lower(p.name).includes(q) || lower(p.description).includes(q))
      .sort((a, b) => byName(a.name, b.name))
      .map((p) => ({ ...p }));
  }

  async createProduct(tenantId: string, input: ProductInput) {
    const now = new Date();
    const product: Product = {
      id: randomUUID(), tenantId, ...input, createdAt: now, updatedAt: now,
    };
    this.products.push(product);
    return { ...product };
  }

  async updateProduct(tenantId: string, id: string, patch: ProductPatch) {
    const p = this.products.find(
      (x) => x.tenantId === tenantId && x.id === id,
    );
    if (!p) return null;
    Object.assign(p, cleanPatch(patch), { updatedAt: touch(p.updatedAt) });
    return { ...p };
  }

  async deleteProduct(tenantId: string, id: string) {
    const before = this.products.length;
    this.products = this.products.filter(
      (p) => !(p.tenantId === tenantId && p.id === id),
    );
    return this.products.length < before;
  }

  async listAreas(tenantId: string) {
    return this.areas
      .filter((a) => a.tenantId === tenantId)
      .sort((a, b) => a.sortOrder - b.sortOrder || byName(a.name, b.name))
      .map((a) => this.withTableCount(a));
  }

  async getArea(tenantId: string, id: string) {
    const a = this.areas.find((x) => x.tenantId === tenantId && x.id === id);
    return a ? this.withTableCount(a) : null;
  }

  async createArea(tenantId: string, input: AreaInput) {
    if (this.areas.some(
      (a) => a.tenantId === tenantId && lower(a.name) === lower(input.name),
    )) throw conflict(DUPLICATE_AREA_MSG);
    const now = new Date();
    const area: Area = {
      id: randomUUID(), tenantId, ...input, tableCount: 0,
      createdAt: now, updatedAt: now,
    };
    this.areas.push(area);
    return this.withTableCount(area);
  }

  async updateArea(tenantId: string, id: string, patch: AreaPatch) {
    const a = this.areas.find((x) => x.tenantId === tenantId && x.id === id);
    if (!a) return null;
    if (patch.name !== undefined && this.areas.some(
      (x) => x.tenantId === tenantId && x.id !== id &&
        lower(x.name) === lower(patch.name!),
    )) throw conflict(DUPLICATE_AREA_MSG);
    Object.assign(a, cleanPatch(patch), { updatedAt: touch(a.updatedAt) });
    return this.withTableCount(a);
  }

  async deleteArea(tenantId: string, id: string) {
    const a = this.areas.find((x) => x.tenantId === tenantId && x.id === id);
    if (!a) return false;
    if (this.tables.some((t) => t.tenantId === tenantId && t.areaId === id))
      throw conflict(AREA_HAS_TABLES_MSG);
    this.areas = this.areas.filter((x) => x !== a);
    // FK cameras.area_id ON DELETE SET NULL (migration 0008).
    for (const c of this.cameras)
      if (c.tenantId === tenantId && c.areaId === id) c.areaId = null;
    return true;
  }

  async listTables(tenantId: string, filters: TableFilters) {
    return this.tables
      .filter((t) => t.tenantId === tenantId)
      .filter((t) =>
        filters.areaId === undefined || t.areaId === filters.areaId)
      .sort((a, b) => byName(a.label, b.label))
      .map((t) => ({ ...t }));
  }

  async createTable(tenantId: string, input: TableInput) {
    if (this.tables.some(
      (t) => t.tenantId === tenantId && lower(t.label) === lower(input.label),
    )) throw conflict(DUPLICATE_TABLE_MSG);
    const now = new Date();
    const table: DiningTable = {
      id: randomUUID(), tenantId, ...input, createdAt: now, updatedAt: now,
    };
    this.tables.push(table);
    return { ...table };
  }

  async updateTable(tenantId: string, id: string, patch: TablePatch) {
    const t = this.tables.find((x) => x.tenantId === tenantId && x.id === id);
    if (!t) return null;
    if (patch.label !== undefined && this.tables.some(
      (x) => x.tenantId === tenantId && x.id !== id &&
        lower(x.label) === lower(patch.label!),
    )) throw conflict(DUPLICATE_TABLE_MSG);
    Object.assign(t, cleanPatch(patch), { updatedAt: touch(t.updatedAt) });
    return { ...t };
  }

  async deleteTable(tenantId: string, id: string) {
    const before = this.tables.length;
    this.tables = this.tables.filter(
      (t) => !(t.tenantId === tenantId && t.id === id),
    );
    if (this.tables.length >= before) return false;
    // FKs da migration 0008: zonas/ocupação da mesa somem (CASCADE);
    // alertas perdem o vínculo (SET NULL).
    this.cameraZones = this.cameraZones.filter(
      (z) => !(z.tenantId === tenantId && z.tableId === id));
    this.occupancyEvents = this.occupancyEvents.filter(
      (e) => !(e.tenantId === tenantId && e.tableId === id));
    for (const a of this.alerts)
      if (a.tenantId === tenantId && a.tableId === id) a.tableId = null;
    return true;
  }

  // ---- Pedidos/PDV/KDS/caixa (fase 3) ----

  async getTenant(tenantId: string) {
    return this.tenants.get(tenantId) ?? null;
  }
  async getProduct(tenantId: string, id: string) {
    const p = this.products.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return p ? { ...p } : null;
  }
  async getTable(tenantId: string, id: string) {
    const t = this.tables.find((x) => x.tenantId === tenantId && x.id === id);
    return t ? { ...t } : null;
  }
  async setTableStatus(tenantId: string, id: string, status: TableStatus) {
    const t = this.tables.find((x) => x.tenantId === tenantId && x.id === id);
    if (!t) return null;
    t.status = status;
    t.updatedAt = touch(t.updatedAt);
    return { ...t };
  }

  private orderView(order: Order): OrderView {
    const items = this.orderItems.filter(
      (i) => i.tenantId === order.tenantId && i.orderId === order.id &&
        i.status !== "cancelled");
    return {
      order: { ...order },
      tableLabel: order.tableId
        ? this.tables.find((t) => t.tenantId === order.tenantId &&
            t.id === order.tableId)?.label ?? null
        : null,
      itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
      itemsSubtotalCents: items.reduce(
        (sum, i) => sum + i.quantity * i.unitPriceCents, 0),
    };
  }
  private orderDetail(order: Order): OrderDetailView {
    return {
      ...this.orderView(order),
      items: this.orderItems
        .filter((i) => i.tenantId === order.tenantId && i.orderId === order.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((i) => ({ ...i })),
      payments: this.payments
        .filter((x) => x.tenantId === order.tenantId && x.orderId === order.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((x) => ({ ...x })),
    };
  }
  private findOrder(tenantId: string, id: string) {
    return this.orders.find(
      (o) => o.tenantId === tenantId && o.id === id) ?? null;
  }
  private openOrderOnTable(tenantId: string, tableId: string) {
    return this.orders.find((o) => o.tenantId === tenantId &&
      o.tableId === tableId && o.status === "open") ?? null;
  }
  private setTableStatusSync(
    tenantId: string, tableId: string | null, status: TableStatus,
  ) {
    if (!tableId) return;
    const t = this.tables.find(
      (x) => x.tenantId === tenantId && x.id === tableId);
    if (t) { t.status = status; t.updatedAt = touch(t.updatedAt); }
  }
  private newOrder(tenantId: string, input: {
    type: OrderType; tableId: string | null;
    customerName: string | null; waiterId: string | null;
  }): Order {
    const now = new Date();
    const order: Order = {
      id: randomUUID(), tenantId, type: input.type, status: "open",
      tableId: input.tableId, customerName: input.customerName,
      waiterId: input.waiterId, cashSessionId: null, billRequestedAt: null,
      discountCents: 0, discountPercent: null, serviceFeePercent: 0,
      serviceFeeCents: 0, subtotalCents: 0, totalCents: 0, splitCount: 1,
      changeCents: 0, cancelReason: null, openedAt: now, closedAt: null,
      cancelledAt: null, createdAt: now, updatedAt: now,
    };
    this.orders.push(order);
    if (input.tableId)
      this.setTableStatusSync(tenantId, input.tableId, "occupied");
    return order;
  }
  private newItem(
    tenantId: string, orderId: string, input: OrderItemInput,
  ): OrderItem {
    const now = new Date();
    // Praça "none" não passa por preparo: nasce entregue.
    const delivered = input.station === "none";
    const item: OrderItem = {
      id: randomUUID(), tenantId, orderId, productId: input.productId,
      productName: input.productName, unitPriceCents: input.unitPriceCents,
      quantity: input.quantity, note: input.note, station: input.station,
      status: delivered ? "delivered" : "pending", source: input.source,
      ncm: input.ncm, cfop: input.cfop, csosn: input.csosn,
      createdAt: now, startedAt: null, readyAt: null,
      deliveredAt: delivered ? now : null, cancelledAt: null,
      updatedAt: now,
    };
    this.orderItems.push(item);
    return item;
  }

  async createOrder(tenantId: string, input: {
    type: OrderType; tableId: string | null;
    customerName: string | null; waiterId: string | null;
  }) {
    if (input.tableId) {
      const existing = this.openOrderOnTable(tenantId, input.tableId);
      if (existing)
        throw conflict(OPEN_ORDER_ON_TABLE_MSG, { orderId: existing.id });
    }
    return this.orderDetail(this.newOrder(tenantId, input));
  }

  async listOrders(tenantId: string, status: OrderStatus) {
    return this.orders
      .filter((o) => o.tenantId === tenantId && o.status === status)
      .sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime())
      .map((o) => this.orderView(o));
  }

  async getOrder(tenantId: string, id: string) {
    const order = this.findOrder(tenantId, id);
    return order ? this.orderDetail(order) : null;
  }

  async getOpenOrderForTable(tenantId: string, tableId: string) {
    const order = this.openOrderOnTable(tenantId, tableId);
    return order ? this.orderDetail(order) : null;
  }

  async addOrderItem(
    tenantId: string, orderId: string, input: OrderItemInput,
  ) {
    const order = this.findOrder(tenantId, orderId);
    if (!order) return null;
    if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
    const item = this.newItem(tenantId, orderId, input);
    order.updatedAt = touch(order.updatedAt);
    return { ...item };
  }

  async cancelOrderItem(tenantId: string, orderId: string, itemId: string) {
    const order = this.findOrder(tenantId, orderId);
    const item = this.orderItems.find((i) => i.tenantId === tenantId &&
      i.orderId === orderId && i.id === itemId);
    if (!order || !item) return null;
    if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
    if (item.status !== "pending")
      throw conflict("Só item pendente pode ser cancelado");
    const now = new Date();
    item.status = "cancelled";
    item.cancelledAt = now;
    item.updatedAt = touch(item.updatedAt);
    return { ...item };
  }

  async transferOrder(tenantId: string, orderId: string, tableId: string) {
    const order = this.findOrder(tenantId, orderId);
    if (!order) return null;
    if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
    if (order.tableId === tableId) return this.orderDetail(order);
    const existing = this.openOrderOnTable(tenantId, tableId);
    if (existing)
      throw conflict(OPEN_ORDER_ON_TABLE_MSG, { orderId: existing.id });
    const oldTableId = order.tableId;
    order.tableId = tableId;
    order.type = "table";
    order.updatedAt = touch(order.updatedAt);
    this.setTableStatusSync(tenantId, oldTableId, "free");
    this.setTableStatusSync(tenantId, tableId,
      order.billRequestedAt ? "bill_requested" : "occupied");
    return this.orderDetail(order);
  }

  async requestBill(tenantId: string, orderId: string) {
    const order = this.findOrder(tenantId, orderId);
    if (!order) return null;
    if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
    if (!order.billRequestedAt) order.billRequestedAt = new Date();
    order.updatedAt = touch(order.updatedAt);
    this.setTableStatusSync(tenantId, order.tableId, "bill_requested");
    return this.orderDetail(order);
  }

  async closeOrder(tenantId: string, orderId: string, input: {
    discountCents: number; discountPercent: number | null;
    serviceFeePercent: number; serviceFeeCents: number;
    subtotalCents: number; totalCents: number; splitCount: number;
    changeCents: number;
    payments: PaymentInput[];
  }) {
    const order = this.findOrder(tenantId, orderId);
    if (!order) return null;
    if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
    const pending = this.orderItems.filter((i) =>
      i.tenantId === tenantId && i.orderId === orderId &&
      (i.status === "pending" || i.status === "preparing" ||
       i.status === "ready"));
    if (pending.length > 0)
      throw conflict(
        "Há itens não entregues; entregue ou cancele antes de fechar",
        { itemIds: pending.map((i) => i.id) });
    const now = new Date();
    for (const p of input.payments) {
      this.payments.push({
        id: randomUUID(), tenantId, orderId, method: p.method,
        amountCents: p.amountCents, provider: p.provider ?? null,
        externalId: p.externalId ?? null, nsu: p.nsu ?? null,
        authCode: p.authCode ?? null, paymentIntentId: null,
        reversedAt: null, createdAt: now,
      });
    }
    const session = this.cashSessions.find(
      (s) => s.tenantId === tenantId && s.status === "open");
    Object.assign(order, {
      status: "closed" as const, closedAt: now,
      discountCents: input.discountCents,
      discountPercent: input.discountPercent,
      serviceFeePercent: input.serviceFeePercent,
      serviceFeeCents: input.serviceFeeCents,
      subtotalCents: input.subtotalCents, totalCents: input.totalCents,
      splitCount: input.splitCount, changeCents: input.changeCents,
      cashSessionId: session?.id ?? null,
      updatedAt: touch(order.updatedAt),
    });
    this.setTableStatusSync(tenantId, order.tableId, "free");
    return this.orderDetail(order);
  }

  async cancelOrder(tenantId: string, orderId: string, reason: string | null) {
    const order = this.findOrder(tenantId, orderId);
    if (!order) return null;
    if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
    const now = new Date();
    for (const item of this.orderItems) {
      if (item.tenantId === tenantId && item.orderId === orderId &&
          item.status !== "delivered" && item.status !== "cancelled") {
        item.status = "cancelled";
        item.cancelledAt = now;
        item.updatedAt = touch(item.updatedAt);
      }
    }
    order.status = "cancelled";
    order.cancelledAt = now;
    order.cancelReason = reason;
    order.updatedAt = touch(order.updatedAt);
    this.setTableStatusSync(tenantId, order.tableId, "free");
    return this.orderDetail(order);
  }

  async listKdsItems(tenantId: string, filters: {
    station?: Station; statuses: ItemStatus[];
  }): Promise<KdsItemView[]> {
    return this.orderItems
      .filter((i) => i.tenantId === tenantId &&
        filters.statuses.includes(i.status) &&
        (filters.station === undefined || i.station === filters.station))
      .flatMap((item) => {
        const order = this.findOrder(tenantId, item.orderId);
        if (!order || order.status !== "open") return [];
        return [{
          item: { ...item },
          tableLabel: order.tableId
            ? this.tables.find((t) => t.tenantId === tenantId &&
                t.id === order.tableId)?.label ?? null
            : null,
          orderType: order.type,
        }];
      })
      .sort((a, b) =>
        a.item.createdAt.getTime() - b.item.createdAt.getTime());
  }

  async advanceOrderItem(tenantId: string, itemId: string) {
    const item = this.orderItems.find(
      (i) => i.tenantId === tenantId && i.id === itemId);
    if (!item) return null;
    const order = this.findOrder(tenantId, item.orderId);
    if (!order || order.status !== "open")
      throw conflict(ORDER_NOT_OPEN_MSG);
    const now = new Date();
    if (item.status === "pending") {
      item.status = "preparing"; item.startedAt = now;
    } else if (item.status === "preparing") {
      item.status = "ready"; item.readyAt = now;
    } else if (item.status === "ready") {
      item.status = "delivered"; item.deliveredAt = now;
    } else {
      throw conflict("Item já entregue ou cancelado não avança");
    }
    item.updatedAt = touch(item.updatedAt);
    return { ...item };
  }

  async getCurrentCashSession(tenantId: string) {
    const s = this.cashSessions.find(
      (x) => x.tenantId === tenantId && x.status === "open");
    return s ? { ...s } : null;
  }

  async openCashSession(tenantId: string, input: {
    openingFloatCents: number; openedBy: string;
  }) {
    const existing = await this.getCurrentCashSession(tenantId);
    if (existing)
      throw conflict(CASH_ALREADY_OPEN_MSG, { sessionId: existing.id });
    const now = new Date();
    const session: CashSession = {
      id: randomUUID(), tenantId, status: "open",
      openingFloatCents: input.openingFloatCents, countedCents: null,
      openedBy: input.openedBy, closedBy: null, openedAt: now,
      closedAt: null, createdAt: now, updatedAt: now,
    };
    this.cashSessions.push(session);
    return { ...session };
  }

  async addCashMovement(tenantId: string, input: {
    kind: CashMovementKind; amountCents: number; note: string;
    createdBy: string;
  }) {
    const session = this.cashSessions.find(
      (x) => x.tenantId === tenantId && x.status === "open");
    if (!session) throw conflict(CASH_NOT_OPEN_MSG);
    const movement: CashMovement = {
      id: randomUUID(), tenantId, sessionId: session.id, kind: input.kind,
      amountCents: input.amountCents, note: input.note,
      createdBy: input.createdBy, createdAt: new Date(),
    };
    this.cashMovements.push(movement);
    return { ...movement };
  }

  async cashSummary(
    tenantId: string, session: CashSession,
  ): Promise<CashSummary> {
    const closedOrders = this.orders.filter((o) =>
      o.tenantId === tenantId && o.cashSessionId === session.id &&
      o.status === "closed");
    const salesByMethod: Record<PaymentMethod, number> = {
      cash: 0, pix: 0, card: 0, other: 0,
    };
    for (const order of closedOrders) {
      for (const p of this.payments.filter((x) =>
        x.tenantId === tenantId && x.orderId === order.id &&
        x.reversedAt === null))
        salesByMethod[p.method] += p.amountCents;
      // Troco sai da gaveta: dinheiro líquido.
      salesByMethod.cash -= order.changeCents;
    }
    const movements = this.cashMovements.filter((m) =>
      m.tenantId === tenantId && m.sessionId === session.id);
    const withdrawalsCents = movements
      .filter((m) => m.kind === "withdrawal")
      .reduce((sum, m) => sum + m.amountCents, 0);
    const suppliesCents = movements
      .filter((m) => m.kind === "supply")
      .reduce((sum, m) => sum + m.amountCents, 0);
    const salesTotalCents = Object.values(salesByMethod)
      .reduce((sum, v) => sum + v, 0);
    const expectedCashCents = session.openingFloatCents + salesByMethod.cash -
      withdrawalsCents + suppliesCents;
    return {
      openingFloatCents: session.openingFloatCents, salesByMethod,
      salesTotalCents, withdrawalsCents, suppliesCents, expectedCashCents,
      countedCents: session.countedCents,
      differenceCents: session.countedCents === null
        ? null : session.countedCents - expectedCashCents,
      ordersClosedCount: closedOrders.length,
    };
  }

  async closeCashSession(tenantId: string, input: {
    countedCents: number | null; closedBy: string;
  }) {
    const session = this.cashSessions.find(
      (x) => x.tenantId === tenantId && x.status === "open");
    if (!session) throw conflict(CASH_NOT_OPEN_MSG);
    session.status = "closed";
    session.countedCents = input.countedCents;
    session.closedBy = input.closedBy;
    session.closedAt = new Date();
    session.updatedAt = touch(session.updatedAt);
    return {
      session: { ...session },
      summary: await this.cashSummary(tenantId, session),
    };
  }

  async setTableQrTokenHash(tenantId: string, tableId: string, hash: string) {
    const t = this.tables.find(
      (x) => x.tenantId === tenantId && x.id === tableId);
    if (!t) return null;
    t.qrTokenHash = hash;
    t.updatedAt = touch(t.updatedAt);
    return { ...t };
  }

  async findTableByQrTokenHash(hash: string) {
    const table = this.tables.find(
      (t) => t.qrTokenHash === hash && t.active);
    if (!table) return null;
    const tenant = this.tenants.get(table.tenantId);
    if (!tenant) return null;
    return { tenant, table: { ...table } };
  }

  async addQrOrderItems(
    tenantId: string, tableId: string, items: OrderItemInput[],
  ) {
    const order = this.openOrderOnTable(tenantId, tableId) ??
      this.newOrder(tenantId, {
        type: "table", tableId, customerName: null, waiterId: null,
      });
    const created = items.map((input) =>
      this.newItem(tenantId, order.id, input));
    order.updatedAt = touch(order.updatedAt);
    this.setTableStatusSync(tenantId, tableId,
      order.billRequestedAt ? "bill_requested" : "occupied");
    return {
      order: { ...order },
      items: created.map((i) => ({ ...i })),
    };
  }


  // ---- Pagamentos/fiscal/impressão (fase 4) ----

  async listIntegrations(tenantId: string) {
    return this.integrations
      .filter((i) => i.tenantId === tenantId)
      .sort((a, b) => a.type.localeCompare(b.type))
      .map((i) => ({ ...i, config: { ...i.config } }));
  }
  async getIntegration(tenantId: string, type: IntegrationType) {
    const found = this.integrations.find(
      (i) => i.tenantId === tenantId && i.type === type);
    return found ? { ...found, config: { ...found.config } } : null;
  }
  async upsertIntegration(tenantId: string, input: IntegrationInput) {
    const existing = this.integrations.find(
      (i) => i.tenantId === tenantId && i.type === input.type);
    if (existing) {
      Object.assign(existing, {
        provider: input.provider, enabled: input.enabled,
        config: { ...input.config }, secretRef: input.secretRef,
        updatedAt: touch(existing.updatedAt),
      });
      return { ...existing, config: { ...existing.config } };
    }
    const now = new Date();
    const integration: TenantIntegration = {
      id: randomUUID(), tenantId, type: input.type,
      provider: input.provider, enabled: input.enabled,
      config: { ...input.config }, secretRef: input.secretRef,
      createdAt: now, updatedAt: now,
    };
    this.integrations.push(integration);
    return { ...integration, config: { ...integration.config } };
  }

  /** Pending vencida vira expired (aplicado em get/list/find/confirm). */
  private expirePaymentIntentIfNeeded(intent: PaymentIntent): PaymentIntent {
    if (intent.status === "pending" && intent.expiresAt &&
        intent.expiresAt.getTime() <= Date.now()) {
      intent.status = "expired";
      intent.updatedAt = touch(intent.updatedAt);
    }
    return intent;
  }
  private findIntent(tenantId: string, id: string) {
    const intent = this.paymentIntents.find(
      (i) => i.tenantId === tenantId && i.id === id);
    return intent ? this.expirePaymentIntentIfNeeded(intent) : null;
  }

  async createPaymentIntent(tenantId: string, input: PaymentIntentInput) {
    if (!this.findOrder(tenantId, input.orderId)) return null;
    if (input.externalId && this.paymentIntents.some((i) =>
      i.provider === input.provider && i.externalId === input.externalId))
      throw conflict("Já existe cobrança com este external_id no provedor");
    const now = new Date();
    const intent: PaymentIntent = {
      id: randomUUID(), tenantId, orderId: input.orderId,
      method: input.method, amountCents: input.amountCents,
      status: "pending", provider: input.provider,
      externalId: input.externalId, txid: input.txid,
      payload: input.payload, expiresAt: input.expiresAt,
      paidAt: null, refundedAt: null, nsu: null, authCode: null,
      failureReason: null, createdAt: now, updatedAt: now,
    };
    this.paymentIntents.push(intent);
    return { ...intent };
  }
  async getPaymentIntent(tenantId: string, id: string) {
    const intent = this.findIntent(tenantId, id);
    return intent ? { ...intent } : null;
  }
  async listPaymentIntents(tenantId: string, orderId: string) {
    return this.paymentIntents
      .filter((i) => i.tenantId === tenantId && i.orderId === orderId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((i) => ({ ...this.expirePaymentIntentIfNeeded(i) }));
  }
  async findPaymentIntentByExternalId(provider: string, externalId: string) {
    const intent = this.paymentIntents.find(
      (i) => i.provider === provider && i.externalId === externalId);
    return intent
      ? { ...this.expirePaymentIntentIfNeeded(intent) } : null;
  }
  async cancelPaymentIntent(tenantId: string, id: string) {
    const intent = this.findIntent(tenantId, id);
    if (!intent) return null;
    if (intent.status !== "pending")
      throw conflict(
        `Cobrança ${intent.status} não pode ser cancelada`);
    intent.status = "cancelled";
    intent.updatedAt = touch(intent.updatedAt);
    return { ...intent };
  }
  async failPaymentIntent(tenantId: string, id: string, reason: string) {
    const intent = this.findIntent(tenantId, id);
    if (!intent) return null;
    if (intent.status !== "pending")
      throw conflict(`Cobrança ${intent.status} não pode falhar`);
    intent.status = "failed";
    intent.failureReason = reason;
    intent.updatedAt = touch(intent.updatedAt);
    return { ...intent };
  }
  async confirmPaymentIntent(
    tenantId: string, intentId: string,
    input: { nsu?: string | null; authCode?: string | null } = {},
  ) {
    const intent = this.findIntent(tenantId, intentId);
    if (!intent) return null;
    // Idempotente: webhook repetido não duplica o pagamento.
    if (intent.status === "paid")
      return { intent: { ...intent }, payment: null, alreadyPaid: true };
    if (intent.status !== "pending")
      throw conflict(
        intent.status === "expired"
          ? "Cobrança expirada; gere uma nova"
          : `Cobrança ${intent.status} não pode ser confirmada`);
    const now = new Date();
    const payment: Payment = {
      id: randomUUID(), tenantId, orderId: intent.orderId,
      method: intent.method, amountCents: intent.amountCents,
      provider: intent.provider, externalId: intent.externalId,
      nsu: input.nsu ?? intent.nsu, authCode: input.authCode ?? intent.authCode,
      paymentIntentId: intent.id, reversedAt: null, createdAt: now,
    };
    this.payments.push(payment);
    intent.status = "paid";
    intent.paidAt = now;
    intent.nsu = payment.nsu;
    intent.authCode = payment.authCode;
    intent.updatedAt = touch(intent.updatedAt);
    return { intent: { ...intent }, payment: { ...payment },
             alreadyPaid: false };
  }
  async refundPaymentIntent(tenantId: string, intentId: string) {
    const intent = this.findIntent(tenantId, intentId);
    if (!intent) return null;
    if (intent.status !== "paid")
      throw conflict("Só cobrança paga pode ser estornada");
    const order = this.findOrder(tenantId, intent.orderId);
    if (!order || order.status !== "open")
      throw conflict(
        "Comanda já fechada; estorno após o fechamento não é suportado");
    const now = new Date();
    const payment = this.payments.find((x) =>
      x.tenantId === tenantId && x.paymentIntentId === intent.id &&
      x.reversedAt === null);
    if (payment) payment.reversedAt = now;
    intent.status = "cancelled";
    intent.refundedAt = now;
    intent.updatedAt = touch(intent.updatedAt);
    return { ...intent };
  }

  async createFiscalDocument(
    tenantId: string, input: FiscalDocumentInput,
  ) {
    if (!this.findOrder(tenantId, input.orderId)) return null;
    const now = new Date();
    const document: FiscalDocument = {
      id: randomUUID(), tenantId, orderId: input.orderId,
      type: input.type, status: input.status,
      accessKey: input.accessKey, protocol: input.protocol,
      xmlRef: input.xmlRef, reason: input.reason,
      totalCents: input.totalCents,
      items: input.items.map((i) => ({ ...i })),
      danfeText: input.danfeText, issuedAt: input.issuedAt,
      cancelledAt: null, createdAt: now, updatedAt: now,
    };
    this.fiscalDocuments.push(document);
    return { ...document, items: document.items.map((i) => ({ ...i })) };
  }
  async getFiscalDocument(tenantId: string, id: string) {
    const document = this.fiscalDocuments.find(
      (d) => d.tenantId === tenantId && d.id === id);
    return document
      ? { ...document, items: document.items.map((i) => ({ ...i })) }
      : null;
  }
  async listFiscalDocuments(tenantId: string, orderId: string) {
    return this.fiscalDocuments
      .filter((d) => d.tenantId === tenantId && d.orderId === orderId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((d) => ({ ...d, items: d.items.map((i) => ({ ...i })) }));
  }
  async updateFiscalDocument(
    tenantId: string, id: string, patch: FiscalDocumentPatch,
  ) {
    const document = this.fiscalDocuments.find(
      (d) => d.tenantId === tenantId && d.id === id);
    if (!document) return null;
    Object.assign(document, cleanPatch(patch),
      { updatedAt: touch(document.updatedAt) });
    return { ...document, items: document.items.map((i) => ({ ...i })) };
  }

  async createPrintJob(tenantId: string, input: PrintJobInput) {
    if (input.orderId && !this.findOrder(tenantId, input.orderId))
      return null;
    const now = new Date();
    const job: PrintJob = {
      id: randomUUID(), tenantId, orderId: input.orderId,
      kind: input.kind, destination: input.destination,
      status: "queued", contentText: input.contentText,
      contentBase64: input.contentBase64, printedAt: null,
      createdAt: now, updatedAt: now,
    };
    this.printJobs.push(job);
    return { ...job };
  }
  async getPrintJob(tenantId: string, id: string) {
    const job = this.printJobs.find(
      (j) => j.tenantId === tenantId && j.id === id);
    return job ? { ...job } : null;
  }
  async listPrintJobs(
    tenantId: string, filters: { status?: PrintJobStatus },
  ) {
    return this.printJobs
      .filter((j) => j.tenantId === tenantId &&
        (filters.status === undefined || j.status === filters.status))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((j) => ({ ...j }));
  }
  async updatePrintJobStatus(
    tenantId: string, id: string, status: PrintJobStatus,
  ) {
    const job = this.printJobs.find(
      (j) => j.tenantId === tenantId && j.id === id);
    if (!job) return null;
    job.status = status;
    if (status === "printed") job.printedAt = new Date();
    job.updatedAt = touch(job.updatedAt);
    return { ...job };
  }

  // ---- Plataforma/dashboard/admin/convites/reset (fase 5) ----

  async setPlatformRole(userId: string, role: PlatformRole) {
    const user = this.users.get(userId);
    if (!user) return null;
    user.platformRole = role;
    return { ...user };
  }

  async getDashboard(
    tenantId: string, range: DashboardRange, tz: string, now: Date,
  ) {
    const period = dashboardPeriod(range, tz, now);
    const closed = this.orders.filter((o) =>
      o.tenantId === tenantId && o.status === "closed" && o.closedAt &&
      o.closedAt >= period.previousFrom && o.closedAt < period.to);
    const closedCurrentIds = new Set(closed
      .filter((o) => o.closedAt! >= period.from)
      .map((o) => o.id));
    const openOrders = this.orders.filter(
      (o) => o.tenantId === tenantId && o.status === "open");
    const openOrderIds = new Set(openOrders.map((o) => o.id));
    const session = await this.getCurrentCashSession(tenantId);
    const cash = session
      ? {
          open: true, sessionId: session.id,
          openedAt: session.openedAt.toISOString(),
          expectedCents: (await this.cashSummary(tenantId, session))
            .expectedCashCents,
        }
      : { open: false };
    return computeDashboard(range, tz, now, {
      closedOrders: closed.map((o) => ({
        id: o.id, totalCents: o.totalCents,
        changeCents: o.changeCents, closedAt: o.closedAt!,
      })),
      payments: this.payments
        .filter((p) => p.tenantId === tenantId &&
          closedCurrentIds.has(p.orderId) && p.reversedAt === null)
        .map((p) => ({
          orderId: p.orderId, method: p.method,
          amountCents: p.amountCents,
        })),
      closedItems: this.orderItems
        .filter((i) => i.tenantId === tenantId &&
          closedCurrentIds.has(i.orderId) && i.status !== "cancelled")
        .map((i) => ({
          productId: i.productId, productName: i.productName,
          quantity: i.quantity, unitPriceCents: i.unitPriceCents,
        })),
      openItems: this.orderItems
        .filter((i) => i.tenantId === tenantId &&
          openOrderIds.has(i.orderId) && i.status !== "cancelled")
        .map((i) => ({ station: i.station, status: i.status })),
      prepItems: this.orderItems
        .filter((i) => i.tenantId === tenantId && i.readyAt &&
          i.readyAt >= period.from && i.readyAt < period.to)
        .map((i) => ({ startedAt: i.startedAt, readyAt: i.readyAt })),
      openOrders: openOrders.map((o) => ({
        totalCents: this.orderItems
          .filter((i) => i.tenantId === tenantId && i.orderId === o.id &&
            i.status !== "cancelled")
          .reduce((s, i) => s + i.quantity * i.unitPriceCents, 0),
      })),
      tables: this.tables
        .filter((t) => t.tenantId === tenantId)
        .map((t) => ({ status: t.status, active: t.active })),
      cash,
    });
  }

  async adminOverview(now: Date) {
    const windows = adminWindows(now);
    return computeAdminOverview({
      tenants: [...this.tenants.values()]
        .map((t) => ({ status: t.status, plan: t.plan })),
      usersTotal: this.users.size,
      closedLast30d: this.orders
        .filter((o) => o.status === "closed" && o.closedAt &&
          o.closedAt >= windows.last30From && o.closedAt < windows.last30To)
        .map((o) => ({ totalCents: o.totalCents, closedAt: o.closedAt! })),
      now,
    });
  }

  private adminTenantRaw(tenant: Tenant, now: Date): AdminTenantRaw {
    const windows = adminWindows(now);
    const members = this.memberships
      .filter((m) => m.tenantId === tenant.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const ownerMembership = members.find((m) => m.role === "owner");
    const ownerUser = ownerMembership
      ? this.users.get(ownerMembership.userId) : undefined;
    const activityDates = [
      tenant.createdAt,
      ...this.orders.filter((o) => o.tenantId === tenant.id)
        .map((o) => o.updatedAt),
      ...this.auditLog
        .filter((a) => a.tenantId === tenant.id)
        .map((a) => a.at as Date),
    ];
    return {
      tenant,
      owner: ownerUser
        ? { id: ownerUser.id, name: ownerUser.name, email: ownerUser.email }
        : null,
      membersCount: members.length,
      tablesCount: this.tables.filter(
        (t) => t.tenantId === tenant.id).length,
      lastActivityAt: new Date(
        Math.max(...activityDates.map((d) => d.getTime()))),
      sales30dCents: this.orders
        .filter((o) => o.tenantId === tenant.id &&
          o.status === "closed" && o.closedAt &&
          o.closedAt >= windows.last30From &&
          o.closedAt < windows.last30To)
        .reduce((s, o) => s + o.totalCents, 0),
    };
  }

  async listAdminTenants(filters: AdminTenantFilters, now: Date) {
    const search = filters.search?.toLowerCase();
    const filtered = [...this.tenants.values()]
      .filter((t) => !search ||
        t.name.toLowerCase().includes(search) ||
        t.slug.toLowerCase().includes(search))
      .filter((t) => !filters.status || t.status === filters.status)
      .filter((t) => !filters.plan || t.plan === filters.plan)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() ||
        a.name.localeCompare(b.name));
    const start = (filters.page - 1) * filters.pageSize;
    return {
      items: filtered.slice(start, start + filters.pageSize)
        .map((t) => toAdminTenantSummary(this.adminTenantRaw(t, now))),
      total: filtered.length,
    };
  }

  async getAdminTenant(tenantId: string, now: Date) {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return null;
    const members = await this.listMembers(tenantId);
    return {
      ...toAdminTenantSummary(this.adminTenantRaw(tenant, now)),
      members: members.map((m) => ({
        userId: m.user.id, name: m.user.name,
        email: m.user.email, role: m.role,
      })),
    };
  }

  async updateTenantAdmin(tenantId: string, patch: AdminTenantPatch) {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return null;
    if (patch.status !== undefined) tenant.status = patch.status;
    if (patch.plan !== undefined) tenant.plan = patch.plan;
    if (patch.trialEndsAt !== undefined)
      tenant.trialEndsAt = patch.trialEndsAt;
    tenant.updatedAt = touch(tenant.updatedAt);
    return { ...tenant };
  }

  private invitePending(invite: MemberInvite, now = new Date()) {
    return !invite.usedAt && !invite.revokedAt &&
      invite.expiresAt.getTime() > now.getTime();
  }

  async createMemberInvite(tenantId: string, input: {
    email: string; role: Role; tokenHash: string;
    expiresAt: Date; createdBy: string;
  }) {
    const now = new Date();
    // Só o link mais novo vale p/ o mesmo e-mail neste tenant.
    for (const old of this.memberInvites) {
      if (old.tenantId === tenantId && old.email === input.email &&
          this.invitePending(old, now))
        old.revokedAt = now;
    }
    const invite: MemberInvite = {
      id: randomUUID(), tenantId, email: input.email, role: input.role,
      tokenHash: input.tokenHash, expiresAt: input.expiresAt,
      usedAt: null, revokedAt: null, createdBy: input.createdBy,
      createdAt: now,
    };
    this.memberInvites.push(invite);
    return { ...invite };
  }

  async listPendingMemberInvites(tenantId: string) {
    return this.memberInvites
      .filter((i) => i.tenantId === tenantId && this.invitePending(i))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((i) => ({ ...i }));
  }

  async getMemberInvite(tenantId: string, inviteId: string) {
    const invite = this.memberInvites.find(
      (i) => i.tenantId === tenantId && i.id === inviteId);
    return invite ? { ...invite } : null;
  }

  async revokeMemberInvite(tenantId: string, inviteId: string) {
    const invite = this.memberInvites.find(
      (i) => i.tenantId === tenantId && i.id === inviteId);
    if (!invite || !this.invitePending(invite)) return false;
    invite.revokedAt = new Date();
    return true;
  }

  async findMemberInviteByTokenHash(hash: string) {
    const invite = this.memberInvites.find((i) => i.tokenHash === hash);
    if (!invite) return null;
    const tenant = this.tenants.get(invite.tenantId);
    if (!tenant) return null;
    return { invite: { ...invite }, tenant: { ...tenant } };
  }

  async acceptMemberInvite(inviteId: string, userId: string) {
    const invite = this.memberInvites.find((i) => i.id === inviteId);
    if (!invite || !this.invitePending(invite)) return null;
    if (await this.getMembership(invite.tenantId, userId))
      throw conflict("Você já é membro deste estabelecimento");
    const now = new Date();
    const membership: Membership = {
      tenantId: invite.tenantId, userId, role: invite.role,
      createdAt: now,
    };
    this.memberships.push(membership);
    invite.usedAt = now;
    return { invite: { ...invite }, membership: { ...membership } };
  }

  async createPasswordReset(
    userId: string, tokenHash: string, expiresAt: Date,
  ) {
    const now = new Date();
    // Só o link mais novo vale: invalida os anteriores não usados.
    for (const old of this.passwordResets) {
      if (old.userId === userId && !old.usedAt) old.usedAt = now;
    }
    const reset: PasswordReset = {
      id: randomUUID(), userId, tokenHash, expiresAt,
      usedAt: null, createdAt: now,
    };
    this.passwordResets.push(reset);
    return { ...reset };
  }

  async findPasswordResetByTokenHash(hash: string) {
    const reset = this.passwordResets.find((r) => r.tokenHash === hash);
    return reset ? { ...reset } : null;
  }

  async consumePasswordReset(resetId: string, newPasswordHash: string) {
    const reset = this.passwordResets.find((r) => r.id === resetId);
    if (!reset || reset.usedAt ||
        reset.expiresAt.getTime() <= Date.now())
      return false;
    const user = this.users.get(reset.userId);
    if (!user) return false;
    reset.usedAt = new Date();
    user.passwordHash = newPasswordHash;
    await this.revokeAllRefreshTokens(reset.userId);
    return true;
  }

  // ---- Customização do tenant / preferências do usuário (0007) ----

  async getTenantSettings(tenantId: string) {
    const found = this.tenantSettings.get(tenantId);
    return found ? { ...found } : null;
  }

  async upsertTenantSettings(tenantId: string, patch: TenantSettingsPatch) {
    const existing = this.tenantSettings.get(tenantId);
    const now = existing ? touch(existing.updatedAt) : new Date();
    // Sem linha: defaults da migration + patch. Com linha: mescla
    // (cleanPatch tira undefined; null limpa de verdade).
    const settings: TenantSettings = {
      tenantId, displayName: null, logoUrl: null, accentColor: "verde",
      defaultTheme: "auto", density: "comfortable", serviceFeePercent: 10,
      qrMessage: null, showServiceFee: true, suggestedTipPercent: null,
      ...existing, ...cleanPatch(patch), updatedAt: now,
    };
    this.tenantSettings.set(tenantId, settings);
    return { ...settings };
  }

  async getUserPreferences(userId: string) {
    const found = this.userPreferences.get(userId);
    return found ? { ...found } : null;
  }

  async upsertUserPreferences(userId: string, patch: UserPreferencesPatch) {
    const existing = this.userPreferences.get(userId);
    const now = existing ? touch(existing.updatedAt) : new Date();
    const preferences: UserPreferences = {
      userId, theme: "auto", density: null,
      sidebarCollapsed: false,
      ...existing, ...cleanPatch(patch), updatedAt: now,
    };
    this.userPreferences.set(userId, preferences);
    return { ...preferences };
  }

  // ---- Câmeras/zonas/edge/ocupação/alertas (migration 0008) ----

  private cloneZone(z: CameraZone): CameraZone {
    return { ...z, polygon: z.polygon.map((p) => ({ ...p })) };
  }

  async listCameras(tenantId: string) {
    return this.cameras
      .filter((c) => c.tenantId === tenantId)
      .sort((a, b) => byName(a.name, b.name) ||
        a.createdAt.getTime() - b.createdAt.getTime())
      .map((c) => ({ ...c }));
  }
  async getCamera(tenantId: string, id: string) {
    const c = this.cameras.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return c ? { ...c } : null;
  }
  async createCamera(tenantId: string, input: CameraInput) {
    const now = new Date();
    const camera: Camera = {
      id: randomUUID(), tenantId, ...input, status: "unknown",
      lastHeartbeatAt: null, statusChangedAt: now,
      createdAt: now, updatedAt: now,
    };
    this.cameras.push(camera);
    return { ...camera };
  }
  async updateCamera(tenantId: string, id: string, patch: CameraPatch) {
    const c = this.cameras.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!c) return null;
    Object.assign(c, cleanPatch(patch), { updatedAt: touch(c.updatedAt) });
    return { ...c };
  }
  async deleteCamera(tenantId: string, id: string) {
    const before = this.cameras.length;
    this.cameras = this.cameras.filter(
      (c) => !(c.tenantId === tenantId && c.id === id));
    if (this.cameras.length >= before) return false;
    // Zonas da câmera somem (CASCADE); ocupação/alertas perdem o
    // vínculo com câmera/zona (SET NULL).
    const zoneIds = new Set(this.cameraZones
      .filter((z) => z.tenantId === tenantId && z.cameraId === id)
      .map((z) => z.id));
    this.cameraZones = this.cameraZones.filter((z) => !zoneIds.has(z.id));
    for (const e of this.occupancyEvents) {
      if (e.tenantId !== tenantId) continue;
      if (e.cameraId === id) e.cameraId = null;
      if (e.zoneId && zoneIds.has(e.zoneId)) e.zoneId = null;
    }
    for (const a of this.alerts)
      if (a.tenantId === tenantId && a.cameraId === id) a.cameraId = null;
    return true;
  }
  async setCameraStatus(
    tenantId: string, id: string, status: CameraStatus, at: Date,
  ) {
    const c = this.cameras.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!c) return null;
    if (c.status !== status) {
      c.status = status;
      c.statusChangedAt = at;
    }
    if (status === "online") c.lastHeartbeatAt = at;
    c.updatedAt = new Date(Math.max(at.getTime(), c.updatedAt.getTime() + 1));
    return { ...c };
  }

  async listCameraZones(tenantId: string) {
    return this.cameraZones
      .filter((z) => z.tenantId === tenantId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((z) => this.cloneZone(z));
  }
  async getCameraZone(tenantId: string, id: string) {
    const z = this.cameraZones.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return z ? this.cloneZone(z) : null;
  }
  async createCameraZone(tenantId: string, input: CameraZoneInput) {
    const now = new Date();
    const zone: CameraZone = {
      id: randomUUID(), tenantId, cameraId: input.cameraId,
      tableId: input.tableId,
      polygon: input.polygon.map((p) => ({ ...p })),
      createdAt: now, updatedAt: now,
    };
    this.cameraZones.push(zone);
    return this.cloneZone(zone);
  }
  async updateCameraZone(
    tenantId: string, id: string, patch: CameraZonePatch,
  ) {
    const z = this.cameraZones.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!z) return null;
    Object.assign(z, cleanPatch(patch), { updatedAt: touch(z.updatedAt) });
    z.polygon = z.polygon.map((p) => ({ ...p }));
    return this.cloneZone(z);
  }
  async deleteCameraZone(tenantId: string, id: string) {
    const before = this.cameraZones.length;
    this.cameraZones = this.cameraZones.filter(
      (z) => !(z.tenantId === tenantId && z.id === id));
    if (this.cameraZones.length >= before) return false;
    for (const e of this.occupancyEvents)
      if (e.tenantId === tenantId && e.zoneId === id) e.zoneId = null;
    return true;
  }

  async listEdgeDevices(tenantId: string) {
    return this.edgeDevices
      .filter((d) => d.tenantId === tenantId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((d) => ({ ...d }));
  }
  async createEdgeDevice(tenantId: string, input: {
    name: string; tokenHash: string;
  }) {
    const device: EdgeDevice = {
      id: randomUUID(), tenantId, name: input.name,
      tokenHash: input.tokenHash, lastSeenAt: null, version: null,
      createdAt: new Date(), revokedAt: null,
    };
    this.edgeDevices.push(device);
    return { ...device };
  }
  async revokeEdgeDevice(tenantId: string, id: string, at: Date) {
    const d = this.edgeDevices.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!d) return null;
    if (!d.revokedAt) d.revokedAt = at;
    return { ...d };
  }
  async findEdgeDeviceByTokenHash(hash: string) {
    const device = this.edgeDevices.find((d) => d.tokenHash === hash);
    if (!device) return null;
    const tenant = this.tenants.get(device.tenantId);
    if (!tenant) return null;
    return { device: { ...device }, tenant: { ...tenant } };
  }
  async touchEdgeDevice(
    id: string, input: { version?: string | null; at: Date },
  ) {
    const d = this.edgeDevices.find((x) => x.id === id);
    if (!d) return null;
    d.lastSeenAt = input.at;
    if (input.version !== undefined && input.version !== null)
      d.version = input.version;
    return { ...d };
  }

  async listAlertRules(tenantId: string) {
    return this.alertRules
      .filter((r) => r.tenantId === tenantId)
      .map(({ tenantId: _t, ...rule }) => ({ ...rule }));
  }
  async upsertAlertRules(tenantId: string, rules: AlertRuleSetting[]) {
    for (const rule of rules) {
      const existing = this.alertRules.find(
        (r) => r.tenantId === tenantId && r.type === rule.type);
      if (existing) Object.assign(existing, rule);
      else this.alertRules.push({ tenantId, ...rule });
    }
    return this.listAlertRules(tenantId);
  }

  async createOccupancyEvent(tenantId: string, input: {
    tableId: string;
    zoneId: string | null;
    cameraId: string | null;
    people: number;
    confidence: number;
    source: OccupancySource;
    at: Date;
  }) {
    const event: OccupancyEvent = {
      id: randomUUID(), tenantId, tableId: input.tableId,
      zoneId: input.zoneId, cameraId: input.cameraId,
      people: input.people, confidence: input.confidence,
      source: input.source, createdAt: input.at,
      seq: ++this.occupancySeq,
    };
    this.occupancyEvents.push(event);
    return { ...event };
  }
  /** Eventos do tenant ordenados por inserção (createdAt, seq). */
  private occupancySorted(tenantId: string) {
    return this.occupancyEvents
      .filter((e) => e.tenantId === tenantId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() ||
        (a.seq ?? 0) - (b.seq ?? 0));
  }
  async listLatestOccupancy(tenantId: string) {
    const latest = new Map<string, OccupancyEvent>();
    for (const e of this.occupancySorted(tenantId))
      latest.set(e.tableId, e);
    return [...latest.values()].map((e) => ({ ...e }));
  }
  async getOccupancyStates(tenantId: string) {
    const byTable = new Map<string, OccupancyEvent[]>();
    for (const e of this.occupancySorted(tenantId)) {
      const list = byTable.get(e.tableId) ?? [];
      list.push(e);
      byTable.set(e.tableId, list);
    }
    return [...byTable.values()].map((events) => {
      const latest = events[events.length - 1]!;
      // Início da sequência atual (vaga people=0 ou com gente >0).
      let since = latest.createdAt;
      for (let i = events.length - 2; i >= 0; i--) {
        if ((events[i]!.people === 0) !== (latest.people === 0)) break;
        since = events[i]!.createdAt;
      }
      return {
        tableId: latest.tableId, zoneId: latest.zoneId,
        cameraId: latest.cameraId, people: latest.people,
        confidence: latest.confidence, source: latest.source,
        updatedAt: latest.createdAt, since,
      };
    });
  }

  async listAlerts(tenantId: string, statuses: AlertStatus[]) {
    return this.alerts
      .filter((a) => a.tenantId === tenantId && statuses.includes(a.status))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((a) => ({ ...a }));
  }
  async getAlert(tenantId: string, id: string) {
    const a = this.alerts.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return a ? { ...a } : null;
  }
  async createAlert(tenantId: string, input: TenantAlertInput) {
    const existing = this.alerts.find((a) =>
      a.tenantId === tenantId && a.type === input.type &&
      a.tableId === input.tableId && a.cameraId === input.cameraId &&
      a.status !== "resolved");
    if (existing) return { alert: { ...existing }, created: false };
    const alert: TenantAlert = {
      id: randomUUID(), tenantId, type: input.type,
      tableId: input.tableId, cameraId: input.cameraId,
      status: "active", severity: input.severity, message: input.message,
      createdAt: input.at, updatedAt: input.at, resolvedAt: null,
      acknowledgedBy: null, acknowledgedAt: null, silencedUntil: null,
    };
    this.alerts.push(alert);
    return { alert: { ...alert }, created: true };
  }
  async updateAlert(
    tenantId: string, id: string, patch: TenantAlertPatch, at: Date,
  ) {
    const a = this.alerts.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!a) return null;
    Object.assign(a, cleanPatch(patch), {
      updatedAt: new Date(Math.max(at.getTime(), a.updatedAt.getTime() + 1)),
    });
    return { ...a };
  }

  async listTenantIds() {
    return [...this.tenants.keys()];
  }

  async audit(
    tenantId: string | null, userId: string | null, action: string,
    metadata: Record<string, unknown> = {},
  ) {
    this.auditLog.push({ tenantId, userId, action, metadata, at: new Date() });
  }
}
