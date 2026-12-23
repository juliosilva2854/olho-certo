import type {
  AdminOverview, AdminTenantSummary, DashboardRange, DashboardResult,
  ItemStatus, PaymentMethod, Station, SubscriptionStatus, Tenant,
  TenantStatus,
} from "./store.js";

/**
 * Agregações do dashboard e do admin da plataforma (fase 5).
 *
 * A conta mora aqui, compartilhada: MemoryStore e PgStore só buscam as
 * linhas cruas do período (cada um do seu jeito) e chamam estas
 * funções — assim os dois respondem idêntico e o agrupamento por fuso
 * horário é testável sem banco. Dinheiro sempre em centavos inteiros.
 *
 * Períodos são dias de calendário no fuso pedido: 'hoje' = hoje;
 * '7d'/'30d' = últimos 7/30 dias incluindo hoje. O período anterior é
 * o bloco imediatamente anterior, do mesmo tamanho. `to` é exclusivo
 * (início do dia seguinte ao fim do período).
 */

export const ADMIN_TZ = "America/Sao_Paulo";

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

interface ZonedParts {
  year: number; month: number; day: number;
  hour: number; minute: number; second: number;
}

function zonedParts(date: Date, tz: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get("year"), month: get("month"), day: get("day"),
    // hourCycle h23 pode devolver 24 à meia-noite em alguns runtimes.
    hour: get("hour") % 24, minute: get("minute"), second: get("second"),
  };
}

/** Offset do fuso (ms) no instante dado: hora local − UTC. */
function tzOffsetMs(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(
    p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Instante UTC correspondente a uma hora de parede no fuso. */
function zonedToUtc(
  year: number, month: number, day: number, hour: number, tz: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour);
  let utc = guess - tzOffsetMs(new Date(guess), tz);
  // Segunda passada cobre transição de horário de verão perto da borda.
  utc = guess - tzOffsetMs(new Date(utc), tz);
  return new Date(utc);
}

const addCalendarDays = (
  p: { year: number; month: number; day: number }, days: number,
) => {
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return {
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
};

const startOfZonedDay = (
  p: { year: number; month: number; day: number }, tz: string,
) => zonedToUtc(p.year, p.month, p.day, 0, tz);

export interface DashboardPeriod {
  from: Date;
  to: Date;
  previousFrom: Date;
  previousTo: Date;
  /** Inícios dos buckets da série (hora p/ hoje, dia p/ 7d/30d). */
  buckets: Date[];
}

export function dashboardPeriod(
  range: DashboardRange, tz: string, now: Date,
): DashboardPeriod {
  const today = zonedParts(now, tz);
  const days = range === "hoje" ? 1 : range === "7d" ? 7 : 30;
  const firstDay = addCalendarDays(today, -(days - 1));
  const from = startOfZonedDay(firstDay, tz);
  const to = startOfZonedDay(addCalendarDays(today, 1), tz);
  const previousFrom = startOfZonedDay(
    addCalendarDays(firstDay, -days), tz);
  const buckets: Date[] = [];
  if (range === "hoje") {
    // Todas as horas do dia até agora (inclui a hora corrente), mesmo
    // sem venda — o gráfico do web não precisa preencher buracos.
    for (
      let t = from.getTime();
      t <= now.getTime() && t < to.getTime();
      t += 3600_000
    ) buckets.push(new Date(t));
    if (buckets.length === 0) buckets.push(from);
  } else {
    for (let i = 0; i < days; i++)
      buckets.push(startOfZonedDay(addCalendarDays(firstDay, i), tz));
  }
  return { from, to, previousFrom, previousTo: from, buckets };
}

/** Janela do admin: hoje e últimos 30 dias (America/Sao_Paulo). */
export function adminWindows(now: Date) {
  const today = dashboardPeriod("hoje", ADMIN_TZ, now);
  const last30 = dashboardPeriod("30d", ADMIN_TZ, now);
  return {
    todayFrom: today.from, todayTo: today.to,
    last30From: last30.from, last30To: last30.to,
  };
}

// ---- Dashboard ----

export interface DashboardRawData {
  /** Comandas fechadas em [previousFrom, to). */
  closedOrders: Array<{
    id: string; totalCents: number; changeCents: number; closedAt: Date;
  }>;
  /** Pagamentos não estornados das comandas fechadas no período atual. */
  payments: Array<{
    orderId: string; method: PaymentMethod; amountCents: number;
  }>;
  /** Itens não cancelados das comandas fechadas no período atual. */
  closedItems: Array<{
    productId: string | null; productName: string;
    quantity: number; unitPriceCents: number;
  }>;
  /** Snapshot: itens não cancelados de comandas abertas. */
  openItems: Array<{ station: Station; status: ItemStatus }>;
  /** Itens que ficaram prontos no período atual (tempo de preparo). */
  prepItems: Array<{ startedAt: Date | null; readyAt: Date | null }>;
  openOrders: Array<{ totalCents: number }>;
  tables: Array<{ status: string; active: boolean }>;
  cash: DashboardResult["cash"];
}

const OCCUPIED_TABLE_STATUSES = new Set([
  "occupied", "waiting_service", "waiting_order", "bill_requested",
]);
const KITCHEN_STATIONS: Station[] = ["kitchen", "bar", "counter"];

export function computeDashboard(
  range: DashboardRange, tz: string, now: Date, raw: DashboardRawData,
): DashboardResult {
  const period = dashboardPeriod(range, tz, now);
  const inCurrent = raw.closedOrders.filter(
    (o) => o.closedAt >= period.from && o.closedAt < period.to);
  const inPrevious = raw.closedOrders.filter(
    (o) => o.closedAt >= period.previousFrom &&
      o.closedAt < period.previousTo);
  const totalCents = inCurrent.reduce((s, o) => s + o.totalCents, 0);
  const previousTotalCents = inPrevious.reduce(
    (s, o) => s + o.totalCents, 0);

  // Série: cada venda cai no último bucket que começou antes dela.
  const series = period.buckets.map((bucket) => ({
    bucket: bucket.toISOString(), totalCents: 0, orders: 0,
  }));
  for (const order of inCurrent) {
    let idx = 0;
    for (let i = 0; i < period.buckets.length; i++) {
      if (period.buckets[i]!.getTime() <= order.closedAt.getTime()) idx = i;
      else break;
    }
    series[idx]!.totalCents += order.totalCents;
    series[idx]!.orders += 1;
  }

  // Formas de pagamento: 'cash' líquido de troco, para a soma bater
  // com sales.totalCents (mesma regra do resumo de caixa).
  const changeByOrder = new Map(
    inCurrent.map((o) => [o.id, o.changeCents]));
  const byMethod = new Map<PaymentMethod, { totalCents: number; count: number }>();
  const ordersWithCash = new Set<string>();
  for (const p of raw.payments) {
    const entry = byMethod.get(p.method) ?? { totalCents: 0, count: 0 };
    entry.totalCents += p.amountCents;
    entry.count += 1;
    byMethod.set(p.method, entry);
    if (p.method === "cash") ordersWithCash.add(p.orderId);
  }
  const cashEntry = byMethod.get("cash");
  if (cashEntry) {
    for (const orderId of ordersWithCash)
      cashEntry.totalCents -= changeByOrder.get(orderId) ?? 0;
  }
  const paymentsByMethod = [...byMethod.entries()]
    .map(([method, v]) => ({ method, ...v }))
    .sort((a, b) => b.totalCents - a.totalCents ||
      a.method.localeCompare(b.method));

  const byProduct = new Map<string, {
    productId: string | null; name: string;
    quantity: number; revenueCents: number;
  }>();
  for (const item of raw.closedItems) {
    const key = item.productId ?? `name:${item.productName.toLowerCase()}`;
    const entry = byProduct.get(key) ?? {
      productId: item.productId, name: item.productName,
      quantity: 0, revenueCents: 0,
    };
    entry.quantity += item.quantity;
    entry.revenueCents += item.quantity * item.unitPriceCents;
    byProduct.set(key, entry);
  }
  const topProducts = [...byProduct.values()]
    .sort((a, b) => b.revenueCents - a.revenueCents ||
      b.quantity - a.quantity || a.name.localeCompare(b.name))
    .slice(0, 5);

  const itemsByStation = KITCHEN_STATIONS.map((station) => {
    const counts = { station, pending: 0, preparing: 0, ready: 0, delivered: 0 };
    for (const item of raw.openItems) {
      if (item.station !== station) continue;
      if (item.status === "pending") counts.pending += 1;
      else if (item.status === "preparing") counts.preparing += 1;
      else if (item.status === "ready") counts.ready += 1;
      else if (item.status === "delivered") counts.delivered += 1;
    }
    return counts;
  });
  const prepSeconds = raw.prepItems
    .filter((i) => i.startedAt && i.readyAt)
    .map((i) => (i.readyAt!.getTime() - i.startedAt!.getTime()) / 1000)
    .filter((s) => s >= 0);
  const avgPrepSeconds = prepSeconds.length === 0 ? null
    : Math.round(
        (prepSeconds.reduce((s, v) => s + v, 0) / prepSeconds.length) * 10,
      ) / 10;

  const activeTables = raw.tables.filter((t) => t.active);
  return {
    range,
    tz,
    period: { from: period.from.toISOString(), to: period.to.toISOString() },
    previousPeriod: {
      from: period.previousFrom.toISOString(),
      to: period.previousTo.toISOString(),
    },
    sales: {
      totalCents,
      previousTotalCents,
      changePct: previousTotalCents === 0 ? null
        : Math.round(
            ((totalCents - previousTotalCents) / previousTotalCents) *
              100 * 100,
          ) / 100,
      ordersClosed: inCurrent.length,
      previousOrdersClosed: inPrevious.length,
      avgTicketCents: inCurrent.length === 0 ? 0
        : Math.round(totalCents / inCurrent.length),
    },
    openOrders: {
      count: raw.openOrders.length,
      totalCents: raw.openOrders.reduce((s, o) => s + o.totalCents, 0),
    },
    tables: {
      occupied: activeTables.filter(
        (t) => OCCUPIED_TABLE_STATUSES.has(t.status)).length,
      total: activeTables.length,
    },
    paymentsByMethod,
    salesSeries: series,
    topProducts,
    kitchen: { itemsByStation, avgPrepSeconds },
    cash: raw.cash,
  };
}

// ---- Admin da plataforma ----

export interface AdminTenantRaw {
  tenant: Tenant;
  owner: { id: string; name: string; email: string } | null;
  membersCount: number;
  tablesCount: number;
  camerasCount: number;
  planName: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  lastActivityAt: Date;
  sales30dCents: number;
  salesTotalCents: number;
}

export const toAdminTenantSummary = (
  raw: AdminTenantRaw,
): AdminTenantSummary => ({
  id: raw.tenant.id,
  name: raw.tenant.name,
  slug: raw.tenant.slug,
  status: raw.tenant.status,
  plan: raw.tenant.plan,
  trialEndsAt: raw.tenant.trialEndsAt?.toISOString() ?? null,
  createdAt: raw.tenant.createdAt.toISOString(),
  owner: raw.owner,
  membersCount: raw.membersCount,
  tablesCount: raw.tablesCount,
  camerasCount: raw.camerasCount,
  planName: raw.planName,
  subscriptionStatus: raw.subscriptionStatus,
  lastActivityAt: raw.lastActivityAt.toISOString(),
  sales30dCents: raw.sales30dCents,
});

export function computeAdminOverview(input: {
  tenants: Array<{ status: TenantStatus; plan: string }>;
  usersTotal: number;
  /** Comandas fechadas nos últimos 30 dias (janela do admin). */
  closedLast30d: Array<{ totalCents: number; closedAt: Date }>;
  now: Date;
}): AdminOverview {
  const windows = adminWindows(input.now);
  // Seed sempre presente (contrato antigo); planos novos entram
  // como chaves próprias quando algum tenant os usa.
  const byPlan: Record<string, number> = { trial: 0, basico: 0, pro: 0 };
  let active = 0;
  let suspended = 0;
  for (const t of input.tenants) {
    byPlan[t.plan] = (byPlan[t.plan] ?? 0) + 1;
    if (t.status === "suspended") suspended += 1;
    else active += 1;
  }
  const today = input.closedLast30d.filter(
    (o) => o.closedAt >= windows.todayFrom && o.closedAt < windows.todayTo);
  return {
    tenants: { total: input.tenants.length, active, suspended, byPlan },
    users: { total: input.usersTotal },
    orders: { today: today.length, last30d: input.closedLast30d.length },
    volumeCents: {
      today: today.reduce((s, o) => s + o.totalCents, 0),
      last30d: input.closedLast30d.reduce((s, o) => s + o.totalCents, 0),
    },
  };
}
