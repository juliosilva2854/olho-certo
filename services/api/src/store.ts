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
}
