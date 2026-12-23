import pg from "pg";
import { conflict, notFound } from "./errors.js";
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

type Row = Record<string, any>;
const toUser = (r: Row): User => ({
  id: r.id, email: r.email, name: r.name,
  passwordHash: r.password_hash, createdAt: r.created_at,
});
const toTenant = (r: Row): Tenant => ({
  id: r.id, name: r.name, slug: r.slug, createdAt: r.created_at,
});
const toMembership = (r: Row): Membership => ({
  tenantId: r.tenant_id, userId: r.user_id, role: r.role,
  createdAt: r.created_at,
});
const toRefresh = (r: Row): RefreshTokenRecord => ({
  id: r.id, userId: r.user_id, tokenHash: r.token_hash,
  expiresAt: r.expires_at, revokedAt: r.revoked_at,
  replacedById: r.replaced_by_id, createdAt: r.created_at,
});

const toCategory = (r: Row): Category => ({
  id: r.id, tenantId: r.tenant_id, name: r.name,
  sortOrder: r.sort_order, active: r.active,
  productCount: r.product_count ?? 0,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toProduct = (r: Row): Product => ({
  id: r.id, tenantId: r.tenant_id, categoryId: r.category_id,
  name: r.name, description: r.description, priceCents: r.price_cents,
  station: r.station, active: r.active,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toArea = (r: Row): Area => ({
  id: r.id, tenantId: r.tenant_id, name: r.name,
  sortOrder: r.sort_order, tableCount: r.table_count ?? 0,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toTable = (r: Row): DiningTable => ({
  id: r.id, tenantId: r.tenant_id, areaId: r.area_id, label: r.label,
  seats: r.seats, shape: r.shape, posX: r.pos_x, posY: r.pos_y,
  status: r.status, active: r.active,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

function mapUniqueViolation(err: unknown): never {
  const e = err as { code?: string; constraint?: string };
  if (e.code === "23505") {
    if (e.constraint?.includes("categories"))
      throw conflict(DUPLICATE_CATEGORY_MSG);
    if (e.constraint?.includes("dining_areas"))
      throw conflict(DUPLICATE_AREA_MSG);
    if (e.constraint?.includes("dining_tables"))
      throw conflict(DUPLICATE_TABLE_MSG);
    if (e.constraint?.includes("email")) throw conflict("E-mail já cadastrado");
    if (e.constraint?.includes("slug"))
      throw conflict("Slug de estabelecimento já em uso");
    throw conflict("Registro já existe");
  }
  // FK composta (tenant_id, category_id/area_id): referência de outro
  // tenant ou inexistente. A rota já valida antes; isto é a rede de
  // segurança para corrida entre a validação e a escrita.
  if (e.code === "23503") {
    if (e.constraint?.includes("category"))
      throw notFound("Categoria não encontrada");
    if (e.constraint?.includes("area"))
      throw notFound("Área não encontrada");
  }
  throw err;
}

/**
 * Monta o SET de um UPDATE parcial a partir de um mapa campo→coluna.
 * Chave undefined = não mexer (null é valor válido). Retorna null se o
 * patch não tiver nenhum campo (a rota já barra patch vazio com 400).
 */
function buildUpdate(
  patch: Record<string, unknown>,
  columns: Record<string, string>,
  startAt: number,
): { set: string; values: unknown[] } | null {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [field, column] of Object.entries(columns)) {
    if (patch[field] === undefined) continue;
    values.push(patch[field]);
    sets.push(`${column} = $${startAt + values.length - 1}`);
  }
  if (sets.length === 0) return null;
  return { set: sets.join(", "), values };
}

export class PgStore implements Store {
  private pool: pg.Pool;
  constructor(databaseUrl: string) {
    this.pool = new pg.Pool({ connectionString: databaseUrl });
  }
  async close() { await this.pool.end(); }

  async ping() {
    try {
      await this.pool.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  private async tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async createAccount(input: {
    tenantName: string; tenantSlug: string; email: string;
    name: string; passwordHash: string;
  }) {
    try {
      return await this.tx(async (c) => {
        const user = toUser((await c.query(
          `INSERT INTO users (email, name, password_hash)
           VALUES ($1,$2,$3) RETURNING *`,
          [input.email, input.name, input.passwordHash],
        )).rows[0]);
        const tenant = toTenant((await c.query(
          `INSERT INTO tenants (name, slug) VALUES ($1,$2) RETURNING *`,
          [input.tenantName, input.tenantSlug],
        )).rows[0]);
        const membership = toMembership((await c.query(
          `INSERT INTO memberships (tenant_id, user_id, role)
           VALUES ($1,$2,'owner') RETURNING *`,
          [tenant.id, user.id],
        )).rows[0]);
        return { user, tenant, membership };
      });
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async findUserByEmail(email: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE lower(email) = lower($1)", [email],
    );
    return rows[0] ? toUser(rows[0]) : null;
  }
  async findUserById(id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE id = $1", [id],
    );
    return rows[0] ? toUser(rows[0]) : null;
  }

  async listTenantsForUser(userId: string) {
    const { rows } = await this.pool.query(
      `SELECT t.*, m.role FROM memberships m
       JOIN tenants t ON t.id = m.tenant_id
       WHERE m.user_id = $1 ORDER BY t.name`,
      [userId],
    );
    return rows.map((r: Row) => ({ tenant: toTenant(r), role: r.role as Role }));
  }

  async createTenantForUser(userId: string, name: string, slug: string) {
    try {
      return await this.tx(async (c) => {
        const tenant = toTenant((await c.query(
          `INSERT INTO tenants (name, slug) VALUES ($1,$2) RETURNING *`,
          [name, slug],
        )).rows[0]);
        const membership = toMembership((await c.query(
          `INSERT INTO memberships (tenant_id, user_id, role)
           VALUES ($1,$2,'owner') RETURNING *`,
          [tenant.id, userId],
        )).rows[0]);
        return { tenant, membership };
      });
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async getMembership(tenantId: string, userId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM memberships WHERE tenant_id = $1 AND user_id = $2",
      [tenantId, userId],
    );
    return rows[0] ? toMembership(rows[0]) : null;
  }

  async listMembers(tenantId: string): Promise<MemberView[]> {
    const { rows } = await this.pool.query(
      `SELECT u.id, u.email, u.name, m.role, m.created_at
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = $1 ORDER BY u.name`,
      [tenantId],
    );
    return rows.map((r: Row) => ({
      user: { id: r.id, email: r.email, name: r.name },
      role: r.role, createdAt: r.created_at,
    }));
  }

  async addMemberByEmail(tenantId: string, email: string, role: Role) {
    const user = await this.findUserByEmail(email);
    if (!user) return null;
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO memberships (tenant_id, user_id, role)
         VALUES ($1,$2,$3) RETURNING *`,
        [tenantId, user.id, role],
      );
      return {
        user: { id: user.id, email: user.email, name: user.name },
        role, createdAt: rows[0].created_at,
      };
    } catch (err) {
      const e = err as { code?: string };
      if (e.code === "23505")
        throw conflict("Usuário já é membro deste estabelecimento");
      throw err;
    }
  }

  async updateMemberRole(tenantId: string, userId: string, role: Role) {
    const { rowCount } = await this.pool.query(
      `UPDATE memberships SET role = $3, updated_at = now()
       WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, userId, role],
    );
    return (rowCount ?? 0) > 0;
  }

  async removeMember(tenantId: string, userId: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM memberships WHERE tenant_id = $1 AND user_id = $2",
      [tenantId, userId],
    );
    return (rowCount ?? 0) > 0;
  }

  async countOwners(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT count(*)::int AS n FROM memberships
       WHERE tenant_id = $1 AND role = 'owner'`,
      [tenantId],
    );
    return rows[0].n as number;
  }

  async createRefreshToken(userId: string, tokenHash: string, expiresAt: Date) {
    const { rows } = await this.pool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
       VALUES ($1,$2,$3) RETURNING *`,
      [userId, tokenHash, expiresAt],
    );
    return toRefresh(rows[0]);
  }

  async findRefreshTokenByHash(hash: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM refresh_tokens WHERE token_hash = $1", [hash],
    );
    return rows[0] ? toRefresh(rows[0]) : null;
  }

  async revokeRefreshToken(id: string, replacedById?: string) {
    await this.pool.query(
      `UPDATE refresh_tokens
       SET revoked_at = now(), replaced_by_id = $2
       WHERE id = $1 AND revoked_at IS NULL`,
      [id, replacedById ?? null],
    );
  }

  async revokeAllRefreshTokens(userId: string) {
    await this.pool.query(
      `UPDATE refresh_tokens SET revoked_at = now()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
  }

  // ---- Catálogo e salão (fase 2) ----
  // tenant_id em toda query; FKs compostas protegem cruzamento entre
  // tenants e os índices lower(...) da 0003 dão unicidade case-insensitive.

  async listCategories(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT c.*, count(p.id)::int AS product_count
       FROM categories c
       LEFT JOIN products p
         ON p.tenant_id = c.tenant_id AND p.category_id = c.id
       WHERE c.tenant_id = $1
       GROUP BY c.id
       ORDER BY c.sort_order, lower(c.name)`,
      [tenantId],
    );
    return rows.map(toCategory);
  }

  async getCategory(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      `SELECT c.*,
         (SELECT count(*)::int FROM products p
          WHERE p.tenant_id = c.tenant_id AND p.category_id = c.id)
           AS product_count
       FROM categories c WHERE c.tenant_id = $1 AND c.id = $2`,
      [tenantId, id],
    );
    return rows[0] ? toCategory(rows[0]) : null;
  }

  async createCategory(tenantId: string, input: CategoryInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO categories (tenant_id, name, sort_order, active)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [tenantId, input.name, input.sortOrder, input.active],
      );
      return toCategory(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async updateCategory(tenantId: string, id: string, patch: CategoryPatch) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { name: "name", sortOrder: "sort_order", active: "active" }, 3,
    );
    if (!upd) return this.getCategory(tenantId, id);
    try {
      const { rows } = await this.pool.query(
        `UPDATE categories SET ${upd.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...upd.values],
      );
      if (!rows[0]) return null;
      return this.getCategory(tenantId, id);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async deleteCategory(tenantId: string, id: string) {
    // DELETE atômico só se não houver produtos (FK é SET NULL, então sem
    // o NOT EXISTS os produtos seriam silenciosamente descategorizados).
    const { rowCount } = await this.pool.query(
      `DELETE FROM categories c
       WHERE c.tenant_id = $1 AND c.id = $2
         AND NOT EXISTS (
           SELECT 1 FROM products p
           WHERE p.tenant_id = c.tenant_id AND p.category_id = c.id)`,
      [tenantId, id],
    );
    if ((rowCount ?? 0) > 0) return true;
    if (await this.getCategory(tenantId, id))
      throw conflict(CATEGORY_HAS_PRODUCTS_MSG);
    return false;
  }

  async listProducts(tenantId: string, filters: ProductFilters) {
    const where = ["tenant_id = $1"];
    const values: unknown[] = [tenantId];
    if (filters.categoryId !== undefined) {
      values.push(filters.categoryId);
      where.push(`category_id = $${values.length}`);
    }
    if (filters.active !== undefined) {
      values.push(filters.active);
      where.push(`active = $${values.length}`);
    }
    if (filters.q) {
      // Escapa curingas do LIKE para a busca ser literal.
      const escaped = filters.q.replace(/[\\%_]/g, "\\$&");
      values.push(`%${escaped}%`);
      where.push(
        `(name ILIKE $${values.length} OR description ILIKE $${values.length})`,
      );
    }
    const { rows } = await this.pool.query(
      `SELECT * FROM products WHERE ${where.join(" AND ")}
       ORDER BY lower(name)`,
      values,
    );
    return rows.map(toProduct);
  }

  async createProduct(tenantId: string, input: ProductInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO products
           (tenant_id, category_id, name, description, price_cents,
            station, active)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [tenantId, input.categoryId, input.name, input.description,
         input.priceCents, input.station, input.active],
      );
      return toProduct(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async updateProduct(tenantId: string, id: string, patch: ProductPatch) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { categoryId: "category_id", name: "name",
        description: "description", priceCents: "price_cents",
        station: "station", active: "active" }, 3,
    );
    if (!upd) {
      const { rows } = await this.pool.query(
        "SELECT * FROM products WHERE tenant_id = $1 AND id = $2",
        [tenantId, id],
      );
      return rows[0] ? toProduct(rows[0]) : null;
    }
    try {
      const { rows } = await this.pool.query(
        `UPDATE products SET ${upd.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...upd.values],
      );
      return rows[0] ? toProduct(rows[0]) : null;
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async deleteProduct(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM products WHERE tenant_id = $1 AND id = $2",
      [tenantId, id],
    );
    return (rowCount ?? 0) > 0;
  }

  async listAreas(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT a.*, count(t.id)::int AS table_count
       FROM dining_areas a
       LEFT JOIN dining_tables t
         ON t.tenant_id = a.tenant_id AND t.area_id = a.id
       WHERE a.tenant_id = $1
       GROUP BY a.id
       ORDER BY a.sort_order, lower(a.name)`,
      [tenantId],
    );
    return rows.map(toArea);
  }

  async getArea(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      `SELECT a.*,
         (SELECT count(*)::int FROM dining_tables t
          WHERE t.tenant_id = a.tenant_id AND t.area_id = a.id)
           AS table_count
       FROM dining_areas a WHERE a.tenant_id = $1 AND a.id = $2`,
      [tenantId, id],
    );
    return rows[0] ? toArea(rows[0]) : null;
  }

  async createArea(tenantId: string, input: AreaInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO dining_areas (tenant_id, name, sort_order)
         VALUES ($1,$2,$3) RETURNING *`,
        [tenantId, input.name, input.sortOrder],
      );
      return toArea(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async updateArea(tenantId: string, id: string, patch: AreaPatch) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { name: "name", sortOrder: "sort_order" }, 3,
    );
    if (!upd) return this.getArea(tenantId, id);
    try {
      const { rows } = await this.pool.query(
        `UPDATE dining_areas SET ${upd.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...upd.values],
      );
      if (!rows[0]) return null;
      return this.getArea(tenantId, id);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async deleteArea(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      `DELETE FROM dining_areas a
       WHERE a.tenant_id = $1 AND a.id = $2
         AND NOT EXISTS (
           SELECT 1 FROM dining_tables t
           WHERE t.tenant_id = a.tenant_id AND t.area_id = a.id)`,
      [tenantId, id],
    );
    if ((rowCount ?? 0) > 0) return true;
    if (await this.getArea(tenantId, id))
      throw conflict(AREA_HAS_TABLES_MSG);
    return false;
  }

  async listTables(tenantId: string, filters: TableFilters) {
    const where = ["tenant_id = $1"];
    const values: unknown[] = [tenantId];
    if (filters.areaId !== undefined) {
      values.push(filters.areaId);
      where.push(`area_id = $${values.length}`);
    }
    const { rows } = await this.pool.query(
      `SELECT * FROM dining_tables WHERE ${where.join(" AND ")}
       ORDER BY lower(label)`,
      values,
    );
    return rows.map(toTable);
  }

  async createTable(tenantId: string, input: TableInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO dining_tables
           (tenant_id, area_id, label, seats, shape, pos_x, pos_y,
            status, active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [tenantId, input.areaId, input.label, input.seats, input.shape,
         input.posX, input.posY, input.status, input.active],
      );
      return toTable(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async updateTable(tenantId: string, id: string, patch: TablePatch) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { areaId: "area_id", label: "label", seats: "seats",
        shape: "shape", posX: "pos_x", posY: "pos_y",
        status: "status", active: "active" }, 3,
    );
    if (!upd) {
      const { rows } = await this.pool.query(
        "SELECT * FROM dining_tables WHERE tenant_id = $1 AND id = $2",
        [tenantId, id],
      );
      return rows[0] ? toTable(rows[0]) : null;
    }
    try {
      const { rows } = await this.pool.query(
        `UPDATE dining_tables SET ${upd.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...upd.values],
      );
      return rows[0] ? toTable(rows[0]) : null;
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async deleteTable(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM dining_tables WHERE tenant_id = $1 AND id = $2",
      [tenantId, id],
    );
    return (rowCount ?? 0) > 0;
  }

  async audit(
    tenantId: string | null, userId: string | null, action: string,
    metadata: Record<string, unknown> = {},
  ) {
    await this.pool.query(
      `INSERT INTO audit_log (tenant_id, user_id, action, metadata)
       VALUES ($1,$2,$3,$4)`,
      [tenantId, userId, action, JSON.stringify(metadata)],
    );
  }
}
