import {
  addDaysToDateStr, computeSalesByChannel, csvField, reais,
  salesChannelOf, zonedDateStr, type FinancePeriod,
} from "./finance.js";
import {
  ADJUSTMENT_REASON_LABELS,
  type Order, type OrderAdjustment, type OrderItem,
  type ReportRawData,
} from "./store.js";

/**
 * Relatórios do dono + pacote do contador (item 5, migration 0019).
 *
 * Conta pura e compartilhada (como analytics.ts/finance.ts): os
 * stores só buscam as linhas cruas de [período anterior, fim) e
 * aqui se agrega — MemoryStore e PgStore respondem idêntico.
 *
 * Convenções (documentadas em docs/relatorios-contador.md):
 * - Período = dias de calendário [from, to] no fuso (default
 *   America/Sao_Paulo); anterior = bloco imediatamente anterior do
 *   mesmo tamanho. Venda conta pelo fechamento (closedAt), como no
 *   financeiro; cancelamento/desconto, pelo momento do ajuste.
 * - Receita de produto (ABC/margem) = qtd × preço final do item
 *   (com adicionais), sem desconto da comanda e sem taxa de serviço;
 *   a taxa de entrega não é produto e fica fora da curva.
 * - Venda por garçom = waiterId da comanda (quem abriu/atendeu);
 *   cancelamento/desconto = autor do ajuste (quem fez). Podem ser
 *   pessoas diferentes — é de propósito.
 * - Dinheiro sempre em centavos inteiros; % com 2 casas.
 */

const pct2 = (v: number) => Math.round(v * 100) / 100;
const sharePct = (part: number, total: number) =>
  total > 0 ? pct2(part / total * 100) : 0;
/** Variação % vs. anterior; null quando o anterior é 0 (sem base). */
export const changePct = (current: number, previous: number) =>
  previous === 0 ? (current === 0 ? 0 : null)
    : pct2((current - previous) / Math.abs(previous) * 100);

export interface ReportPeriods {
  current: FinancePeriod;
  previous: FinancePeriod;
}

/** Período anterior: mesmo nº de dias, terminando na véspera de from. */
export function previousPeriodOf(
  period: FinancePeriod,
  makePeriod: (from: string, to: string, tz: string) => FinancePeriod,
): FinancePeriod {
  const days = Math.round(
    (Date.parse(period.to) - Date.parse(period.from)) / 86_400_000) + 1;
  const prevTo = addDaysToDateStr(period.from, -1);
  const prevFrom = addDaysToDateStr(prevTo, -(days - 1));
  return makePeriod(prevFrom, prevTo, period.tz);
}

interface ZonedDateTime { date: string; weekday: number; hour: number }

function zonedDateTime(date: Date, tz: string): ZonedDateTime {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", weekday: "short",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    .indexOf(get("weekday"));
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    weekday: weekday < 0 ? 0 : weekday,
    hour: Number(get("hour")) % 24,
  };
}

const manualDiscountOf = (order: Order) => Math.max(
  0, order.discountCents - order.couponDiscountCents -
    order.loyaltyDiscountCents);
const isDeliveryFeeItem = (item: OrderItem) =>
  item.productId === null && item.productName === "Taxa de entrega";

/** Linha unificada de cancelamento/desconto (ajuste ou legado). */
export interface AdjustmentRow {
  id: string;
  kind: OrderAdjustment["kind"];
  orderId: string;
  itemId: string | null;
  itemName: string | null;
  reasonCode: string | null;
  reasonLabel: string;
  reasonText: string | null;
  amountCents: number;
  authorUserId: string | null;
  authorName: string | null;
  authorRole: string | null;
  /** true = anterior à 0019, sem autor registrado. */
  legacy: boolean;
  at: string;
}

function buildAdjustmentRows(
  raw: ReportRawData, from: Date, to: Date,
): AdjustmentRow[] {
  const memberName = new Map(raw.members.map((m) => [m.userId, m.name]));
  const itemById = new Map(raw.items.map((i) => [i.id, i]));
  const inRange = (d: Date | null) =>
    d !== null && d >= from && d < to;
  const rows: AdjustmentRow[] = [];
  const coveredItems = new Set<string>();
  const coveredOrders = new Set<string>();
  const coveredDiscountOrders = new Set<string>();
  for (const adj of raw.adjustments) {
    if (!inRange(adj.createdAt)) continue;
    if (adj.kind === "item_cancel" && adj.itemId)
      coveredItems.add(adj.itemId);
    if (adj.kind === "order_cancel") coveredOrders.add(adj.orderId);
    if (adj.kind === "manual_discount")
      coveredDiscountOrders.add(adj.orderId);
    rows.push({
      id: adj.id, kind: adj.kind, orderId: adj.orderId,
      itemId: adj.itemId,
      itemName: adj.itemId
        ? itemById.get(adj.itemId)?.productName ?? null : null,
      reasonCode: adj.reasonCode,
      reasonLabel: adj.reasonCode
        ? ADJUSTMENT_REASON_LABELS[adj.reasonCode]
        : adj.reasonText ? "Motivo livre" : "Sem motivo registrado",
      reasonText: adj.reasonText,
      amountCents: adj.amountCents,
      authorUserId: adj.authorUserId,
      authorName: adj.authorUserId
        ? memberName.get(adj.authorUserId) ?? null : null,
      authorRole: adj.authorRole,
      legacy: false,
      at: adj.createdAt.toISOString(),
    });
  }
  // Legado (antes da 0019): comanda cancelada sem ajuste, item
  // cancelado sem ajuste (fora de comanda cancelada, p/ não contar
  // duas vezes) e desconto manual sem ajuste entram sem autor.
  const orderById = new Map(raw.orders.map((o) => [o.order.id, o.order]));
  for (const { order } of raw.orders) {
    if (order.status === "cancelled" && inRange(order.cancelledAt) &&
        !coveredOrders.has(order.id)) {
      // Itens cancelados ANTES da comanda têm linha própria; os
      // derrubados junto (mesmo instante) entram no valor dela.
      const amountCents = raw.items
        .filter((i) => i.orderId === order.id &&
          (i.status !== "cancelled" ||
            (i.cancelledAt !== null && order.cancelledAt !== null &&
              i.cancelledAt.getTime() >=
                order.cancelledAt.getTime() - 1000)))
        .reduce((s, i) => s + i.quantity * i.unitPriceCents, 0);
      rows.push({
        id: `legacy-order-${order.id}`, kind: "order_cancel",
        orderId: order.id, itemId: null, itemName: null,
        reasonCode: null,
        reasonLabel: order.cancelReason
          ? "Motivo livre" : "Sem motivo registrado",
        reasonText: order.cancelReason, amountCents,
        authorUserId: null, authorName: null, authorRole: null,
        legacy: true, at: order.cancelledAt!.toISOString(),
      });
    }
    if (order.status === "closed" && inRange(order.closedAt) &&
        manualDiscountOf(order) > 0 &&
        !coveredDiscountOrders.has(order.id)) {
      rows.push({
        id: `legacy-discount-${order.id}`, kind: "manual_discount",
        orderId: order.id, itemId: null, itemName: null,
        reasonCode: null, reasonLabel: "Sem motivo registrado",
        reasonText: null, amountCents: manualDiscountOf(order),
        authorUserId: null, authorName: null, authorRole: null,
        legacy: true, at: order.closedAt!.toISOString(),
      });
    }
  }
  for (const item of raw.items) {
    if (item.status !== "cancelled" || !inRange(item.cancelledAt) ||
        coveredItems.has(item.id)) continue;
    const order = orderById.get(item.orderId);
    // Item derrubado pelo cancelamento da comanda já está na linha
    // da comanda (ajuste ou legado).
    if (order?.status === "cancelled") continue;
    rows.push({
      id: `legacy-item-${item.id}`, kind: "item_cancel",
      orderId: item.orderId, itemId: item.id,
      itemName: item.productName, reasonCode: null,
      reasonLabel: "Sem motivo registrado", reasonText: null,
      amountCents: item.quantity * item.unitPriceCents,
      authorUserId: null, authorName: null, authorRole: null,
      legacy: true, at: item.cancelledAt!.toISOString(),
    });
  }
  return rows.sort((a, b) => a.at.localeCompare(b.at));
}

interface PeriodSlice {
  closed: ReportRawData["orders"];
  closedIds: Set<string>;
  items: OrderItem[];
  adjustments: AdjustmentRow[];
}

function slicePeriod(
  raw: ReportRawData, period: FinancePeriod,
): PeriodSlice {
  const closed = raw.orders.filter(({ order }) =>
    order.status === "closed" && order.closedAt !== null &&
    order.closedAt >= period.fromUtc && order.closedAt < period.toUtc);
  const closedIds = new Set(closed.map((o) => o.order.id));
  const items = raw.items.filter((i) =>
    closedIds.has(i.orderId) && i.status !== "cancelled");
  return {
    closed, closedIds, items,
    adjustments: buildAdjustmentRows(raw, period.fromUtc, period.toUtc),
  };
}

function summarize(slice: PeriodSlice, raw: ReportRawData,
  period: FinancePeriod) {
  const revenueCents = slice.closed.reduce(
    (s, o) => s + o.order.totalCents, 0);
  const orders = slice.closed.length;
  const cmvCents = raw.stockMovements
    .filter((m) => m.type === "saida" &&
      m.createdAt >= period.fromUtc && m.createdAt < period.toUtc)
    .reduce((s, m) => s + m.totalCostCents, 0);
  const byKind = (kind: AdjustmentRow["kind"]) => {
    const rows = slice.adjustments.filter((r) => r.kind === kind);
    return {
      count: rows.length,
      amountCents: rows.reduce((s, r) => s + r.amountCents, 0),
    };
  };
  return {
    revenueCents,
    orders,
    avgTicketCents: orders > 0 ? Math.round(revenueCents / orders) : 0,
    subtotalCents: slice.closed.reduce(
      (s, o) => s + o.order.subtotalCents, 0),
    discountsCents: slice.closed.reduce(
      (s, o) => s + o.order.discountCents, 0),
    manualDiscounts: byKind("manual_discount"),
    couponDiscountCents: slice.closed.reduce(
      (s, o) => s + o.order.couponDiscountCents, 0),
    loyaltyDiscountCents: slice.closed.reduce(
      (s, o) => s + o.order.loyaltyDiscountCents, 0),
    serviceFeesCents: slice.closed.reduce(
      (s, o) => s + o.order.serviceFeeCents, 0),
    itemsSold: slice.items.reduce((s, i) => s + i.quantity, 0),
    itemCancellations: byKind("item_cancel"),
    orderCancellations: byKind("order_cancel"),
    cmvCents,
  };
}

export type ReportSummary = ReturnType<typeof summarize>;

function compareSummaries(
  current: ReportSummary, previous: ReportSummary,
) {
  const metric = (key: string, label: string, cur: number, prev: number) =>
    ({ key, label, current: cur, previous: prev,
       changePct: changePct(cur, prev) });
  return [
    metric("revenueCents", "Receita (total cobrado)",
      current.revenueCents, previous.revenueCents),
    metric("orders", "Comandas fechadas",
      current.orders, previous.orders),
    metric("avgTicketCents", "Ticket médio",
      current.avgTicketCents, previous.avgTicketCents),
    metric("itemsSold", "Itens vendidos",
      current.itemsSold, previous.itemsSold),
    metric("discountsCents", "Descontos (total)",
      current.discountsCents, previous.discountsCents),
    metric("manualDiscountsCents", "Desconto manual",
      current.manualDiscounts.amountCents,
      previous.manualDiscounts.amountCents),
    metric("serviceFeesCents", "Taxa de serviço",
      current.serviceFeesCents, previous.serviceFeesCents),
    metric("cmvCents", "CMV (baixa de estoque)",
      current.cmvCents, previous.cmvCents),
    metric("itemCancellationsCents", "Itens cancelados (R$)",
      current.itemCancellations.amountCents,
      previous.itemCancellations.amountCents),
    metric("orderCancellations", "Comandas canceladas",
      current.orderCancellations.count,
      previous.orderCancellations.count),
  ];
}

/** Curva ABC: A até 80% da receita acumulada, B até 95%, C o resto. */
function computeAbc(slice: PeriodSlice) {
  const byProduct = new Map<string, {
    productId: string | null; name: string;
    quantity: number; revenueCents: number;
  }>();
  let excludedDeliveryFeeCents = 0;
  for (const item of slice.items) {
    if (isDeliveryFeeItem(item)) {
      excludedDeliveryFeeCents += item.quantity * item.unitPriceCents;
      continue;
    }
    const key = item.productId ??
      `name:${item.productName.toLowerCase()}`;
    const row = byProduct.get(key) ?? {
      productId: item.productId, name: item.productName,
      quantity: 0, revenueCents: 0,
    };
    row.quantity += item.quantity;
    row.revenueCents += item.quantity * item.unitPriceCents;
    byProduct.set(key, row);
  }
  const sorted = [...byProduct.values()].sort((a, b) =>
    b.revenueCents - a.revenueCents || b.quantity - a.quantity ||
    a.name.localeCompare(b.name));
  const totalRevenueCents = sorted.reduce(
    (s, r) => s + r.revenueCents, 0);
  const totalQuantity = sorted.reduce((s, r) => s + r.quantity, 0);
  let cumulative = 0;
  const rows = sorted.map((row) => {
    const before = cumulative;
    cumulative += row.revenueCents;
    // A classe é decidida pela acumulada ANTES do item: quem cruza
    // os 80% ainda é A (é ele que fecha a faixa).
    const abcClass = totalRevenueCents === 0 ? "C"
      : before / totalRevenueCents < 0.8 ? "A"
      : before / totalRevenueCents < 0.95 ? "B" : "C";
    return {
      ...row, abcClass,
      revenueSharePct: sharePct(row.revenueCents, totalRevenueCents),
      quantitySharePct: sharePct(row.quantity, totalQuantity),
      cumulativeRevenuePct: sharePct(cumulative, totalRevenueCents),
      avgUnitPriceCents: row.quantity > 0
        ? Math.round(row.revenueCents / row.quantity) : 0,
    };
  });
  const classSummary = (["A", "B", "C"] as const).map((abcClass) => {
    const inClass = rows.filter((r) => r.abcClass === abcClass);
    return {
      abcClass, products: inClass.length,
      quantity: inClass.reduce((s, r) => s + r.quantity, 0),
      revenueCents: inClass.reduce((s, r) => s + r.revenueCents, 0),
      revenueSharePct: sharePct(
        inClass.reduce((s, r) => s + r.revenueCents, 0),
        totalRevenueCents),
    };
  });
  return { rows, classSummary, totalRevenueCents, totalQuantity,
           excludedDeliveryFeeCents };
}

/** Heatmap pico: dia da semana (0=domingo) × hora, no fuso. */
function computeHeatmap(slice: PeriodSlice, tz: string) {
  const cells = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    hours: Array.from({ length: 24 }, (_, hour) => ({
      hour, orders: 0, revenueCents: 0,
    })),
  }));
  for (const { order } of slice.closed) {
    const { weekday, hour } = zonedDateTime(order.closedAt!, tz);
    const cell = cells[weekday]!.hours[hour]!;
    cell.orders += 1;
    cell.revenueCents += order.totalCents;
  }
  let peak: { weekday: number; hour: number; orders: number;
              revenueCents: number } | null = null;
  for (const day of cells)
    for (const cell of day.hours)
      if (cell.orders > 0 && (!peak ||
          cell.revenueCents > peak.revenueCents ||
          (cell.revenueCents === peak.revenueCents &&
            cell.orders > peak.orders)))
        peak = { weekday: day.weekday, ...cell };
  const byHour = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    orders: cells.reduce((s, d) => s + d.hours[hour]!.orders, 0),
    revenueCents: cells.reduce(
      (s, d) => s + d.hours[hour]!.revenueCents, 0),
  }));
  const byWeekday = cells.map((day) => ({
    weekday: day.weekday,
    orders: day.hours.reduce((s, h) => s + h.orders, 0),
    revenueCents: day.hours.reduce((s, h) => s + h.revenueCents, 0),
  }));
  return { cells, byHour, byWeekday, peak };
}

function computeWaiters(slice: PeriodSlice, raw: ReportRawData) {
  const memberById = new Map(raw.members.map((m) => [m.userId, m]));
  interface Row {
    userId: string | null; name: string; role: string | null;
    salesCents: number; orders: number; itemsSold: number;
    itemCancellations: number; itemCancellationCents: number;
    orderCancellations: number; orderCancellationCents: number;
    discounts: number; discountCents: number;
  }
  const rows = new Map<string, Row>();
  const rowFor = (userId: string | null, fallbackName: string) => {
    const key = userId ?? "__none__";
    let row = rows.get(key);
    if (!row) {
      const member = userId ? memberById.get(userId) : undefined;
      row = {
        userId, name: member?.name ?? fallbackName,
        role: member?.role ?? null,
        salesCents: 0, orders: 0, itemsSold: 0,
        itemCancellations: 0, itemCancellationCents: 0,
        orderCancellations: 0, orderCancellationCents: 0,
        discounts: 0, discountCents: 0,
      };
      rows.set(key, row);
    }
    return row;
  };
  const itemsByOrder = new Map<string, number>();
  for (const item of slice.items)
    itemsByOrder.set(item.orderId,
      (itemsByOrder.get(item.orderId) ?? 0) + item.quantity);
  for (const { order } of slice.closed) {
    const row = rowFor(order.waiterId, "Sem garçom identificado");
    row.salesCents += order.totalCents;
    row.orders += 1;
    row.itemsSold += itemsByOrder.get(order.id) ?? 0;
  }
  for (const adj of slice.adjustments) {
    const row = rowFor(adj.authorUserId,
      adj.legacy ? "Sem autor (antes do registro)" : "Sem autor");
    if (adj.authorName && row.name.startsWith("Sem ")) {
      row.name = adj.authorName;
      row.role = adj.authorRole;
    }
    if (adj.kind === "item_cancel") {
      row.itemCancellations += 1;
      row.itemCancellationCents += adj.amountCents;
    } else if (adj.kind === "order_cancel") {
      row.orderCancellations += 1;
      row.orderCancellationCents += adj.amountCents;
    } else {
      row.discounts += 1;
      row.discountCents += adj.amountCents;
    }
  }
  return [...rows.values()]
    .map((row) => ({
      ...row,
      avgTicketCents: row.orders > 0
        ? Math.round(row.salesCents / row.orders) : 0,
    }))
    .sort((a, b) => b.salesCents - a.salesCents ||
      b.orders - a.orders || a.name.localeCompare(b.name));
}

function computeAdjustments(slice: PeriodSlice) {
  const rows = slice.adjustments;
  const group = (
    keyOf: (r: AdjustmentRow) => string,
    labelOf: (r: AdjustmentRow) => string,
  ) => {
    const map = new Map<string, {
      key: string; label: string; count: number; amountCents: number;
    }>();
    for (const row of rows) {
      const key = keyOf(row);
      const entry = map.get(key) ?? {
        key, label: labelOf(row), count: 0, amountCents: 0,
      };
      entry.count += 1;
      entry.amountCents += row.amountCents;
      map.set(key, entry);
    }
    return [...map.values()].sort((a, b) =>
      b.amountCents - a.amountCents || b.count - a.count);
  };
  return {
    rows,
    byKind: group((r) => r.kind, (r) => ({
      item_cancel: "Cancelamento de item",
      order_cancel: "Cancelamento de comanda",
      manual_discount: "Desconto manual",
    }[r.kind])),
    byReason: group(
      (r) => r.reasonCode ?? (r.reasonText ? "__livre__" : "__sem__"),
      (r) => r.reasonLabel),
    byAuthor: group(
      (r) => r.authorUserId ?? "__none__",
      (r) => r.authorName ??
        (r.legacy ? "Sem autor (antes do registro)" : "Sem autor")),
  };
}

/** Tempo de mesa (abertura→fechamento) e giro no período. */
function computeTables(
  slice: PeriodSlice, raw: ReportRawData, period: FinancePeriod,
) {
  const tableOrders = slice.closed.filter(({ order }) =>
    order.type === "table" && order.closedAt !== null);
  const durations = tableOrders
    .map(({ order }) =>
      (order.closedAt!.getTime() - order.openedAt.getTime()) / 60_000)
    .filter((m) => m >= 0)
    .sort((a, b) => a - b);
  const avg = durations.length > 0
    ? durations.reduce((s, v) => s + v, 0) / durations.length : null;
  const median = durations.length > 0
    ? durations[Math.floor((durations.length - 1) / 2)]! : null;
  const days = Math.round(
    (Date.parse(period.to) - Date.parse(period.from)) / 86_400_000) + 1;
  const byTableMap = new Map<string, {
    tableId: string | null; label: string; orders: number;
    revenueCents: number; totalMinutes: number;
  }>();
  for (const { order, tableLabel } of tableOrders) {
    const key = order.tableId ?? "__none__";
    const row = byTableMap.get(key) ?? {
      tableId: order.tableId, label: tableLabel ?? "Mesa removida",
      orders: 0, revenueCents: 0, totalMinutes: 0,
    };
    row.orders += 1;
    row.revenueCents += order.totalCents;
    row.totalMinutes += Math.max(0,
      (order.closedAt!.getTime() - order.openedAt.getTime()) / 60_000);
    byTableMap.set(key, row);
  }
  return {
    tableOrders: tableOrders.length,
    activeTables: raw.activeTables,
    days,
    avgMinutes: avg === null ? null : pct2(avg),
    medianMinutes: median === null ? null : pct2(median),
    /** Giros por mesa por dia (comandas de mesa ÷ mesas ÷ dias). */
    turnsPerTablePerDay: raw.activeTables > 0
      ? pct2(tableOrders.length / raw.activeTables / days) : null,
    revenuePerTableCents: raw.activeTables > 0
      ? Math.round(tableOrders.reduce(
          (s, o) => s + o.order.totalCents, 0) / raw.activeTables)
      : null,
    byTable: [...byTableMap.values()]
      .map((row) => ({
        tableId: row.tableId, label: row.label, orders: row.orders,
        revenueCents: row.revenueCents,
        avgMinutes: row.orders > 0
          ? pct2(row.totalMinutes / row.orders) : null,
        turnsPerDay: pct2(row.orders / days),
      }))
      .sort((a, b) => b.revenueCents - a.revenueCents ||
        a.label.localeCompare(b.label)),
  };
}

/**
 * Custo estimado de um item vendido (milésimos de centavo):
 * ficha do produto; pizza meio a meio = metade da ficha de cada
 * sabor; combo = ficha dos componentes; adicionais somam a ficha
 * da opção. Produto/componente sem ficha conta 0 e marca parcial.
 */
function itemCostMillicents(
  item: OrderItem, raw: ReportRawData,
  recipeByProduct: Map<string, number | null>,
): { millicents: number; complete: boolean } {
  let millicents = 0;
  let complete = true;
  const addRecipe = (productId: string | null, factor: number) => {
    if (!productId || factor <= 0) return;
    const cost = recipeByProduct.get(productId);
    if (cost === null || cost === undefined) { complete = false; return; }
    millicents += cost * factor;
  };
  const halves = item.components.filter((c) => c.kind === "pizza_half");
  if (halves.length > 0) {
    for (const half of halves)
      addRecipe(half.productId, item.quantity * 0.5);
  } else if (item.components.some((c) => c.kind === "combo")) {
    for (const comp of item.components)
      if (comp.kind === "combo")
        addRecipe(comp.productId, item.quantity * comp.quantity);
  } else {
    addRecipe(item.productId, item.quantity);
  }
  for (const mod of item.modifiers) {
    if (!mod.optionId) continue;
    const cost = raw.optionRecipeCostMillicents[mod.optionId];
    if (cost === undefined) { complete = false; continue; }
    millicents += cost * mod.quantity * item.quantity;
  }
  return { millicents, complete };
}

/** Margem por produto: preço de catálogo × CMV da ficha + realizado. */
function computeMargin(slice: PeriodSlice, raw: ReportRawData) {
  const recipeByProduct = new Map(
    raw.products.map((p) => [p.id, p.recipeCostMillicents]));
  const sold = new Map<string, {
    quantity: number; revenueCents: number;
    costMillicents: number; complete: boolean;
  }>();
  for (const item of slice.items) {
    if (!item.productId || isDeliveryFeeItem(item)) continue;
    const row = sold.get(item.productId) ?? {
      quantity: 0, revenueCents: 0, costMillicents: 0, complete: true,
    };
    row.quantity += item.quantity;
    row.revenueCents += item.quantity * item.unitPriceCents;
    const cost = itemCostMillicents(item, raw, recipeByProduct);
    row.costMillicents += cost.millicents;
    row.complete = row.complete && cost.complete;
    sold.set(item.productId, row);
  }
  const rows = raw.products
    .filter((p) => p.active || sold.has(p.id))
    .map((product) => {
      const sale = sold.get(product.id);
      const unitCostCents = product.recipeCostMillicents === null
        ? null : pct2(product.recipeCostMillicents / 1000);
      const estimatedCostCents = sale
        ? Math.round(sale.costMillicents / 1000) : 0;
      return {
        productId: product.id, name: product.name,
        active: product.active,
        priceCents: product.priceCents,
        /** CMV da ficha por unidade; null = produto sem ficha. */
        unitCostCents,
        unitMarginCents: unitCostCents === null ? null
          : pct2(product.priceCents - unitCostCents),
        marginPct: unitCostCents === null || product.priceCents === 0
          ? null
          : pct2((product.priceCents - unitCostCents) /
              product.priceCents * 100),
        cmvPct: unitCostCents === null || product.priceCents === 0
          ? null : pct2(unitCostCents / product.priceCents * 100),
        quantitySold: sale?.quantity ?? 0,
        revenueCents: sale?.revenueCents ?? 0,
        estimatedCostCents,
        estimatedMarginCents: (sale?.revenueCents ?? 0) -
          estimatedCostCents,
        /** false = algum componente/adicional sem ficha (custo parcial). */
        costComplete: sale ? sale.complete
          : product.recipeCostMillicents !== null,
      };
    })
    .sort((a, b) => b.revenueCents - a.revenueCents ||
      a.name.localeCompare(b.name));
  return {
    rows,
    productsWithoutRecipe: rows.filter(
      (r) => r.unitCostCents === null).length,
    totalRevenueCents: rows.reduce((s, r) => s + r.revenueCents, 0),
    totalEstimatedCostCents: rows.reduce(
      (s, r) => s + r.estimatedCostCents, 0),
  };
}

export function computeOwnerReports(
  raw: ReportRawData, periods: ReportPeriods,
) {
  const { current, previous } = periods;
  const slice = slicePeriod(raw, current);
  const prevSlice = slicePeriod(raw, previous);
  const summary = summarize(slice, raw, current);
  const previousSummary = summarize(prevSlice, raw, previous);
  const channels = computeSalesByChannel(slice.closed.map((o) => ({
    order: o.order, delivery: o.delivery,
  })));
  const prevChannels = computeSalesByChannel(
    prevSlice.closed.map((o) => ({
      order: o.order, delivery: o.delivery,
    })));
  const prevChannelGross = new Map(
    prevChannels.map((c) => [c.channel, c.grossCents]));
  return {
    period: { from: current.from, to: current.to, tz: current.tz },
    previousPeriod: {
      from: previous.from, to: previous.to, tz: previous.tz,
    },
    summary,
    previousSummary,
    comparison: compareSummaries(summary, previousSummary),
    abc: computeAbc(slice),
    heatmap: computeHeatmap(slice, current.tz),
    waiters: computeWaiters(slice, raw),
    adjustments: computeAdjustments(slice),
    tables: computeTables(slice, raw, current),
    margin: computeMargin(slice, raw),
    channels: channels.map((channel) => ({
      ...channel,
      previousGrossCents: prevChannelGross.get(channel.channel) ?? 0,
      changePct: changePct(channel.grossCents,
        prevChannelGross.get(channel.channel) ?? 0),
    })),
  };
}

export type OwnerReports = ReturnType<typeof computeOwnerReports>;

// ---- CSV (separador ; p/ Excel pt-BR, sem injeção de fórmula) ----

export const buildCsv = (rows: Array<Array<string | number>>): string =>
  rows.map((row) => row.map(csvField).join(";")).join("\r\n") + "\r\n";

const WEEKDAY_LABELS = [
  "domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado",
];
export const weekdayLabel = (weekday: number) =>
  WEEKDAY_LABELS[weekday] ?? String(weekday);

export const REPORT_CSV_KINDS = [
  "comparativo", "abc", "heatmap", "garcons",
  "cancelamentos-descontos", "mesas", "margem", "canais",
] as const;
export type ReportCsvKind = typeof REPORT_CSV_KINDS[number];

export function buildReportCsv(
  kind: ReportCsvKind, reports: OwnerReports,
): string {
  switch (kind) {
    case "comparativo":
      return buildCsv([
        ["metrica", "periodo_atual", "periodo_anterior", "variacao_pct"],
        ...reports.comparison.map((m) => [
          m.label, m.current, m.previous,
          m.changePct === null ? "" : String(m.changePct).replace(".", ","),
        ]),
      ]);
    case "abc":
      return buildCsv([
        ["produto", "classe_abc", "quantidade", "receita_centavos",
         "receita_reais", "participacao_receita_pct",
         "participacao_quantidade_pct", "receita_acumulada_pct",
         "preco_medio_centavos"],
        ...reports.abc.rows.map((r) => [
          r.name, r.abcClass, r.quantity, r.revenueCents,
          reais(r.revenueCents),
          String(r.revenueSharePct).replace(".", ","),
          String(r.quantitySharePct).replace(".", ","),
          String(r.cumulativeRevenuePct).replace(".", ","),
          r.avgUnitPriceCents,
        ]),
      ]);
    case "heatmap": {
      const rows: Array<Array<string | number>> = [[
        "dia_semana", "hora", "comandas", "receita_centavos",
        "receita_reais",
      ]];
      for (const day of reports.heatmap.cells)
        for (const cell of day.hours)
          rows.push([weekdayLabel(day.weekday), cell.hour, cell.orders,
            cell.revenueCents, reais(cell.revenueCents)]);
      return buildCsv(rows);
    }
    case "garcons":
      return buildCsv([
        ["atendente", "papel", "vendas_centavos", "vendas_reais",
         "comandas", "ticket_medio_centavos", "itens_vendidos",
         "itens_cancelados", "itens_cancelados_centavos",
         "comandas_canceladas", "comandas_canceladas_centavos",
         "descontos", "descontos_centavos"],
        ...reports.waiters.map((w) => [
          w.name, w.role ?? "", w.salesCents, reais(w.salesCents),
          w.orders, w.avgTicketCents, w.itemsSold,
          w.itemCancellations, w.itemCancellationCents,
          w.orderCancellations, w.orderCancellationCents,
          w.discounts, w.discountCents,
        ]),
      ]);
    case "cancelamentos-descontos":
      return buildCsv([
        ["data_hora", "tipo", "comanda", "item", "motivo",
         "motivo_texto", "valor_centavos", "valor_reais", "autor",
         "papel", "legado_sem_autor"],
        ...reports.adjustments.rows.map((r) => [
          r.at,
          { item_cancel: "cancelamento_item",
            order_cancel: "cancelamento_comanda",
            manual_discount: "desconto_manual" }[r.kind],
          r.orderId, r.itemName ?? "", r.reasonLabel,
          r.reasonText ?? "", r.amountCents, reais(r.amountCents),
          r.authorName ?? "", r.authorRole ?? "",
          r.legacy ? "sim" : "nao",
        ]),
      ]);
    case "mesas":
      return buildCsv([
        ["mesa", "comandas", "receita_centavos", "receita_reais",
         "tempo_medio_minutos", "giros_por_dia"],
        ...reports.tables.byTable.map((t) => [
          t.label, t.orders, t.revenueCents, reais(t.revenueCents),
          t.avgMinutes === null ? ""
            : String(t.avgMinutes).replace(".", ","),
          String(t.turnsPerDay).replace(".", ","),
        ]),
      ]);
    case "margem":
      return buildCsv([
        ["produto", "ativo", "preco_centavos", "cmv_ficha_centavos",
         "margem_unitaria_centavos", "margem_pct", "cmv_pct",
         "quantidade_vendida", "receita_centavos",
         "custo_estimado_centavos", "margem_estimada_centavos",
         "custo_completo"],
        ...reports.margin.rows.map((r) => [
          r.name, r.active ? "sim" : "nao", r.priceCents,
          r.unitCostCents === null ? ""
            : String(r.unitCostCents).replace(".", ","),
          r.unitMarginCents === null ? ""
            : String(r.unitMarginCents).replace(".", ","),
          r.marginPct === null ? ""
            : String(r.marginPct).replace(".", ","),
          r.cmvPct === null ? "" : String(r.cmvPct).replace(".", ","),
          r.quantitySold, r.revenueCents, r.estimatedCostCents,
          r.estimatedMarginCents, r.costComplete ? "sim" : "nao",
        ]),
      ]);
    case "canais":
      return buildCsv([
        ["canal", "comandas", "bruto_centavos", "bruto_reais",
         "taxa_canal_pct", "taxa_canal_estimada_centavos",
         "liquido_centavos", "bruto_periodo_anterior_centavos",
         "variacao_pct"],
        ...reports.channels.map((c) => [
          c.channel, c.orders, c.grossCents, reais(c.grossCents),
          String(c.feePercent).replace(".", ","),
          c.estimatedFeeCents, c.netCents, c.previousGrossCents,
          c.changePct === null ? ""
            : String(c.changePct).replace(".", ","),
        ]),
      ]);
  }
}

// ---- Pacote mensal do contador (ZIP sem dependência) ----

export interface AccountantPackage {
  files: Array<{ name: string; content: string }>;
  totals: {
    salesCents: number; orders: number; paymentsCents: number;
    channelFeesCents: number; serviceFeesCents: number;
    fiscalDocuments: number; fiscalTotalCents: number;
    financialRevenueCents: number; financialExpenseCents: number;
    cmvCents: number; couponDiscountCents: number;
    pointsEarned: number; pointsRedeemed: number;
  };
}

export function buildAccountantPackage(
  raw: ReportRawData, period: FinancePeriod,
  meta: { tenantName: string; generatedAt: Date },
): AccountantPackage {
  const slice = slicePeriod(raw, period);
  const summary = summarize(slice, raw, period);
  const tz = period.tz;

  // 01 — vendas por dia (todos os dias do período, mesmo zerados).
  const byDay = new Map<string, {
    orders: number; subtotal: number; discounts: number;
    serviceFees: number; total: number;
  }>();
  for (let date = period.from; date <= period.to;
       date = addDaysToDateStr(date, 1))
    byDay.set(date, { orders: 0, subtotal: 0, discounts: 0,
                      serviceFees: 0, total: 0 });
  for (const { order } of slice.closed) {
    const row = byDay.get(zonedDateStr(order.closedAt!, tz));
    if (!row) continue;
    row.orders += 1;
    row.subtotal += order.subtotalCents;
    row.discounts += order.discountCents;
    row.serviceFees += order.serviceFeeCents;
    row.total += order.totalCents;
  }
  const salesByDay = buildCsv([
    ["data", "comandas", "subtotal_centavos", "descontos_centavos",
     "taxa_servico_centavos", "total_centavos", "total_reais",
     "ticket_medio_centavos"],
    ...[...byDay.entries()].map(([date, r]) => [
      date, r.orders, r.subtotal, r.discounts, r.serviceFees, r.total,
      reais(r.total),
      r.orders > 0 ? Math.round(r.total / r.orders) : 0,
    ]),
  ]);

  // 02 — por método de pagamento. Dinheiro líquido de troco p/ a
  // soma fechar com o total de vendas (mesma regra do caixa).
  const changeByOrder = new Map(
    slice.closed.map((o) => [o.order.id, o.order.changeCents]));
  const byMethod = new Map<string, {
    count: number; gross: number; change: number;
  }>();
  const ordersWithCash = new Set<string>();
  for (const payment of raw.payments) {
    if (!slice.closedIds.has(payment.orderId) ||
        payment.reversedAt !== null) continue;
    const row = byMethod.get(payment.method) ??
      { count: 0, gross: 0, change: 0 };
    row.count += 1;
    row.gross += payment.amountCents;
    byMethod.set(payment.method, row);
    if (payment.method === "cash") ordersWithCash.add(payment.orderId);
  }
  const cashRow = byMethod.get("cash");
  if (cashRow)
    for (const orderId of ordersWithCash)
      cashRow.change += changeByOrder.get(orderId) ?? 0;
  const paymentsTotal = [...byMethod.values()]
    .reduce((s, r) => s + r.gross - r.change, 0);
  const salesByMethod = buildCsv([
    ["metodo", "pagamentos", "valor_bruto_centavos", "troco_centavos",
     "valor_liquido_centavos", "valor_liquido_reais"],
    ...[...byMethod.entries()]
      .sort((a, b) => (b[1].gross - b[1].change) -
        (a[1].gross - a[1].change))
      .map(([method, r]) => [
        method, r.count, r.gross, r.change, r.gross - r.change,
        reais(r.gross - r.change),
      ]),
  ]);

  // 03 — taxas de canal e de serviço por canal.
  const channels = computeSalesByChannel(slice.closed.map((o) => ({
    order: o.order, delivery: o.delivery,
  })));
  const serviceFeeByChannel = new Map<string, number>();
  const deliveryFeeByChannel = new Map<string, number>();
  for (const entry of slice.closed) {
    const channel = salesChannelOf({
      order: entry.order, delivery: entry.delivery,
    });
    serviceFeeByChannel.set(channel,
      (serviceFeeByChannel.get(channel) ?? 0) +
        entry.order.serviceFeeCents);
    deliveryFeeByChannel.set(channel,
      (deliveryFeeByChannel.get(channel) ?? 0) +
        (entry.delivery?.deliveryFeeCents ?? 0));
  }
  const channelFees = buildCsv([
    ["canal", "comandas", "bruto_centavos", "bruto_reais",
     "taxa_canal_pct", "taxa_canal_estimada_centavos",
     "taxa_entrega_centavos", "taxa_servico_centavos",
     "liquido_estimado_centavos"],
    ...channels.map((c) => [
      c.channel, c.orders, c.grossCents, reais(c.grossCents),
      String(c.feePercent).replace(".", ","),
      c.estimatedFeeCents, deliveryFeeByChannel.get(c.channel) ?? 0,
      serviceFeeByChannel.get(c.channel) ?? 0, c.netCents,
    ]),
  ]);

  // 04 — documentos fiscais SIMULADOS emitidos/cancelados no período.
  const fiscalDocs = raw.fiscalDocuments
    .filter((d) => {
      const at = d.issuedAt ?? d.createdAt;
      return (at >= period.fromUtc && at < period.toUtc) ||
        (d.cancelledAt !== null && d.cancelledAt >= period.fromUtc &&
          d.cancelledAt < period.toUtc);
    })
    .sort((a, b) => (a.issuedAt ?? a.createdAt).getTime() -
      (b.issuedAt ?? b.createdAt).getTime());
  const fiscalCsv = buildCsv([
    ["documento", "comanda", "tipo", "status", "chave_acesso",
     "protocolo", "total_centavos", "total_reais", "emitido_em",
     "cancelado_em", "simulado"],
    ...fiscalDocs.map((d) => [
      d.id, d.orderId, d.type, d.status, d.accessKey ?? "",
      d.protocol ?? "", d.totalCents, reais(d.totalCents),
      d.issuedAt?.toISOString() ?? "",
      d.cancelledAt?.toISOString() ?? "", "sim",
    ]),
  ]);

  // 05 — financeiro manual por competência (venda derivada fica no
  // 01; lançamento origin venda/canal é informativo e não duplica).
  const entries = raw.financialEntries
    .filter((e) => e.origin === "manual" &&
      e.dueDate >= period.from && e.dueDate <= period.to)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) ||
      a.createdAt.getTime() - b.createdAt.getTime());
  const financialCsv = buildCsv([
    ["vencimento", "tipo", "categoria", "descricao",
     "valor_centavos", "valor_reais", "pago_em", "metodo_pagamento",
     "status", "lancamento"],
    ...entries.map((e) => {
      const signed = e.type === "despesa" ? -e.amountCents
        : e.amountCents;
      return [
        e.dueDate, e.type, e.category, e.description, signed,
        reais(signed), e.paidAt ?? "", e.paymentMethod ?? "",
        e.paidAt ? "pago" : "em aberto", e.id,
      ];
    }),
  ]);

  // 06 — estoque/CMV por insumo no período + saldo atual.
  const movements = raw.stockMovements.filter((m) =>
    m.createdAt >= period.fromUtc && m.createdAt < period.toUtc);
  const ingredientById = new Map(raw.ingredients.map((i) => [i.id, i]));
  const stockRows = new Map<string, {
    entradaQtd: number; entradaCents: number;
    saidaQtd: number; saidaCents: number;
    perdaQtd: number; perdaCents: number;
    ajusteQtd: number; ajusteCents: number;
  }>();
  for (const m of movements) {
    const row = stockRows.get(m.ingredientId) ?? {
      entradaQtd: 0, entradaCents: 0, saidaQtd: 0, saidaCents: 0,
      perdaQtd: 0, perdaCents: 0, ajusteQtd: 0, ajusteCents: 0,
    };
    if (m.type === "entrada") {
      row.entradaQtd += m.quantity; row.entradaCents += m.totalCostCents;
    } else if (m.type === "saida") {
      row.saidaQtd += m.quantity; row.saidaCents += m.totalCostCents;
    } else if (m.type === "perda") {
      row.perdaQtd += m.quantity; row.perdaCents += m.totalCostCents;
    } else {
      row.ajusteQtd += m.quantity; row.ajusteCents += m.totalCostCents;
    }
    stockRows.set(m.ingredientId, row);
  }
  const qty = (v: number) => String(Math.round(v * 1000) / 1000)
    .replace(".", ",");
  const stockCsv = buildCsv([
    ["insumo", "unidade", "entradas_qtd", "entradas_centavos",
     "saidas_cmv_qtd", "saidas_cmv_centavos", "perdas_qtd",
     "perdas_centavos", "ajustes_qtd", "ajustes_centavos",
     "estoque_atual_qtd", "custo_medio_milesimos_centavo_unidade"],
    ...[...stockRows.entries()]
      .map(([ingredientId, r]) => {
        const ingredient = ingredientById.get(ingredientId);
        return [
          ingredient?.name ?? "(insumo removido)",
          ingredient?.unit ?? "",
          qty(r.entradaQtd), r.entradaCents,
          qty(r.saidaQtd), r.saidaCents,
          qty(r.perdaQtd), r.perdaCents,
          qty(r.ajusteQtd), r.ajusteCents,
          ingredient ? qty(ingredient.stockQuantity) : "",
          ingredient?.costMillicentsPerUnit ?? "",
        ];
      })
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]);

  // 07 — cupons e pontos concedidos/resgatados (sem telefone/nome:
  // o contador não precisa do dado pessoal).
  const redemptions = raw.couponRedemptions.filter((r) =>
    r.status === "active" && r.createdAt >= period.fromUtc &&
    r.createdAt < period.toUtc);
  const byCoupon = new Map<string, { uses: number; discount: number }>();
  for (const r of redemptions) {
    const code = r.couponCode ?? "(cupom removido)";
    const row = byCoupon.get(code) ?? { uses: 0, discount: 0 };
    row.uses += 1;
    row.discount += r.discountCents;
    byCoupon.set(code, row);
  }
  const loyalty = raw.loyaltyMovements.filter((m) =>
    m.createdAt >= period.fromUtc && m.createdAt < period.toUtc);
  const pointsByType = new Map<string, { count: number; points: number }>();
  for (const m of loyalty) {
    const row = pointsByType.get(m.type) ?? { count: 0, points: 0 };
    row.count += 1;
    row.points += m.points;
    pointsByType.set(m.type, row);
  }
  const loyaltyCsv = buildCsv([
    ["tipo", "codigo_ou_movimento", "quantidade", "pontos",
     "desconto_centavos", "desconto_reais"],
    ...[...byCoupon.entries()]
      .sort((a, b) => b[1].discount - a[1].discount)
      .map(([code, r]) => [
        "cupom", code, r.uses, "", r.discount, reais(r.discount),
      ]),
    ...[...pointsByType.entries()].map(([type, r]) => [
      "pontos", type, r.count, r.points, "", "",
    ]),
  ]);

  // 08 — cancelamentos e descontos com motivo/autor.
  const adjustmentsCsv = buildReportCsv("cancelamentos-descontos", {
    adjustments: computeAdjustments(slice),
  } as OwnerReports);

  const totals = {
    salesCents: summary.revenueCents,
    orders: summary.orders,
    paymentsCents: paymentsTotal,
    channelFeesCents: channels.reduce(
      (s, c) => s + c.estimatedFeeCents, 0),
    serviceFeesCents: summary.serviceFeesCents,
    fiscalDocuments: fiscalDocs.length,
    fiscalTotalCents: fiscalDocs
      .filter((d) => d.status === "authorized")
      .reduce((s, d) => s + d.totalCents, 0),
    financialRevenueCents: entries
      .filter((e) => e.type === "receita")
      .reduce((s, e) => s + e.amountCents, 0),
    financialExpenseCents: entries
      .filter((e) => e.type === "despesa")
      .reduce((s, e) => s + e.amountCents, 0),
    cmvCents: summary.cmvCents,
    couponDiscountCents: redemptions.reduce(
      (s, r) => s + r.discountCents, 0),
    pointsEarned: loyalty.filter((m) => m.type === "ganho")
      .reduce((s, m) => s + m.points, 0),
    pointsRedeemed: -loyalty.filter((m) => m.type === "resgate")
      .reduce((s, m) => s + m.points, 0),
  };

  const readme = [
    `Pacote do contador — ${meta.tenantName}`,
    `Período: ${period.from} a ${period.to} (fuso ${tz})`,
    `Gerado em: ${meta.generatedAt.toISOString()}`,
    "",
    "Arquivos (CSV separados por ;, valores em centavos e em reais):",
    "- 01-vendas-por-dia.csv: comandas fechadas por dia (subtotal,",
    "  descontos, taxa de serviço e total cobrado). A soma de",
    "  total_centavos é a receita de vendas do período:",
    `  ${totals.salesCents} centavos em ${totals.orders} comandas.`,
    "- 02-vendas-por-metodo-pagamento.csv: recebimentos por método;",
    "  dinheiro já líquido de troco, então a soma de",
    "  valor_liquido_centavos fecha com o total de vendas do 01.",
    "- 03-taxas-canal-servico.csv: bruto por canal (salão, balcão,",
    "  iFood etc.), comissão ESTIMADA do canal (percentual snapshot",
    "  do pedido), taxa de entrega e taxa de serviço por canal.",
    "- 04-documentos-fiscais-simulados.csv: documentos emitidos/",
    "  cancelados no período. ATENÇÃO: são SIMULADOS (sandbox),",
    "  sem valor fiscal — nenhum provedor real está conectado e",
    "  nenhuma nota foi transmitida à SEFAZ. Não use como XML/nota",
    "  oficial; serve só p/ conferência interna do fluxo.",
    "- 05-financeiro.csv: lançamentos manuais (receitas/despesas)",
    "  por vencimento/competência. A receita de vendas NÃO se",
    "  repete aqui (está no 01) p/ não duplicar.",
    "- 06-estoque-cmv.csv: entradas, saídas (CMV = baixa automática",
    "  da ficha técnica no fechamento), perdas e ajustes por insumo,",
    "  com saldo atual e custo médio ponderado.",
    "- 07-cupons-pontos.csv: cupons usados (desconto concedido) e",
    "  movimentos de pontos (ganho/resgate/expiração/ajuste), sem",
    "  telefone/nome do cliente.",
    "- 08-cancelamentos-descontos.csv: cancelamentos de item/comanda",
    "  e descontos manuais com motivo e autor (papel). Linhas com",
    "  legado_sem_autor=sim são anteriores ao registro de motivo.",
    "",
    "Convenções: venda conta pela data de fechamento da comanda no",
    "fuso acima; desconto de cupom/pontos já está dentro de",
    "descontos_centavos do 01; taxa de canal é estimativa (o repasse",
    "real do canal pode diferir).",
    "",
  ].join("\r\n");

  return {
    files: [
      { name: "README.txt", content: readme },
      { name: "01-vendas-por-dia.csv", content: salesByDay },
      { name: "02-vendas-por-metodo-pagamento.csv",
        content: salesByMethod },
      { name: "03-taxas-canal-servico.csv", content: channelFees },
      { name: "04-documentos-fiscais-simulados.csv",
        content: fiscalCsv },
      { name: "05-financeiro.csv", content: financialCsv },
      { name: "06-estoque-cmv.csv", content: stockCsv },
      { name: "07-cupons-pontos.csv", content: loyaltyCsv },
      { name: "08-cancelamentos-descontos.csv",
        content: adjustmentsCsv },
    ],
    totals,
  };
}

// ZIP "stored" (sem compressão): formato simples e auditável, sem
// dependência nova. CSV de um mês é pequeno; qualquer descompactador
// abre. Nomes fixos nossos (sem entrada do usuário) = sem path
// traversal. Data fixa do DOS epoch p/ saída determinística.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++)
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data)
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZip(
  files: Array<{ name: string; content: string }>,
): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    // BOM nos CSV p/ Excel pt-BR abrir acento certo (README também).
    const data = Buffer.from(`\uFEFF${file.content}`, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // flag: UTF-8
    local.writeUInt16LE(0, 8); // method: stored
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0x21, 12); // mod date: 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28); // extra len
    chunks.push(local, name, data);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0); // central directory
    header.writeUInt16LE(20, 4); // version made by
    header.writeUInt16LE(20, 6); // version needed
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0x21, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    offset += local.length + name.length + data.length;
  }
  const centralSize = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, ...central, end]);
}
