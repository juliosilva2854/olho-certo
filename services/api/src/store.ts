export type Role = "owner" | "manager" | "cashier" | "waiter" | "kitchen";
export const ROLES: Role[] = ["owner", "manager", "cashier", "waiter", "kitchen"];

// ---- Plataforma (fase 5): admin, status/plano, convites, reset ----

/** Papel na plataforma (≠ papel no tenant): 'admin' acessa /admin/*. */
export type PlatformRole = "none" | "admin";
export type TenantStatus = "active" | "suspended";
export const TENANT_STATUSES: TenantStatus[] = ["active", "suspended"];
/**
 * Slug do plano (migration 0010): trial/basico/pro são o seed, mas o
 * admin pode criar outros planos no painel — por isso é string, não
 * enum fechado. tenants.plan é o espelho denormalizado da assinatura.
 */
export type TenantPlan = string;
export const TENANT_PLANS: TenantPlan[] = ["trial", "basico", "pro"];

export interface User {
  id: string;
  email: string;
  name: string;
  /**
   * Hash scrypt da senha. Conta criada pelo Google nasce com um
   * marcador inutilizável (sem senha válida) até a pessoa definir
   * uma pelo fluxo de recuperação — login por senha não entra.
   */
  passwordHash: string;
  platformRole: PlatformRole;
  /** "sub" da conta Google vinculada (migration 0014), se houver. */
  googleSub?: string | null;
  /** Quando o e-mail foi comprovado (login Google verificado). */
  emailVerifiedAt?: Date | null;
  createdAt: Date;
}

/**
 * Ticket de uso único do login Google (migration 0014): ponte entre
 * o callback (redirect p/ o front) e exchange/complete. Só o hash
 * é guardado; expira em 2 minutos. 'needs_tenant' carrega a
 * identidade comprovada p/ criar conta/estabelecimento no complete.
 */
export type GoogleTicketKind = "session" | "needs_tenant";
export interface GoogleLoginTicket {
  id: string;
  tokenHash: string;
  kind: GoogleTicketKind;
  /** null = usuário ainda não criado (complete cria). */
  userId: string | null;
  googleSub: string;
  email: string;
  name: string;
  app: "web" | "admin";
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}
export interface Tenant {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  plan: TenantPlan;
  trialEndsAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface Membership {
  tenantId: string;
  userId: string;
  role: Role;
  createdAt: Date;
  /** Login por PIN (0012): só hash scrypt + lookup HMAC, nunca claro. */
  pinHash?: string | null;
  pinLookup?: string | null;
  pinFailedAttempts?: number;
  pinLockedUntil?: Date | null;
}
export interface MemberView {
  user: { id: string; email: string; name: string };
  role: Role;
  createdAt: Date;
  /** Tem PIN de terminal definido? (o PIN em si nunca é exposto) */
  hasPin: boolean;
}
/** Membro localizado pelo PIN (login de terminal). */
export interface PinMember {
  user: User;
  membership: Membership;
}
export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  createdAt: Date;
}

// ---- Catálogo e salão (fase 2) ----

export type Station = "kitchen" | "bar" | "counter" | "none";
export const STATIONS: Station[] = ["kitchen", "bar", "counter", "none"];

export type TableShape = "square" | "round" | "rectangle" | "counter";
export const TABLE_SHAPES: TableShape[] = [
  "square", "round", "rectangle", "counter",
];

export type TableStatus =
  | "free" | "occupied" | "waiting_service" | "waiting_order"
  | "bill_requested" | "reserved" | "cleaning";
export const TABLE_STATUSES: TableStatus[] = [
  "free", "occupied", "waiting_service", "waiting_order",
  "bill_requested", "reserved", "cleaning",
];

/**
 * Modo do cardápio digital (migration 0011): 'collective' = comanda
 * compartilhada da mesa; 'individual' = comanda por pessoa;
 * 'both' = o cliente escolhe ao entrar pelo QR.
 */
export type MenuMode = "collective" | "individual" | "both";
export const MENU_MODES: MenuMode[] = ["collective", "individual", "both"];
/** Modo efetivo de um participante (em 'both', o que ele escolheu). */
export type ParticipantMode = "collective" | "individual";

export interface Category {
  id: string;
  tenantId: string;
  name: string;
  sortOrder: number;
  active: boolean;
  /** Classificação fiscal padrão da categoria (fase 4). */
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
  productCount: number;
  createdAt: Date;
  updatedAt: Date;
}
export interface CategoryInput {
  name: string;
  sortOrder: number;
  active: boolean;
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
}
export type CategoryPatch = Partial<CategoryInput>;

/** Tipo do produto (0016): comum, combo (preço fechado) ou pizza. */
export type ProductKind = "standard" | "combo" | "pizza";
export const PRODUCT_KINDS: ProductKind[] = ["standard", "combo", "pizza"];
/**
 * Preço da pizza meio a meio (0016): 'highest' = maior sabor;
 * 'average' = média dos dois (arredonda p/ cima no centavo).
 * Vale a regra do produto; sem ela, a do estabelecimento.
 */
export type PizzaPricingMode = "highest" | "average";
export const PIZZA_PRICING_MODES: PizzaPricingMode[] = ["highest", "average"];

export interface Product {
  id: string;
  tenantId: string;
  categoryId: string | null;
  name: string;
  description: string;
  priceCents: number;
  station: Station;
  active: boolean;
  /** Foto do produto no cardápio QR (URL http(s)); null = placeholder. */
  imageUrl: string | null;
  /** Classificação fiscal do produto (fase 4); null = herda categoria. */
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
  /** standard | combo | pizza (0016). */
  kind: ProductKind;
  /** Regra meio a meio do produto; null = herda o estabelecimento. */
  pizzaPricingMode: PizzaPricingMode | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface ProductInput {
  categoryId: string | null;
  name: string;
  description: string;
  priceCents: number;
  station: Station;
  active: boolean;
  imageUrl: string | null;
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
  kind: ProductKind;
  pizzaPricingMode: PizzaPricingMode | null;
}
export type ProductPatch = Partial<ProductInput>;

// ---- Adicionais/opções/combos/pizza (migration 0016) ----
// Grupo de modificadores vale p/ produtos e/ou categorias (união,
// sem duplicar). required/min/max são validados no servidor no
// lançamento; o preço da opção vem do catálogo, nunca do cliente.
export interface ModifierOption {
  id: string;
  tenantId: string;
  groupId: string;
  name: string;
  /** Adicional por unidade do item (centavos; 0 = incluso). */
  priceCents: number;
  sortOrder: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export interface ModifierOptionInput {
  name: string;
  priceCents: number;
  sortOrder: number;
  active: boolean;
}
export type ModifierOptionPatch = Partial<ModifierOptionInput>;

export interface ModifierGroup {
  id: string;
  tenantId: string;
  name: string;
  required: boolean;
  /** Mínimo de escolhas (soma das quantidades); required => >= 1. */
  minSelect: number;
  /** Máximo de escolhas; null = sem limite. */
  maxSelect: number | null;
  sortOrder: number;
  active: boolean;
  productIds: string[];
  categoryIds: string[];
  options: ModifierOption[];
  createdAt: Date;
  updatedAt: Date;
}
export interface ModifierGroupInput {
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number | null;
  sortOrder: number;
  active: boolean;
  productIds: string[];
  categoryIds: string[];
}
export type ModifierGroupPatch = Partial<ModifierGroupInput>;

/** Componente fixo do combo (entra sempre, pelo preço fechado). */
export interface ComboComponent {
  id: string;
  tenantId: string;
  comboProductId: string;
  componentProductId: string;
  componentName: string;
  quantity: number;
  sortOrder: number;
}
/** Opção de um slot de escolha do combo (ex.: "Escolha a bebida"). */
export interface ComboSlotOption {
  id: string;
  tenantId: string;
  slotId: string;
  componentProductId: string;
  componentName: string;
  quantity: number;
  /** Acréscimo opcional sobre o preço fechado (0 = incluso). */
  extraPriceCents: number;
  sortOrder: number;
}
export interface ComboSlot {
  id: string;
  tenantId: string;
  comboProductId: string;
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number | null;
  sortOrder: number;
  options: ComboSlotOption[];
}
export interface ComboDefinition {
  productId: string;
  components: ComboComponent[];
  slots: ComboSlot[];
}
export interface ComboDefinitionInput {
  components: Array<{ componentProductId: string; quantity: number }>;
  slots: Array<{
    name: string;
    required: boolean;
    minSelect: number;
    maxSelect: number | null;
    options: Array<{
      componentProductId: string;
      quantity: number;
      extraPriceCents: number;
    }>;
  }>;
}

/** Snapshot da opção escolhida no item (nome/preço do lançamento). */
export interface OrderItemModifier {
  id: string;
  optionId: string | null;
  groupId: string | null;
  groupName: string;
  optionName: string;
  priceCents: number;
  quantity: number;
}
export type OrderItemComponentKind = "combo" | "pizza_half";
/**
 * Snapshot de componente do combo / metade da pizza no item.
 * unitPriceCents é o preço de catálogo do componente/sabor no
 * lançamento (informativo no combo — cobra-se o preço fechado +
 * extraPriceCents; na pizza, base do cálculo maior/média).
 */
export interface OrderItemComponent {
  id: string;
  kind: OrderItemComponentKind;
  slotId: string | null;
  slotName: string | null;
  productId: string | null;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  extraPriceCents: number;
  note: string;
}
export type OrderItemModifierInput = Omit<OrderItemModifier, "id">;
export type OrderItemComponentInput = Omit<OrderItemComponent, "id">;

export interface ProductFilters {
  categoryId?: string;
  active?: boolean;
  q?: string;
}

export interface Area {
  id: string;
  tenantId: string;
  name: string;
  sortOrder: number;
  tableCount: number;
  createdAt: Date;
  updatedAt: Date;
}
export interface AreaInput {
  name: string;
  sortOrder: number;
}
export type AreaPatch = Partial<AreaInput>;

export interface DiningTable {
  id: string;
  tenantId: string;
  areaId: string | null;
  label: string;
  seats: number;
  shape: TableShape;
  posX: number;
  posY: number;
  status: TableStatus;
  active: boolean;
  /** Override do modo do cardápio nesta mesa; null = herda o tenant. */
  menuMode: MenuMode | null;
  /** Hash do token QR (interno; nunca exposto na API de mesas). */
  qrTokenHash?: string | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface TableInput {
  areaId: string | null;
  label: string;
  seats: number;
  shape: TableShape;
  posX: number;
  posY: number;
  status: TableStatus;
  active: boolean;
  menuMode: MenuMode | null;
}
export type TablePatch = Partial<TableInput>;
export interface TableFilters {
  areaId?: string;
}


// ---- Pedidos/PDV/KDS/caixa (fase 3) ----

export type OrderType = "table" | "counter" | "takeout" | "delivery";
export const ORDER_TYPES: OrderType[] = [
  "table", "counter", "takeout", "delivery",
];
export type OrderStatus = "open" | "closed" | "cancelled";
export const ORDER_STATUSES: OrderStatus[] = ["open", "closed", "cancelled"];

export type ItemStatus =
  | "pending" | "preparing" | "ready" | "delivered" | "cancelled";
export const ITEM_STATUSES: ItemStatus[] = [
  "pending", "preparing", "ready", "delivered", "cancelled",
];
export type ItemSource = "staff" | "qr" | "delivery";

export type PaymentMethod = "cash" | "pix" | "card" | "other";
export const PAYMENT_METHODS: PaymentMethod[] = [
  "cash", "pix", "card", "other",
];

export interface Order {
  id: string;
  tenantId: string;
  type: OrderType;
  status: OrderStatus;
  tableId: string | null;
  /**
   * Comanda individual de participante (0011): parentOrderId aponta p/
   * a comanda raiz (sessão) da mesa; null = comanda comum/raiz.
   */
  parentOrderId: string | null;
  /** Nome da pessoa dona da comanda individual (snapshot). */
  participantName: string | null;
  customerName: string | null;
  /** Telefone identificado p/ fidelidade (0018); só dígitos. */
  customerPhone: string | null;
  loyaltyAccountId: string | null;
  /** Snapshot do cupom aplicado (código pode mudar depois). */
  couponId: string | null;
  couponCode: string | null;
  couponDiscountCents: number;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountCents: number;
  /** Pontos ganhos ao fechar esta comanda (snapshot). */
  loyaltyPointsEarned: number;
  waiterId: string | null;
  cashSessionId: string | null;
  billRequestedAt: Date | null;
  discountCents: number;
  discountPercent: number | null;
  serviceFeePercent: number;
  serviceFeeCents: number;
  /** Gravados no fechamento; em comanda aberta valem 0 (calcular dos itens). */
  subtotalCents: number;
  totalCents: number;
  splitCount: number;
  changeCents: number;
  cancelReason: string | null;
  openedAt: Date;
  closedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItem {
  id: string;
  tenantId: string;
  orderId: string;
  productId: string | null;
  productName: string;
  /** Preço final por unidade: base + adicionais/extras (0016). */
  unitPriceCents: number;
  /** Preço base por unidade (produto/combo/pizza, sem adicionais). */
  basePriceCents: number;
  quantity: number;
  note: string;
  station: Station;
  status: ItemStatus;
  /** Adicionais escolhidos (snapshot); [] = item comum. */
  modifiers: OrderItemModifier[];
  /** Componentes do combo / metades da pizza (snapshot). */
  components: OrderItemComponent[];
  source: ItemSource;
  /** Quem pediu pelo QR (snapshot do nome; null = equipe/sem nome). */
  authorName: string | null;
  authorParticipantId: string | null;
  /** Snapshot fiscal (produto ?? categoria) do lançamento (fase 4). */
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
  createdAt: Date;
  startedAt: Date | null;
  readyAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  updatedAt: Date;
}

export interface Payment {
  id: string;
  tenantId: string;
  orderId: string;
  method: PaymentMethod;
  amountCents: number;
  /** Origem eletrônica (fase 4): provedor/NSU/autorização/intent. */
  provider: string | null;
  externalId: string | null;
  nsu: string | null;
  authCode: string | null;
  paymentIntentId: string | null;
  /** Estorno: pagamento revertido não conta em paidCents/caixa. */
  reversedAt: Date | null;
  createdAt: Date;
}

/** Pagamento informado no fechamento (eletrônico pode trazer origem). */
export interface PaymentInput {
  method: PaymentMethod;
  amountCents: number;
  provider?: string | null;
  externalId?: string | null;
  nsu?: string | null;
  authCode?: string | null;
}

/**
 * Offline-first (0015): operação da fila local do PDV. O cliente gera
 * o clientOperationId (UUID) ao lançar offline; o servidor reivindica
 * o id antes de executar e guarda o desfecho — reenvio devolve o
 * resultado original sem duplicar venda/item/pagamento. Ver
 * docs/offline-pwa.md.
 */
/** Fechamento calculado pela rota; benefits é validado/gravado
 * pelo store na mesma transação (0018). */
export interface CloseOrderInput {
  discountCents: number;
  discountPercent: number | null;
  serviceFeePercent: number;
  serviceFeeCents: number;
  subtotalCents: number;
  totalCents: number;
  splitCount: number;
  changeCents: number;
  payments: PaymentInput[];
  /**
   * Identificação/cupom/resgate informados no fechamento. O
   * discountCents/totalCents já incluem o desconto do benefício
   * cotado; o store revalida e, se a cotação não confere mais
   * (limite/saldo mudou), aborta o fechamento com 409.
   * benefitBaseCents: base da compra mínima/percentual (itens sem
   * taxa de entrega); ausente = subtotalCents.
   */
  benefits?: OrderBenefitsInput | null;
  benefitBaseCents?: number;
  /** Desconto do benefício já incluído em discountCents/total. */
  expectedBenefitDiscountCents?: number;
  /**
   * Desconto MANUAL (sem cupom/pontos) p/ gravar o ajuste (0019)
   * na mesma transação do fechamento. amountCents é só a parte
   * manual; ausente/0 = nenhum ajuste.
   */
  manualDiscount?: (AdjustmentInput & { amountCents: number }) | null;
}

export type ClientOperationKind =
  | "order.create" | "order.add_item"
  | "order.request_bill" | "order.close";
export const CLIENT_OPERATION_KINDS: ClientOperationKind[] = [
  "order.create", "order.add_item", "order.request_bill", "order.close",
];
export type ClientOperationStatus = "processing" | "applied" | "rejected";
export interface ClientOperation {
  id: string;
  tenantId: string;
  /** Quem sincronizou (o autor offline vai na auditoria). */
  userId: string | null;
  clientOperationId: string;
  kind: ClientOperationKind;
  /** SHA-256 do payload canônico: reuso do id com outro conteúdo. */
  payloadHash: string;
  status: ClientOperationStatus;
  /** Objeto público devolvido ao cliente (sem segredo/token). */
  result: Record<string, unknown> | null;
  error: { code: string; message: string; details?: unknown } | null;
  clientCreatedAt: Date | null;
  createdAt: Date;
  completedAt: Date | null;
}

/** Comanda + agregados dos itens não cancelados (resumo/detalhe). */
export interface OrderView {
  order: Order;
  tableLabel: string | null;
  /** Soma das quantidades dos itens não cancelados. */
  itemCount: number;
  /** Soma quantity*unitPriceCents dos itens não cancelados. */
  itemsSubtotalCents: number;
}
export interface OrderDetailView extends OrderView {
  items: OrderItem[];
  payments: Payment[];
  /**
   * Resumo de fidelidade TRANSIENTE: só vem na resposta que fechou/
   * aplicou o benefício (traz o código de acesso quando a conta foi
   * criada pela equipe). Leitura comum não traz.
   */
  loyalty?: LoyaltyOrderSummary | null;
}

export interface OrderItemInput {
  /** null = item avulso (taxa de entrega, item de canal sem mapeamento). */
  productId: string | null;
  productName: string;
  unitPriceCents: number;
  quantity: number;
  note: string;
  station: Station;
  source: ItemSource;
  /** Autor pelo QR (0011); ausente/null = equipe ou QR legado. */
  authorName?: string | null;
  authorParticipantId?: string | null;
  /** Base sem adicionais; ausente = unitPriceCents. */
  basePriceCents?: number;
  modifiers?: OrderItemModifierInput[];
  components?: OrderItemComponentInput[];
  /** Snapshot fiscal já resolvido pela rota (produto ?? categoria). */
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
}

export interface KdsItemView {
  item: OrderItem;
  tableLabel: string | null;
  orderType: OrderType;
  /** Pessoa que pediu (individual/coletivo com nome); null = sem nome. */
  participantName: string | null;
}

/** Quem entrou na mesa pelo QR (0011). tokenHash nunca sai na API. */
export interface OrderParticipant {
  id: string;
  tenantId: string;
  tableId: string;
  rootOrderId: string;
  /** Onde os pedidos caem: raiz (coletivo) ou filha (individual). */
  orderId: string;
  mode: ParticipantMode;
  name: string | null;
  tokenHash: string;
  createdAt: Date;
  updatedAt: Date;
}

/** Sessão da mesa: raiz + participantes + comandas individuais. */
export interface TableSessionView {
  root: OrderDetailView;
  participants: OrderParticipant[];
  /** Comandas-filhas (individuais), qualquer status, mais antiga 1º. */
  participantOrders: OrderDetailView[];
}

// ---- Pagamentos/fiscal/impressão (fase 4, adaptadores simulados) ----

export type IntegrationType = "pix" | "tef" | "fiscal" | "printer";
export const INTEGRATION_TYPES: IntegrationType[] = [
  "pix", "tef", "fiscal", "printer",
];

export interface TenantIntegration {
  id: string;
  tenantId: string;
  type: IntegrationType;
  provider: string;
  enabled: boolean;
  /** Config NÃO sensível; segredo nunca entra aqui. */
  config: Record<string, unknown>;
  /** Só a referência do segredo (cofre/env), nunca o segredo em claro. */
  secretRef: string | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface IntegrationInput {
  type: IntegrationType;
  provider: string;
  enabled: boolean;
  config: Record<string, unknown>;
  secretRef: string | null;
}

export type PaymentIntentMethod = "pix" | "card";
export type PaymentIntentStatus =
  | "pending" | "paid" | "expired" | "cancelled" | "failed";
export const PAYMENT_INTENT_STATUSES: PaymentIntentStatus[] = [
  "pending", "paid", "expired", "cancelled", "failed",
];

export interface PaymentIntent {
  id: string;
  tenantId: string;
  orderId: string;
  method: PaymentIntentMethod;
  amountCents: number;
  status: PaymentIntentStatus;
  provider: string;
  externalId: string | null;
  txid: string | null;
  /** BR Code Pix copia-e-cola. */
  payload: string | null;
  expiresAt: Date | null;
  paidAt: Date | null;
  refundedAt: Date | null;
  nsu: string | null;
  authCode: string | null;
  failureReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface PaymentIntentInput {
  orderId: string;
  method: PaymentIntentMethod;
  amountCents: number;
  provider: string;
  externalId: string | null;
  txid: string | null;
  payload: string | null;
  expiresAt: Date | null;
}

export type FiscalDocumentType = "nfce" | "sat" | "mfe";
export const FISCAL_DOCUMENT_TYPES: FiscalDocumentType[] = [
  "nfce", "sat", "mfe",
];
export type FiscalDocumentStatus =
  | "pending" | "authorized" | "rejected" | "cancelled" | "contingency";

export interface FiscalSnapshotItem {
  productId: string | null;
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  ncm: string;
  cfop: string;
  csosn: string | null;
}

export interface FiscalDocument {
  id: string;
  tenantId: string;
  orderId: string;
  type: FiscalDocumentType;
  status: FiscalDocumentStatus;
  accessKey: string | null;
  protocol: string | null;
  xmlRef: string | null;
  reason: string | null;
  totalCents: number;
  items: FiscalSnapshotItem[];
  danfeText: string | null;
  issuedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface FiscalDocumentInput {
  orderId: string;
  type: FiscalDocumentType;
  status: FiscalDocumentStatus;
  accessKey: string | null;
  protocol: string | null;
  xmlRef: string | null;
  reason: string | null;
  totalCents: number;
  items: FiscalSnapshotItem[];
  danfeText: string | null;
  issuedAt: Date | null;
}
export interface FiscalDocumentPatch {
  status?: FiscalDocumentStatus;
  accessKey?: string | null;
  protocol?: string | null;
  xmlRef?: string | null;
  reason?: string | null;
  danfeText?: string | null;
  issuedAt?: Date | null;
  cancelledAt?: Date | null;
}

export type PrintJobKind = "kitchen" | "bar" | "counter" | "bill";
export const PRINT_JOB_KINDS: PrintJobKind[] = [
  "kitchen", "bar", "counter", "bill",
];
export type PrintJobStatus = "queued" | "printed" | "failed";
export const PRINT_JOB_STATUSES: PrintJobStatus[] = [
  "queued", "printed", "failed",
];

export interface PrintJob {
  id: string;
  tenantId: string;
  orderId: string | null;
  kind: PrintJobKind;
  destination: string;
  status: PrintJobStatus;
  contentText: string;
  /** Bytes ESC/POS em base64 p/ o agente de impressão local. */
  contentBase64: string;
  printedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface PrintJobInput {
  orderId: string | null;
  kind: PrintJobKind;
  destination: string;
  contentText: string;
  contentBase64: string;
}

export type CashSessionStatus = "open" | "closed";
export interface CashSession {
  id: string;
  tenantId: string;
  status: CashSessionStatus;
  openingFloatCents: number;
  countedCents: number | null;
  openedBy: string | null;
  closedBy: string | null;
  openedAt: Date;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CashMovementKind = "withdrawal" | "supply";
export interface CashMovement {
  id: string;
  tenantId: string;
  sessionId: string;
  kind: CashMovementKind;
  amountCents: number;
  note: string;
  createdBy: string | null;
  createdAt: Date;
}

export interface CashSummary {
  openingFloatCents: number;
  /**
   * Vendas por método das comandas fechadas na sessão. `cash` é líquido
   * de troco (pagamentos em dinheiro menos o troco devolvido), para
   * expectedCashCents = fundo + cash - sangrias + suprimentos fechar.
   */
  salesByMethod: Record<PaymentMethod, number>;
  salesTotalCents: number;
  withdrawalsCents: number;
  suppliesCents: number;
  expectedCashCents: number;
  countedCents: number | null;
  differenceCents: number | null;
  ordersClosedCount: number;
}

// ---- Dashboard/admin/convites/reset (fase 5) ----

/** Convite de membro por link; token guardado só como hash. */
export interface MemberInvite {
  id: string;
  tenantId: string;
  email: string;
  role: Role;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
}

/**
 * 2FA TOTP do admin da plataforma (migration 0013). O segredo fica
 * CIFRADO (AES-256-GCM, ver src/totp.ts); enabledAt null = setup
 * pendente (ainda não confirmado com um código válido).
 * lastUsedStep é o anti-replay: código de passo <= ele nunca vale.
 */
export interface UserTotp {
  userId: string;
  secretEncrypted: string;
  enabledAt: Date | null;
  lastUsedStep: number | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Código de recuperação do 2FA; só o hash, uso único. */
export interface RecoveryCode {
  id: string;
  userId: string;
  codeHash: string;
  usedAt: Date | null;
  createdAt: Date;
}

/**
 * Telefone placeholder da anonimização: só dígitos (CHECK da
 * tabela), derivado do id p/ manter o UNIQUE (tenant, phone) sem
 * guardar o número real. Prefixo 0000 = claramente fictício.
 */
export function anonymizedPhone(customerId: string): string {
  const digits = customerId.replace(/\D/g, "").padEnd(11, "0");
  return `0000${digits.slice(0, 11)}`;
}

export const ANONYMIZED_CUSTOMER_NAME = "Cliente anonimizado";

/** Contadores da poda de retenção (LGPD), por tabela podada. */
export interface RetentionPruneResult {
  occupancyEvents: number;
  resolvedAlerts: number;
  auditLog: number;
  platformAuditLog: number;
  expiredRefreshTokens: number;
  expiredPasswordResets: number;
  expiredInvites: number;
  expiredGoogleTickets: number;
}

/** Token de recuperação de senha; guardado só como hash, uso único. */
export interface PasswordReset {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export type DashboardRange = "hoje" | "7d" | "30d";
export const DASHBOARD_RANGES: DashboardRange[] = ["hoje", "7d", "30d"];

/**
 * Resposta do dashboard (contrato com o web). Valores em centavos.
 * Vendas = comandas fechadas no período (closedAt), total cobrado.
 * Série: 'hoje' por hora (todas as horas do dia até agora, no tz);
 * '7d'/'30d' por dia. bucket = ISO do início da hora/dia no tz.
 * changePct = variação % vs período anterior (null se anterior = 0).
 * paymentsByMethod: só métodos com pagamento no período, 'cash'
 * líquido de troco (soma = sales.totalCents). topProducts: receita
 * bruta dos itens (sem desconto/taxa) das comandas fechadas no
 * período. kitchen.itemsByStation: snapshot atual das comandas
 * abertas (kitchen/bar/counter); avgPrepSeconds: média
 * readyAt-startedAt dos itens que ficaram prontos no período.
 * tables.occupied: mesas ativas em atendimento (occupied/
 * waiting_service/waiting_order/bill_requested); total: ativas.
 */
export interface DashboardResult {
  range: DashboardRange;
  tz: string;
  period: { from: string; to: string };
  previousPeriod: { from: string; to: string };
  sales: {
    totalCents: number;
    previousTotalCents: number;
    changePct: number | null;
    ordersClosed: number;
    previousOrdersClosed: number;
    avgTicketCents: number;
  };
  openOrders: { count: number; totalCents: number };
  tables: { occupied: number; total: number };
  paymentsByMethod: Array<{
    method: PaymentMethod; totalCents: number; count: number;
  }>;
  salesSeries: Array<{ bucket: string; totalCents: number; orders: number }>;
  topProducts: Array<{
    productId: string | null; name: string;
    quantity: number; revenueCents: number;
  }>;
  kitchen: {
    itemsByStation: Array<{
      station: Station; pending: number; preparing: number;
      ready: number; delivered: number;
    }>;
    avgPrepSeconds: number | null;
  };
  cash: {
    open: boolean; sessionId?: string; openedAt?: string;
    expectedCents?: number;
  };
}

export interface AdminOverview {
  tenants: {
    total: number; active: number; suspended: number;
    byPlan: Record<string, number>;
  };
  users: { total: number };
  orders: { today: number; last30d: number };
  volumeCents: { today: number; last30d: number };
}

export interface AdminTenantSummary {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  plan: TenantPlan;
  trialEndsAt: string | null;
  createdAt: string;
  owner: { id: string; name: string; email: string } | null;
  membersCount: number;
  tablesCount: number;
  camerasCount: number;
  /** Nome do plano da assinatura (null sem assinatura). */
  planName: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  /** Última atividade (comanda/auditoria do tenant); ISO. */
  lastActivityAt: string;
  sales30dCents: number;
}
export interface AdminTenantDetail extends AdminTenantSummary {
  members: Array<{
    userId: string; name: string; email: string; role: Role;
  }>;
  /** Vendas de todo o histórico (comandas fechadas), centavos. */
  salesTotalCents: number;
}
export interface AdminTenantFilters {
  search?: string;
  status?: TenantStatus;
  plan?: string;
  subscriptionStatus?: SubscriptionStatus;
  page: number;
  pageSize: number;
}
export interface AdminTenantPatch {
  status?: TenantStatus;
  plan?: string;
  /** null limpa; undefined não mexe. */
  trialEndsAt?: Date | null;
}

// ---- Painel do vendedor: planos/assinaturas/faturas (migration 0010) ----

export type SubscriptionStatus =
  | "trial" | "ativa" | "inadimplente" | "cancelada" | "suspensa";
export const SUBSCRIPTION_STATUSES: SubscriptionStatus[] = [
  "trial", "ativa", "inadimplente", "cancelada", "suspensa",
];
export type BillingMethod = "pix" | "cartao" | "boleto";
export const BILLING_METHODS: BillingMethod[] = ["pix", "cartao", "boleto"];
export type InvoiceStatus = "aberta" | "paga" | "vencida" | "cancelada";
export const INVOICE_STATUSES: InvoiceStatus[] = [
  "aberta", "paga", "vencida", "cancelada",
];
export type PlanFeature =
  | "delivery" | "cameras" | "estoque" | "financeiro" | "qr";
export const PLAN_FEATURES: PlanFeature[] = [
  "delivery", "cameras", "estoque", "financeiro", "qr",
];
export const PLAN_FEATURE_LABELS: Record<PlanFeature, string> = {
  delivery: "Delivery",
  cameras: "Câmeras e alertas",
  estoque: "Estoque/CMV",
  financeiro: "Financeiro",
  qr: "Cardápio QR",
};

/** Limites do plano: null = ilimitado, 0 = nenhum. */
export interface PlanLimits {
  tables: number | null;
  users: number | null;
  tenantsPerOwner: number | null;
  cameras: number | null;
}
export type PlanFeatures = Record<PlanFeature, boolean>;

export interface Plan {
  id: string;
  name: string;
  slug: string;
  /** Preço mensal em centavos. */
  priceCents: number;
  limits: PlanLimits;
  features: PlanFeatures;
  /** Dias de graça após vencimento antes de suspender. */
  graceDays: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export interface PlanInput {
  name: string;
  slug: string;
  priceCents: number;
  limits: PlanLimits;
  features: PlanFeatures;
  graceDays: number;
  active: boolean;
}
export type PlanPatch = Partial<PlanInput>;

/**
 * Planos seed (migration 0010; MemoryStore nasce com os mesmos).
 * Trial libera todos os recursos p/ avaliação; preços iniciais
 * editáveis no painel.
 */
export const SEED_PLANS: PlanInput[] = [
  {
    name: "Trial", slug: "trial", priceCents: 0,
    limits: { tables: 50, users: 20, tenantsPerOwner: 3, cameras: 4 },
    features: {
      delivery: true, cameras: true, estoque: true,
      financeiro: true, qr: true,
    },
    graceDays: 7, active: true,
  },
  {
    name: "Básico", slug: "basico", priceCents: 9990,
    limits: { tables: 20, users: 8, tenantsPerOwner: 1, cameras: 0 },
    features: {
      delivery: false, cameras: false, estoque: true,
      financeiro: true, qr: true,
    },
    graceDays: 7, active: true,
  },
  {
    name: "Pro", slug: "pro", priceCents: 19990,
    limits: {
      tables: null, users: null, tenantsPerOwner: null, cameras: null,
    },
    features: {
      delivery: true, cameras: true, estoque: true,
      financeiro: true, qr: true,
    },
    graceDays: 7, active: true,
  },
];
/** Duração padrão do trial de tenant novo, em dias. */
export const TRIAL_DAYS = 14;

export interface Subscription {
  id: string;
  tenantId: string;
  planId: string;
  status: SubscriptionStatus;
  billingCycle: "mensal";
  paymentMethod: BillingMethod | null;
  trialEndsAt: Date | null;
  nextBillingAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  graceDays: number;
  startedAt: Date;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface SubscriptionInput {
  tenantId: string;
  planId: string;
  status: SubscriptionStatus;
  paymentMethod?: BillingMethod | null;
  trialEndsAt?: Date | null;
  nextBillingAt?: Date | null;
  currentPeriodStart?: Date | null;
  currentPeriodEnd?: Date | null;
  graceDays: number;
  startedAt?: Date;
  cancelledAt?: Date | null;
}
export type SubscriptionPatch = Partial<
  Omit<SubscriptionInput, "tenantId">
>;
/** Assinatura corrente + plano resolvido (o par que a régua usa). */
export interface SubscriptionWithPlan {
  subscription: Subscription;
  plan: Plan;
}

export interface SubscriptionInvoice {
  id: string;
  tenantId: string;
  subscriptionId: string;
  amountCents: number;
  status: InvoiceStatus;
  method: BillingMethod;
  /** 'simulated' nesta fase; gateway real entra com o próprio nome. */
  provider: string;
  externalId: string | null;
  description: string;
  /** Instruções do adaptador (marcadas como simuladas no conteúdo). */
  paymentInstructions: string | null;
  dueAt: Date;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface InvoiceInput {
  tenantId: string;
  subscriptionId: string;
  amountCents: number;
  status?: InvoiceStatus;
  method: BillingMethod;
  provider: string;
  externalId: string | null;
  description: string;
  paymentInstructions: string | null;
  dueAt: Date;
  paidAt?: Date | null;
}
export type InvoicePatch = Partial<
  Pick<SubscriptionInvoice,
    "status" | "method" | "paidAt" | "dueAt" | "description">
>;

export interface PlatformAuditEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  action: string;
  tenantId: string | null;
  tenantName: string | null;
  details: Record<string, unknown>;
  createdAt: Date;
}
export interface PlatformAuditFilters {
  tenantId?: string;
  action?: string;
  page: number;
  pageSize: number;
}

export interface TenantNote {
  id: string;
  tenantId: string;
  authorId: string | null;
  authorName: string | null;
  body: string;
  createdAt: Date;
}

/** Uso atual do tenant p/ comparar com os limites do plano. */
export interface TenantUsage {
  tables: number;
  users: number;
  cameras: number;
  /** Estabelecimentos do dono (primeiro owner) deste tenant. */
  ownerTenants: number;
}

export const DUPLICATE_PLAN_MSG =
  "Já existe um plano com este slug";

// ---- Customização do tenant e preferências do usuário (migration 0007) ----

/** Paleta fechada de acento do tenant ('verde' = verde "certo"). */
export type AccentColor =
  | "verde" | "oliva" | "terracota" | "ambar"
  | "azul" | "roxo" | "rosa" | "grafite";
export const ACCENT_COLORS: AccentColor[] = [
  "verde", "oliva", "terracota", "ambar", "azul", "roxo", "rosa", "grafite",
];
export type ThemePreference = "light" | "dark" | "auto";
export const THEME_PREFERENCES: ThemePreference[] = ["light", "dark", "auto"];
export type Density = "comfortable" | "compact";
export const DENSITIES: Density[] = ["comfortable", "compact"];

/**
 * Configurações do estabelecimento (linha de tenant_settings).
 * displayName/logoUrl/qrMessage/suggestedTipPercent null = não
 * configurado (displayName cai p/ o nome do tenant na resposta).
 * serviceFeePercent aceita decimal (ex.: 10.5), 0–30.
 */
export interface TenantSettings {
  tenantId: string;
  displayName: string | null;
  logoUrl: string | null;
  accentColor: AccentColor;
  defaultTheme: ThemePreference;
  density: Density;
  serviceFeePercent: number;
  qrMessage: string | null;
  showServiceFee: boolean;
  suggestedTipPercent: number | null;
  /** Modo do cardápio digital da casa (0011). */
  menuMode: MenuMode;
  /** Bloqueio da sessão de PIN por inatividade, min (0012; 0=nunca). */
  pinAutoLockMinutes: number;
  /** Regra padrão da pizza meio a meio da casa (0016). */
  pizzaPricingMode: PizzaPricingMode;
  /**
   * Desconto manual ACIMA deste % do subtotal exige motivo (0019).
   * 100 = nunca exige pelo percentual. Default 10.
   */
  discountReasonThresholdPercent: number;
  /**
   * Desconto manual acima deste valor (centavos) também exige
   * motivo, mesmo abaixo do percentual; null = sem limite em R$.
   */
  discountReasonThresholdCents: number | null;
  updatedAt: Date;
}
/** Patch parcial: undefined não mexe; null limpa (onde aceito). */
export type TenantSettingsPatch = Partial<
  Omit<TenantSettings, "tenantId" | "updatedAt">
>;

/** Preferências do usuário (valem em qualquer tenant). */
export interface UserPreferences {
  userId: string;
  theme: ThemePreference;
  /** null = herda a densidade do estabelecimento. */
  density: Density | null;
  sidebarCollapsed: boolean;
  updatedAt: Date;
}
export type UserPreferencesPatch = Partial<
  Omit<UserPreferences, "userId" | "updatedAt">
>;

/** Defaults sem linha gravada (espelham os DEFAULT da migration 0007). */
export const tenantSettingsDefaults = (
  tenantId: string, tenantName: string,
): Omit<TenantSettings, "updatedAt"> => ({
  tenantId, displayName: tenantName, logoUrl: null,
  accentColor: "verde", defaultTheme: "auto", density: "comfortable",
  serviceFeePercent: 10, qrMessage: null, showServiceFee: true,
  suggestedTipPercent: null, menuMode: "collective",
  pinAutoLockMinutes: 5, pizzaPricingMode: "highest",
  discountReasonThresholdPercent: 10,
  discountReasonThresholdCents: null,
});
export const userPreferencesDefaults = (
  userId: string,
): Omit<UserPreferences, "updatedAt"> => ({
  userId, theme: "auto", density: null, sidebarCollapsed: false,
});

// ---- Câmeras, zonas, edge, ocupação e alertas (migration 0008) ----
//
// O edge local (services/camera-edge) só publica EVENTOS de ocupação
// (contagem de pessoas por zona/mesa) e heartbeat/status de câmera —
// nunca vídeo. Credencial de câmera nunca é guardada em claro: a
// câmera guarda host/caminho RTSP + secretRef (referência ao cofre
// local do edge), e a API rejeita rtspUrl com user:pass@ embutido.

export type CameraStatus = "online" | "offline" | "unknown";
export const CAMERA_STATUSES: CameraStatus[] = [
  "online", "offline", "unknown",
];

export interface Camera {
  id: string;
  tenantId: string;
  name: string;
  areaId: string | null;
  /** Host[:porta] do RTSP, sem credencial (ex.: "192.168.0.10:554"). */
  rtspHost: string;
  /** Caminho do stream (ex.: "/stream1"); sempre começa com "/". */
  rtspPath: string;
  /** Só a referência do segredo (cofre do edge), nunca a senha. */
  secretRef: string | null;
  status: CameraStatus;
  /** Última vez que a câmera foi vista online (heartbeat/status). */
  lastHeartbeatAt: Date | null;
  /** Quando o status atual começou (interno; p/ camera_offline). */
  statusChangedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
export interface CameraInput {
  name: string;
  areaId: string | null;
  rtspHost: string;
  rtspPath: string;
  secretRef: string | null;
}
export type CameraPatch = Partial<CameraInput>;

/** Ponto do polígono da zona, normalizado 0–1 sobre o frame. */
export interface PolygonPoint { x: number; y: number }

export interface CameraZone {
  id: string;
  tenantId: string;
  cameraId: string;
  tableId: string;
  /** Polígono normalizado (0–1), no mínimo 3 pontos. */
  polygon: PolygonPoint[];
  createdAt: Date;
  updatedAt: Date;
}
export interface CameraZoneInput {
  cameraId: string;
  tableId: string;
  polygon: PolygonPoint[];
}
export type CameraZonePatch = Partial<CameraZoneInput>;

/**
 * Dispositivo edge pareado (mini-PC da loja). O token em claro só
 * aparece na resposta da criação; aqui fica só o hash SHA-256.
 * Revogar (revokedAt) invalida o token imediatamente.
 */
export interface EdgeDevice {
  id: string;
  tenantId: string;
  name: string;
  tokenHash: string;
  lastSeenAt: Date | null;
  version: string | null;
  createdAt: Date;
  revokedAt: Date | null;
}

export type OccupancySource = "edge" | "simulated";

/** Evento de ocupação: contagem de pessoas numa mesa (via zona ou direto). */
export interface OccupancyEvent {
  id: string;
  tenantId: string;
  tableId: string;
  zoneId: string | null;
  cameraId: string | null;
  people: number;
  /** Confiança da detecção 0–1 (1 = certeza/simulado sem ruído). */
  confidence: number;
  source: OccupancySource;
  createdAt: Date;
  /** Ordem de inserção (interno; desempata eventos no mesmo instante). */
  seq?: number;
}

/**
 * Ocupação atual de uma mesa (último evento) + desde quando a mesa
 * está continuamente com gente (people>0) ou vaga (people=0) — é o
 * `since` que o motor de alertas compara com os limiares.
 */
export interface OccupancyState {
  tableId: string;
  zoneId: string | null;
  cameraId: string | null;
  people: number;
  confidence: number;
  source: OccupancySource;
  updatedAt: Date;
  since: Date;
}

export type AlertType =
  | "mesa_vaga" | "esperando_atendimento" | "esperando_pedido"
  | "mesa_ociosa" | "conta_pedida_sem_pagamento" | "camera_offline"
  | "salao_cheio" | "estoque_baixo";
export const ALERT_TYPES: AlertType[] = [
  "mesa_vaga", "esperando_atendimento", "esperando_pedido",
  "mesa_ociosa", "conta_pedida_sem_pagamento", "camera_offline",
  "salao_cheio", "estoque_baixo",
];
export type AlertSeverity = "info" | "warning" | "critical";
export const ALERT_SEVERITIES: AlertSeverity[] = [
  "info", "warning", "critical",
];
export type AlertStatus = "active" | "acknowledged" | "resolved";
export const ALERT_STATUSES: AlertStatus[] = [
  "active", "acknowledged", "resolved",
];

/**
 * Regra de alerta configurável por tenant. ATENÇÃO: para
 * `salao_cheio`, `thresholdMinutes` NÃO é tempo — é o percentual
 * (1–100) de mesas com gente que dispara o alerta. O campo mantém o
 * nome do contrato com o web; o motor (src/alerts.ts) interpreta.
 */
export interface AlertRuleSetting {
  type: AlertType;
  enabled: boolean;
  thresholdMinutes: number;
  severity: AlertSeverity;
}

export interface TenantAlert {
  id: string;
  tenantId: string;
  type: AlertType;
  tableId: string | null;
  cameraId: string | null;
  /** Alvo do alerta estoque_baixo (migration 0009). */
  ingredientId: string | null;
  status: AlertStatus;
  severity: AlertSeverity;
  message: string;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
  acknowledgedBy: string | null;
  acknowledgedAt: Date | null;
  /** Ack com silêncio: até quando o alerta fica quieto (null = sem prazo). */
  silencedUntil: Date | null;
}
export interface TenantAlertInput {
  type: AlertType;
  tableId: string | null;
  cameraId: string | null;
  ingredientId?: string | null;
  severity: AlertSeverity;
  message: string;
  at: Date;
}
/** Patch do motor/ack/resolve: undefined não mexe, null limpa. */
export interface TenantAlertPatch {
  status?: AlertStatus;
  severity?: AlertSeverity;
  message?: string;
  resolvedAt?: Date | null;
  acknowledgedBy?: string | null;
  acknowledgedAt?: Date | null;
  silencedUntil?: Date | null;
}

// ---- Delivery, estoque/CMV e financeiro (migration 0009, fase 6) ----
//
// Canais externos (ifood/99food/whatsapp) são ADAPTADORES SIMULADOS:
// webhook HMAC + simulador exercitam o fluxo, nenhum provedor real
// está conectado. O delivery próprio é o link público do tenant
// (token guardado só como hash, como o QR da mesa).

export type DeliveryChannelType =
  | "ifood" | "99food" | "whatsapp" | "proprio";
export const DELIVERY_CHANNEL_TYPES: DeliveryChannelType[] = [
  "ifood", "99food", "whatsapp", "proprio",
];

export interface DeliveryFeeZone {
  neighborhood: string;
  feeCents: number;
}
export interface OpeningHour {
  /** 0 = domingo ... 6 = sábado (Date.getDay). */
  weekday: number;
  /** "HH:MM" no fuso do canal; close <= open = vira a madrugada. */
  open: string;
  close: string;
}

/**
 * Config do canal (JSON sem segredo; zod estrito na rota rejeita
 * chave desconhecida — segredo só via secretRef). Todos os campos
 * opcionais; defaults documentados no README da API.
 */
export interface DeliveryChannelConfig {
  /** Aceite automático: pedido nasce 'accepted' em vez de 'received'. */
  autoAccept?: boolean;
  /** Tempo estimado padrão (min) quando o pedido não informa. */
  estimatedMinutes?: number;
  /** Comissão do canal (%) p/ vendas por canal/DRE (snapshot no pedido). */
  feePercent?: number;
  /** Id da loja no canal (roteia o webhook quando informado). */
  merchantId?: string;
  /** Mapa id externo do item no canal -> productId do catálogo. */
  productMap?: Record<string, string>;
  // Delivery próprio:
  minOrderCents?: number;
  deliveryFees?: DeliveryFeeZone[];
  /** Taxa p/ bairro fora da lista; null/ausente = bairro não atendido. */
  defaultFeeCents?: number | null;
  /** Ausente/vazio = sem restrição de horário (aberto se enabled). */
  openingHours?: OpeningHour[];
  /** Fuso p/ horário de funcionamento. Padrão America/Sao_Paulo. */
  timezone?: string;
  acceptsDelivery?: boolean;
  acceptsPickup?: boolean;
}

export interface DeliveryChannel {
  id: string;
  tenantId: string;
  type: DeliveryChannelType;
  enabled: boolean;
  config: DeliveryChannelConfig;
  /** Só a referência do segredo (cofre/env), nunca o segredo em claro. */
  secretRef: string | null;
  /** Hash do token público (só canal 'proprio'; interno). */
  publicTokenHash?: string | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface DeliveryChannelInput {
  type: DeliveryChannelType;
  enabled: boolean;
  config: DeliveryChannelConfig;
  secretRef: string | null;
}
export type DeliveryChannelPatch = Partial<
  Omit<DeliveryChannelInput, "type">>;

export interface CustomerAddress {
  street?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  reference?: string;
}

export interface Customer {
  id: string;
  tenantId: string;
  name: string;
  /** Só dígitos; único por tenant. */
  phone: string;
  address: CustomerAddress;
  /** Derivados dos delivery_orders (não cancelados) na leitura. */
  ordersCount: number;
  /** Soma do total das comandas de delivery fechadas do cliente. */
  totalSpentCents: number;
  lastOrderAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Courier {
  id: string;
  tenantId: string;
  name: string;
  phone: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export interface CourierInput {
  name: string;
  phone: string | null;
  active: boolean;
}
export type CourierPatch = Partial<CourierInput>;

export type DeliveryStatus =
  | "received" | "accepted" | "preparing" | "ready"
  | "dispatched" | "delivered" | "cancelled";
export const DELIVERY_STATUSES: DeliveryStatus[] = [
  "received", "accepted", "preparing", "ready",
  "dispatched", "delivered", "cancelled",
];
export type DeliveryFulfillment = "delivery" | "pickup";
/** online = pago no canal; on_delivery = pagar na entrega/retirada. */
export type DeliveryPaymentChannel = "online" | "on_delivery";

export interface DeliveryOrder {
  id: string;
  tenantId: string;
  orderId: string;
  channelId: string;
  channelType: DeliveryChannelType;
  externalId: string | null;
  customerId: string | null;
  fulfillment: DeliveryFulfillment;
  /** Snapshot do endereço deste pedido. */
  address: CustomerAddress;
  neighborhood: string | null;
  deliveryFeeCents: number;
  /** Snapshot da comissão do canal (%) na criação. */
  channelFeePercent: number;
  paymentChannel: DeliveryPaymentChannel;
  paymentMethod: PaymentMethod | null;
  status: DeliveryStatus;
  courierId: string | null;
  estimatedMinutes: number | null;
  /** Código curto de referência (ex.: OC-7K2P9Q). */
  code: string;
  /** Hash do token de acompanhamento (interno; nunca exposto). */
  trackingTokenHash?: string | null;
  sandbox: boolean;
  note: string;
  cancelReason: string | null;
  receivedAt: Date;
  acceptedAt: Date | null;
  preparingAt: Date | null;
  readyAt: Date | null;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Delivery + comanda detalhada + cliente/entregador (resposta da API). */
export interface DeliveryOrderView {
  deliveryOrder: DeliveryOrder;
  order: OrderDetailView;
  customer: Customer | null;
  courier: Courier | null;
  /** Resumo transiente do benefício aplicado na criação (0018). */
  loyalty?: LoyaltyOrderSummary | null;
}

export interface CreateDeliveryOrderInput {
  channel: DeliveryChannel;
  externalId: string | null;
  customer: { name: string; phone: string; address: CustomerAddress } | null;
  fulfillment: DeliveryFulfillment;
  address: CustomerAddress;
  neighborhood: string | null;
  deliveryFeeCents: number;
  paymentChannel: DeliveryPaymentChannel;
  paymentMethod: PaymentMethod | null;
  estimatedMinutes: number | null;
  sandbox: boolean;
  note: string;
  trackingTokenHash: string | null;
  /** Itens já resolvidos (snapshot); taxa de entrega entra como item. */
  items: OrderItemInput[];
  at: Date;
  /**
   * Cupom/pontos do delivery próprio (0018), validados e gravados
   * na criação; benefitBaseCents = subtotal dos itens SEM a taxa de
   * entrega (compra mínima e percentual incidem sobre os itens).
   */
  benefits?: OrderBenefitsInput | null;
  benefitBaseCents?: number;
}

// Estoque/CMV. Custo em MILÉSIMOS de centavo por unidade
// (costMillicentsPerUnit): R$ 3,00/kg de farinha = 300 centavos/1000 g
// = 300 milésimos/g. Quantidades são números com até 3 casas.
export type IngredientUnit = "g" | "ml" | "un";
export const INGREDIENT_UNITS: IngredientUnit[] = ["g", "ml", "un"];

export interface Ingredient {
  id: string;
  tenantId: string;
  name: string;
  unit: IngredientUnit;
  /** Custo médio ponderado (milésimos de centavo por unidade). */
  costMillicentsPerUnit: number;
  /** Pode ficar negativo (venda não trava; alerta avisa). */
  stockQuantity: number;
  minStockQuantity: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export interface IngredientInput {
  name: string;
  unit: IngredientUnit;
  costMillicentsPerUnit: number;
  minStockQuantity: number;
  active: boolean;
}
export type IngredientPatch = Partial<IngredientInput>;

export interface RecipeItem {
  tenantId: string;
  productId: string;
  ingredientId: string;
  /** Quantidade do insumo por unidade do produto (unidade do insumo). */
  quantity: number;
}
export interface RecipeItemView extends RecipeItem {
  ingredientName: string;
  unit: IngredientUnit;
  costMillicentsPerUnit: number;
  /** quantity * custo do insumo, em milésimos de centavo. */
  costMillicents: number;
}

/** Ficha técnica de uma opção/adicional (0016): insumo por escolha. */
export interface OptionRecipeItem {
  tenantId: string;
  optionId: string;
  ingredientId: string;
  quantity: number;
}
export interface OptionRecipeItemView extends OptionRecipeItem {
  ingredientName: string;
  unit: IngredientUnit;
  costMillicentsPerUnit: number;
  costMillicents: number;
}

export type StockMovementType = "entrada" | "saida" | "ajuste" | "perda";
export const STOCK_MOVEMENT_TYPES: StockMovementType[] = [
  "entrada", "saida", "ajuste", "perda",
];

export interface StockMovement {
  id: string;
  tenantId: string;
  ingredientId: string;
  type: StockMovementType;
  /** Positiva em entrada/saida/perda; delta com sinal em ajuste. */
  quantity: number;
  unitCostMillicents: number;
  totalCostCents: number;
  reason: string;
  orderId: string | null;
  createdBy: string | null;
  createdAt: Date;
}

// Financeiro. Receita de venda é DERIVADA das comandas fechadas (não
// duplicada em lançamento); origin 'venda'/'canal' é informativo e
// fica fora das somas de DRE/fluxo (ver src/finance.ts).
export type FinancialEntryType = "receita" | "despesa";
export type FinancialEntryOrigin = "manual" | "venda" | "canal";

export interface FinancialEntry {
  id: string;
  tenantId: string;
  type: FinancialEntryType;
  category: string;
  description: string;
  amountCents: number;
  /** Vencimento/competência, "YYYY-MM-DD". */
  dueDate: string;
  /** Pagamento/recebimento, "YYYY-MM-DD"; null = em aberto. */
  paidAt: string | null;
  paymentMethod: PaymentMethod | null;
  origin: FinancialEntryOrigin;
  orderId: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface FinancialEntryInput {
  type: FinancialEntryType;
  category: string;
  description: string;
  amountCents: number;
  dueDate: string;
  paidAt: string | null;
  paymentMethod: PaymentMethod | null;
  origin: FinancialEntryOrigin;
  orderId: string | null;
  createdBy: string | null;
}
export type FinancialEntryPatch = Partial<
  Omit<FinancialEntryInput, "createdBy">>;
export interface FinancialEntryFilters {
  type?: FinancialEntryType;
  /** open = paidAt null; paid = paidAt preenchido. */
  status?: "open" | "paid";
  /** Competência (dueDate) entre from/to inclusive, "YYYY-MM-DD". */
  from?: string;
  to?: string;
  category?: string;
}

/** Comanda fechada no período + canal (financeiro/vendas por canal). */
export interface ClosedOrderSale {
  order: Order;
  delivery: {
    channelType: DeliveryChannelType;
    fulfillment: DeliveryFulfillment;
    channelFeePercent: number;
    deliveryFeeCents: number;
  } | null;
}

// ---- Reservas e fila de espera (migration 0017, item 3) ----
//
// Configuração própria por tenant (reservation_settings, linha
// opcional — defaults em src/reservations.ts) p/ a cozinha não ter
// acesso nem de leitura: as rotas de reservas/fila são ORDER_STAFF
// (owner/manager/cashier/waiter) e configurar é owner/manager.
// Link público (reserva + fila da porta) por token opaco, só hash
// guardado; acompanhamento do cliente por tracking token próprio
// (hash), código curto é só referência, não credencial. Avisos ao
// cliente são do adaptador SIMULADO (guest_notifications):
// registrados, nunca enviados de verdade nesta fase.

export interface ReservationSettings {
  tenantId: string;
  reservationsEnabled: boolean;
  waitlistEnabled: boolean;
  /** true: reserva pública nasce confirmada; false: pendente. */
  autoConfirm: boolean;
  /** Pessoas aceitas por janela (janela = durationMinutes). */
  capacityPeople: number;
  /** Passo da grade de horários do link público (min). */
  slotMinutes: number;
  /** "HH:MM" no timezone; closesAt > opensAt (sem madrugada). */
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
  /** Hash do token público (interno; nunca exposto na API). */
  publicTokenHash?: string | null;
  updatedAt: Date;
}
export type ReservationSettingsPatch = Partial<
  Omit<ReservationSettings, "tenantId" | "updatedAt" | "publicTokenHash">
>;

export type ReservationStatus =
  | "pendente" | "confirmada" | "sentada" | "no_show" | "cancelada";
export const RESERVATION_STATUSES: ReservationStatus[] = [
  "pendente", "confirmada", "sentada", "no_show", "cancelada",
];
/** Status que seguram lugar na capacidade da janela. */
export const ACTIVE_RESERVATION_STATUSES: ReservationStatus[] = [
  "pendente", "confirmada",
];
export type GuestSource = "public" | "staff";

export interface Reservation {
  id: string;
  tenantId: string;
  reservedAt: Date;
  partySize: number;
  customerName: string;
  /** Só dígitos (normalizePhone). */
  phone: string;
  status: ReservationStatus;
  tableId: string | null;
  orderId: string | null;
  /** Código curto de referência (ex.: R-7K2P9Q). */
  code: string;
  /** Hash do token de acompanhamento (interno; nunca exposto). */
  trackingTokenHash?: string | null;
  notes: string;
  source: GuestSource;
  createdBy: string | null;
  confirmedAt: Date | null;
  seatedAt: Date | null;
  cancelledAt: Date | null;
  noShowAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface ReservationInput {
  reservedAt: Date;
  partySize: number;
  customerName: string;
  phone: string;
  status: ReservationStatus;
  tableId: string | null;
  code: string;
  trackingTokenHash: string | null;
  notes: string;
  source: GuestSource;
  createdBy: string | null;
  confirmedAt: Date | null;
}
/** Patch da rota (transições validadas antes); undefined não mexe. */
export interface ReservationPatch {
  reservedAt?: Date;
  partySize?: number;
  customerName?: string;
  phone?: string;
  status?: ReservationStatus;
  tableId?: string | null;
  notes?: string;
  confirmedAt?: Date | null;
  cancelledAt?: Date | null;
  noShowAt?: Date | null;
  cancelReason?: string | null;
}
export interface ReservationFilters {
  /** Instantes UTC [from, to) sobre reserved_at. */
  from?: Date;
  to?: Date;
  statuses?: ReservationStatus[];
}

export type WaitlistStatus =
  | "aguardando" | "chamado" | "sentado" | "cancelado";
export const WAITLIST_STATUSES: WaitlistStatus[] = [
  "aguardando", "chamado", "sentado", "cancelado",
];
export const ACTIVE_WAITLIST_STATUSES: WaitlistStatus[] = [
  "aguardando", "chamado",
];

export interface WaitlistEntry {
  id: string;
  tenantId: string;
  customerName: string;
  /** Só dígitos; null quando a equipe anota sem telefone. */
  phone: string | null;
  partySize: number;
  status: WaitlistStatus;
  source: GuestSource;
  code: string;
  trackingTokenHash?: string | null;
  tableId: string | null;
  orderId: string | null;
  notes: string;
  createdBy: string | null;
  calledAt: Date | null;
  seatedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface WaitlistEntryInput {
  customerName: string;
  phone: string | null;
  partySize: number;
  source: GuestSource;
  code: string;
  trackingTokenHash: string | null;
  notes: string;
  createdBy: string | null;
}
export interface WaitlistEntryPatch {
  customerName?: string;
  phone?: string | null;
  partySize?: number;
  status?: WaitlistStatus;
  notes?: string;
  calledAt?: Date | null;
  cancelledAt?: Date | null;
}

export type GuestNotificationKind = "confirmation" | "reminder" | "called";
export type GuestNotificationStatus =
  | "scheduled" | "recorded" | "cancelled";
export interface GuestNotification {
  id: string;
  tenantId: string;
  reservationId: string | null;
  waitlistEntryId: string | null;
  kind: GuestNotificationKind;
  /** Adaptador simulado: registrado, nunca enviado de verdade. */
  channel: "simulated";
  status: GuestNotificationStatus;
  phone: string | null;
  message: string;
  scheduledAt: Date | null;
  recordedAt: Date | null;
  createdAt: Date;
}
export interface GuestNotificationInput {
  reservationId: string | null;
  waitlistEntryId: string | null;
  kind: GuestNotificationKind;
  status: GuestNotificationStatus;
  phone: string | null;
  message: string;
  scheduledAt: Date | null;
  recordedAt: Date | null;
}

// ---- Fidelidade e cupons (migration 0018, item 4) ----

/** Canal onde o benefício é aplicado. */
export type BenefitChannel = "salao" | "qr" | "delivery";
export const BENEFIT_CHANNELS: BenefitChannel[] = [
  "salao", "qr", "delivery",
];

export interface LoyaltySettings {
  tenantId: string;
  /** Liga/desliga os PONTOS; cupons valem independente disto. */
  enabled: boolean;
  pointsPerReal: number;
  pointValueCents: number;
  minRedeemPoints: number;
  /** Dias até o lote expirar; null = nunca. */
  pointsExpiryDays: number | null;
  allowCombineCouponPoints: boolean;
  /** Hash do token do link público de saldo (interno). */
  publicTokenHash?: string | null;
  updatedAt: Date;
}
export type LoyaltySettingsPatch = Partial<
  Omit<LoyaltySettings, "tenantId" | "updatedAt" | "publicTokenHash">
>;

export interface LoyaltyAccount {
  id: string;
  tenantId: string;
  /** Só dígitos; único por tenant. */
  phone: string;
  name: string | null;
  /** "YYYY-MM-DD" ou null. */
  birthday: string | null;
  pointsBalance: number;
  totalSpentCents: number;
  purchasesCount: number;
  lastPurchaseAt: Date | null;
  /** Hash do código de acesso (interno; nunca exposto). */
  accessCodeHash?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type LoyaltyMovementType =
  | "ganho" | "resgate" | "expiracao" | "ajuste";
export const LOYALTY_MOVEMENT_TYPES: LoyaltyMovementType[] = [
  "ganho", "resgate", "expiracao", "ajuste",
];

export interface LoyaltyMovement {
  id: string;
  tenantId: string;
  accountId: string;
  orderId: string | null;
  type: LoyaltyMovementType;
  /** Com sinal; nunca zero. */
  points: number;
  balanceAfter: number;
  /** Lote positivo: restante ainda não resgatado/expirado. */
  remainingPoints: number;
  expiresAt: Date | null;
  reason: string | null;
  createdBy: string | null;
  createdAt: Date;
}

export type CouponDiscountType = "percent" | "fixed";
export type CouponBirthdayWindow = "day" | "month";

export interface Coupon {
  id: string;
  tenantId: string;
  /** Normalizado em maiúsculas; único sem diferenciar caixa. */
  code: string;
  description: string;
  discountType: CouponDiscountType;
  /** percent: 0-100; fixed: centavos. */
  discountValue: number;
  minOrderCents: number;
  startsAt: Date | null;
  endsAt: Date | null;
  totalLimit: number | null;
  perCustomerLimit: number | null;
  firstPurchaseOnly: boolean;
  birthdayOnly: boolean;
  birthdayWindow: CouponBirthdayWindow;
  channels: BenefitChannel[];
  /** Cupom de retorno: só este telefone usa. */
  restrictedPhone: string | null;
  active: boolean;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** Usos ativos (derivado na leitura; 0 quando não calculado). */
  redemptionCount: number;
}
export interface CouponInput {
  code: string;
  description: string;
  discountType: CouponDiscountType;
  discountValue: number;
  minOrderCents: number;
  startsAt: Date | null;
  endsAt: Date | null;
  totalLimit: number | null;
  perCustomerLimit: number | null;
  firstPurchaseOnly: boolean;
  birthdayOnly: boolean;
  birthdayWindow: CouponBirthdayWindow;
  channels: BenefitChannel[];
  restrictedPhone: string | null;
  active: boolean;
  createdBy: string | null;
}
export type CouponPatch = Partial<Omit<CouponInput, "createdBy">>;

export interface CouponRedemption {
  id: string;
  tenantId: string;
  couponId: string;
  orderId: string;
  loyaltyAccountId: string | null;
  phone: string | null;
  channel: BenefitChannel;
  discountCents: number;
  status: "active" | "reversed";
  createdBy: string | null;
  createdAt: Date;
  reversedAt: Date | null;
}

/**
 * Benefício pedido numa comanda: identificação (telefone) e/ou
 * cupom e/ou resgate de pontos. A validação completa (regras do
 * cupom, saldo, mínimo, expiração, combinação) é do store, na
 * mesma transação que grava — a rota só monta o pedido.
 */
export interface OrderBenefitsInput {
  phone: string | null;
  name: string | null;
  /** "YYYY-MM-DD" ou null (aniversário opcional). */
  birthday: string | null;
  couponCode: string | null;
  redeemPoints: number;
  channel: BenefitChannel;
  /** Quem aplicou (equipe); null = cliente no canal público. */
  actorId: string | null;
  at: Date;
}

/** Cotação validada do benefício (preview e aplicação). */
export interface BenefitQuote {
  coupon: {
    id: string; code: string; description: string;
    discountCents: number;
  } | null;
  redeemPoints: number;
  loyaltyDiscountCents: number;
  /** cupom + pontos (sem desconto manual da equipe). */
  totalDiscountCents: number;
  account: {
    id: string; phone: string; name: string | null;
    pointsBalance: number; birthday: string | null;
  } | null;
}

/** Resumo devolvido ao aplicar/fechar (transiente na resposta). */
export interface LoyaltyOrderSummary {
  accountId: string | null;
  phone: string | null;
  couponCode: string | null;
  couponDiscountCents: number;
  redeemPoints: number;
  loyaltyDiscountCents: number;
  pointsEarned: number;
  pointsBalance: number | null;
  /**
   * Código de acesso em claro, SÓ quando a conta foi criada pela
   * equipe neste ato (p/ entregar ao cliente presente) ou gerado
   * pela gestão. Canal público nunca recebe.
   */
  accessCode: string | null;
}

export const DUPLICATE_COUPON_MSG =
  "Já existe um cupom com este código neste estabelecimento";
export const DUPLICATE_LOYALTY_ACCOUNT_MSG =
  "Já existe um cliente de fidelidade com este telefone";

export const RESERVATION_CAPACITY_MSG =
  "Horário sem capacidade para esse tamanho de grupo; " +
  "escolha outro horário";
export const RESERVATION_DUPLICATE_MSG =
  "Já existe uma reserva ativa para este telefone neste horário";
export const WAITLIST_DUPLICATE_MSG =
  "Este telefone já está na fila de espera";

export const DUPLICATE_CHANNEL_MSG =
  "Já existe um canal de delivery deste tipo neste estabelecimento";
export const DUPLICATE_INGREDIENT_MSG =
  "Já existe um insumo com este nome neste estabelecimento";
export const INGREDIENT_IN_USE_MSG =
  "Insumo está em ficha técnica ou tem movimentos; desative-o em vez " +
  "de excluir";
export const CHANNEL_IN_USE_MSG =
  "Canal possui pedidos de delivery; desative-o em vez de excluir";

export const OPEN_ORDER_ON_TABLE_MSG =
  "Mesa já possui comanda aberta";
export const ORDER_NOT_OPEN_MSG = "Comanda não está aberta";
export const CASH_ALREADY_OPEN_MSG = "Já existe uma sessão de caixa aberta";
export const CASH_NOT_OPEN_MSG = "Nenhuma sessão de caixa aberta";

/** Mensagens de conflito compartilhadas pelos dois stores (409). */
export const DUPLICATE_CATEGORY_MSG =
  "Já existe uma categoria com este nome neste estabelecimento";
export const DUPLICATE_AREA_MSG =
  "Já existe uma área com este nome neste estabelecimento";
export const DUPLICATE_TABLE_MSG =
  "Já existe uma mesa com esta identificação neste estabelecimento";
export const CATEGORY_HAS_PRODUCTS_MSG =
  "Categoria possui produtos; desative a categoria ou mova/exclua os " +
  "produtos antes de excluí-la";
export const AREA_HAS_TABLES_MSG =
  "Área possui mesas; mova/exclua as mesas antes de excluir a área";
export const TABLE_HAS_ORDERS_MSG =
  "Mesa possui comandas no histórico; desative a mesa em vez de " +
  "excluí-la";

/**
 * Teto das colunas integer de centavos do Postgres. Valores acima
 * disso viram 400 amigável nos dois stores (na memória também, para
 * o comportamento não divergir do PgStore).
 */
export const MAX_CENTS = 2_147_483_647;
/** Teto do numeric(14,3) de quantidades de estoque. */
export const MAX_STOCK_QUANTITY = 99_999_999_999;

// ---- Relatórios do dono + pacote do contador (migration 0019) ----

/**
 * Motivo de cancelamento/desconto: lista fechada + texto livre.
 * 'outro' exige texto (validado na rota). Texto livre sozinho (campo
 * legado `reason`) também vale e grava reasonCode null.
 */
export type AdjustmentReasonCode =
  | "erro_lancamento" | "cliente_desistiu" | "produto_indisponivel"
  | "qualidade" | "demora" | "cortesia" | "fidelizacao"
  | "erro_preco" | "outro";
export const ADJUSTMENT_REASON_CODES: AdjustmentReasonCode[] = [
  "erro_lancamento", "cliente_desistiu", "produto_indisponivel",
  "qualidade", "demora", "cortesia", "fidelizacao", "erro_preco",
  "outro",
];
export const ADJUSTMENT_REASON_LABELS: Record<AdjustmentReasonCode, string> = {
  erro_lancamento: "Erro de lançamento",
  cliente_desistiu: "Cliente desistiu",
  produto_indisponivel: "Produto indisponível",
  qualidade: "Problema de qualidade",
  demora: "Demora",
  cortesia: "Cortesia",
  fidelizacao: "Fidelização / cliente fiel",
  erro_preco: "Erro de preço",
  outro: "Outro",
};

export type OrderAdjustmentKind =
  | "item_cancel" | "order_cancel" | "manual_discount";

/**
 * Registro de cancelamento (item/comanda) ou desconto manual com
 * autor e papel do momento (snapshot: papel pode mudar depois).
 * Desconto manual grava SEMPRE que > 0 (motivo pode ser null abaixo
 * do limite configurado) p/ o relatório por atendente fechar.
 */
export interface OrderAdjustment {
  id: string;
  tenantId: string;
  orderId: string;
  itemId: string | null;
  kind: OrderAdjustmentKind;
  reasonCode: AdjustmentReasonCode | null;
  reasonText: string | null;
  /** Valor cancelado/descontado, centavos. */
  amountCents: number;
  authorUserId: string | null;
  authorRole: Role | null;
  createdAt: Date;
}

/** Motivo + autor informados pela rota ao store. */
export interface AdjustmentInput {
  reasonCode: AdjustmentReasonCode | null;
  reasonText: string | null;
  authorUserId: string | null;
  authorRole: Role | null;
}

/**
 * Linhas cruas p/ relatórios/contador num intervalo [from, to):
 * comandas fechadas/canceladas no intervalo, itens delas + itens
 * cancelados no intervalo, pagamentos das fechadas, ajustes do
 * intervalo e cadastros de apoio. A conta mora em src/reports.ts
 * (pura, compartilhada pelos dois stores, como analytics/finance).
 */
export interface ReportRawData {
  orders: Array<{
    order: Order;
    tableLabel: string | null;
    delivery: ClosedOrderSale["delivery"];
  }>;
  items: OrderItem[];
  payments: Payment[];
  adjustments: OrderAdjustment[];
  members: Array<{ userId: string; name: string; role: Role }>;
  activeTables: number;
  products: Array<{
    id: string; name: string; priceCents: number; active: boolean;
    /** Custo da ficha por unidade (milésimos de centavo); null = sem ficha. */
    recipeCostMillicents: number | null;
  }>;
  /** Custo da ficha de cada adicional/opção (milésimos de centavo). */
  optionRecipeCostMillicents: Record<string, number>;
  fiscalDocuments: FiscalDocument[];
  financialEntries: FinancialEntry[];
  stockMovements: StockMovement[];
  ingredients: Ingredient[];
  couponRedemptions: Array<CouponRedemption & { couponCode: string | null }>;
  loyaltyMovements: LoyaltyMovement[];
}

/**
 * Camada de persistência. Produção: PgStore (DATABASE_URL).
 * Testes e experimento local: MemoryStore, mesma interface.
 * Operações compostas (criar conta, criar tenant) são atômicas aqui dentro:
 * no Postgres rodam em transação; na memória, de uma vez.
 */
export interface Store {
  ping(): Promise<boolean>;
  createAccount(input: {
    tenantName: string;
    tenantSlug: string;
    email: string;
    name: string;
    passwordHash: string;
  }): Promise<{ user: User; tenant: Tenant; membership: Membership }>;
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  /** Usuário vinculado a esta conta Google (sub), se houver. */
  findUserByGoogleSub(googleSub: string): Promise<User | null>;
  /**
   * Cria usuário só-Google (sem tenant, sem senha utilizável —
   * passwordHash é o marcador gerado pela rota). 409 se e-mail ou
   * sub já existirem (corrida entre dois callbacks).
   */
  createGoogleUser(input: {
    email: string; name: string; passwordHash: string;
    googleSub: string; emailVerifiedAt: Date;
  }): Promise<User>;
  /**
   * Vincula a conta Google ao usuário e grava o e-mail como
   * verificado. null = usuário inexistente; 409 se o sub já é de
   * outro usuário ou este usuário já tem outro sub vinculado.
   */
  linkGoogleAccount(
    userId: string, googleSub: string, emailVerifiedAt: Date,
  ): Promise<User | null>;
  /** Grava o ticket do callback (só hash; uso único, 2 min). */
  createGoogleLoginTicket(input: {
    tokenHash: string; kind: GoogleTicketKind; userId: string | null;
    googleSub: string; email: string; name: string;
    app: "web" | "admin"; expiresAt: Date;
  }): Promise<GoogleLoginTicket>;
  /** Ticket válido (não usado, não expirado em `now`) ou null. */
  peekGoogleLoginTicket(
    tokenHash: string, now: Date,
  ): Promise<GoogleLoginTicket | null>;
  /**
   * Claim atômico do ticket: true só p/ quem consome primeiro
   * (ainda válido em `now`). Reuso/expirado = false.
   */
  consumeGoogleLoginTicket(id: string, now: Date): Promise<boolean>;
  listTenantsForUser(
    userId: string,
  ): Promise<Array<{ tenant: Tenant; role: Role }>>;
  createTenantForUser(
    userId: string,
    name: string,
    slug: string,
  ): Promise<{ tenant: Tenant; membership: Membership }>;
  getMembership(tenantId: string, userId: string): Promise<Membership | null>;
  listMembers(tenantId: string): Promise<MemberView[]>;
  addMemberByEmail(
    tenantId: string,
    email: string,
    role: Role,
  ): Promise<MemberView | null>; // null = e-mail sem conta
  updateMemberRole(
    tenantId: string,
    userId: string,
    role: Role,
  ): Promise<boolean>;
  removeMember(tenantId: string, userId: string): Promise<boolean>;
  countOwners(tenantId: string): Promise<number>;
  /**
   * Define/troca o PIN do membro. 'duplicate' = outro membro do
   * tenant já usa esse PIN (único por tenant p/ identificar a pessoa).
   */
  setMemberPin(
    tenantId: string, userId: string, pinHash: string, pinLookup: string,
  ): Promise<"ok" | "duplicate" | "not_found">;
  /** Desativa o PIN do membro (false = membro inexistente). */
  clearMemberPin(tenantId: string, userId: string): Promise<boolean>;
  /** Localiza o membro pelo lookup HMAC do PIN neste tenant. */
  findMemberByPinLookup(
    tenantId: string, pinLookup: string,
  ): Promise<PinMember | null>;
  /** Registra falha/sucesso de PIN (contador + trava temporária). */
  registerPinAttempt(
    tenantId: string, userId: string, success: boolean,
    lockedUntil: Date | null,
  ): Promise<void>;
  /** Tenant pelo slug (tela do terminal escolhe o estabelecimento). */
  getTenantBySlug(slug: string): Promise<Tenant | null>;
  createRefreshToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<RefreshTokenRecord>;
  findRefreshTokenByHash(hash: string): Promise<RefreshTokenRecord | null>;
  /** true = esta chamada revogou (claim atômico da rotação). */
  revokeRefreshToken(id: string, replacedById?: string): Promise<boolean>;
  revokeAllRefreshTokens(userId: string): Promise<void>;
  audit(
    tenantId: string | null,
    userId: string | null,
    action: string,
    metadata?: Record<string, unknown>,
  ): Promise<void>;

  // Catálogo e salão (fase 2). Tudo tenant-scoped: id de outro tenant
  // equivale a inexistente (null/false). Nome de categoria/área e label
  // de mesa são únicos por tenant, case-insensitive (409 em duplicidade).
  listCategories(tenantId: string): Promise<Category[]>;
  getCategory(tenantId: string, id: string): Promise<Category | null>;
  createCategory(tenantId: string, input: CategoryInput): Promise<Category>;
  updateCategory(
    tenantId: string, id: string, patch: CategoryPatch,
  ): Promise<Category | null>;
  /** false = não existe; 409 se a categoria tiver produtos. */
  deleteCategory(tenantId: string, id: string): Promise<boolean>;

  listProducts(tenantId: string, filters: ProductFilters): Promise<Product[]>;
  createProduct(tenantId: string, input: ProductInput): Promise<Product>;
  updateProduct(
    tenantId: string, id: string, patch: ProductPatch,
  ): Promise<Product | null>;
  deleteProduct(tenantId: string, id: string): Promise<boolean>;

  // Adicionais/opções/combos (0016). Escrita owner/manager na rota;
  // aqui tudo tenant-scoped (id de outro tenant = null/false).
  listModifierGroups(tenantId: string): Promise<ModifierGroup[]>;
  getModifierGroup(
    tenantId: string, id: string,
  ): Promise<ModifierGroup | null>;
  createModifierGroup(
    tenantId: string, input: ModifierGroupInput,
  ): Promise<ModifierGroup>;
  updateModifierGroup(
    tenantId: string, id: string, patch: ModifierGroupPatch,
  ): Promise<ModifierGroup | null>;
  deleteModifierGroup(tenantId: string, id: string): Promise<boolean>;
  /** null = grupo inexistente neste tenant. */
  createModifierOption(
    tenantId: string, groupId: string, input: ModifierOptionInput,
  ): Promise<ModifierOption | null>;
  updateModifierOption(
    tenantId: string, id: string, patch: ModifierOptionPatch,
  ): Promise<ModifierOption | null>;
  deleteModifierOption(tenantId: string, id: string): Promise<boolean>;
  /** Definições de combo de todos os produtos combo do tenant. */
  listComboDefinitions(tenantId: string): Promise<ComboDefinition[]>;
  getComboDefinition(
    tenantId: string, productId: string,
  ): Promise<ComboDefinition | null>;
  /**
   * Substitui componentes fixos + slots do combo (atômico).
   * null = produto inexistente; 404 se componente de outro tenant.
   */
  replaceComboDefinition(
    tenantId: string, productId: string, input: ComboDefinitionInput,
  ): Promise<ComboDefinition | null>;

  listAreas(tenantId: string): Promise<Area[]>;
  getArea(tenantId: string, id: string): Promise<Area | null>;
  createArea(tenantId: string, input: AreaInput): Promise<Area>;
  updateArea(
    tenantId: string, id: string, patch: AreaPatch,
  ): Promise<Area | null>;
  /** false = não existe; 409 se a área tiver mesas. */
  deleteArea(tenantId: string, id: string): Promise<boolean>;

  listTables(tenantId: string, filters: TableFilters): Promise<DiningTable[]>;
  createTable(tenantId: string, input: TableInput): Promise<DiningTable>;
  updateTable(
    tenantId: string, id: string, patch: TablePatch,
  ): Promise<DiningTable | null>;
  deleteTable(tenantId: string, id: string): Promise<boolean>;

  // Pedidos/PDV/KDS/caixa (fase 3). Operações compostas são atômicas
  // aqui dentro (transação no Postgres): abrir comanda marca a mesa
  // ocupada, fechar grava pagamentos e libera a mesa, etc. Conflitos de
  // regra de negócio sobem como ApiError 409 com details quando úteis.
  getTenant(tenantId: string): Promise<Tenant | null>;
  getProduct(tenantId: string, id: string): Promise<Product | null>;
  getTable(tenantId: string, id: string): Promise<DiningTable | null>;
  /** Atualiza só o status da mesa (salão/alertas). null = não existe. */
  setTableStatus(
    tenantId: string, id: string, status: TableStatus,
  ): Promise<DiningTable | null>;

  /** 409 (details {orderId}) se a mesa já tiver comanda aberta. */
  createOrder(tenantId: string, input: {
    type: OrderType;
    tableId: string | null;
    customerName: string | null;
    waiterId: string | null;
  }): Promise<OrderDetailView>;
  listOrders(tenantId: string, status: OrderStatus): Promise<OrderView[]>;
  getOrder(tenantId: string, id: string): Promise<OrderDetailView | null>;
  getOpenOrderForTable(
    tenantId: string, tableId: string,
  ): Promise<OrderDetailView | null>;
  /** 409 se a comanda não estiver aberta. Item station "none" nasce delivered. */
  addOrderItem(
    tenantId: string, orderId: string, input: OrderItemInput,
  ): Promise<OrderItem | null>;
  /** null = comanda/item inexistente; 409 se item não estiver pending. */
  cancelOrderItem(
    tenantId: string, orderId: string, itemId: string,
    adjustment?: AdjustmentInput | null,
  ): Promise<OrderItem | null>;
  /** 409 se destino tiver comanda aberta (details {orderId}). */
  transferOrder(
    tenantId: string, orderId: string, tableId: string,
  ): Promise<OrderDetailView | null>;
  /** splitCount (0011): divisão igualitária registrada ao pedir conta. */
  requestBill(
    tenantId: string, orderId: string, splitCount?: number,
  ): Promise<OrderDetailView | null>;
  /**
   * Fecha a comanda com valores já calculados pela rota, grava os
   * pagamentos, vincula à sessão de caixa aberta (se houver) e libera
   * a mesa. 409 se não estiver aberta ou houver item não entregue.
   */
  closeOrder(
    tenantId: string, orderId: string, input: CloseOrderInput,
  ): Promise<OrderDetailView | null>;
  /** Cancela a comanda, os itens não entregues e libera a mesa. */
  cancelOrder(
    tenantId: string, orderId: string, reason: string | null,
    adjustment?: AdjustmentInput | null,
  ): Promise<OrderDetailView | null>;

  /**
   * Marca entregues os itens pendentes/preparando/prontos da comanda
   * aberta e devolve quantos eram. Só o fechamento sincronizado do
   * offline usa (cliente pagou em dinheiro e saiu durante a queda;
   * a rota online continua recusando fechar com item pendente).
   * null = comanda inexistente; 409 se não estiver aberta.
   */
  deliverPendingOrderItems(
    tenantId: string, orderId: string,
  ): Promise<number | null>;

  // Offline-first (0015): deduplicação da fila do cliente.
  /**
   * Reivindica (tenant, clientOperationId) p/ execução: claimed=true
   * só p/ quem inseriu a linha 'processing'; os demais recebem a
   * linha existente (applied/rejected = desfecho original;
   * processing = outra sincronização em andamento ou travada).
   */
  claimClientOperation(input: {
    tenantId: string;
    userId: string;
    clientOperationId: string;
    kind: ClientOperationKind;
    payloadHash: string;
    clientCreatedAt: Date | null;
  }): Promise<{ claimed: boolean; operation: ClientOperation }>;
  /** Grava o desfecho da operação reivindicada (applied/rejected). */
  completeClientOperation(
    tenantId: string, clientOperationId: string,
    outcome: {
      status: "applied" | "rejected";
      result: Record<string, unknown> | null;
      error: ClientOperation["error"];
    },
  ): Promise<ClientOperation | null>;
  /** Operação já registrada (mapa comanda local -> servidor). */
  getClientOperation(
    tenantId: string, clientOperationId: string,
  ): Promise<ClientOperation | null>;

  listKdsItems(tenantId: string, filters: {
    station?: Station;
    statuses: ItemStatus[];
  }): Promise<KdsItemView[]>;
  /** pending->preparing->ready->delivered; 409 se delivered/cancelled. */
  advanceOrderItem(
    tenantId: string, itemId: string,
  ): Promise<OrderItem | null>;

  getCurrentCashSession(tenantId: string): Promise<CashSession | null>;
  /** 409 (details {sessionId}) se já houver sessão aberta. */
  openCashSession(tenantId: string, input: {
    openingFloatCents: number;
    openedBy: string;
  }): Promise<CashSession>;
  /** 409 se não houver sessão aberta. */
  addCashMovement(tenantId: string, input: {
    kind: CashMovementKind;
    amountCents: number;
    note: string;
    createdBy: string;
  }): Promise<CashMovement>;
  /** 409 se não houver sessão aberta. */
  closeCashSession(tenantId: string, input: {
    countedCents: number | null;
    closedBy: string;
  }): Promise<{ session: CashSession; summary: CashSummary }>;
  cashSummary(
    tenantId: string, session: CashSession,
  ): Promise<CashSummary>;

  /** Grava/substitui o hash do token QR da mesa. null = mesa inexistente. */
  setTableQrTokenHash(
    tenantId: string, tableId: string, hash: string,
  ): Promise<DiningTable | null>;
  /** Resolve o QR público: mesa ativa + tenant pelo hash do token. */
  findTableByQrTokenHash(
    hash: string,
  ): Promise<{ tenant: Tenant; table: DiningTable } | null>;
  /**
   * Pedido público via QR: usa a comanda aberta da mesa ou cria uma
   * (type table, waiter null), lança os itens com source "qr" e marca
   * a mesa ocupada — tudo atômico.
   */
  addQrOrderItems(
    tenantId: string, tableId: string, items: OrderItemInput[],
    /** Comanda de destino (participante); ausente = raiz da mesa. */
    targetOrderId?: string,
  ): Promise<{ order: Order; items: OrderItem[] }>;

  /**
   * Entrada pelo QR (0011), atômica: usa/cria a comanda raiz da mesa,
   * cria a comanda-filha se individual e grava o participante (só o
   * hash do token). Mesa inativa/inexistente = 404/409 da rota antes.
   */
  joinTableSession(tenantId: string, tableId: string, input: {
    name: string | null;
    mode: ParticipantMode;
    tokenHash: string;
  }): Promise<{
    participant: OrderParticipant;
    rootOrder: OrderDetailView;
    order: OrderDetailView;
  }>;
  /** Resolve o token do participante (hash): pessoa + tenant + mesa. */
  findParticipantByTokenHash(
    hash: string,
  ): Promise<{
    participant: OrderParticipant; tenant: Tenant; table: DiningTable;
  } | null>;
  /** Sessão aberta da mesa (raiz aberta); null = mesa sem sessão. */
  getTableSession(
    tenantId: string, tableId: string,
  ): Promise<TableSessionView | null>;
  /** Sessão pela raiz (mesmo já fechada — ex.: participante pagou). */
  getSessionByRootOrder(
    tenantId: string, rootOrderId: string,
  ): Promise<TableSessionView | null>;
  /**
   * Fecha a mesa inteira (0011): comandas individuais abertas + raiz,
   * cobrando o restante de cada uma na forma informada (+ taxa de
   * serviço %). 409 se houver item não entregue ou pago a maior.
   * null = mesa sem sessão aberta.
   */
  closeTableSession(tenantId: string, tableId: string, input: {
    method: PaymentMethod;
    serviceFeePercent: number;
  }): Promise<{ closed: OrderDetailView[] } | null>;

  // Pagamentos/fiscal/impressão (fase 4). Intent pending vencida vira
  // expired ao ser lida/confirmada (expirePaymentIntentIfNeeded
  // interno de cada store). Confirmar é atômico e idempotente.
  listIntegrations(tenantId: string): Promise<TenantIntegration[]>;
  getIntegration(
    tenantId: string, type: IntegrationType,
  ): Promise<TenantIntegration | null>;
  upsertIntegration(
    tenantId: string, input: IntegrationInput,
  ): Promise<TenantIntegration>;

  /** null = comanda inexistente neste tenant. */
  createPaymentIntent(
    tenantId: string, input: PaymentIntentInput,
  ): Promise<PaymentIntent | null>;
  getPaymentIntent(
    tenantId: string, id: string,
  ): Promise<PaymentIntent | null>;
  listPaymentIntents(
    tenantId: string, orderId: string,
  ): Promise<PaymentIntent[]>;
  /** Global (webhook não tem tenant): casa por provider+external_id. */
  findPaymentIntentByExternalId(
    provider: string, externalId: string,
  ): Promise<PaymentIntent | null>;
  /** Só pending; 409 senão. null = inexistente. */
  cancelPaymentIntent(
    tenantId: string, id: string,
  ): Promise<PaymentIntent | null>;
  /** Só pending; 409 senão. null = inexistente. */
  failPaymentIntent(
    tenantId: string, id: string, reason: string,
  ): Promise<PaymentIntent | null>;
  /**
   * Confirma o pagamento do intent criando o Payment ligado.
   * Já paid -> {intent, payment: null, alreadyPaid: true} (idempotente,
   * sem duplicar pagamento). expired/cancelled/failed -> 409.
   * null = inexistente neste tenant.
   */
  confirmPaymentIntent(
    tenantId: string, intentId: string,
    input?: { nsu?: string | null; authCode?: string | null },
  ): Promise<{
    intent: PaymentIntent; payment: Payment | null; alreadyPaid: boolean;
  } | null>;
  /**
   * Estorno: só intent paid com comanda ainda aberta (409 se fechada);
   * marca payment.reversed_at e intent cancelled+refunded_at.
   */
  refundPaymentIntent(
    tenantId: string, intentId: string,
  ): Promise<PaymentIntent | null>;

  /** null = comanda inexistente neste tenant. */
  createFiscalDocument(
    tenantId: string, input: FiscalDocumentInput,
  ): Promise<FiscalDocument | null>;
  getFiscalDocument(
    tenantId: string, id: string,
  ): Promise<FiscalDocument | null>;
  listFiscalDocuments(
    tenantId: string, orderId: string,
  ): Promise<FiscalDocument[]>;
  updateFiscalDocument(
    tenantId: string, id: string, patch: FiscalDocumentPatch,
  ): Promise<FiscalDocument | null>;

  /** null = comanda informada inexistente neste tenant. */
  createPrintJob(
    tenantId: string, input: PrintJobInput,
  ): Promise<PrintJob | null>;
  getPrintJob(tenantId: string, id: string): Promise<PrintJob | null>;
  listPrintJobs(
    tenantId: string, filters: { status?: PrintJobStatus },
  ): Promise<PrintJob[]>;
  /** printed grava printed_at. null = inexistente. */
  updatePrintJobStatus(
    tenantId: string, id: string, status: PrintJobStatus,
  ): Promise<PrintJob | null>;

  // Plataforma/dashboard/admin/convites/reset (fase 5). A agregação do
  // dashboard/admin é compartilhada (src/analytics.ts): cada store só
  // busca as linhas cruas do período e chama o mesmo cálculo, para
  // MemoryStore e PgStore responderem idêntico.
  /** Promove/rebaixa papel de plataforma. null = usuário inexistente. */
  setPlatformRole(
    userId: string, role: PlatformRole,
  ): Promise<User | null>;
  getDashboard(
    tenantId: string, range: DashboardRange, tz: string, now: Date,
  ): Promise<DashboardResult>;
  /** today/last30d no fuso America/Sao_Paulo (ver analytics.ts). */
  adminOverview(now: Date): Promise<AdminOverview>;
  listAdminTenants(
    filters: AdminTenantFilters, now: Date,
  ): Promise<{ items: AdminTenantSummary[]; total: number }>;
  getAdminTenant(
    tenantId: string, now: Date,
  ): Promise<AdminTenantDetail | null>;
  /** null = tenant inexistente. Patch parcial (undefined não mexe). */
  updateTenantAdmin(
    tenantId: string, patch: AdminTenantPatch,
  ): Promise<Tenant | null>;

  /**
   * Cria convite e revoga convites pendentes anteriores do mesmo
   * e-mail neste tenant (só o link mais novo vale).
   */
  createMemberInvite(tenantId: string, input: {
    email: string; role: Role; tokenHash: string;
    expiresAt: Date; createdBy: string;
  }): Promise<MemberInvite>;
  /** Pendentes: não usados, não revogados, não expirados. */
  listPendingMemberInvites(tenantId: string): Promise<MemberInvite[]>;
  getMemberInvite(
    tenantId: string, inviteId: string,
  ): Promise<MemberInvite | null>;
  /** false = inexistente ou já usado/revogado/expirado. */
  revokeMemberInvite(tenantId: string, inviteId: string): Promise<boolean>;
  /** Resolve o link público pelo hash (qualquer estado). */
  findMemberInviteByTokenHash(
    hash: string,
  ): Promise<{ invite: MemberInvite; tenant: Tenant } | null>;
  /**
   * Aceite atômico: valida pendente/não expirado, cria a membership e
   * marca usado. null = convite não mais válido; 409 se já membro.
   */
  acceptMemberInvite(
    inviteId: string, userId: string,
  ): Promise<{ invite: MemberInvite; membership: Membership } | null>;
  /**
   * Marca o convite pendente como usado sem criar membership
   * (login Google de quem já é membro: o convite se encerra em vez
   * de ficar reutilizável). false = não estava mais pendente.
   */
  consumeMemberInvite(inviteId: string): Promise<boolean>;

  /**
   * Cria token de reset e invalida os anteriores não usados do
   * usuário (só o link mais novo vale).
   */
  createPasswordReset(
    userId: string, tokenHash: string, expiresAt: Date,
  ): Promise<PasswordReset>;
  findPasswordResetByTokenHash(hash: string): Promise<PasswordReset | null>;
  /**
   * Consome o token atômicamente: marca usado, troca a senha e revoga
   * TODOS os refresh tokens do usuário. false = token não mais válido
   * (usado/expirado/inexistente).
   */
  consumePasswordReset(
    resetId: string, newPasswordHash: string,
  ): Promise<boolean>;

  // 2FA TOTP do admin da plataforma (migration 0013).
  getUserTotp(userId: string): Promise<UserTotp | null>;
  /** Grava/substitui o setup PENDENTE (enabledAt null). */
  savePendingTotp(userId: string, secretEncrypted: string): Promise<UserTotp>;
  /**
   * Ativa o TOTP pendente e grava os hashes dos códigos de
   * recuperação (substituindo os anteriores), atômico.
   * false = não há setup pendente.
   */
  enableTotp(
    userId: string, lastUsedStep: number, recoveryCodeHashes: string[],
  ): Promise<boolean>;
  /** Anti-replay: só avança se o passo for maior que o gravado. */
  recordTotpUse(userId: string, step: number): Promise<boolean>;
  /** Consome um código de recuperação (uso único). */
  consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean>;
  countRecoveryCodes(userId: string): Promise<number>;
  /** Substitui todos os códigos de recuperação (regeneração). */
  replaceRecoveryCodes(
    userId: string, recoveryCodeHashes: string[],
  ): Promise<void>;
  /** Desativa o 2FA: apaga segredo e códigos de recuperação. */
  deleteUserTotp(userId: string): Promise<boolean>;

  /**
   * Poda de retenção (LGPD): apaga eventos de ocupação e alertas
   * resolvidos anteriores ao corte, auditoria antiga e tokens/
   * convites expirados ou usados. Nunca toca dado operacional
   * (pedidos, clientes, financeiro).
   */
  pruneRetention(input: {
    occupancyBefore: Date;
    resolvedAlertsBefore: Date;
    auditBefore: Date;
    now: Date;
  }): Promise<RetentionPruneResult>;

  // Customização/preferências (migration 0007). Linha opcional:
  // get devolve null sem linha (a rota aplica os defaults); upsert
  // parcial cria com defaults + patch ou mescla na linha existente
  // (undefined não mexe, null limpa) e devolve a linha completa.
  getTenantSettings(tenantId: string): Promise<TenantSettings | null>;
  upsertTenantSettings(
    tenantId: string, patch: TenantSettingsPatch,
  ): Promise<TenantSettings>;
  getUserPreferences(userId: string): Promise<UserPreferences | null>;
  upsertUserPreferences(
    userId: string, patch: UserPreferencesPatch,
  ): Promise<UserPreferences>;

  // Câmeras/zonas/edge/ocupação/alertas (migration 0008). Tudo
  // tenant-scoped: id de outro tenant = inexistente (null/false).
  // `at` opcional injeta o relógio (testes do motor de alertas).
  listCameras(tenantId: string): Promise<Camera[]>;
  getCamera(tenantId: string, id: string): Promise<Camera | null>;
  createCamera(tenantId: string, input: CameraInput): Promise<Camera>;
  updateCamera(
    tenantId: string, id: string, patch: CameraPatch,
  ): Promise<Camera | null>;
  /** Exclui a câmera e suas zonas (alertas/ocupação perdem o vínculo). */
  deleteCamera(tenantId: string, id: string): Promise<boolean>;
  /**
   * Status vindo do edge/simulador: online atualiza lastHeartbeatAt;
   * offline/unknown não (heartbeat é "vista online"). Transição de
   * status grava statusChangedAt=at. null = câmera inexistente.
   */
  setCameraStatus(
    tenantId: string, id: string, status: CameraStatus, at: Date,
  ): Promise<Camera | null>;

  listCameraZones(tenantId: string): Promise<CameraZone[]>;
  getCameraZone(tenantId: string, id: string): Promise<CameraZone | null>;
  createCameraZone(
    tenantId: string, input: CameraZoneInput,
  ): Promise<CameraZone>;
  updateCameraZone(
    tenantId: string, id: string, patch: CameraZonePatch,
  ): Promise<CameraZone | null>;
  deleteCameraZone(tenantId: string, id: string): Promise<boolean>;

  listEdgeDevices(tenantId: string): Promise<EdgeDevice[]>;
  createEdgeDevice(tenantId: string, input: {
    name: string; tokenHash: string;
  }): Promise<EdgeDevice>;
  /**
   * Revoga o dispositivo. null = inexistente neste tenant; já
   * revogado devolve o registro (revogar é idempotente).
   */
  revokeEdgeDevice(
    tenantId: string, id: string, at: Date,
  ): Promise<EdgeDevice | null>;
  /** Resolve o token do edge (qualquer estado; a rota barra revogado). */
  findEdgeDeviceByTokenHash(
    hash: string,
  ): Promise<{ device: EdgeDevice; tenant: Tenant } | null>;
  /** Heartbeat do edge: lastSeenAt=at e version quando informada. */
  touchEdgeDevice(
    id: string, input: { version?: string | null; at: Date },
  ): Promise<EdgeDevice | null>;

  /** Só as regras gravadas (a rota/motor mesclam com os defaults). */
  listAlertRules(tenantId: string): Promise<AlertRuleSetting[]>;
  /** Upsert das regras informadas; devolve as gravadas do tenant. */
  upsertAlertRules(
    tenantId: string, rules: AlertRuleSetting[],
  ): Promise<AlertRuleSetting[]>;

  createOccupancyEvent(tenantId: string, input: {
    tableId: string;
    zoneId: string | null;
    cameraId: string | null;
    people: number;
    confidence: number;
    source: OccupancySource;
    at: Date;
  }): Promise<OccupancyEvent>;
  /** Último evento por mesa (só mesas com algum evento). */
  listLatestOccupancy(tenantId: string): Promise<OccupancyEvent[]>;
  /** Ocupação atual por mesa + início da sequência vaga/com gente. */
  getOccupancyStates(tenantId: string): Promise<OccupancyState[]>;

  listAlerts(
    tenantId: string, statuses: AlertStatus[],
  ): Promise<TenantAlert[]>;
  getAlert(tenantId: string, id: string): Promise<TenantAlert | null>;
  /**
   * Cria o alerta; se já houver um aberto (active/acknowledged) do
   * mesmo tipo+mesa/câmera, devolve o existente (dedupe, também sob
   * corrida — índice único parcial no Postgres).
   */
  createAlert(
    tenantId: string, input: TenantAlertInput,
  ): Promise<{ alert: TenantAlert; created: boolean }>;
  updateAlert(
    tenantId: string, id: string, patch: TenantAlertPatch, at: Date,
  ): Promise<TenantAlert | null>;


  // Delivery/estoque/financeiro (migration 0009). Tudo tenant-scoped.
  listDeliveryChannels(tenantId: string): Promise<DeliveryChannel[]>;
  getDeliveryChannel(
    tenantId: string, id: string,
  ): Promise<DeliveryChannel | null>;
  getDeliveryChannelByType(
    tenantId: string, type: DeliveryChannelType,
  ): Promise<DeliveryChannel | null>;
  /** 409 se já houver canal do tipo neste tenant. */
  createDeliveryChannel(
    tenantId: string, input: DeliveryChannelInput,
  ): Promise<DeliveryChannel>;
  updateDeliveryChannel(
    tenantId: string, id: string, patch: DeliveryChannelPatch,
  ): Promise<DeliveryChannel | null>;
  /** false = não existe; 409 se houver pedidos no canal. */
  deleteDeliveryChannel(tenantId: string, id: string): Promise<boolean>;
  /** Webhook: resolve canal habilitado por type + config.merchantId. */
  findDeliveryChannelByMerchant(
    type: DeliveryChannelType, merchantId: string,
  ): Promise<DeliveryChannel | null>;
  /** Link público: canal 'proprio' + tenant pelo hash do token. */
  findProprioChannelByPublicTokenHash(
    hash: string,
  ): Promise<{ channel: DeliveryChannel; tenant: Tenant } | null>;
  /**
   * Grava/rotaciona o hash do token público, criando o canal
   * 'proprio' (enabled, config vazia) se ainda não existir.
   */
  setDeliveryPublicTokenHash(
    tenantId: string, hash: string,
  ): Promise<DeliveryChannel>;

  listCustomers(tenantId: string, q?: string): Promise<Customer[]>;
  getCustomer(tenantId: string, id: string): Promise<Customer | null>;
  /**
   * Anonimização LGPD do cliente de delivery: nome/telefone/endereço
   * viram placeholders irreversíveis e os snapshots de endereço/
   * observação dos pedidos dele são limpos. Totais e histórico
   * financeiro ficam (obrigação fiscal/contábil). null = inexistente.
   */
  anonymizeCustomer(
    tenantId: string, id: string,
  ): Promise<Customer | null>;
  /** Pedidos de delivery de um cliente (exportação LGPD). */
  listDeliveryOrdersByCustomer(
    tenantId: string, customerId: string,
  ): Promise<DeliveryOrder[]>;

  listCouriers(tenantId: string): Promise<Courier[]>;
  getCourier(tenantId: string, id: string): Promise<Courier | null>;
  createCourier(tenantId: string, input: CourierInput): Promise<Courier>;
  updateCourier(
    tenantId: string, id: string, patch: CourierPatch,
  ): Promise<Courier | null>;
  /** false = não existe (pedidos perdem o vínculo, SET NULL). */
  deleteCourier(tenantId: string, id: string): Promise<boolean>;

  /**
   * Cria cliente (upsert por telefone) + comanda delivery + itens +
   * delivery_order, atômico. Idempotente por (canal, externalId):
   * repetido devolve o existente com created=false, sem duplicar.
   * autoAccept da config decide received/accepted.
   */
  createDeliveryOrder(
    tenantId: string, input: CreateDeliveryOrderInput,
  ): Promise<{ view: DeliveryOrderView; created: boolean }>;
  listDeliveryOrders(
    tenantId: string, statuses?: DeliveryStatus[],
  ): Promise<DeliveryOrderView[]>;
  getDeliveryOrder(
    tenantId: string, id: string,
  ): Promise<DeliveryOrderView | null>;
  /** Acompanhamento público: pelo hash do token, dentro do tenant. */
  findDeliveryOrderByTrackingHash(
    tenantId: string, hash: string,
  ): Promise<DeliveryOrderView | null>;
  /**
   * Transição da máquina de estados (src/delivery.ts), atômica com os
   * efeitos na comanda: cancelled cancela a comanda aberta; delivered
   * marca itens entregues e, se pago no canal (online), fecha a
   * comanda (com baixa de estoque). Transição inválida = 409.
   * null = pedido inexistente neste tenant.
   */
  transitionDeliveryOrder(
    tenantId: string, id: string,
    input: {
      to: DeliveryStatus; reason?: string | null; at: Date;
      /** Motivo/autor do cancelamento (0019), quando a equipe cancela. */
      adjustment?: AdjustmentInput | null;
    },
  ): Promise<DeliveryOrderView | null>;
  /** courierId null desatribui. null = pedido inexistente. */
  assignDeliveryCourier(
    tenantId: string, id: string, courierId: string | null,
  ): Promise<DeliveryOrderView | null>;

  listIngredients(tenantId: string): Promise<Ingredient[]>;
  getIngredient(tenantId: string, id: string): Promise<Ingredient | null>;
  /** 409 em nome duplicado (case-insensitive) no tenant. */
  createIngredient(
    tenantId: string, input: IngredientInput,
  ): Promise<Ingredient>;
  updateIngredient(
    tenantId: string, id: string, patch: IngredientPatch,
  ): Promise<Ingredient | null>;
  /** false = não existe; 409 se em ficha técnica ou com movimentos. */
  deleteIngredient(tenantId: string, id: string): Promise<boolean>;

  getRecipe(tenantId: string, productId: string): Promise<RecipeItemView[]>;
  /**
   * Substitui a ficha técnica inteira do produto (atômico).
   * null = produto inexistente neste tenant; 404 se insumo de outro
   * tenant/inexistente.
   */
  replaceRecipe(
    tenantId: string, productId: string,
    items: Array<{ ingredientId: string; quantity: number }>,
  ): Promise<RecipeItemView[] | null>;
  /** Ficha técnica da opção/adicional (0016). */
  getOptionRecipe(
    tenantId: string, optionId: string,
  ): Promise<OptionRecipeItemView[]>;
  replaceOptionRecipe(
    tenantId: string, optionId: string,
    items: Array<{ ingredientId: string; quantity: number }>,
  ): Promise<OptionRecipeItemView[] | null>;

  /**
   * Movimento manual atômico com o saldo/custo do insumo:
   * entrada recalcula o custo médio ponderado (totalCostCents é o
   * custo total da compra); ajuste aplica delta com sinal; perda
   * baixa valorizada ao custo médio atual. null = insumo inexistente.
   */
  createStockMovement(tenantId: string, input: {
    ingredientId: string;
    type: "entrada" | "ajuste" | "perda";
    quantity: number;
    /** Só entrada: custo total da mercadoria que entrou. */
    totalCostCents?: number;
    reason: string;
    createdBy: string | null;
    at: Date;
  }): Promise<{ ingredient: Ingredient; movement: StockMovement } | null>;
  listStockMovements(tenantId: string, filters: {
    ingredientId?: string;
    type?: StockMovementType;
    from?: Date;
    to?: Date;
  }): Promise<StockMovement[]>;

  listFinancialEntries(
    tenantId: string, filters: FinancialEntryFilters,
  ): Promise<FinancialEntry[]>;
  getFinancialEntry(
    tenantId: string, id: string,
  ): Promise<FinancialEntry | null>;
  createFinancialEntry(
    tenantId: string, input: FinancialEntryInput,
  ): Promise<FinancialEntry>;
  updateFinancialEntry(
    tenantId: string, id: string, patch: FinancialEntryPatch,
  ): Promise<FinancialEntry | null>;
  deleteFinancialEntry(tenantId: string, id: string): Promise<boolean>;

  /** Comandas fechadas com closedAt em [from, to) + canal de delivery. */
  listClosedOrderSales(
    tenantId: string, from: Date, to: Date,
  ): Promise<ClosedOrderSale[]>;

  // Painel do vendedor (migration 0010). Planos/assinaturas/faturas
  // são da plataforma (não tenant-scoped p/ leitura do admin); a
  // régua e os limites moram em src/billing.ts sobre estes primitivos.
  listPlans(): Promise<Plan[]>;
  getPlanById(id: string): Promise<Plan | null>;
  getPlanBySlug(slug: string): Promise<Plan | null>;
  /** 409 em slug duplicado. */
  createPlan(input: PlanInput): Promise<Plan>;
  /** null = plano inexistente; 409 em slug duplicado. */
  updatePlan(id: string, patch: PlanPatch): Promise<Plan | null>;

  /** Assinatura corrente (não cancelada) ou a última cancelada. */
  getCurrentSubscription(
    tenantId: string,
  ): Promise<SubscriptionWithPlan | null>;
  /**
   * Garante assinatura p/ tenant legado sem linha (espelha
   * tenants.plan/trial_ends_at, igual ao backfill da 0010).
   * null = tenant inexistente.
   */
  ensureTenantSubscription(
    tenantId: string, now: Date,
  ): Promise<SubscriptionWithPlan | null>;
  createSubscription(input: SubscriptionInput): Promise<Subscription>;
  updateSubscription(
    id: string, patch: SubscriptionPatch,
  ): Promise<Subscription | null>;
  /** Todas as assinaturas (correntes e canceladas) + plano + tenant. */
  listAllSubscriptions(): Promise<Array<
    SubscriptionWithPlan & { tenant: Tenant }
  >>;
  listAllTenants(): Promise<Tenant[]>;

  createInvoice(input: InvoiceInput): Promise<SubscriptionInvoice>;
  getInvoice(id: string): Promise<SubscriptionInvoice | null>;
  /** Sem tenantId: todas (métricas da plataforma). */
  listInvoices(tenantId?: string): Promise<SubscriptionInvoice[]>;
  updateInvoice(
    id: string, patch: InvoicePatch,
  ): Promise<SubscriptionInvoice | null>;
  findInvoiceByExternalId(
    provider: string, externalId: string,
  ): Promise<SubscriptionInvoice | null>;
  /** true = evento novo (processar); false = repetido (idempotência). */
  recordBillingWebhookEvent(
    provider: string, eventId: string, externalId: string | null,
  ): Promise<boolean>;

  addPlatformAudit(
    actorId: string | null, action: string, tenantId: string | null,
    details?: Record<string, unknown>,
  ): Promise<void>;
  listPlatformAudit(
    filters: PlatformAuditFilters,
  ): Promise<{ items: PlatformAuditEntry[]; total: number }>;

  addTenantNote(
    tenantId: string, authorId: string, body: string,
  ): Promise<TenantNote>;
  listTenantNotes(tenantId: string): Promise<TenantNote[]>;
  deleteTenantNote(tenantId: string, noteId: string): Promise<boolean>;

  tenantUsage(tenantId: string): Promise<TenantUsage>;
  /** Estabelecimentos em que o usuário é owner. */
  countOwnedTenants(userId: string): Promise<number>;
  /**
   * Maior limite de estabelecimentos/dono entre os planos dos
   * tenants que o usuário possui (null = ilimitado em algum deles;
   * sem tenant próprio, vale o limite do trial).
   */
  maxTenantsPerOwnerForUser(userId: string): Promise<number | null>;

  /** Ids de todos os tenants (varredura periódica de alertas). */
  listTenantIds(): Promise<string[]>;

  // ---- Reservas e fila de espera (0017) ----
  getReservationSettings(
    tenantId: string,
  ): Promise<ReservationSettings | null>;
  upsertReservationSettings(
    tenantId: string, patch: ReservationSettingsPatch,
  ): Promise<ReservationSettings>;
  setReservationPublicTokenHash(
    tenantId: string, hash: string,
  ): Promise<ReservationSettings>;
  findTenantByReservationPublicTokenHash(
    hash: string,
  ): Promise<{ tenant: Tenant; settings: ReservationSettings } | null>;
  /**
   * Cria a reserva conferindo a capacidade da janela de forma
   * atômica (advisory lock por tenant no Postgres): soma das
   * pessoas ativas (pendente/confirmada) sobrepostas +
   * partySize > capacityPeople = 409 RESERVATION_CAPACITY_MSG.
   * overrideCapacity (equipe, gerente) pula a trava de capacidade,
   * nunca a de duplicidade (telefone+horário ativo = 409).
   */
  createReservation(
    tenantId: string, input: ReservationInput,
    capacity: { capacityPeople: number; durationMinutes: number;
                overrideCapacity?: boolean },
  ): Promise<Reservation>;
  listReservations(
    tenantId: string, filters: ReservationFilters,
  ): Promise<Reservation[]>;
  getReservation(
    tenantId: string, id: string,
  ): Promise<Reservation | null>;
  findReservationByTrackingHash(
    tenantId: string, hash: string,
  ): Promise<Reservation | null>;
  /**
   * Patch com revalidação de capacidade quando reservedAt/partySize
   * mudam numa reserva ativa (mesma trava do create; exclude a
   * própria). null = inexistente neste tenant.
   */
  updateReservation(
    tenantId: string, id: string, patch: ReservationPatch,
    capacity: { capacityPeople: number; durationMinutes: number;
                overrideCapacity?: boolean },
  ): Promise<Reservation | null>;
  /**
   * Senta a reserva: abre a comanda da mesa e vincula mesa/comanda
   * numa transação só. null = reserva inexistente; 409 se a mesa
   * já tiver comanda aberta ou a reserva não estiver ativa.
   */
  seatReservation(
    tenantId: string, id: string,
    input: { tableId: string; waiterId: string; at: Date },
  ): Promise<{ reservation: Reservation; order: OrderDetailView } | null>;

  /** 409 WAITLIST_DUPLICATE_MSG se o telefone já estiver na fila. */
  createWaitlistEntry(
    tenantId: string, input: WaitlistEntryInput,
  ): Promise<WaitlistEntry>;
  listWaitlistEntries(
    tenantId: string, statuses: WaitlistStatus[],
  ): Promise<WaitlistEntry[]>;
  getWaitlistEntry(
    tenantId: string, id: string,
  ): Promise<WaitlistEntry | null>;
  findWaitlistEntryByTrackingHash(
    tenantId: string, hash: string,
  ): Promise<WaitlistEntry | null>;
  updateWaitlistEntry(
    tenantId: string, id: string, patch: WaitlistEntryPatch,
  ): Promise<WaitlistEntry | null>;
  /** Senta da fila: mesma transação do seatReservation. */
  seatWaitlistEntry(
    tenantId: string, id: string,
    input: { tableId: string; waiterId: string; at: Date },
  ): Promise<{ entry: WaitlistEntry; order: OrderDetailView } | null>;

  createGuestNotification(
    tenantId: string, input: GuestNotificationInput,
  ): Promise<GuestNotification>;
  listGuestNotifications(
    tenantId: string,
    filters: { reservationId?: string; waitlistEntryId?: string;
               kind?: GuestNotificationKind; limit?: number },
  ): Promise<GuestNotification[]>;
  /** Lembretes agendados vencidos viram 'recorded' (simulado). */
  recordDueGuestReminders(tenantId: string, now: Date): Promise<number>;
  /** Cancela lembrete agendado da reserva (cancelamento/no-show). */
  cancelScheduledGuestReminders(
    tenantId: string, reservationId: string,
  ): Promise<number>;

  // ---- Fidelidade e cupons (0018) ----
  getLoyaltySettings(
    tenantId: string,
  ): Promise<LoyaltySettings | null>;
  upsertLoyaltySettings(
    tenantId: string, patch: LoyaltySettingsPatch,
  ): Promise<LoyaltySettings>;
  setLoyaltyPublicTokenHash(
    tenantId: string, hash: string,
  ): Promise<LoyaltySettings>;
  findTenantByLoyaltyPublicTokenHash(hash: string): Promise<{
    tenant: Tenant; settings: LoyaltySettings;
  } | null>;

  listCoupons(tenantId: string): Promise<Coupon[]>;
  getCoupon(tenantId: string, id: string): Promise<Coupon | null>;
  /** 409 DUPLICATE_COUPON_MSG se o código já existir (sem caixa). */
  createCoupon(
    tenantId: string, input: CouponInput,
  ): Promise<Coupon>;
  updateCoupon(
    tenantId: string, id: string, patch: CouponPatch,
  ): Promise<Coupon | null>;
  /** false = inexistente; 409 se já tiver uso (desative). */
  deleteCoupon(tenantId: string, id: string): Promise<boolean>;

  /** Expira lotes vencidos (todos ou de uma conta); devolve qtd. */
  expireLoyaltyPoints(
    tenantId: string, now: Date, accountId?: string,
  ): Promise<number>;
  listLoyaltyAccounts(
    tenantId: string, filters: { q?: string; limit?: number },
  ): Promise<LoyaltyAccount[]>;
  getLoyaltyAccount(
    tenantId: string, id: string,
  ): Promise<LoyaltyAccount | null>;
  getLoyaltyAccountByPhone(
    tenantId: string, phone: string,
  ): Promise<LoyaltyAccount | null>;
  /** Conta nova já nasce com código de acesso (hash gravado). */
  createLoyaltyAccount(tenantId: string, input: {
    phone: string; name: string | null; birthday: string | null;
    accessCodeHash: string;
  }): Promise<LoyaltyAccount>;
  updateLoyaltyAccount(tenantId: string, id: string, patch: {
    name?: string | null; birthday?: string | null;
  }): Promise<LoyaltyAccount | null>;
  setLoyaltyAccessCodeHash(
    tenantId: string, id: string, hash: string,
  ): Promise<LoyaltyAccount | null>;
  listLoyaltyMovements(
    tenantId: string, accountId: string, limit?: number,
  ): Promise<LoyaltyMovement[]>;
  /**
   * Ajuste manual (dono/gerente, com motivo): positivo credita lote
   * novo; negativo consome FIFO e nunca deixa saldo negativo (409).
   */
  adjustLoyaltyPoints(tenantId: string, accountId: string, input: {
    points: number; reason: string; actorId: string; at: Date;
  }): Promise<{ account: LoyaltyAccount;
               movement: LoyaltyMovement } | null>;
  /** Clientes sem compra há `days` dias (com compra anterior). */
  listLapsedLoyaltyAccounts(
    tenantId: string, days: number, now: Date,
  ): Promise<LoyaltyAccount[]>;

  /**
   * Valida o benefício sem gravar (preview): regras completas do
   * cupom + saldo/mínimo/expiração dos pontos. Lança 400/409 com a
   * mensagem p/ o cliente/equipe. excludeOrderId: comanda atual
   * (não conta como compra anterior nem uso do próprio cupom).
   */
  previewOrderBenefits(tenantId: string, input: {
    benefits: OrderBenefitsInput;
    baseCents: number;
    excludeOrderId?: string | null;
  }): Promise<BenefitQuote>;
  /**
   * Aplica cupom/resgate numa comanda ABERTA (snapshot + uso +
   * débito de pontos, atômico) e identifica o cliente. 409 se já
   * houver benefício aplicado ou pagamento registrado.
   */
  applyOrderBenefits(tenantId: string, orderId: string, input: {
    benefits: OrderBenefitsInput;
    baseCents: number;
  }): Promise<OrderDetailView | null>;
  /**
   * Remove o benefício aplicado (estorna cupom e pontos) enquanto
   * a comanda está aberta e sem pagamento. null = inexistente.
   */
  removeOrderBenefits(
    tenantId: string, orderId: string,
    input: { actorId: string | null; at: Date },
  ): Promise<OrderDetailView | null>;
  /**
   * Identifica o cliente na comanda (telefone/nome/aniversário) sem
   * desconto: ganho de pontos acontece no fechamento. Cria a conta
   * se não existir; accessCode só volta se revealAccessCode (equipe
   * com o cliente presente) e a conta acabou de ser criada.
   */
  identifyOrderCustomer(tenantId: string, orderId: string, input: {
    phone: string; name: string | null; birthday: string | null;
    revealAccessCode: boolean; at: Date;
  }): Promise<{
    order: OrderDetailView; account: LoyaltyAccount;
    accessCode: string | null; created: boolean;
  } | null>;

  // Relatórios do dono + pacote do contador (0019): linhas cruas do
  // intervalo [from, to) + lançamentos financeiros por competência
  // entre fromDate/toDate ("YYYY-MM-DD" inclusive). Conta em
  // src/reports.ts.
  getReportData(
    tenantId: string, from: Date, to: Date,
    fromDate: string, toDate: string,
  ): Promise<ReportRawData>;
}
