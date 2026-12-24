// Chamadas /admin/* do painel master (apps/admin). Extraido do
// resources.ts do web quando o painel virou plataforma separada:
// o app do cliente nao carrega mais nada disto no bundle.

import { api, apiWithToken, unwrapItem, unwrapList } from "./api";
import type {
  AdminOverview, AdminTenant, AdminTenantDetail, AdminTenantPage,
  BillingMethod, PlatformAuditEntry, PlatformInvoice, PlatformOverview,
  PlatformPlan, SubscriptionStatus, TenantNote, TenantPlan, TenantStatus,
} from "./types";

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const strOrNull = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

// ---- Fase 5: admin da plataforma (só platformRole "admin"; resto 404) ----

function normalizeAdminTenant(raw: Partial<AdminTenant>): AdminTenant {
  return {
    id: String(raw.id ?? ""),
    name: raw.name ?? "Estabelecimento",
    status: raw.status === "suspended" ? "suspended" : "active",
    plan: typeof raw.plan === "string" && raw.plan ? raw.plan : "trial",
    trialEndsAt: strOrNull(raw.trialEndsAt),
    createdAt: raw.createdAt ?? "",
    owner: raw.owner
      ? {
          id: String(raw.owner.id ?? ""),
          name: raw.owner.name ?? "",
          email: raw.owner.email ?? "",
        }
      : null,
    membersCount: num(raw.membersCount),
    tablesCount: num(raw.tablesCount),
    camerasCount: num(raw.camerasCount),
    planName: strOrNull(raw.planName),
    subscriptionStatus: (raw.subscriptionStatus ?? null) as
      SubscriptionStatus | null,
    lastActivityAt: strOrNull(raw.lastActivityAt),
    sales30dCents: num(raw.sales30dCents),
  };
}

export async function getAdminOverview(): Promise<AdminOverview> {
  const data = await api<Partial<AdminOverview>>("/admin/overview");
  const byPlan = data.tenants?.byPlan;
  return {
    tenants: {
      total: num(data.tenants?.total),
      active: num(data.tenants?.active),
      suspended: num(data.tenants?.suspended),
      byPlan: {
        trial: num(byPlan?.trial),
        basico: num(byPlan?.basico),
        pro: num(byPlan?.pro),
        ...Object.fromEntries(
          Object.entries(byPlan ?? {}).map(([k, v]) => [k, num(v)])),
      },
    },
    users: { total: num(data.users?.total) },
    orders: { today: num(data.orders?.today), last30d: num(data.orders?.last30d) },
    volumeCents: {
      today: num(data.volumeCents?.today),
      last30d: num(data.volumeCents?.last30d),
    },
  };
}

export interface AdminTenantFilters {
  search?: string;
  status?: TenantStatus | "";
  plan?: TenantPlan | "";
  subscriptionStatus?: SubscriptionStatus | "";
  page?: number;
  pageSize?: number;
}

export async function listAdminTenants(
  filters: AdminTenantFilters,
): Promise<AdminTenantPage> {
  const params = new URLSearchParams();
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  if (filters.status) params.set("status", filters.status);
  if (filters.plan) params.set("plan", filters.plan);
  if (filters.subscriptionStatus)
    params.set("subscriptionStatus", filters.subscriptionStatus);
  params.set("page", String(filters.page ?? 1));
  params.set("pageSize", String(filters.pageSize ?? 20));
  const data = await api<Partial<AdminTenantPage>>(
    `/admin/tenants?${params.toString()}`,
  );
  const items = (Array.isArray(data.items) ? data.items : []).map(
    normalizeAdminTenant,
  );
  return {
    items,
    total: num(data.total) || items.length,
    page: num(data.page) || filters.page || 1,
    pageSize: num(data.pageSize) || filters.pageSize || 20,
  };
}

export async function getAdminTenant(id: string): Promise<AdminTenantDetail> {
  const data = await api<unknown>(`/admin/tenants/${encodeURIComponent(id)}`);
  const raw = unwrapItem<Partial<AdminTenantDetail>>(data, "tenant");
  return {
    ...normalizeAdminTenant(raw),
    members: (Array.isArray(raw.members) ? raw.members : []).map((m) => ({
      userId: String(m.userId ?? ""),
      name: m.name ?? "",
      email: m.email ?? "",
      role: m.role ?? "waiter",
    })),
    salesTotalCents: num(raw.salesTotalCents),
    subscription: raw.subscription ?? null,
    planDetail: raw.planDetail ?? null,
    invoices: Array.isArray(raw.invoices) ? raw.invoices : [],
    usage: raw.usage ?? {
      tables: 0, users: 0, cameras: 0, ownerTenants: 0, limits: null,
    },
    notes: Array.isArray(raw.notes) ? raw.notes : [],
  };
}

// ---- Painel do vendedor (0010): métricas, planos, cobrança, notas ----

export async function getPlatformOverview(): Promise<PlatformOverview> {
  return api<PlatformOverview>("/admin/platform/overview");
}

export async function evaluateBillingNow(): Promise<Record<string, number>> {
  return api<Record<string, number>>("/admin/billing/evaluate", {
    method: "POST", body: {},
  });
}

export async function listPlatformPlans(): Promise<PlatformPlan[]> {
  const data = await api<unknown>("/admin/plans");
  return unwrapList<PlatformPlan>(data, "plans");
}

export interface PlatformPlanInput {
  name: string;
  slug?: string;
  priceCents: number;
  limits: PlatformPlan["limits"];
  features: PlatformPlan["features"];
  graceDays: number;
  active: boolean;
}

export async function createPlatformPlan(
  input: PlatformPlanInput & { slug: string },
): Promise<PlatformPlan> {
  const data = await api<unknown>("/admin/plans", {
    method: "POST", body: input,
  });
  return unwrapItem<PlatformPlan>(data, "plan");
}

export async function patchPlatformPlan(
  id: string, input: Omit<PlatformPlanInput, "slug">,
): Promise<PlatformPlan> {
  const data = await api<unknown>(
    `/admin/plans/${encodeURIComponent(id)}`,
    { method: "PATCH", body: input });
  return unwrapItem<PlatformPlan>(data, "plan");
}

export async function assignTenantPlan(
  tenantId: string, planSlug: string, paymentMethod?: BillingMethod,
): Promise<AdminTenantDetail> {
  await api(`/admin/tenants/${encodeURIComponent(tenantId)}/subscription`, {
    method: "POST", body: { planSlug, paymentMethod },
  });
  return getAdminTenant(tenantId);
}

export async function extendTenantTrial(
  tenantId: string, days: number,
): Promise<AdminTenantDetail> {
  await api(`/admin/tenants/${encodeURIComponent(tenantId)}/extend-trial`, {
    method: "POST", body: { days },
  });
  return getAdminTenant(tenantId);
}

export async function cancelTenantSubscription(
  tenantId: string,
): Promise<AdminTenantDetail> {
  await api(
    `/admin/tenants/${encodeURIComponent(tenantId)}/cancel-subscription`,
    { method: "POST", body: {} });
  return getAdminTenant(tenantId);
}

export async function createTenantInvoice(
  tenantId: string,
  input: { amountCents?: number; method?: BillingMethod; dueAt?: string },
): Promise<PlatformInvoice> {
  const data = await api<unknown>(
    `/admin/tenants/${encodeURIComponent(tenantId)}/invoices`,
    { method: "POST", body: input });
  return unwrapItem<PlatformInvoice>(data, "invoice");
}

export async function markInvoicePaid(
  invoiceId: string,
): Promise<PlatformInvoice> {
  const data = await api<unknown>(
    `/admin/invoices/${encodeURIComponent(invoiceId)}/mark-paid`,
    { method: "POST", body: {} });
  return unwrapItem<PlatformInvoice>(data, "invoice");
}

export async function cancelInvoice(
  invoiceId: string,
): Promise<PlatformInvoice> {
  const data = await api<unknown>(
    `/admin/invoices/${encodeURIComponent(invoiceId)}/cancel`,
    { method: "POST", body: {} });
  return unwrapItem<PlatformInvoice>(data, "invoice");
}

export async function addTenantNote(
  tenantId: string, body: string,
): Promise<TenantNote> {
  const data = await api<unknown>(
    `/admin/tenants/${encodeURIComponent(tenantId)}/notes`,
    { method: "POST", body: { body } });
  return unwrapItem<TenantNote>(data, "note");
}

export async function deleteTenantNote(
  tenantId: string, noteId: string,
): Promise<void> {
  await api(
    `/admin/tenants/${encodeURIComponent(tenantId)}/notes/` +
    encodeURIComponent(noteId),
    { method: "DELETE" });
}

export async function listPlatformAudit(filters: {
  action?: string; tenantId?: string; page?: number; pageSize?: number;
} = {}): Promise<{
  items: PlatformAuditEntry[]; total: number; page: number; pageSize: number;
}> {
  const params = new URLSearchParams();
  if (filters.action) params.set("action", filters.action);
  if (filters.tenantId) params.set("tenantId", filters.tenantId);
  params.set("page", String(filters.page ?? 1));
  params.set("pageSize", String(filters.pageSize ?? 50));
  return api(`/admin/audit?${params.toString()}`);
}

export interface ImpersonationView {
  tenantName: string;
  tables: number;
  products: number;
  members: number;
  salesTodayCents: number | null;
  openOrders: number | null;
}

/**
 * "Ver como o cliente" somente-leitura: emite o token curto e lê um
 * resumo do tenant com ele (o servidor bloqueia qualquer escrita).
 */
export async function impersonateTenant(
  tenantId: string,
): Promise<ImpersonationView> {
  const issued = await api<{
    token: string; tenant: { name: string };
  }>(`/admin/tenants/${encodeURIComponent(tenantId)}/impersonate`, {
    method: "POST", body: {},
  });
  const base = `/tenants/${encodeURIComponent(tenantId)}`;
  const [tables, products, members, dashboard] = await Promise.all([
    apiWithToken<{ tables: unknown[] }>(`${base}/tables`, issued.token)
      .catch(() => ({ tables: [] })),
    apiWithToken<{ products: unknown[] }>(`${base}/products`, issued.token)
      .catch(() => ({ products: [] })),
    apiWithToken<{ members: unknown[] }>(`${base}/members`, issued.token)
      .catch(() => ({ members: [] })),
    apiWithToken<{
      sales: { totalCents: number }; openOrders: { count: number };
    }>(`${base}/dashboard?range=hoje`, issued.token).catch(() => null),
  ]);
  return {
    tenantName: issued.tenant.name,
    tables: tables.tables.length,
    products: products.products.length,
    members: members.members.length,
    salesTodayCents: dashboard?.sales.totalCents ?? null,
    openOrders: dashboard?.openOrders.count ?? null,
  };
}

export interface AdminTenantPatch {
  status?: TenantStatus;
  plan?: TenantPlan;
  trialEndsAt?: string | null;
}

export async function patchAdminTenant(
  id: string,
  patch: AdminTenantPatch,
): Promise<AdminTenant> {
  const data = await api<unknown>(`/admin/tenants/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
  });
  return normalizeAdminTenant(unwrapItem<Partial<AdminTenant>>(data, "tenant"));
}

