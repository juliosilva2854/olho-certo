// Tipos do contrato da API (fases 1 e 2). Ver docs/arquitetura.md.

export type Role = "owner" | "manager" | "cashier" | "waiter" | "kitchen";

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  role: Role;
}

export interface Member {
  user: User;
  role: Role;
  joinedAt?: string;
}

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  productCount: number;
}

export type Station = "kitchen" | "bar" | "counter" | "none";

export interface Product {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceCents: number;
  station: Station;
  active: boolean;
}

export interface Area {
  id: string;
  name: string;
  sortOrder: number;
}

export type TableShape = "square" | "round" | "rectangle" | "counter";

export type TableStatus =
  | "free"
  | "occupied"
  | "waiting_service"
  | "waiting_order"
  | "bill_requested"
  | "reserved"
  | "cleaning";

export interface DiningTable {
  id: string;
  areaId: string;
  label: string;
  seats: number;
  shape: TableShape;
  /** Posição no mapa do salão, percentual 0–100. */
  posX: number;
  posY: number;
  status: TableStatus;
  active: boolean;
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Dono",
  manager: "Gerente",
  cashier: "Caixa",
  waiter: "Garçom",
  kitchen: "Cozinha",
};

export const STATION_LABELS: Record<Station, string> = {
  kitchen: "Cozinha",
  bar: "Bar",
  counter: "Balcão",
  none: "Nenhuma",
};

export const SHAPE_LABELS: Record<TableShape, string> = {
  square: "Quadrada",
  round: "Redonda",
  rectangle: "Retangular",
  counter: "Balcão",
};

export const STATUS_LABELS: Record<TableStatus, string> = {
  free: "Livre",
  occupied: "Ocupada",
  waiting_service: "Esperando atendimento",
  waiting_order: "Esperando pedido",
  bill_requested: "Conta pedida",
  reserved: "Reservada",
  cleaning: "Limpeza",
};

/** Ordem de exibição na legenda do mapa. */
export const STATUS_ORDER: TableStatus[] = [
  "free",
  "occupied",
  "waiting_service",
  "waiting_order",
  "bill_requested",
  "reserved",
  "cleaning",
];

/** Só dono/gerente escreve; os demais papéis veem em modo leitura. */
export function canWrite(role: Role | undefined): boolean {
  return role === "owner" || role === "manager";
}

// ---- Fase 3: comandas, KDS, caixa, QR de mesa ----

export type OrderType = "table" | "counter" | "takeout" | "delivery";
export type OrderStatus = "open" | "closed" | "cancelled";
export type OrderItemStatus =
  | "pending"
  | "preparing"
  | "ready"
  | "delivered"
  | "cancelled";
export type OrderItemSource = "staff" | "qr";
export type PaymentMethod = "cash" | "pix" | "card" | "other";

export interface OrderSummary {
  id: string;
  type: OrderType;
  status: OrderStatus;
  tableId: string | null;
  tableLabel: string | null;
  customerName: string | null;
  waiterId: string | null;
  openedAt: string;
  closedAt: string | null;
  itemCount: number;
  totalCents: number;
  billRequestedAt: string | null;
}

export interface OrderItem {
  id: string;
  productId: string;
  productName: string;
  unitPriceCents: number;
  quantity: number;
  note: string | null;
  station: Station;
  status: OrderItemStatus;
  createdAt: string;
  source: OrderItemSource;
}

export interface OrderPayment {
  id: string;
  method: PaymentMethod;
  amountCents: number;
  createdAt: string;
}

export interface OrderDetail extends OrderSummary {
  items: OrderItem[];
  payments: OrderPayment[];
  subtotalCents: number;
  discountCents: number;
  discountPercent: number | null;
  serviceFeePercent: number | null;
  serviceFeeCents: number;
  paidCents: number;
  remainingCents: number;
  splitCount: number | null;
  changeCents: number;
  perPersonCents: number | null;
}

/** Item do KDS: item da comanda + contexto da comanda. */
export interface KdsItem extends OrderItem {
  orderId: string;
  tableLabel: string | null;
  orderType: OrderType;
  elapsedSeconds: number;
}

export interface CashSession {
  id: string;
  status?: string;
  openedAt?: string | null;
  closedAt?: string | null;
  openingFloatCents?: number;
  countedCents?: number | null;
}

export interface CashSummary {
  openingFloatCents: number;
  salesByMethod: Record<PaymentMethod, number>;
  salesTotalCents: number;
  withdrawalsCents: number;
  suppliesCents: number;
  expectedCashCents: number;
  countedCents: number | null;
  differenceCents: number | null;
  ordersClosedCount: number;
}

export interface CashCurrent {
  session: CashSession | null;
  summary: CashSummary | null;
}

export interface TableQrToken {
  token: string | null;
  path: string | null;
  exists?: boolean;
}

export interface PublicMenu {
  tenant: { name: string };
  table: { label: string };
  categories: { id: string; name: string; sortOrder: number }[];
  products: {
    id: string;
    categoryId: string;
    name: string;
    description: string | null;
    priceCents: number;
    station: Station;
    active: boolean;
  }[];
}

export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  table: "Mesa",
  counter: "Balcão",
  takeout: "Retirada",
  delivery: "Delivery",
};

export const ORDER_ITEM_STATUS_LABELS: Record<OrderItemStatus, string> = {
  pending: "Pendente",
  preparing: "Preparando",
  ready: "Pronto",
  delivered: "Entregue",
  cancelled: "Cancelado",
};

export const ORDER_ITEM_STATUS_ORDER: OrderItemStatus[] = [
  "pending",
  "preparing",
  "ready",
  "delivered",
  "cancelled",
];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Dinheiro",
  pix: "Pix",
  card: "Cartão",
  other: "Outro",
};

/** Fechar comanda e operar o caixa: dono, gerente ou caixa. */
export function canCloseOrder(role: Role | undefined): boolean {
  return role === "owner" || role === "manager" || role === "cashier";
}

export const canOperateCash = canCloseOrder;

/** Título curto de uma comanda: "Mesa 12", "Balcão — Maria", "Delivery". */
export function orderTitle(order: {
  type: OrderType;
  tableLabel: string | null;
  customerName: string | null;
}): string {
  if (order.type === "table") return order.tableLabel ?? "Mesa";
  const base = ORDER_TYPE_LABELS[order.type];
  return order.customerName ? `${base} — ${order.customerName}` : base;
}
