import { randomUUID } from "node:crypto";
import { badRequest, conflict, notFound } from "./errors.js";
import {
  AREA_HAS_TABLES_MSG, CASH_ALREADY_OPEN_MSG, CASH_NOT_OPEN_MSG,
  CATEGORY_HAS_PRODUCTS_MSG, CHANNEL_IN_USE_MSG, DUPLICATE_AREA_MSG,
  DUPLICATE_CATEGORY_MSG, DUPLICATE_CHANNEL_MSG, DUPLICATE_PLAN_MSG,
  DUPLICATE_INGREDIENT_MSG, DUPLICATE_TABLE_MSG, INGREDIENT_IN_USE_MSG,
  MAX_CENTS, MAX_STOCK_QUANTITY, OPEN_ORDER_ON_TABLE_MSG,
  ORDER_NOT_OPEN_MSG, SEED_PLANS,
  TABLE_HAS_ORDERS_MSG, TRIAL_DAYS, ANONYMIZED_CUSTOMER_NAME,
  anonymizedPhone,
} from "./store.js";
import {
  isValidDeliveryTransition, newDeliveryCode, roundQty,
} from "./delivery.js";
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
  GoogleLoginTicket, IntegrationInput, IntegrationType, ItemStatus,
  KdsItemView, MemberInvite,
  MemberView, Membership, Order, OrderDetailView, OrderItem, OrderItemInput,
  PasswordReset, PlatformRole, RecoveryCode, RetentionPruneResult,
  UserTotp,
  OrderParticipant, OrderStatus, OrderType, OrderView, ParticipantMode,
  Payment, PaymentInput, TableSessionView,
  PaymentIntent, PaymentIntentInput, PaymentMethod, PrintJob,
  PrintJobInput, PrintJobStatus, Product, ProductFilters, ProductInput,
  ProductPatch, RefreshTokenRecord, Role, Station, Store, TableFilters,
  TableInput, TablePatch, TableStatus, Tenant, TenantIntegration,
  TenantSettings, TenantSettingsPatch, User, UserPreferences,
  UserPreferencesPatch,
  Courier, CourierInput, CourierPatch, CreateDeliveryOrderInput,
  Customer, CustomerAddress, DeliveryChannel, DeliveryChannelInput,
  DeliveryChannelPatch, DeliveryChannelType, DeliveryOrder,
  DeliveryOrderView, DeliveryStatus, FinancialEntry,
  FinancialEntryFilters, FinancialEntryInput, FinancialEntryPatch,
  Ingredient, IngredientInput, IngredientPatch, RecipeItem,
  RecipeItemView, StockMovement, StockMovementType,
  InvoiceInput, InvoicePatch, Plan, PlanInput, PlanPatch,
  PlatformAuditEntry, PlatformAuditFilters, Subscription,
  SubscriptionInput, SubscriptionInvoice, SubscriptionPatch,
  TenantNote,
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
  orderParticipants: OrderParticipant[] = [];
  orderItems: OrderItem[] = [];
  payments: Payment[] = [];
  cashSessions: CashSession[] = [];
  cashMovements: CashMovement[] = [];
  integrations: TenantIntegration[] = [];
  paymentIntents: PaymentIntent[] = [];
  fiscalDocuments: FiscalDocument[] = [];
  printJobs: PrintJob[] = [];
  memberInvites: MemberInvite[] = [];
  googleTickets: GoogleLoginTicket[] = [];
  passwordResets: PasswordReset[] = [];
  userTotps = new Map<string, UserTotp>();
  recoveryCodes: RecoveryCode[] = [];
  tenantSettings = new Map<string, TenantSettings>();
  userPreferences = new Map<string, UserPreferences>();
  cameras: Camera[] = [];
  cameraZones: CameraZone[] = [];
  edgeDevices: EdgeDevice[] = [];
  occupancyEvents: OccupancyEvent[] = [];
  alertRules: Array<AlertRuleSetting & { tenantId: string }> = [];
  alerts: TenantAlert[] = [];
  deliveryChannels: DeliveryChannel[] = [];
  customers: Customer[] = [];
  couriers: Courier[] = [];
  deliveryOrders: DeliveryOrder[] = [];
  ingredients: Ingredient[] = [];
  recipeItems: RecipeItem[] = [];
  stockMovements: StockMovement[] = [];
  financialEntries: FinancialEntry[] = [];
  private occupancySeq = 0;
  auditLog: Array<Record<string, unknown>> = [];
  // Painel do vendedor (0010): planos seed iguais aos da migration.
  plans: Plan[] = SEED_PLANS.map((seed) => {
    const now = new Date();
    return {
      id: randomUUID(), ...structuredClone(seed),
      createdAt: now, updatedAt: now,
    };
  });
  subscriptions: Subscription[] = [];
  subscriptionInvoices: SubscriptionInvoice[] = [];
  billingWebhookEvents = new Set<string>();
  platformAuditLog: Array<{
    id: string; actorId: string | null; action: string;
    tenantId: string | null; details: Record<string, unknown>;
    createdAt: Date;
  }> = [];
  tenantNotes: TenantNote[] = [];

  /** Assinatura trial de tenant novo (espelha o backfill da 0010). */
  private createTrialSubscription(tenant: Tenant, now: Date) {
    const plan = this.plans.find((pl) => pl.slug === "trial") ??
      this.plans[0]!;
    this.subscriptions.push({
      id: randomUUID(), tenantId: tenant.id, planId: plan.id,
      status: "trial", billingCycle: "mensal", paymentMethod: null,
      trialEndsAt: new Date(now.getTime() + TRIAL_DAYS * 24 * 3600 * 1000),
      nextBillingAt: null, currentPeriodStart: now,
      currentPeriodEnd: new Date(
        now.getTime() + TRIAL_DAYS * 24 * 3600 * 1000),
      graceDays: plan.graceDays, startedAt: now, cancelledAt: null,
      createdAt: now, updatedAt: now,
    });
  }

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
      googleSub: null, emailVerifiedAt: null,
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
    this.createTrialSubscription(tenant, now);
    return { user, tenant, membership };
  }

  async findUserByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email) ?? null;
  }
  async findUserById(id: string) { return this.users.get(id) ?? null; }

  async findUserByGoogleSub(googleSub: string) {
    return [...this.users.values()]
      .find((u) => u.googleSub === googleSub) ?? null;
  }

  async createGoogleUser(input: {
    email: string; name: string; passwordHash: string;
    googleSub: string; emailVerifiedAt: Date;
  }) {
    if ([...this.users.values()].some((u) =>
        u.email === input.email || u.googleSub === input.googleSub))
      throw conflict("Conta já existe para este e-mail ou Google");
    const user: User = {
      id: randomUUID(), email: input.email, name: input.name,
      passwordHash: input.passwordHash, platformRole: "none",
      googleSub: input.googleSub,
      emailVerifiedAt: input.emailVerifiedAt,
      createdAt: new Date(),
    };
    this.users.set(user.id, user);
    return { ...user };
  }

  async linkGoogleAccount(
    userId: string, googleSub: string, emailVerifiedAt: Date,
  ) {
    const user = this.users.get(userId);
    if (!user) return null;
    if (user.googleSub && user.googleSub !== googleSub)
      throw conflict(
        "Esta conta já está vinculada a outra conta Google");
    const other = [...this.users.values()].find(
      (u) => u.id !== userId && u.googleSub === googleSub);
    if (other)
      throw conflict(
        "Esta conta Google já está vinculada a outro usuário");
    user.googleSub = googleSub;
    user.emailVerifiedAt = emailVerifiedAt;
    return { ...user };
  }

  async createGoogleLoginTicket(input: {
    tokenHash: string; kind: GoogleLoginTicket["kind"];
    userId: string | null; googleSub: string; email: string;
    name: string; app: "web" | "admin"; expiresAt: Date;
  }) {
    const ticket: GoogleLoginTicket = {
      id: randomUUID(), ...input, usedAt: null, createdAt: new Date(),
    };
    this.googleTickets.push(ticket);
    return { ...ticket };
  }

  async peekGoogleLoginTicket(tokenHash: string, now: Date) {
    const ticket = this.googleTickets.find(
      (t) => t.tokenHash === tokenHash && !t.usedAt &&
        t.expiresAt.getTime() > now.getTime());
    return ticket ? { ...ticket } : null;
  }

  async consumeGoogleLoginTicket(id: string, now: Date) {
    const ticket = this.googleTickets.find((t) => t.id === id);
    if (!ticket || ticket.usedAt ||
        ticket.expiresAt.getTime() <= now.getTime())
      return false;
    ticket.usedAt = now;
    return true;
  }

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
    this.createTrialSubscription(tenant, now);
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
          role: m.role, createdAt: m.createdAt, hasPin: Boolean(m.pinHash),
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
      role, createdAt: membership.createdAt, hasPin: false,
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

  async setMemberPin(
    tenantId: string, userId: string, pinHash: string, pinLookup: string,
  ) {
    const m = await this.getMembership(tenantId, userId);
    if (!m) return "not_found" as const;
    const duplicate = this.memberships.some(
      (other) => other.tenantId === tenantId &&
        other.userId !== userId && other.pinLookup === pinLookup);
    if (duplicate) return "duplicate" as const;
    m.pinHash = pinHash;
    m.pinLookup = pinLookup;
    m.pinFailedAttempts = 0;
    m.pinLockedUntil = null;
    return "ok" as const;
  }

  async clearMemberPin(tenantId: string, userId: string) {
    const m = await this.getMembership(tenantId, userId);
    if (!m) return false;
    m.pinHash = null;
    m.pinLookup = null;
    m.pinFailedAttempts = 0;
    m.pinLockedUntil = null;
    return true;
  }

  async findMemberByPinLookup(tenantId: string, pinLookup: string) {
    const m = this.memberships.find(
      (x) => x.tenantId === tenantId && x.pinLookup === pinLookup);
    if (!m) return null;
    const user = this.users.get(m.userId);
    return user ? { user, membership: m } : null;
  }

  async registerPinAttempt(
    tenantId: string, userId: string, success: boolean,
    lockedUntil: Date | null,
  ) {
    const m = await this.getMembership(tenantId, userId);
    if (!m) return;
    if (success) {
      m.pinFailedAttempts = 0;
      m.pinLockedUntil = null;
    } else {
      m.pinFailedAttempts = (m.pinFailedAttempts ?? 0) + 1;
      m.pinLockedUntil = lockedUntil;
    }
  }

  async getTenantBySlug(slug: string) {
    return [...this.tenants.values()].find((t) => t.slug === slug) ?? null;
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
    if (!record || record.revokedAt) return false;
    record.revokedAt = new Date();
    record.replacedById = replacedById ?? null;
    return true;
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
    if (this.products.length >= before) return false;
    // Ficha técnica do produto some junto (CASCADE na migration 0009);
    // itens de comanda perdem o vínculo (snapshot fica).
    this.recipeItems = this.recipeItems.filter(
      (r) => !(r.tenantId === tenantId && r.productId === id));
    for (const item of this.orderItems)
      if (item.tenantId === tenantId && item.productId === id)
        item.productId = null;
    return true;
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
    // Comanda (mesmo fechada) referencia a mesa: no Postgres o
    // SET NULL violaria o CHECK type='table' => table_id NOT NULL
    // (500). Nos dois stores: 409 orientando desativar.
    if (this.tables.some((t) => t.tenantId === tenantId && t.id === id) &&
        this.orders.some(
          (o) => o.tenantId === tenantId && o.tableId === id))
      throw conflict(TABLE_HAS_ORDERS_MSG);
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
  /** Comanda raiz (sessão) aberta da mesa — filhas individuais não contam. */
  private openOrderOnTable(tenantId: string, tableId: string) {
    return this.orders.find((o) => o.tenantId === tenantId &&
      o.tableId === tableId && o.status === "open" &&
      o.parentOrderId === null) ?? null;
  }
  private openOrdersOnTable(tenantId: string, tableId: string) {
    return this.orders.filter((o) => o.tenantId === tenantId &&
      o.tableId === tableId && o.status === "open");
  }
  /**
   * Status da mesa após fechar/cancelar comanda: livre só sem nenhuma
   * comanda aberta; conta pedida se alguma aberta pediu; senão ocupada.
   */
  private refreshTableStatusSync(tenantId: string, tableId: string | null) {
    if (!tableId) return;
    const open = this.openOrdersOnTable(tenantId, tableId);
    this.setTableStatusSync(tenantId, tableId,
      open.length === 0 ? "free"
        : open.some((o) => o.billRequestedAt) ? "bill_requested"
        : "occupied");
  }
  /**
   * Raiz sem itens fecha sozinha (total zero) quando a última comanda
   * individual fecha/cancela — a sessão da mesa termina junto.
   */
  private assertNoOpenChildren(order: Order) {
    const openChildren = this.orders.filter((o) =>
      o.tenantId === order.tenantId && o.parentOrderId === order.id &&
      o.status === "open");
    if (openChildren.length > 0)
      throw conflict(
        "A mesa tem comandas individuais abertas; feche cada uma ou " +
        "use fechar a mesa inteira",
        { orderIds: openChildren.map((o) => o.id) });
  }
  private maybeAutoCloseRootSync(order: Order) {
    if (!order.parentOrderId) return;
    const root = this.findOrder(order.tenantId, order.parentOrderId);
    if (!root || root.status !== "open") return;
    const openSiblings = this.orders.some((o) =>
      o.tenantId === order.tenantId && o.parentOrderId === root.id &&
      o.status === "open");
    const rootHasItems = this.orderItems.some((i) =>
      i.tenantId === order.tenantId && i.orderId === root.id &&
      i.status !== "cancelled");
    if (openSiblings || rootHasItems) return;
    const now = new Date();
    Object.assign(root, {
      status: "closed" as const, closedAt: now, subtotalCents: 0,
      totalCents: 0, updatedAt: touch(root.updatedAt),
    });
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
    parentOrderId?: string | null; participantName?: string | null;
  }): Order {
    const now = new Date();
    const order: Order = {
      id: randomUUID(), tenantId, type: input.type, status: "open",
      tableId: input.tableId,
      parentOrderId: input.parentOrderId ?? null,
      participantName: input.participantName ?? null,
      customerName: input.customerName,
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
      authorName: input.authorName ?? null,
      authorParticipantId: input.authorParticipantId ?? null,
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
    if (order.parentOrderId)
      throw conflict(
        "Comanda individual não transfere sozinha; transfira a mesa " +
        "(comanda principal) que as individuais vão junto");
    if (order.tableId === tableId) return this.orderDetail(order);
    const existing = this.openOrderOnTable(tenantId, tableId);
    if (existing)
      throw conflict(OPEN_ORDER_ON_TABLE_MSG, { orderId: existing.id });
    const oldTableId = order.tableId;
    order.tableId = tableId;
    order.type = "table";
    order.updatedAt = touch(order.updatedAt);
    // Comandas individuais e participantes acompanham a sessão.
    for (const child of this.orders)
      if (child.tenantId === tenantId && child.parentOrderId === order.id)
        child.tableId = tableId;
    for (const part of this.orderParticipants)
      if (part.tenantId === tenantId && part.rootOrderId === order.id)
        part.tableId = tableId;
    this.refreshTableStatusSync(tenantId, oldTableId);
    this.setTableStatusSync(tenantId, tableId,
      order.billRequestedAt ? "bill_requested" : "occupied");
    return this.orderDetail(order);
  }

  async requestBill(tenantId: string, orderId: string, splitCount?: number) {
    const order = this.findOrder(tenantId, orderId);
    if (!order) return null;
    if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
    if (!order.billRequestedAt) order.billRequestedAt = new Date();
    if (splitCount !== undefined) order.splitCount = splitCount;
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
    this.assertNoOpenChildren(order);
    const pending = this.orderItems.filter((i) =>
      i.tenantId === tenantId && i.orderId === orderId &&
      (i.status === "pending" || i.status === "preparing" ||
       i.status === "ready"));
    if (pending.length > 0)
      throw conflict(
        "Há itens não entregues; entregue ou cancele antes de fechar",
        { itemIds: pending.map((i) => i.id) });
    return this.closeOrderSync(tenantId, order, input);
  }

  /**
   * Fecha a comanda (pagamentos + mesa liberada) e dá BAIXA DE
   * ESTOQUE: itens não cancelados com ficha técnica consomem os
   * insumos (movimento 'saida' valorizado ao custo médio atual,
   * ligado à comanda). Estoque pode ficar negativo — a venda nunca
   * trava; o alerta estoque_baixo avisa (ver src/alerts.ts).
   */
  private closeOrderSync(tenantId: string, order: Order, input: {
    discountCents: number; discountPercent: number | null;
    serviceFeePercent: number; serviceFeeCents: number;
    subtotalCents: number; totalCents: number; splitCount: number;
    changeCents: number;
    payments: PaymentInput[];
  }): OrderDetailView {
    if (input.subtotalCents > MAX_CENTS || input.totalCents > MAX_CENTS ||
        input.changeCents > MAX_CENTS)
      throw badRequest(
        "Valor da comanda acima do limite suportado; confira os " +
        "preços e quantidades dos itens");
    const orderId = order.id;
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
    this.consumeStockSync(tenantId, order, now);
    this.maybeAutoCloseRootSync(order);
    this.refreshTableStatusSync(tenantId, order.tableId);
    return this.orderDetail(order);
  }

  /** Baixa automática da ficha técnica no fechamento (ver acima). */
  private consumeStockSync(tenantId: string, order: Order, at: Date) {
    const consumption = new Map<string, number>();
    for (const item of this.orderItems) {
      if (item.tenantId !== tenantId || item.orderId !== order.id ||
          item.status === "cancelled" || !item.productId)
        continue;
      for (const recipe of this.recipeItems) {
        if (recipe.tenantId !== tenantId ||
            recipe.productId !== item.productId)
          continue;
        consumption.set(
          recipe.ingredientId,
          (consumption.get(recipe.ingredientId) ?? 0) +
            recipe.quantity * item.quantity);
      }
    }
    for (const [ingredientId, rawQuantity] of consumption) {
      const ingredient = this.ingredients.find(
        (i) => i.tenantId === tenantId && i.id === ingredientId);
      if (!ingredient) continue;
      const quantity = roundQty(rawQuantity);
      if (quantity <= 0) continue;
      ingredient.stockQuantity = roundQty(
        ingredient.stockQuantity - quantity);
      ingredient.updatedAt = touch(ingredient.updatedAt);
      this.stockMovements.push({
        id: randomUUID(), tenantId, ingredientId, type: "saida",
        quantity,
        unitCostMillicents: ingredient.costMillicentsPerUnit,
        // total_cost_cents é integer no Postgres: satura no teto
        // em vez de derrubar o fechamento (caso patológico).
        totalCostCents: Math.min(MAX_CENTS, Math.round(
          quantity * ingredient.costMillicentsPerUnit / 1000)),
        reason: "Baixa automática no fechamento da comanda",
        orderId: order.id, createdBy: null, createdAt: at,
      });
    }
  }

  async cancelOrder(tenantId: string, orderId: string, reason: string | null) {
    const order = this.findOrder(tenantId, orderId);
    if (!order) return null;
    if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
    this.assertNoOpenChildren(order);
    return this.cancelOrderSync(order, reason);
  }

  private cancelOrderSync(
    order: Order, reason: string | null,
  ): OrderDetailView {
    const now = new Date();
    for (const item of this.orderItems) {
      if (item.tenantId === order.tenantId && item.orderId === order.id &&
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
    this.maybeAutoCloseRootSync(order);
    this.refreshTableStatusSync(order.tenantId, order.tableId);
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
          participantName: order.participantName ?? item.authorName,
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
    targetOrderId?: string,
  ) {
    let order: Order;
    if (targetOrderId) {
      const target = this.findOrder(tenantId, targetOrderId);
      if (!target || target.tableId !== tableId)
        throw notFound("Comanda não encontrada");
      if (target.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      order = target;
    } else {
      order = this.openOrderOnTable(tenantId, tableId) ??
        this.newOrder(tenantId, {
          type: "table", tableId, customerName: null, waiterId: null,
        });
    }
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


  // ---- Cardápio interativo: participantes/sessão da mesa (0011) ----

  private sessionView(root: Order): TableSessionView {
    return {
      root: this.orderDetail(root),
      participants: this.orderParticipants
        .filter((x) => x.tenantId === root.tenantId &&
          x.rootOrderId === root.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((x) => ({ ...x })),
      participantOrders: this.orders
        .filter((o) => o.tenantId === root.tenantId &&
          o.parentOrderId === root.id)
        .sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime())
        .map((o) => this.orderDetail(o)),
    };
  }

  async joinTableSession(tenantId: string, tableId: string, input: {
    name: string | null; mode: ParticipantMode; tokenHash: string;
  }) {
    const root = this.openOrderOnTable(tenantId, tableId) ??
      this.newOrder(tenantId, {
        type: "table", tableId, customerName: null, waiterId: null,
      });
    const order = input.mode === "individual"
      ? this.newOrder(tenantId, {
          type: "table", tableId, customerName: input.name,
          waiterId: null, parentOrderId: root.id,
          participantName: input.name,
        })
      : root;
    const now = new Date();
    const participant: OrderParticipant = {
      id: randomUUID(), tenantId, tableId, rootOrderId: root.id,
      orderId: order.id, mode: input.mode, name: input.name,
      tokenHash: input.tokenHash, createdAt: now, updatedAt: now,
    };
    this.orderParticipants.push(participant);
    this.refreshTableStatusSync(tenantId, tableId);
    return {
      participant: { ...participant },
      rootOrder: this.orderDetail(root),
      order: this.orderDetail(order),
    };
  }

  async findParticipantByTokenHash(hash: string) {
    const participant = this.orderParticipants.find(
      (x) => x.tokenHash === hash);
    if (!participant) return null;
    const table = this.tables.find((t) =>
      t.tenantId === participant.tenantId && t.id === participant.tableId);
    const tenant = this.tenants.get(participant.tenantId);
    if (!table || !table.active || !tenant) return null;
    return {
      participant: { ...participant }, tenant, table: { ...table },
    };
  }

  async getTableSession(tenantId: string, tableId: string) {
    const root = this.openOrderOnTable(tenantId, tableId);
    return root ? this.sessionView(root) : null;
  }

  async getSessionByRootOrder(tenantId: string, rootOrderId: string) {
    const root = this.findOrder(tenantId, rootOrderId);
    if (!root || root.parentOrderId !== null) return null;
    return this.sessionView(root);
  }

  async closeTableSession(tenantId: string, tableId: string, input: {
    method: PaymentMethod; serviceFeePercent: number;
  }) {
    const root = this.openOrderOnTable(tenantId, tableId);
    if (!root) return null;
    const children = this.orders.filter((o) =>
      o.tenantId === tenantId && o.parentOrderId === root.id &&
      o.status === "open");
    const targets = [...children, root];
    // Valida tudo antes de fechar qualquer uma (tudo ou nada).
    const plans = targets.map((order) => {
      const pending = this.orderItems.filter((i) =>
        i.tenantId === tenantId && i.orderId === order.id &&
        (i.status === "pending" || i.status === "preparing" ||
         i.status === "ready"));
      if (pending.length > 0)
        throw conflict(
          "Há itens não entregues; entregue ou cancele antes de " +
          "fechar a mesa",
          { orderId: order.id, itemIds: pending.map((i) => i.id) });
      const subtotalCents = this.orderView(order).itemsSubtotalCents;
      const serviceFeeCents = Math.round(
        subtotalCents * input.serviceFeePercent / 100);
      const totalCents = subtotalCents + serviceFeeCents;
      const paidCents = this.payments
        .filter((x) => x.tenantId === tenantId &&
          x.orderId === order.id && x.reversedAt === null)
        .reduce((sum, x) => sum + x.amountCents, 0);
      if (paidCents > totalCents)
        throw conflict(
          "Uma comanda da mesa já foi paga acima do total; confira " +
          "antes de fechar a mesa inteira",
          { orderId: order.id, totalCents, paidCents });
      return { order, subtotalCents, serviceFeeCents, totalCents,
        remainingCents: totalCents - paidCents };
    });
    const closed: OrderDetailView[] = [];
    for (const plan of plans) {
      // A raiz pode ter fechado sozinha ao fechar a última filha.
      if (plan.order.status !== "open") continue;
      closed.push(this.closeOrderSync(tenantId, plan.order, {
        discountCents: 0, discountPercent: null,
        serviceFeePercent: input.serviceFeePercent,
        serviceFeeCents: plan.serviceFeeCents,
        subtotalCents: plan.subtotalCents, totalCents: plan.totalCents,
        splitCount: plan.order.splitCount, changeCents: 0,
        payments: plan.remainingCents > 0
          ? [{ method: input.method, amountCents: plan.remainingCents }]
          : [],
      }));
    }
    return { closed };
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
      // Uma entrada por sessão de mesa (raiz + individuais somadas);
      // balcão/delivery contam sozinhos.
      openOrders: [...openOrders.reduce((groups, o) => {
        const key = o.parentOrderId ?? o.id;
        const subtotal = this.orderItems
          .filter((i) => i.tenantId === tenantId && i.orderId === o.id &&
            i.status !== "cancelled")
          .reduce((s, i) => s + i.quantity * i.unitPriceCents, 0);
        groups.set(key, (groups.get(key) ?? 0) + subtotal);
        return groups;
      }, new Map<string, number>()).values()]
        .map((totalCents) => ({ totalCents })),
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
      camerasCount: this.cameras.filter(
        (c) => c.tenantId === tenant.id).length,
      planName: this.currentSubscriptionSync(tenant.id)?.plan.name ?? null,
      subscriptionStatus:
        this.currentSubscriptionSync(tenant.id)?.subscription.status ?? null,
      lastActivityAt: new Date(
        Math.max(...activityDates.map((d) => d.getTime()))),
      sales30dCents: this.orders
        .filter((o) => o.tenantId === tenant.id &&
          o.status === "closed" && o.closedAt &&
          o.closedAt >= windows.last30From &&
          o.closedAt < windows.last30To)
        .reduce((s, o) => s + o.totalCents, 0),
      salesTotalCents: this.orders
        .filter((o) => o.tenantId === tenant.id && o.status === "closed")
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
      .filter((t) => !filters.subscriptionStatus ||
        this.currentSubscriptionSync(t.id)?.subscription.status ===
          filters.subscriptionStatus)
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
    const raw = this.adminTenantRaw(tenant, now);
    return {
      ...toAdminTenantSummary(raw),
      members: members.map((m) => ({
        userId: m.user.id, name: m.user.name,
        email: m.user.email, role: m.role,
      })),
      salesTotalCents: raw.salesTotalCents,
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

  async consumeMemberInvite(inviteId: string) {
    const invite = this.memberInvites.find((i) => i.id === inviteId);
    if (!invite || !this.invitePending(invite)) return false;
    invite.usedAt = new Date();
    return true;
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

  // ---- 2FA TOTP do admin da plataforma (0013) ----

  async getUserTotp(userId: string) {
    const found = this.userTotps.get(userId);
    return found ? { ...found } : null;
  }

  async savePendingTotp(userId: string, secretEncrypted: string) {
    const now = new Date();
    const existing = this.userTotps.get(userId);
    const totp: UserTotp = {
      userId, secretEncrypted, enabledAt: null, lastUsedStep: null,
      createdAt: existing?.createdAt ?? now, updatedAt: now,
    };
    this.userTotps.set(userId, totp);
    return { ...totp };
  }

  async enableTotp(
    userId: string, lastUsedStep: number, recoveryCodeHashes: string[],
  ) {
    const totp = this.userTotps.get(userId);
    if (!totp || totp.enabledAt) return false;
    totp.enabledAt = new Date();
    totp.lastUsedStep = lastUsedStep;
    totp.updatedAt = new Date();
    await this.replaceRecoveryCodes(userId, recoveryCodeHashes);
    return true;
  }

  async recordTotpUse(userId: string, step: number) {
    const totp = this.userTotps.get(userId);
    if (!totp || !totp.enabledAt) return false;
    if (totp.lastUsedStep !== null && step <= totp.lastUsedStep)
      return false;
    totp.lastUsedStep = step;
    totp.updatedAt = new Date();
    return true;
  }

  async consumeRecoveryCode(userId: string, codeHash: string) {
    const code = this.recoveryCodes.find(
      (c) => c.userId === userId && c.codeHash === codeHash && !c.usedAt);
    if (!code) return false;
    code.usedAt = new Date();
    return true;
  }

  async countRecoveryCodes(userId: string) {
    return this.recoveryCodes.filter(
      (c) => c.userId === userId && !c.usedAt).length;
  }

  async replaceRecoveryCodes(
    userId: string, recoveryCodeHashes: string[],
  ) {
    this.recoveryCodes = this.recoveryCodes.filter(
      (c) => c.userId !== userId);
    const now = new Date();
    for (const codeHash of recoveryCodeHashes) {
      this.recoveryCodes.push({
        id: randomUUID(), userId, codeHash, usedAt: null,
        createdAt: now,
      });
    }
  }

  async deleteUserTotp(userId: string) {
    const existed = this.userTotps.delete(userId);
    this.recoveryCodes = this.recoveryCodes.filter(
      (c) => c.userId !== userId);
    return existed;
  }

  async pruneRetention(input: {
    occupancyBefore: Date; resolvedAlertsBefore: Date;
    auditBefore: Date; now: Date;
  }): Promise<RetentionPruneResult> {
    const prune = <T,>(rows: T[], keep: (row: T) => boolean) => {
      const kept = rows.filter(keep);
      return { kept, removed: rows.length - kept.length };
    };
    const occupancy = prune(this.occupancyEvents,
      (e) => e.createdAt >= input.occupancyBefore);
    this.occupancyEvents = occupancy.kept;
    const alerts = prune(this.alerts, (a) =>
      !(a.status === "resolved" && a.resolvedAt !== null &&
        a.resolvedAt < input.resolvedAlertsBefore));
    this.alerts = alerts.kept;
    const audit = prune(this.auditLog, (e) =>
      !(e.at instanceof Date && e.at < input.auditBefore));
    this.auditLog = audit.kept;
    const platformAudit = prune(this.platformAuditLog,
      (e) => e.createdAt >= input.auditBefore);
    this.platformAuditLog = platformAudit.kept;
    let expiredRefreshTokens = 0;
    for (const [id, record] of this.refreshTokens) {
      if (record.expiresAt <= input.now) {
        this.refreshTokens.delete(id);
        expiredRefreshTokens += 1;
      }
    }
    const resets = prune(this.passwordResets,
      (r) => !r.usedAt && r.expiresAt > input.now);
    this.passwordResets = resets.kept;
    const invites = prune(this.memberInvites,
      (i) => !i.usedAt && !i.revokedAt && i.expiresAt > input.now);
    this.memberInvites = invites.kept;
    const googleTickets = prune(this.googleTickets,
      (t) => !t.usedAt && t.expiresAt > input.now);
    this.googleTickets = googleTickets.kept;
    return {
      occupancyEvents: occupancy.removed,
      resolvedAlerts: alerts.removed,
      auditLog: audit.removed,
      platformAuditLog: platformAudit.removed,
      expiredRefreshTokens,
      expiredPasswordResets: resets.removed,
      expiredInvites: invites.removed,
      expiredGoogleTickets: googleTickets.removed,
    };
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
      menuMode: "collective" as const, pinAutoLockMinutes: 5,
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
      a.ingredientId === (input.ingredientId ?? null) &&
      a.status !== "resolved");
    if (existing) return { alert: { ...existing }, created: false };
    const alert: TenantAlert = {
      id: randomUUID(), tenantId, type: input.type,
      tableId: input.tableId, cameraId: input.cameraId,
      ingredientId: input.ingredientId ?? null,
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


  // ---- Delivery/estoque/financeiro (migration 0009) ----

  private cloneChannel(c: DeliveryChannel): DeliveryChannel {
    return { ...c, config: structuredClone(c.config) };
  }
  async listDeliveryChannels(tenantId: string) {
    return this.deliveryChannels
      .filter((c) => c.tenantId === tenantId)
      .sort((a, b) => a.type.localeCompare(b.type))
      .map((c) => this.cloneChannel(c));
  }
  async getDeliveryChannel(tenantId: string, id: string) {
    const c = this.deliveryChannels.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return c ? this.cloneChannel(c) : null;
  }
  async getDeliveryChannelByType(
    tenantId: string, type: DeliveryChannelType,
  ) {
    const c = this.deliveryChannels.find(
      (x) => x.tenantId === tenantId && x.type === type);
    return c ? this.cloneChannel(c) : null;
  }
  async createDeliveryChannel(
    tenantId: string, input: DeliveryChannelInput,
  ) {
    if (this.deliveryChannels.some(
      (c) => c.tenantId === tenantId && c.type === input.type))
      throw conflict(DUPLICATE_CHANNEL_MSG);
    const now = new Date();
    const channel: DeliveryChannel = {
      id: randomUUID(), tenantId, type: input.type,
      enabled: input.enabled, config: structuredClone(input.config),
      secretRef: input.secretRef, publicTokenHash: null,
      createdAt: now, updatedAt: now,
    };
    this.deliveryChannels.push(channel);
    return this.cloneChannel(channel);
  }
  async updateDeliveryChannel(
    tenantId: string, id: string, patch: DeliveryChannelPatch,
  ) {
    const c = this.deliveryChannels.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!c) return null;
    const clean = cleanPatch(patch);
    Object.assign(c, clean, { updatedAt: touch(c.updatedAt) });
    if (clean.config) c.config = structuredClone(clean.config);
    return this.cloneChannel(c);
  }
  async deleteDeliveryChannel(tenantId: string, id: string) {
    const exists = this.deliveryChannels.some(
      (c) => c.tenantId === tenantId && c.id === id);
    if (!exists) return false;
    if (this.deliveryOrders.some(
      (d) => d.tenantId === tenantId && d.channelId === id))
      throw conflict(CHANNEL_IN_USE_MSG);
    this.deliveryChannels = this.deliveryChannels.filter(
      (c) => !(c.tenantId === tenantId && c.id === id));
    return true;
  }
  async findDeliveryChannelByMerchant(
    type: DeliveryChannelType, merchantId: string,
  ) {
    const matches = this.deliveryChannels.filter((x) =>
      x.type === type && x.enabled &&
      x.config.merchantId === merchantId);
    // merchantId não é único entre tenants: ambíguo = null, p/ o
    // pedido não cair na loja errada (webhook pode mandar tenantId).
    return matches.length === 1 ? this.cloneChannel(matches[0]!) : null;
  }
  async findProprioChannelByPublicTokenHash(hash: string) {
    const channel = this.deliveryChannels.find(
      (c) => c.type === "proprio" && c.publicTokenHash === hash);
    if (!channel) return null;
    const tenant = this.tenants.get(channel.tenantId);
    if (!tenant) return null;
    return { channel: this.cloneChannel(channel), tenant: { ...tenant } };
  }
  async setDeliveryPublicTokenHash(tenantId: string, hash: string) {
    let channel = this.deliveryChannels.find(
      (c) => c.tenantId === tenantId && c.type === "proprio");
    if (!channel) {
      const now = new Date();
      channel = {
        id: randomUUID(), tenantId, type: "proprio", enabled: true,
        config: {}, secretRef: null, publicTokenHash: null,
        createdAt: now, updatedAt: now,
      };
      this.deliveryChannels.push(channel);
    }
    channel.publicTokenHash = hash;
    channel.updatedAt = touch(channel.updatedAt);
    return this.cloneChannel(channel);
  }

  private customerView(c: Customer): Customer {
    const orders = this.deliveryOrders.filter(
      (d) => d.tenantId === c.tenantId && d.customerId === c.id &&
        d.status !== "cancelled");
    const totalSpentCents = orders.reduce((sum, d) => {
      const order = this.findOrder(c.tenantId, d.orderId);
      return sum + (order?.status === "closed" ? order.totalCents : 0);
    }, 0);
    const lastOrderAt = orders.length > 0
      ? new Date(Math.max(...orders.map((d) => d.receivedAt.getTime())))
      : null;
    return {
      ...c, address: { ...c.address },
      ordersCount: orders.length, totalSpentCents, lastOrderAt,
    };
  }
  async listCustomers(tenantId: string, q?: string) {
    const needle = q?.trim().toLowerCase();
    return this.customers
      .filter((c) => c.tenantId === tenantId)
      .filter((c) => !needle ||
        c.name.toLowerCase().includes(needle) ||
        c.phone.includes(needle.replace(/\D/g, "")))
      .sort((a, b) => byName(a.name, b.name))
      .map((c) => this.customerView(c));
  }
  async getCustomer(tenantId: string, id: string) {
    const c = this.customers.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return c ? this.customerView(c) : null;
  }
  async anonymizeCustomer(tenantId: string, id: string) {
    const c = this.customers.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!c) return null;
    c.name = ANONYMIZED_CUSTOMER_NAME;
    c.phone = anonymizedPhone(c.id);
    c.address = {};
    c.updatedAt = touch(c.updatedAt);
    // Snapshots dos pedidos: endereço/bairro/observação podem
    // identificar a pessoa; valores e status ficam (fiscal).
    for (const d of this.deliveryOrders) {
      if (d.tenantId === tenantId && d.customerId === id) {
        d.address = {};
        d.neighborhood = null;
        d.note = "";
        d.updatedAt = touch(d.updatedAt);
        const order = this.orders.find(
          (o) => o.tenantId === tenantId && o.id === d.orderId);
        if (order) order.customerName = ANONYMIZED_CUSTOMER_NAME;
      }
    }
    return this.customerView(c);
  }
  async listDeliveryOrdersByCustomer(
    tenantId: string, customerId: string,
  ) {
    return this.deliveryOrders
      .filter((d) => d.tenantId === tenantId &&
        d.customerId === customerId)
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      .map((d) => ({ ...d, address: { ...d.address } }));
  }
  private upsertCustomerSync(
    tenantId: string,
    input: { name: string; phone: string; address: CustomerAddress },
  ): Customer {
    const existing = this.customers.find(
      (c) => c.tenantId === tenantId && c.phone === input.phone);
    if (existing) {
      existing.name = input.name;
      if (Object.keys(input.address).length > 0)
        existing.address = { ...input.address };
      existing.updatedAt = touch(existing.updatedAt);
      return existing;
    }
    const now = new Date();
    const customer: Customer = {
      id: randomUUID(), tenantId, name: input.name, phone: input.phone,
      address: { ...input.address }, ordersCount: 0, totalSpentCents: 0,
      lastOrderAt: null, createdAt: now, updatedAt: now,
    };
    this.customers.push(customer);
    return customer;
  }

  async listCouriers(tenantId: string) {
    return this.couriers
      .filter((c) => c.tenantId === tenantId)
      .sort((a, b) => Number(b.active) - Number(a.active) ||
        byName(a.name, b.name))
      .map((c) => ({ ...c }));
  }
  async getCourier(tenantId: string, id: string) {
    const c = this.couriers.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return c ? { ...c } : null;
  }
  async createCourier(tenantId: string, input: CourierInput) {
    const now = new Date();
    const courier: Courier = {
      id: randomUUID(), tenantId, ...input,
      createdAt: now, updatedAt: now,
    };
    this.couriers.push(courier);
    return { ...courier };
  }
  async updateCourier(tenantId: string, id: string, patch: CourierPatch) {
    const c = this.couriers.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!c) return null;
    Object.assign(c, cleanPatch(patch), { updatedAt: touch(c.updatedAt) });
    return { ...c };
  }
  async deleteCourier(tenantId: string, id: string) {
    const before = this.couriers.length;
    this.couriers = this.couriers.filter(
      (c) => !(c.tenantId === tenantId && c.id === id));
    if (this.couriers.length >= before) return false;
    for (const d of this.deliveryOrders)
      if (d.tenantId === tenantId && d.courierId === id)
        d.courierId = null;
    return true;
  }

  private deliveryView(d: DeliveryOrder): DeliveryOrderView {
    const order = this.findOrder(d.tenantId, d.orderId)!;
    const customer = d.customerId
      ? this.customers.find(
          (c) => c.tenantId === d.tenantId && c.id === d.customerId)
      : null;
    const courier = d.courierId
      ? this.couriers.find(
          (c) => c.tenantId === d.tenantId && c.id === d.courierId)
      : null;
    return {
      deliveryOrder: { ...d, address: { ...d.address } },
      order: this.orderDetail(order),
      customer: customer ? this.customerView(customer) : null,
      courier: courier ? { ...courier } : null,
    };
  }
  async createDeliveryOrder(
    tenantId: string, input: CreateDeliveryOrderInput,
  ) {
    // Idempotência do webhook: (canal, externalId) já existe = devolve.
    if (input.externalId) {
      const existing = this.deliveryOrders.find((d) =>
        d.tenantId === tenantId && d.channelId === input.channel.id &&
        d.externalId === input.externalId);
      if (existing)
        return { view: this.deliveryView(existing), created: false };
    }
    const customer = input.customer
      ? this.upsertCustomerSync(tenantId, input.customer) : null;
    const order = this.newOrder(tenantId, {
      type: "delivery", tableId: null,
      customerName: customer?.name ?? null, waiterId: null,
    });
    for (const item of input.items)
      this.newItem(tenantId, order.id, item);
    let code = newDeliveryCode();
    while (this.deliveryOrders.some(
      (d) => d.tenantId === tenantId && d.code === code))
      code = newDeliveryCode();
    const autoAccept = input.channel.config.autoAccept === true;
    const deliveryOrder: DeliveryOrder = {
      id: randomUUID(), tenantId, orderId: order.id,
      channelId: input.channel.id, channelType: input.channel.type,
      externalId: input.externalId, customerId: customer?.id ?? null,
      fulfillment: input.fulfillment, address: { ...input.address },
      neighborhood: input.neighborhood,
      deliveryFeeCents: input.deliveryFeeCents,
      channelFeePercent: Math.round(
        (input.channel.config.feePercent ?? 0) * 100) / 100,
      paymentChannel: input.paymentChannel,
      paymentMethod: input.paymentMethod,
      status: autoAccept ? "accepted" : "received",
      courierId: null, estimatedMinutes: input.estimatedMinutes,
      code, trackingTokenHash: input.trackingTokenHash,
      sandbox: input.sandbox, note: input.note, cancelReason: null,
      receivedAt: input.at,
      acceptedAt: autoAccept ? input.at : null,
      preparingAt: null, readyAt: null, dispatchedAt: null,
      deliveredAt: null, cancelledAt: null,
      createdAt: input.at, updatedAt: input.at,
    };
    this.deliveryOrders.push(deliveryOrder);
    return { view: this.deliveryView(deliveryOrder), created: true };
  }
  async listDeliveryOrders(
    tenantId: string, statuses?: DeliveryStatus[],
  ) {
    return this.deliveryOrders
      .filter((d) => d.tenantId === tenantId &&
        (!statuses || statuses.includes(d.status)))
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      .map((d) => this.deliveryView(d));
  }
  async getDeliveryOrder(tenantId: string, id: string) {
    const d = this.deliveryOrders.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return d ? this.deliveryView(d) : null;
  }
  async findDeliveryOrderByTrackingHash(tenantId: string, hash: string) {
    const d = this.deliveryOrders.find((x) =>
      x.tenantId === tenantId && x.trackingTokenHash === hash);
    return d ? this.deliveryView(d) : null;
  }
  async transitionDeliveryOrder(
    tenantId: string, id: string,
    input: { to: DeliveryStatus; reason?: string | null; at: Date },
  ) {
    const d = this.deliveryOrders.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!d) return null;
    if (!isValidDeliveryTransition(d.status, input.to, d.fulfillment))
      throw conflict(
        `Transição inválida: pedido ${d.status} não pode ir para ` +
        `${input.to}`,
        { from: d.status, to: input.to });
    const at = input.at;
    d.status = input.to;
    if (input.to === "accepted") d.acceptedAt = at;
    if (input.to === "preparing") d.preparingAt = at;
    if (input.to === "ready") d.readyAt = at;
    if (input.to === "dispatched") d.dispatchedAt = at;
    if (input.to === "delivered") d.deliveredAt = at;
    if (input.to === "cancelled") {
      d.cancelledAt = at;
      d.cancelReason = input.reason ?? null;
    }
    d.updatedAt = new Date(Math.max(at.getTime(), d.updatedAt.getTime() + 1));

    const order = this.findOrder(tenantId, d.orderId);
    if (order && order.status === "open") {
      if (input.to === "cancelled") {
        this.cancelOrderSync(order, input.reason ?? null);
      } else if (input.to === "delivered") {
        // Entregou/retirado: itens da comanda viram entregues (KDS).
        for (const item of this.orderItems) {
          if (item.tenantId === tenantId && item.orderId === order.id &&
              item.status !== "delivered" && item.status !== "cancelled") {
            item.status = "delivered";
            item.deliveredAt = at;
            item.updatedAt = touch(item.updatedAt);
          }
        }
        // Pago no canal: fecha sozinho (baixa de estoque inclusa).
        // Pagar na entrega: caixa fecha na mão pelo PDV.
        if (d.paymentChannel === "online") {
          const subtotal = this.orderView(order).itemsSubtotalCents;
          this.closeOrderSync(tenantId, order, {
            discountCents: 0, discountPercent: null,
            serviceFeePercent: 0, serviceFeeCents: 0,
            subtotalCents: subtotal, totalCents: subtotal,
            splitCount: 1, changeCents: 0,
            payments: subtotal > 0 ? [{
              method: d.paymentMethod ?? "other",
              amountCents: subtotal, provider: d.channelType,
              externalId: d.externalId,
            }] : [],
          });
        }
      }
    }
    return this.deliveryView(d);
  }
  async assignDeliveryCourier(
    tenantId: string, id: string, courierId: string | null,
  ) {
    const d = this.deliveryOrders.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!d) return null;
    if (courierId !== null && !this.couriers.some(
      (c) => c.tenantId === tenantId && c.id === courierId))
      throw notFound("Entregador não encontrado");
    d.courierId = courierId;
    d.updatedAt = touch(d.updatedAt);
    return this.deliveryView(d);
  }

  async listIngredients(tenantId: string) {
    return this.ingredients
      .filter((i) => i.tenantId === tenantId)
      .sort((a, b) => byName(a.name, b.name))
      .map((i) => ({ ...i }));
  }
  async getIngredient(tenantId: string, id: string) {
    const i = this.ingredients.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return i ? { ...i } : null;
  }
  async createIngredient(tenantId: string, input: IngredientInput) {
    if (this.ingredients.some((i) => i.tenantId === tenantId &&
        lower(i.name) === lower(input.name)))
      throw conflict(DUPLICATE_INGREDIENT_MSG);
    const now = new Date();
    const ingredient: Ingredient = {
      id: randomUUID(), tenantId, ...input, stockQuantity: 0,
      createdAt: now, updatedAt: now,
    };
    this.ingredients.push(ingredient);
    return { ...ingredient };
  }
  async updateIngredient(
    tenantId: string, id: string, patch: IngredientPatch,
  ) {
    const i = this.ingredients.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!i) return null;
    if (patch.name !== undefined && this.ingredients.some((x) =>
        x.tenantId === tenantId && x.id !== id &&
        lower(x.name) === lower(patch.name!)))
      throw conflict(DUPLICATE_INGREDIENT_MSG);
    Object.assign(i, cleanPatch(patch), { updatedAt: touch(i.updatedAt) });
    return { ...i };
  }
  async deleteIngredient(tenantId: string, id: string) {
    const exists = this.ingredients.some(
      (i) => i.tenantId === tenantId && i.id === id);
    if (!exists) return false;
    if (this.recipeItems.some((r) =>
          r.tenantId === tenantId && r.ingredientId === id) ||
        this.stockMovements.some((m) =>
          m.tenantId === tenantId && m.ingredientId === id))
      throw conflict(INGREDIENT_IN_USE_MSG);
    this.ingredients = this.ingredients.filter(
      (i) => !(i.tenantId === tenantId && i.id === id));
    for (const a of this.alerts)
      if (a.tenantId === tenantId && a.ingredientId === id)
        a.ingredientId = null;
    return true;
  }

  private recipeView(tenantId: string, productId: string): RecipeItemView[] {
    return this.recipeItems
      .filter((r) => r.tenantId === tenantId && r.productId === productId)
      .flatMap((r) => {
        const ingredient = this.ingredients.find(
          (i) => i.tenantId === tenantId && i.id === r.ingredientId);
        if (!ingredient) return [];
        return [{
          ...r,
          ingredientName: ingredient.name,
          unit: ingredient.unit,
          costMillicentsPerUnit: ingredient.costMillicentsPerUnit,
          costMillicents: Math.round(
            r.quantity * ingredient.costMillicentsPerUnit),
        }];
      })
      .sort((a, b) => byName(a.ingredientName, b.ingredientName));
  }
  async getRecipe(tenantId: string, productId: string) {
    return this.recipeView(tenantId, productId);
  }
  async replaceRecipe(
    tenantId: string, productId: string,
    items: Array<{ ingredientId: string; quantity: number }>,
  ) {
    const product = this.products.find(
      (p) => p.tenantId === tenantId && p.id === productId);
    if (!product) return null;
    for (const item of items) {
      if (!this.ingredients.some((i) =>
          i.tenantId === tenantId && i.id === item.ingredientId))
        throw notFound("Insumo não encontrado");
      // numeric(14,3): 0,0001 arredonda p/ 0 e violaria o CHECK
      // quantity > 0 no Postgres (500). Rejeita igual nos dois.
      if (roundQty(item.quantity) <= 0)
        throw badRequest(
          "Quantidade da ficha técnica pequena demais (mínimo 0,001)");
    }
    this.recipeItems = this.recipeItems.filter(
      (r) => !(r.tenantId === tenantId && r.productId === productId));
    for (const item of items) {
      this.recipeItems.push({
        tenantId, productId, ingredientId: item.ingredientId,
        quantity: roundQty(item.quantity),
      });
    }
    return this.recipeView(tenantId, productId);
  }

  async createStockMovement(tenantId: string, input: {
    ingredientId: string;
    type: "entrada" | "ajuste" | "perda";
    quantity: number;
    totalCostCents?: number;
    reason: string;
    createdBy: string | null;
    at: Date;
  }) {
    const ingredient = this.ingredients.find(
      (i) => i.tenantId === tenantId && i.id === input.ingredientId);
    if (!ingredient) return null;
    const quantity = roundQty(input.quantity);
    if (quantity === 0)
      throw badRequest("Quantidade pequena demais (mínimo 0,001)");
    const before = { ...ingredient };
    let unitCostMillicents = ingredient.costMillicentsPerUnit;
    let totalCostCents: number;
    if (input.type === "entrada") {
      totalCostCents = input.totalCostCents ?? 0;
      unitCostMillicents = quantity > 0
        ? Math.round(totalCostCents * 1000 / quantity) : 0;
      // Custo médio ponderado; saldo <= 0 não pondera (custo novo vale).
      ingredient.costMillicentsPerUnit = ingredient.stockQuantity > 0
        ? Math.round(
            (ingredient.stockQuantity *
               ingredient.costMillicentsPerUnit +
             quantity * unitCostMillicents) /
            (ingredient.stockQuantity + quantity))
        : unitCostMillicents;
      ingredient.stockQuantity = roundQty(
        ingredient.stockQuantity + quantity);
    } else if (input.type === "ajuste") {
      totalCostCents = Math.round(
        quantity * unitCostMillicents / 1000);
      ingredient.stockQuantity = roundQty(
        ingredient.stockQuantity + quantity);
    } else {
      totalCostCents = Math.round(
        quantity * unitCostMillicents / 1000);
      ingredient.stockQuantity = roundQty(
        ingredient.stockQuantity - quantity);
    }
    if (Math.abs(totalCostCents) > MAX_CENTS ||
        Math.abs(ingredient.stockQuantity) > MAX_STOCK_QUANTITY) {
      Object.assign(ingredient, before); // nada muda se rejeitar
      throw badRequest(
        "Valor ou saldo acima do limite suportado; confira " +
        "quantidade e custo do insumo");
    }
    ingredient.updatedAt = touch(ingredient.updatedAt);
    const movement: StockMovement = {
      id: randomUUID(), tenantId, ingredientId: ingredient.id,
      type: input.type, quantity, unitCostMillicents, totalCostCents,
      reason: input.reason, orderId: null,
      createdBy: input.createdBy, createdAt: input.at,
    };
    this.stockMovements.push(movement);
    return { ingredient: { ...ingredient }, movement: { ...movement } };
  }
  async listStockMovements(tenantId: string, filters: {
    ingredientId?: string;
    type?: StockMovementType;
    from?: Date;
    to?: Date;
  }) {
    return this.stockMovements
      .filter((m) => m.tenantId === tenantId)
      .filter((m) => filters.ingredientId === undefined ||
        m.ingredientId === filters.ingredientId)
      .filter((m) => filters.type === undefined ||
        m.type === filters.type)
      .filter((m) => filters.from === undefined ||
        m.createdAt >= filters.from)
      .filter((m) => filters.to === undefined ||
        m.createdAt < filters.to)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((m) => ({ ...m }));
  }

  async listFinancialEntries(
    tenantId: string, filters: FinancialEntryFilters,
  ) {
    return this.financialEntries
      .filter((e) => e.tenantId === tenantId)
      .filter((e) => filters.type === undefined ||
        e.type === filters.type)
      .filter((e) => filters.status === undefined ||
        (filters.status === "open") === (e.paidAt === null))
      .filter((e) => filters.from === undefined ||
        e.dueDate >= filters.from)
      .filter((e) => filters.to === undefined || e.dueDate <= filters.to)
      .filter((e) => filters.category === undefined ||
        lower(e.category) === lower(filters.category))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) ||
        b.createdAt.getTime() - a.createdAt.getTime())
      .map((e) => ({ ...e }));
  }
  async getFinancialEntry(tenantId: string, id: string) {
    const e = this.financialEntries.find(
      (x) => x.tenantId === tenantId && x.id === id);
    return e ? { ...e } : null;
  }
  async createFinancialEntry(
    tenantId: string, input: FinancialEntryInput,
  ) {
    const now = new Date();
    const entry: FinancialEntry = {
      id: randomUUID(), tenantId, ...input,
      createdAt: now, updatedAt: now,
    };
    this.financialEntries.push(entry);
    return { ...entry };
  }
  async updateFinancialEntry(
    tenantId: string, id: string, patch: FinancialEntryPatch,
  ) {
    const e = this.financialEntries.find(
      (x) => x.tenantId === tenantId && x.id === id);
    if (!e) return null;
    Object.assign(e, cleanPatch(patch), { updatedAt: touch(e.updatedAt) });
    return { ...e };
  }
  async deleteFinancialEntry(tenantId: string, id: string) {
    const before = this.financialEntries.length;
    this.financialEntries = this.financialEntries.filter(
      (e) => !(e.tenantId === tenantId && e.id === id));
    return this.financialEntries.length < before;
  }

  async listClosedOrderSales(tenantId: string, from: Date, to: Date) {
    return this.orders
      .filter((o) => o.tenantId === tenantId && o.status === "closed" &&
        o.closedAt !== null && o.closedAt >= from && o.closedAt < to)
      .sort((a, b) => a.closedAt!.getTime() - b.closedAt!.getTime())
      .map((order) => {
        const d = this.deliveryOrders.find(
          (x) => x.tenantId === tenantId && x.orderId === order.id);
        return {
          order: { ...order },
          delivery: d ? {
            channelType: d.channelType, fulfillment: d.fulfillment,
            channelFeePercent: d.channelFeePercent,
            deliveryFeeCents: d.deliveryFeeCents,
          } : null,
        };
      });
  }

  // ---- Painel do vendedor (migration 0010) ----

  private clonePlan(plan: Plan): Plan {
    return structuredClone(plan);
  }
  private currentSubscriptionSync(tenantId: string) {
    const subs = this.subscriptions
      .filter((sub) => sub.tenantId === tenantId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const subscription = subs.find((sub) => sub.status !== "cancelada") ??
      subs[0];
    if (!subscription) return null;
    const plan = this.plans.find((pl) => pl.id === subscription.planId);
    if (!plan) return null;
    return {
      subscription: { ...subscription },
      plan: this.clonePlan(plan),
    };
  }

  async listPlans() {
    return [...this.plans]
      .sort((a, b) => a.priceCents - b.priceCents ||
        a.name.localeCompare(b.name))
      .map((plan) => this.clonePlan(plan));
  }
  async getPlanById(id: string) {
    const plan = this.plans.find((pl) => pl.id === id);
    return plan ? this.clonePlan(plan) : null;
  }
  async getPlanBySlug(slug: string) {
    const plan = this.plans.find((pl) => pl.slug === slug);
    return plan ? this.clonePlan(plan) : null;
  }
  async createPlan(input: PlanInput) {
    if (this.plans.some((pl) => pl.slug === input.slug))
      throw conflict(DUPLICATE_PLAN_MSG);
    const now = new Date();
    const plan: Plan = {
      id: randomUUID(), ...structuredClone(input),
      createdAt: now, updatedAt: now,
    };
    this.plans.push(plan);
    return this.clonePlan(plan);
  }
  async updatePlan(id: string, patch: PlanPatch) {
    const plan = this.plans.find((pl) => pl.id === id);
    if (!plan) return null;
    if (patch.slug !== undefined && patch.slug !== plan.slug &&
        this.plans.some((pl) => pl.slug === patch.slug))
      throw conflict(DUPLICATE_PLAN_MSG);
    Object.assign(plan, cleanPatch(structuredClone(patch)));
    plan.updatedAt = touch(plan.updatedAt);
    return this.clonePlan(plan);
  }

  async getCurrentSubscription(tenantId: string) {
    return this.currentSubscriptionSync(tenantId);
  }
  async ensureTenantSubscription(tenantId: string, now: Date) {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return null;
    const existing = this.currentSubscriptionSync(tenantId);
    if (existing) return existing;
    // Legado sem assinatura: espelha tenants.plan/trial_ends_at,
    // igual ao backfill da migration 0010.
    const plan = this.plans.find((pl) => pl.slug === tenant.plan) ??
      this.plans.find((pl) => pl.slug === "trial") ?? this.plans[0]!;
    const isTrial = plan.slug === "trial";
    const trialEndsAt = isTrial
      ? tenant.trialEndsAt ??
        new Date(tenant.createdAt.getTime() +
          TRIAL_DAYS * 24 * 3600 * 1000)
      : tenant.trialEndsAt;
    this.subscriptions.push({
      id: randomUUID(), tenantId, planId: plan.id,
      status: tenant.status === "suspended"
        ? "suspensa" : isTrial ? "trial" : "ativa",
      billingCycle: "mensal", paymentMethod: null,
      trialEndsAt,
      nextBillingAt: isTrial
        ? null : new Date(now.getTime() + 30 * 24 * 3600 * 1000),
      currentPeriodStart: now, currentPeriodEnd: null,
      graceDays: plan.graceDays, startedAt: tenant.createdAt,
      cancelledAt: null, createdAt: now, updatedAt: now,
    });
    return this.currentSubscriptionSync(tenantId);
  }
  async createSubscription(input: SubscriptionInput) {
    const now = new Date();
    const subscription: Subscription = {
      id: randomUUID(), tenantId: input.tenantId, planId: input.planId,
      status: input.status, billingCycle: "mensal",
      paymentMethod: input.paymentMethod ?? null,
      trialEndsAt: input.trialEndsAt ?? null,
      nextBillingAt: input.nextBillingAt ?? null,
      currentPeriodStart: input.currentPeriodStart ?? null,
      currentPeriodEnd: input.currentPeriodEnd ?? null,
      graceDays: input.graceDays,
      startedAt: input.startedAt ?? now,
      cancelledAt: input.cancelledAt ?? null,
      createdAt: now, updatedAt: now,
    };
    this.subscriptions.push(subscription);
    return { ...subscription };
  }
  async updateSubscription(id: string, patch: SubscriptionPatch) {
    const subscription = this.subscriptions.find((sub) => sub.id === id);
    if (!subscription) return null;
    Object.assign(subscription, cleanPatch(patch));
    subscription.updatedAt = touch(subscription.updatedAt);
    return { ...subscription };
  }
  async listAllSubscriptions() {
    return this.subscriptions.flatMap((subscription) => {
      const plan = this.plans.find((pl) => pl.id === subscription.planId);
      const tenant = this.tenants.get(subscription.tenantId);
      if (!plan || !tenant) return [];
      return [{
        subscription: { ...subscription },
        plan: this.clonePlan(plan),
        tenant: { ...tenant },
      }];
    });
  }
  async listAllTenants() {
    return [...this.tenants.values()].map((tenant) => ({ ...tenant }));
  }

  async createInvoice(input: InvoiceInput) {
    const now = new Date();
    const invoice: SubscriptionInvoice = {
      id: randomUUID(), tenantId: input.tenantId,
      subscriptionId: input.subscriptionId,
      amountCents: input.amountCents, status: input.status ?? "aberta",
      method: input.method, provider: input.provider,
      externalId: input.externalId, description: input.description,
      paymentInstructions: input.paymentInstructions,
      dueAt: input.dueAt, paidAt: input.paidAt ?? null,
      createdAt: now, updatedAt: now,
    };
    this.subscriptionInvoices.push(invoice);
    return { ...invoice };
  }
  async getInvoice(id: string) {
    const invoice = this.subscriptionInvoices.find((i) => i.id === id);
    return invoice ? { ...invoice } : null;
  }
  async listInvoices(tenantId?: string) {
    return this.subscriptionInvoices
      .filter((i) => !tenantId || i.tenantId === tenantId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((i) => ({ ...i }));
  }
  async updateInvoice(id: string, patch: InvoicePatch) {
    const invoice = this.subscriptionInvoices.find((i) => i.id === id);
    if (!invoice) return null;
    Object.assign(invoice, cleanPatch(patch));
    invoice.updatedAt = touch(invoice.updatedAt);
    return { ...invoice };
  }
  async findInvoiceByExternalId(provider: string, externalId: string) {
    const invoice = this.subscriptionInvoices.find(
      (i) => i.provider === provider && i.externalId === externalId);
    return invoice ? { ...invoice } : null;
  }
  async recordBillingWebhookEvent(
    provider: string, eventId: string, _externalId: string | null,
  ) {
    const key = `${provider}:${eventId}`;
    if (this.billingWebhookEvents.has(key)) return false;
    this.billingWebhookEvents.add(key);
    return true;
  }

  async addPlatformAudit(
    actorId: string | null, action: string, tenantId: string | null,
    details: Record<string, unknown> = {},
  ) {
    this.platformAuditLog.push({
      id: randomUUID(), actorId, action, tenantId,
      details: structuredClone(details), createdAt: new Date(),
    });
  }
  async listPlatformAudit(filters: PlatformAuditFilters) {
    const filtered = [...this.platformAuditLog]
      .filter((entry) =>
        !filters.tenantId || entry.tenantId === filters.tenantId)
      .filter((entry) =>
        !filters.action || entry.action === filters.action)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (filters.page - 1) * filters.pageSize;
    const items: PlatformAuditEntry[] = filtered
      .slice(start, start + filters.pageSize)
      .map((entry) => {
        const actor = entry.actorId
          ? this.users.get(entry.actorId) : undefined;
        const tenant = entry.tenantId
          ? this.tenants.get(entry.tenantId) : undefined;
        return {
          id: entry.id, actorId: entry.actorId,
          actorName: actor?.name ?? null,
          actorEmail: actor?.email ?? null,
          action: entry.action, tenantId: entry.tenantId,
          tenantName: tenant?.name ?? null,
          details: structuredClone(entry.details),
          createdAt: entry.createdAt,
        };
      });
    return { items, total: filtered.length };
  }

  async addTenantNote(tenantId: string, authorId: string, body: string) {
    const note: TenantNote = {
      id: randomUUID(), tenantId, authorId,
      authorName: this.users.get(authorId)?.name ?? null,
      body, createdAt: new Date(),
    };
    this.tenantNotes.push(note);
    return { ...note };
  }
  async listTenantNotes(tenantId: string) {
    return this.tenantNotes
      .filter((note) => note.tenantId === tenantId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((note) => ({ ...note }));
  }
  async deleteTenantNote(tenantId: string, noteId: string) {
    const before = this.tenantNotes.length;
    this.tenantNotes = this.tenantNotes.filter(
      (note) => !(note.tenantId === tenantId && note.id === noteId));
    return this.tenantNotes.length < before;
  }

  async tenantUsage(tenantId: string) {
    const owner = this.memberships
      .filter((m) => m.tenantId === tenantId && m.role === "owner")
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
    return {
      tables: this.tables.filter((t) => t.tenantId === tenantId).length,
      users: this.memberships.filter((m) => m.tenantId === tenantId).length,
      cameras: this.cameras.filter((c) => c.tenantId === tenantId).length,
      ownerTenants: owner ? await this.countOwnedTenants(owner.userId) : 0,
    };
  }
  async countOwnedTenants(userId: string) {
    return this.memberships.filter(
      (m) => m.userId === userId && m.role === "owner").length;
  }
  async maxTenantsPerOwnerForUser(userId: string) {
    const owned = this.memberships
      .filter((m) => m.userId === userId && m.role === "owner")
      .map((m) => m.tenantId);
    if (owned.length === 0)
      return this.plans.find((pl) => pl.slug === "trial")
        ?.limits.tenantsPerOwner ?? null;
    let best: number | null = 0;
    for (const tenantId of owned) {
      const limit = this.currentSubscriptionSync(tenantId)
        ?.plan.limits.tenantsPerOwner;
      if (limit === null) return null;
      if (limit !== undefined && best !== null && limit > best)
        best = limit;
    }
    return best;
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
