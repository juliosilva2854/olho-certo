// Tipos do contrato da API (fases 1 a 5). Ver docs/arquitetura.md.

export type Role = "owner" | "manager" | "cashier" | "waiter" | "kitchen";

/** Papel na plataforma (fase 5): só "admin" enxerga o Admin. */
export type PlatformRole = "none" | "admin";

export type TenantStatus = "active" | "suspended";
export type TenantPlan = "trial" | "basico" | "pro";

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

export const TENANT_PLAN_LABELS: Record<TenantPlan, string> = {
  trial: "Trial",
  basico: "Básico",
  pro: "Pro",
};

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
  /** Classificação fiscal padrão da categoria (fase 4, opcional). */
  ncm?: string | null;
  cfop?: string | null;
  csosn?: string | null;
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
  /** Classificação fiscal do produto (fase 4, opcional). */
  ncm?: string | null;
  cfop?: string | null;
  csosn?: string | null;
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
  /** Customização do tenant para o cardápio QR (fase 6); pode faltar. */
  settings?: PublicMenuSettings;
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
    byPlan: Record<TenantPlan, number>;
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
  lastActivityAt: string | null;
  sales30dCents: number;
}

export interface AdminTenantDetail extends AdminTenant {
  members: { userId: string; name: string; email: string; role: Role }[];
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
  accentColor: AccentColor;
  qrMessage: string | null;
  showServiceFee: boolean;
  serviceFeePercent: number;
  suggestedTipPercent: number;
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
