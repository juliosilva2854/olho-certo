import { randomUUID } from "node:crypto";
import { conflict } from "./errors.js";
import {
  AREA_HAS_TABLES_MSG, CATEGORY_HAS_PRODUCTS_MSG, DUPLICATE_AREA_MSG,
  DUPLICATE_CATEGORY_MSG, DUPLICATE_TABLE_MSG,
} from "./store.js";
import type {
  Area, AreaInput, AreaPatch, Category, CategoryInput, CategoryPatch,
  DiningTable, MemberView, Membership, Product, ProductFilters,
  ProductInput, ProductPatch, RefreshTokenRecord, Role, Store, TableFilters,
  TableInput, TablePatch, Tenant, User,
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
      passwordHash: input.passwordHash, createdAt: now,
    };
    const tenant: Tenant = {
      id: randomUUID(), name: input.tenantName, slug: input.tenantSlug,
      createdAt: now,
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
    const tenant: Tenant = { id: randomUUID(), name, slug, createdAt: now };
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
    return this.tables.length < before;
  }

  async audit(
    tenantId: string | null, userId: string | null, action: string,
    metadata: Record<string, unknown> = {},
  ) {
    this.auditLog.push({ tenantId, userId, action, metadata, at: new Date() });
  }
}
