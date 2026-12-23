import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  ApiError, badRequest, conflict, forbidden, notFound, unauthorized,
} from "./errors.js";
import {
  hashOpaqueToken, hashPassword, hashRefreshToken, newOpaqueToken,
  newRefreshToken, signAccessToken, signEventTicket, verifyAccessToken,
  verifyEventTicket, verifyPassword,
} from "./security.js";
import { EventBus } from "./events.js";
import {
  ITEM_STATUSES, ORDER_STATUSES, ORDER_TYPES, PAYMENT_METHODS, ROLES,
  STATIONS, TABLE_SHAPES, TABLE_STATUSES,
  type Area, type CashMovement, type CashSession, type Category,
  type DiningTable, type ItemStatus, type OrderDetailView, type OrderItem,
  type OrderType, type OrderView, type Payment, type PaymentMethod,
  type Product, type Role, type Station, type Store, type TableShape,
  type TableStatus, type Tenant, type User,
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


// ---- Pedidos/PDV/KDS/caixa/QR (fase 3) ----
const moneyCentsSchema = z.number().int().min(0).max(2_147_483_647);
const percentSchema = z.number().finite().min(0).max(100);
const quantitySchema = z.number().int().min(1).max(999);
const noteSchema = z.string().trim().max(500).nullable().optional();
const orderTypeSchema = z.enum(ORDER_TYPES as [OrderType, ...OrderType[]]);
const paymentMethodSchema = z.enum(
  PAYMENT_METHODS as [PaymentMethod, ...PaymentMethod[]]);

const createOrderSchema = z.object({
  type: orderTypeSchema,
  tableId: uuidSchema.nullable().optional(),
  customerName: z.string().trim().min(1).max(120).nullable().optional(),
});
const listOrdersQuerySchema = z.object({
  status: z.enum(ORDER_STATUSES as ["open", "closed", "cancelled"])
    .optional(),
});
const addItemSchema = z.object({
  productId: uuidSchema,
  quantity: quantitySchema,
  note: noteSchema,
});
const transferOrderSchema = z.object({ tableId: uuidSchema });
const closeOrderSchema = z.object({
  discountPercent: percentSchema.nullable().optional(),
  discountCents: moneyCentsSchema.nullable().optional(),
  serviceFeePercent: percentSchema.nullable().optional(),
  splitCount: z.number().int().min(1).max(100).optional(),
  payments: z.array(z.object({
    method: paymentMethodSchema,
    amountCents: z.number().int().min(1).max(2_147_483_647),
  })).max(20).optional(),
});
const cancelOrderSchema = z.object({
  reason: z.string().trim().max(500).nullable().optional(),
});
const kdsQuerySchema = z.object({
  station: stationSchema.optional(),
  status: z.string().trim().max(100).optional(),
});
const openCashSchema = z.object({
  openingFloatCents: moneyCentsSchema.optional(),
});
const cashMovementSchema = z.object({
  kind: z.enum(["withdrawal", "supply"]),
  amountCents: z.number().int().min(1).max(2_147_483_647),
  note: noteSchema,
});
const closeCashSchema = z.object({
  countedCents: moneyCentsSchema.nullable().optional(),
});
const publicOrderSchema = z.object({
  items: z.array(z.object({
    productId: uuidSchema,
    quantity: quantitySchema,
    note: noteSchema,
  })).min(1).max(50),
});
const publicCallSchema = z.object({ kind: z.enum(["waiter", "bill"]) });
const eventsQuerySchema = z.object({ ticket: z.string().min(1).max(1000) });

const iso = (d: Date | null) => (d ? d.toISOString() : null);

const publicOrderItem = (i: OrderItem) => ({
  id: i.id, orderId: i.orderId, productId: i.productId,
  productName: i.productName, unitPriceCents: i.unitPriceCents,
  quantity: i.quantity, note: i.note, station: i.station,
  status: i.status, source: i.source,
  createdAt: i.createdAt.toISOString(), startedAt: iso(i.startedAt),
  readyAt: iso(i.readyAt), deliveredAt: iso(i.deliveredAt),
  cancelledAt: iso(i.cancelledAt),
});
const publicPayment = (p: Payment) => ({
  id: p.id, orderId: p.orderId, method: p.method,
  amountCents: p.amountCents, createdAt: p.createdAt.toISOString(),
});
/**
 * Resumo da comanda. totalCents: comanda aberta/cancelada = subtotal dos
 * itens não cancelados; fechada = total final (subtotal - desconto + taxa).
 */
const publicOrderSummary = (v: OrderView) => ({
  id: v.order.id, type: v.order.type, status: v.order.status,
  tableId: v.order.tableId, tableLabel: v.tableLabel,
  customerName: v.order.customerName, waiterId: v.order.waiterId,
  openedAt: v.order.openedAt.toISOString(), closedAt: iso(v.order.closedAt),
  itemCount: v.itemCount,
  totalCents: v.order.status === "closed"
    ? v.order.totalCents : v.itemsSubtotalCents,
  billRequestedAt: iso(v.order.billRequestedAt),
});
const publicOrderDetail = (v: OrderDetailView) => {
  const o = v.order;
  const subtotalCents = o.status === "closed"
    ? o.subtotalCents : v.itemsSubtotalCents;
  const totalCents = o.status === "closed" ? o.totalCents : subtotalCents;
  const paidCents = v.payments.reduce((sum, p) => sum + p.amountCents, 0);
  return {
    ...publicOrderSummary(v),
    items: v.items.map(publicOrderItem),
    payments: v.payments.map(publicPayment),
    discountCents: o.discountCents, discountPercent: o.discountPercent,
    serviceFeePercent: o.serviceFeePercent,
    serviceFeeCents: o.serviceFeeCents,
    subtotalCents, totalCents, paidCents,
    remainingCents: Math.max(totalCents - paidCents, 0),
    splitCount: o.splitCount,
    perPersonCents: Math.ceil(totalCents / o.splitCount),
    changeCents: o.changeCents,
    cashSessionId: o.cashSessionId, cancelReason: o.cancelReason,
    cancelledAt: iso(o.cancelledAt),
  };
};
const publicCashSession = (s: CashSession) => ({
  id: s.id, status: s.status, openedBy: s.openedBy,
  openedAt: s.openedAt.toISOString(), closedBy: s.closedBy,
  closedAt: iso(s.closedAt), openingFloatCents: s.openingFloatCents,
  countedCents: s.countedCents,
});
const publicCashMovement = (m: CashMovement) => ({
  id: m.id, sessionId: m.sessionId, kind: m.kind,
  amountCents: m.amountCents, note: m.note, createdBy: m.createdBy,
  createdAt: m.createdAt.toISOString(),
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

  // ---- Pedidos/PDV/KDS/caixa/QR/SSE (fase 3) ----
  // Não-membro: 404. Papéis por rota (403 se membro sem papel).
  // Eventos SSE em memória (sem Redis nesta fase; ver src/events.ts).
  const events = new EventBus();
  const ORDER_STAFF: Role[] = ["owner", "manager", "cashier", "waiter"];
  const CASH_STAFF: Role[] = ["owner", "manager", "cashier"];

  async function requireRoles(
    req: FastifyRequest, tenantId: string, roles: Role[],
  ) {
    const { user, membership } = await requireMembership(req, tenantId);
    if (!roles.includes(membership.role))
      throw forbidden("Seu papel não permite esta ação");
    return { user, membership };
  }

  async function requireTableInTenant(tenantId: string, tableId: string) {
    const table = await store.getTable(tenantId, tableId);
    if (!table) throw notFound("Mesa não encontrada");
    if (!table.active) throw conflict("Mesa inativa");
    return table;
  }

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/orders", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = createOrderSchema.parse(req.body);
      const tableId = body.tableId ?? null;
      if (body.type === "table" && !tableId)
        throw badRequest("Comanda de mesa exige tableId");
      if (body.type !== "table" && tableId)
        throw badRequest("tableId só se aplica a comanda de mesa");
      if (tableId) await requireTableInTenant(req.params.tenantId, tableId);
      const view = await store.createOrder(req.params.tenantId, {
        type: body.type, tableId,
        customerName: body.customerName ?? null, waiterId: user.id,
      });
      await store.audit(req.params.tenantId, user.id, "order.create",
        { orderId: view.order.id, type: body.type, tableId });
      events.emit("order.updated", req.params.tenantId,
        { orderId: view.order.id, tableId: tableId ?? undefined });
      if (tableId)
        events.emit("table.updated", req.params.tenantId, { tableId });
      return reply.status(201).send({ order: publicOrderDetail(view) });
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/orders", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const query = listOrdersQuerySchema.parse(req.query);
      const orders = await store.listOrders(
        req.params.tenantId, query.status ?? "open");
      return { orders: orders.map(publicOrderSummary) };
    },
  );

  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id", async (req) => {
      await requireMembership(req, req.params.tenantId);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const view = await store.getOrder(req.params.tenantId, req.params.id);
      if (!view) throw notFound("Comanda não encontrada");
      return { order: publicOrderDetail(view) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/items", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const body = addItemSchema.parse(req.body);
      const order = await store.getOrder(req.params.tenantId, req.params.id);
      if (!order) throw notFound("Comanda não encontrada");
      const product = await store.getProduct(
        req.params.tenantId, body.productId);
      if (!product) throw notFound("Produto não encontrado");
      if (!product.active) throw conflict("Produto inativo");
      const item = await store.addOrderItem(
        req.params.tenantId, req.params.id, {
          productId: product.id, productName: product.name,
          unitPriceCents: product.priceCents, quantity: body.quantity,
          note: body.note ?? "", station: product.station, source: "staff",
        });
      if (!item) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id, "order.item_add",
        { orderId: req.params.id, itemId: item.id, productId: product.id,
          quantity: body.quantity });
      events.emit("item.updated", req.params.tenantId,
        { orderId: req.params.id, itemId: item.id,
          tableId: order.order.tableId ?? undefined });
      events.emit("order.updated", req.params.tenantId,
        { orderId: req.params.id,
          tableId: order.order.tableId ?? undefined });
      return reply.status(201).send({ item: publicOrderItem(item) });
    },
  );

  app.delete<{ Params: { tenantId: string; id: string; itemId: string } }>(
    "/tenants/:tenantId/orders/:id/items/:itemId", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      requireUuidId(req.params.itemId, "Item não encontrado");
      const item = await store.cancelOrderItem(
        req.params.tenantId, req.params.id, req.params.itemId);
      if (!item) throw notFound("Item não encontrado");
      await store.audit(req.params.tenantId, user.id, "order.item_cancel",
        { orderId: req.params.id, itemId: item.id });
      events.emit("item.updated", req.params.tenantId,
        { orderId: req.params.id, itemId: item.id });
      events.emit("order.updated", req.params.tenantId,
        { orderId: req.params.id });
      return { item: publicOrderItem(item) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/transfer", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const body = transferOrderSchema.parse(req.body);
      await requireTableInTenant(req.params.tenantId, body.tableId);
      const before = await store.getOrder(req.params.tenantId, req.params.id);
      if (!before) throw notFound("Comanda não encontrada");
      const view = await store.transferOrder(
        req.params.tenantId, req.params.id, body.tableId);
      if (!view) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id, "order.transfer",
        { orderId: req.params.id, fromTableId: before.order.tableId,
          toTableId: body.tableId });
      events.emit("order.updated", req.params.tenantId,
        { orderId: req.params.id, tableId: body.tableId });
      if (before.order.tableId)
        events.emit("table.updated", req.params.tenantId,
          { tableId: before.order.tableId });
      events.emit("table.updated", req.params.tenantId,
        { tableId: body.tableId });
      return { order: publicOrderDetail(view) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/request-bill", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const view = await store.requestBill(
        req.params.tenantId, req.params.id);
      if (!view) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id, "order.request_bill",
        { orderId: req.params.id });
      events.emit("order.updated", req.params.tenantId,
        { orderId: req.params.id,
          tableId: view.order.tableId ?? undefined });
      if (view.order.tableId)
        events.emit("table.updated", req.params.tenantId,
          { tableId: view.order.tableId });
      return { order: publicOrderDetail(view) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/close", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const body = closeOrderSchema.parse(req.body ?? {});
      const view = await store.getOrder(req.params.tenantId, req.params.id);
      if (!view) throw notFound("Comanda não encontrada");
      if (view.order.status !== "open")
        throw conflict("Comanda não está aberta");
      const pending = view.items.filter((i) =>
        i.status === "pending" || i.status === "preparing" ||
        i.status === "ready");
      if (pending.length > 0)
        throw conflict(
          "Há itens não entregues; entregue ou cancele antes de fechar",
          { itemIds: pending.map((i) => i.id) });
      const discountPercent = body.discountPercent ?? null;
      const discountCentsInput = body.discountCents ?? null;
      if (discountPercent !== null && discountPercent > 0 &&
          discountCentsInput !== null && discountCentsInput > 0)
        throw badRequest(
          "Desconto em percentual e em reais não podem coexistir");
      const subtotalCents = view.itemsSubtotalCents;
      const discountCents = discountPercent !== null && discountPercent > 0
        ? Math.round(subtotalCents * discountPercent / 100)
        : (discountCentsInput ?? 0);
      if (discountCents > subtotalCents)
        throw badRequest("Desconto maior que o subtotal");
      const serviceFeePercent = body.serviceFeePercent ?? 0;
      const serviceFeeCents = Math.round(
        (subtotalCents - discountCents) * serviceFeePercent / 100);
      const totalCents = subtotalCents - discountCents + serviceFeeCents;
      const payments = body.payments ?? [];
      const paidCents = payments.reduce(
        (sum, p) => sum + p.amountCents, 0);
      if (paidCents < totalCents)
        throw badRequest("Pagamento insuficiente", {
          totalCents, paidCents, remainingCents: totalCents - paidCents,
        });
      const splitCount = body.splitCount ?? 1;
      const closed = await store.closeOrder(
        req.params.tenantId, req.params.id, {
          discountCents,
          discountPercent: discountPercent !== null && discountPercent > 0
            ? discountPercent : null,
          serviceFeePercent, serviceFeeCents, subtotalCents, totalCents,
          splitCount, changeCents: paidCents - totalCents, payments,
        });
      if (!closed) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id, "order.close",
        { orderId: req.params.id, subtotalCents, discountCents,
          serviceFeeCents, totalCents, paidCents, splitCount,
          cashSessionId: closed.order.cashSessionId });
      events.emit("order.closed", req.params.tenantId,
        { orderId: req.params.id,
          tableId: closed.order.tableId ?? undefined });
      if (closed.order.tableId)
        events.emit("table.updated", req.params.tenantId,
          { tableId: closed.order.tableId });
      if (closed.order.cashSessionId)
        events.emit("cash.updated", req.params.tenantId,
          { orderId: req.params.id });
      return { order: publicOrderDetail(closed) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/cancel", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ["owner", "manager"]);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const body = cancelOrderSchema.parse(req.body ?? {});
      const view = await store.cancelOrder(
        req.params.tenantId, req.params.id, body.reason ?? null);
      if (!view) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id, "order.cancel",
        { orderId: req.params.id, reason: body.reason ?? null });
      events.emit("order.cancelled", req.params.tenantId,
        { orderId: req.params.id,
          tableId: view.order.tableId ?? undefined });
      if (view.order.tableId)
        events.emit("table.updated", req.params.tenantId,
          { tableId: view.order.tableId });
      return { order: publicOrderDetail(view) };
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/kds", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const query = kdsQuerySchema.parse(req.query);
      const statuses = query.status
        ? query.status.split(",").map((s) => s.trim()).filter(Boolean)
        : ["pending", "preparing", "ready"];
      if (statuses.length === 0 ||
          statuses.some((s) => !ITEM_STATUSES.includes(s as ItemStatus)))
        throw badRequest("status inválido para o KDS");
      const items = await store.listKdsItems(req.params.tenantId, {
        station: query.station,
        statuses: statuses as ItemStatus[],
      });
      const now = Date.now();
      return {
        items: items.map((v) => ({
          ...publicOrderItem(v.item),
          tableLabel: v.tableLabel, orderType: v.orderType,
          elapsedSeconds: Math.max(0, Math.floor(
            (now - v.item.createdAt.getTime()) / 1000)),
        })),
      };
    },
  );

  app.post<{ Params: { tenantId: string; itemId: string } }>(
    "/tenants/:tenantId/kds/items/:itemId/advance", async (req) => {
      const { user } = await requireRoles(req, req.params.tenantId,
        ["owner", "manager", "kitchen", "cashier", "waiter"]);
      requireUuidId(req.params.itemId, "Item não encontrado");
      const item = await store.advanceOrderItem(
        req.params.tenantId, req.params.itemId);
      if (!item) throw notFound("Item não encontrado");
      await store.audit(req.params.tenantId, user.id, "kds.item_advance",
        { orderId: item.orderId, itemId: item.id, status: item.status });
      const order = await store.getOrder(req.params.tenantId, item.orderId);
      const tableId = order?.order.tableId ?? undefined;
      events.emit("item.updated", req.params.tenantId,
        { orderId: item.orderId, itemId: item.id, tableId });
      events.emit("order.updated", req.params.tenantId,
        { orderId: item.orderId, tableId });
      return { item: publicOrderItem(item) };
    },
  );

  // ---- Caixa ----
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/cash/current", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const session = await store.getCurrentCashSession(req.params.tenantId);
      if (!session) return { session: null, summary: null };
      return {
        session: publicCashSession(session),
        summary: await store.cashSummary(req.params.tenantId, session),
      };
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/cash/open", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      const body = openCashSchema.parse(req.body ?? {});
      const session = await store.openCashSession(req.params.tenantId, {
        openingFloatCents: body.openingFloatCents ?? 0, openedBy: user.id,
      });
      await store.audit(req.params.tenantId, user.id, "cash.open",
        { sessionId: session.id,
          openingFloatCents: session.openingFloatCents });
      events.emit("cash.updated", req.params.tenantId);
      return reply.status(201).send({ session: publicCashSession(session) });
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/cash/movements", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      const body = cashMovementSchema.parse(req.body);
      const movement = await store.addCashMovement(req.params.tenantId, {
        kind: body.kind, amountCents: body.amountCents,
        note: body.note ?? "", createdBy: user.id,
      });
      await store.audit(req.params.tenantId, user.id, "cash.movement",
        { sessionId: movement.sessionId, movementId: movement.id,
          kind: movement.kind, amountCents: movement.amountCents });
      events.emit("cash.updated", req.params.tenantId);
      return reply.status(201).send(
        { movement: publicCashMovement(movement) });
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/cash/close", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      const body = closeCashSchema.parse(req.body ?? {});
      const { session, summary } = await store.closeCashSession(
        req.params.tenantId,
        { countedCents: body.countedCents ?? null, closedBy: user.id });
      await store.audit(req.params.tenantId, user.id, "cash.close",
        { sessionId: session.id, countedCents: session.countedCents,
          expectedCashCents: summary.expectedCashCents,
          differenceCents: summary.differenceCents });
      events.emit("cash.updated", req.params.tenantId);
      return { session: publicCashSession(session), summary };
    },
  );

  // ---- Token QR da mesa ----
  // Só o hash fica guardado: o token em claro aparece na geração/rotação.
  // GET com token já existente retorna {token:null,path:null,exists:true}.
  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/tables/:id/qr-token", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Mesa não encontrada");
      const table = await store.getTable(req.params.tenantId, req.params.id);
      if (!table) throw notFound("Mesa não encontrada");
      if (table.qrTokenHash)
        return { token: null, path: null, exists: true };
      const token = newOpaqueToken();
      await store.setTableQrTokenHash(
        req.params.tenantId, req.params.id, hashOpaqueToken(token));
      await store.audit(req.params.tenantId, user.id, "table.qr_token_create",
        { tableId: req.params.id });
      return { token, path: `/menu/${token}`, exists: true };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/tables/:id/qr-token", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Mesa não encontrada");
      const table = await store.getTable(req.params.tenantId, req.params.id);
      if (!table) throw notFound("Mesa não encontrada");
      const token = newOpaqueToken();
      await store.setTableQrTokenHash(
        req.params.tenantId, req.params.id, hashOpaqueToken(token));
      await store.audit(req.params.tenantId, user.id, "table.qr_token_rotate",
        { tableId: req.params.id });
      return { token, path: `/menu/${token}`, exists: true };
    },
  );

  // ---- Público (QR do cliente, sem autenticação) ----
  // Token inválido = 404 genérico. Rate-limit por IP+token nos POST.
  const publicAttempts = new Map<string, { count: number; resetAt: number }>();
  function checkPublicRate(req: FastifyRequest, token: string) {
    const key = `${req.ip}:${hashOpaqueToken(token)}`;
    const now = Date.now();
    const entry = publicAttempts.get(key);
    if (!entry || entry.resetAt <= now) {
      publicAttempts.set(key, { count: 1, resetAt: now + 60 * 1000 });
      return;
    }
    entry.count += 1;
    if (entry.count > 60)
      throw new ApiError(429, "rate_limited",
        "Muitas requisições; tente novamente em alguns instantes");
  }
  async function resolveQrTable(token: string) {
    if (token.length < 10 || token.length > 200) throw notFound();
    const found = await store.findTableByQrTokenHash(hashOpaqueToken(token));
    if (!found) throw notFound();
    return found;
  }

  app.get<{ Params: { token: string } }>(
    "/public/menu/:token", async (req) => {
      const { tenant, table } = await resolveQrTable(req.params.token);
      const [categories, products] = await Promise.all([
        store.listCategories(tenant.id),
        store.listProducts(tenant.id, { active: true }),
      ]);
      return {
        tenant: { name: tenant.name },
        table: { label: table.label },
        categories: categories.filter((c) => c.active)
          .map((c) => ({ id: c.id, name: c.name })),
        products: products.map((p) => ({
          id: p.id, categoryId: p.categoryId, name: p.name,
          description: p.description, priceCents: p.priceCents,
          station: p.station,
        })),
      };
    },
  );

  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/orders", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const { tenant, table } = await resolveQrTable(req.params.token);
      const body = publicOrderSchema.parse(req.body);
      const inputs = [];
      for (const line of body.items) {
        const product = await store.getProduct(tenant.id, line.productId);
        if (!product || !product.active)
          throw notFound("Produto não encontrado");
        inputs.push({
          productId: product.id, productName: product.name,
          unitPriceCents: product.priceCents, quantity: line.quantity,
          note: line.note ?? "", station: product.station,
          source: "qr" as const,
        });
      }
      const { order, items } = await store.addQrOrderItems(
        tenant.id, table.id, inputs);
      await store.audit(tenant.id, null, "order.qr_items_add",
        { orderId: order.id, tableId: table.id, itemCount: items.length });
      for (const item of items)
        events.emit("item.updated", tenant.id,
          { orderId: order.id, itemId: item.id, tableId: table.id });
      events.emit("order.updated", tenant.id,
        { orderId: order.id, tableId: table.id });
      events.emit("table.updated", tenant.id, { tableId: table.id });
      return reply.status(201).send({
        orderId: order.id, items: items.map(publicOrderItem),
      });
    },
  );

  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/call", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const { tenant, table } = await resolveQrTable(req.params.token);
      const body = publicCallSchema.parse(req.body);
      if (body.kind === "bill") {
        const open = await store.getOpenOrderForTable(tenant.id, table.id);
        if (open) await store.requestBill(tenant.id, open.order.id);
        else await store.setTableStatus(tenant.id, table.id, "bill_requested");
        await store.audit(tenant.id, null, "alert.bill_requested",
          { tableId: table.id, orderId: open?.order.id ?? null });
        events.emit("alert.bill_requested", tenant.id,
          { tableId: table.id, orderId: open?.order.id });
        if (open)
          events.emit("order.updated", tenant.id,
            { orderId: open.order.id, tableId: table.id });
        events.emit("table.updated", tenant.id, { tableId: table.id });
      } else {
        if (table.status === "occupied")
          await store.setTableStatus(tenant.id, table.id, "waiting_service");
        await store.audit(tenant.id, null, "alert.call_waiter",
          { tableId: table.id });
        events.emit("alert.call_waiter", tenant.id, { tableId: table.id });
        if (table.status === "occupied")
          events.emit("table.updated", tenant.id, { tableId: table.id });
      }
      return reply.status(202).send({ ok: true });
    },
  );

  // ---- SSE (tempo real) ----
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/events/ticket", async (req) => {
      const { user } = await requireMembership(req, req.params.tenantId);
      return {
        ticket: signEventTicket(
          user.id, req.params.tenantId, config.jwtSecret, 60),
        expiresIn: 60,
      };
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/events", async (req, reply) => {
      const query = eventsQuerySchema.parse(req.query);
      const claims = verifyEventTicket(query.ticket, config.jwtSecret);
      if (!claims) throw unauthorized("Ticket inválido ou expirado");
      if (claims.tenantId !== req.params.tenantId) throw notFound();
      // Membership revalidada na abertura do stream.
      const membership = await store.getMembership(
        req.params.tenantId, claims.userId);
      if (!membership) throw notFound("Estabelecimento não encontrado");

      reply.hijack();
      const headers: Record<string, string> = {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      };
      // Preserva os headers de CORS já definidos no hook onRequest.
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) headers[name] = String(value);
      }
      reply.raw.writeHead(200, headers);
      reply.raw.write(": connected\n\n");
      const unsubscribe = events.subscribe(req.params.tenantId, (event) => {
        reply.raw.write(
          `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      });
      const heartbeat = setInterval(() => {
        reply.raw.write(": heartbeat\n\n");
      }, 25_000);
      heartbeat.unref?.();
      req.raw.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    },
  );


  return app;
}
