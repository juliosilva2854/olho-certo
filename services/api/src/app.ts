import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  ApiError, badRequest, conflict, forbidden, notFound, unauthorized,
} from "./errors.js";
import {
  hashPassword, hashRefreshToken, newRefreshToken, signAccessToken,
  verifyAccessToken, verifyPassword,
} from "./security.js";
import {
  ROLES, STATIONS, TABLE_SHAPES, TABLE_STATUSES,
  type Area, type Category, type DiningTable, type Product, type Role,
  type Station, type Store, type TableShape, type TableStatus,
  type Tenant, type User,
} from "./store.js";

export interface AppConfig {
  jwtSecret: string;
  accessTokenTtlSeconds?: number; // padrão 15 min
  refreshTokenTtlDays?: number;   // padrão 30 dias
  corsOrigins?: string[];         // padrão ["http://localhost:5173"]
}

const emailSchema = z.string().trim().toLowerCase().email().max(254);
const passwordSchema = z.string().min(8).max(200);
const nameSchema = z.string().trim().min(1).max(120);
const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/);
const roleSchema = z.enum(ROLES as [Role, ...Role[]]);
const uuidSchema = z.string().uuid();

const registerSchema = z.object({
  tenantName: nameSchema,
  tenantSlug: slugSchema.optional(),
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});
const loginSchema = z.object({ email: emailSchema, password: z.string().min(1) });
const refreshSchema = z.object({ refreshToken: z.string().min(10) });
const createTenantSchema = z.object({
  name: nameSchema, slug: slugSchema.optional(),
});
const addMemberSchema = z.object({ email: emailSchema, role: roleSchema });
const patchMemberSchema = z.object({ role: roleSchema });

// ---- Catálogo e salão (fase 2) ----
const categoryNameSchema = z.string().trim().min(1).max(80);
const productNameSchema = z.string().trim().min(1).max(120);
const areaNameSchema = z.string().trim().min(1).max(80);
const tableLabelSchema = z.string().trim().min(1).max(40);
const sortOrderSchema = z.number().int().min(-100_000).max(100_000);
const stationSchema = z.enum(STATIONS as [Station, ...Station[]]);
const shapeSchema = z.enum(TABLE_SHAPES as [TableShape, ...TableShape[]]);
const tableStatusSchema = z.enum(
  TABLE_STATUSES as [TableStatus, ...TableStatus[]],
);
const seatsSchema = z.number().int().min(1).max(50);
const posSchema = z.number().finite().min(-100_000).max(100_000);

/** PATCH precisa trazer ao menos um campo conhecido. */
const nonEmptyPatch = <T extends z.ZodRawShape>(shape: T) =>
  z.object(shape).refine(
    (obj) => Object.values(obj).some((v) => v !== undefined),
    { message: "Informe ao menos um campo para atualizar" },
  );

const createCategorySchema = z.object({
  name: categoryNameSchema,
  sortOrder: sortOrderSchema.optional(),
  active: z.boolean().optional(),
});
const patchCategorySchema = nonEmptyPatch({
  name: categoryNameSchema.optional(),
  sortOrder: sortOrderSchema.optional(),
  active: z.boolean().optional(),
});

const createProductSchema = z.object({
  name: productNameSchema,
  description: z.string().trim().max(2000).nullable().optional(),
  // Centavos inteiros; teto = limite do integer do Postgres.
  priceCents: z.number().int().min(0).max(2_147_483_647),
  categoryId: uuidSchema.nullable().optional(),
  station: stationSchema.optional(),
  active: z.boolean().optional(),
});
const patchProductSchema = nonEmptyPatch({
  name: productNameSchema.optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  priceCents: z.number().int().min(0).max(2_147_483_647).optional(),
  categoryId: uuidSchema.nullable().optional(),
  station: stationSchema.optional(),
  active: z.boolean().optional(),
});
const listProductsQuerySchema = z.object({
  categoryId: uuidSchema.optional(),
  active: z.enum(["true", "false"])
    .transform((v) => v === "true").optional(),
  q: z.string().trim().max(200).optional(),
});

const createAreaSchema = z.object({
  name: areaNameSchema,
  sortOrder: sortOrderSchema.optional(),
});
const patchAreaSchema = nonEmptyPatch({
  name: areaNameSchema.optional(),
  sortOrder: sortOrderSchema.optional(),
});

const createTableSchema = z.object({
  label: tableLabelSchema,
  seats: seatsSchema.optional(),
  shape: shapeSchema.optional(),
  areaId: uuidSchema.nullable().optional(),
  posX: posSchema.optional(),
  posY: posSchema.optional(),
  status: tableStatusSchema.optional(),
  active: z.boolean().optional(),
});
const patchTableSchema = nonEmptyPatch({
  label: tableLabelSchema.optional(),
  seats: seatsSchema.optional(),
  shape: shapeSchema.optional(),
  areaId: uuidSchema.nullable().optional(),
  posX: posSchema.optional(),
  posY: posSchema.optional(),
  status: tableStatusSchema.optional(),
  active: z.boolean().optional(),
});
const listTablesQuerySchema = z.object({
  areaId: uuidSchema.optional(),
});

function slugify(name: string): string {
  const base = name
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 48) || "loja";
  return `${base}-${randomBytes(3).toString("hex")}`;
}

const publicUser = (u: User) => ({ id: u.id, email: u.email, name: u.name });
const publicTenant = (t: Tenant, role?: Role) => ({
  id: t.id, name: t.name, slug: t.slug, ...(role ? { role } : {}),
});
const publicCategory = (c: Category) => ({
  id: c.id, name: c.name, sortOrder: c.sortOrder, active: c.active,
  productCount: c.productCount,
  createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
});
const publicProduct = (p: Product) => ({
  id: p.id, categoryId: p.categoryId, name: p.name,
  description: p.description, priceCents: p.priceCents, station: p.station,
  active: p.active,
  createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
});
const publicArea = (a: Area) => ({
  id: a.id, name: a.name, sortOrder: a.sortOrder, tableCount: a.tableCount,
  createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString(),
});
const publicTable = (t: DiningTable) => ({
  id: t.id, areaId: t.areaId, label: t.label, seats: t.seats,
  shape: t.shape, posX: t.posX, posY: t.posY, status: t.status,
  active: t.active,
  createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString(),
});

export function buildApp(store: Store, config: AppConfig): FastifyInstance {
  const accessTtl = config.accessTokenTtlSeconds ?? 15 * 60;
  const refreshTtlMs = (config.refreshTokenTtlDays ?? 30) * 24 * 3600 * 1000;
  const app = Fastify({ logger: false });

  // CORS manual (sem dependência nova): o web dev roda em outra origem
  // (http://localhost:5173) e chama a API com Authorization: Bearer.
  // Só origens da lista (CORS_ORIGINS) recebem os headers; preflight
  // (OPTIONS) responde 204 sem exigir autenticação.
  const corsOrigins = config.corsOrigins ?? ["http://localhost:5173"];
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && corsOrigins.includes(origin)) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Vary", "Origin");
      reply.header(
        "Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS",
      );
      reply.header(
        "Access-Control-Allow-Headers", "Authorization, Content-Type",
      );
      reply.header("Access-Control-Max-Age", "86400");
    }
    const isPreflight = req.method === "OPTIONS" && origin !== undefined &&
      req.headers["access-control-request-method"] !== undefined;
    if (isPreflight) return reply.status(204).send();
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ApiError) {
      return reply.status(err.status).send({
        error: { code: err.code, message: err.message, details: err.details },
      });
    }
    if (err instanceof z.ZodError) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: "Dados inválidos",
          details: err.issues.map((i) => ({
            path: i.path.join("."), message: i.message,
          })),
        },
      });
    }
    app.log.error(err);
    return reply.status(500).send({
      error: { code: "internal_error", message: "Erro interno" },
    });
  });

  async function issueTokens(userId: string) {
    const accessToken = signAccessToken(userId, config.jwtSecret, accessTtl);
    const { token, hash } = newRefreshToken();
    await store.createRefreshToken(
      userId, hash, new Date(Date.now() + refreshTtlMs),
    );
    return { accessToken, refreshToken: token, tokenType: "Bearer" as const,
             expiresIn: accessTtl };
  }

  async function requireUser(req: FastifyRequest): Promise<User> {
    const header = req.headers.authorization ?? "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) throw unauthorized();
    const claims = verifyAccessToken(token, config.jwtSecret);
    if (!claims) throw unauthorized("Token inválido ou expirado");
    const user = await store.findUserById(claims.userId);
    if (!user) throw unauthorized("Usuário não existe mais");
    return user;
  }

  /**
   * Resolve tenant + papel a partir da membership do usuário autenticado.
   * Nunca confia em tenant_id do cliente: quem não é membro recebe 404.
   */
  async function requireMembership(req: FastifyRequest, tenantId: string) {
    const user = await requireUser(req);
    if (!uuidSchema.safeParse(tenantId).success) throw notFound();
    const membership = await store.getMembership(tenantId, user.id);
    if (!membership) throw notFound("Estabelecimento não encontrado");
    return { user, membership };
  }

  /** Escrita em catálogo/salão: só owner/manager (leitura é de qualquer membro). */
  async function requireWriter(req: FastifyRequest, tenantId: string) {
    const { user, membership } = await requireMembership(req, tenantId);
    if (membership.role !== "owner" && membership.role !== "manager")
      throw forbidden("Só owner ou manager pode fazer alterações");
    return { user, membership };
  }

  // Rate-limit simples de login (por processo; Redis quando escalar).
  const loginAttempts = new Map<string, { count: number; resetAt: number }>();
  function checkLoginRate(key: string) {
    const now = Date.now();
    const entry = loginAttempts.get(key);
    if (!entry || entry.resetAt <= now) {
      loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
      return;
    }
    entry.count += 1;
    if (entry.count > 10)
      throw new ApiError(429, "rate_limited",
        "Muitas tentativas de login; tente novamente em alguns minutos");
  }

  app.get("/health", async (_req, reply) => {
    const db = await store.ping();
    return reply.status(db ? 200 : 503).send({
      status: db ? "ok" : "degraded", database: db ? "ok" : "unreachable",
    });
  });

  app.post("/auth/register", async (req, reply) => {
    const body = registerSchema.parse(req.body);
    const { user, tenant, membership } = await store.createAccount({
      tenantName: body.tenantName,
      tenantSlug: body.tenantSlug ?? slugify(body.tenantName),
      email: body.email,
      name: body.name,
      passwordHash: await hashPassword(body.password),
    });
    await store.audit(tenant.id, user.id, "auth.register");
    const tokens = await issueTokens(user.id);
    return reply.status(201).send({
      user: publicUser(user),
      tenant: publicTenant(tenant, membership.role),
      ...tokens,
    });
  });

  app.post("/auth/login", async (req) => {
    const body = loginSchema.parse(req.body);
    checkLoginRate(`${req.ip}:${body.email}`);
    const user = await store.findUserByEmail(body.email);
    // Erro genérico: não revela se o e-mail existe.
    if (!user || !(await verifyPassword(body.password, user.passwordHash)))
      throw unauthorized("E-mail ou senha inválidos");
    await store.audit(null, user.id, "auth.login");
    const tenants = await store.listTenantsForUser(user.id);
    return {
      user: publicUser(user),
      tenants: tenants.map(({ tenant, role }) => publicTenant(tenant, role)),
      ...(await issueTokens(user.id)),
    };
  });

  app.post("/auth/refresh", async (req) => {
    const body = refreshSchema.parse(req.body);
    const record = await store.findRefreshTokenByHash(
      hashRefreshToken(body.refreshToken),
    );
    if (!record) throw unauthorized("Refresh token inválido");
    if (record.revokedAt) {
      // Reuso de token já rotacionado/revogado: possível roubo.
      await store.revokeAllRefreshTokens(record.userId);
      await store.audit(null, record.userId, "auth.refresh_reuse_detected");
      throw unauthorized("Sessão revogada; faça login novamente");
    }
    if (record.expiresAt.getTime() <= Date.now())
      throw unauthorized("Refresh token expirado; faça login novamente");
    const { token, hash } = newRefreshToken();
    const replacement = await store.createRefreshToken(
      record.userId, hash, new Date(Date.now() + refreshTtlMs),
    );
    await store.revokeRefreshToken(record.id, replacement.id);
    return {
      accessToken: signAccessToken(record.userId, config.jwtSecret, accessTtl),
      refreshToken: token, tokenType: "Bearer" as const, expiresIn: accessTtl,
    };
  });

  app.post("/auth/logout", async (req, reply) => {
    const body = refreshSchema.parse(req.body);
    const record = await store.findRefreshTokenByHash(
      hashRefreshToken(body.refreshToken),
    );
    if (record && !record.revokedAt) {
      await store.revokeRefreshToken(record.id);
      await store.audit(null, record.userId, "auth.logout");
    }
    return reply.status(204).send();
  });

  app.get("/me", async (req) => {
    const user = await requireUser(req);
    const tenants = await store.listTenantsForUser(user.id);
    return {
      user: publicUser(user),
      tenants: tenants.map(({ tenant, role }) => publicTenant(tenant, role)),
    };
  });

  app.get("/tenants", async (req) => {
    const user = await requireUser(req);
    const tenants = await store.listTenantsForUser(user.id);
    return {
      tenants: tenants.map(({ tenant, role }) => publicTenant(tenant, role)),
    };
  });

  app.post("/tenants", async (req, reply) => {
    const user = await requireUser(req);
    const body = createTenantSchema.parse(req.body);
    const { tenant, membership } = await store.createTenantForUser(
      user.id, body.name, body.slug ?? slugify(body.name),
    );
    await store.audit(tenant.id, user.id, "tenant.create");
    return reply.status(201).send({ tenant: publicTenant(tenant, membership.role) });
  });

  app.get<{ Params: { id: string } }>("/tenants/:id/members", async (req) => {
    await requireMembership(req, req.params.id);
    const members = await store.listMembers(req.params.id);
    return {
      members: members.map((m) => ({
        user: m.user, role: m.role, joinedAt: m.createdAt.toISOString(),
      })),
    };
  });

  app.post<{ Params: { id: string } }>("/tenants/:id/members", async (req, reply) => {
    const { user, membership } = await requireMembership(req, req.params.id);
    if (membership.role !== "owner" && membership.role !== "manager")
      throw forbidden("Só owner ou manager gerencia membros");
    const body = addMemberSchema.parse(req.body);
    if (body.role === "owner" && membership.role !== "owner")
      throw forbidden("Só owner pode conceder o papel owner");
    const member = await store.addMemberByEmail(req.params.id, body.email, body.role);
    if (!member)
      throw notFound(
        "Nenhuma conta com este e-mail; peça para a pessoa se cadastrar primeiro",
      );
    await store.audit(req.params.id, user.id, "member.add",
      { memberUserId: member.user.id, role: body.role });
    return reply.status(201).send({
      member: { user: member.user, role: member.role,
                joinedAt: member.createdAt.toISOString() },
    });
  });

  app.patch<{ Params: { id: string; userId: string } }>(
    "/tenants/:id/members/:userId", async (req) => {
      const { user, membership } = await requireMembership(req, req.params.id);
      if (membership.role !== "owner" && membership.role !== "manager")
        throw forbidden("Só owner ou manager gerencia membros");
      const body = patchMemberSchema.parse(req.body);
      const target = await store.getMembership(req.params.id, req.params.userId);
      if (!target) throw notFound("Membro não encontrado");
      if ((target.role === "owner" || body.role === "owner") &&
          membership.role !== "owner")
        throw forbidden("Só owner pode alterar o papel owner");
      if (target.role === "owner" && body.role !== "owner" &&
          (await store.countOwners(req.params.id)) <= 1)
        throw conflict("O último owner não pode ser rebaixado");
      await store.updateMemberRole(req.params.id, req.params.userId, body.role);
      await store.audit(req.params.id, user.id, "member.role_update",
        { memberUserId: req.params.userId, from: target.role, to: body.role });
      const members = await store.listMembers(req.params.id);
      const updated = members.find((m) => m.user.id === req.params.userId)!;
      return { member: { user: updated.user, role: updated.role,
                         joinedAt: updated.createdAt.toISOString() } };
    },
  );

  app.delete<{ Params: { id: string; userId: string } }>(
    "/tenants/:id/members/:userId", async (req, reply) => {
      const { user, membership } = await requireMembership(req, req.params.id);
      const isSelf = req.params.userId === user.id;
      if (!isSelf && membership.role !== "owner" && membership.role !== "manager")
        throw forbidden("Só owner ou manager remove membros");
      const target = await store.getMembership(req.params.id, req.params.userId);
      if (!target) throw notFound("Membro não encontrado");
      if (target.role === "owner" && membership.role !== "owner")
        throw forbidden("Só owner pode remover um owner");
      if (target.role === "owner" &&
          (await store.countOwners(req.params.id)) <= 1)
        throw conflict("O último owner não pode ser removido");
      await store.removeMember(req.params.id, req.params.userId);
      await store.audit(req.params.id, user.id, "member.remove",
        { memberUserId: req.params.userId });
      return reply.status(204).send();
    },
  );

  // ---- Catálogo e salão (fase 2) ----
  // Leitura: qualquer membro. Escrita: owner/manager. Não-membro: 404.

  type TenantParams = { tenantId: string };
  type TenantResourceParams = { tenantId: string; id: string };

  /** Id malformado ou de outro tenant = não encontrado (não vaza). */
  function requireUuidId(id: string, message: string) {
    if (!uuidSchema.safeParse(id).success) throw notFound(message);
  }

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/categories", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const categories = await store.listCategories(req.params.tenantId);
      return { categories: categories.map(publicCategory) };
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/categories", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = createCategorySchema.parse(req.body);
      const category = await store.createCategory(req.params.tenantId, {
        name: body.name,
        sortOrder: body.sortOrder ?? 0,
        active: body.active ?? true,
      });
      await store.audit(req.params.tenantId, user.id, "category.create",
        { categoryId: category.id, name: category.name });
      return reply.status(201).send({ category: publicCategory(category) });
    },
  );

  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/categories/:id", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Categoria não encontrada");
      const body = patchCategorySchema.parse(req.body);
      const category = await store.updateCategory(
        req.params.tenantId, req.params.id, body,
      );
      if (!category) throw notFound("Categoria não encontrada");
      await store.audit(req.params.tenantId, user.id, "category.update",
        { categoryId: category.id, fields: Object.keys(body) });
      return { category: publicCategory(category) };
    },
  );

  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/categories/:id", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Categoria não encontrada");
      // Com produtos -> 409 (store): desative a categoria em vez de excluir.
      const deleted = await store.deleteCategory(
        req.params.tenantId, req.params.id,
      );
      if (!deleted) throw notFound("Categoria não encontrada");
      await store.audit(req.params.tenantId, user.id, "category.delete",
        { categoryId: req.params.id });
      return reply.status(204).send();
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/products", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const query = listProductsQuerySchema.parse(req.query);
      const products = await store.listProducts(req.params.tenantId, query);
      return { products: products.map(publicProduct) };
    },
  );

  /** categoryId precisa existir NESTE tenant; outro tenant = 404. */
  async function requireCategoryInTenant(
    tenantId: string, categoryId: string | null | undefined,
  ) {
    if (categoryId == null) return;
    const category = await store.getCategory(tenantId, categoryId);
    if (!category) throw notFound("Categoria não encontrada");
  }

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/products", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = createProductSchema.parse(req.body);
      await requireCategoryInTenant(req.params.tenantId, body.categoryId);
      const product = await store.createProduct(req.params.tenantId, {
        categoryId: body.categoryId ?? null,
        name: body.name,
        description: body.description ?? "",
        priceCents: body.priceCents,
        station: body.station ?? "kitchen",
        active: body.active ?? true,
      });
      await store.audit(req.params.tenantId, user.id, "product.create",
        { productId: product.id, name: product.name });
      return reply.status(201).send({ product: publicProduct(product) });
    },
  );

  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/products/:id", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Produto não encontrado");
      const body = patchProductSchema.parse(req.body);
      await requireCategoryInTenant(req.params.tenantId, body.categoryId);
      const product = await store.updateProduct(req.params.tenantId,
        req.params.id, {
          ...body,
          // null limpa a descrição; ausente (undefined) não mexe.
          description: body.description === null ? "" : body.description,
        });
      if (!product) throw notFound("Produto não encontrado");
      await store.audit(req.params.tenantId, user.id, "product.update",
        { productId: product.id, fields: Object.keys(body) });
      return { product: publicProduct(product) };
    },
  );

  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/products/:id", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Produto não encontrado");
      const deleted = await store.deleteProduct(
        req.params.tenantId, req.params.id,
      );
      if (!deleted) throw notFound("Produto não encontrado");
      await store.audit(req.params.tenantId, user.id, "product.delete",
        { productId: req.params.id });
      return reply.status(204).send();
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/areas", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const areas = await store.listAreas(req.params.tenantId);
      return { areas: areas.map(publicArea) };
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/areas", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = createAreaSchema.parse(req.body);
      const area = await store.createArea(req.params.tenantId, {
        name: body.name,
        sortOrder: body.sortOrder ?? 0,
      });
      await store.audit(req.params.tenantId, user.id, "area.create",
        { areaId: area.id, name: area.name });
      return reply.status(201).send({ area: publicArea(area) });
    },
  );

  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/areas/:id", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Área não encontrada");
      const body = patchAreaSchema.parse(req.body);
      const area = await store.updateArea(
        req.params.tenantId, req.params.id, body,
      );
      if (!area) throw notFound("Área não encontrada");
      await store.audit(req.params.tenantId, user.id, "area.update",
        { areaId: area.id, fields: Object.keys(body) });
      return { area: publicArea(area) };
    },
  );

  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/areas/:id", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Área não encontrada");
      // Com mesas -> 409 (store): mova/exclua as mesas antes.
      const deleted = await store.deleteArea(
        req.params.tenantId, req.params.id,
      );
      if (!deleted) throw notFound("Área não encontrada");
      await store.audit(req.params.tenantId, user.id, "area.delete",
        { areaId: req.params.id });
      return reply.status(204).send();
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/tables", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const query = listTablesQuerySchema.parse(req.query);
      const tables = await store.listTables(req.params.tenantId, query);
      return { tables: tables.map(publicTable) };
    },
  );

  /** areaId precisa existir NESTE tenant; outro tenant = 404. */
  async function requireAreaInTenant(
    tenantId: string, areaId: string | null | undefined,
  ) {
    if (areaId == null) return;
    const area = await store.getArea(tenantId, areaId);
    if (!area) throw notFound("Área não encontrada");
  }

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/tables", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = createTableSchema.parse(req.body);
      await requireAreaInTenant(req.params.tenantId, body.areaId);
      const table = await store.createTable(req.params.tenantId, {
        areaId: body.areaId ?? null,
        label: body.label,
        seats: body.seats ?? 4,
        shape: body.shape ?? "square",
        posX: body.posX ?? 0,
        posY: body.posY ?? 0,
        status: body.status ?? "free",
        active: body.active ?? true,
      });
      await store.audit(req.params.tenantId, user.id, "table.create",
        { tableId: table.id, label: table.label });
      return reply.status(201).send({ table: publicTable(table) });
    },
  );

  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/tables/:id", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Mesa não encontrada");
      const body = patchTableSchema.parse(req.body);
      await requireAreaInTenant(req.params.tenantId, body.areaId);
      const table = await store.updateTable(
        req.params.tenantId, req.params.id, body,
      );
      if (!table) throw notFound("Mesa não encontrada");
      await store.audit(req.params.tenantId, user.id, "table.update",
        { tableId: table.id, fields: Object.keys(body) });
      return { table: publicTable(table) };
    },
  );

  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/tables/:id", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Mesa não encontrada");
      const deleted = await store.deleteTable(
        req.params.tenantId, req.params.id,
      );
      if (!deleted) throw notFound("Mesa não encontrada");
      await store.audit(req.params.tenantId, user.id, "table.delete",
        { tableId: req.params.id });
      return reply.status(204).send();
    },
  );

  return app;
}
