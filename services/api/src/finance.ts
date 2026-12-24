import type {
  ClosedOrderSale, FinancialEntry, StockMovement,
} from "./store.js";

/**
 * Agregações financeiras (fase 6), puras e compartilhadas: as rotas
 * buscam comandas fechadas/lançamentos/movimentos do período no store
 * e calculam aqui — MemoryStore e PgStore respondem idêntico.
 *
 * DECISÃO (não duplicar receita): a receita de venda é DERIVADA das
 * comandas fechadas (closedAt no período, total cobrado). Lançamento
 * financeiro é só o manual (contas a pagar/receber, outras receitas e
 * despesas). Lançamentos com origin 'venda'/'canal' existem p/
 * conciliação futura e ficam FORA das somas de DRE/fluxo — contar os
 * dois lados duplicaria a receita. A comissão estimada do canal de
 * delivery (snapshot channelFeePercent do pedido) entra no DRE como
 * custo de canal, sem lançamento manual.
 *
 * DRE usa competência: venda pelo fechamento, lançamento manual pelo
 * vencimento (dueDate). Fluxo de caixa usa caixa: venda pelo
 * fechamento, lançamento pela data de pagamento (paidAt). Dinheiro
 * sempre em centavos inteiros.
 */

export interface FinancePeriod {
  /** "YYYY-MM-DD" inclusive, no fuso. */
  from: string;
  to: string;
  tz: string;
  /** Instantes UTC de [from 00:00, to+1 00:00) no fuso. */
  fromUtc: Date;
  toUtc: Date;
}

function tzOffsetMs(date: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"), get("month") - 1, get("day"),
    get("hour") % 24, get("minute"), get("second"));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

const zonedMidnightUtc = (dateStr: string, tz: string): Date => {
  const [y, m, d] = dateStr.split("-").map(Number) as
    [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  let utc = guess - tzOffsetMs(new Date(guess), tz);
  utc = guess - tzOffsetMs(new Date(utc), tz);
  return new Date(utc);
};

export const addDaysToDateStr = (dateStr: string, days: number): string => {
  const [y, m, d] = dateStr.split("-").map(Number) as
    [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** Data "YYYY-MM-DD" de um instante no fuso. */
export function zonedDateStr(date: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

export function financePeriod(
  from: string, to: string, tz: string,
): FinancePeriod {
  return {
    from, to, tz,
    fromUtc: zonedMidnightUtc(from, tz),
    toUtc: zonedMidnightUtc(addDaysToDateStr(to, 1), tz),
  };
}

export type SalesChannel =
  | "salao" | "balcao" | "retirada"
  | "ifood" | "99food" | "whatsapp" | "proprio" | "delivery";
export const SALES_CHANNELS: SalesChannel[] = [
  "salao", "balcao", "retirada",
  "ifood", "99food", "whatsapp", "proprio", "delivery",
];

/**
 * Canal da venda: mesa=salão, balcão, retirada (takeout ou pickup do
 * delivery próprio), delivery pelo tipo do canal; comanda delivery
 * aberta na mão sem delivery_order cai em 'delivery' genérico.
 */
export function salesChannelOf(sale: ClosedOrderSale): SalesChannel {
  if (sale.delivery) {
    if (sale.delivery.fulfillment === "pickup") return "retirada";
    return sale.delivery.channelType;
  }
  switch (sale.order.type) {
    case "table": return "salao";
    case "counter": return "balcao";
    case "takeout": return "retirada";
    case "delivery": return "delivery";
  }
}

/** Comissão estimada da venda (snapshot % do canal sobre o total). */
export const estimatedChannelFeeCents = (sale: ClosedOrderSale): number =>
  sale.delivery
    ? Math.round(sale.order.totalCents *
        sale.delivery.channelFeePercent / 100)
    : 0;

export interface SalesByChannelRow {
  channel: SalesChannel;
  orders: number;
  grossCents: number;
  avgTicketCents: number;
  /** % média ponderada pelo bruto (snapshot dos pedidos). */
  feePercent: number;
  estimatedFeeCents: number;
  netCents: number;
}

export function computeSalesByChannel(
  sales: ClosedOrderSale[],
): SalesByChannelRow[] {
  const byChannel = new Map<SalesChannel, {
    orders: number; grossCents: number; estimatedFeeCents: number;
    feePercentWeighted: number;
  }>();
  for (const sale of sales) {
    const channel = salesChannelOf(sale);
    const row = byChannel.get(channel) ?? {
      orders: 0, grossCents: 0, estimatedFeeCents: 0,
      feePercentWeighted: 0,
    };
    row.orders += 1;
    row.grossCents += sale.order.totalCents;
    row.estimatedFeeCents += estimatedChannelFeeCents(sale);
    row.feePercentWeighted += sale.order.totalCents *
      (sale.delivery?.channelFeePercent ?? 0);
    byChannel.set(channel, row);
  }
  return SALES_CHANNELS
    .filter((channel) => byChannel.has(channel))
    .map((channel) => {
      const row = byChannel.get(channel)!;
      return {
        channel,
        orders: row.orders,
        grossCents: row.grossCents,
        avgTicketCents: row.orders > 0
          ? Math.round(row.grossCents / row.orders) : 0,
        feePercent: row.grossCents > 0
          ? Math.round(row.feePercentWeighted / row.grossCents * 100) / 100
          : 0,
        estimatedFeeCents: row.estimatedFeeCents,
        netCents: row.grossCents - row.estimatedFeeCents,
      };
    });
}

const inCompetence = (entry: FinancialEntry, period: FinancePeriod) =>
  entry.origin === "manual" &&
  entry.dueDate >= period.from && entry.dueDate <= period.to;

export function computeDre(
  sales: ClosedOrderSale[],
  entries: FinancialEntry[],
  movements: StockMovement[],
  period: FinancePeriod,
) {
  const grossRevenueCents = sales.reduce(
    (sum, s) => sum + s.order.totalCents, 0);
  const subtotalCents = sales.reduce(
    (sum, s) => sum + s.order.subtotalCents, 0);
  const discountsCents = sales.reduce(
    (sum, s) => sum + s.order.discountCents, 0);
  const serviceFeesCents = sales.reduce(
    (sum, s) => sum + s.order.serviceFeeCents, 0);
  const deliveryFeesCents = sales.reduce(
    (sum, s) => sum + (s.delivery?.deliveryFeeCents ?? 0), 0);
  const channelFeesCents = sales.reduce(
    (sum, s) => sum + estimatedChannelFeeCents(s), 0);

  const competence = entries.filter((e) => inCompetence(e, period));
  const otherRevenueCents = competence
    .filter((e) => e.type === "receita")
    .reduce((sum, e) => sum + e.amountCents, 0);
  const expensesByCategoryMap = new Map<string, number>();
  for (const entry of competence.filter((e) => e.type === "despesa")) {
    expensesByCategoryMap.set(
      entry.category,
      (expensesByCategoryMap.get(entry.category) ?? 0) +
        entry.amountCents);
  }
  const expensesByCategory = [...expensesByCategoryMap.entries()]
    .map(([category, totalCents]) => ({ category, totalCents }))
    .sort((a, b) => b.totalCents - a.totalCents);
  const totalExpensesCents = expensesByCategory.reduce(
    (sum, e) => sum + e.totalCents, 0);

  // CMV = baixas automáticas valorizadas (saida); perda é linha à parte.
  const cmvCents = movements
    .filter((m) => m.type === "saida")
    .reduce((sum, m) => sum + m.totalCostCents, 0);
  const lossCents = movements
    .filter((m) => m.type === "perda")
    .reduce((sum, m) => sum + m.totalCostCents, 0);

  const totalRevenueCents = grossRevenueCents + otherRevenueCents;
  const grossProfitCents = totalRevenueCents - cmvCents - lossCents;
  const resultCents = grossProfitCents - channelFeesCents -
    totalExpensesCents;
  return {
    period: { from: period.from, to: period.to, tz: period.tz },
    ordersClosed: sales.length,
    grossRevenueCents,
    subtotalCents,
    discountsCents,
    serviceFeesCents,
    deliveryFeesCents,
    otherRevenueCents,
    totalRevenueCents,
    cmvCents,
    lossCents,
    grossProfitCents,
    channelFeesCents,
    expensesByCategory,
    totalExpensesCents,
    resultCents,
  };
}

export function computeCashFlow(
  sales: ClosedOrderSale[],
  entries: FinancialEntry[],
  period: FinancePeriod,
) {
  const days: Array<{
    date: string; inflowCents: number; outflowCents: number;
    balanceCents: number; accumulatedCents: number;
  }> = [];
  const byDate = new Map<string, { inflow: number; outflow: number }>();
  const bucket = (date: string) => {
    let row = byDate.get(date);
    if (!row) {
      row = { inflow: 0, outflow: 0 };
      byDate.set(date, row);
    }
    return row;
  };
  for (const sale of sales) {
    if (!sale.order.closedAt) continue;
    bucket(zonedDateStr(sale.order.closedAt, period.tz)).inflow +=
      sale.order.totalCents;
  }
  for (const entry of entries) {
    if (entry.origin !== "manual" || !entry.paidAt) continue;
    if (entry.paidAt < period.from || entry.paidAt > period.to) continue;
    const row = bucket(entry.paidAt);
    if (entry.type === "receita") row.inflow += entry.amountCents;
    else row.outflow += entry.amountCents;
  }
  let accumulated = 0;
  for (let date = period.from; date <= period.to;
       date = addDaysToDateStr(date, 1)) {
    const row = byDate.get(date) ?? { inflow: 0, outflow: 0 };
    const balance = row.inflow - row.outflow;
    accumulated += balance;
    days.push({
      date,
      inflowCents: row.inflow,
      outflowCents: row.outflow,
      balanceCents: balance,
      accumulatedCents: accumulated,
    });
  }
  return {
    period: { from: period.from, to: period.to, tz: period.tz },
    days,
    totalInflowCents: days.reduce((s, d) => s + d.inflowCents, 0),
    totalOutflowCents: days.reduce((s, d) => s + d.outflowCents, 0),
    balanceCents: accumulated,
  };
}

export function computeAccounts(
  entries: FinancialEntry[], today: string,
) {
  const open = entries
    .filter((e) => e.paidAt === null)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) ||
      a.createdAt.getTime() - b.createdAt.getTime());
  const summarize = (list: FinancialEntry[]) => ({
    count: list.length,
    totalCents: list.reduce((s, e) => s + e.amountCents, 0),
    overdueCount: list.filter((e) => e.dueDate < today).length,
    overdueCents: list
      .filter((e) => e.dueDate < today)
      .reduce((s, e) => s + e.amountCents, 0),
    dueNext7DaysCents: list
      .filter((e) => e.dueDate >= today &&
        e.dueDate <= addDaysToDateStr(today, 7))
      .reduce((s, e) => s + e.amountCents, 0),
  });
  const payable = open.filter((e) => e.type === "despesa");
  const receivable = open.filter((e) => e.type === "receita");
  return {
    today,
    payable: { entries: payable, ...summarize(payable) },
    receivable: { entries: receivable, ...summarize(receivable) },
  };
}

export const csvField = (value: string | number): string => {
  let text = String(value);
  // Injeção de fórmula (CSV injection): nome de cliente/categoria
  // começando com = + - @ (ou tab/CR antes) viraria fórmula ao abrir
  // no Excel/Sheets. Prefixo "'" neutraliza sem mudar o texto visível.
  // Número puro (ex.: -7000, -70,00) não é fórmula: sem o apóstrofo
  // a planilha lê como número e a soma do contador fecha.
  if (/^[\t\r ]*[=+\-@]/.test(text) &&
      !/^-?\d+([.,]\d+)?$/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
export const reais = (cents: number) =>
  (cents / 100).toFixed(2).replace(".", ",");

/**
 * CSV do período (separador ; p/ Excel pt-BR): vendas fechadas +
 * lançamentos manuais por competência. Lançamento origin venda/canal
 * não entra (duplicaria a venda derivada).
 */
export function buildFinanceCsv(
  sales: ClosedOrderSale[],
  entries: FinancialEntry[],
  period: FinancePeriod,
): string {
  const rows: string[][] = [[
    "data", "tipo", "categoria", "descricao", "canal",
    "valor_centavos", "valor_reais", "status", "referencia",
  ]];
  const sortedSales = [...sales].sort((a, b) =>
    (a.order.closedAt?.getTime() ?? 0) - (b.order.closedAt?.getTime() ?? 0));
  for (const sale of sortedSales) {
    rows.push([
      sale.order.closedAt
        ? zonedDateStr(sale.order.closedAt, period.tz) : "",
      "receita", "vendas",
      `Comanda ${sale.order.id.slice(0, 8)}` +
        (sale.order.customerName ? ` - ${sale.order.customerName}` : ""),
      salesChannelOf(sale),
      String(sale.order.totalCents), reais(sale.order.totalCents),
      "recebido", sale.order.id,
    ]);
  }
  const competence = entries
    .filter((e) => inCompetence(e, period))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  for (const entry of competence) {
    rows.push([
      entry.dueDate, entry.type, entry.category,
      entry.description || entry.category, "manual",
      String(entry.type === "despesa"
        ? -entry.amountCents : entry.amountCents),
      reais(entry.type === "despesa"
        ? -entry.amountCents : entry.amountCents),
      entry.paidAt ? "pago" : "em aberto", entry.id,
    ]);
  }
  return rows.map((row) => row.map(csvField).join(";")).join("\r\n") +
    "\r\n";
}
