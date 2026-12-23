// Chamadas tipadas aos recursos da fase 2 (catálogo + salão) e equipe.
// Todas as rotas são escopadas pelo tenant: /tenants/:tid/...

import { api, unwrapItem, unwrapList } from "./api";
import type {
  Area,
  Category,
  DiningTable,
  Member,
  Product,
  Role,
  Station,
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
