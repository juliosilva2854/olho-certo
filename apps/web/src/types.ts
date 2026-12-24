// Tipos do contrato da API (fases 1 a 5). Ver docs/arquitetura.md.

export type Role = "owner" | "manager" | "cashier" | "waiter" | "kitchen";

/** Papel na plataforma (fase 5): só "admin" enxerga o Admin. */
export type PlatformRole = "none" | "admin";

export type TenantStatus = "active" | "suspended";
/** Slug do plano (0010): trial/basico/pro são o seed; admin cria outros. */
export type TenantPlan = string;

export interface User {
  id: string;
  name: string;
  email: string;
  /** Fase 5; ausente em respostas antigas = "none". */
  platformRole?: PlatformRole;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  role: Role;
  /** Fase 5; ausente em respostas antigas = ativo. */
  status?: TenantStatus;
  plan?: TenantPlan;
  trialEndsAt?: string | null;
}

export const TENANT_STATUS_LABELS: Record<TenantStatus, string> = {
  active: "Ativo",
  suspended: "Suspenso",
};

export const TENANT_PLAN_LABELS: Record<string, string> = {
  trial: "Trial",
  basico: "Básico",
  pro: "Pro",
};
/** Rótulo do plano: nome cadastrado > seed conhecido > slug. */
export function planLabel(slug: string, name?: string | null): string {
  return name ?? TENANT_PLAN_LABELS[slug] ?? slug;
}

export interface Member {
  user: User;
  role: Role;
  joinedAt?: string;
  /** PIN de terminal definido? (o PIN nunca é exposto) */
  hasPin?: boolean;
}

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  productCount: number;
  /** Classificação fiscal padrão da categoria (fase 4, opcional). */
  ncm?: string | null;
  cfop?: string | null;
  csosn?: string | null;
}

export type Station = "kitchen" | "bar" | "counter" | "none";

// ---- Adicionais/opções/combos/pizza (0016) ----
export type ProductKind = "standard" | "combo" | "pizza";
export const PRODUCT_KIND_LABELS: Record<ProductKind, string> = {
  standard: "Produto comum",
  combo: "Combo (preço fechado)",
  pizza: "Pizza (meio a meio)",
};
export type PizzaPricingMode = "highest" | "average";
export const PIZZA_PRICING_LABELS: Record<PizzaPricingMode, string> = {
  highest: "Pelo maior sabor",
  average: "Pela média dos sabores",
};

/** Opção de adicional como o lançamento enxerga (só ativas). */
export interface EffectiveModifierOption {
  id: string;
  name: string;
  priceCents: number;
  sortOrder: number;
}
export interface EffectiveModifierGroup {
  id: string;
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number | null;
  sortOrder: number;
  options: EffectiveModifierOption[];
}
/** Grupo completo da gestão (com vínculos e opções inativas). */
export interface ModifierGroup extends EffectiveModifierGroup {
  active: boolean;
  productIds: string[];
  categoryIds: string[];
  options: Array<EffectiveModifierOption & {
    groupId: string;
    active: boolean;
  }>;
}
export interface ComboComponentView {
  id: string;
  componentProductId: string;
  componentName: string;
  quantity: number;
  sortOrder: number;
}
export interface ComboSlotView {
  id: string;
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number | null;
  sortOrder: number;
  options: Array<{
    id: string;
    componentProductId: string;
    componentName: string;
    quantity: number;
    extraPriceCents: number;
    sortOrder: number;
  }>;
}
export interface ComboDefinitionView {
  productId: string;
  components: ComboComponentView[];
  slots: ComboSlotView[];
}

/** Escolhas do item: só ids/qtd — o servidor precifica. */
export interface ItemSelection {
  modifiers?: Array<{ optionId: string; quantity?: number }>;
  comboChoices?: Array<{
    slotId: string; productId: string; quantity?: number;
  }>;
  pizza?: {
    secondFlavorProductId: string;
    firstNote?: string;
    secondNote?: string;
  } | null;
}

/** Snapshot do adicional no item lançado. */
export interface OrderItemModifier {
  id?: string;
  optionId?: string | null;
  groupId?: string | null;
  groupName: string;
  optionName: string;
  priceCents: number;
  quantity: number;
}
/** Snapshot de componente do combo / metade da pizza. */
export interface OrderItemComponent {
  id?: string;
  kind: "combo" | "pizza_half";
  slotId?: string | null;
  slotName: string | null;
  productId?: string | null;
  productName: string;
  quantity: number;
  unitPriceCents?: number;
  extraPriceCents: number;
  note: string;
}

export interface Product {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceCents: number;
  station: Station;
  active: boolean;
  /** Foto no cardápio QR (URL); null = placeholder. */
  imageUrl?: string | null;
  /** Classificação fiscal do produto (fase 4, opcional). */
  ncm?: string | null;
  cfop?: string | null;
  csosn?: string | null;
  /** standard | combo | pizza (0016). */
  kind?: ProductKind;
  /** Regra meio a meio do produto; null = herda a casa. */
  pizzaPricingMode?: PizzaPricingMode | null;
  /** Grupos de adicionais que valem p/ este produto. */
  modifierGroups?: EffectiveModifierGroup[];
  /** Componentes/slots quando kind=combo. */
  combo?: ComboDefinitionView | null;
}

/** Produto como aparece nos cardápios públicos (QR/delivery). */
export interface PublicProduct {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceCents: number;
  station?: Station;
  active: boolean;
  imageUrl?: string | null;
  kind?: ProductKind;
  pizzaPricingMode?: PizzaPricingMode | null;
  modifierGroups?: EffectiveModifierGroup[];
  combo?: ComboDefinitionView | null;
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

/** Modo do cardápio digital (0011). */
export type MenuMode = "collective" | "individual" | "both";
export type ParticipantMode = "collective" | "individual";
export const MENU_MODE_LABELS: Record<MenuMode, string> = {
  collective: "Coletivo (mesa)",
  individual: "Individual (pessoa)",
  both: "Ambos (cliente escolhe)",
};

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
  /** Override do modo do cardápio nesta mesa; null = herda a casa. */
  menuMode?: MenuMode | null;
  hasQrToken?: boolean;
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
  /** Comanda individual: aponta p/ a raiz (sessão) da mesa. */
  parentOrderId?: string | null;
  participantName?: string | null;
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
  /** Base sem adicionais (0016). */
  basePriceCents?: number;
  modifiers?: OrderItemModifier[];
  components?: OrderItemComponent[];
  quantity: number;
  note: string | null;
  station: Station;
  status: OrderItemStatus;
  createdAt: string;
  source: OrderItemSource;
  /** Quem pediu pelo QR (nome), quando houver. */
  authorName?: string | null;
}

export interface OrderPayment {
  id: string;
  method: PaymentMethod;
  amountCents: number;
  createdAt: string;
  /** Fase 4: origem eletrônica (Pix/TEF), quando houver. */
  provider?: string | null;
  externalId?: string | null;
  nsu?: string | null;
  authCode?: string | null;
  paymentIntentId?: string | null;
  /** Preenchido quando estornado: não conta no pago/restante. */
  reversedAt?: string | null;
}

export interface OrderDetail extends OrderSummary {
  items: OrderItem[];
  payments: OrderPayment[];
  subtotalCents: number;
  discountCents: number;
  /** Fidelidade/cupons (0018): snapshot do benefício na comanda. */
  customerPhone?: string | null;
  couponCode?: string | null;
  couponDiscountCents?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyDiscountCents?: number;
  loyaltyPointsEarned?: number;
  manualDiscountCents?: number;
  /** Transitório do fechamento: saldo/ganho/código novo. */
  loyalty?: OrderLoyaltyResult | null;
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
  /** Pessoa que pediu (individual/coletivo com nome). */
  participantName?: string | null;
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
  table: { label: string; menuMode?: MenuMode };
  /** Customização do tenant para o cardápio QR (fase 6); pode faltar. */
  settings?: PublicMenuSettings;
  categories: { id: string; name: string; sortOrder: number }[];
  products: PublicProduct[];
}

/** Sessão da mesa vista pelo participante do QR (0011). */
export interface PublicSessionItem {
  id: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  note: string;
  status: OrderItemStatus;
  authorName: string | null;
  createdAt: string;
  modifiers?: OrderItemModifier[];
  components?: OrderItemComponent[];
}
export interface PublicSessionOrder {
  id: string;
  status: OrderStatus;
  parentOrderId: string | null;
  participantName: string | null;
  billRequestedAt: string | null;
  splitCount: number;
  loyalty?: PublicOrderLoyalty;
  items: PublicSessionItem[];
  subtotalCents: number;
  discountCents?: number;
  serviceFeePercent: number;
  serviceFeeCents: number;
  totalCents: number;
  paidCents: number;
  remainingCents: number;
  perPersonCents: number;
}
export interface PublicParticipant {
  id: string;
  name: string | null;
  mode: ParticipantMode;
  orderId: string;
  rootOrderId: string;
  createdAt: string;
  isMe?: boolean;
}
export interface PublicSession {
  menuMode: MenuMode;
  mode: ParticipantMode;
  table: { label: string };
  me: { id: string; name: string | null; mode: ParticipantMode; orderId: string };
  participants: PublicParticipant[];
  order: PublicSessionOrder;
  tableOrder: PublicSessionOrder | null;
}

/** Sessão agrupada da mesa no PDV (raiz + individuais). */
export interface TableSession {
  root: OrderDetail;
  participants: PublicParticipant[];
  participantOrders: OrderDetail[];
  openTotalCents: number;
}

export interface QrPrintEntry {
  tableId: string;
  label: string;
  menuMode: MenuMode | null;
  token: string | null;
  path: string | null;
  exists: boolean;
  rotated: boolean;
}
export interface QrPrintResult {
  tenant: { name: string };
  settings: {
    displayName: string;
    logoUrl: string | null;
    accentColor: AccentColor;
    menuMode: MenuMode;
  };
  tables: QrPrintEntry[];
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
  participantName?: string | null;
}): string {
  if (order.type === "table") {
    const base = order.tableLabel ?? "Mesa";
    return order.participantName ? `${base} · ${order.participantName}` : base;
  }
  const base = ORDER_TYPE_LABELS[order.type];
  return order.customerName ? `${base} — ${order.customerName}` : base;
}

// ---- Fase 4: integrações, Pix/TEF, fiscal e impressão ----
// Tudo em modo simulado (sandbox) nesta fase: nenhum provedor real é
// chamado; os campos abaixo espelham o contrato para a troca futura.

export type IntegrationType = "pix" | "tef" | "fiscal" | "printer";

export interface PixConfig {
  pixKey?: string;
  merchantName?: string;
  merchantCity?: string;
  expiresInSeconds?: number;
}

export interface TefConfig {
  simulateOutcome?: "approved" | "declined";
  terminalId?: string;
}

export type FiscalRegime = "simples" | "presumido" | "real";
export type FiscalEnvironment = "homologacao" | "producao";
export type FiscalDocumentType = "nfce" | "sat" | "mfe";

export interface FiscalConfig {
  cnpj?: string;
  ie?: string;
  regime?: FiscalRegime;
  uf?: string;
  environment?: FiscalEnvironment;
  documentType?: FiscalDocumentType;
  simulateOutcome?: "authorize" | "reject" | "offline";
  defaultNcm?: string;
  defaultCfop?: string;
  defaultCsosn?: string;
  cancelWindowMinutes?: number;
}

export type PrintStationKey = "kitchen" | "bar" | "counter" | "bill";
export type PrinterWidth = 32 | 42 | 48;

export interface PrinterStationConfig {
  name?: string;
  address?: string;
  width?: PrinterWidth;
}

export interface PrinterConfig {
  stations?: Partial<Record<PrintStationKey, PrinterStationConfig>>;
}

export type IntegrationConfig =
  | PixConfig
  | TefConfig
  | FiscalConfig
  | PrinterConfig;

export interface Integration {
  id: string;
  type: IntegrationType;
  provider: string;
  enabled: boolean;
  config: IntegrationConfig;
  secretRef: string | null;
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export const INTEGRATION_TYPE_LABELS: Record<IntegrationType, string> = {
  pix: "Pix",
  tef: "TEF (cartão)",
  fiscal: "Fiscal",
  printer: "Impressoras",
};

export const FISCAL_REGIME_LABELS: Record<FiscalRegime, string> = {
  simples: "Simples Nacional",
  presumido: "Lucro presumido",
  real: "Lucro real",
};

export const FISCAL_ENVIRONMENT_LABELS: Record<FiscalEnvironment, string> = {
  homologacao: "Homologação (teste)",
  producao: "Produção",
};

export const FISCAL_DOCUMENT_TYPE_LABELS: Record<FiscalDocumentType, string> = {
  nfce: "NFC-e",
  sat: "SAT",
  mfe: "MFE",
};

export const PRINT_STATION_LABELS: Record<PrintStationKey, string> = {
  kitchen: "Cozinha",
  bar: "Bar",
  counter: "Balcão",
  bill: "Conta (caixa)",
};

// Pagamentos eletrônicos (intenções Pix/TEF)

export type PaymentIntentMethod = "pix" | "card";
export type PaymentIntentStatus =
  | "pending"
  | "paid"
  | "expired"
  | "cancelled"
  | "failed";

export interface PaymentIntent {
  id: string;
  orderId: string;
  method: PaymentIntentMethod;
  amountCents: number;
  status: PaymentIntentStatus;
  provider: string | null;
  externalId: string | null;
  txid: string | null;
  /** Copia-e-cola do Pix (payload BR Code), quando método é pix. */
  payload: string | null;
  expiresAt: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  nsu: string | null;
  authCode: string | null;
  failureReason: string | null;
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export const PAYMENT_INTENT_STATUS_LABELS: Record<PaymentIntentStatus, string> = {
  pending: "Aguardando pagamento",
  paid: "Pago",
  expired: "Expirado",
  cancelled: "Cancelado",
  failed: "Recusado/falhou",
};

// Documento fiscal

export type FiscalDocumentStatus =
  | "pending"
  | "authorized"
  | "rejected"
  | "cancelled"
  | "contingency";

export interface FiscalDocumentItem {
  productName?: string;
  name?: string;
  quantity?: number;
  unitPriceCents?: number;
  totalCents?: number;
  ncm?: string | null;
  cfop?: string | null;
  csosn?: string | null;
  [key: string]: unknown;
}

export interface FiscalDocument {
  id: string;
  orderId: string;
  type: FiscalDocumentType;
  status: FiscalDocumentStatus;
  accessKey: string | null;
  protocol: string | null;
  xmlRef: string | null;
  reason: string | null;
  totalCents: number;
  items: FiscalDocumentItem[];
  danfeText: string | null;
  simulated: boolean;
  issuedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const FISCAL_DOCUMENT_STATUS_LABELS: Record<FiscalDocumentStatus, string> = {
  pending: "Pendente",
  authorized: "Autorizada",
  rejected: "Rejeitada",
  cancelled: "Cancelada",
  contingency: "Contingência (offline)",
};

// Impressão

export type PrintJobKind = PrintStationKey;
export type PrintJobStatus = "queued" | "printed" | "failed";

export interface PrintJob {
  id: string;
  orderId: string;
  kind: PrintJobKind;
  destination: string | null;
  status: PrintJobStatus;
  contentText: string;
  contentBase64: string | null;
  printedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const PRINT_JOB_KIND_LABELS: Record<PrintJobKind, string> = {
  kitchen: "Comanda da cozinha",
  bar: "Comanda do bar",
  counter: "Comanda do balcão",
  bill: "Conta",
};

export const PRINT_JOB_STATUS_LABELS: Record<PrintJobStatus, string> = {
  queued: "Na fila",
  printed: "Impresso",
  failed: "Falhou",
};

// ---- Fase 5: dashboard, admin da plataforma, convites e senha ----

export type DashboardRange = "hoje" | "7d" | "30d";

export interface DashboardData {
  range: DashboardRange;
  tz: string;
  period: { from: string; to: string };
  previousPeriod: { from: string; to: string };
  sales: {
    totalCents: number;
    previousTotalCents: number;
    /** Variação % vs. período anterior; null quando não há base. */
    changePct: number | null;
    ordersClosed: number;
    previousOrdersClosed: number;
    avgTicketCents: number;
  };
  openOrders: { count: number; totalCents: number };
  tables: { occupied: number; total: number };
  paymentsByMethod: { method: PaymentMethod; totalCents: number; count: number }[];
  /** bucket: hora (hoje) ou dia (7d/30d), em ISO ou rótulo curto. */
  salesSeries: { bucket: string; totalCents: number; orders: number }[];
  topProducts: {
    productId: string;
    name: string;
    quantity: number;
    revenueCents: number;
  }[];
  kitchen: {
    itemsByStation: {
      station: Station;
      pending: number;
      preparing: number;
      ready: number;
      delivered: number;
    }[];
    avgPrepSeconds: number | null;
  };
  cash: {
    open: boolean;
    sessionId?: string | null;
    openedAt?: string | null;
    expectedCents?: number | null;
  };
}

/** Quem pode ver o dashboard: dono/gerente (qualquer range) e caixa (hoje). */
export function canViewDashboard(role: Role | undefined): boolean {
  return role === "owner" || role === "manager" || role === "cashier";
}

export interface AdminOverview {
  tenants: {
    total: number;
    active: number;
    suspended: number;
    byPlan: Record<string, number>;
  };
  users: { total: number };
  orders: { today: number; last30d: number };
  volumeCents: { today: number; last30d: number };
}

export interface AdminTenant {
  id: string;
  name: string;
  status: TenantStatus;
  plan: TenantPlan;
  trialEndsAt: string | null;
  createdAt: string;
  owner: { id: string; name: string; email: string } | null;
  membersCount: number;
  tablesCount: number;
  camerasCount: number;
  planName: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  lastActivityAt: string | null;
  sales30dCents: number;
}

export interface AdminTenantDetail extends AdminTenant {
  members: { userId: string; name: string; email: string; role: Role }[];
  salesTotalCents: number;
  subscription: PlatformSubscription | null;
  planDetail: PlatformPlan | null;
  invoices: PlatformInvoice[];
  usage: TenantUsage;
  notes: TenantNote[];
}

// ---- Painel do vendedor (0010): planos/assinaturas/faturas ----

export type SubscriptionStatus =
  | "trial" | "ativa" | "inadimplente" | "cancelada" | "suspensa";
export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trial: "Trial",
  ativa: "Ativa",
  inadimplente: "Inadimplente",
  cancelada: "Cancelada",
  suspensa: "Suspensa",
};
export type BillingMethod = "pix" | "cartao" | "boleto";
export const BILLING_METHOD_LABELS: Record<BillingMethod, string> = {
  pix: "Pix",
  cartao: "Cartão",
  boleto: "Boleto",
};
export type InvoiceStatus = "aberta" | "paga" | "vencida" | "cancelada";
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  aberta: "Aberta",
  paga: "Paga",
  vencida: "Vencida",
  cancelada: "Cancelada",
};
export type PlanFeature =
  | "delivery" | "cameras" | "estoque" | "financeiro" | "qr";
export const PLAN_FEATURE_LABELS: Record<PlanFeature, string> = {
  delivery: "Delivery",
  cameras: "Câmeras e alertas",
  estoque: "Estoque/CMV",
  financeiro: "Financeiro",
  qr: "Cardápio QR",
};
export interface PlanLimits {
  tables: number | null;
  users: number | null;
  tenantsPerOwner: number | null;
  cameras: number | null;
}
export interface PlatformPlan {
  id: string;
  name: string;
  slug: string;
  priceCents: number;
  limits: PlanLimits;
  features: Record<PlanFeature, boolean>;
  graceDays: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface PlatformSubscription {
  id: string;
  tenantId: string;
  planId: string;
  status: SubscriptionStatus;
  billingCycle: string;
  paymentMethod: BillingMethod | null;
  trialEndsAt: string | null;
  nextBillingAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  graceDays: number;
  startedAt: string;
  cancelledAt: string | null;
}
export interface PlatformInvoice {
  id: string;
  tenantId: string;
  subscriptionId: string;
  amountCents: number;
  status: InvoiceStatus;
  method: BillingMethod;
  provider: string;
  externalId: string | null;
  description: string;
  paymentInstructions: string | null;
  simulated: boolean;
  dueAt: string;
  paidAt: string | null;
  createdAt: string;
}
export interface TenantUsage {
  tables: number;
  users: number;
  cameras: number;
  ownerTenants: number;
  limits: PlanLimits | null;
}
export interface TenantNote {
  id: string;
  tenantId: string;
  authorId: string | null;
  authorName: string | null;
  body: string;
  createdAt: string;
}
export interface PlatformAuditEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  action: string;
  tenantId: string | null;
  tenantName: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}
export interface PlatformOverview {
  mrrCents: number;
  revenueMonthCents: number;
  revenueMonthInvoices: number;
  openInvoicesCents: number;
  overdueInvoicesCents: number;
  subscriptionsByStatus: Record<string, number>;
  trialsEnding7d: Array<{
    tenantId: string; tenantName: string; trialEndsAt: string;
  }>;
  overdue: Array<{
    tenantId: string; tenantName: string; planSlug: string;
    status: string; overdueCents: number; oldestDueAt: string | null;
  }>;
  churn30d: { cancelled: number; ratePct: number | null };
  growth: Array<{ month: string; newTenants: number; totalTenants: number }>;
  tenantsTotal: number;
  tenantsSuspended: number;
  simulated: boolean;
}

export interface AdminTenantPage {
  items: AdminTenant[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Invite {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  createdAt: string;
}

export interface PublicInvite {
  tenantName: string;
  email: string;
  role: Role;
  expiresAt: string;
}

// ---- Fase 6: customização do tenant + preferências do usuário ----

/** Cor de acento do estabelecimento (tinge a interface e o cardápio QR). */
export type AccentColor =
  | "verde"
  | "oliva"
  | "terracota"
  | "ambar"
  | "azul"
  | "roxo"
  | "rosa"
  | "grafite";

export const ACCENT_COLORS: AccentColor[] = [
  "verde",
  "oliva",
  "terracota",
  "ambar",
  "azul",
  "roxo",
  "rosa",
  "grafite",
];

export const ACCENT_LABELS: Record<AccentColor, string> = {
  verde: "Verde certo",
  oliva: "Oliva",
  terracota: "Terracota",
  ambar: "Âmbar",
  azul: "Azul",
  roxo: "Roxo",
  rosa: "Rosa",
  grafite: "Grafite",
};

export type ThemeMode = "light" | "dark" | "auto";
export type Density = "comfortable" | "compact";

export const THEME_LABELS: Record<ThemeMode, string> = {
  light: "Claro",
  dark: "Escuro",
  auto: "Automático",
};

export const DENSITY_LABELS: Record<Density, string> = {
  comfortable: "Confortável",
  compact: "Compacta",
};

/** GET/PUT /tenants/:id/settings — só owner/manager edita. */
export interface TenantSettings {
  tenantId: string;
  displayName: string | null;
  logoUrl: string | null;
  accentColor: AccentColor;
  defaultTheme: ThemeMode;
  density: Density;
  serviceFeePercent: number;
  qrMessage: string | null;
  showServiceFee: boolean;
  suggestedTipPercent: number;
  menuMode: MenuMode;
  pinAutoLockMinutes: number;
  /** Regra padrão da pizza meio a meio (0016). */
  pizzaPricingMode?: PizzaPricingMode;
  /** Desconto manual acima deste % do subtotal exige motivo (0019). */
  discountReasonThresholdPercent?: number;
  /** Idem em R$ (centavos); null = sem limite em valor. */
  discountReasonThresholdCents?: number | null;
}

export type TenantSettingsPatch = Partial<
  Omit<TenantSettings, "tenantId">
>;

/** GET/PUT /me/preferences — preferência pessoal de quem está logado. */
export interface UserPreferences {
  theme: ThemeMode;
  /** null = seguir a densidade do estabelecimento. */
  density: Density | null;
  sidebarCollapsed: boolean;
}

export type UserPreferencesPatch = Partial<UserPreferences>;

/** Subconjunto das settings que o cardápio público QR recebe. */
export interface PublicMenuSettings {
  displayName: string | null;
  logoUrl: string | null;
  accentColor: AccentColor;
  qrMessage: string | null;
  showServiceFee: boolean;
  serviceFeePercent: number;
  suggestedTipPercent: number;
  menuMode: MenuMode;
  pizzaPricingMode?: PizzaPricingMode;
  loyalty?: LoyaltyRules;
}

// ---- Câmeras, zonas, ocupação, alertas e edge ----
// Contrato da fase das câmeras: o agente edge (na rede do salão) lê as
// câmeras RTSP e reporta ocupação/heartbeat; a API avalia as regras e
// gera alertas. Credencial de câmera nunca trafega nem é guardada aqui:
// a câmera guarda só host/caminho e uma referência de segredo
// (secretRef) que o edge resolve localmente.

export type CameraStatus = "online" | "offline" | "unknown";

export interface Camera {
  id: string;
  tenantId: string;
  name: string;
  areaId: string | null;
  rtspHost: string;
  rtspPath: string;
  /** Nome/referência do segredo no edge — nunca a senha em si. */
  secretRef: string | null;
  status: CameraStatus;
  lastHeartbeatAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const CAMERA_STATUS_LABELS: Record<CameraStatus, string> = {
  online: "Online",
  offline: "Offline",
  unknown: "Sem sinal ainda",
};

/** Ponto do polígono da zona, normalizado 0–1 sobre a imagem da câmera. */
export interface ZonePoint {
  x: number;
  y: number;
}

export interface CameraZone {
  id: string;
  tenantId: string;
  cameraId: string;
  tableId: string;
  polygon: ZonePoint[];
}

export type AlertType =
  | "mesa_vaga"
  | "esperando_atendimento"
  | "esperando_pedido"
  | "mesa_ociosa"
  | "conta_pedida_sem_pagamento"
  | "camera_offline"
  | "salao_cheio";

export const ALERT_TYPE_LABELS: Record<AlertType, string> = {
  mesa_vaga: "Mesa vaga",
  esperando_atendimento: "Esperando atendimento",
  esperando_pedido: "Esperando pedido",
  mesa_ociosa: "Mesa ociosa",
  conta_pedida_sem_pagamento: "Conta pedida sem pagamento",
  camera_offline: "Câmera offline",
  salao_cheio: "Salão cheio",
};

export const ALERT_TYPE_DESCRIPTIONS: Record<AlertType, string> = {
  mesa_vaga: "Mesa com gente detectada e nenhuma comanda aberta.",
  esperando_atendimento: "Mesa ocupada há tempo demais sem atendimento.",
  esperando_pedido: "Comanda aberta há tempo demais sem pedido lançado.",
  mesa_ociosa: "Mesa ocupada sem consumo novo há tempo demais.",
  conta_pedida_sem_pagamento: "Conta pedida e pagamento não concluído.",
  camera_offline: "Câmera sem heartbeat do agente edge.",
  salao_cheio: "Percentual de mesas com gente acima do limiar.",
};

/** Ordem canônica de exibição das regras. */
export const ALERT_TYPE_ORDER: AlertType[] = [
  "mesa_vaga",
  "esperando_atendimento",
  "esperando_pedido",
  "mesa_ociosa",
  "conta_pedida_sem_pagamento",
  "camera_offline",
  "salao_cheio",
];

export type AlertSeverity = "info" | "warning" | "critical";

export const ALERT_SEVERITY_LABELS: Record<AlertSeverity, string> = {
  info: "Informativo",
  warning: "Atenção",
  critical: "Crítico",
};

/** Peso para ordenar: crítico primeiro. */
export const ALERT_SEVERITY_WEIGHT: Record<AlertSeverity, number> = {
  critical: 3,
  warning: 2,
  info: 1,
};

export interface AlertRule {
  type: AlertType;
  enabled: boolean;
  /** Minutos — exceto em salao_cheio, onde é o percentual de mesas. */
  thresholdMinutes: number;
  severity: AlertSeverity;
}

export type AlertStatus = "active" | "acknowledged" | "resolved";

export const ALERT_STATUS_LABELS: Record<AlertStatus, string> = {
  active: "Ativo",
  acknowledged: "Reconhecido",
  resolved: "Resolvido",
};

export interface SalonAlert {
  id: string;
  type: AlertType;
  tableId: string | null;
  cameraId: string | null;
  status: AlertStatus;
  severity: AlertSeverity;
  message: string;
  createdAt: string;
  resolvedAt: string | null;
  acknowledgedBy: string | null;
  silencedUntil: string | null;
  /**
   * Câmera + fila (0017): em alerta mesa_vaga com gente aguardando,
   * quem é o próximo da fila (sugestão p/ confirmação humana).
   * null p/ cozinha e quando não há fila.
   */
  waitlistSuggestion?: WaitlistSuggestion | null;
}

export interface WaitlistSuggestion {
  entryId: string;
  customerName: string;
  partySize: number;
  code: string;
  waitingCount: number;
}

export type OccupancySource = "edge" | "simulated";

export const OCCUPANCY_SOURCE_LABELS: Record<OccupancySource, string> = {
  edge: "Câmera (edge)",
  simulated: "Simulado",
};

export interface Occupancy {
  tableId: string;
  zoneId: string | null;
  people: number;
  /** Confiança da detecção (0–1; a tela também aceita 0–100). */
  confidence: number;
  source: OccupancySource;
  updatedAt: string;
}

/** Agente edge pareado (computador na rede do salão). */
export interface EdgeDevice {
  id: string;
  name: string;
  lastSeenAt: string | null;
  version: string | null;
  createdAt: string | null;
}

// ---- Fase 6: delivery, estoque e financeiro ----
// Contrato real da API (migration 0009): dinheiro em centavos, canal
// próprio = "proprio", status "dispatched" (sem "rejected": recusar é
// cancelar um pedido recebido). resources.ts traduz só o que a UI
// apresenta diferente (horário abre/fecha, custo em R$) — os nomes de
// campo abaixo são os da API sempre que possível.

export type DeliveryChannelType = "ifood" | "99food" | "whatsapp" | "proprio";

export const DELIVERY_CHANNEL_LABELS: Record<DeliveryChannelType, string> = {
  ifood: "iFood",
  "99food": "99Food",
  whatsapp: "WhatsApp",
  proprio: "Delivery próprio",
};

export const DELIVERY_CHANNEL_ORDER: DeliveryChannelType[] = [
  "ifood",
  "99food",
  "whatsapp",
  "proprio",
];

export interface NeighborhoodFee {
  neighborhood: string;
  feeCents: number;
}

export interface OpeningHour {
  /** 0 = domingo … 6 = sábado. */
  weekday: number;
  /** "HH:MM"; close <= open vira a madrugada. */
  open: string;
  close: string;
}

/**
 * Config do canal como a API guarda (zod estrito: chave desconhecida =
 * 400). opensAt/closesAt são só da UI: resources.ts converte para
 * openingHours com o mesmo horário todos os dias ao salvar, e deriva
 * abre/fecha do dia ao ler. merchantId/productMap/timezone não têm UI
 * ainda, mas fazem round-trip para o PATCH (que substitui a config
 * inteira) não apagá-los.
 */
export interface DeliveryChannelConfig {
  autoAccept?: boolean;
  estimatedMinutes?: number;
  /** Comissão do canal (%) p/ DRE/vendas por canal. */
  feePercent?: number;
  merchantId?: string;
  productMap?: Record<string, string>;
  minOrderCents?: number;
  /** Taxas por bairro (delivery próprio). */
  deliveryFees?: NeighborhoodFee[];
  /** Taxa p/ bairro fora da lista; null/ausente = bairro não atendido. */
  defaultFeeCents?: number | null;
  openingHours?: OpeningHour[];
  timezone?: string;
  acceptsDelivery?: boolean;
  acceptsPickup?: boolean;
  /** UI: abre às "HH:MM" (vira openingHours todos os dias). */
  opensAt?: string | null;
  /** UI: fecha às "HH:MM". */
  closesAt?: string | null;
}

export interface DeliveryChannel {
  /** null = canal ainda não criado na API (salvar faz POST). */
  id: string | null;
  type: DeliveryChannelType;
  enabled: boolean;
  config: DeliveryChannelConfig;
  /** Canal externo simulado/sandbox (sem integração real ainda). */
  simulated: boolean;
  /** Delivery próprio já tem link público gerado. */
  hasPublicToken: boolean;
}

export type DeliveryOrderStatus =
  | "received"
  | "accepted"
  | "preparing"
  | "ready"
  | "dispatched"
  | "delivered"
  | "cancelled";

export const DELIVERY_STATUS_LABELS: Record<DeliveryOrderStatus, string> = {
  received: "Recebido",
  accepted: "Aceito",
  preparing: "Preparando",
  ready: "Pronto",
  dispatched: "Saiu para entrega",
  delivered: "Entregue",
  cancelled: "Cancelado",
};

/** Colunas do kanban, na ordem do fluxo. */
export const DELIVERY_KANBAN_STATUSES: DeliveryOrderStatus[] = [
  "received",
  "accepted",
  "preparing",
  "ready",
  "dispatched",
  "delivered",
];

/** Status que contam como pedido ativo (badge do menu). */
export const DELIVERY_ACTIVE_STATUSES: DeliveryOrderStatus[] = [
  "received",
  "accepted",
  "preparing",
  "ready",
  "dispatched",
];

export type FulfillmentType = "delivery" | "pickup";

export const FULFILLMENT_LABELS: Record<FulfillmentType, string> = {
  delivery: "Entrega",
  pickup: "Retirada",
};

export interface DeliveryOrderItem {
  id: string | null;
  productId: string | null;
  name: string;
  quantity: number;
  unitPriceCents: number;
  note: string | null;
  modifiers?: OrderItemModifier[];
  components?: OrderItemComponent[];
}

export interface DeliveryAddress {
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  reference: string | null;
  /** Endereço formatado para exibição. */
  text: string | null;
}

export interface DeliveryOrder {
  id: string;
  /** Id da comanda subjacente (impressão/KDS). */
  orderId: string | null;
  channelType: DeliveryChannelType;
  status: DeliveryOrderStatus;
  fulfillmentType: FulfillmentType;
  customerName: string | null;
  customerPhone: string | null;
  address: DeliveryAddress;
  items: DeliveryOrderItem[];
  subtotalCents: number;
  deliveryFeeCents: number;
  discountCents?: number;
  couponCode?: string | null;
  couponDiscountCents?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyDiscountCents?: number;
  loyaltyPointsEarned?: number;
  totalCents: number;
  paymentMethod: string | null;
  /** Já pago pelo canal (paymentChannel=online) vs. pagar na entrega. */
  prepaid: boolean;
  courierId: string | null;
  courierName: string | null;
  /** Código curto do pedido na API (ex.: OC-7K2P9Q). */
  code: string | null;
  /** Id do pedido no canal externo, quando houver. */
  externalId: string | null;
  note: string | null;
  cancelReason: string | null;
  simulated: boolean;
  createdAt: string;
  updatedAt: string | null;
  estimatedMinutes: number | null;
}

export interface Courier {
  id: string;
  name: string;
  phone: string | null;
  active: boolean;
}

export interface DeliveryCustomer {
  id: string;
  name: string;
  phone: string | null;
  addressText: string | null;
  neighborhood: string | null;
  ordersCount: number | null;
  totalSpentCents: number | null;
  lastOrderAt: string | null;
}

/** Resposta do link público (token mostrado uma única vez). */
export interface DeliveryPublicToken {
  token: string | null;
  path: string | null;
  url: string | null;
  exists: boolean;
}

/** Cardápio + config do delivery próprio (público, sem login). */
export interface PublicDelivery {
  tenant: { name: string };
  settings?: PublicMenuSettings;
  config: {
    enabled: boolean;
    /** false fora do horário / canal desligado: bloqueia envio. */
    acceptingOrders: boolean;
    acceptsDelivery: boolean;
    acceptsPickup: boolean;
    /** Taxa p/ bairro fora da lista; null = bairro não atendido. */
    defaultFeeCents: number | null;
    minOrderCents: number;
    deliveryFees: NeighborhoodFee[];
    openingHours: OpeningHour[];
    timezone: string;
    /** Horário de hoje derivado de openingHours (exibição). */
    opensAt: string | null;
    closesAt: string | null;
    estimatedMinutes: number | null;
    loyalty?: LoyaltyRules;
  };
  categories: { id: string; name: string; sortOrder: number }[];
  products: PublicProduct[];
}

export interface PublicDeliveryOrderResult {
  /** Token de acompanhamento (credencial do link de tracking). */
  trackingToken: string | null;
  /** Código curto de referência (ex.: OC-7K2P9Q), só para exibição. */
  code: string | null;
  trackingPath: string | null;
  status: DeliveryOrderStatus | null;
  totalCents: number | null;
  estimatedMinutes: number | null;
  discountCents?: number;
  couponCode?: string | null;
  couponDiscountCents?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyDiscountCents?: number;
  pointsToEarnEstimate?: number;
}

/** Acompanhamento público (token da loja + trackingToken do pedido). */
export interface PublicDeliveryTracking {
  code: string;
  status: DeliveryOrderStatus;
  tenantName: string | null;
  fulfillmentType: FulfillmentType;
  items: DeliveryOrderItem[];
  subtotalCents: number;
  deliveryFeeCents: number;
  discountCents?: number;
  couponCode?: string | null;
  couponDiscountCents?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyDiscountCents?: number;
  loyaltyPointsEarned?: number;
  totalCents: number;
  estimatedMinutes: number | null;
  courierName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

// ---- Estoque ----

/** Unidades da API: grama, mililitro ou unidade (custo em milésimos). */
export type IngredientUnit = "g" | "ml" | "un";

export const INGREDIENT_UNIT_LABELS: Record<IngredientUnit, string> = {
  g: "grama",
  ml: "mililitro",
  un: "unidade",
};

export interface Ingredient {
  id: string;
  name: string;
  unit: string;
  /** Saldo atual na unidade do insumo (pode ser decimal/negativo). */
  stockQuantity: number;
  /** Estoque mínimo: no mínimo ou abaixo acende o alerta. */
  minStock: number;
  /**
   * Custo médio por unidade, em centavos (pode ser fracionário: a API
   * guarda milésimos de centavo — ex.: farinha R$ 4,00/kg = 0,4 centavo/g).
   */
  unitCostCents: number;
  /** Saldo × custo, calculado pela API. */
  stockValueCents: number;
  lowStock: boolean;
  active: boolean;
}

export interface RecipeItem {
  ingredientId: string;
  ingredientName: string | null;
  unit: string | null;
  quantity: number;
  /** Custo da linha (quantidade × custo do insumo), quando calculado. */
  costCents: number | null;
}

export interface ProductRecipe {
  productId: string;
  items: RecipeItem[];
  /** CMV do produto (soma da ficha), quando a API calcular. */
  cmvCents: number | null;
}

/** entrada/saida/ajuste/perda da API, traduzidos para a UI. */
export type StockMovementType = "in" | "adjustment" | "loss" | "out";

export const STOCK_MOVEMENT_LABELS: Record<StockMovementType, string> = {
  in: "Entrada",
  adjustment: "Ajuste",
  loss: "Perda",
  out: "Baixa por venda",
};

export interface StockMovement {
  id: string;
  ingredientId: string | null;
  ingredientName: string | null;
  type: StockMovementType;
  /** Positiva em entrada/saída/perda; delta com sinal em ajuste. */
  quantity: number;
  unit: string | null;
  reason: string | null;
  totalCostCents: number | null;
  createdAt: string;
}

export interface StockCmv {
  range: string;
  cmvCents: number;
  lossCents: number;
  revenueCents: number | null;
  /** CMV como % da receita; null sem receita no período. */
  cmvPercent: number | null;
  byIngredient: {
    ingredientId: string | null;
    name: string;
    unit: string | null;
    quantity: number;
    cmvCents: number;
    lossCents: number;
  }[];
}

// ---- Financeiro ----

export type FinancialEntryType = "income" | "expense";

export const FINANCIAL_ENTRY_TYPE_LABELS: Record<FinancialEntryType, string> = {
  income: "Receita",
  expense: "Despesa",
};

export interface FinancialEntry {
  id: string;
  type: FinancialEntryType;
  category: string | null;
  description: string;
  amountCents: number;
  /** Vencimento YYYY-MM-DD. */
  dueDate: string | null;
  /** Data do pagamento/recebimento YYYY-MM-DD; null = em aberto. */
  paidAt: string | null;
  createdAt: string | null;
}

export type SalesChannelType =
  | "salao"
  | "balcao"
  | "retirada"
  | "delivery"
  | DeliveryChannelType;

export interface FinancialSummary {
  range: string;
  revenueCents: number;
  cmvCents: number;
  /** Despesas operacionais (sem CMV e sem taxas de canal). */
  expensesCents: number;
  channelFeesCents: number;
  /** Resultado = receita − CMV − perdas − taxas − despesas. */
  resultCents: number;
  /** DRE simplificado montado de /finance/dre, linha a linha. */
  dre: { label: string; amountCents: number; kind: "in" | "out" | "total" }[];
  cashFlow: {
    bucket: string;
    incomeCents: number;
    expenseCents: number;
    netCents: number;
  }[];
  salesByChannel: {
    channelType: SalesChannelType;
    label: string;
    orders: number;
    totalCents: number;
    feePercent: number | null;
    feeCents: number;
  }[];
  /** Contas a pagar/receber em aberto (de /finance/accounts). */
  upcoming: FinancialEntry[];
}

/** Estoque e financeiro: só dono/gerente (mesmo padrão de escrita). */
export const canManageStock = canWrite;
export const canManageFinance = canWrite;

// ---- Reservas e fila de espera (migration 0017, item 3) ----

export interface ReservationConfig {
  reservationsEnabled: boolean;
  waitlistEnabled: boolean;
  autoConfirm: boolean;
  capacityPeople: number;
  slotMinutes: number;
  opensAt: string;
  closesAt: string;
  timezone: string;
  minAdvanceMinutes: number;
  maxAdvanceDays: number;
  durationMinutes: number;
  toleranceMinutes: number;
  maxPartySize: number;
  reminderMinutesBefore: number;
  waitlistAvgTurnMinutes: number;
  hasPublicToken: boolean;
}
export type ReservationConfigPatch = Partial<
  Omit<ReservationConfig, "hasPublicToken">
>;

export type ReservationStatus =
  | "pendente" | "confirmada" | "sentada" | "no_show" | "cancelada";
export const RESERVATION_STATUS_LABELS: Record<ReservationStatus, string> = {
  pendente: "Pendente",
  confirmada: "Confirmada",
  sentada: "Sentada",
  no_show: "No-show",
  cancelada: "Cancelada",
};

export interface GuestReminder {
  status: "scheduled" | "recorded" | "cancelled";
  simulated: true;
  scheduledAt: string | null;
  recordedAt: string | null;
}

export interface Reservation {
  id: string;
  code: string;
  status: ReservationStatus;
  customerName: string;
  phone: string;
  partySize: number;
  reservedAt: string;
  tableId: string | null;
  tableLabel: string | null;
  orderId: string | null;
  notes: string;
  source: "public" | "staff";
  late: boolean;
  reminder: GuestReminder | null;
  confirmedAt: string | null;
  seatedAt: string | null;
  cancelledAt: string | null;
  noShowAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GuestNotification {
  id: string;
  kind: "confirmation" | "reminder" | "called";
  channel: "simulated";
  status: "scheduled" | "recorded" | "cancelled";
  simulated: true;
  message: string;
  scheduledAt: string | null;
  recordedAt: string | null;
  createdAt: string;
}

export type WaitlistStatus =
  | "aguardando" | "chamado" | "sentado" | "cancelado";
export const WAITLIST_STATUS_LABELS: Record<WaitlistStatus, string> = {
  aguardando: "Aguardando",
  chamado: "Chamado",
  sentado: "Sentado",
  cancelado: "Cancelado",
};

export interface WaitlistEntry {
  id: string;
  code: string;
  status: WaitlistStatus;
  customerName: string;
  phone: string | null;
  partySize: number;
  notes: string;
  source: "public" | "staff";
  position: number | null;
  estimatedWaitMinutes: number | null;
  tableId: string | null;
  tableLabel: string | null;
  orderId: string | null;
  calledAt: string | null;
  seatedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WaitlistBoard {
  entries: WaitlistEntry[];
  summary: {
    waiting: number;
    called: number;
    freeTables: number;
    activeTables: number;
    nextEntryId: string | null;
  };
  freeTables: { id: string; label: string; seats: number }[];
  freeTableAlerts: {
    alertId: string;
    tableId: string;
    tableLabel: string | null;
    message: string;
    createdAt: string;
  }[];
}

/** Operar reservas/fila: todos menos cozinha. Configurar: canWrite. */
export function canOperateReservations(
  role: Role | undefined,
): boolean {
  return role !== undefined && role !== "kitchen";
}

// Público (link de reserva + fila da porta)
export interface PublicReservationsInfo {
  tenant: { name: string };
  settings: {
    displayName: string;
    accentColor: string;
    logoUrl: string | null;
  };
  config: {
    reservationsEnabled: boolean;
    waitlistEnabled: boolean;
    autoConfirm: boolean;
    slotMinutes: number;
    opensAt: string;
    closesAt: string;
    timezone: string;
    minAdvanceMinutes: number;
    maxAdvanceDays: number;
    durationMinutes: number;
    toleranceMinutes: number;
    maxPartySize: number;
  };
  waitlist: {
    waitingCount: number;
    calledCount: number;
    estimatedWaitMinutes: number;
  };
  serverNow: string;
}

export interface AvailabilitySlot {
  time: string;
  startsAt: string;
  remainingPeople: number;
  available: boolean;
  reason: "past" | "min_advance" | "full" | null;
}

// ---- Fidelidade e cupons (migration 0018, item 4) ----
// Pontos: ganho automático ao fechar comanda identificada por
// telefone; resgate como desconto validado no servidor. Cupons com
// regras completas (validade, limites, canal, primeira compra,
// aniversário). Saldo público só com telefone + código de acesso.

export type BenefitChannel = "salao" | "qr" | "delivery";
export const BENEFIT_CHANNEL_LABELS: Record<BenefitChannel, string> = {
  salao: "Salão/PDV",
  qr: "Cardápio QR",
  delivery: "Delivery",
};

export interface LoyaltyRules {
  enabled: boolean;
  pointsPerReal: number;
  pointValueCents: number;
  minRedeemPoints: number;
  pointsExpiryDays: number | null;
  allowCombineCouponPoints: boolean;
}
export interface LoyaltyConfig extends LoyaltyRules {
  hasPublicToken: boolean;
}
export type LoyaltyConfigPatch = Partial<LoyaltyRules>;

export interface Coupon {
  id: string;
  code: string;
  description: string;
  discountType: "percent" | "fixed";
  /** Percentual (ex.: 15) ou centavos, conforme discountType. */
  discountValue: number;
  minOrderCents: number;
  startsAt: string | null;
  endsAt: string | null;
  totalLimit: number | null;
  perCustomerLimit: number | null;
  firstPurchaseOnly: boolean;
  birthdayOnly: boolean;
  birthdayWindow: "day" | "month";
  channels: BenefitChannel[];
  restrictedPhone: string | null;
  active: boolean;
  redemptionCount: number;
  createdAt: string;
  updatedAt: string;
}
export interface CouponInput {
  code: string;
  description?: string;
  discountType: "percent" | "fixed";
  discountValue: number;
  minOrderCents?: number;
  startsAt?: string | null;
  endsAt?: string | null;
  totalLimit?: number | null;
  perCustomerLimit?: number | null;
  firstPurchaseOnly?: boolean;
  birthdayOnly?: boolean;
  birthdayWindow?: "day" | "month";
  channels?: BenefitChannel[];
  restrictedPhone?: string | null;
  active?: boolean;
}

export interface LoyaltyAccount {
  id: string;
  phone: string;
  name: string | null;
  birthday: string | null;
  pointsBalance: number;
  totalSpentCents: number;
  purchasesCount: number;
  lastPurchaseAt: string | null;
  hasAccessCode: boolean;
  createdAt: string;
  updatedAt: string;
  daysSinceLastPurchase?: number | null;
}

export type LoyaltyMovementType =
  | "ganho" | "resgate" | "expiracao" | "ajuste";
export const LOYALTY_MOVEMENT_LABELS: Record<LoyaltyMovementType, string> = {
  ganho: "Ganho",
  resgate: "Resgate",
  expiracao: "Expiração",
  ajuste: "Ajuste",
};
export interface LoyaltyMovement {
  id: string;
  accountId: string;
  orderId: string | null;
  type: LoyaltyMovementType;
  points: number;
  balanceAfter: number;
  remainingPoints: number | null;
  expiresAt: string | null;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface BenefitQuote {
  coupon: { code: string; discountCents: number } | null;
  redeemPoints: number;
  loyaltyDiscountCents: number;
  totalDiscountCents: number;
  account: {
    id: string;
    phone: string;
    name: string | null;
    pointsBalance: number;
    birthday: string | null;
  } | null;
}
export interface BenefitPreview {
  quote: BenefitQuote;
  baseCents: number;
  pointsToEarnEstimate?: number;
}
export interface BenefitInput {
  phone?: string | null;
  name?: string | null;
  birthday?: string | null;
  couponCode?: string | null;
  redeemPoints?: number;
}

/** Resultado transitório de fidelidade no fechamento/aplicação. */
export interface OrderLoyaltyResult {
  accountId: string | null;
  phone: string | null;
  couponCode: string | null;
  couponDiscountCents: number;
  redeemPoints: number;
  loyaltyDiscountCents: number;
  pointsEarned: number;
  pointsBalance: number | null;
  /** Só quando a conta nasceu com a equipe presente: entregar. */
  accessCode: string | null;
}
export interface PublicOrderLoyalty {
  identifiedPhoneMasked: string | null;
  couponCode: string | null;
  couponDiscountCents: number;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountCents: number;
  loyaltyPointsEarned: number;
}

/** Gerir fidelidade/cupons: dono/gerente. Aplicar: todos menos cozinha. */
export const canManageLoyalty = canWrite;
export function canApplyBenefits(
  role: Role | undefined,
): boolean {
  return role !== undefined && role !== "kitchen";
}

export interface PublicLoyaltyInfo {
  tenant: {
    name: string;
    logoUrl: string | null;
    accentColor: string | null;
  };
  loyalty: LoyaltyRules;
}
export interface PublicLoyaltyBalance {
  tenant: { name: string };
  loyalty: LoyaltyRules;
  account: {
    name: string | null;
    pointsBalance: number;
    pointsValueCents: number;
    purchasesCount: number;
    lastPurchaseAt: string | null;
    nextExpiryAt: string | null;
    nextExpiryPoints: number | null;
  };
  movements: {
    type: LoyaltyMovementType;
    points: number;
    balanceAfter: number;
    expiresAt: string | null;
    createdAt: string;
  }[];
}

// ---- Relatórios do dono + pacote do contador (0019) ----

/** Motivo de cancelamento/desconto: lista fechada + texto livre. */
export type AdjustmentReasonCode =
  | "erro_lancamento" | "cliente_desistiu" | "produto_indisponivel"
  | "qualidade" | "demora" | "cortesia" | "fidelizacao"
  | "erro_preco" | "outro";
export const ADJUSTMENT_REASON_OPTIONS: Array<{
  code: AdjustmentReasonCode; label: string;
}> = [
  { code: "erro_lancamento", label: "Erro de lançamento" },
  { code: "cliente_desistiu", label: "Cliente desistiu" },
  { code: "produto_indisponivel", label: "Produto indisponível" },
  { code: "qualidade", label: "Problema de qualidade" },
  { code: "demora", label: "Demora" },
  { code: "cortesia", label: "Cortesia" },
  { code: "fidelizacao", label: "Fidelização / cliente fiel" },
  { code: "erro_preco", label: "Erro de preço" },
  { code: "outro", label: "Outro (explique)" },
];

export interface ReasonInput {
  reasonCode?: AdjustmentReasonCode;
  reasonText?: string;
}

/** Motivo válido p/ enviar? (código ou texto; 'outro' pede texto) */
export function reasonIsValid(
  code: AdjustmentReasonCode | "", text: string,
): boolean {
  if (code === "outro") return text.trim().length > 0;
  return code !== "" || text.trim().length > 0;
}
export const reasonPayload = (
  code: AdjustmentReasonCode | "", text: string,
): ReasonInput => ({
  ...(code ? { reasonCode: code } : {}),
  ...(text.trim() ? { reasonText: text.trim() } : {}),
});

/** Só dono/gerente vê relatórios e baixa o pacote do contador. */
export const canViewReports = canWrite;

export interface ReportPeriod { from: string; to: string; tz: string }
export interface ReportSummary {
  revenueCents: number; orders: number; avgTicketCents: number;
  subtotalCents: number; discountsCents: number;
  manualDiscounts: { count: number; amountCents: number };
  couponDiscountCents: number; loyaltyDiscountCents: number;
  serviceFeesCents: number; itemsSold: number;
  itemCancellations: { count: number; amountCents: number };
  orderCancellations: { count: number; amountCents: number };
  cmvCents: number;
}
export interface OwnerReports {
  period: ReportPeriod;
  previousPeriod: ReportPeriod;
  summary: ReportSummary;
  previousSummary: ReportSummary;
  comparison: Array<{
    key: string; label: string; current: number; previous: number;
    changePct: number | null;
  }>;
  abc: {
    rows: Array<{
      productId: string | null; name: string; quantity: number;
      revenueCents: number; abcClass: "A" | "B" | "C";
      revenueSharePct: number; quantitySharePct: number;
      cumulativeRevenuePct: number; avgUnitPriceCents: number;
    }>;
    classSummary: Array<{
      abcClass: "A" | "B" | "C"; products: number; quantity: number;
      revenueCents: number; revenueSharePct: number;
    }>;
    totalRevenueCents: number; totalQuantity: number;
    excludedDeliveryFeeCents: number;
  };
  heatmap: {
    cells: Array<{
      weekday: number;
      hours: Array<{ hour: number; orders: number;
                     revenueCents: number }>;
    }>;
    byHour: Array<{ hour: number; orders: number;
                    revenueCents: number }>;
    byWeekday: Array<{ weekday: number; orders: number;
                       revenueCents: number }>;
    peak: { weekday: number; hour: number; orders: number;
            revenueCents: number } | null;
  };
  waiters: Array<{
    userId: string | null; name: string; role: string | null;
    salesCents: number; orders: number; itemsSold: number;
    avgTicketCents: number;
    itemCancellations: number; itemCancellationCents: number;
    orderCancellations: number; orderCancellationCents: number;
    discounts: number; discountCents: number;
  }>;
  adjustments: {
    rows: Array<{
      id: string;
      kind: "item_cancel" | "order_cancel" | "manual_discount";
      orderId: string; itemId: string | null; itemName: string | null;
      reasonCode: string | null; reasonLabel: string;
      reasonText: string | null; amountCents: number;
      authorUserId: string | null; authorName: string | null;
      authorRole: string | null; legacy: boolean; at: string;
    }>;
    byKind: Array<{ key: string; label: string; count: number;
                    amountCents: number }>;
    byReason: Array<{ key: string; label: string; count: number;
                      amountCents: number }>;
    byAuthor: Array<{ key: string; label: string; count: number;
                      amountCents: number }>;
  };
  tables: {
    tableOrders: number; activeTables: number; days: number;
    avgMinutes: number | null; medianMinutes: number | null;
    turnsPerTablePerDay: number | null;
    revenuePerTableCents: number | null;
    byTable: Array<{
      tableId: string | null; label: string; orders: number;
      revenueCents: number; avgMinutes: number | null;
      turnsPerDay: number;
    }>;
  };
  margin: {
    rows: Array<{
      productId: string; name: string; active: boolean;
      priceCents: number; unitCostCents: number | null;
      unitMarginCents: number | null; marginPct: number | null;
      cmvPct: number | null; quantitySold: number;
      revenueCents: number; estimatedCostCents: number;
      estimatedMarginCents: number; costComplete: boolean;
    }>;
    productsWithoutRecipe: number;
    totalRevenueCents: number; totalEstimatedCostCents: number;
  };
  channels: Array<{
    channel: string; orders: number; grossCents: number;
    avgTicketCents: number; feePercent: number;
    estimatedFeeCents: number; netCents: number;
    previousGrossCents: number; changePct: number | null;
  }>;
}
