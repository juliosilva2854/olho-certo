import pg from "pg";
import { badRequest, conflict, notFound } from "./errors.js";
import {
  AREA_HAS_TABLES_MSG, CASH_ALREADY_OPEN_MSG, CASH_NOT_OPEN_MSG,
  CATEGORY_HAS_PRODUCTS_MSG, CHANNEL_IN_USE_MSG, DUPLICATE_AREA_MSG,
  DUPLICATE_CATEGORY_MSG, DUPLICATE_CHANNEL_MSG,
  DUPLICATE_INGREDIENT_MSG, DUPLICATE_PLAN_MSG, DUPLICATE_TABLE_MSG,
  INGREDIENT_IN_USE_MSG, MAX_CENTS, MAX_STOCK_QUANTITY,
  OPEN_ORDER_ON_TABLE_MSG, ORDER_NOT_OPEN_MSG, SEED_PLANS,
  TABLE_HAS_ORDERS_MSG, TRIAL_DAYS, ANONYMIZED_CUSTOMER_NAME,
  anonymizedPhone, RESERVATION_CAPACITY_MSG, RESERVATION_DUPLICATE_MSG,
  WAITLIST_DUPLICATE_MSG, DUPLICATE_COUPON_MSG,
  DUPLICATE_LOYALTY_ACCOUNT_MSG,
} from "./store.js";
import {
  earnPointsFor, evaluateBenefits, loyaltySettingsDefaults,
  newAccessCode, normalizeCouponCode, pointsExpiryAt,
  type LoyaltyConfig,
} from "./loyalty.js";
import { hashOpaqueToken } from "./security.js";
import {
  isValidDeliveryTransition, newDeliveryCode, roundQty,
} from "./delivery.js";
import { reservationSettingsDefaults } from "./reservations.js";
import {
  adminWindows, computeAdminOverview, computeDashboard, dashboardPeriod,
  toAdminTenantSummary, type AdminTenantRaw,
} from "./analytics.js";
import type {
  AdminTenantFilters, AdminTenantPatch, AlertRuleSetting, AlertStatus,
  Area, AreaInput, AreaPatch,
  Camera, CameraInput, CameraPatch, CameraStatus, CameraZone,
  CameraZoneInput, CameraZonePatch, EdgeDevice, OccupancyEvent,
  OccupancySource, OccupancyState, TenantAlert, TenantAlertInput,
  TenantAlertPatch,
  CashMovement, CashMovementKind, CashSession, ClientOperation,
  DashboardRange,
  CashSummary, Category, CategoryInput, CategoryPatch, DiningTable,
  FiscalDocument, FiscalDocumentInput, FiscalDocumentPatch,
  GoogleLoginTicket, IntegrationInput, IntegrationType, ItemStatus,
  KdsItemView, MemberInvite,
  MemberView, Membership, Order, OrderDetailView, OrderItem, OrderItemInput,
  PasswordReset, PlatformRole, RetentionPruneResult, UserTotp,
  OrderParticipant, OrderStatus, OrderType, OrderView, ParticipantMode,
  Payment, PaymentInput, TableSessionView,
  PaymentIntent, PaymentIntentInput, PaymentMethod, PrintJob,
  PrintJobInput, PrintJobStatus, Product, ProductFilters, ProductInput,
  ProductPatch, RefreshTokenRecord, Role, Station, Store, TableFilters,
  TableInput, TablePatch, TableStatus, Tenant, TenantIntegration,
  TenantSettings, TenantSettingsPatch, User, UserPreferences,
  UserPreferencesPatch,
  Courier, CourierInput, CourierPatch, CreateDeliveryOrderInput,
  Customer, DeliveryChannel, DeliveryChannelInput,
  DeliveryChannelPatch, DeliveryChannelType, DeliveryOrder,
  DeliveryOrderView, DeliveryStatus, FinancialEntry,
  FinancialEntryFilters, FinancialEntryInput, FinancialEntryPatch,
  Ingredient, IngredientInput, IngredientPatch, RecipeItemView,
  StockMovement, StockMovementType,
  ModifierGroup, ModifierGroupInput, ModifierGroupPatch,
  ModifierOption, ModifierOptionInput, ModifierOptionPatch,
  ComboDefinition, ComboDefinitionInput, OptionRecipeItemView,
  OrderItemComponent, OrderItemModifier,
  InvoiceInput, InvoicePatch, Plan, PlanInput, PlanPatch,
  PlatformAuditEntry, PlatformAuditFilters, Subscription,
  SubscriptionInput, SubscriptionInvoice, SubscriptionPatch,
  TenantNote,
  GuestNotification, GuestNotificationInput, GuestNotificationKind,
  Reservation, ReservationFilters, ReservationInput, ReservationPatch,
  ReservationSettings, ReservationSettingsPatch,
  WaitlistEntry, WaitlistEntryInput, WaitlistEntryPatch, WaitlistStatus,
  BenefitQuote, CloseOrderInput, Coupon, CouponInput, CouponPatch,
  LoyaltyAccount, LoyaltyMovement, LoyaltyOrderSummary,
  LoyaltySettings, LoyaltySettingsPatch, OrderBenefitsInput,
  AdjustmentInput, CouponRedemption, OrderAdjustment, ReportRawData,
} from "./store.js";

type Row = Record<string, any>;
const toUser = (r: Row): User => ({
  id: r.id, email: r.email, name: r.name,
  passwordHash: r.password_hash,
  platformRole: r.platform_role ?? "none",
  googleSub: r.google_sub ?? null,
  emailVerifiedAt: r.email_verified_at
    ? new Date(r.email_verified_at) : null,
  createdAt: r.created_at,
});
const toGoogleTicket = (r: Row): GoogleLoginTicket => ({
  id: r.id, tokenHash: r.token_hash, kind: r.kind,
  userId: r.user_id ?? null, googleSub: r.google_sub,
  email: r.email, name: r.name, app: r.app,
  expiresAt: new Date(r.expires_at),
  usedAt: r.used_at ? new Date(r.used_at) : null,
  createdAt: r.created_at,
});
const asDate = (value: unknown): Date | null =>
  value === null || value === undefined ? null
    : value instanceof Date ? value : new Date(value as string);
const toClientOperation = (r: Row): ClientOperation => ({
  id: r.id, tenantId: r.tenant_id, userId: r.user_id ?? null,
  clientOperationId: r.client_operation_id, kind: r.kind,
  payloadHash: r.payload_hash, status: r.status,
  result: r.result ?? null, error: r.error ?? null,
  clientCreatedAt: asDate(r.client_created_at),
  createdAt: asDate(r.created_at)!, completedAt: asDate(r.completed_at),
});
const toTenant = (r: Row): Tenant => ({
  id: r.id, name: r.name, slug: r.slug,
  status: r.status ?? "active", plan: r.plan ?? "trial",
  trialEndsAt: asDate(r.trial_ends_at),
  createdAt: asDate(r.created_at)!,
  updatedAt: asDate(r.updated_at ?? r.created_at)!,
});
const toMemberInvite = (r: Row): MemberInvite => ({
  id: r.id, tenantId: r.tenant_id, email: r.email, role: r.role,
  tokenHash: r.token_hash, expiresAt: r.expires_at,
  usedAt: r.used_at, revokedAt: r.revoked_at,
  createdBy: r.created_by, createdAt: r.created_at,
});
const toPasswordReset = (r: Row): PasswordReset => ({
  id: r.id, userId: r.user_id, tokenHash: r.token_hash,
  expiresAt: r.expires_at, usedAt: r.used_at, createdAt: r.created_at,
});
const toUserTotp = (r: Row): UserTotp => ({
  userId: r.user_id, secretEncrypted: r.secret_encrypted,
  enabledAt: asDate(r.enabled_at),
  lastUsedStep: r.last_used_step === null || r.last_used_step === undefined
    ? null : Number(r.last_used_step),
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toMembership = (r: Row): Membership => ({
  tenantId: r.tenant_id, userId: r.user_id, role: r.role,
  pinHash: r.pin_hash ?? null, pinLookup: r.pin_lookup ?? null,
  pinFailedAttempts: r.pin_failed_attempts ?? 0,
  pinLockedUntil: asDate(r.pin_locked_until),
  createdAt: r.created_at,
});
const toRefresh = (r: Row): RefreshTokenRecord => ({
  id: r.id, userId: r.user_id, tokenHash: r.token_hash,
  expiresAt: r.expires_at, revokedAt: r.revoked_at,
  replacedById: r.replaced_by_id, createdAt: r.created_at,
});

const toCategory = (r: Row): Category => ({
  id: r.id, tenantId: r.tenant_id, name: r.name,
  sortOrder: r.sort_order, active: r.active,
  ncm: r.ncm ?? null, cfop: r.cfop ?? null, csosn: r.csosn ?? null,
  productCount: r.product_count ?? 0,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toProduct = (r: Row): Product => ({
  id: r.id, tenantId: r.tenant_id, categoryId: r.category_id,
  name: r.name, description: r.description, priceCents: r.price_cents,
  station: r.station, active: r.active,
  imageUrl: r.image_url ?? null,
  ncm: r.ncm ?? null, cfop: r.cfop ?? null, csosn: r.csosn ?? null,
  kind: r.kind ?? "standard",
  pizzaPricingMode: r.pizza_pricing_mode ?? null,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toModifierOption = (r: Row): ModifierOption => ({
  id: r.id, tenantId: r.tenant_id, groupId: r.group_id, name: r.name,
  priceCents: r.price_cents, sortOrder: r.sort_order, active: r.active,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toOrderItemModifier = (r: Row): OrderItemModifier => ({
  id: r.id, optionId: r.option_id ?? null, groupId: r.group_id ?? null,
  groupName: r.group_name, optionName: r.option_name,
  priceCents: r.price_cents, quantity: r.quantity,
});
const toOrderItemComponent = (r: Row): OrderItemComponent => ({
  id: r.id, kind: r.kind, slotId: r.slot_id ?? null,
  slotName: r.slot_name ?? null, productId: r.product_id ?? null,
  productName: r.product_name, quantity: r.quantity,
  unitPriceCents: r.unit_price_cents,
  extraPriceCents: r.extra_price_cents, note: r.note ?? "",
});
const toArea = (r: Row): Area => ({
  id: r.id, tenantId: r.tenant_id, name: r.name,
  sortOrder: r.sort_order, tableCount: r.table_count ?? 0,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toTable = (r: Row): DiningTable => ({
  id: r.id, tenantId: r.tenant_id, areaId: r.area_id, label: r.label,
  seats: r.seats, shape: r.shape, posX: r.pos_x, posY: r.pos_y,
  status: r.status, active: r.active, menuMode: r.menu_mode ?? null,
  qrTokenHash: r.qr_token_hash ?? null,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toOrder = (r: Row): Order => ({
  id: r.id, tenantId: r.tenant_id, type: r.type, status: r.status,
  tableId: r.table_id, parentOrderId: r.parent_order_id ?? null,
  participantName: r.participant_name ?? null,
  customerName: r.customer_name,
  customerPhone: r.customer_phone ?? null,
  loyaltyAccountId: r.loyalty_account_id ?? null,
  couponId: r.coupon_id ?? null,
  couponCode: r.coupon_code ?? null,
  couponDiscountCents: Number(r.coupon_discount_cents ?? 0),
  loyaltyPointsRedeemed: Number(r.loyalty_points_redeemed ?? 0),
  loyaltyDiscountCents: Number(r.loyalty_discount_cents ?? 0),
  loyaltyPointsEarned: Number(r.loyalty_points_earned ?? 0),
  waiterId: r.waiter_id, cashSessionId: r.cash_session_id,
  billRequestedAt: r.bill_requested_at,
  discountCents: r.discount_cents,
  discountPercent: r.discount_percent === null
    ? null : Number(r.discount_percent),
  serviceFeePercent: Number(r.service_fee_percent),
  serviceFeeCents: r.service_fee_cents,
  subtotalCents: r.subtotal_cents, totalCents: r.total_cents,
  splitCount: r.split_count, changeCents: r.change_cents,
  cancelReason: r.cancel_reason, openedAt: r.opened_at,
  closedAt: r.closed_at, cancelledAt: r.cancelled_at,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toOrderItem = (
  r: Row,
  modifiers: OrderItemModifier[] = [],
  components: OrderItemComponent[] = [],
): OrderItem => ({
  id: r.id, tenantId: r.tenant_id, orderId: r.order_id,
  productId: r.product_id, productName: r.product_name,
  unitPriceCents: r.unit_price_cents,
  basePriceCents: r.base_price_cents ?? r.unit_price_cents,
  quantity: r.quantity, note: r.note, modifiers, components,
  station: r.station, status: r.status, source: r.source,
  authorName: r.author_name ?? null,
  authorParticipantId: r.author_participant_id ?? null,
  ncm: r.ncm ?? null, cfop: r.cfop ?? null, csosn: r.csosn ?? null,
  createdAt: r.created_at, startedAt: r.started_at, readyAt: r.ready_at,
  deliveredAt: r.delivered_at, cancelledAt: r.cancelled_at,
  updatedAt: r.updated_at,
});
const toPayment = (r: Row): Payment => ({
  id: r.id, tenantId: r.tenant_id, orderId: r.order_id, method: r.method,
  amountCents: r.amount_cents, provider: r.provider ?? null,
  externalId: r.external_id ?? null, nsu: r.nsu ?? null,
  authCode: r.auth_code ?? null,
  paymentIntentId: r.payment_intent_id ?? null,
  reversedAt: r.reversed_at ?? null, createdAt: r.created_at,
});
const toIntegration = (r: Row): TenantIntegration => ({
  id: r.id, tenantId: r.tenant_id, type: r.type, provider: r.provider,
  enabled: r.enabled, config: r.config ?? {}, secretRef: r.secret_ref,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toPaymentIntent = (r: Row): PaymentIntent => ({
  id: r.id, tenantId: r.tenant_id, orderId: r.order_id, method: r.method,
  amountCents: r.amount_cents, status: r.status, provider: r.provider,
  externalId: r.external_id, txid: r.txid, payload: r.payload,
  expiresAt: r.expires_at, paidAt: r.paid_at,
  refundedAt: r.refunded_at, nsu: r.nsu, authCode: r.auth_code,
  failureReason: r.failure_reason,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toFiscalDocument = (r: Row): FiscalDocument => ({
  id: r.id, tenantId: r.tenant_id, orderId: r.order_id, type: r.type,
  status: r.status, accessKey: r.access_key, protocol: r.protocol,
  xmlRef: r.xml_ref, reason: r.reason, totalCents: r.total_cents,
  items: r.items ?? [], danfeText: r.danfe_text,
  issuedAt: r.issued_at, cancelledAt: r.cancelled_at,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toPrintJob = (r: Row): PrintJob => ({
  id: r.id, tenantId: r.tenant_id, orderId: r.order_id, kind: r.kind,
  destination: r.destination, status: r.status,
  contentText: r.content_text, contentBase64: r.content_base64,
  printedAt: r.printed_at, createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toCashSession = (r: Row): CashSession => ({
  id: r.id, tenantId: r.tenant_id, status: r.status,
  openingFloatCents: r.opening_float_cents, countedCents: r.counted_cents,
  openedBy: r.opened_by, closedBy: r.closed_by, openedAt: r.opened_at,
  closedAt: r.closed_at, createdAt: r.created_at, updatedAt: r.updated_at,
});
const toTenantSettings = (r: Row): TenantSettings => ({
  tenantId: r.tenant_id, displayName: r.display_name,
  logoUrl: r.logo_url, accentColor: r.accent_color,
  defaultTheme: r.default_theme, density: r.density,
  // numeric volta como string do pg; contrato é número (ex.: 10.5).
  serviceFeePercent: Number(r.service_fee_percent),
  qrMessage: r.qr_message, showServiceFee: r.show_service_fee,
  suggestedTipPercent: r.suggested_tip_percent,
  menuMode: r.menu_mode ?? "collective",
  pinAutoLockMinutes: r.pin_auto_lock_minutes ?? 5,
  pizzaPricingMode: r.pizza_pricing_mode ?? "highest",
  discountReasonThresholdPercent:
    r.discount_reason_threshold_percent === null ||
    r.discount_reason_threshold_percent === undefined
      ? 10 : Number(r.discount_reason_threshold_percent),
  discountReasonThresholdCents:
    r.discount_reason_threshold_cents === null ||
    r.discount_reason_threshold_cents === undefined
      ? null : Number(r.discount_reason_threshold_cents),
  updatedAt: r.updated_at,
});
const toOrderAdjustment = (r: Row): OrderAdjustment => ({
  id: r.id, tenantId: r.tenant_id, orderId: r.order_id,
  itemId: r.item_id ?? null, kind: r.kind,
  reasonCode: r.reason_code ?? null, reasonText: r.reason_text ?? null,
  amountCents: Number(r.amount_cents),
  authorUserId: r.author_user_id ?? null,
  authorRole: r.author_role ?? null,
  createdAt: asDate(r.created_at)!,
});
const toCouponRedemption = (r: Row): CouponRedemption => ({
  id: r.id, tenantId: r.tenant_id, couponId: r.coupon_id,
  orderId: r.order_id, loyaltyAccountId: r.loyalty_account_id ?? null,
  phone: r.phone ?? null, channel: r.channel,
  discountCents: Number(r.discount_cents), status: r.status,
  createdBy: r.created_by ?? null,
  createdAt: asDate(r.created_at)!, reversedAt: asDate(r.reversed_at),
});
const toParticipant = (r: Row): OrderParticipant => ({
  id: r.id, tenantId: r.tenant_id, tableId: r.table_id,
  rootOrderId: r.root_order_id, orderId: r.order_id, mode: r.mode,
  name: r.name, tokenHash: r.token_hash,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toUserPreferences = (r: Row): UserPreferences => ({
  userId: r.user_id, theme: r.theme, density: r.density,
  sidebarCollapsed: r.sidebar_collapsed, updatedAt: r.updated_at,
});
const toCashMovement = (r: Row): CashMovement => ({
  id: r.id, tenantId: r.tenant_id, sessionId: r.session_id, kind: r.kind,
  amountCents: r.amount_cents, note: r.note, createdBy: r.created_by,
  createdAt: r.created_at,
});
const toCamera = (r: Row): Camera => ({
  id: r.id, tenantId: r.tenant_id, name: r.name, areaId: r.area_id,
  rtspHost: r.rtsp_host, rtspPath: r.rtsp_path, secretRef: r.secret_ref,
  status: r.status, lastHeartbeatAt: r.last_heartbeat_at,
  statusChangedAt: r.status_changed_at,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toCameraZone = (r: Row): CameraZone => ({
  id: r.id, tenantId: r.tenant_id, cameraId: r.camera_id,
  tableId: r.table_id, polygon: r.polygon ?? [],
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toEdgeDevice = (r: Row): EdgeDevice => ({
  id: r.id, tenantId: r.tenant_id, name: r.name,
  tokenHash: r.token_hash, lastSeenAt: r.last_seen_at,
  version: r.version, createdAt: r.created_at, revokedAt: r.revoked_at,
});
const toAlertRule = (r: Row): AlertRuleSetting => ({
  type: r.type, enabled: r.enabled,
  thresholdMinutes: Number(r.threshold_minutes), severity: r.severity,
});
const toOccupancyEvent = (r: Row): OccupancyEvent => ({
  id: r.id, tenantId: r.tenant_id, tableId: r.table_id,
  zoneId: r.zone_id, cameraId: r.camera_id, people: r.people,
  confidence: Number(r.confidence), source: r.source,
  createdAt: r.created_at,
  seq: r.seq === undefined ? undefined : Number(r.seq),
});
const toTenantAlert = (r: Row): TenantAlert => ({
  id: r.id, tenantId: r.tenant_id, type: r.type,
  tableId: r.table_id, cameraId: r.camera_id,
  ingredientId: r.ingredient_id ?? null, status: r.status,
  severity: r.severity, message: r.message,
  createdAt: r.created_at, updatedAt: r.updated_at,
  resolvedAt: r.resolved_at, acknowledgedBy: r.acknowledged_by,
  acknowledgedAt: r.acknowledged_at, silencedUntil: r.silenced_until,
});


const toDeliveryChannel = (r: Row): DeliveryChannel => ({
  id: r.id, tenantId: r.tenant_id, type: r.type, enabled: r.enabled,
  config: r.config ?? {}, secretRef: r.secret_ref,
  publicTokenHash: r.public_token_hash ?? null,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toCustomer = (r: Row): Customer => ({
  id: r.id, tenantId: r.tenant_id, name: r.name, phone: r.phone,
  address: r.address ?? {},
  ordersCount: r.orders_count ?? 0,
  totalSpentCents: Number(r.total_spent_cents ?? 0),
  lastOrderAt: r.last_order_at ?? null,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toCourier = (r: Row): Courier => ({
  id: r.id, tenantId: r.tenant_id, name: r.name, phone: r.phone,
  active: r.active, createdAt: r.created_at, updatedAt: r.updated_at,
});
const toDeliveryOrder = (r: Row): DeliveryOrder => ({
  id: r.id, tenantId: r.tenant_id, orderId: r.order_id,
  channelId: r.channel_id, channelType: r.channel_type,
  externalId: r.external_id, customerId: r.customer_id,
  fulfillment: r.fulfillment, address: r.address ?? {},
  neighborhood: r.neighborhood,
  deliveryFeeCents: r.delivery_fee_cents,
  channelFeePercent: Number(r.channel_fee_percent),
  paymentChannel: r.payment_channel, paymentMethod: r.payment_method,
  status: r.status, courierId: r.courier_id,
  estimatedMinutes: r.estimated_minutes, code: r.code,
  trackingTokenHash: r.tracking_token_hash ?? null,
  sandbox: r.sandbox, note: r.note, cancelReason: r.cancel_reason,
  receivedAt: r.received_at, acceptedAt: r.accepted_at,
  preparingAt: r.preparing_at, readyAt: r.ready_at,
  dispatchedAt: r.dispatched_at, deliveredAt: r.delivered_at,
  cancelledAt: r.cancelled_at,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toIngredient = (r: Row): Ingredient => ({
  id: r.id, tenantId: r.tenant_id, name: r.name, unit: r.unit,
  // bigint/numeric voltam como string do pg; contrato é número.
  costMillicentsPerUnit: Number(r.cost_millicents_per_unit),
  stockQuantity: Number(r.stock_quantity),
  minStockQuantity: Number(r.min_stock_quantity),
  active: r.active, createdAt: r.created_at, updatedAt: r.updated_at,
});
const toRecipeItemView = (r: Row): RecipeItemView => ({
  tenantId: r.tenant_id, productId: r.product_id,
  ingredientId: r.ingredient_id, quantity: Number(r.quantity),
  ingredientName: r.ingredient_name, unit: r.ingredient_unit,
  costMillicentsPerUnit: Number(r.cost_millicents_per_unit),
  costMillicents: Math.round(
    Number(r.quantity) * Number(r.cost_millicents_per_unit)),
});
const toStockMovement = (r: Row): StockMovement => ({
  id: r.id, tenantId: r.tenant_id, ingredientId: r.ingredient_id,
  type: r.type, quantity: Number(r.quantity),
  unitCostMillicents: Number(r.unit_cost_millicents),
  totalCostCents: r.total_cost_cents, reason: r.reason,
  orderId: r.order_id, createdBy: r.created_by,
  createdAt: r.created_at,
});
/** date do pg pode vir string "YYYY-MM-DD" ou Date; normaliza. */
const toDateStr = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};
const toFinancialEntry = (r: Row): FinancialEntry => ({
  id: r.id, tenantId: r.tenant_id, type: r.type, category: r.category,
  description: r.description, amountCents: r.amount_cents,
  dueDate: toDateStr(r.due_date)!, paidAt: toDateStr(r.paid_at),
  paymentMethod: r.payment_method, origin: r.origin,
  orderId: r.order_id, createdBy: r.created_by,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

// ---- Painel do vendedor (0010): dinheiro/limites são integer,
// datas timestamptz (Date do driver), details jsonb já vem objeto.
const toPlan = (r: Row): Plan => ({
  id: r.id, name: r.name, slug: r.slug,
  priceCents: Number(r.price_cents),
  limits: {
    tables: r.max_tables === null ? null : Number(r.max_tables),
    users: r.max_users === null ? null : Number(r.max_users),
    tenantsPerOwner: r.max_tenants_per_owner === null
      ? null : Number(r.max_tenants_per_owner),
    cameras: r.max_cameras === null ? null : Number(r.max_cameras),
  },
  features: {
    delivery: r.feature_delivery, cameras: r.feature_cameras,
    estoque: r.feature_estoque, financeiro: r.feature_financeiro,
    qr: r.feature_qr,
  },
  graceDays: Number(r.grace_days), active: r.active,
  createdAt: asDate(r.created_at)!, updatedAt: asDate(r.updated_at)!,
});
const planColumns = (input: Partial<PlanInput>) => ({
  name: input.name, slug: input.slug, priceCents: input.priceCents,
  maxTables: input.limits?.tables, maxUsers: input.limits?.users,
  maxTenantsPerOwner: input.limits?.tenantsPerOwner,
  maxCameras: input.limits?.cameras,
  featureDelivery: input.features?.delivery,
  featureCameras: input.features?.cameras,
  featureEstoque: input.features?.estoque,
  featureFinanceiro: input.features?.financeiro,
  featureQr: input.features?.qr,
  graceDays: input.graceDays, active: input.active,
});
const PLAN_COLUMN_MAP: Record<string, string> = {
  name: "name", slug: "slug", priceCents: "price_cents",
  maxTables: "max_tables", maxUsers: "max_users",
  maxTenantsPerOwner: "max_tenants_per_owner",
  maxCameras: "max_cameras", featureDelivery: "feature_delivery",
  featureCameras: "feature_cameras", featureEstoque: "feature_estoque",
  featureFinanceiro: "feature_financeiro", featureQr: "feature_qr",
  graceDays: "grace_days", active: "active",
};
const toSubscription = (r: Row): Subscription => ({
  id: r.id, tenantId: r.tenant_id, planId: r.plan_id,
  status: r.status, billingCycle: r.billing_cycle,
  paymentMethod: r.payment_method ?? null,
  trialEndsAt: asDate(r.trial_ends_at),
  nextBillingAt: asDate(r.next_billing_at),
  currentPeriodStart: asDate(r.current_period_start),
  currentPeriodEnd: asDate(r.current_period_end),
  graceDays: Number(r.grace_days), startedAt: asDate(r.started_at)!,
  cancelledAt: asDate(r.cancelled_at),
  createdAt: asDate(r.created_at)!, updatedAt: asDate(r.updated_at)!,
});
const toInvoice = (r: Row): SubscriptionInvoice => ({
  id: r.id, tenantId: r.tenant_id, subscriptionId: r.subscription_id,
  amountCents: Number(r.amount_cents), status: r.status,
  method: r.method, provider: r.provider,
  externalId: r.external_id ?? null, description: r.description ?? "",
  paymentInstructions: r.payment_instructions ?? null,
  dueAt: asDate(r.due_at)!, paidAt: asDate(r.paid_at),
  createdAt: asDate(r.created_at)!, updatedAt: asDate(r.updated_at)!,
});
const toTenantNote = (r: Row): TenantNote => ({
  id: r.id, tenantId: r.tenant_id, authorId: r.author_id ?? null,
  authorName: r.author_name ?? null, body: r.body,
  createdAt: asDate(r.created_at)!,
});

const toReservationSettings = (r: Row): ReservationSettings => ({
  tenantId: r.tenant_id,
  reservationsEnabled: r.reservations_enabled,
  waitlistEnabled: r.waitlist_enabled,
  autoConfirm: r.auto_confirm,
  capacityPeople: Number(r.capacity_people),
  slotMinutes: Number(r.slot_minutes),
  opensAt: r.opens_at, closesAt: r.closes_at, timezone: r.timezone,
  minAdvanceMinutes: Number(r.min_advance_minutes),
  maxAdvanceDays: Number(r.max_advance_days),
  durationMinutes: Number(r.duration_minutes),
  toleranceMinutes: Number(r.tolerance_minutes),
  maxPartySize: Number(r.max_party_size),
  reminderMinutesBefore: Number(r.reminder_minutes_before),
  waitlistAvgTurnMinutes: Number(r.waitlist_avg_turn_minutes),
  publicTokenHash: r.public_token_hash ?? null,
  updatedAt: asDate(r.updated_at)!,
});
const toReservation = (r: Row): Reservation => ({
  id: r.id, tenantId: r.tenant_id,
  reservedAt: asDate(r.reserved_at)!,
  partySize: Number(r.party_size),
  customerName: r.customer_name, phone: r.phone, status: r.status,
  tableId: r.table_id ?? null, orderId: r.order_id ?? null,
  code: r.code, trackingTokenHash: r.tracking_token_hash ?? null,
  notes: r.notes ?? "", source: r.source,
  createdBy: r.created_by ?? null,
  confirmedAt: asDate(r.confirmed_at), seatedAt: asDate(r.seated_at),
  cancelledAt: asDate(r.cancelled_at), noShowAt: asDate(r.no_show_at),
  cancelReason: r.cancel_reason ?? null,
  createdAt: asDate(r.created_at)!, updatedAt: asDate(r.updated_at)!,
});
const toWaitlistEntry = (r: Row): WaitlistEntry => ({
  id: r.id, tenantId: r.tenant_id, customerName: r.customer_name,
  phone: r.phone ?? null, partySize: Number(r.party_size),
  status: r.status, source: r.source, code: r.code,
  trackingTokenHash: r.tracking_token_hash ?? null,
  tableId: r.table_id ?? null, orderId: r.order_id ?? null,
  notes: r.notes ?? "", createdBy: r.created_by ?? null,
  calledAt: asDate(r.called_at), seatedAt: asDate(r.seated_at),
  cancelledAt: asDate(r.cancelled_at),
  createdAt: asDate(r.created_at)!, updatedAt: asDate(r.updated_at)!,
});
const toGuestNotification = (r: Row): GuestNotification => ({
  id: r.id, tenantId: r.tenant_id,
  reservationId: r.reservation_id ?? null,
  waitlistEntryId: r.waitlist_entry_id ?? null,
  kind: r.kind, channel: r.channel, status: r.status,
  phone: r.phone ?? null, message: r.message,
  scheduledAt: asDate(r.scheduled_at),
  recordedAt: asDate(r.recorded_at),
  createdAt: asDate(r.created_at)!,
});

const toLoyaltySettings = (r: Row): LoyaltySettings => ({
  tenantId: r.tenant_id, enabled: r.enabled,
  pointsPerReal: Number(r.points_per_real),
  pointValueCents: Number(r.point_value_cents),
  minRedeemPoints: Number(r.min_redeem_points),
  pointsExpiryDays: r.points_expiry_days === null ||
      r.points_expiry_days === undefined
    ? null : Number(r.points_expiry_days),
  allowCombineCouponPoints: r.allow_combine_coupon_points,
  publicTokenHash: r.public_token_hash ?? null,
  updatedAt: asDate(r.updated_at)!,
});
const toLoyaltyAccount = (r: Row): LoyaltyAccount => ({
  id: r.id, tenantId: r.tenant_id, phone: r.phone,
  name: r.name ?? null,
  birthday: r.birthday_text
    ? String(r.birthday_text).slice(0, 10)
    : r.birthday
      ? (r.birthday instanceof Date
          ? r.birthday.toISOString().slice(0, 10)
          : String(r.birthday).slice(0, 10))
      : null,
  pointsBalance: Number(r.points_balance),
  totalSpentCents: Number(r.total_spent_cents),
  purchasesCount: Number(r.purchases_count),
  lastPurchaseAt: asDate(r.last_purchase_at),
  accessCodeHash: r.access_code_hash ?? null,
  createdAt: asDate(r.created_at)!, updatedAt: asDate(r.updated_at)!,
});
const toLoyaltyMovement = (r: Row): LoyaltyMovement => ({
  id: r.id, tenantId: r.tenant_id, accountId: r.account_id,
  orderId: r.order_id ?? null, type: r.type,
  points: Number(r.points), balanceAfter: Number(r.balance_after),
  remainingPoints: Number(r.remaining_points ?? 0),
  expiresAt: asDate(r.expires_at), reason: r.reason ?? null,
  createdBy: r.created_by ?? null,
  createdAt: asDate(r.created_at)!,
});
const toCoupon = (r: Row): Coupon => ({
  id: r.id, tenantId: r.tenant_id, code: r.code,
  description: r.description ?? "",
  discountType: r.discount_type,
  discountValue: Number(r.discount_value),
  minOrderCents: Number(r.min_order_cents),
  startsAt: asDate(r.starts_at), endsAt: asDate(r.ends_at),
  totalLimit: r.total_limit === null || r.total_limit === undefined
    ? null : Number(r.total_limit),
  perCustomerLimit: r.per_customer_limit === null ||
      r.per_customer_limit === undefined
    ? null : Number(r.per_customer_limit),
  firstPurchaseOnly: r.first_purchase_only,
  birthdayOnly: r.birthday_only,
  birthdayWindow: r.birthday_window,
  channels: r.channels ?? ["salao", "qr", "delivery"],
  restrictedPhone: r.restricted_phone ?? null,
  active: r.active, createdBy: r.created_by ?? null,
  createdAt: asDate(r.created_at)!, updatedAt: asDate(r.updated_at)!,
  redemptionCount: Number(r.redemption_count ?? 0),
});

function mapUniqueViolation(err: unknown): never {
  const e = err as { code?: string; constraint?: string };
  if (e.code === "23505") {
    if (e.constraint?.includes("categories"))
      throw conflict(DUPLICATE_CATEGORY_MSG);
    if (e.constraint?.includes("dining_areas"))
      throw conflict(DUPLICATE_AREA_MSG);
    if (e.constraint?.includes("dining_tables"))
      throw conflict(DUPLICATE_TABLE_MSG);
    if (e.constraint?.includes("delivery_channels"))
      throw conflict(DUPLICATE_CHANNEL_MSG);
    if (e.constraint?.includes("ingredients"))
      throw conflict(DUPLICATE_INGREDIENT_MSG);
    if (e.constraint?.includes("email")) throw conflict("E-mail já cadastrado");
    if (e.constraint?.includes("plans"))
      throw conflict(DUPLICATE_PLAN_MSG);
    if (e.constraint?.includes("reservations_active_phone"))
      throw conflict(RESERVATION_DUPLICATE_MSG);
    if (e.constraint?.includes("waitlist_active_phone"))
      throw conflict(WAITLIST_DUPLICATE_MSG);
    if (e.constraint?.includes("coupons"))
      throw conflict(DUPLICATE_COUPON_MSG);
    if (e.constraint?.includes("loyalty_accounts"))
      throw conflict(DUPLICATE_LOYALTY_ACCOUNT_MSG);
    if (e.constraint?.includes("slug"))
      throw conflict("Slug de estabelecimento já em uso");
    throw conflict("Registro já existe");
  }
  // FK composta (tenant_id, category_id/area_id): referência de outro
  // tenant ou inexistente. A rota já valida antes; isto é a rede de
  // segurança para corrida entre a validação e a escrita.
  if (e.code === "23503") {
    if (e.constraint?.includes("category"))
      throw notFound("Categoria não encontrada");
    if (e.constraint?.includes("area"))
      throw notFound("Área não encontrada");
    if (e.constraint?.includes("camera_zone") ||
        e.constraint?.includes("zone_id"))
      throw notFound("Zona não encontrada");
    if (e.constraint?.includes("camera"))
      throw notFound("Câmera não encontrada");
    if (e.constraint?.includes("dining_tables") ||
        e.constraint?.includes("table_id"))
      throw notFound("Mesa não encontrada");
    if (e.constraint?.includes("ingredient"))
      throw notFound("Insumo não encontrado");
    if (e.constraint?.includes("modifier_option") ||
        e.constraint?.includes("option_id"))
      throw notFound("Opção não encontrada");
    if (e.constraint?.includes("modifier_group") ||
        e.constraint?.includes("group_id"))
      throw notFound("Grupo de opções não encontrado");
    if (e.constraint?.includes("combo") ||
        e.constraint?.includes("component_product") ||
        e.constraint?.includes("slot_id"))
      throw notFound("Produto componente não encontrado");
    if (e.constraint?.includes("product"))
      throw notFound("Produto não encontrado");
    if (e.constraint?.includes("courier"))
      throw notFound("Entregador não encontrado");
    if (e.constraint?.includes("order_id"))
      throw notFound("Comanda não encontrada");
  }
  throw err;
}

/**
 * Monta o SET de um UPDATE parcial a partir de um mapa campo→coluna.
 * Chave undefined = não mexer (null é valor válido). Retorna null se o
 * patch não tiver nenhum campo (a rota já barra patch vazio com 400).
 */
function buildUpdate(
  patch: Record<string, unknown>,
  columns: Record<string, string>,
  startAt: number,
): { set: string; values: unknown[] } | null {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [field, column] of Object.entries(columns)) {
    if (patch[field] === undefined) continue;
    values.push(patch[field]);
    sets.push(`${column} = $${startAt + values.length - 1}`);
  }
  if (sets.length === 0) return null;
  return { set: sets.join(", "), values };
}

export class PgStore implements Store {
  private pool: pg.Pool;
  constructor(databaseUrl: string) {
    // Tipos que o pg devolve como string/Date e já causaram
    // divergência com o MemoryStore:
    // - date (1082): postgres-date cria Date à meia-noite LOCAL;
    //   em fuso a leste de UTC o toISOString volta um dia. O
    //   contrato é "YYYY-MM-DD": devolve a string crua.
    // - numeric (1700) e bigint (20): contrato é number em todo o
    //   domínio (percentuais, quantidades, contagens); os mappers
    //   já fazem Number(), isto é a rede de segurança.
    pg.types.setTypeParser(1082, (value: string) => value);
    pg.types.setTypeParser(1700, (value: string) => Number(value));
    pg.types.setTypeParser(20, (value: string) => Number(value));
    this.pool = new pg.Pool({ connectionString: databaseUrl });
  }
  async close() { await this.pool.end(); }

  async ping() {
    try {
      await this.pool.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  private async tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async createAccount(input: {
    tenantName: string; tenantSlug: string; email: string;
    name: string; passwordHash: string;
  }) {
    try {
      return await this.tx(async (c) => {
        const user = toUser((await c.query(
          `INSERT INTO users (email, name, password_hash)
           VALUES ($1,$2,$3) RETURNING *`,
          [input.email, input.name, input.passwordHash],
        )).rows[0]);
        const tenant = toTenant((await c.query(
          `INSERT INTO tenants (name, slug) VALUES ($1,$2) RETURNING *`,
          [input.tenantName, input.tenantSlug],
        )).rows[0]);
        const membership = toMembership((await c.query(
          `INSERT INTO memberships (tenant_id, user_id, role)
           VALUES ($1,$2,'owner') RETURNING *`,
          [tenant.id, user.id],
        )).rows[0]);
        // Assinatura trial do tenant novo (0010); plano seed da
        // migration. Sem linha de plano, ensureTenantSubscription
        // cria depois — cadastro nunca quebra por causa disso.
        await c.query(
          `INSERT INTO subscriptions
             (tenant_id, plan_id, status, trial_ends_at,
              current_period_start, current_period_end, grace_days)
           SELECT $1, id, 'trial', now() + ($2 || ' days')::interval,
                  now(), now() + ($2 || ' days')::interval, grace_days
           FROM plans WHERE slug = 'trial'`,
          [tenant.id, String(TRIAL_DAYS)],
        );
        return { user, tenant, membership };
      });
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async findUserByEmail(email: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE lower(email) = lower($1)", [email],
    );
    return rows[0] ? toUser(rows[0]) : null;
  }
  async findUserById(id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE id = $1", [id],
    );
    return rows[0] ? toUser(rows[0]) : null;
  }

  async findUserByGoogleSub(googleSub: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE google_sub = $1", [googleSub],
    );
    return rows[0] ? toUser(rows[0]) : null;
  }

  async createGoogleUser(input: {
    email: string; name: string; passwordHash: string;
    googleSub: string; emailVerifiedAt: Date;
  }) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO users
           (email, name, password_hash, google_sub, email_verified_at)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [input.email, input.name, input.passwordHash,
         input.googleSub, input.emailVerifiedAt],
      );
      return toUser(rows[0]);
    } catch (err) {
      const e = err as { code?: string };
      if (e.code === "23505")
        throw conflict("Conta já existe para este e-mail ou Google");
      throw err;
    }
  }

  async linkGoogleAccount(
    userId: string, googleSub: string, emailVerifiedAt: Date,
  ) {
    try {
      return await this.tx(async (c) => {
        const found = await c.query(
          "SELECT * FROM users WHERE id = $1 FOR UPDATE", [userId]);
        if (!found.rows[0]) return null;
        const current = toUser(found.rows[0]);
        if (current.googleSub && current.googleSub !== googleSub)
          throw conflict(
            "Esta conta já está vinculada a outra conta Google");
        const { rows } = await c.query(
          `UPDATE users
           SET google_sub = $2, email_verified_at = $3,
               updated_at = now()
           WHERE id = $1 RETURNING *`,
          [userId, googleSub, emailVerifiedAt],
        );
        return toUser(rows[0]);
      });
    } catch (err) {
      const e = err as { code?: string };
      if (e.code === "23505")
        throw conflict(
          "Esta conta Google já está vinculada a outro usuário");
      throw err;
    }
  }

  async createGoogleLoginTicket(input: {
    tokenHash: string; kind: GoogleLoginTicket["kind"];
    userId: string | null; googleSub: string; email: string;
    name: string; app: "web" | "admin"; expiresAt: Date;
  }) {
    const { rows } = await this.pool.query(
      `INSERT INTO google_login_tickets
         (token_hash, kind, user_id, google_sub, email, name, app,
          expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [input.tokenHash, input.kind, input.userId, input.googleSub,
       input.email, input.name, input.app, input.expiresAt],
    );
    return toGoogleTicket(rows[0]);
  }

  async peekGoogleLoginTicket(tokenHash: string, now: Date) {
    const { rows } = await this.pool.query(
      `SELECT * FROM google_login_tickets
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2`,
      [tokenHash, now],
    );
    return rows[0] ? toGoogleTicket(rows[0]) : null;
  }

  async consumeGoogleLoginTicket(id: string, now: Date) {
    // Claim atômico: só um exchange/complete consome o ticket.
    const { rowCount } = await this.pool.query(
      `UPDATE google_login_tickets SET used_at = $2
       WHERE id = $1 AND used_at IS NULL AND expires_at > $2`,
      [id, now],
    );
    return (rowCount ?? 0) > 0;
  }

  async listTenantsForUser(userId: string) {
    const { rows } = await this.pool.query(
      `SELECT t.*, m.role FROM memberships m
       JOIN tenants t ON t.id = m.tenant_id
       WHERE m.user_id = $1 ORDER BY t.name`,
      [userId],
    );
    return rows.map((r: Row) => ({ tenant: toTenant(r), role: r.role as Role }));
  }

  async createTenantForUser(userId: string, name: string, slug: string) {
    try {
      return await this.tx(async (c) => {
        const tenant = toTenant((await c.query(
          `INSERT INTO tenants (name, slug) VALUES ($1,$2) RETURNING *`,
          [name, slug],
        )).rows[0]);
        const membership = toMembership((await c.query(
          `INSERT INTO memberships (tenant_id, user_id, role)
           VALUES ($1,$2,'owner') RETURNING *`,
          [tenant.id, userId],
        )).rows[0]);
        // Assinatura trial do tenant novo (0010); plano seed da
        // migration. Sem linha de plano, ensureTenantSubscription
        // cria depois — cadastro nunca quebra por causa disso.
        await c.query(
          `INSERT INTO subscriptions
             (tenant_id, plan_id, status, trial_ends_at,
              current_period_start, current_period_end, grace_days)
           SELECT $1, id, 'trial', now() + ($2 || ' days')::interval,
                  now(), now() + ($2 || ' days')::interval, grace_days
           FROM plans WHERE slug = 'trial'`,
          [tenant.id, String(TRIAL_DAYS)],
        );
        return { tenant, membership };
      });
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async getMembership(tenantId: string, userId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM memberships WHERE tenant_id = $1 AND user_id = $2",
      [tenantId, userId],
    );
    return rows[0] ? toMembership(rows[0]) : null;
  }

  async listMembers(tenantId: string): Promise<MemberView[]> {
    const { rows } = await this.pool.query(
      `SELECT u.id, u.email, u.name, m.role, m.created_at,
              (m.pin_hash IS NOT NULL) AS has_pin
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = $1 ORDER BY u.name`,
      [tenantId],
    );
    return rows.map((r: Row) => ({
      user: { id: r.id, email: r.email, name: r.name },
      role: r.role, createdAt: r.created_at, hasPin: r.has_pin === true,
    }));
  }

  async addMemberByEmail(tenantId: string, email: string, role: Role) {
    const user = await this.findUserByEmail(email);
    if (!user) return null;
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO memberships (tenant_id, user_id, role)
         VALUES ($1,$2,$3) RETURNING *`,
        [tenantId, user.id, role],
      );
      return {
        user: { id: user.id, email: user.email, name: user.name },
        role, createdAt: rows[0].created_at, hasPin: false,
      };
    } catch (err) {
      const e = err as { code?: string };
      if (e.code === "23505")
        throw conflict("Usuário já é membro deste estabelecimento");
      throw err;
    }
  }

  async updateMemberRole(tenantId: string, userId: string, role: Role) {
    const { rowCount } = await this.pool.query(
      `UPDATE memberships SET role = $3, updated_at = now()
       WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, userId, role],
    );
    return (rowCount ?? 0) > 0;
  }

  async removeMember(tenantId: string, userId: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM memberships WHERE tenant_id = $1 AND user_id = $2",
      [tenantId, userId],
    );
    return (rowCount ?? 0) > 0;
  }

  async setMemberPin(
    tenantId: string, userId: string, pinHash: string, pinLookup: string,
  ) {
    try {
      const { rowCount } = await this.pool.query(
        `UPDATE memberships
         SET pin_hash = $3, pin_lookup = $4, pin_failed_attempts = 0,
             pin_locked_until = NULL, pin_updated_at = now(),
             updated_at = now()
         WHERE tenant_id = $1 AND user_id = $2`,
        [tenantId, userId, pinHash, pinLookup],
      );
      return (rowCount ?? 0) > 0 ? "ok" as const : "not_found" as const;
    } catch (err) {
      const e = err as { code?: string };
      if (e.code === "23505") return "duplicate" as const;
      throw err;
    }
  }

  async clearMemberPin(tenantId: string, userId: string) {
    const { rowCount } = await this.pool.query(
      `UPDATE memberships
       SET pin_hash = NULL, pin_lookup = NULL, pin_failed_attempts = 0,
           pin_locked_until = NULL, pin_updated_at = now(),
           updated_at = now()
       WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, userId],
    );
    return (rowCount ?? 0) > 0;
  }

  async findMemberByPinLookup(tenantId: string, pinLookup: string) {
    const { rows } = await this.pool.query(
      `SELECT m.*, u.email, u.name, u.password_hash, u.platform_role,
              u.google_sub, u.email_verified_at,
              u.created_at AS user_created_at
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = $1 AND m.pin_lookup = $2`,
      [tenantId, pinLookup],
    );
    if (!rows[0]) return null;
    const r = rows[0];
    return {
      user: {
        id: r.user_id, email: r.email, name: r.name,
        passwordHash: r.password_hash,
        platformRole: r.platform_role ?? "none",
        googleSub: r.google_sub ?? null,
        emailVerifiedAt: r.email_verified_at
          ? new Date(r.email_verified_at) : null,
        createdAt: r.user_created_at,
      },
      membership: toMembership(r),
    };
  }

  async registerPinAttempt(
    tenantId: string, userId: string, success: boolean,
    lockedUntil: Date | null,
  ) {
    if (success) {
      await this.pool.query(
        `UPDATE memberships
         SET pin_failed_attempts = 0, pin_locked_until = NULL
         WHERE tenant_id = $1 AND user_id = $2`,
        [tenantId, userId],
      );
    } else {
      await this.pool.query(
        `UPDATE memberships
         SET pin_failed_attempts = pin_failed_attempts + 1,
             pin_locked_until = $3
         WHERE tenant_id = $1 AND user_id = $2`,
        [tenantId, userId, lockedUntil],
      );
    }
  }

  async getTenantBySlug(slug: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM tenants WHERE slug = $1", [slug]);
    return rows[0] ? toTenant(rows[0]) : null;
  }

  async countOwners(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT count(*)::int AS n FROM memberships
       WHERE tenant_id = $1 AND role = 'owner'`,
      [tenantId],
    );
    return rows[0].n as number;
  }

  async createRefreshToken(userId: string, tokenHash: string, expiresAt: Date) {
    const { rows } = await this.pool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
       VALUES ($1,$2,$3) RETURNING *`,
      [userId, tokenHash, expiresAt],
    );
    return toRefresh(rows[0]);
  }

  async findRefreshTokenByHash(hash: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM refresh_tokens WHERE token_hash = $1", [hash],
    );
    return rows[0] ? toRefresh(rows[0]) : null;
  }

  async revokeRefreshToken(id: string, replacedById?: string) {
    const { rowCount } = await this.pool.query(
      `UPDATE refresh_tokens
       SET revoked_at = now(), replaced_by_id = $2
       WHERE id = $1 AND revoked_at IS NULL`,
      [id, replacedById ?? null],
    );
    return (rowCount ?? 0) > 0;
  }

  async revokeAllRefreshTokens(userId: string) {
    await this.pool.query(
      `UPDATE refresh_tokens SET revoked_at = now()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
  }

  // ---- Catálogo e salão (fase 2) ----
  // tenant_id em toda query; FKs compostas protegem cruzamento entre
  // tenants e os índices lower(...) da 0003 dão unicidade case-insensitive.

  async listCategories(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT c.*, count(p.id)::int AS product_count
       FROM categories c
       LEFT JOIN products p
         ON p.tenant_id = c.tenant_id AND p.category_id = c.id
       WHERE c.tenant_id = $1
       GROUP BY c.id
       ORDER BY c.sort_order, lower(c.name)`,
      [tenantId],
    );
    return rows.map(toCategory);
  }

  async getCategory(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      `SELECT c.*,
         (SELECT count(*)::int FROM products p
          WHERE p.tenant_id = c.tenant_id AND p.category_id = c.id)
           AS product_count
       FROM categories c WHERE c.tenant_id = $1 AND c.id = $2`,
      [tenantId, id],
    );
    return rows[0] ? toCategory(rows[0]) : null;
  }

  async createCategory(tenantId: string, input: CategoryInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO categories
           (tenant_id, name, sort_order, active, ncm, cfop, csosn)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [tenantId, input.name, input.sortOrder, input.active,
         input.ncm, input.cfop, input.csosn],
      );
      return toCategory(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async updateCategory(tenantId: string, id: string, patch: CategoryPatch) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { name: "name", sortOrder: "sort_order", active: "active",
        ncm: "ncm", cfop: "cfop", csosn: "csosn" }, 3,
    );
    if (!upd) return this.getCategory(tenantId, id);
    try {
      const { rows } = await this.pool.query(
        `UPDATE categories SET ${upd.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...upd.values],
      );
      if (!rows[0]) return null;
      return this.getCategory(tenantId, id);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async deleteCategory(tenantId: string, id: string) {
    // DELETE atômico só se não houver produtos (FK é SET NULL, então sem
    // o NOT EXISTS os produtos seriam silenciosamente descategorizados).
    const { rowCount } = await this.pool.query(
      `DELETE FROM categories c
       WHERE c.tenant_id = $1 AND c.id = $2
         AND NOT EXISTS (
           SELECT 1 FROM products p
           WHERE p.tenant_id = c.tenant_id AND p.category_id = c.id)`,
      [tenantId, id],
    );
    if ((rowCount ?? 0) > 0) return true;
    if (await this.getCategory(tenantId, id))
      throw conflict(CATEGORY_HAS_PRODUCTS_MSG);
    return false;
  }

  async listProducts(tenantId: string, filters: ProductFilters) {
    const where = ["tenant_id = $1"];
    const values: unknown[] = [tenantId];
    if (filters.categoryId !== undefined) {
      values.push(filters.categoryId);
      where.push(`category_id = $${values.length}`);
    }
    if (filters.active !== undefined) {
      values.push(filters.active);
      where.push(`active = $${values.length}`);
    }
    if (filters.q) {
      // Escapa curingas do LIKE para a busca ser literal.
      const escaped = filters.q.replace(/[\\%_]/g, "\\$&");
      values.push(`%${escaped}%`);
      where.push(
        `(name ILIKE $${values.length} OR description ILIKE $${values.length})`,
      );
    }
    const { rows } = await this.pool.query(
      `SELECT * FROM products WHERE ${where.join(" AND ")}
       ORDER BY lower(name)`,
      values,
    );
    return rows.map(toProduct);
  }

  async createProduct(tenantId: string, input: ProductInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO products
           (tenant_id, category_id, name, description, price_cents,
            station, active, image_url, ncm, cfop, csosn, kind,
            pizza_pricing_mode)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING *`,
        [tenantId, input.categoryId, input.name, input.description,
         input.priceCents, input.station, input.active, input.imageUrl,
         input.ncm, input.cfop, input.csosn, input.kind,
         input.pizzaPricingMode],
      );
      return toProduct(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async updateProduct(tenantId: string, id: string, patch: ProductPatch) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { categoryId: "category_id", name: "name",
        description: "description", priceCents: "price_cents",
        station: "station", active: "active", imageUrl: "image_url",
        ncm: "ncm", cfop: "cfop", csosn: "csosn", kind: "kind",
        pizzaPricingMode: "pizza_pricing_mode" }, 3,
    );
    if (!upd) {
      const { rows } = await this.pool.query(
        "SELECT * FROM products WHERE tenant_id = $1 AND id = $2",
        [tenantId, id],
      );
      return rows[0] ? toProduct(rows[0]) : null;
    }
    try {
      const { rows } = await this.pool.query(
        `UPDATE products SET ${upd.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...upd.values],
      );
      return rows[0] ? toProduct(rows[0]) : null;
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async deleteProduct(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM products WHERE tenant_id = $1 AND id = $2",
      [tenantId, id],
    );
    return (rowCount ?? 0) > 0;
  }

  // ---- Adicionais/opções/combos (0016) ----

  private async groupViews(
    q: pg.Pool | pg.PoolClient, tenantId: string, rows: Row[],
  ): Promise<ModifierGroup[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [options, products, categories] = await Promise.all([
      q.query(
        `SELECT * FROM modifier_options
         WHERE tenant_id = $1 AND group_id = ANY($2)
         ORDER BY sort_order, lower(name)`, [tenantId, ids]),
      q.query(
        `SELECT group_id, product_id FROM modifier_group_products
         WHERE tenant_id = $1 AND group_id = ANY($2)`,
        [tenantId, ids]),
      q.query(
        `SELECT group_id, category_id FROM modifier_group_categories
         WHERE tenant_id = $1 AND group_id = ANY($2)`,
        [tenantId, ids]),
    ]);
    return rows.map((r) => ({
      id: r.id, tenantId: r.tenant_id, name: r.name,
      required: r.required, minSelect: r.min_select,
      maxSelect: r.max_select ?? null, sortOrder: r.sort_order,
      active: r.active,
      productIds: (products.rows as Row[])
        .filter((x) => x.group_id === r.id).map((x) => x.product_id),
      categoryIds: (categories.rows as Row[])
        .filter((x) => x.group_id === r.id).map((x) => x.category_id),
      options: (options.rows as Row[])
        .filter((x) => x.group_id === r.id).map(toModifierOption),
      createdAt: r.created_at, updatedAt: r.updated_at,
    }));
  }
  async listModifierGroups(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM modifier_groups WHERE tenant_id = $1
       ORDER BY sort_order, lower(name)`, [tenantId]);
    return this.groupViews(this.pool, tenantId, rows);
  }
  async getModifierGroup(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM modifier_groups WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    const views = await this.groupViews(this.pool, tenantId, rows);
    return views[0] ?? null;
  }
  private async replaceGroupLinksTx(
    c: pg.PoolClient, tenantId: string, groupId: string,
    productIds: string[], categoryIds: string[],
  ) {
    await c.query(
      `DELETE FROM modifier_group_products
       WHERE tenant_id = $1 AND group_id = $2`, [tenantId, groupId]);
    await c.query(
      `DELETE FROM modifier_group_categories
       WHERE tenant_id = $1 AND group_id = $2`, [tenantId, groupId]);
    for (const productId of [...new Set(productIds)])
      await c.query(
        `INSERT INTO modifier_group_products
           (tenant_id, group_id, product_id) VALUES ($1,$2,$3)`,
        [tenantId, groupId, productId]);
    for (const categoryId of [...new Set(categoryIds)])
      await c.query(
        `INSERT INTO modifier_group_categories
           (tenant_id, group_id, category_id) VALUES ($1,$2,$3)`,
        [tenantId, groupId, categoryId]);
  }
  async createModifierGroup(tenantId: string, input: ModifierGroupInput) {
    try {
      return await this.tx(async (c) => {
        const { rows } = await c.query(
          `INSERT INTO modifier_groups
             (tenant_id, name, required, min_select, max_select,
              sort_order, active)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [tenantId, input.name, input.required, input.minSelect,
           input.maxSelect, input.sortOrder, input.active]);
        await this.replaceGroupLinksTx(
          c, tenantId, rows[0].id, input.productIds, input.categoryIds);
        return (await this.groupViews(c, tenantId, rows))[0]!;
      });
    } catch (err) { mapUniqueViolation(err); }
  }
  async updateModifierGroup(
    tenantId: string, id: string, patch: ModifierGroupPatch,
  ) {
    try {
      return await this.tx(async (c) => {
        const upd = buildUpdate(
          patch as Record<string, unknown>,
          { name: "name", required: "required",
            minSelect: "min_select", maxSelect: "max_select",
            sortOrder: "sort_order", active: "active" }, 3);
        let rows: Row[];
        if (upd) {
          rows = (await c.query(
            `UPDATE modifier_groups
             SET ${upd.set}, updated_at = now()
             WHERE tenant_id = $1 AND id = $2 RETURNING *`,
            [tenantId, id, ...upd.values])).rows;
        } else {
          rows = (await c.query(
            `SELECT * FROM modifier_groups
             WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
            [tenantId, id])).rows;
        }
        if (!rows[0]) return null;
        if (patch.productIds !== undefined ||
            patch.categoryIds !== undefined) {
          const current = (await this.groupViews(c, tenantId, rows))[0]!;
          await this.replaceGroupLinksTx(
            c, tenantId, id,
            patch.productIds ?? current.productIds,
            patch.categoryIds ?? current.categoryIds);
          await c.query(
            `UPDATE modifier_groups SET updated_at = now()
             WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
          rows = (await c.query(
            `SELECT * FROM modifier_groups
             WHERE tenant_id = $1 AND id = $2`, [tenantId, id])).rows;
        }
        return (await this.groupViews(c, tenantId, rows))[0]!;
      });
    } catch (err) { mapUniqueViolation(err); }
  }
  async deleteModifierGroup(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM modifier_groups WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return (rowCount ?? 0) > 0;
  }
  async createModifierOption(
    tenantId: string, groupId: string, input: ModifierOptionInput,
  ) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO modifier_options
           (tenant_id, group_id, name, price_cents, sort_order, active)
         SELECT $1, $2, $3, $4, $5, $6
         WHERE EXISTS (SELECT 1 FROM modifier_groups
                       WHERE tenant_id = $1 AND id = $2)
         RETURNING *`,
        [tenantId, groupId, input.name, input.priceCents,
         input.sortOrder, input.active]);
      return rows[0] ? toModifierOption(rows[0]) : null;
    } catch (err) { mapUniqueViolation(err); }
  }
  async updateModifierOption(
    tenantId: string, id: string, patch: ModifierOptionPatch,
  ) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { name: "name", priceCents: "price_cents",
        sortOrder: "sort_order", active: "active" }, 3);
    if (!upd) {
      const { rows } = await this.pool.query(
        "SELECT * FROM modifier_options WHERE tenant_id = $1 AND id = $2",
        [tenantId, id]);
      return rows[0] ? toModifierOption(rows[0]) : null;
    }
    const { rows } = await this.pool.query(
      `UPDATE modifier_options SET ${upd.set}, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [tenantId, id, ...upd.values]);
    return rows[0] ? toModifierOption(rows[0]) : null;
  }
  async deleteModifierOption(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM modifier_options WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return (rowCount ?? 0) > 0;
  }

  private async comboDefinitions(
    q: pg.Pool | pg.PoolClient, tenantId: string,
    productIds: string[],
  ): Promise<ComboDefinition[]> {
    if (productIds.length === 0) return [];
    const components = await q.query(
      `SELECT cc.*, p.name AS component_name
       FROM combo_components cc
       JOIN products p
         ON p.tenant_id = cc.tenant_id AND p.id = cc.component_product_id
       WHERE cc.tenant_id = $1 AND cc.combo_product_id = ANY($2)
       ORDER BY cc.sort_order, cc.id`, [tenantId, productIds]);
    const slots = await q.query(
      `SELECT * FROM combo_slots
       WHERE tenant_id = $1 AND combo_product_id = ANY($2)
       ORDER BY sort_order, id`, [tenantId, productIds]);
    const slotIds = (slots.rows as Row[]).map((r) => r.id);
    const slotOptions = slotIds.length === 0 ? { rows: [] as Row[] }
      : await q.query(
        `SELECT so.*, p.name AS component_name
         FROM combo_slot_options so
         JOIN products p
           ON p.tenant_id = so.tenant_id
          AND p.id = so.component_product_id
         WHERE so.tenant_id = $1 AND so.slot_id = ANY($2)
         ORDER BY so.sort_order, so.id`, [tenantId, slotIds]);
    return productIds.map((productId) => ({
      productId,
      components: (components.rows as Row[])
        .filter((r) => r.combo_product_id === productId)
        .map((r) => ({
          id: r.id, tenantId: r.tenant_id,
          comboProductId: r.combo_product_id,
          componentProductId: r.component_product_id,
          componentName: r.component_name,
          quantity: r.quantity, sortOrder: r.sort_order,
        })),
      slots: (slots.rows as Row[])
        .filter((r) => r.combo_product_id === productId)
        .map((r) => ({
          id: r.id, tenantId: r.tenant_id,
          comboProductId: r.combo_product_id, name: r.name,
          required: r.required, minSelect: r.min_select,
          maxSelect: r.max_select ?? null, sortOrder: r.sort_order,
          options: (slotOptions.rows as Row[])
            .filter((o) => o.slot_id === r.id)
            .map((o) => ({
              id: o.id, tenantId: o.tenant_id, slotId: o.slot_id,
              componentProductId: o.component_product_id,
              componentName: o.component_name,
              quantity: o.quantity,
              extraPriceCents: o.extra_price_cents,
              sortOrder: o.sort_order,
            })),
        })),
    }));
  }
  async listComboDefinitions(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT DISTINCT combo_product_id AS id FROM (
         SELECT combo_product_id FROM combo_components
          WHERE tenant_id = $1
         UNION
         SELECT combo_product_id FROM combo_slots
          WHERE tenant_id = $1) t`, [tenantId]);
    return this.comboDefinitions(
      this.pool, tenantId, (rows as Row[]).map((r) => r.id));
  }
  async getComboDefinition(tenantId: string, productId: string) {
    const product = await this.getProduct(tenantId, productId);
    if (!product) return null;
    const defs = await this.comboDefinitions(
      this.pool, tenantId, [productId]);
    return defs[0]!;
  }
  async replaceComboDefinition(
    tenantId: string, productId: string, input: ComboDefinitionInput,
  ) {
    try {
      return await this.tx(async (c) => {
        const product = await c.query(
          `SELECT id FROM products
           WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [tenantId, productId]);
        if (!product.rows[0]) return null;
        const componentIds = [
          ...input.components.map((x) => x.componentProductId),
          ...input.slots.flatMap((sl) =>
            sl.options.map((o) => o.componentProductId)),
        ];
        for (const cid of componentIds) {
          if (cid === productId)
            throw badRequest("Combo não pode conter ele mesmo");
          const found = await c.query(
            "SELECT id FROM products WHERE tenant_id = $1 AND id = $2",
            [tenantId, cid]);
          if (!found.rows[0])
            throw notFound("Produto componente não encontrado");
        }
        await c.query(
          `DELETE FROM combo_components
           WHERE tenant_id = $1 AND combo_product_id = $2`,
          [tenantId, productId]);
        await c.query(
          `DELETE FROM combo_slots
           WHERE tenant_id = $1 AND combo_product_id = $2`,
          [tenantId, productId]);
        for (const [index, comp] of input.components.entries())
          await c.query(
            `INSERT INTO combo_components
               (tenant_id, combo_product_id, component_product_id,
                quantity, sort_order)
             VALUES ($1,$2,$3,$4,$5)`,
            [tenantId, productId, comp.componentProductId,
             comp.quantity, index]);
        for (const [slotIndex, slot] of input.slots.entries()) {
          const { rows } = await c.query(
            `INSERT INTO combo_slots
               (tenant_id, combo_product_id, name, required,
                min_select, max_select, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [tenantId, productId, slot.name, slot.required,
             slot.minSelect, slot.maxSelect, slotIndex]);
          for (const [index, option] of slot.options.entries())
            await c.query(
              `INSERT INTO combo_slot_options
                 (tenant_id, slot_id, component_product_id, quantity,
                  extra_price_cents, sort_order)
               VALUES ($1,$2,$3,$4,$5,$6)`,
              [tenantId, rows[0].id, option.componentProductId,
               option.quantity, option.extraPriceCents, index]);
        }
        const defs = await this.comboDefinitions(
          c, tenantId, [productId]);
        return defs[0]!;
      });
    } catch (err) { mapUniqueViolation(err); }
  }

  async listAreas(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT a.*, count(t.id)::int AS table_count
       FROM dining_areas a
       LEFT JOIN dining_tables t
         ON t.tenant_id = a.tenant_id AND t.area_id = a.id
       WHERE a.tenant_id = $1
       GROUP BY a.id
       ORDER BY a.sort_order, lower(a.name)`,
      [tenantId],
    );
    return rows.map(toArea);
  }

  async getArea(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      `SELECT a.*,
         (SELECT count(*)::int FROM dining_tables t
          WHERE t.tenant_id = a.tenant_id AND t.area_id = a.id)
           AS table_count
       FROM dining_areas a WHERE a.tenant_id = $1 AND a.id = $2`,
      [tenantId, id],
    );
    return rows[0] ? toArea(rows[0]) : null;
  }

  async createArea(tenantId: string, input: AreaInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO dining_areas (tenant_id, name, sort_order)
         VALUES ($1,$2,$3) RETURNING *`,
        [tenantId, input.name, input.sortOrder],
      );
      return toArea(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async updateArea(tenantId: string, id: string, patch: AreaPatch) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { name: "name", sortOrder: "sort_order" }, 3,
    );
    if (!upd) return this.getArea(tenantId, id);
    try {
      const { rows } = await this.pool.query(
        `UPDATE dining_areas SET ${upd.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...upd.values],
      );
      if (!rows[0]) return null;
      return this.getArea(tenantId, id);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async deleteArea(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      `DELETE FROM dining_areas a
       WHERE a.tenant_id = $1 AND a.id = $2
         AND NOT EXISTS (
           SELECT 1 FROM dining_tables t
           WHERE t.tenant_id = a.tenant_id AND t.area_id = a.id)`,
      [tenantId, id],
    );
    if ((rowCount ?? 0) > 0) return true;
    if (await this.getArea(tenantId, id))
      throw conflict(AREA_HAS_TABLES_MSG);
    return false;
  }

  async listTables(tenantId: string, filters: TableFilters) {
    const where = ["tenant_id = $1"];
    const values: unknown[] = [tenantId];
    if (filters.areaId !== undefined) {
      values.push(filters.areaId);
      where.push(`area_id = $${values.length}`);
    }
    const { rows } = await this.pool.query(
      `SELECT * FROM dining_tables WHERE ${where.join(" AND ")}
       ORDER BY lower(label)`,
      values,
    );
    return rows.map(toTable);
  }

  async createTable(tenantId: string, input: TableInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO dining_tables
           (tenant_id, area_id, label, seats, shape, pos_x, pos_y,
            status, active, menu_mode)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [tenantId, input.areaId, input.label, input.seats, input.shape,
         input.posX, input.posY, input.status, input.active,
         input.menuMode],
      );
      return toTable(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async updateTable(tenantId: string, id: string, patch: TablePatch) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { areaId: "area_id", label: "label", seats: "seats",
        shape: "shape", posX: "pos_x", posY: "pos_y",
        status: "status", active: "active", menuMode: "menu_mode" }, 3,
    );
    if (!upd) {
      const { rows } = await this.pool.query(
        "SELECT * FROM dining_tables WHERE tenant_id = $1 AND id = $2",
        [tenantId, id],
      );
      return rows[0] ? toTable(rows[0]) : null;
    }
    try {
      const { rows } = await this.pool.query(
        `UPDATE dining_tables SET ${upd.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...upd.values],
      );
      return rows[0] ? toTable(rows[0]) : null;
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async deleteTable(tenantId: string, id: string) {
    // Mesa com comanda (mesmo fechada): o SET NULL da FK violaria
    // o CHECK (type='table' => table_id NOT NULL) e viraria 500.
    // DELETE atômico só sem comandas; com comandas, 409 amigável
    // (mesmo comportamento do MemoryStore).
    const { rowCount } = await this.pool.query(
      `DELETE FROM dining_tables t
       WHERE t.tenant_id = $1 AND t.id = $2
         AND NOT EXISTS (
           SELECT 1 FROM orders o
           WHERE o.tenant_id = t.tenant_id AND o.table_id = t.id)`,
      [tenantId, id],
    );
    if ((rowCount ?? 0) > 0) return true;
    if (await this.getTable(tenantId, id))
      throw conflict(TABLE_HAS_ORDERS_MSG);
    return false;
  }

  // ---- Pedidos/PDV/KDS/caixa (fase 3) ----
  // tenant_id em toda query; operações compostas em transação com
  // SELECT ... FOR UPDATE na comanda/mesa/sessão para serializar
  // corridas (dois garçons, QR + garçom, fechamento simultâneo).

  async getTenant(tenantId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM tenants WHERE id = $1", [tenantId]);
    return rows[0] ? toTenant(rows[0]) : null;
  }
  async getProduct(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM products WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toProduct(rows[0]) : null;
  }
  async getTable(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM dining_tables WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toTable(rows[0]) : null;
  }
  async setTableStatus(tenantId: string, id: string, status: TableStatus) {
    const { rows } = await this.pool.query(
      `UPDATE dining_tables SET status = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [tenantId, id, status]);
    return rows[0] ? toTable(rows[0]) : null;
  }

  private orderViewFromRow(r: Row): OrderView {
    return {
      order: toOrder(r),
      tableLabel: r.table_label ?? null,
      itemCount: Number(r.item_count ?? 0),
      itemsSubtotalCents: Number(r.items_subtotal_cents ?? 0),
    };
  }
  private static ORDER_VIEW_SQL = `
    SELECT o.*, t.label AS table_label,
      COALESCE(sum(i.quantity) FILTER (WHERE i.status <> 'cancelled'), 0)::bigint
        AS item_count,
      COALESCE(sum(i.quantity * i.unit_price_cents)
        FILTER (WHERE i.status <> 'cancelled'), 0)::bigint
        AS items_subtotal_cents
    FROM orders o
    LEFT JOIN dining_tables t
      ON t.tenant_id = o.tenant_id AND t.id = o.table_id
    LEFT JOIN order_items i
      ON i.tenant_id = o.tenant_id AND i.order_id = o.id`;
  /** Anexa snapshots (adicionais/componentes) às linhas de item. */
  private async itemsWithSnapshots(
    q: pg.Pool | pg.PoolClient, tenantId: string, rows: Row[],
  ): Promise<OrderItem[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    // Sequencial: q pode ser um client de transação (pg não aceita
    // queries concorrentes no mesmo client).
    const modifiers = await q.query(
      `SELECT * FROM order_item_modifiers
       WHERE tenant_id = $1 AND order_item_id = ANY($2)
       ORDER BY created_at, id`, [tenantId, ids]);
    const components = await q.query(
      `SELECT * FROM order_item_components
       WHERE tenant_id = $1 AND order_item_id = ANY($2)
       ORDER BY created_at, id`, [tenantId, ids]);
    return rows.map((r) => toOrderItem(
      r,
      (modifiers.rows as Row[])
        .filter((m) => m.order_item_id === r.id)
        .map(toOrderItemModifier),
      (components.rows as Row[])
        .filter((m) => m.order_item_id === r.id)
        .map(toOrderItemComponent),
    ));
  }
  private async orderDetail(
    q: pg.Pool | pg.PoolClient, tenantId: string, id: string,
  ): Promise<OrderDetailView | null> {
    const { rows } = await q.query(
      `${PgStore.ORDER_VIEW_SQL}
       WHERE o.tenant_id = $1 AND o.id = $2 GROUP BY o.id, t.label`,
      [tenantId, id]);
    if (!rows[0]) return null;
    const items = await q.query(
      `SELECT * FROM order_items
       WHERE tenant_id = $1 AND order_id = $2 ORDER BY created_at, id`,
      [tenantId, id]);
    const payments = await q.query(
      `SELECT * FROM payments
       WHERE tenant_id = $1 AND order_id = $2 ORDER BY created_at, id`,
      [tenantId, id]);
    return {
      ...this.orderViewFromRow(rows[0]),
      items: await this.itemsWithSnapshots(q, tenantId, items.rows),
      payments: payments.rows.map(toPayment),
    };
  }
  /** Trava a linha da comanda; null = inexistente neste tenant. */
  private async lockOrder(
    c: pg.PoolClient, tenantId: string, id: string,
  ): Promise<Order | null> {
    const { rows } = await c.query(
      "SELECT * FROM orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
      [tenantId, id]);
    return rows[0] ? toOrder(rows[0]) : null;
  }
  private async setTableStatusTx(
    c: pg.PoolClient, tenantId: string,
    tableId: string | null, status: TableStatus,
  ) {
    if (!tableId) return;
    await c.query(
      `UPDATE dining_tables SET status = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2`, [tenantId, tableId, status]);
  }
  private async insertItemTx(
    c: pg.PoolClient, tenantId: string, orderId: string,
    input: OrderItemInput,
  ): Promise<OrderItem> {
    // Praça "none" não passa por preparo: nasce entregue.
    const delivered = input.station === "none";
    const { rows } = await c.query(
      `INSERT INTO order_items
         (tenant_id, order_id, product_id, product_name, unit_price_cents,
          base_price_cents, quantity, note, station, status, source,
          author_name, author_participant_id, ncm, cfop, csosn,
          delivered_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,
               CASE WHEN $10 = 'delivered' THEN now() END)
       RETURNING *`,
      [tenantId, orderId, input.productId, input.productName,
       input.unitPriceCents,
       input.basePriceCents ?? input.unitPriceCents,
       input.quantity, input.note, input.station,
       delivered ? "delivered" : "pending", input.source,
       input.authorName ?? null, input.authorParticipantId ?? null,
       input.ncm, input.cfop, input.csosn]);
    const itemId = rows[0].id;
    for (const mod of input.modifiers ?? [])
      await c.query(
        `INSERT INTO order_item_modifiers
           (tenant_id, order_item_id, option_id, group_id, group_name,
            option_name, price_cents, quantity)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [tenantId, itemId, mod.optionId, mod.groupId, mod.groupName,
         mod.optionName, mod.priceCents, mod.quantity]);
    for (const comp of input.components ?? [])
      await c.query(
        `INSERT INTO order_item_components
           (tenant_id, order_item_id, kind, slot_id, slot_name,
            product_id, product_name, quantity, unit_price_cents,
            extra_price_cents, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [tenantId, itemId, comp.kind, comp.slotId, comp.slotName,
         comp.productId, comp.productName, comp.quantity,
         comp.unitPriceCents, comp.extraPriceCents, comp.note]);
    const items = await this.itemsWithSnapshots(c, tenantId, rows);
    return items[0]!;
  }
  /** Comanda raiz (sessão) aberta da mesa — filhas não contam (0011). */
  private async openOrderOnTableTx(
    c: pg.PoolClient, tenantId: string, tableId: string,
  ): Promise<Order | null> {
    const { rows } = await c.query(
      `SELECT * FROM orders
       WHERE tenant_id = $1 AND table_id = $2 AND status = 'open'
         AND parent_order_id IS NULL`,
      [tenantId, tableId]);
    return rows[0] ? toOrder(rows[0]) : null;
  }
  /** Livre só sem comanda aberta; conta pedida > ocupada (0011). */
  private async refreshTableStatusTx(
    c: pg.PoolClient, tenantId: string, tableId: string | null,
  ) {
    if (!tableId) return;
    await c.query(
      `UPDATE dining_tables SET updated_at = now(), status = CASE
         WHEN NOT EXISTS (SELECT 1 FROM orders
           WHERE tenant_id = $1 AND table_id = $2 AND status = 'open')
           THEN 'free'
         WHEN EXISTS (SELECT 1 FROM orders
           WHERE tenant_id = $1 AND table_id = $2 AND status = 'open'
             AND bill_requested_at IS NOT NULL)
           THEN 'bill_requested'
         ELSE 'occupied' END
       WHERE tenant_id = $1 AND id = $2`, [tenantId, tableId]);
  }
  private async assertNoOpenChildrenTx(
    c: pg.PoolClient, tenantId: string, orderId: string,
  ) {
    const { rows } = await c.query(
      `SELECT id FROM orders
       WHERE tenant_id = $1 AND parent_order_id = $2 AND status = 'open'`,
      [tenantId, orderId]);
    if (rows.length > 0)
      throw conflict(
        "A mesa tem comandas individuais abertas; feche cada uma ou " +
        "use fechar a mesa inteira",
        { orderIds: rows.map((r: Row) => r.id) });
  }
  /** Raiz sem itens fecha (zero) ao fechar a última filha (0011). */
  private async maybeAutoCloseRootTx(
    c: pg.PoolClient, tenantId: string, order: Order,
  ) {
    if (!order.parentOrderId) return;
    await c.query(
      `UPDATE orders SET status = 'closed', closed_at = now(),
         subtotal_cents = 0, total_cents = 0, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND status = 'open'
         AND NOT EXISTS (SELECT 1 FROM orders
           WHERE tenant_id = $1 AND parent_order_id = $2
             AND status = 'open')
         AND NOT EXISTS (SELECT 1 FROM order_items
           WHERE tenant_id = $1 AND order_id = $2
             AND status <> 'cancelled')`,
      [tenantId, order.parentOrderId]);
  }

  async createOrder(tenantId: string, input: {
    type: OrderType; tableId: string | null;
    customerName: string | null; waiterId: string | null;
  }) {
    try {
      return await this.tx(async (c) => {
        if (input.tableId) {
          // Trava a mesa para serializar aberturas simultâneas nela.
          await c.query(
            `SELECT id FROM dining_tables
             WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
            [tenantId, input.tableId]);
          const existing = await this.openOrderOnTableTx(
            c, tenantId, input.tableId);
          if (existing)
            throw conflict(OPEN_ORDER_ON_TABLE_MSG, { orderId: existing.id });
        }
        const { rows } = await c.query(
          `INSERT INTO orders
             (tenant_id, type, table_id, customer_name, waiter_id)
           VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [tenantId, input.type, input.tableId, input.customerName,
           input.waiterId]);
        const order = toOrder(rows[0]);
        await this.setTableStatusTx(c, tenantId, input.tableId, "occupied");
        return (await this.orderDetail(c, tenantId, order.id))!;
      });
    } catch (err) {
      // Corrida que escapou da trava: índice único parcial.
      if ((err as { code?: string }).code === "23505" && input.tableId) {
        const existing = await this.getOpenOrderForTable(
          tenantId, input.tableId);
        if (existing)
          throw conflict(OPEN_ORDER_ON_TABLE_MSG,
            { orderId: existing.order.id });
      }
      throw err;
    }
  }

  async listOrders(tenantId: string, status: OrderStatus) {
    const { rows } = await this.pool.query(
      `${PgStore.ORDER_VIEW_SQL}
       WHERE o.tenant_id = $1 AND o.status = $2
       GROUP BY o.id, t.label ORDER BY o.opened_at DESC`,
      [tenantId, status]);
    return rows.map((r: Row) => this.orderViewFromRow(r));
  }

  async getOrder(tenantId: string, id: string) {
    return this.orderDetail(this.pool, tenantId, id);
  }

  async getOpenOrderForTable(tenantId: string, tableId: string) {
    const { rows } = await this.pool.query(
      `SELECT id FROM orders
       WHERE tenant_id = $1 AND table_id = $2 AND status = 'open'
         AND parent_order_id IS NULL`,
      [tenantId, tableId]);
    return rows[0] ? this.orderDetail(this.pool, tenantId, rows[0].id) : null;
  }

  async addOrderItem(
    tenantId: string, orderId: string, input: OrderItemInput,
  ) {
    return this.tx(async (c) => {
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      const item = await this.insertItemTx(c, tenantId, orderId, input);
      await c.query(
        "UPDATE orders SET updated_at = now() WHERE tenant_id = $1 AND id = $2",
        [tenantId, orderId]);
      return item;
    });
  }

  /** Grava o ajuste (0019) na mesma transação que o originou. */
  private async insertAdjustmentTx(
    c: pg.PoolClient, tenantId: string, orderId: string,
    itemId: string | null, kind: OrderAdjustment["kind"],
    amountCents: number,
    adjustment: AdjustmentInput | null | undefined,
  ) {
    if (!adjustment) return;
    await c.query(
      `INSERT INTO order_adjustments
         (tenant_id, order_id, item_id, kind, reason_code, reason_text,
          amount_cents, author_user_id, author_role)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [tenantId, orderId, itemId, kind, adjustment.reasonCode,
       adjustment.reasonText, amountCents, adjustment.authorUserId,
       adjustment.authorRole]);
  }

  async cancelOrderItem(
    tenantId: string, orderId: string, itemId: string,
    adjustment?: AdjustmentInput | null,
  ) {
    return this.tx(async (c) => {
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      const { rows } = await c.query(
        `SELECT * FROM order_items
         WHERE tenant_id = $1 AND order_id = $2 AND id = $3 FOR UPDATE`,
        [tenantId, orderId, itemId]);
      if (!rows[0]) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      if (rows[0].status !== "pending")
        throw conflict("Só item pendente pode ser cancelado");
      const updated = await c.query(
        `UPDATE order_items
         SET status = 'cancelled', cancelled_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, itemId]);
      await this.insertAdjustmentTx(c, tenantId, orderId, itemId,
        "item_cancel",
        Number(rows[0].quantity) * Number(rows[0].unit_price_cents),
        adjustment);
      const items = await this.itemsWithSnapshots(
        c, tenantId, updated.rows);
      return items[0]!;
    });
  }

  async transferOrder(tenantId: string, orderId: string, tableId: string) {
    return this.tx(async (c) => {
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      if (order.parentOrderId)
        throw conflict(
          "Comanda individual não transfere sozinha; transfira a mesa " +
          "(comanda principal) que as individuais vão junto");
      if (order.tableId === tableId)
        return this.orderDetail(c, tenantId, orderId);
      await c.query(
        `SELECT id FROM dining_tables
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [tenantId, tableId]);
      const existing = await this.openOrderOnTableTx(c, tenantId, tableId);
      if (existing)
        throw conflict(OPEN_ORDER_ON_TABLE_MSG, { orderId: existing.id });
      await c.query(
        `UPDATE orders SET table_id = $3, type = 'table', updated_at = now()
         WHERE tenant_id = $1 AND id = $2`, [tenantId, orderId, tableId]);
      // Comandas individuais e participantes acompanham a sessão.
      await c.query(
        `UPDATE orders SET table_id = $3, updated_at = now()
         WHERE tenant_id = $1 AND parent_order_id = $2`,
        [tenantId, orderId, tableId]);
      await c.query(
        `UPDATE order_participants SET table_id = $3, updated_at = now()
         WHERE tenant_id = $1 AND root_order_id = $2`,
        [tenantId, orderId, tableId]);
      await this.refreshTableStatusTx(c, tenantId, order.tableId);
      await this.setTableStatusTx(c, tenantId, tableId,
        order.billRequestedAt ? "bill_requested" : "occupied");
      return this.orderDetail(c, tenantId, orderId);
    });
  }

  async requestBill(tenantId: string, orderId: string, splitCount?: number) {
    return this.tx(async (c) => {
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      await c.query(
        `UPDATE orders
         SET bill_requested_at = COALESCE(bill_requested_at, now()),
             split_count = COALESCE($3, split_count),
             updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, orderId, splitCount ?? null]);
      await this.setTableStatusTx(
        c, tenantId, order.tableId, "bill_requested");
      return this.orderDetail(c, tenantId, orderId);
    });
  }

  async closeOrder(
    tenantId: string, orderId: string, input: CloseOrderInput,
  ) {
    return this.tx(async (c) => {
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      await this.assertNoOpenChildrenTx(c, tenantId, orderId);
      const pending = await c.query(
        `SELECT id FROM order_items
         WHERE tenant_id = $1 AND order_id = $2
           AND status IN ('pending','preparing','ready')`,
        [tenantId, orderId]);
      if (pending.rows.length > 0)
        throw conflict(
          "Há itens não entregues; entregue ou cancele antes de fechar",
          { itemIds: pending.rows.map((r: Row) => r.id) });
      return this.closeOrderTx(c, tenantId, order, input);
    });
  }

  /**
   * Fecha a comanda na transação e dá BAIXA DE ESTOQUE da ficha
   * técnica (movimento 'saida' valorizado ao custo médio, ligado à
   * comanda). Estoque pode ficar negativo: a venda nunca trava; o
   * alerta estoque_baixo avisa. Usado pelo fechamento do PDV e pelo
   * delivery pago no canal ao entregar.
   */
  private async closeOrderTx(
    c: pg.PoolClient, tenantId: string, order: Order,
    input: CloseOrderInput,
  ): Promise<OrderDetailView> {
    if (input.subtotalCents > MAX_CENTS || input.totalCents > MAX_CENTS ||
        input.changeCents > MAX_CENTS)
      throw badRequest(
        "Valor da comanda acima do limite suportado; confira os " +
        "preços e quantidades dos itens");
    const orderId = order.id;
    const now = input.benefits?.at ?? new Date();
    // Benefício do fechamento (0018): revalida/grava na transação;
    // cotação que mudou aborta sem fechar.
    let benefitSummary: LoyaltyOrderSummary | null = null;
    if (input.benefits) {
      await this.loyaltyLockTx(c, tenantId);
      const benefits = input.benefits;
      if ((benefits.couponCode || benefits.redeemPoints > 0) &&
          (order.couponId || order.loyaltyPointsRedeemed > 0))
        throw conflict(
          "Esta comanda já tem cupom/pontos aplicados; feche sem " +
          "informar outro benefício");
      if (benefits.phone && order.customerPhone &&
          benefits.phone !== order.customerPhone &&
          (order.couponId || order.loyaltyPointsRedeemed > 0))
        throw conflict(
          "Telefone diferente do benefício já aplicado na comanda");
      const quote = await this.quoteBenefitsTx(
        c, tenantId, benefits,
        input.benefitBaseCents ?? input.subtotalCents, orderId);
      if (input.expectedBenefitDiscountCents !== undefined &&
          quote.totalDiscountCents !==
            input.expectedBenefitDiscountCents)
        throw conflict(
          "O benefício mudou (saldo/limite); confira o desconto " +
          "e feche de novo",
          { benefitDiscountCents: quote.totalDiscountCents });
      benefitSummary = await this.applyQuoteToOrderTx(
        c, order, benefits, quote, benefits.actorId !== null);
    }
    for (const p of input.payments) {
      await c.query(
        `INSERT INTO payments
           (tenant_id, order_id, method, amount_cents, provider,
            external_id, nsu, auth_code)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [tenantId, orderId, p.method, p.amountCents,
         p.provider ?? null, p.externalId ?? null,
         p.nsu ?? null, p.authCode ?? null]);
    }
    const session = await c.query(
      `SELECT id FROM cash_sessions
       WHERE tenant_id = $1 AND status = 'open'`, [tenantId]);
    await c.query(
      `UPDATE orders SET
         status = 'closed', closed_at = now(), discount_cents = $3,
         discount_percent = $4, service_fee_percent = $5,
         service_fee_cents = $6, subtotal_cents = $7, total_cents = $8,
         split_count = $9, change_cents = $10, cash_session_id = $11,
         updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, orderId, input.discountCents, input.discountPercent,
       input.serviceFeePercent, input.serviceFeeCents,
       input.subtotalCents, input.totalCents, input.splitCount,
       input.changeCents, session.rows[0]?.id ?? null]);
    if (input.manualDiscount && input.manualDiscount.amountCents > 0)
      await this.insertAdjustmentTx(c, tenantId, orderId, null,
        "manual_discount", input.manualDiscount.amountCents,
        input.manualDiscount);
    await this.consumeStockTx(c, tenantId, orderId);
    const earnSummary = await this.earnOnCloseTx(
      c, order, input.totalCents, now,
      input.benefits?.actorId != null);
    await this.maybeAutoCloseRootTx(c, tenantId, order);
    await this.refreshTableStatusTx(c, tenantId, order.tableId);
    const detail = (await this.orderDetail(c, tenantId, orderId))!;
    detail.loyalty = earnSummary ?? benefitSummary;
    if (detail.loyalty && benefitSummary?.accessCode &&
        !detail.loyalty.accessCode)
      detail.loyalty = { ...detail.loyalty,
        accessCode: benefitSummary.accessCode };
    return detail;
  }

  /** Baixa automática da ficha técnica no fechamento (ver acima). */
  private async consumeStockTx(
    c: pg.PoolClient, tenantId: string, orderId: string,
  ) {
    const { rows } = await c.query(
      `SELECT ingredient_id, sum(quantity) AS quantity FROM (
         -- Produto comum/combo/pizza inteira: ficha do produto.
         -- Pizza meio a meio NÃO baixa a ficha inteira do sabor
         -- base: baixa metade de cada sabor (abaixo).
         SELECT r.ingredient_id,
                r.quantity * i.quantity AS quantity
         FROM order_items i
         JOIN recipe_items r
           ON r.tenant_id = i.tenant_id AND r.product_id = i.product_id
         WHERE i.tenant_id = $1 AND i.order_id = $2
           AND i.status <> 'cancelled' AND i.product_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM order_item_components oc
             WHERE oc.tenant_id = i.tenant_id
               AND oc.order_item_id = i.id AND oc.kind = 'pizza_half')
         UNION ALL
         -- Metades da pizza: 0,5 × ficha de cada sabor.
         SELECT r.ingredient_id,
                r.quantity * i.quantity * 0.5 AS quantity
         FROM order_items i
         JOIN order_item_components oc
           ON oc.tenant_id = i.tenant_id AND oc.order_item_id = i.id
          AND oc.kind = 'pizza_half' AND oc.product_id IS NOT NULL
         JOIN recipe_items r
           ON r.tenant_id = i.tenant_id AND r.product_id = oc.product_id
         WHERE i.tenant_id = $1 AND i.order_id = $2
           AND i.status <> 'cancelled'
         UNION ALL
         -- Componentes do combo (fixos + escolhidos).
         SELECT r.ingredient_id,
                r.quantity * i.quantity * oc.quantity AS quantity
         FROM order_items i
         JOIN order_item_components oc
           ON oc.tenant_id = i.tenant_id AND oc.order_item_id = i.id
          AND oc.kind = 'combo' AND oc.product_id IS NOT NULL
         JOIN recipe_items r
           ON r.tenant_id = i.tenant_id AND r.product_id = oc.product_id
         WHERE i.tenant_id = $1 AND i.order_id = $2
           AND i.status <> 'cancelled'
         UNION ALL
         -- Adicionais com ficha própria, por escolha.
         SELECT r.ingredient_id,
                r.quantity * i.quantity * om.quantity AS quantity
         FROM order_items i
         JOIN order_item_modifiers om
           ON om.tenant_id = i.tenant_id AND om.order_item_id = i.id
          AND om.option_id IS NOT NULL
         JOIN option_recipe_items r
           ON r.tenant_id = i.tenant_id AND r.option_id = om.option_id
         WHERE i.tenant_id = $1 AND i.order_id = $2
           AND i.status <> 'cancelled'
       ) consumption
       GROUP BY ingredient_id
       ORDER BY ingredient_id`, [tenantId, orderId]);
    for (const row of rows as Row[]) {
      const quantity = roundQty(Number(row.quantity));
      if (quantity <= 0) continue;
      const ingredient = await c.query(
        `UPDATE ingredients
         SET stock_quantity = stock_quantity - $3, updated_at = now()
         WHERE tenant_id = $1 AND id = $2
         RETURNING cost_millicents_per_unit`,
        [tenantId, row.ingredient_id, quantity]);
      if (!ingredient.rows[0]) continue;
      const unitCost = Number(
        ingredient.rows[0].cost_millicents_per_unit);
      await c.query(
        `INSERT INTO stock_movements
           (tenant_id, ingredient_id, type, quantity,
            unit_cost_millicents, total_cost_cents, reason, order_id)
         VALUES ($1,$2,'saida',$3,$4,$5,$6,$7)`,
        [tenantId, row.ingredient_id, quantity, unitCost,
         Math.min(MAX_CENTS, Math.round(quantity * unitCost / 1000)),
         "Baixa automática no fechamento da comanda", orderId]);
    }
  }

  async cancelOrder(
    tenantId: string, orderId: string, reason: string | null,
    adjustment?: AdjustmentInput | null,
  ) {
    return this.tx(async (c) => {
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      await this.assertNoOpenChildrenTx(c, tenantId, orderId);
      return this.cancelOrderTx(c, tenantId, order, reason, adjustment);
    });
  }

  // Offline-first (0015): a trava é o UNIQUE (tenant, operação).
  async deliverPendingOrderItems(tenantId: string, orderId: string) {
    return this.tx(async (c) => {
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      const { rowCount } = await c.query(
        `UPDATE order_items
         SET status = 'delivered', delivered_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND order_id = $2
           AND status IN ('pending','preparing','ready')`,
        [tenantId, orderId]);
      if ((rowCount ?? 0) > 0)
        await c.query(
          `UPDATE orders SET updated_at = now()
           WHERE tenant_id = $1 AND id = $2`, [tenantId, orderId]);
      return rowCount ?? 0;
    });
  }

  async claimClientOperation(input: {
    tenantId: string; userId: string; clientOperationId: string;
    kind: ClientOperation["kind"]; payloadHash: string;
    clientCreatedAt: Date | null;
  }) {
    const { rows } = await this.pool.query(
      `INSERT INTO client_operations
         (tenant_id, user_id, client_operation_id, kind, payload_hash,
          client_created_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (tenant_id, client_operation_id) DO NOTHING
       RETURNING *`,
      [input.tenantId, input.userId, input.clientOperationId,
       input.kind, input.payloadHash, input.clientCreatedAt]);
    if (rows[0])
      return { claimed: true, operation: toClientOperation(rows[0]) };
    const existing = await this.getClientOperation(
      input.tenantId, input.clientOperationId);
    // Sem linha após o conflito só se ela foi apagada no meio
    // (tenant excluído): trata como conflito p/ o cliente revisar.
    if (!existing)
      throw conflict("Operação já registrada; tente sincronizar de novo");
    return { claimed: false, operation: existing };
  }

  async completeClientOperation(
    tenantId: string, clientOperationId: string,
    outcome: {
      status: "applied" | "rejected";
      result: Record<string, unknown> | null;
      error: ClientOperation["error"];
    },
  ) {
    const { rows } = await this.pool.query(
      `UPDATE client_operations
       SET status = $3, result = $4, error = $5, completed_at = now()
       WHERE tenant_id = $1 AND client_operation_id = $2
       RETURNING *`,
      [tenantId, clientOperationId, outcome.status,
       outcome.result ? JSON.stringify(outcome.result) : null,
       outcome.error ? JSON.stringify(outcome.error) : null]);
    return rows[0] ? toClientOperation(rows[0]) : null;
  }

  async getClientOperation(tenantId: string, clientOperationId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM client_operations
       WHERE tenant_id = $1 AND client_operation_id = $2`,
      [tenantId, clientOperationId]);
    return rows[0] ? toClientOperation(rows[0]) : null;
  }

  private async cancelOrderTx(
    c: pg.PoolClient, tenantId: string, order: Order,
    reason: string | null,
    adjustment?: AdjustmentInput | null,
  ): Promise<OrderDetailView> {
    await this.reverseBenefitsTx(c, order, null, new Date());
    // Valor cancelado: subtotal dos itens não cancelados (entregue
    // incluso), antes de cancelar.
    const amount = await c.query(
      `SELECT COALESCE(sum(quantity * unit_price_cents), 0)::bigint
         AS amount_cents
       FROM order_items
       WHERE tenant_id = $1 AND order_id = $2
         AND status <> 'cancelled'`,
      [tenantId, order.id]);
    await c.query(
      `UPDATE order_items
       SET status = 'cancelled', cancelled_at = now(), updated_at = now()
       WHERE tenant_id = $1 AND order_id = $2
         AND status NOT IN ('delivered','cancelled')`,
      [tenantId, order.id]);
    await c.query(
      `UPDATE orders
       SET status = 'cancelled', cancelled_at = now(),
           cancel_reason = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2`, [tenantId, order.id, reason]);
    await this.insertAdjustmentTx(c, tenantId, order.id, null,
      "order_cancel", Number(amount.rows[0]?.amount_cents ?? 0),
      adjustment);
    await this.maybeAutoCloseRootTx(c, tenantId, order);
    await this.refreshTableStatusTx(c, tenantId, order.tableId);
    return (await this.orderDetail(c, tenantId, order.id))!;
  }

  async listKdsItems(tenantId: string, filters: {
    station?: Station; statuses: ItemStatus[];
  }): Promise<KdsItemView[]> {
    const values: unknown[] = [tenantId, filters.statuses];
    let stationClause = "";
    if (filters.station !== undefined) {
      values.push(filters.station);
      stationClause = `AND i.station = $${values.length}`;
    }
    const { rows } = await this.pool.query(
      `SELECT i.*, t.label AS table_label, o.type AS order_type,
              o.participant_name AS order_participant_name
       FROM order_items i
       JOIN orders o ON o.tenant_id = i.tenant_id AND o.id = i.order_id
       LEFT JOIN dining_tables t
         ON t.tenant_id = o.tenant_id AND t.id = o.table_id
       WHERE i.tenant_id = $1 AND i.status = ANY($2)
         AND o.status = 'open' ${stationClause}
       ORDER BY i.created_at, i.id`,
      values);
    const items = await this.itemsWithSnapshots(
      this.pool, tenantId, rows);
    return rows.map((r: Row, index: number) => ({
      item: items[index]!,
      tableLabel: r.table_label ?? null,
      orderType: r.order_type,
      participantName: r.order_participant_name ?? r.author_name ?? null,
    }));
  }

  async advanceOrderItem(tenantId: string, itemId: string) {
    return this.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT i.*, o.status AS order_status FROM order_items i
         JOIN orders o ON o.tenant_id = i.tenant_id AND o.id = i.order_id
         WHERE i.tenant_id = $1 AND i.id = $2 FOR UPDATE OF i`,
        [tenantId, itemId]);
      if (!rows[0]) return null;
      if (rows[0].order_status !== "open")
        throw conflict(ORDER_NOT_OPEN_MSG);
      const next: Record<string, [string, string]> = {
        pending: ["preparing", "started_at"],
        preparing: ["ready", "ready_at"],
        ready: ["delivered", "delivered_at"],
      };
      const step = next[rows[0].status as string];
      if (!step)
        throw conflict("Item já entregue ou cancelado não avança");
      const updated = await c.query(
        `UPDATE order_items
         SET status = $3, ${step[1]} = now(), updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, itemId, step[0]]);
      const items = await this.itemsWithSnapshots(
        c, tenantId, updated.rows);
      return items[0]!;
    });
  }

  async getCurrentCashSession(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM cash_sessions
       WHERE tenant_id = $1 AND status = 'open'`, [tenantId]);
    return rows[0] ? toCashSession(rows[0]) : null;
  }

  async openCashSession(tenantId: string, input: {
    openingFloatCents: number; openedBy: string;
  }) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO cash_sessions
           (tenant_id, opening_float_cents, opened_by)
         VALUES ($1,$2,$3) RETURNING *`,
        [tenantId, input.openingFloatCents, input.openedBy]);
      return toCashSession(rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        const existing = await this.getCurrentCashSession(tenantId);
        throw conflict(CASH_ALREADY_OPEN_MSG,
          existing ? { sessionId: existing.id } : undefined);
      }
      throw err;
    }
  }

  async addCashMovement(tenantId: string, input: {
    kind: CashMovementKind; amountCents: number; note: string;
    createdBy: string;
  }) {
    return this.tx(async (c) => {
      const session = await c.query(
        `SELECT id FROM cash_sessions
         WHERE tenant_id = $1 AND status = 'open' FOR UPDATE`, [tenantId]);
      if (!session.rows[0]) throw conflict(CASH_NOT_OPEN_MSG);
      const { rows } = await c.query(
        `INSERT INTO cash_movements
           (tenant_id, session_id, kind, amount_cents, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [tenantId, session.rows[0].id, input.kind, input.amountCents,
         input.note, input.createdBy]);
      return toCashMovement(rows[0]);
    });
  }

  async cashSummary(
    tenantId: string, session: CashSession,
  ): Promise<CashSummary> {
    const sales = await this.pool.query(
      `SELECT p.method, sum(p.amount_cents)::bigint AS total
       FROM payments p
       JOIN orders o ON o.tenant_id = p.tenant_id AND o.id = p.order_id
       WHERE p.tenant_id = $1 AND o.cash_session_id = $2
         AND o.status = 'closed' AND p.reversed_at IS NULL
       GROUP BY p.method`, [tenantId, session.id]);
    const salesByMethod: Record<PaymentMethod, number> = {
      cash: 0, pix: 0, card: 0, other: 0,
    };
    for (const r of sales.rows as Row[])
      salesByMethod[r.method as PaymentMethod] = Number(r.total);
    const orders = await this.pool.query(
      `SELECT count(*)::int AS n,
              COALESCE(sum(change_cents), 0)::bigint AS change_total
       FROM orders
       WHERE tenant_id = $1 AND cash_session_id = $2 AND status = 'closed'`,
      [tenantId, session.id]);
    // Troco sai da gaveta: dinheiro líquido.
    salesByMethod.cash -= Number(orders.rows[0].change_total);
    const movements = await this.pool.query(
      `SELECT kind, sum(amount_cents)::bigint AS total FROM cash_movements
       WHERE tenant_id = $1 AND session_id = $2 GROUP BY kind`,
      [tenantId, session.id]);
    let withdrawalsCents = 0;
    let suppliesCents = 0;
    for (const r of movements.rows as Row[]) {
      if (r.kind === "withdrawal") withdrawalsCents = Number(r.total);
      if (r.kind === "supply") suppliesCents = Number(r.total);
    }
    const salesTotalCents = Object.values(salesByMethod)
      .reduce((sum, v) => sum + v, 0);
    const expectedCashCents = session.openingFloatCents + salesByMethod.cash -
      withdrawalsCents + suppliesCents;
    return {
      openingFloatCents: session.openingFloatCents, salesByMethod,
      salesTotalCents, withdrawalsCents, suppliesCents, expectedCashCents,
      countedCents: session.countedCents,
      differenceCents: session.countedCents === null
        ? null : session.countedCents - expectedCashCents,
      ordersClosedCount: orders.rows[0].n,
    };
  }

  async closeCashSession(tenantId: string, input: {
    countedCents: number | null; closedBy: string;
  }) {
    const session = await this.tx(async (c) => {
      const { rows } = await c.query(
        `UPDATE cash_sessions
         SET status = 'closed', closed_at = now(), closed_by = $2,
             counted_cents = $3, updated_at = now()
         WHERE tenant_id = $1 AND status = 'open' RETURNING *`,
        [tenantId, input.closedBy, input.countedCents]);
      if (!rows[0]) throw conflict(CASH_NOT_OPEN_MSG);
      return toCashSession(rows[0]);
    });
    return { session, summary: await this.cashSummary(tenantId, session) };
  }

  async setTableQrTokenHash(tenantId: string, tableId: string, hash: string) {
    const { rows } = await this.pool.query(
      `UPDATE dining_tables SET qr_token_hash = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [tenantId, tableId, hash]);
    return rows[0] ? toTable(rows[0]) : null;
  }

  async findTableByQrTokenHash(hash: string) {
    const { rows } = await this.pool.query(
      `SELECT t.*, tn.name AS tenant_name, tn.slug AS tenant_slug,
              tn.status AS tenant_status, tn.plan AS tenant_plan,
              tn.trial_ends_at AS tenant_trial_ends_at,
              tn.created_at AS tenant_created_at,
              tn.updated_at AS tenant_updated_at
       FROM dining_tables t JOIN tenants tn ON tn.id = t.tenant_id
       WHERE t.qr_token_hash = $1 AND t.active`, [hash]);
    if (!rows[0]) return null;
    return {
      tenant: {
        id: rows[0].tenant_id, name: rows[0].tenant_name,
        slug: rows[0].tenant_slug, status: rows[0].tenant_status,
        plan: rows[0].tenant_plan,
        trialEndsAt: rows[0].tenant_trial_ends_at,
        createdAt: rows[0].tenant_created_at,
        updatedAt: rows[0].tenant_updated_at,
      },
      table: toTable(rows[0]),
    };
  }

  async addQrOrderItems(
    tenantId: string, tableId: string, items: OrderItemInput[],
    targetOrderId?: string,
  ) {
    return this.tx(async (c) => {
      // Trava a mesa: QR simultâneo não cria duas sessões.
      await c.query(
        `SELECT id FROM dining_tables
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, tableId]);
      let order: Order;
      if (targetOrderId) {
        const target = await this.lockOrder(c, tenantId, targetOrderId);
        if (!target || target.tableId !== tableId)
          throw notFound("Comanda não encontrada");
        if (target.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
        order = target;
      } else {
        const existing = await this.openOrderOnTableTx(c, tenantId, tableId);
        if (existing) {
          order = existing;
        } else {
          const { rows } = await c.query(
            `INSERT INTO orders (tenant_id, type, table_id)
             VALUES ($1,'table',$2) RETURNING *`, [tenantId, tableId]);
          order = toOrder(rows[0]);
        }
      }
      const created: OrderItem[] = [];
      for (const input of items)
        created.push(await this.insertItemTx(c, tenantId, order.id, input));
      await c.query(
        "UPDATE orders SET updated_at = now() WHERE tenant_id = $1 AND id = $2",
        [tenantId, order.id]);
      await this.setTableStatusTx(c, tenantId, tableId,
        order.billRequestedAt ? "bill_requested" : "occupied");
      return { order, items: created };
    });
  }

  // ---- Cardápio interativo: participantes/sessão da mesa (0011) ----

  private async sessionViewTx(
    q: pg.Pool | pg.PoolClient, tenantId: string, rootId: string,
  ): Promise<TableSessionView | null> {
    const root = await this.orderDetail(q, tenantId, rootId);
    if (!root || root.order.parentOrderId !== null) return null;
    const parts = await q.query(
      `SELECT * FROM order_participants
       WHERE tenant_id = $1 AND root_order_id = $2
       ORDER BY created_at, id`, [tenantId, rootId]);
    const children = await q.query(
      `SELECT id FROM orders
       WHERE tenant_id = $1 AND parent_order_id = $2
       ORDER BY opened_at, id`, [tenantId, rootId]);
    const participantOrders: OrderDetailView[] = [];
    for (const row of children.rows as Row[]) {
      const detail = await this.orderDetail(q, tenantId, row.id);
      if (detail) participantOrders.push(detail);
    }
    return {
      root,
      participants: (parts.rows as Row[]).map(toParticipant),
      participantOrders,
    };
  }

  async joinTableSession(tenantId: string, tableId: string, input: {
    name: string | null; mode: ParticipantMode; tokenHash: string;
  }) {
    return this.tx(async (c) => {
      await c.query(
        `SELECT id FROM dining_tables
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, tableId]);
      let root = await this.openOrderOnTableTx(c, tenantId, tableId);
      if (!root) {
        const { rows } = await c.query(
          `INSERT INTO orders (tenant_id, type, table_id)
           VALUES ($1,'table',$2) RETURNING *`, [tenantId, tableId]);
        root = toOrder(rows[0]);
      }
      let order = root;
      if (input.mode === "individual") {
        const { rows } = await c.query(
          `INSERT INTO orders
             (tenant_id, type, table_id, parent_order_id,
              participant_name, customer_name)
           VALUES ($1,'table',$2,$3,$4,$4) RETURNING *`,
          [tenantId, tableId, root.id, input.name]);
        order = toOrder(rows[0]);
      }
      const { rows } = await c.query(
        `INSERT INTO order_participants
           (tenant_id, table_id, root_order_id, order_id, mode, name,
            token_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [tenantId, tableId, root.id, order.id, input.mode, input.name,
         input.tokenHash]);
      await this.refreshTableStatusTx(c, tenantId, tableId);
      return {
        participant: toParticipant(rows[0]),
        rootOrder: (await this.orderDetail(c, tenantId, root.id))!,
        order: (await this.orderDetail(c, tenantId, order.id))!,
      };
    });
  }

  async findParticipantByTokenHash(hash: string) {
    const { rows } = await this.pool.query(
      `SELECT p.*, t.label AS t_label, t.area_id AS t_area_id,
              t.seats AS t_seats, t.shape AS t_shape, t.pos_x AS t_pos_x,
              t.pos_y AS t_pos_y, t.status AS t_status,
              t.active AS t_active, t.menu_mode AS t_menu_mode,
              t.qr_token_hash AS t_qr_token_hash,
              t.created_at AS t_created_at, t.updated_at AS t_updated_at,
              tn.name AS tenant_name, tn.slug AS tenant_slug,
              tn.status AS tenant_status, tn.plan AS tenant_plan,
              tn.trial_ends_at AS tenant_trial_ends_at,
              tn.created_at AS tenant_created_at,
              tn.updated_at AS tenant_updated_at
       FROM order_participants p
       JOIN dining_tables t
         ON t.tenant_id = p.tenant_id AND t.id = p.table_id AND t.active
       JOIN tenants tn ON tn.id = p.tenant_id
       WHERE p.token_hash = $1`, [hash]);
    if (!rows[0]) return null;
    const r = rows[0] as Row;
    return {
      participant: toParticipant(r),
      tenant: {
        id: r.tenant_id, name: r.tenant_name, slug: r.tenant_slug,
        status: r.tenant_status, plan: r.tenant_plan,
        trialEndsAt: r.tenant_trial_ends_at,
        createdAt: r.tenant_created_at, updatedAt: r.tenant_updated_at,
      },
      table: toTable({
        id: r.table_id, tenant_id: r.tenant_id, area_id: r.t_area_id,
        label: r.t_label, seats: r.t_seats, shape: r.t_shape,
        pos_x: r.t_pos_x, pos_y: r.t_pos_y, status: r.t_status,
        active: r.t_active, menu_mode: r.t_menu_mode,
        qr_token_hash: r.t_qr_token_hash,
        created_at: r.t_created_at, updated_at: r.t_updated_at,
      }),
    };
  }

  async getTableSession(tenantId: string, tableId: string) {
    const { rows } = await this.pool.query(
      `SELECT id FROM orders
       WHERE tenant_id = $1 AND table_id = $2 AND status = 'open'
         AND parent_order_id IS NULL`, [tenantId, tableId]);
    return rows[0]
      ? this.sessionViewTx(this.pool, tenantId, rows[0].id) : null;
  }

  async getSessionByRootOrder(tenantId: string, rootOrderId: string) {
    return this.sessionViewTx(this.pool, tenantId, rootOrderId);
  }

  async closeTableSession(tenantId: string, tableId: string, input: {
    method: PaymentMethod; serviceFeePercent: number;
  }) {
    return this.tx(async (c) => {
      await c.query(
        `SELECT id FROM dining_tables
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, tableId]);
      const root = await this.openOrderOnTableTx(c, tenantId, tableId);
      if (!root) return null;
      const { rows: childRows } = await c.query(
        `SELECT * FROM orders
         WHERE tenant_id = $1 AND parent_order_id = $2 AND status = 'open'
         ORDER BY opened_at, id FOR UPDATE`, [tenantId, root.id]);
      const targets = [...(childRows as Row[]).map(toOrder), root];
      // Valida tudo antes de fechar qualquer uma (tudo ou nada).
      const plans = [];
      for (const order of targets) {
        const pending = await c.query(
          `SELECT id FROM order_items
           WHERE tenant_id = $1 AND order_id = $2
             AND status IN ('pending','preparing','ready')`,
          [tenantId, order.id]);
        if (pending.rows.length > 0)
          throw conflict(
            "Há itens não entregues; entregue ou cancele antes de " +
            "fechar a mesa",
            { orderId: order.id,
              itemIds: pending.rows.map((r: Row) => r.id) });
        const sums = await c.query(
          `SELECT
             COALESCE((SELECT sum(quantity * unit_price_cents)
               FROM order_items WHERE tenant_id = $1 AND order_id = $2
                 AND status <> 'cancelled'), 0)::bigint AS subtotal,
             COALESCE((SELECT sum(amount_cents) FROM payments
               WHERE tenant_id = $1 AND order_id = $2
                 AND reversed_at IS NULL), 0)::bigint AS paid`,
          [tenantId, order.id]);
        const subtotalCents = Number(sums.rows[0].subtotal);
        const paidCents = Number(sums.rows[0].paid);
        const discountCents = Math.min(
          order.discountCents, subtotalCents);
        const serviceFeeCents = Math.round(
          (subtotalCents - discountCents) *
            input.serviceFeePercent / 100);
        const totalCents =
          subtotalCents - discountCents + serviceFeeCents;
        if (paidCents > totalCents)
          throw conflict(
            "Uma comanda da mesa já foi paga acima do total; confira " +
            "antes de fechar a mesa inteira",
            { orderId: order.id, totalCents, paidCents });
        plans.push({ order, subtotalCents, discountCents,
          serviceFeeCents, totalCents,
          remainingCents: totalCents - paidCents });
      }
      const closed: OrderDetailView[] = [];
      for (const plan of plans) {
        // A raiz pode ter fechado sozinha ao fechar a última filha.
        const current = await this.lockOrder(c, tenantId, plan.order.id);
        if (!current || current.status !== "open") continue;
        closed.push(await this.closeOrderTx(c, tenantId, current, {
          discountCents: plan.discountCents, discountPercent: null,
          serviceFeePercent: input.serviceFeePercent,
          serviceFeeCents: plan.serviceFeeCents,
          subtotalCents: plan.subtotalCents, totalCents: plan.totalCents,
          splitCount: current.splitCount, changeCents: 0,
          payments: plan.remainingCents > 0
            ? [{ method: input.method,
                 amountCents: plan.remainingCents }]
            : [],
        }));
      }
      return { closed };
    });
  }


  // ---- Pagamentos/fiscal/impressão (fase 4) ----

  async listIntegrations(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM tenant_integrations
       WHERE tenant_id = $1 ORDER BY type`, [tenantId]);
    return rows.map(toIntegration);
  }
  async getIntegration(tenantId: string, type: IntegrationType) {
    const { rows } = await this.pool.query(
      `SELECT * FROM tenant_integrations
       WHERE tenant_id = $1 AND type = $2`, [tenantId, type]);
    return rows[0] ? toIntegration(rows[0]) : null;
  }
  async upsertIntegration(tenantId: string, input: IntegrationInput) {
    const { rows } = await this.pool.query(
      `INSERT INTO tenant_integrations
         (tenant_id, type, provider, enabled, config, secret_ref)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (tenant_id, type) DO UPDATE SET
         provider = EXCLUDED.provider, enabled = EXCLUDED.enabled,
         config = EXCLUDED.config, secret_ref = EXCLUDED.secret_ref,
         updated_at = now()
       RETURNING *`,
      [tenantId, input.type, input.provider, input.enabled,
       JSON.stringify(input.config), input.secretRef]);
    return toIntegration(rows[0]);
  }

  /**
   * Pending vencida vira expired (get/list/find/confirm). Roda no
   * executor dado (pool ou transação) e devolve as linhas já expiradas.
   */
  private async expirePaymentIntentIfNeeded(
    q: pg.Pool | pg.PoolClient, where: string, values: unknown[],
  ) {
    await q.query(
      `UPDATE payment_intents
       SET status = 'expired', updated_at = now()
       WHERE status = 'pending' AND expires_at IS NOT NULL
         AND expires_at <= now() AND (${where})`, values);
  }

  async createPaymentIntent(tenantId: string, input: PaymentIntentInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO payment_intents
           (tenant_id, order_id, method, amount_cents, provider,
            external_id, txid, payload, expires_at)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9
         WHERE EXISTS (SELECT 1 FROM orders
                       WHERE tenant_id = $1 AND id = $2)
         RETURNING *`,
        [tenantId, input.orderId, input.method, input.amountCents,
         input.provider, input.externalId, input.txid, input.payload,
         input.expiresAt]);
      return rows[0] ? toPaymentIntent(rows[0]) : null;
    } catch (err) {
      if ((err as { code?: string }).code === "23505")
        throw conflict(
          "Já existe cobrança com este external_id no provedor");
      throw err;
    }
  }
  async getPaymentIntent(tenantId: string, id: string) {
    await this.expirePaymentIntentIfNeeded(
      this.pool, "tenant_id = $1 AND id = $2", [tenantId, id]);
    const { rows } = await this.pool.query(
      `SELECT * FROM payment_intents
       WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
    return rows[0] ? toPaymentIntent(rows[0]) : null;
  }
  async listPaymentIntents(tenantId: string, orderId: string) {
    await this.expirePaymentIntentIfNeeded(
      this.pool, "tenant_id = $1 AND order_id = $2", [tenantId, orderId]);
    const { rows } = await this.pool.query(
      `SELECT * FROM payment_intents
       WHERE tenant_id = $1 AND order_id = $2
       ORDER BY created_at, id`, [tenantId, orderId]);
    return rows.map(toPaymentIntent);
  }
  async findPaymentIntentByExternalId(provider: string, externalId: string) {
    await this.expirePaymentIntentIfNeeded(
      this.pool, "provider = $1 AND external_id = $2",
      [provider, externalId]);
    const { rows } = await this.pool.query(
      `SELECT * FROM payment_intents
       WHERE provider = $1 AND external_id = $2`, [provider, externalId]);
    return rows[0] ? toPaymentIntent(rows[0]) : null;
  }
  async cancelPaymentIntent(tenantId: string, id: string) {
    // Expira fora da transação: o 409 abaixo não desfaz a expiração.
    await this.expirePaymentIntentIfNeeded(
      this.pool, "tenant_id = $1 AND id = $2", [tenantId, id]);
    return this.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM payment_intents
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, id]);
      if (!rows[0]) return null;
      if (rows[0].status !== "pending")
        throw conflict(
          `Cobrança ${rows[0].status} não pode ser cancelada`);
      const updated = await c.query(
        `UPDATE payment_intents
         SET status = 'cancelled', updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`, [tenantId, id]);
      return toPaymentIntent(updated.rows[0]);
    });
  }
  async failPaymentIntent(tenantId: string, id: string, reason: string) {
    await this.expirePaymentIntentIfNeeded(
      this.pool, "tenant_id = $1 AND id = $2", [tenantId, id]);
    return this.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM payment_intents
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, id]);
      if (!rows[0]) return null;
      if (rows[0].status !== "pending")
        throw conflict(`Cobrança ${rows[0].status} não pode falhar`);
      const updated = await c.query(
        `UPDATE payment_intents
         SET status = 'failed', failure_reason = $3, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, reason]);
      return toPaymentIntent(updated.rows[0]);
    });
  }
  async confirmPaymentIntent(
    tenantId: string, intentId: string,
    input: { nsu?: string | null; authCode?: string | null } = {},
  ) {
    // Expira fora da transação: o 409 de expirada não desfaz a expiração.
    await this.expirePaymentIntentIfNeeded(
      this.pool, "tenant_id = $1 AND id = $2", [tenantId, intentId]);
    return this.tx(async (c) => {
      // Trava a linha: webhook duplicado/simultâneo serializa aqui.
      const { rows } = await c.query(
        `SELECT * FROM payment_intents
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [tenantId, intentId]);
      if (!rows[0]) return null;
      let intent = toPaymentIntent(rows[0]);
      if (intent.status === "pending" && intent.expiresAt &&
          intent.expiresAt.getTime() <= Date.now()) {
        const expired = await c.query(
          `UPDATE payment_intents
           SET status = 'expired', updated_at = now()
           WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [tenantId, intentId]);
        intent = toPaymentIntent(expired.rows[0]);
      }
      // Idempotente: já pago não duplica o pagamento.
      if (intent.status === "paid")
        return { intent, payment: null, alreadyPaid: true };
      if (intent.status !== "pending")
        throw conflict(
          intent.status === "expired"
            ? "Cobrança expirada; gere uma nova"
            : `Cobrança ${intent.status} não pode ser confirmada`);
      const nsu = input.nsu ?? intent.nsu;
      const authCode = input.authCode ?? intent.authCode;
      const paymentRows = (await c.query(
        `INSERT INTO payments
           (tenant_id, order_id, method, amount_cents, provider,
            external_id, nsu, auth_code, payment_intent_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [tenantId, intent.orderId, intent.method, intent.amountCents,
         intent.provider, intent.externalId, nsu, authCode, intent.id],
      )).rows;
      const updated = await c.query(
        `UPDATE payment_intents
         SET status = 'paid', paid_at = now(), nsu = $3, auth_code = $4,
             updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, intentId, nsu, authCode]);
      return {
        intent: toPaymentIntent(updated.rows[0]),
        payment: toPayment(paymentRows[0]),
        alreadyPaid: false,
      };
    });
  }
  async refundPaymentIntent(tenantId: string, intentId: string) {
    return this.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM payment_intents
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [tenantId, intentId]);
      if (!rows[0]) return null;
      const intent = toPaymentIntent(rows[0]);
      if (intent.status !== "paid")
        throw conflict("Só cobrança paga pode ser estornada");
      const order = await this.lockOrder(c, tenantId, intent.orderId);
      if (!order || order.status !== "open")
        throw conflict(
          "Comanda já fechada; estorno após o fechamento não é suportado");
      await c.query(
        `UPDATE payments SET reversed_at = now()
         WHERE tenant_id = $1 AND payment_intent_id = $2
           AND reversed_at IS NULL`, [tenantId, intentId]);
      const updated = await c.query(
        `UPDATE payment_intents
         SET status = 'cancelled', refunded_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, intentId]);
      return toPaymentIntent(updated.rows[0]);
    });
  }

  async createFiscalDocument(
    tenantId: string, input: FiscalDocumentInput,
  ) {
    const { rows } = await this.pool.query(
      `INSERT INTO fiscal_documents
         (tenant_id, order_id, type, status, access_key, protocol,
          xml_ref, reason, total_cents, items, danfe_text, issued_at)
       SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
       WHERE EXISTS (SELECT 1 FROM orders
                     WHERE tenant_id = $1 AND id = $2)
       RETURNING *`,
      [tenantId, input.orderId, input.type, input.status,
       input.accessKey, input.protocol, input.xmlRef, input.reason,
       input.totalCents, JSON.stringify(input.items), input.danfeText,
       input.issuedAt]);
    return rows[0] ? toFiscalDocument(rows[0]) : null;
  }
  async getFiscalDocument(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM fiscal_documents
       WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
    return rows[0] ? toFiscalDocument(rows[0]) : null;
  }
  async listFiscalDocuments(tenantId: string, orderId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM fiscal_documents
       WHERE tenant_id = $1 AND order_id = $2
       ORDER BY created_at, id`, [tenantId, orderId]);
    return rows.map(toFiscalDocument);
  }
  async updateFiscalDocument(
    tenantId: string, id: string, patch: FiscalDocumentPatch,
  ) {
    const upd = buildUpdate(
      patch as Record<string, unknown>,
      { status: "status", accessKey: "access_key", protocol: "protocol",
        xmlRef: "xml_ref", reason: "reason", danfeText: "danfe_text",
        issuedAt: "issued_at", cancelledAt: "cancelled_at" }, 3,
    );
    if (!upd) return this.getFiscalDocument(tenantId, id);
    const { rows } = await this.pool.query(
      `UPDATE fiscal_documents SET ${upd.set}, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [tenantId, id, ...upd.values]);
    return rows[0] ? toFiscalDocument(rows[0]) : null;
  }

  async createPrintJob(tenantId: string, input: PrintJobInput) {
    const { rows } = await this.pool.query(
      `INSERT INTO print_jobs
         (tenant_id, order_id, kind, destination, content_text,
          content_base64)
       SELECT $1,$2,$3,$4,$5,$6
       WHERE $2::uuid IS NULL OR EXISTS (
         SELECT 1 FROM orders WHERE tenant_id = $1 AND id = $2)
       RETURNING *`,
      [tenantId, input.orderId, input.kind, input.destination,
       input.contentText, input.contentBase64]);
    return rows[0] ? toPrintJob(rows[0]) : null;
  }
  async getPrintJob(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM print_jobs WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id]);
    return rows[0] ? toPrintJob(rows[0]) : null;
  }
  async listPrintJobs(
    tenantId: string, filters: { status?: PrintJobStatus },
  ) {
    const values: unknown[] = [tenantId];
    let statusClause = "";
    if (filters.status !== undefined) {
      values.push(filters.status);
      statusClause = `AND status = $${values.length}`;
    }
    const { rows } = await this.pool.query(
      `SELECT * FROM print_jobs
       WHERE tenant_id = $1 ${statusClause}
       ORDER BY created_at DESC, id DESC`, values);
    return rows.map(toPrintJob);
  }
  async updatePrintJobStatus(
    tenantId: string, id: string, status: PrintJobStatus,
  ) {
    const { rows } = await this.pool.query(
      `UPDATE print_jobs
       SET status = $3,
           printed_at = CASE WHEN $3 = 'printed'
                             THEN now() ELSE printed_at END,
           updated_at = now()
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [tenantId, id, status]);
    return rows[0] ? toPrintJob(rows[0]) : null;
  }

  // ---- Plataforma/dashboard/admin/convites/reset (fase 5) ----
  // Mesma agregação do MemoryStore (src/analytics.ts): aqui só as
  // consultas das linhas cruas do período, sempre tenant-scoped.

  async setPlatformRole(userId: string, role: PlatformRole) {
    const { rows } = await this.pool.query(
      `UPDATE users SET platform_role = $2, updated_at = now()
       WHERE id = $1 RETURNING *`, [userId, role]);
    return rows[0] ? toUser(rows[0]) : null;
  }

  async getDashboard(
    tenantId: string, range: DashboardRange, tz: string, now: Date,
  ) {
    const period = dashboardPeriod(range, tz, now);
    const [closed, payments, closedItems, openItems, prep, open, tables] =
      await Promise.all([
        this.pool.query(
          `SELECT id, total_cents, change_cents, closed_at FROM orders
           WHERE tenant_id = $1 AND status = 'closed'
             AND closed_at >= $2 AND closed_at < $3`,
          [tenantId, period.previousFrom, period.to]),
        this.pool.query(
          `SELECT p.order_id, p.method, p.amount_cents FROM payments p
           JOIN orders o ON o.tenant_id = p.tenant_id AND o.id = p.order_id
           WHERE p.tenant_id = $1 AND o.status = 'closed'
             AND o.closed_at >= $2 AND o.closed_at < $3
             AND p.reversed_at IS NULL`,
          [tenantId, period.from, period.to]),
        this.pool.query(
          `SELECT i.product_id, i.product_name, i.quantity,
                  i.unit_price_cents
           FROM order_items i
           JOIN orders o ON o.tenant_id = i.tenant_id AND o.id = i.order_id
           WHERE i.tenant_id = $1 AND o.status = 'closed'
             AND o.closed_at >= $2 AND o.closed_at < $3
             AND i.status <> 'cancelled'`,
          [tenantId, period.from, period.to]),
        this.pool.query(
          `SELECT i.station, i.status FROM order_items i
           JOIN orders o ON o.tenant_id = i.tenant_id AND o.id = i.order_id
           WHERE i.tenant_id = $1 AND o.status = 'open'
             AND i.status <> 'cancelled'`, [tenantId]),
        this.pool.query(
          `SELECT started_at, ready_at FROM order_items
           WHERE tenant_id = $1 AND ready_at >= $2 AND ready_at < $3`,
          [tenantId, period.from, period.to]),
        this.pool.query(
          `SELECT COALESCE(sum(i.quantity * i.unit_price_cents), 0)::bigint
                    AS total_cents
           FROM orders o
           LEFT JOIN order_items i
             ON i.tenant_id = o.tenant_id AND i.order_id = o.id
            AND i.status <> 'cancelled'
           WHERE o.tenant_id = $1 AND o.status = 'open'
           GROUP BY COALESCE(o.parent_order_id, o.id)`, [tenantId]),
        this.pool.query(
          `SELECT status, active FROM dining_tables WHERE tenant_id = $1`,
          [tenantId]),
      ]);
    const session = await this.getCurrentCashSession(tenantId);
    const cash = session
      ? {
          open: true, sessionId: session.id,
          openedAt: session.openedAt.toISOString(),
          expectedCents: (await this.cashSummary(tenantId, session))
            .expectedCashCents,
        }
      : { open: false };
    return computeDashboard(range, tz, now, {
      closedOrders: (closed.rows as Row[]).map((r) => ({
        id: r.id, totalCents: r.total_cents,
        changeCents: r.change_cents, closedAt: r.closed_at,
      })),
      payments: (payments.rows as Row[]).map((r) => ({
        orderId: r.order_id, method: r.method,
        amountCents: r.amount_cents,
      })),
      closedItems: (closedItems.rows as Row[]).map((r) => ({
        productId: r.product_id, productName: r.product_name,
        quantity: r.quantity, unitPriceCents: r.unit_price_cents,
      })),
      openItems: (openItems.rows as Row[]).map((r) => ({
        station: r.station, status: r.status,
      })),
      prepItems: (prep.rows as Row[]).map((r) => ({
        startedAt: r.started_at, readyAt: r.ready_at,
      })),
      openOrders: (open.rows as Row[]).map((r) => ({
        totalCents: Number(r.total_cents),
      })),
      tables: (tables.rows as Row[]).map((r) => ({
        status: r.status, active: r.active,
      })),
      cash,
    });
  }

  async adminOverview(now: Date) {
    const windows = adminWindows(now);
    const [tenants, users, closed] = await Promise.all([
      this.pool.query("SELECT status, plan FROM tenants"),
      this.pool.query("SELECT count(*)::int AS n FROM users"),
      this.pool.query(
        `SELECT total_cents, closed_at FROM orders
         WHERE status = 'closed' AND closed_at >= $1 AND closed_at < $2`,
        [windows.last30From, windows.last30To]),
    ]);
    return computeAdminOverview({
      tenants: (tenants.rows as Row[]).map((r) => ({
        status: r.status, plan: r.plan,
      })),
      usersTotal: users.rows[0].n,
      closedLast30d: (closed.rows as Row[]).map((r) => ({
        totalCents: r.total_cents, closedAt: r.closed_at,
      })),
      now,
    });
  }

  private async queryAdminTenants(
    now: Date,
    opts: { tenantId?: string; filters?: AdminTenantFilters },
  ): Promise<{ raws: AdminTenantRaw[]; total: number }> {
    const windows = adminWindows(now);
    // $1/$2 da query principal são a janela de 30d; os filtros vêm
    // depois. A query de contagem não usa a janela, então os mesmos
    // filtros são montados com placeholders próprios ($1..).
    const filterValues: unknown[] = [];
    const clauses: string[] = [];
    const countClauses: string[] = [];
    const addFilter = (value: unknown, make: (ph: string) => string) => {
      filterValues.push(value);
      clauses.push(make(`$${filterValues.length + 2}`));
      countClauses.push(make(`$${filterValues.length}`));
    };
    if (opts.tenantId)
      addFilter(opts.tenantId, (ph) => `t.id = ${ph}`);
    const filters = opts.filters;
    if (filters?.search) {
      const escaped = filters.search.replace(/[%_\\]/g, "\\$&");
      addFilter(`%${escaped}%`,
        (ph) => `(t.name ILIKE ${ph} OR t.slug ILIKE ${ph})`);
    }
    if (filters?.status)
      addFilter(filters.status, (ph) => `t.status = ${ph}`);
    if (filters?.plan)
      addFilter(filters.plan, (ph) => `t.plan = ${ph}`);
    if (filters?.subscriptionStatus)
      addFilter(filters.subscriptionStatus, (ph) =>
        `(SELECT s.status FROM subscriptions s
          WHERE s.tenant_id = t.id
          ORDER BY (s.status = 'cancelada'), s.created_at DESC
          LIMIT 1) = ${ph}`);
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const values: unknown[] = [
      windows.last30From, windows.last30To, ...filterValues,
    ];
    let total = 0;
    if (filters) {
      const countWhere = countClauses.length
        ? `WHERE ${countClauses.join(" AND ")}` : "";
      const count = await this.pool.query(
        `SELECT count(*)::int AS n FROM tenants t ${countWhere}`,
        filterValues);
      total = count.rows[0].n;
    }
    let limitClause = "";
    if (filters) {
      values.push(filters.pageSize, (filters.page - 1) * filters.pageSize);
      limitClause =
        `LIMIT $${values.length - 1} OFFSET $${values.length}`;
    }
    const { rows } = await this.pool.query(
      `SELECT t.*,
         (SELECT u.id FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = t.id AND m.role = 'owner'
          ORDER BY m.created_at LIMIT 1) AS owner_id,
         (SELECT u.name FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = t.id AND m.role = 'owner'
          ORDER BY m.created_at LIMIT 1) AS owner_name,
         (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = t.id AND m.role = 'owner'
          ORDER BY m.created_at LIMIT 1) AS owner_email,
         (SELECT count(*)::int FROM memberships m
          WHERE m.tenant_id = t.id) AS members_count,
         (SELECT count(*)::int FROM dining_tables dt
          WHERE dt.tenant_id = t.id) AS tables_count,
         (SELECT count(*)::int FROM cameras cam
          WHERE cam.tenant_id = t.id) AS cameras_count,
         (SELECT p.name FROM subscriptions s
          JOIN plans p ON p.id = s.plan_id
          WHERE s.tenant_id = t.id
          ORDER BY (s.status = 'cancelada'), s.created_at DESC
          LIMIT 1) AS plan_name,
         (SELECT s.status FROM subscriptions s
          WHERE s.tenant_id = t.id
          ORDER BY (s.status = 'cancelada'), s.created_at DESC
          LIMIT 1) AS subscription_status,
         COALESCE((SELECT sum(o.total_cents)::bigint FROM orders o
                   WHERE o.tenant_id = t.id AND o.status = 'closed'), 0)
           AS sales_total_cents,
         GREATEST(t.created_at,
           COALESCE((SELECT max(o.updated_at) FROM orders o
                     WHERE o.tenant_id = t.id), t.created_at),
           COALESCE((SELECT max(a.created_at) FROM audit_log a
                     WHERE a.tenant_id = t.id), t.created_at))
           AS last_activity_at,
         COALESCE((SELECT sum(o.total_cents)::bigint FROM orders o
                   WHERE o.tenant_id = t.id AND o.status = 'closed'
                     AND o.closed_at >= $1 AND o.closed_at < $2), 0)
           AS sales_30d_cents
       FROM tenants t ${where}
       ORDER BY t.created_at DESC, t.name ${limitClause}`,
      values);
    const raws = (rows as Row[]).map((r): AdminTenantRaw => ({
      tenant: toTenant(r),
      owner: r.owner_id
        ? { id: r.owner_id, name: r.owner_name, email: r.owner_email }
        : null,
      membersCount: r.members_count,
      tablesCount: r.tables_count,
      camerasCount: r.cameras_count,
      planName: r.plan_name ?? null,
      subscriptionStatus: r.subscription_status ?? null,
      lastActivityAt: r.last_activity_at,
      sales30dCents: Number(r.sales_30d_cents),
      salesTotalCents: Number(r.sales_total_cents),
    }));
    return { raws, total: filters ? total : raws.length };
  }

  async listAdminTenants(filters: AdminTenantFilters, now: Date) {
    const { raws, total } = await this.queryAdminTenants(now, { filters });
    return { items: raws.map(toAdminTenantSummary), total };
  }

  async getAdminTenant(tenantId: string, now: Date) {
    const { raws } = await this.queryAdminTenants(now, { tenantId });
    if (!raws[0]) return null;
    const members = await this.listMembers(tenantId);
    return {
      ...toAdminTenantSummary(raws[0]),
      members: members.map((m) => ({
        userId: m.user.id, name: m.user.name,
        email: m.user.email, role: m.role,
      })),
      salesTotalCents: raws[0].salesTotalCents,
    };
  }

  async updateTenantAdmin(tenantId: string, patch: AdminTenantPatch) {
    const update = buildUpdate(
      patch as Record<string, unknown>,
      { status: "status", plan: "plan", trialEndsAt: "trial_ends_at" },
      2,
    );
    if (!update) return this.getTenant(tenantId);
    const { rows } = await this.pool.query(
      `UPDATE tenants SET ${update.set}, updated_at = now()
       WHERE id = $1 RETURNING *`, [tenantId, ...update.values]);
    return rows[0] ? toTenant(rows[0]) : null;
  }

  async createMemberInvite(tenantId: string, input: {
    email: string; role: Role; tokenHash: string;
    expiresAt: Date; createdBy: string;
  }) {
    return this.tx(async (c) => {
      // Só o link mais novo vale p/ o mesmo e-mail neste tenant.
      await c.query(
        `UPDATE member_invites SET revoked_at = now()
         WHERE tenant_id = $1 AND email = $2
           AND used_at IS NULL AND revoked_at IS NULL
           AND expires_at > now()`, [tenantId, input.email]);
      const { rows } = await c.query(
        `INSERT INTO member_invites
           (tenant_id, email, role, token_hash, expires_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [tenantId, input.email, input.role, input.tokenHash,
         input.expiresAt, input.createdBy]);
      return toMemberInvite(rows[0]);
    });
  }

  async listPendingMemberInvites(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM member_invites
       WHERE tenant_id = $1 AND used_at IS NULL AND revoked_at IS NULL
         AND expires_at > now()
       ORDER BY created_at DESC`, [tenantId]);
    return rows.map(toMemberInvite);
  }

  async getMemberInvite(tenantId: string, inviteId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM member_invites WHERE tenant_id = $1 AND id = $2`,
      [tenantId, inviteId]);
    return rows[0] ? toMemberInvite(rows[0]) : null;
  }

  async revokeMemberInvite(tenantId: string, inviteId: string) {
    const { rowCount } = await this.pool.query(
      `UPDATE member_invites SET revoked_at = now()
       WHERE tenant_id = $1 AND id = $2 AND used_at IS NULL
         AND revoked_at IS NULL AND expires_at > now()`,
      [tenantId, inviteId]);
    return (rowCount ?? 0) > 0;
  }

  async findMemberInviteByTokenHash(hash: string) {
    const { rows } = await this.pool.query(
      `SELECT i.*, t.name AS tenant_name, t.slug AS tenant_slug,
              t.status AS tenant_status, t.plan AS tenant_plan,
              t.trial_ends_at AS tenant_trial_ends_at,
              t.created_at AS tenant_created_at,
              t.updated_at AS tenant_updated_at
       FROM member_invites i JOIN tenants t ON t.id = i.tenant_id
       WHERE i.token_hash = $1`, [hash]);
    if (!rows[0]) return null;
    const r = rows[0] as Row;
    return {
      invite: toMemberInvite(r),
      tenant: {
        id: r.tenant_id, name: r.tenant_name, slug: r.tenant_slug,
        status: r.tenant_status, plan: r.tenant_plan,
        trialEndsAt: r.tenant_trial_ends_at,
        createdAt: r.tenant_created_at, updatedAt: r.tenant_updated_at,
      } as Tenant,
    };
  }

  async acceptMemberInvite(inviteId: string, userId: string) {
    return this.tx(async (c) => {
      const found = await c.query(
        "SELECT * FROM member_invites WHERE id = $1 FOR UPDATE",
        [inviteId]);
      if (!found.rows[0]) return null;
      const invite = toMemberInvite(found.rows[0]);
      if (invite.usedAt || invite.revokedAt ||
          invite.expiresAt.getTime() <= Date.now())
        return null;
      const existing = await c.query(
        `SELECT 1 FROM memberships WHERE tenant_id = $1 AND user_id = $2`,
        [invite.tenantId, userId]);
      if (existing.rows[0])
        throw conflict("Você já é membro deste estabelecimento");
      const membership = toMembership((await c.query(
        `INSERT INTO memberships (tenant_id, user_id, role)
         VALUES ($1,$2,$3) RETURNING *`,
        [invite.tenantId, userId, invite.role])).rows[0]);
      const updated = toMemberInvite((await c.query(
        `UPDATE member_invites SET used_at = now()
         WHERE id = $1 RETURNING *`, [inviteId])).rows[0]);
      return { invite: updated, membership };
    });
  }

  async consumeMemberInvite(inviteId: string) {
    const { rowCount } = await this.pool.query(
      `UPDATE member_invites SET used_at = now()
       WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL
         AND expires_at > now()`,
      [inviteId],
    );
    return (rowCount ?? 0) > 0;
  }

  async createPasswordReset(
    userId: string, tokenHash: string, expiresAt: Date,
  ) {
    return this.tx(async (c) => {
      // Só o link mais novo vale: invalida os anteriores não usados.
      await c.query(
        `UPDATE password_resets SET used_at = now()
         WHERE user_id = $1 AND used_at IS NULL`, [userId]);
      const { rows } = await c.query(
        `INSERT INTO password_resets (user_id, token_hash, expires_at)
         VALUES ($1,$2,$3) RETURNING *`, [userId, tokenHash, expiresAt]);
      return toPasswordReset(rows[0]);
    });
  }

  async findPasswordResetByTokenHash(hash: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM password_resets WHERE token_hash = $1", [hash]);
    return rows[0] ? toPasswordReset(rows[0]) : null;
  }

  async consumePasswordReset(resetId: string, newPasswordHash: string) {
    return this.tx(async (c) => {
      const found = await c.query(
        "SELECT * FROM password_resets WHERE id = $1 FOR UPDATE",
        [resetId]);
      if (!found.rows[0]) return false;
      const reset = toPasswordReset(found.rows[0]);
      if (reset.usedAt || reset.expiresAt.getTime() <= Date.now())
        return false;
      await c.query(
        "UPDATE password_resets SET used_at = now() WHERE id = $1",
        [resetId]);
      await c.query(
        `UPDATE users SET password_hash = $2, updated_at = now()
         WHERE id = $1`, [reset.userId, newPasswordHash]);
      // Reset derruba todas as sessões (refresh tokens) do usuário.
      await c.query(
        `UPDATE refresh_tokens SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL`, [reset.userId]);
      return true;
    });
  }

  // ---- 2FA TOTP do admin da plataforma (0013) ----

  async getUserTotp(userId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM user_totp WHERE user_id = $1", [userId]);
    return rows[0] ? toUserTotp(rows[0]) : null;
  }

  async savePendingTotp(userId: string, secretEncrypted: string) {
    const { rows } = await this.pool.query(
      `INSERT INTO user_totp (user_id, secret_encrypted)
       VALUES ($1,$2)
       ON CONFLICT (user_id) DO UPDATE SET
         secret_encrypted = EXCLUDED.secret_encrypted,
         enabled_at = NULL, last_used_step = NULL,
         updated_at = now()
       RETURNING *`, [userId, secretEncrypted]);
    return toUserTotp(rows[0]);
  }

  async enableTotp(
    userId: string, lastUsedStep: number, recoveryCodeHashes: string[],
  ) {
    return this.tx(async (c) => {
      const { rows } = await c.query(
        `UPDATE user_totp
         SET enabled_at = now(), last_used_step = $2, updated_at = now()
         WHERE user_id = $1 AND enabled_at IS NULL
         RETURNING user_id`, [userId, lastUsedStep]);
      if (!rows[0]) return false;
      await c.query(
        "DELETE FROM user_recovery_codes WHERE user_id = $1", [userId]);
      for (const codeHash of recoveryCodeHashes) {
        await c.query(
          `INSERT INTO user_recovery_codes (user_id, code_hash)
           VALUES ($1,$2)`, [userId, codeHash]);
      }
      return true;
    });
  }

  async recordTotpUse(userId: string, step: number) {
    // Anti-replay atômico: só avança p/ passo maior que o gravado.
    const { rowCount } = await this.pool.query(
      `UPDATE user_totp SET last_used_step = $2, updated_at = now()
       WHERE user_id = $1 AND enabled_at IS NOT NULL
         AND (last_used_step IS NULL OR last_used_step < $2)`,
      [userId, step]);
    return (rowCount ?? 0) > 0;
  }

  async consumeRecoveryCode(userId: string, codeHash: string) {
    const { rowCount } = await this.pool.query(
      `UPDATE user_recovery_codes SET used_at = now()
       WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
      [userId, codeHash]);
    return (rowCount ?? 0) > 0;
  }

  async countRecoveryCodes(userId: string) {
    const { rows } = await this.pool.query(
      `SELECT count(*)::int AS total FROM user_recovery_codes
       WHERE user_id = $1 AND used_at IS NULL`, [userId]);
    return rows[0]?.total ?? 0;
  }

  async replaceRecoveryCodes(
    userId: string, recoveryCodeHashes: string[],
  ) {
    await this.tx(async (c) => {
      await c.query(
        "DELETE FROM user_recovery_codes WHERE user_id = $1", [userId]);
      for (const codeHash of recoveryCodeHashes) {
        await c.query(
          `INSERT INTO user_recovery_codes (user_id, code_hash)
           VALUES ($1,$2)`, [userId, codeHash]);
      }
    });
  }

  async deleteUserTotp(userId: string) {
    return this.tx(async (c) => {
      await c.query(
        "DELETE FROM user_recovery_codes WHERE user_id = $1", [userId]);
      const { rowCount } = await c.query(
        "DELETE FROM user_totp WHERE user_id = $1", [userId]);
      return (rowCount ?? 0) > 0;
    });
  }

  async pruneRetention(input: {
    occupancyBefore: Date; resolvedAlertsBefore: Date;
    auditBefore: Date; now: Date;
  }): Promise<RetentionPruneResult> {
    const del = async (sql: string, params: unknown[]) => {
      const { rowCount } = await this.pool.query(sql, params);
      return rowCount ?? 0;
    };
    return {
      occupancyEvents: await del(
        "DELETE FROM occupancy_events WHERE created_at < $1",
        [input.occupancyBefore]),
      resolvedAlerts: await del(
        `DELETE FROM alerts
         WHERE status = 'resolved' AND resolved_at < $1`,
        [input.resolvedAlertsBefore]),
      auditLog: await del(
        "DELETE FROM audit_log WHERE created_at < $1",
        [input.auditBefore]),
      platformAuditLog: await del(
        "DELETE FROM platform_audit_log WHERE created_at < $1",
        [input.auditBefore]),
      // Refresh expirado não serve mais (revogado ou não); o
      // registro de reuso só importa enquanto o token valeria.
      expiredRefreshTokens: await del(
        "DELETE FROM refresh_tokens WHERE expires_at <= $1",
        [input.now]),
      expiredPasswordResets: await del(
        `DELETE FROM password_resets
         WHERE used_at IS NOT NULL OR expires_at <= $1`, [input.now]),
      expiredInvites: await del(
        `DELETE FROM member_invites
         WHERE used_at IS NOT NULL OR revoked_at IS NOT NULL
           OR expires_at <= $1`, [input.now]),
      expiredGoogleTickets: await del(
        `DELETE FROM google_login_tickets
         WHERE used_at IS NOT NULL OR expires_at <= $1`, [input.now]),
    };
  }

  // ---- Customização do tenant / preferências do usuário (0007) ----
  // Upsert parcial atômico: cada campo vai com uma flag "veio no
  // patch" p/ distinguir ausente (não mexe) de null (limpa). Sem
  // linha, INSERT usa os defaults da migration p/ o que não veio.

  async getTenantSettings(tenantId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM tenant_settings WHERE tenant_id = $1", [tenantId]);
    return rows[0] ? toTenantSettings(rows[0]) : null;
  }

  async upsertTenantSettings(tenantId: string, patch: TenantSettingsPatch) {
    const has = (v: unknown) => v !== undefined;
    const { rows } = await this.pool.query(
      `INSERT INTO tenant_settings (
         tenant_id, display_name, logo_url, accent_color, default_theme,
         density, service_fee_percent, qr_message, show_service_fee,
         suggested_tip_percent, menu_mode, pin_auto_lock_minutes,
         pizza_pricing_mode, discount_reason_threshold_percent,
         discount_reason_threshold_cents)
       VALUES ($1,
         CASE WHEN $2 THEN $3 ELSE NULL END,
         CASE WHEN $4 THEN $5 ELSE NULL END,
         CASE WHEN $6 THEN $7 ELSE 'verde' END,
         CASE WHEN $8 THEN $9 ELSE 'auto' END,
         CASE WHEN $10 THEN $11 ELSE 'comfortable' END,
         CASE WHEN $12 THEN $13 ELSE 10 END,
         CASE WHEN $14 THEN $15 ELSE NULL END,
         CASE WHEN $16 THEN $17 ELSE true END,
         CASE WHEN $18 THEN $19::integer ELSE NULL END,
         CASE WHEN $20 THEN $21::text ELSE 'collective' END,
         CASE WHEN $22 THEN $23::integer ELSE 5 END,
         CASE WHEN $24 THEN $25::text ELSE 'highest' END,
         CASE WHEN $26 THEN $27 ELSE 10 END,
         CASE WHEN $28 THEN $29::integer ELSE NULL END)
       ON CONFLICT (tenant_id) DO UPDATE SET
         display_name = CASE WHEN $2 THEN $3
           ELSE tenant_settings.display_name END,
         logo_url = CASE WHEN $4 THEN $5
           ELSE tenant_settings.logo_url END,
         accent_color = CASE WHEN $6 THEN $7
           ELSE tenant_settings.accent_color END,
         default_theme = CASE WHEN $8 THEN $9
           ELSE tenant_settings.default_theme END,
         density = CASE WHEN $10 THEN $11
           ELSE tenant_settings.density END,
         service_fee_percent = CASE WHEN $12 THEN $13
           ELSE tenant_settings.service_fee_percent END,
         qr_message = CASE WHEN $14 THEN $15
           ELSE tenant_settings.qr_message END,
         show_service_fee = CASE WHEN $16 THEN $17
           ELSE tenant_settings.show_service_fee END,
         suggested_tip_percent = CASE WHEN $18 THEN $19::integer
           ELSE tenant_settings.suggested_tip_percent END,
         menu_mode = CASE WHEN $20 THEN $21::text
           ELSE tenant_settings.menu_mode END,
         pin_auto_lock_minutes = CASE WHEN $22 THEN $23::integer
           ELSE tenant_settings.pin_auto_lock_minutes END,
         pizza_pricing_mode = CASE WHEN $24 THEN $25::text
           ELSE tenant_settings.pizza_pricing_mode END,
         discount_reason_threshold_percent = CASE WHEN $26 THEN $27
           ELSE tenant_settings.discount_reason_threshold_percent END,
         discount_reason_threshold_cents = CASE WHEN $28 THEN $29::integer
           ELSE tenant_settings.discount_reason_threshold_cents END,
         updated_at = now()
       RETURNING *`,
      [tenantId,
       has(patch.displayName), patch.displayName ?? null,
       has(patch.logoUrl), patch.logoUrl ?? null,
       has(patch.accentColor), patch.accentColor ?? null,
       has(patch.defaultTheme), patch.defaultTheme ?? null,
       has(patch.density), patch.density ?? null,
       has(patch.serviceFeePercent), patch.serviceFeePercent ?? null,
       has(patch.qrMessage), patch.qrMessage ?? null,
       has(patch.showServiceFee), patch.showServiceFee ?? null,
       has(patch.suggestedTipPercent), patch.suggestedTipPercent ?? null,
       has(patch.menuMode), patch.menuMode ?? null,
       has(patch.pinAutoLockMinutes), patch.pinAutoLockMinutes ?? null,
       has(patch.pizzaPricingMode), patch.pizzaPricingMode ?? null,
       has(patch.discountReasonThresholdPercent),
       patch.discountReasonThresholdPercent ?? null,
       has(patch.discountReasonThresholdCents),
       patch.discountReasonThresholdCents ?? null]);
    return toTenantSettings(rows[0]);
  }

  async getUserPreferences(userId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM user_preferences WHERE user_id = $1", [userId]);
    return rows[0] ? toUserPreferences(rows[0]) : null;
  }

  async upsertUserPreferences(userId: string, patch: UserPreferencesPatch) {
    const has = (v: unknown) => v !== undefined;
    const { rows } = await this.pool.query(
      `INSERT INTO user_preferences (
         user_id, theme, density, sidebar_collapsed)
       VALUES ($1,
         CASE WHEN $2 THEN $3 ELSE 'auto' END,
         CASE WHEN $4 THEN $5 ELSE NULL END,
         CASE WHEN $6 THEN $7 ELSE false END)
       ON CONFLICT (user_id) DO UPDATE SET
         theme = CASE WHEN $2 THEN $3 ELSE user_preferences.theme END,
         density = CASE WHEN $4 THEN $5
           ELSE user_preferences.density END,
         sidebar_collapsed = CASE WHEN $6 THEN $7
           ELSE user_preferences.sidebar_collapsed END,
         updated_at = now()
       RETURNING *`,
      [userId,
       has(patch.theme), patch.theme ?? null,
       has(patch.density), patch.density ?? null,
       has(patch.sidebarCollapsed), patch.sidebarCollapsed ?? null]);
    return toUserPreferences(rows[0]);
  }

  // ---- Câmeras/zonas/edge/ocupação/alertas (migration 0008) ----

  async listCameras(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM cameras WHERE tenant_id = $1
       ORDER BY lower(name), created_at`, [tenantId]);
    return rows.map(toCamera);
  }
  async getCamera(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM cameras WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toCamera(rows[0]) : null;
  }
  async createCamera(tenantId: string, input: CameraInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO cameras
           (tenant_id, name, area_id, rtsp_host, rtsp_path, secret_ref)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [tenantId, input.name, input.areaId, input.rtspHost,
         input.rtspPath, input.secretRef]);
      return toCamera(rows[0]);
    } catch (err) { mapUniqueViolation(err); }
  }
  async updateCamera(tenantId: string, id: string, patch: CameraPatch) {
    const update = buildUpdate(
      patch as Record<string, unknown>,
      { name: "name", areaId: "area_id", rtspHost: "rtsp_host",
        rtspPath: "rtsp_path", secretRef: "secret_ref" },
      3,
    );
    if (!update) return this.getCamera(tenantId, id);
    try {
      const { rows } = await this.pool.query(
        `UPDATE cameras SET ${update.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...update.values]);
      return rows[0] ? toCamera(rows[0]) : null;
    } catch (err) { mapUniqueViolation(err); }
  }
  async deleteCamera(tenantId: string, id: string) {
    // Zonas somem por CASCADE; ocupação/alertas perdem o vínculo.
    const { rowCount } = await this.pool.query(
      "DELETE FROM cameras WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return (rowCount ?? 0) > 0;
  }
  async setCameraStatus(
    tenantId: string, id: string, status: CameraStatus, at: Date,
  ) {
    const { rows } = await this.pool.query(
      `UPDATE cameras SET
         status_changed_at = CASE WHEN status <> $3 THEN $4
           ELSE status_changed_at END,
         status = $3,
         last_heartbeat_at = CASE WHEN $3 = 'online' THEN $4
           ELSE last_heartbeat_at END,
         updated_at = GREATEST($4, updated_at + interval '1 millisecond')
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [tenantId, id, status, at]);
    return rows[0] ? toCamera(rows[0]) : null;
  }

  async listCameraZones(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM camera_zones WHERE tenant_id = $1
       ORDER BY created_at`, [tenantId]);
    return rows.map(toCameraZone);
  }
  async getCameraZone(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM camera_zones WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toCameraZone(rows[0]) : null;
  }
  async createCameraZone(tenantId: string, input: CameraZoneInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO camera_zones (tenant_id, camera_id, table_id, polygon)
         VALUES ($1,$2,$3,$4::jsonb) RETURNING *`,
        [tenantId, input.cameraId, input.tableId,
         JSON.stringify(input.polygon)]);
      return toCameraZone(rows[0]);
    } catch (err) { mapUniqueViolation(err); }
  }
  async updateCameraZone(
    tenantId: string, id: string, patch: CameraZonePatch,
  ) {
    const sets: string[] = [];
    const values: unknown[] = [tenantId, id];
    const add = (column: string, value: unknown, cast = "") => {
      values.push(value);
      sets.push(`${column} = $${values.length}${cast}`);
    };
    if (patch.cameraId !== undefined) add("camera_id", patch.cameraId);
    if (patch.tableId !== undefined) add("table_id", patch.tableId);
    if (patch.polygon !== undefined)
      add("polygon", JSON.stringify(patch.polygon), "::jsonb");
    if (sets.length === 0) return this.getCameraZone(tenantId, id);
    try {
      const { rows } = await this.pool.query(
        `UPDATE camera_zones SET ${sets.join(", ")}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`, values);
      return rows[0] ? toCameraZone(rows[0]) : null;
    } catch (err) { mapUniqueViolation(err); }
  }
  async deleteCameraZone(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM camera_zones WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return (rowCount ?? 0) > 0;
  }

  async listEdgeDevices(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM edge_devices WHERE tenant_id = $1
       ORDER BY created_at DESC`, [tenantId]);
    return rows.map(toEdgeDevice);
  }
  async createEdgeDevice(tenantId: string, input: {
    name: string; tokenHash: string;
  }) {
    const { rows } = await this.pool.query(
      `INSERT INTO edge_devices (tenant_id, name, token_hash)
       VALUES ($1,$2,$3) RETURNING *`,
      [tenantId, input.name, input.tokenHash]);
    return toEdgeDevice(rows[0]);
  }
  async revokeEdgeDevice(tenantId: string, id: string, at: Date) {
    const { rows } = await this.pool.query(
      `UPDATE edge_devices
       SET revoked_at = COALESCE(revoked_at, $3)
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [tenantId, id, at]);
    return rows[0] ? toEdgeDevice(rows[0]) : null;
  }
  async findEdgeDeviceByTokenHash(hash: string) {
    const { rows } = await this.pool.query(
      `SELECT d.*, t.name AS tenant_name, t.slug AS tenant_slug,
              t.status AS tenant_status, t.plan AS tenant_plan,
              t.trial_ends_at AS tenant_trial_ends_at,
              t.created_at AS tenant_created_at,
              t.updated_at AS tenant_updated_at
       FROM edge_devices d JOIN tenants t ON t.id = d.tenant_id
       WHERE d.token_hash = $1`, [hash]);
    if (!rows[0]) return null;
    const r = rows[0] as Row;
    return {
      device: toEdgeDevice(r),
      tenant: {
        id: r.tenant_id, name: r.tenant_name, slug: r.tenant_slug,
        status: r.tenant_status, plan: r.tenant_plan,
        trialEndsAt: r.tenant_trial_ends_at,
        createdAt: r.tenant_created_at, updatedAt: r.tenant_updated_at,
      } as Tenant,
    };
  }
  async touchEdgeDevice(
    id: string, input: { version?: string | null; at: Date },
  ) {
    const { rows } = await this.pool.query(
      `UPDATE edge_devices SET last_seen_at = $2,
         version = CASE WHEN $3::text IS NOT NULL THEN $3 ELSE version END
       WHERE id = $1 RETURNING *`,
      [id, input.at, input.version ?? null]);
    return rows[0] ? toEdgeDevice(rows[0]) : null;
  }

  async listAlertRules(tenantId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM alert_rules WHERE tenant_id = $1", [tenantId]);
    return rows.map(toAlertRule);
  }
  async upsertAlertRules(tenantId: string, rules: AlertRuleSetting[]) {
    await this.tx(async (c) => {
      for (const rule of rules) {
        await c.query(
          `INSERT INTO alert_rules
             (tenant_id, type, enabled, threshold_minutes, severity)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (tenant_id, type) DO UPDATE SET
             enabled = EXCLUDED.enabled,
             threshold_minutes = EXCLUDED.threshold_minutes,
             severity = EXCLUDED.severity, updated_at = now()`,
          [tenantId, rule.type, rule.enabled, rule.thresholdMinutes,
           rule.severity]);
      }
    });
    return this.listAlertRules(tenantId);
  }

  async createOccupancyEvent(tenantId: string, input: {
    tableId: string;
    zoneId: string | null;
    cameraId: string | null;
    people: number;
    confidence: number;
    source: OccupancySource;
    at: Date;
  }) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO occupancy_events
           (tenant_id, table_id, zone_id, camera_id, people, confidence,
            source, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [tenantId, input.tableId, input.zoneId, input.cameraId,
         input.people, input.confidence, input.source, input.at]);
      return toOccupancyEvent(rows[0]);
    } catch (err) { mapUniqueViolation(err); }
  }
  async listLatestOccupancy(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT DISTINCT ON (table_id) * FROM occupancy_events
       WHERE tenant_id = $1
       ORDER BY table_id, created_at DESC, seq DESC`, [tenantId]);
    return rows.map(toOccupancyEvent);
  }
  async getOccupancyStates(tenantId: string): Promise<OccupancyState[]> {
    // since = início da sequência atual (vaga/com gente): primeiro
    // evento depois do último evento de categoria oposta à atual.
    const { rows } = await this.pool.query(
      `WITH latest AS (
         SELECT DISTINCT ON (table_id) * FROM occupancy_events
         WHERE tenant_id = $1
         ORDER BY table_id, created_at DESC, seq DESC
       ), bounds AS (
         SELECT l.table_id,
                COALESCE(MAX(e.seq) FILTER
                  (WHERE (e.people = 0) <> (l.people = 0)), 0)
                  AS boundary_seq
         FROM latest l
         LEFT JOIN occupancy_events e
           ON e.tenant_id = l.tenant_id AND e.table_id = l.table_id
         GROUP BY l.table_id
       ), streak AS (
         SELECT b.table_id, MIN(e.created_at) AS since
         FROM bounds b
         JOIN occupancy_events e
           ON e.tenant_id = $1 AND e.table_id = b.table_id
          AND e.seq > b.boundary_seq
         GROUP BY b.table_id
       )
       SELECT l.*, s.since FROM latest l
       JOIN streak s ON s.table_id = l.table_id`, [tenantId]);
    return (rows as Row[]).map((r) => ({
      tableId: r.table_id, zoneId: r.zone_id, cameraId: r.camera_id,
      people: r.people, confidence: Number(r.confidence),
      source: r.source, updatedAt: r.created_at, since: r.since,
    }));
  }

  async listAlerts(tenantId: string, statuses: AlertStatus[]) {
    const { rows } = await this.pool.query(
      `SELECT * FROM alerts
       WHERE tenant_id = $1 AND status = ANY($2::text[])
       ORDER BY created_at DESC`, [tenantId, statuses]);
    return rows.map(toTenantAlert);
  }
  async getAlert(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM alerts WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toTenantAlert(rows[0]) : null;
  }
  async createAlert(tenantId: string, input: TenantAlertInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO alerts
           (tenant_id, type, table_id, camera_id, ingredient_id,
            severity, message, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING *`,
        [tenantId, input.type, input.tableId, input.cameraId,
         input.ingredientId ?? null,
         input.severity, input.message, input.at]);
      return { alert: toTenantAlert(rows[0]), created: true };
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      // Dedupe sob corrida: já existe alerta aberto p/ o alvo.
      if (e.code === "23505" &&
          e.constraint?.includes("alerts_one_open")) {
        const { rows } = await this.pool.query(
          `SELECT * FROM alerts
           WHERE tenant_id = $1 AND type = $2
             AND table_id IS NOT DISTINCT FROM $3
             AND camera_id IS NOT DISTINCT FROM $4
             AND ingredient_id IS NOT DISTINCT FROM $5
             AND status IN ('active','acknowledged')`,
          [tenantId, input.type, input.tableId, input.cameraId,
           input.ingredientId ?? null]);
        if (rows[0])
          return { alert: toTenantAlert(rows[0]), created: false };
      }
      throw err;
    }
  }
  async updateAlert(
    tenantId: string, id: string, patch: TenantAlertPatch, at: Date,
  ) {
    const update = buildUpdate(
      patch as Record<string, unknown>,
      { status: "status", severity: "severity", message: "message",
        resolvedAt: "resolved_at", acknowledgedBy: "acknowledged_by",
        acknowledgedAt: "acknowledged_at",
        silencedUntil: "silenced_until" },
      4,
    );
    if (!update) return this.getAlert(tenantId, id);
    const { rows } = await this.pool.query(
      `UPDATE alerts SET ${update.set},
         updated_at = GREATEST($3, updated_at + interval '1 millisecond')
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [tenantId, id, at, ...update.values]);
    return rows[0] ? toTenantAlert(rows[0]) : null;
  }


  // ---- Delivery/estoque/financeiro (migration 0009) ----

  async listDeliveryChannels(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM delivery_channels WHERE tenant_id = $1 ORDER BY type`,
      [tenantId]);
    return rows.map(toDeliveryChannel);
  }
  async getDeliveryChannel(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM delivery_channels WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toDeliveryChannel(rows[0]) : null;
  }
  async getDeliveryChannelByType(
    tenantId: string, type: DeliveryChannelType,
  ) {
    const { rows } = await this.pool.query(
      `SELECT * FROM delivery_channels
       WHERE tenant_id = $1 AND type = $2`, [tenantId, type]);
    return rows[0] ? toDeliveryChannel(rows[0]) : null;
  }
  async createDeliveryChannel(
    tenantId: string, input: DeliveryChannelInput,
  ) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO delivery_channels
           (tenant_id, type, enabled, config, secret_ref)
         VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING *`,
        [tenantId, input.type, input.enabled,
         JSON.stringify(input.config), input.secretRef]);
      return toDeliveryChannel(rows[0]);
    } catch (err) { mapUniqueViolation(err); }
  }
  async updateDeliveryChannel(
    tenantId: string, id: string, patch: DeliveryChannelPatch,
  ) {
    const sets: string[] = [];
    const values: unknown[] = [tenantId, id];
    const add = (column: string, value: unknown, cast = "") => {
      values.push(value);
      sets.push(`${column} = $${values.length}${cast}`);
    };
    if (patch.enabled !== undefined) add("enabled", patch.enabled);
    if (patch.config !== undefined)
      add("config", JSON.stringify(patch.config), "::jsonb");
    if (patch.secretRef !== undefined) add("secret_ref", patch.secretRef);
    if (sets.length === 0) return this.getDeliveryChannel(tenantId, id);
    const { rows } = await this.pool.query(
      `UPDATE delivery_channels SET ${sets.join(", ")}, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 RETURNING *`, values);
    return rows[0] ? toDeliveryChannel(rows[0]) : null;
  }
  async deleteDeliveryChannel(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      `DELETE FROM delivery_channels c
       WHERE c.tenant_id = $1 AND c.id = $2
         AND NOT EXISTS (
           SELECT 1 FROM delivery_orders d
           WHERE d.tenant_id = c.tenant_id AND d.channel_id = c.id)`,
      [tenantId, id]);
    if ((rowCount ?? 0) > 0) return true;
    if (await this.getDeliveryChannel(tenantId, id))
      throw conflict(CHANNEL_IN_USE_MSG);
    return false;
  }
  async findDeliveryChannelByMerchant(
    type: DeliveryChannelType, merchantId: string,
  ) {
    const { rows } = await this.pool.query(
      `SELECT * FROM delivery_channels
       WHERE type = $1 AND enabled AND config->>'merchantId' = $2
       ORDER BY created_at LIMIT 2`, [type, merchantId]);
    // Ambíguo (2+ tenants, mesmo merchantId) = null: ver MemoryStore.
    return rows.length === 1 ? toDeliveryChannel(rows[0]) : null;
  }
  async findProprioChannelByPublicTokenHash(hash: string) {
    const { rows } = await this.pool.query(
      `SELECT c.*, t.name AS tenant_name, t.slug AS tenant_slug,
              t.status AS tenant_status, t.plan AS tenant_plan,
              t.trial_ends_at AS tenant_trial_ends_at,
              t.created_at AS tenant_created_at,
              t.updated_at AS tenant_updated_at
       FROM delivery_channels c JOIN tenants t ON t.id = c.tenant_id
       WHERE c.type = 'proprio' AND c.public_token_hash = $1`, [hash]);
    if (!rows[0]) return null;
    const r = rows[0] as Row;
    return {
      channel: toDeliveryChannel(r),
      tenant: {
        id: r.tenant_id, name: r.tenant_name, slug: r.tenant_slug,
        status: r.tenant_status, plan: r.tenant_plan,
        trialEndsAt: r.tenant_trial_ends_at,
        createdAt: r.tenant_created_at, updatedAt: r.tenant_updated_at,
      } as Tenant,
    };
  }
  async setDeliveryPublicTokenHash(tenantId: string, hash: string) {
    const { rows } = await this.pool.query(
      `INSERT INTO delivery_channels
         (tenant_id, type, enabled, config, public_token_hash)
       VALUES ($1,'proprio',true,'{}'::jsonb,$2)
       ON CONFLICT (tenant_id, type) DO UPDATE SET
         public_token_hash = EXCLUDED.public_token_hash,
         updated_at = now()
       RETURNING *`, [tenantId, hash]);
    return toDeliveryChannel(rows[0]);
  }

  private static CUSTOMER_SQL = `
    SELECT c.*,
      count(d.id) FILTER (WHERE d.status <> 'cancelled')::int
        AS orders_count,
      COALESCE(sum(o.total_cents) FILTER (
        WHERE d.status <> 'cancelled' AND o.status = 'closed'), 0)::bigint
        AS total_spent_cents,
      max(d.received_at) FILTER (WHERE d.status <> 'cancelled')
        AS last_order_at
    FROM customers c
    LEFT JOIN delivery_orders d
      ON d.tenant_id = c.tenant_id AND d.customer_id = c.id
    LEFT JOIN orders o
      ON o.tenant_id = d.tenant_id AND o.id = d.order_id`;
  async listCustomers(tenantId: string, q?: string) {
    const values: unknown[] = [tenantId];
    let filter = "";
    if (q && q.trim()) {
      // Escapa curingas do LIKE: busca literal, igual à memória.
      const escaped = q.trim().toLowerCase().replace(/[\\%_]/g, "\\$&");
      values.push(`%${escaped}%`);
      const digits = q.replace(/\D/g, "");
      values.push(digits);
      // Sem dígito na busca, telefone não casa: LIKE '%%' traria
      // todos os clientes (a busca por nome viraria listagem geral).
      filter = `AND (lower(c.name) LIKE $2 OR
        ($3 <> '' AND c.phone LIKE '%' || $3 || '%'))`;
    }
    const { rows } = await this.pool.query(
      `${PgStore.CUSTOMER_SQL}
       WHERE c.tenant_id = $1 ${filter}
       GROUP BY c.id ORDER BY lower(c.name)`, values);
    return rows.map(toCustomer);
  }
  async getCustomer(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      `${PgStore.CUSTOMER_SQL}
       WHERE c.tenant_id = $1 AND c.id = $2 GROUP BY c.id`,
      [tenantId, id]);
    return rows[0] ? toCustomer(rows[0]) : null;
  }
  async anonymizeCustomer(tenantId: string, id: string) {
    const done = await this.tx(async (c) => {
      const before = await c.query(
        `SELECT phone FROM customers
         WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
      const oldPhone = before.rows[0]?.phone as string | undefined;
      const { rows } = await c.query(
        `UPDATE customers
         SET name = $3, phone = $4, address = '{}'::jsonb,
             updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING id`,
        [tenantId, id, ANONYMIZED_CUSTOMER_NAME, anonymizedPhone(id)]);
      if (!rows[0]) return false;
      // Snapshots dos pedidos + nome na comanda: limpa o que
      // identifica; valores/status ficam (fiscal).
      await c.query(
        `UPDATE delivery_orders
         SET address = '{}'::jsonb, neighborhood = NULL, note = '',
             updated_at = now()
         WHERE tenant_id = $1 AND customer_id = $2`, [tenantId, id]);
      await c.query(
        `UPDATE orders o SET customer_name = $3
         FROM delivery_orders d
         WHERE d.tenant_id = o.tenant_id AND d.order_id = o.id
           AND d.tenant_id = $1 AND d.customer_id = $2`,
        [tenantId, id, ANONYMIZED_CUSTOMER_NAME]);
      // Fidelidade do mesmo telefone (0018): anonimiza junto.
      if (oldPhone) {
        await c.query(
          `UPDATE loyalty_accounts SET
             name = $3, phone = '0000' || rpad(substr(
               regexp_replace(id::text, '[^0-9]', '', 'g'), 1, 11),
               11, '0'),
             birthday = NULL, access_code_hash = NULL,
             updated_at = now()
           WHERE tenant_id = $1 AND phone = $2`,
          [tenantId, oldPhone, ANONYMIZED_CUSTOMER_NAME]);
        await c.query(
          `UPDATE orders SET customer_phone = '0000' || rpad(substr(
             regexp_replace(id::text, '[^0-9]', '', 'g'), 1, 11),
             11, '0')
           WHERE tenant_id = $1 AND customer_phone = $2`,
          [tenantId, oldPhone]);
        await c.query(
          `UPDATE coupon_redemptions SET phone = NULL
           WHERE tenant_id = $1 AND phone = $2`,
          [tenantId, oldPhone]);
      }
      return true;
    });
    return done ? this.getCustomer(tenantId, id) : null;
  }
  async listDeliveryOrdersByCustomer(
    tenantId: string, customerId: string,
  ) {
    const { rows } = await this.pool.query(
      `SELECT * FROM delivery_orders
       WHERE tenant_id = $1 AND customer_id = $2
       ORDER BY received_at DESC`, [tenantId, customerId]);
    return rows.map(toDeliveryOrder);
  }

  async listCouriers(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM couriers WHERE tenant_id = $1
       ORDER BY active DESC, lower(name)`, [tenantId]);
    return rows.map(toCourier);
  }
  async getCourier(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM couriers WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toCourier(rows[0]) : null;
  }
  async createCourier(tenantId: string, input: CourierInput) {
    const { rows } = await this.pool.query(
      `INSERT INTO couriers (tenant_id, name, phone, active)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [tenantId, input.name, input.phone, input.active]);
    return toCourier(rows[0]);
  }
  async updateCourier(tenantId: string, id: string, patch: CourierPatch) {
    const update = buildUpdate(
      patch as Record<string, unknown>,
      { name: "name", phone: "phone", active: "active" }, 3);
    if (!update) return this.getCourier(tenantId, id);
    const { rows } = await this.pool.query(
      `UPDATE couriers SET ${update.set}, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [tenantId, id, ...update.values]);
    return rows[0] ? toCourier(rows[0]) : null;
  }
  async deleteCourier(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM couriers WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return (rowCount ?? 0) > 0;
  }

  private async deliveryView(
    q: pg.Pool | pg.PoolClient, tenantId: string, id: string,
  ): Promise<DeliveryOrderView | null> {
    const { rows } = await q.query(
      "SELECT * FROM delivery_orders WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    if (!rows[0]) return null;
    const deliveryOrder = toDeliveryOrder(rows[0]);
    const order = await this.orderDetail(q, tenantId, deliveryOrder.orderId);
    if (!order) return null;
    let customer: Customer | null = null;
    if (deliveryOrder.customerId) {
      const found = await q.query(
        `${PgStore.CUSTOMER_SQL}
         WHERE c.tenant_id = $1 AND c.id = $2 GROUP BY c.id`,
        [tenantId, deliveryOrder.customerId]);
      customer = found.rows[0] ? toCustomer(found.rows[0]) : null;
    }
    let courier: Courier | null = null;
    if (deliveryOrder.courierId) {
      const found = await q.query(
        "SELECT * FROM couriers WHERE tenant_id = $1 AND id = $2",
        [tenantId, deliveryOrder.courierId]);
      courier = found.rows[0] ? toCourier(found.rows[0]) : null;
    }
    return { deliveryOrder, order, customer, courier };
  }
  async createDeliveryOrder(
    tenantId: string, input: CreateDeliveryOrderInput,
  ) {
    try {
      return await this.tx(async (c) => {
        // Idempotência do webhook: (canal, externalId) já existe.
        if (input.externalId) {
          const existing = await c.query(
            `SELECT id FROM delivery_orders
             WHERE tenant_id = $1 AND channel_id = $2 AND external_id = $3`,
            [tenantId, input.channel.id, input.externalId]);
          if (existing.rows[0]) {
            const view = await this.deliveryView(
              c, tenantId, existing.rows[0].id);
            return { view: view!, created: false };
          }
        }
        let benefitQuote: BenefitQuote | null = null;
        if (input.benefits) {
          await this.loyaltyLockTx(c, tenantId);
          benefitQuote = await this.quoteBenefitsTx(
            c, tenantId, input.benefits,
            input.benefitBaseCents ?? input.items.reduce(
              (sum, i) => sum + i.quantity * i.unitPriceCents, 0));
        }
        let customerId: string | null = null;
        if (input.customer) {
          const { rows } = await c.query(
            `INSERT INTO customers (tenant_id, name, phone, address)
             VALUES ($1,$2,$3,$4::jsonb)
             ON CONFLICT (tenant_id, phone) DO UPDATE SET
               name = EXCLUDED.name,
               address = CASE WHEN EXCLUDED.address <> '{}'::jsonb
                 THEN EXCLUDED.address ELSE customers.address END,
               updated_at = now()
             RETURNING id`,
            [tenantId, input.customer.name, input.customer.phone,
             JSON.stringify(input.customer.address)]);
          customerId = rows[0].id;
        }
        const orderRows = await c.query(
          `INSERT INTO orders
             (tenant_id, type, customer_name, customer_phone)
           VALUES ($1,'delivery',$2,$3) RETURNING *`,
          [tenantId, input.customer?.name ?? null,
           input.customer?.phone ?? null]);
        const order = toOrder(orderRows.rows[0]);
        for (const item of input.items)
          await this.insertItemTx(c, tenantId, order.id, item);
        const autoAccept = input.channel.config.autoAccept === true;
        // Código curto único por tenant: tenta até não colidir.
        let deliveryId: string | null = null;
        for (let attempt = 0; attempt < 10 && !deliveryId; attempt++) {
          // SAVEPOINT: colisão do código não aborta a transação toda.
          await c.query("SAVEPOINT delivery_code");
          try {
            const { rows } = await c.query(
              `INSERT INTO delivery_orders
                 (tenant_id, order_id, channel_id, channel_type,
                  external_id, customer_id, fulfillment, address,
                  neighborhood, delivery_fee_cents, channel_fee_percent,
                  payment_channel, payment_method, status,
                  estimated_minutes, code, tracking_token_hash, sandbox,
                  note, received_at, accepted_at, created_at, updated_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,
                       $14,$15,$16,$17,$18,$19,$20::timestamptz,
                       CASE WHEN $14 = 'accepted'
                         THEN $20::timestamptz END,
                       $20::timestamptz,$20::timestamptz)
               RETURNING id`,
              [tenantId, order.id, input.channel.id, input.channel.type,
               input.externalId, customerId, input.fulfillment,
               JSON.stringify(input.address), input.neighborhood,
               input.deliveryFeeCents,
               Math.round((input.channel.config.feePercent ?? 0) * 100) / 100,
               input.paymentChannel, input.paymentMethod,
               autoAccept ? "accepted" : "received",
               input.estimatedMinutes, newDeliveryCode(),
               input.trackingTokenHash, input.sandbox, input.note,
               input.at]);
            deliveryId = rows[0].id;
          } catch (err) {
            const e = err as { code?: string; constraint?: string };
            // Colisão só do código curto: tenta outro. External_id
            // repetido sob corrida cai no catch externo (idempotente).
            if (e.code === "23505" &&
                e.constraint?.includes("code") &&
                !e.constraint?.includes("external")) {
              await c.query("ROLLBACK TO SAVEPOINT delivery_code");
              continue;
            }
            throw err;
          }
        }
        if (!deliveryId) throw conflict("Não foi possível gerar o código");
        const view = await this.deliveryView(c, tenantId, deliveryId);
        if (input.benefits && benefitQuote && view) {
          view.loyalty = await this.applyQuoteToOrderTx(
            c, order, input.benefits, benefitQuote, false);
          view.order = (await this.orderDetail(
            c, tenantId, order.id))!;
        }
        return { view: view!, created: true };
      });
    } catch (err) {
      // Corrida do webhook: outro processo criou o mesmo external_id.
      const e = err as { code?: string; constraint?: string };
      if (e.code === "23505" && input.externalId &&
          e.constraint?.includes("external")) {
        const { rows } = await this.pool.query(
          `SELECT id FROM delivery_orders
           WHERE tenant_id = $1 AND channel_id = $2 AND external_id = $3`,
          [tenantId, input.channel.id, input.externalId]);
        if (rows[0]) {
          const view = await this.deliveryView(
            this.pool, tenantId, rows[0].id);
          if (view) return { view, created: false };
        }
      }
      throw err;
    }
  }
  async listDeliveryOrders(
    tenantId: string, statuses?: DeliveryStatus[],
  ) {
    const values: unknown[] = [tenantId];
    let filter = "";
    if (statuses && statuses.length > 0) {
      values.push(statuses);
      filter = "AND status = ANY($2::text[])";
    }
    const { rows } = await this.pool.query(
      `SELECT id FROM delivery_orders
       WHERE tenant_id = $1 ${filter}
       ORDER BY received_at DESC`, values);
    const views: DeliveryOrderView[] = [];
    for (const row of rows as Row[]) {
      const view = await this.deliveryView(this.pool, tenantId, row.id);
      if (view) views.push(view);
    }
    return views;
  }
  async getDeliveryOrder(tenantId: string, id: string) {
    return this.deliveryView(this.pool, tenantId, id);
  }
  async findDeliveryOrderByTrackingHash(tenantId: string, hash: string) {
    const { rows } = await this.pool.query(
      `SELECT id FROM delivery_orders
       WHERE tenant_id = $1 AND tracking_token_hash = $2`,
      [tenantId, hash]);
    return rows[0]
      ? this.deliveryView(this.pool, tenantId, rows[0].id) : null;
  }
  async transitionDeliveryOrder(
    tenantId: string, id: string,
    input: {
      to: DeliveryStatus; reason?: string | null; at: Date;
      adjustment?: AdjustmentInput | null;
    },
  ) {
    return this.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM delivery_orders
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, id]);
      if (!rows[0]) return null;
      const current = toDeliveryOrder(rows[0]);
      if (!isValidDeliveryTransition(
          current.status, input.to, current.fulfillment))
        throw conflict(
          `Transição inválida: pedido ${current.status} não pode ir ` +
          `para ${input.to}`,
          { from: current.status, to: input.to });
      const stampColumn: Partial<Record<DeliveryStatus, string>> = {
        accepted: "accepted_at", preparing: "preparing_at",
        ready: "ready_at", dispatched: "dispatched_at",
        delivered: "delivered_at", cancelled: "cancelled_at",
      };
      const column = stampColumn[input.to];
      await c.query(
        `UPDATE delivery_orders SET status = $3,
           ${column ? `${column} = $4,` : ""}
           cancel_reason = CASE WHEN $3 = 'cancelled' THEN $5
             ELSE cancel_reason END,
           updated_at = GREATEST($4, updated_at + interval '1 millisecond')
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id, input.to, input.at, input.reason ?? null]);

      const order = await this.lockOrder(c, tenantId, current.orderId);
      if (order && order.status === "open") {
        if (input.to === "cancelled") {
          await this.cancelOrderTx(c, tenantId, order,
            input.reason ?? null, input.adjustment);
        } else if (input.to === "delivered") {
          await c.query(
            `UPDATE order_items
             SET status = 'delivered', delivered_at = $3,
                 updated_at = now()
             WHERE tenant_id = $1 AND order_id = $2
               AND status NOT IN ('delivered','cancelled')`,
            [tenantId, order.id, input.at]);
          if (current.paymentChannel === "online") {
            const detail = await this.orderDetail(c, tenantId, order.id);
            const subtotal = detail!.itemsSubtotalCents;
            const discountCents = Math.min(
              order.discountCents, subtotal);
            const totalCents = subtotal - discountCents;
            await this.closeOrderTx(c, tenantId, order, {
              discountCents, discountPercent: null,
              serviceFeePercent: 0, serviceFeeCents: 0,
              subtotalCents: subtotal, totalCents,
              splitCount: 1, changeCents: 0,
              payments: totalCents > 0 ? [{
                method: current.paymentMethod ?? "other",
                amountCents: totalCents, provider: current.channelType,
                externalId: current.externalId,
              }] : [],
            });
          }
        }
      }
      return this.deliveryView(c, tenantId, id);
    });
  }
  async assignDeliveryCourier(
    tenantId: string, id: string, courierId: string | null,
  ) {
    if (courierId !== null && !(await this.getCourier(tenantId, courierId)))
      throw notFound("Entregador não encontrado");
    const { rows } = await this.pool.query(
      `UPDATE delivery_orders SET courier_id = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      [tenantId, id, courierId]);
    return rows[0]
      ? this.deliveryView(this.pool, tenantId, id) : null;
  }

  async listIngredients(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM ingredients WHERE tenant_id = $1
       ORDER BY lower(name)`, [tenantId]);
    return rows.map(toIngredient);
  }
  async getIngredient(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM ingredients WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toIngredient(rows[0]) : null;
  }
  async createIngredient(tenantId: string, input: IngredientInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO ingredients
           (tenant_id, name, unit, cost_millicents_per_unit,
            min_stock_quantity, active)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [tenantId, input.name, input.unit,
         input.costMillicentsPerUnit, input.minStockQuantity,
         input.active]);
      return toIngredient(rows[0]);
    } catch (err) { mapUniqueViolation(err); }
  }
  async updateIngredient(
    tenantId: string, id: string, patch: IngredientPatch,
  ) {
    const update = buildUpdate(
      patch as Record<string, unknown>,
      { name: "name", unit: "unit",
        costMillicentsPerUnit: "cost_millicents_per_unit",
        minStockQuantity: "min_stock_quantity", active: "active" }, 3);
    if (!update) return this.getIngredient(tenantId, id);
    try {
      const { rows } = await this.pool.query(
        `UPDATE ingredients SET ${update.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...update.values]);
      return rows[0] ? toIngredient(rows[0]) : null;
    } catch (err) { mapUniqueViolation(err); }
  }
  async deleteIngredient(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      `DELETE FROM ingredients i
       WHERE i.tenant_id = $1 AND i.id = $2
         AND NOT EXISTS (
           SELECT 1 FROM recipe_items r
           WHERE r.tenant_id = i.tenant_id AND r.ingredient_id = i.id)
         AND NOT EXISTS (
           SELECT 1 FROM option_recipe_items r
           WHERE r.tenant_id = i.tenant_id AND r.ingredient_id = i.id)
         AND NOT EXISTS (
           SELECT 1 FROM stock_movements m
           WHERE m.tenant_id = i.tenant_id AND m.ingredient_id = i.id)`,
      [tenantId, id]);
    if ((rowCount ?? 0) > 0) return true;
    if (await this.getIngredient(tenantId, id))
      throw conflict(INGREDIENT_IN_USE_MSG);
    return false;
  }

  async getRecipe(tenantId: string, productId: string) {
    const { rows } = await this.pool.query(
      `SELECT r.*, i.name AS ingredient_name, i.unit AS ingredient_unit,
              i.cost_millicents_per_unit
       FROM recipe_items r
       JOIN ingredients i
         ON i.tenant_id = r.tenant_id AND i.id = r.ingredient_id
       WHERE r.tenant_id = $1 AND r.product_id = $2
       ORDER BY lower(i.name)`, [tenantId, productId]);
    return rows.map(toRecipeItemView);
  }
  async replaceRecipe(
    tenantId: string, productId: string,
    items: Array<{ ingredientId: string; quantity: number }>,
  ) {
    return this.tx(async (c) => {
      const product = await c.query(
        `SELECT id FROM products
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [tenantId, productId]);
      if (!product.rows[0]) return null;
      for (const item of items) {
        const found = await c.query(
          "SELECT id FROM ingredients WHERE tenant_id = $1 AND id = $2",
          [tenantId, item.ingredientId]);
        if (!found.rows[0]) throw notFound("Insumo não encontrado");
        if (roundQty(item.quantity) <= 0)
          throw badRequest(
            "Quantidade da ficha técnica pequena demais (mínimo 0,001)");
      }
      await c.query(
        `DELETE FROM recipe_items
         WHERE tenant_id = $1 AND product_id = $2`,
        [tenantId, productId]);
      for (const item of items) {
        await c.query(
          `INSERT INTO recipe_items
             (tenant_id, product_id, ingredient_id, quantity)
           VALUES ($1,$2,$3,$4)`,
          [tenantId, productId, item.ingredientId,
           roundQty(item.quantity)]);
      }
      const { rows } = await c.query(
        `SELECT r.*, i.name AS ingredient_name,
                i.unit AS ingredient_unit, i.cost_millicents_per_unit
         FROM recipe_items r
         JOIN ingredients i
           ON i.tenant_id = r.tenant_id AND i.id = r.ingredient_id
         WHERE r.tenant_id = $1 AND r.product_id = $2
         ORDER BY lower(i.name)`, [tenantId, productId]);
      return rows.map(toRecipeItemView);
    });
  }

  async getOptionRecipe(tenantId: string, optionId: string) {
    const { rows } = await this.pool.query(
      `SELECT r.*, i.name AS ingredient_name, i.unit AS ingredient_unit,
              i.cost_millicents_per_unit
       FROM option_recipe_items r
       JOIN ingredients i
         ON i.tenant_id = r.tenant_id AND i.id = r.ingredient_id
       WHERE r.tenant_id = $1 AND r.option_id = $2
       ORDER BY lower(i.name)`, [tenantId, optionId]);
    return rows.map((r: Row): OptionRecipeItemView => ({
      tenantId: r.tenant_id, optionId: r.option_id,
      ingredientId: r.ingredient_id, quantity: Number(r.quantity),
      ingredientName: r.ingredient_name, unit: r.ingredient_unit,
      costMillicentsPerUnit: Number(r.cost_millicents_per_unit),
      costMillicents: Math.round(
        Number(r.quantity) * Number(r.cost_millicents_per_unit)),
    }));
  }
  async replaceOptionRecipe(
    tenantId: string, optionId: string,
    items: Array<{ ingredientId: string; quantity: number }>,
  ) {
    return this.tx(async (c) => {
      const option = await c.query(
        `SELECT id FROM modifier_options
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [tenantId, optionId]);
      if (!option.rows[0]) return null;
      for (const item of items) {
        const found = await c.query(
          "SELECT id FROM ingredients WHERE tenant_id = $1 AND id = $2",
          [tenantId, item.ingredientId]);
        if (!found.rows[0]) throw notFound("Insumo não encontrado");
        if (roundQty(item.quantity) <= 0)
          throw badRequest(
            "Quantidade da ficha técnica pequena demais (mínimo 0,001)");
      }
      await c.query(
        `DELETE FROM option_recipe_items
         WHERE tenant_id = $1 AND option_id = $2`,
        [tenantId, optionId]);
      for (const item of items)
        await c.query(
          `INSERT INTO option_recipe_items
             (tenant_id, option_id, ingredient_id, quantity)
           VALUES ($1,$2,$3,$4)`,
          [tenantId, optionId, item.ingredientId,
           roundQty(item.quantity)]);
      const { rows } = await c.query(
        `SELECT r.*, i.name AS ingredient_name,
                i.unit AS ingredient_unit, i.cost_millicents_per_unit
         FROM option_recipe_items r
         JOIN ingredients i
           ON i.tenant_id = r.tenant_id AND i.id = r.ingredient_id
         WHERE r.tenant_id = $1 AND r.option_id = $2
         ORDER BY lower(i.name)`, [tenantId, optionId]);
      return rows.map((r: Row): OptionRecipeItemView => ({
        tenantId: r.tenant_id, optionId: r.option_id,
        ingredientId: r.ingredient_id, quantity: Number(r.quantity),
        ingredientName: r.ingredient_name, unit: r.ingredient_unit,
        costMillicentsPerUnit: Number(r.cost_millicents_per_unit),
        costMillicents: Math.round(
          Number(r.quantity) * Number(r.cost_millicents_per_unit)),
      }));
    });
  }

  async createStockMovement(tenantId: string, input: {
    ingredientId: string;
    type: "entrada" | "ajuste" | "perda";
    quantity: number;
    totalCostCents?: number;
    reason: string;
    createdBy: string | null;
    at: Date;
  }) {
    return this.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM ingredients
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [tenantId, input.ingredientId]);
      if (!rows[0]) return null;
      const ingredient = toIngredient(rows[0]);
      const quantity = roundQty(input.quantity);
      if (quantity === 0)
        throw badRequest("Quantidade pequena demais (mínimo 0,001)");
      let unitCostMillicents = ingredient.costMillicentsPerUnit;
      let totalCostCents: number;
      let newCost = ingredient.costMillicentsPerUnit;
      let newStock: number;
      if (input.type === "entrada") {
        totalCostCents = input.totalCostCents ?? 0;
        unitCostMillicents = quantity > 0
          ? Math.round(totalCostCents * 1000 / quantity) : 0;
        // Custo médio ponderado; saldo <= 0 não pondera.
        newCost = ingredient.stockQuantity > 0
          ? Math.round(
              (ingredient.stockQuantity *
                 ingredient.costMillicentsPerUnit +
               quantity * unitCostMillicents) /
              (ingredient.stockQuantity + quantity))
          : unitCostMillicents;
        newStock = roundQty(ingredient.stockQuantity + quantity);
      } else if (input.type === "ajuste") {
        totalCostCents = Math.round(quantity * unitCostMillicents / 1000);
        newStock = roundQty(ingredient.stockQuantity + quantity);
      } else {
        totalCostCents = Math.round(quantity * unitCostMillicents / 1000);
        newStock = roundQty(ingredient.stockQuantity - quantity);
      }
      if (Math.abs(totalCostCents) > MAX_CENTS)
        throw badRequest(
          "Valor do movimento acima do limite suportado; confira " +
          "quantidade e custo do insumo");
      if (Math.abs(newStock) > MAX_STOCK_QUANTITY)
        throw badRequest("Saldo de estoque acima do limite suportado");
      const updated = await c.query(
        `UPDATE ingredients
         SET stock_quantity = $3, cost_millicents_per_unit = $4,
             updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, ingredient.id, newStock, newCost]);
      const movement = await c.query(
        `INSERT INTO stock_movements
           (tenant_id, ingredient_id, type, quantity,
            unit_cost_millicents, total_cost_cents, reason, created_by,
            created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [tenantId, ingredient.id, input.type, quantity,
         unitCostMillicents, totalCostCents, input.reason,
         input.createdBy, input.at]);
      return {
        ingredient: toIngredient(updated.rows[0]),
        movement: toStockMovement(movement.rows[0]),
      };
    });
  }
  async listStockMovements(tenantId: string, filters: {
    ingredientId?: string;
    type?: StockMovementType;
    from?: Date;
    to?: Date;
  }) {
    const where = ["tenant_id = $1"];
    const values: unknown[] = [tenantId];
    const add = (clause: string, value: unknown) => {
      values.push(value);
      where.push(clause.replace("?", `$${values.length}`));
    };
    if (filters.ingredientId !== undefined)
      add("ingredient_id = ?", filters.ingredientId);
    if (filters.type !== undefined) add("type = ?", filters.type);
    if (filters.from !== undefined) add("created_at >= ?", filters.from);
    if (filters.to !== undefined) add("created_at < ?", filters.to);
    const { rows } = await this.pool.query(
      `SELECT * FROM stock_movements WHERE ${where.join(" AND ")}
       ORDER BY created_at DESC, id DESC`, values);
    return rows.map(toStockMovement);
  }

  async listFinancialEntries(
    tenantId: string, filters: FinancialEntryFilters,
  ) {
    const where = ["tenant_id = $1"];
    const values: unknown[] = [tenantId];
    const add = (clause: string, value: unknown) => {
      values.push(value);
      where.push(clause.replace("?", `$${values.length}`));
    };
    if (filters.type !== undefined) add("type = ?", filters.type);
    if (filters.status === "open") where.push("paid_at IS NULL");
    if (filters.status === "paid") where.push("paid_at IS NOT NULL");
    if (filters.from !== undefined) add("due_date >= ?", filters.from);
    if (filters.to !== undefined) add("due_date <= ?", filters.to);
    if (filters.category !== undefined)
      add("lower(category) = lower(?)", filters.category);
    const { rows } = await this.pool.query(
      `SELECT * FROM financial_entries WHERE ${where.join(" AND ")}
       ORDER BY due_date, created_at DESC`, values);
    return rows.map(toFinancialEntry);
  }
  async getFinancialEntry(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM financial_entries
       WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
    return rows[0] ? toFinancialEntry(rows[0]) : null;
  }
  async createFinancialEntry(
    tenantId: string, input: FinancialEntryInput,
  ) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO financial_entries
           (tenant_id, type, category, description, amount_cents,
            due_date, paid_at, payment_method, origin, order_id,
            created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [tenantId, input.type, input.category, input.description,
         input.amountCents, input.dueDate, input.paidAt,
         input.paymentMethod, input.origin, input.orderId,
         input.createdBy]);
      return toFinancialEntry(rows[0]);
    } catch (err) { mapUniqueViolation(err); }
  }
  async updateFinancialEntry(
    tenantId: string, id: string, patch: FinancialEntryPatch,
  ) {
    const update = buildUpdate(
      patch as Record<string, unknown>,
      { type: "type", category: "category",
        description: "description", amountCents: "amount_cents",
        dueDate: "due_date", paidAt: "paid_at",
        paymentMethod: "payment_method", origin: "origin",
        orderId: "order_id" }, 3);
    if (!update) return this.getFinancialEntry(tenantId, id);
    try {
      const { rows } = await this.pool.query(
        `UPDATE financial_entries SET ${update.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...update.values]);
      return rows[0] ? toFinancialEntry(rows[0]) : null;
    } catch (err) { mapUniqueViolation(err); }
  }
  async deleteFinancialEntry(tenantId: string, id: string) {
    const { rowCount } = await this.pool.query(
      `DELETE FROM financial_entries
       WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
    return (rowCount ?? 0) > 0;
  }

  async listClosedOrderSales(tenantId: string, from: Date, to: Date) {
    const { rows } = await this.pool.query(
      `SELECT o.*, d.channel_type AS d_channel_type,
              d.fulfillment AS d_fulfillment,
              d.channel_fee_percent AS d_channel_fee_percent,
              d.delivery_fee_cents AS d_delivery_fee_cents
       FROM orders o
       LEFT JOIN delivery_orders d
         ON d.tenant_id = o.tenant_id AND d.order_id = o.id
       WHERE o.tenant_id = $1 AND o.status = 'closed'
         AND o.closed_at >= $2 AND o.closed_at < $3
       ORDER BY o.closed_at`, [tenantId, from, to]);
    return (rows as Row[]).map((r) => ({
      order: toOrder(r),
      delivery: r.d_channel_type ? {
        channelType: r.d_channel_type,
        fulfillment: r.d_fulfillment,
        channelFeePercent: Number(r.d_channel_fee_percent),
        deliveryFeeCents: r.d_delivery_fee_cents,
      } : null,
    }));
  }

  // ---- Painel do vendedor (migration 0010) ----

  async listPlans() {
    const { rows } = await this.pool.query(
      "SELECT * FROM plans ORDER BY price_cents, name");
    return (rows as Row[]).map(toPlan);
  }
  async getPlanById(id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM plans WHERE id = $1", [id]);
    return rows[0] ? toPlan(rows[0]) : null;
  }
  async getPlanBySlug(slug: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM plans WHERE slug = $1", [slug]);
    return rows[0] ? toPlan(rows[0]) : null;
  }
  async createPlan(input: PlanInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO plans
           (name, slug, price_cents, max_tables, max_users,
            max_tenants_per_owner, max_cameras, feature_delivery,
            feature_cameras, feature_estoque, feature_financeiro,
            feature_qr, grace_days, active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING *`,
        [input.name, input.slug, input.priceCents, input.limits.tables,
         input.limits.users, input.limits.tenantsPerOwner,
         input.limits.cameras, input.features.delivery,
         input.features.cameras, input.features.estoque,
         input.features.financeiro, input.features.qr,
         input.graceDays, input.active]);
      return toPlan(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }
  async updatePlan(id: string, patch: PlanPatch) {
    const update = buildUpdate(
      planColumns(patch) as Record<string, unknown>, PLAN_COLUMN_MAP, 2);
    if (!update) return this.getPlanById(id);
    try {
      const { rows } = await this.pool.query(
        `UPDATE plans SET ${update.set}, updated_at = now()
         WHERE id = $1 RETURNING *`, [id, ...update.values]);
      return rows[0] ? toPlan(rows[0]) : null;
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async getCurrentSubscription(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT s.*, row_to_json(p.*) AS plan_json
       FROM subscriptions s JOIN plans p ON p.id = s.plan_id
       WHERE s.tenant_id = $1
       ORDER BY (s.status = 'cancelada'), s.created_at DESC
       LIMIT 1`, [tenantId]);
    if (!rows[0]) return null;
    return {
      subscription: toSubscription(rows[0]),
      plan: toPlan(rows[0].plan_json as Row),
    };
  }
  async ensureTenantSubscription(tenantId: string, now: Date) {
    const tenant = await this.getTenant(tenantId);
    if (!tenant) return null;
    const existing = await this.getCurrentSubscription(tenantId);
    if (existing) return existing;
    // Legado sem assinatura: espelha tenants.plan/trial_ends_at,
    // igual ao backfill da migration 0010.
    let plan = await this.getPlanBySlug(tenant.plan) ??
      await this.getPlanBySlug("trial");
    if (!plan) plan = await this.createPlan(SEED_PLANS[0]!);
    const isTrial = plan.slug === "trial";
    const trialEndsAt = isTrial
      ? tenant.trialEndsAt ??
        new Date(tenant.createdAt.getTime() +
          TRIAL_DAYS * 24 * 3600 * 1000)
      : tenant.trialEndsAt;
    await this.createSubscription({
      tenantId, planId: plan.id,
      status: tenant.status === "suspended"
        ? "suspensa" : isTrial ? "trial" : "ativa",
      trialEndsAt,
      nextBillingAt: isTrial
        ? null : new Date(now.getTime() + 30 * 24 * 3600 * 1000),
      currentPeriodStart: now, graceDays: plan.graceDays,
      startedAt: tenant.createdAt,
    });
    return this.getCurrentSubscription(tenantId);
  }
  async createSubscription(input: SubscriptionInput) {
    const { rows } = await this.pool.query(
      `INSERT INTO subscriptions
         (tenant_id, plan_id, status, payment_method, trial_ends_at,
          next_billing_at, current_period_start, current_period_end,
          grace_days, started_at, cancelled_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [input.tenantId, input.planId, input.status,
       input.paymentMethod ?? null, input.trialEndsAt ?? null,
       input.nextBillingAt ?? null, input.currentPeriodStart ?? null,
       input.currentPeriodEnd ?? null, input.graceDays,
       input.startedAt ?? new Date(), input.cancelledAt ?? null]);
    return toSubscription(rows[0]);
  }
  async updateSubscription(id: string, patch: SubscriptionPatch) {
    const update = buildUpdate(
      patch as Record<string, unknown>,
      {
        planId: "plan_id", status: "status",
        paymentMethod: "payment_method", trialEndsAt: "trial_ends_at",
        nextBillingAt: "next_billing_at",
        currentPeriodStart: "current_period_start",
        currentPeriodEnd: "current_period_end",
        graceDays: "grace_days", startedAt: "started_at",
        cancelledAt: "cancelled_at",
      }, 2);
    if (!update) {
      const { rows } = await this.pool.query(
        "SELECT * FROM subscriptions WHERE id = $1", [id]);
      return rows[0] ? toSubscription(rows[0]) : null;
    }
    const { rows } = await this.pool.query(
      `UPDATE subscriptions SET ${update.set}, updated_at = now()
       WHERE id = $1 RETURNING *`, [id, ...update.values]);
    return rows[0] ? toSubscription(rows[0]) : null;
  }
  async listAllSubscriptions() {
    const { rows } = await this.pool.query(
      `SELECT s.*, row_to_json(p.*) AS plan_json,
              row_to_json(t.*) AS tenant_json
       FROM subscriptions s
       JOIN plans p ON p.id = s.plan_id
       JOIN tenants t ON t.id = s.tenant_id
       ORDER BY s.created_at`);
    return (rows as Row[]).map((r) => ({
      subscription: toSubscription(r),
      plan: toPlan(r.plan_json as Row),
      tenant: toTenant(r.tenant_json as Row),
    }));
  }
  async listAllTenants() {
    const { rows } = await this.pool.query("SELECT * FROM tenants");
    return (rows as Row[]).map(toTenant);
  }

  async createInvoice(input: InvoiceInput) {
    const { rows } = await this.pool.query(
      `INSERT INTO subscription_invoices
         (tenant_id, subscription_id, amount_cents, status, method,
          provider, external_id, description, payment_instructions,
          due_at, paid_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [input.tenantId, input.subscriptionId, input.amountCents,
       input.status ?? "aberta", input.method, input.provider,
       input.externalId, input.description, input.paymentInstructions,
       input.dueAt, input.paidAt ?? null]);
    return toInvoice(rows[0]);
  }
  async getInvoice(id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM subscription_invoices WHERE id = $1", [id]);
    return rows[0] ? toInvoice(rows[0]) : null;
  }
  async listInvoices(tenantId?: string) {
    const { rows } = tenantId
      ? await this.pool.query(
          `SELECT * FROM subscription_invoices WHERE tenant_id = $1
           ORDER BY created_at DESC`, [tenantId])
      : await this.pool.query(
          "SELECT * FROM subscription_invoices ORDER BY created_at DESC");
    return (rows as Row[]).map(toInvoice);
  }
  async updateInvoice(id: string, patch: InvoicePatch) {
    const update = buildUpdate(
      patch as Record<string, unknown>,
      {
        status: "status", method: "method", paidAt: "paid_at",
        dueAt: "due_at", description: "description",
      }, 2);
    if (!update) return this.getInvoice(id);
    const { rows } = await this.pool.query(
      `UPDATE subscription_invoices SET ${update.set}, updated_at = now()
       WHERE id = $1 RETURNING *`, [id, ...update.values]);
    return rows[0] ? toInvoice(rows[0]) : null;
  }
  async findInvoiceByExternalId(provider: string, externalId: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM subscription_invoices
       WHERE provider = $1 AND external_id = $2`,
      [provider, externalId]);
    return rows[0] ? toInvoice(rows[0]) : null;
  }
  async recordBillingWebhookEvent(
    provider: string, eventId: string, externalId: string | null,
  ) {
    const { rows } = await this.pool.query(
      `INSERT INTO billing_webhook_events (provider, event_id, external_id)
       VALUES ($1,$2,$3)
       ON CONFLICT (provider, event_id) DO NOTHING
       RETURNING id`, [provider, eventId, externalId]);
    return rows.length > 0;
  }

  async addPlatformAudit(
    actorId: string | null, action: string, tenantId: string | null,
    details: Record<string, unknown> = {},
  ) {
    try {
      await this.pool.query(
        `INSERT INTO platform_audit_log
           (actor_id, action, tenant_id, details)
         VALUES ($1,$2,$3,$4)`,
        [actorId, action, tenantId, JSON.stringify(details)]);
    } catch (err) {
      // Igual ao audit do tenant: registrar não derruba a ação feita.
      console.error(JSON.stringify({
        level: "error", msg: "falha ao gravar auditoria da plataforma",
        action,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }
  async listPlatformAudit(filters: PlatformAuditFilters) {
    const clauses: string[] = [];
    const values: unknown[] = [];
    if (filters.tenantId) {
      values.push(filters.tenantId);
      clauses.push(`a.tenant_id = $${values.length}`);
    }
    if (filters.action) {
      values.push(filters.action);
      clauses.push(`a.action = $${values.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const count = await this.pool.query(
      `SELECT count(*)::int AS n FROM platform_audit_log a ${where}`,
      values);
    values.push(filters.pageSize, (filters.page - 1) * filters.pageSize);
    const { rows } = await this.pool.query(
      `SELECT a.*, u.name AS actor_name, u.email AS actor_email,
              t.name AS tenant_name
       FROM platform_audit_log a
       LEFT JOIN users u ON u.id = a.actor_id
       LEFT JOIN tenants t ON t.id = a.tenant_id
       ${where}
       ORDER BY a.created_at DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const items: PlatformAuditEntry[] = (rows as Row[]).map((r) => ({
      id: r.id, actorId: r.actor_id ?? null,
      actorName: r.actor_name ?? null, actorEmail: r.actor_email ?? null,
      action: r.action, tenantId: r.tenant_id ?? null,
      tenantName: r.tenant_name ?? null,
      details: (r.details ?? {}) as Record<string, unknown>,
      createdAt: r.created_at,
    }));
    return { items, total: count.rows[0].n as number };
  }

  async addTenantNote(tenantId: string, authorId: string, body: string) {
    const { rows } = await this.pool.query(
      `INSERT INTO tenant_notes (tenant_id, author_id, body)
       VALUES ($1,$2,$3) RETURNING *,
         (SELECT name FROM users WHERE id = $2) AS author_name`,
      [tenantId, authorId, body]);
    return toTenantNote(rows[0]);
  }
  async listTenantNotes(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT n.*, u.name AS author_name FROM tenant_notes n
       LEFT JOIN users u ON u.id = n.author_id
       WHERE n.tenant_id = $1 ORDER BY n.created_at DESC`, [tenantId]);
    return (rows as Row[]).map(toTenantNote);
  }
  async deleteTenantNote(tenantId: string, noteId: string) {
    const { rowCount } = await this.pool.query(
      "DELETE FROM tenant_notes WHERE tenant_id = $1 AND id = $2",
      [tenantId, noteId]);
    return (rowCount ?? 0) > 0;
  }

  async tenantUsage(tenantId: string) {
    const { rows } = await this.pool.query(
      `SELECT
         (SELECT count(*)::int FROM dining_tables
          WHERE tenant_id = $1) AS tables,
         (SELECT count(*)::int FROM memberships
          WHERE tenant_id = $1) AS users,
         (SELECT count(*)::int FROM cameras
          WHERE tenant_id = $1) AS cameras,
         (SELECT count(*)::int FROM memberships
          WHERE role = 'owner' AND user_id = (
            SELECT user_id FROM memberships
            WHERE tenant_id = $1 AND role = 'owner'
            ORDER BY created_at LIMIT 1)) AS owner_tenants`,
      [tenantId]);
    const r = rows[0] as Row;
    return {
      tables: r.tables, users: r.users, cameras: r.cameras,
      ownerTenants: r.owner_tenants,
    };
  }
  async countOwnedTenants(userId: string) {
    const { rows } = await this.pool.query(
      `SELECT count(*)::int AS n FROM memberships
       WHERE user_id = $1 AND role = 'owner'`, [userId]);
    return rows[0].n as number;
  }
  async maxTenantsPerOwnerForUser(userId: string) {
    const { rows } = await this.pool.query(
      `SELECT p.max_tenants_per_owner AS lim
       FROM memberships m
       JOIN subscriptions s ON s.tenant_id = m.tenant_id
         AND s.status <> 'cancelada'
       JOIN plans p ON p.id = s.plan_id
       WHERE m.user_id = $1 AND m.role = 'owner'`, [userId]);
    if (rows.length === 0) {
      const trial = await this.getPlanBySlug("trial");
      return trial?.limits.tenantsPerOwner ?? null;
    }
    let best = 0;
    for (const r of rows as Row[]) {
      if (r.lim === null) return null;
      best = Math.max(best, Number(r.lim));
    }
    return best;
  }

  async listTenantIds() {
    const { rows } = await this.pool.query("SELECT id FROM tenants");
    return (rows as Row[]).map((r) => r.id as string);
  }

  // ---- Reservas e fila de espera (0017) ----

  async getReservationSettings(tenantId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM reservation_settings WHERE tenant_id = $1",
      [tenantId]);
    return rows[0] ? toReservationSettings(rows[0]) : null;
  }

  /** Upsert mesclado sob trava da linha do tenant (sem perder campo). */
  private async upsertReservationSettingsTx(
    c: pg.PoolClient, tenantId: string,
    patch: ReservationSettingsPatch & { publicTokenHash?: string },
  ): Promise<ReservationSettings> {
    await c.query(
      "SELECT id FROM tenants WHERE id = $1 FOR UPDATE", [tenantId]);
    const existing = await c.query(
      "SELECT * FROM reservation_settings WHERE tenant_id = $1",
      [tenantId]);
    const current = existing.rows[0]
      ? toReservationSettings(existing.rows[0])
      : { ...reservationSettingsDefaults(tenantId),
          updatedAt: new Date() };
    const clean = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined));
    const merged = { ...current, ...clean };
    const { rows } = await c.query(
      `INSERT INTO reservation_settings (
         tenant_id, reservations_enabled, waitlist_enabled, auto_confirm,
         capacity_people, slot_minutes, opens_at, closes_at, timezone,
         min_advance_minutes, max_advance_days, duration_minutes,
         tolerance_minutes, max_party_size, reminder_minutes_before,
         waitlist_avg_turn_minutes, public_token_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT (tenant_id) DO UPDATE SET
         reservations_enabled = EXCLUDED.reservations_enabled,
         waitlist_enabled = EXCLUDED.waitlist_enabled,
         auto_confirm = EXCLUDED.auto_confirm,
         capacity_people = EXCLUDED.capacity_people,
         slot_minutes = EXCLUDED.slot_minutes,
         opens_at = EXCLUDED.opens_at, closes_at = EXCLUDED.closes_at,
         timezone = EXCLUDED.timezone,
         min_advance_minutes = EXCLUDED.min_advance_minutes,
         max_advance_days = EXCLUDED.max_advance_days,
         duration_minutes = EXCLUDED.duration_minutes,
         tolerance_minutes = EXCLUDED.tolerance_minutes,
         max_party_size = EXCLUDED.max_party_size,
         reminder_minutes_before = EXCLUDED.reminder_minutes_before,
         waitlist_avg_turn_minutes = EXCLUDED.waitlist_avg_turn_minutes,
         public_token_hash = EXCLUDED.public_token_hash,
         updated_at = now()
       RETURNING *`,
      [tenantId, merged.reservationsEnabled, merged.waitlistEnabled,
       merged.autoConfirm, merged.capacityPeople, merged.slotMinutes,
       merged.opensAt, merged.closesAt, merged.timezone,
       merged.minAdvanceMinutes, merged.maxAdvanceDays,
       merged.durationMinutes, merged.toleranceMinutes,
       merged.maxPartySize, merged.reminderMinutesBefore,
       merged.waitlistAvgTurnMinutes, merged.publicTokenHash ?? null]);
    return toReservationSettings(rows[0]);
  }

  async upsertReservationSettings(
    tenantId: string, patch: ReservationSettingsPatch,
  ) {
    return this.tx((c) =>
      this.upsertReservationSettingsTx(c, tenantId, patch));
  }

  async setReservationPublicTokenHash(tenantId: string, hash: string) {
    return this.tx((c) => this.upsertReservationSettingsTx(
      c, tenantId, { publicTokenHash: hash }));
  }

  async findTenantByReservationPublicTokenHash(hash: string) {
    const { rows } = await this.pool.query(
      `SELECT s.*, t.name AS tenant_name, t.slug AS tenant_slug,
              t.status AS tenant_status, t.plan AS tenant_plan,
              t.trial_ends_at AS tenant_trial_ends_at,
              t.created_at AS tenant_created_at,
              t.updated_at AS tenant_updated_at
       FROM reservation_settings s JOIN tenants t ON t.id = s.tenant_id
       WHERE s.public_token_hash = $1`, [hash]);
    if (!rows[0]) return null;
    const r = rows[0] as Row;
    return {
      settings: toReservationSettings(r),
      tenant: {
        id: r.tenant_id, name: r.tenant_name, slug: r.tenant_slug,
        status: r.tenant_status, plan: r.tenant_plan,
        trialEndsAt: asDate(r.tenant_trial_ends_at),
        createdAt: asDate(r.tenant_created_at)!,
        updatedAt: asDate(r.tenant_updated_at)!,
      } as Tenant,
    };
  }

  /**
   * Trava de capacidade da janela: advisory lock por tenant
   * serializa criações/edições simultâneas do link público; a soma
   * é das reservas ativas sobrepostas (pendente segura lugar).
   */
  private async assertReservationCapacityTx(
    c: pg.PoolClient, tenantId: string,
    candidate: { reservedAt: Date; partySize: number; status: string;
                 phone: string },
    capacity: { capacityPeople: number; durationMinutes: number;
                overrideCapacity?: boolean },
    excludeId?: string,
  ) {
    if (candidate.status !== "pendente" &&
        candidate.status !== "confirmada")
      return;
    await c.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [`reservations:${tenantId}`]);
    const dup = await c.query(
      `SELECT id FROM reservations
       WHERE tenant_id = $1 AND phone = $2 AND reserved_at = $3
         AND status IN ('pendente', 'confirmada')
         AND ($4::uuid IS NULL OR id <> $4) LIMIT 1`,
      [tenantId, candidate.phone, candidate.reservedAt,
       excludeId ?? null]);
    if (dup.rows[0]) throw conflict(RESERVATION_DUPLICATE_MSG);
    if (capacity.overrideCapacity) return;
    const { rows } = await c.query(
      `SELECT COALESCE(SUM(party_size), 0)::int AS occupied
       FROM reservations
       WHERE tenant_id = $1
         AND status IN ('pendente', 'confirmada')
         AND reserved_at < $2::timestamptz +
               ($3 || ' minutes')::interval
         AND reserved_at + ($3 || ' minutes')::interval > $2
         AND ($4::uuid IS NULL OR id <> $4)`,
      [tenantId, candidate.reservedAt,
       String(capacity.durationMinutes), excludeId ?? null]);
    const occupied = Number(rows[0].occupied);
    if (occupied + candidate.partySize > capacity.capacityPeople)
      throw conflict(RESERVATION_CAPACITY_MSG, {
        capacityPeople: capacity.capacityPeople,
        occupiedPeople: occupied,
        remainingPeople: Math.max(
          0, capacity.capacityPeople - occupied),
      });
  }

  async createReservation(
    tenantId: string, input: ReservationInput,
    capacity: { capacityPeople: number; durationMinutes: number;
                overrideCapacity?: boolean },
  ) {
    try {
      return await this.tx(async (c) => {
        await this.assertReservationCapacityTx(
          c, tenantId, input, capacity);
        const { rows } = await c.query(
          `INSERT INTO reservations (
             tenant_id, reserved_at, party_size, customer_name, phone,
             status, table_id, code, tracking_token_hash, notes,
             source, created_by, confirmed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           RETURNING *`,
          [tenantId, input.reservedAt, input.partySize,
           input.customerName, input.phone, input.status, input.tableId,
           input.code, input.trackingTokenHash, input.notes,
           input.source, input.createdBy, input.confirmedAt]);
        return toReservation(rows[0]);
      });
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async listReservations(tenantId: string, filters: ReservationFilters) {
    const values: unknown[] = [tenantId];
    let where = "tenant_id = $1";
    if (filters.from) {
      values.push(filters.from);
      where += ` AND reserved_at >= $${values.length}`;
    }
    if (filters.to) {
      values.push(filters.to);
      where += ` AND reserved_at < $${values.length}`;
    }
    if (filters.statuses && filters.statuses.length > 0) {
      values.push(filters.statuses);
      where += ` AND status = ANY($${values.length})`;
    }
    const { rows } = await this.pool.query(
      `SELECT * FROM reservations WHERE ${where}
       ORDER BY reserved_at, created_at`, values);
    return rows.map(toReservation);
  }

  async getReservation(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM reservations WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toReservation(rows[0]) : null;
  }

  async findReservationByTrackingHash(tenantId: string, hash: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM reservations
       WHERE tenant_id = $1 AND tracking_token_hash = $2`,
      [tenantId, hash]);
    return rows[0] ? toReservation(rows[0]) : null;
  }

  async updateReservation(
    tenantId: string, id: string, patch: ReservationPatch,
    capacity: { capacityPeople: number; durationMinutes: number;
                overrideCapacity?: boolean },
  ) {
    try {
      return await this.tx(async (c) => {
        const found = await c.query(
          `SELECT * FROM reservations
           WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [tenantId, id]);
        if (!found.rows[0]) return null;
        const current = toReservation(found.rows[0]);
        const clean = Object.fromEntries(
          Object.entries(patch).filter(([, v]) => v !== undefined));
        const next = { ...current, ...clean };
        // Confirmar pendente (que já segurava lugar) não revalida
        // capacidade; só mudança de horário/grupo/telefone revalida.
        const capacityRelevant =
          next.reservedAt.getTime() !== current.reservedAt.getTime() ||
          next.partySize !== current.partySize ||
          next.phone !== current.phone ||
          ((current.status !== "pendente" &&
            current.status !== "confirmada") &&
           (next.status === "pendente" ||
            next.status === "confirmada"));
        if (capacityRelevant)
          await this.assertReservationCapacityTx(
            c, tenantId, next, capacity, id);
        const update = buildUpdate(clean as Record<string, unknown>, {
          reservedAt: "reserved_at", partySize: "party_size",
          customerName: "customer_name", phone: "phone",
          status: "status", tableId: "table_id", notes: "notes",
          confirmedAt: "confirmed_at", cancelledAt: "cancelled_at",
          noShowAt: "no_show_at", cancelReason: "cancel_reason",
        }, 3);
        if (!update) return current;
        const { rows } = await c.query(
          `UPDATE reservations SET ${update.set}, updated_at = now()
           WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [tenantId, id, ...update.values]);
        return toReservation(rows[0]);
      });
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async seatReservation(
    tenantId: string, id: string,
    input: { tableId: string; waiterId: string; at: Date },
  ) {
    try {
      return await this.tx(async (c) => {
        const found = await c.query(
          `SELECT * FROM reservations
           WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [tenantId, id]);
        if (!found.rows[0]) return null;
        const reservation = toReservation(found.rows[0]);
        if (reservation.status !== "pendente" &&
            reservation.status !== "confirmada")
          throw conflict("Reserva não está ativa para sentar");
        await c.query(
          `SELECT id FROM dining_tables
           WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [tenantId, input.tableId]);
        const existing = await this.openOrderOnTableTx(
          c, tenantId, input.tableId);
        if (existing)
          throw conflict(OPEN_ORDER_ON_TABLE_MSG,
            { orderId: existing.id });
        const orderRows = await c.query(
          `INSERT INTO orders
             (tenant_id, type, table_id, customer_name, waiter_id)
           VALUES ($1,'table',$2,$3,$4) RETURNING *`,
          [tenantId, input.tableId, reservation.customerName,
           input.waiterId]);
        const order = toOrder(orderRows.rows[0]);
        await this.setTableStatusTx(
          c, tenantId, input.tableId, "occupied");
        const { rows } = await c.query(
          `UPDATE reservations SET status = 'sentada', table_id = $3,
             order_id = $4, seated_at = $5,
             confirmed_at = COALESCE(confirmed_at, $5),
             updated_at = now()
           WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [tenantId, id, input.tableId, order.id, input.at]);
        return {
          reservation: toReservation(rows[0]),
          order: (await this.orderDetail(c, tenantId, order.id))!,
        };
      });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        const existing = await this.getOpenOrderForTable(
          tenantId, input.tableId);
        if (existing)
          throw conflict(OPEN_ORDER_ON_TABLE_MSG,
            { orderId: existing.order.id });
      }
      mapUniqueViolation(err);
    }
  }

  async createWaitlistEntry(
    tenantId: string, input: WaitlistEntryInput,
  ) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO waitlist_entries (
           tenant_id, customer_name, phone, party_size, source, code,
           tracking_token_hash, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [tenantId, input.customerName, input.phone, input.partySize,
         input.source, input.code, input.trackingTokenHash,
         input.notes, input.createdBy]);
      return toWaitlistEntry(rows[0]);
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async listWaitlistEntries(tenantId: string, statuses: WaitlistStatus[]) {
    const { rows } = await this.pool.query(
      `SELECT * FROM waitlist_entries
       WHERE tenant_id = $1 AND status = ANY($2)
       ORDER BY created_at, id`, [tenantId, statuses]);
    return rows.map(toWaitlistEntry);
  }

  async getWaitlistEntry(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM waitlist_entries WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return rows[0] ? toWaitlistEntry(rows[0]) : null;
  }

  async findWaitlistEntryByTrackingHash(tenantId: string, hash: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM waitlist_entries
       WHERE tenant_id = $1 AND tracking_token_hash = $2`,
      [tenantId, hash]);
    return rows[0] ? toWaitlistEntry(rows[0]) : null;
  }

  async updateWaitlistEntry(
    tenantId: string, id: string, patch: WaitlistEntryPatch,
  ) {
    try {
      const clean = Object.fromEntries(
        Object.entries(patch).filter(([, v]) => v !== undefined));
      const update = buildUpdate(clean as Record<string, unknown>, {
        customerName: "customer_name", phone: "phone",
        partySize: "party_size", status: "status", notes: "notes",
        calledAt: "called_at", cancelledAt: "cancelled_at",
      }, 3);
      if (!update) return this.getWaitlistEntry(tenantId, id);
      const { rows } = await this.pool.query(
        `UPDATE waitlist_entries SET ${update.set}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, ...update.values]);
      return rows[0] ? toWaitlistEntry(rows[0]) : null;
    } catch (err) {
      mapUniqueViolation(err);
    }
  }

  async seatWaitlistEntry(
    tenantId: string, id: string,
    input: { tableId: string; waiterId: string; at: Date },
  ) {
    try {
      return await this.tx(async (c) => {
        const found = await c.query(
          `SELECT * FROM waitlist_entries
           WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [tenantId, id]);
        if (!found.rows[0]) return null;
        const entry = toWaitlistEntry(found.rows[0]);
        if (entry.status !== "aguardando" && entry.status !== "chamado")
          throw conflict("Entrada da fila não está ativa para sentar");
        await c.query(
          `SELECT id FROM dining_tables
           WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [tenantId, input.tableId]);
        const existing = await this.openOrderOnTableTx(
          c, tenantId, input.tableId);
        if (existing)
          throw conflict(OPEN_ORDER_ON_TABLE_MSG,
            { orderId: existing.id });
        const orderRows = await c.query(
          `INSERT INTO orders
             (tenant_id, type, table_id, customer_name, waiter_id)
           VALUES ($1,'table',$2,$3,$4) RETURNING *`,
          [tenantId, input.tableId, entry.customerName, input.waiterId]);
        const order = toOrder(orderRows.rows[0]);
        await this.setTableStatusTx(
          c, tenantId, input.tableId, "occupied");
        const { rows } = await c.query(
          `UPDATE waitlist_entries SET status = 'sentado',
             table_id = $3, order_id = $4, seated_at = $5,
             updated_at = now()
           WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [tenantId, id, input.tableId, order.id, input.at]);
        return {
          entry: toWaitlistEntry(rows[0]),
          order: (await this.orderDetail(c, tenantId, order.id))!,
        };
      });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        const existing = await this.getOpenOrderForTable(
          tenantId, input.tableId);
        if (existing)
          throw conflict(OPEN_ORDER_ON_TABLE_MSG,
            { orderId: existing.order.id });
      }
      mapUniqueViolation(err);
    }
  }

  async createGuestNotification(
    tenantId: string, input: GuestNotificationInput,
  ) {
    const { rows } = await this.pool.query(
      `INSERT INTO guest_notifications (
         tenant_id, reservation_id, waitlist_entry_id, kind, status,
         phone, message, scheduled_at, recorded_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [tenantId, input.reservationId, input.waitlistEntryId, input.kind,
       input.status, input.phone, input.message, input.scheduledAt,
       input.recordedAt]);
    return toGuestNotification(rows[0]);
  }

  async listGuestNotifications(
    tenantId: string,
    filters: { reservationId?: string; waitlistEntryId?: string;
               kind?: GuestNotificationKind; limit?: number },
  ) {
    const values: unknown[] = [tenantId];
    let where = "tenant_id = $1";
    if (filters.reservationId) {
      values.push(filters.reservationId);
      where += ` AND reservation_id = $${values.length}`;
    }
    if (filters.waitlistEntryId) {
      values.push(filters.waitlistEntryId);
      where += ` AND waitlist_entry_id = $${values.length}`;
    }
    if (filters.kind) {
      values.push(filters.kind);
      where += ` AND kind = $${values.length}`;
    }
    values.push(filters.limit ?? 500);
    const { rows } = await this.pool.query(
      `SELECT * FROM guest_notifications WHERE ${where}
       ORDER BY created_at DESC LIMIT $${values.length}`, values);
    return rows.map(toGuestNotification);
  }

  async recordDueGuestReminders(tenantId: string, now: Date) {
    const { rowCount } = await this.pool.query(
      `UPDATE guest_notifications
       SET status = 'recorded', recorded_at = $2
       WHERE tenant_id = $1 AND kind = 'reminder'
         AND status = 'scheduled' AND scheduled_at <= $2`,
      [tenantId, now]);
    return rowCount ?? 0;
  }

  async cancelScheduledGuestReminders(
    tenantId: string, reservationId: string,
  ) {
    const { rowCount } = await this.pool.query(
      `UPDATE guest_notifications SET status = 'cancelled'
       WHERE tenant_id = $1 AND reservation_id = $2
         AND kind = 'reminder' AND status = 'scheduled'`,
      [tenantId, reservationId]);
    return rowCount ?? 0;
  }

  async audit(
    tenantId: string | null, userId: string | null, action: string,
    metadata: Record<string, unknown> = {},
  ) {
    try {
      await this.pool.query(
        `INSERT INTO audit_log (tenant_id, user_id, action, metadata)
         VALUES ($1,$2,$3,$4)`,
        [tenantId, userId, action, JSON.stringify(metadata)],
      );
    } catch (err) {
      // Auditoria é registro, não pode transformar uma ação já
      // concluída em "erro interno" (o usuário tentaria de novo).
      console.error(JSON.stringify({
        level: "error", msg: "falha ao gravar auditoria", action,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }

  // ---- Fidelidade e cupons (0018) ----
  // Advisory lock por tenant serializa aplicar/fechar com benefício
  // (limites do cupom e saldo não furam em corrida); conta é travada
  // FOR UPDATE ao debitar/creditar/expirar.

  private async loyaltyLockTx(c: pg.PoolClient, tenantId: string) {
    await c.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [`loyalty:${tenantId}`]);
  }
  private async loyaltyConfigTx(
    q: pg.Pool | pg.PoolClient, tenantId: string,
  ): Promise<LoyaltyConfig> {
    const { rows } = await q.query(
      "SELECT * FROM loyalty_settings WHERE tenant_id = $1",
      [tenantId]);
    return rows[0]
      ? toLoyaltySettings(rows[0])
      : loyaltySettingsDefaults(tenantId);
  }
  private async expireAccountTx(
    c: pg.PoolClient, account: LoyaltyAccount, now: Date,
  ): Promise<number> {
    const { rows } = await c.query(
      `SELECT id, remaining_points FROM loyalty_movements
       WHERE tenant_id = $1 AND account_id = $2
         AND remaining_points > 0 AND expires_at IS NOT NULL
         AND expires_at <= $3
       FOR UPDATE`,
      [account.tenantId, account.id, now]);
    const expired = (rows as Row[]).reduce(
      (sum, r) => sum + Number(r.remaining_points), 0);
    if (expired <= 0) return 0;
    await c.query(
      `UPDATE loyalty_movements SET remaining_points = 0
       WHERE tenant_id = $1 AND account_id = $2
         AND remaining_points > 0 AND expires_at IS NOT NULL
         AND expires_at <= $3`,
      [account.tenantId, account.id, now]);
    account.pointsBalance = Math.max(
      0, account.pointsBalance - expired);
    await c.query(
      `UPDATE loyalty_accounts
       SET points_balance = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [account.tenantId, account.id, account.pointsBalance]);
    await c.query(
      `INSERT INTO loyalty_movements
         (tenant_id, account_id, type, points, balance_after,
          reason, created_at)
       VALUES ($1,$2,'expiracao',$3,$4,'Pontos expirados',$5)`,
      [account.tenantId, account.id, -expired,
       account.pointsBalance, now]);
    return expired;
  }
  private async creditPointsTx(
    c: pg.PoolClient, account: LoyaltyAccount, points: number,
    input: { type: "ganho" | "ajuste"; orderId: string | null;
             reason: string | null; actorId: string | null;
             at: Date },
  ): Promise<LoyaltyMovement> {
    const settings = await this.loyaltyConfigTx(c, account.tenantId);
    account.pointsBalance += points;
    await c.query(
      `UPDATE loyalty_accounts
       SET points_balance = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [account.tenantId, account.id, account.pointsBalance]);
    const { rows } = await c.query(
      `INSERT INTO loyalty_movements
         (tenant_id, account_id, order_id, type, points,
          balance_after, remaining_points, expires_at, reason,
          created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$5,$7,$8,$9,$10)
       RETURNING *`,
      [account.tenantId, account.id, input.orderId, input.type,
       points, account.pointsBalance,
       pointsExpiryAt(settings, input.at), input.reason,
       input.actorId, input.at]);
    return toLoyaltyMovement(rows[0]);
  }
  private async debitPointsTx(
    c: pg.PoolClient, account: LoyaltyAccount, points: number,
    input: { type: "resgate" | "ajuste"; orderId: string | null;
             reason: string | null; actorId: string | null;
             at: Date },
  ): Promise<LoyaltyMovement> {
    // FIFO: consome os lotes mais antigos primeiro.
    const { rows: lots } = await c.query(
      `SELECT id, remaining_points FROM loyalty_movements
       WHERE tenant_id = $1 AND account_id = $2
         AND remaining_points > 0
       ORDER BY created_at, seq FOR UPDATE`,
      [account.tenantId, account.id]);
    let remaining = points;
    for (const lot of lots as Row[]) {
      if (remaining <= 0) break;
      const take = Math.min(Number(lot.remaining_points), remaining);
      await c.query(
        `UPDATE loyalty_movements
         SET remaining_points = remaining_points - $3
         WHERE tenant_id = $1 AND id = $2`,
        [account.tenantId, lot.id, take]);
      remaining -= take;
    }
    account.pointsBalance = Math.max(0, account.pointsBalance - points);
    await c.query(
      `UPDATE loyalty_accounts
       SET points_balance = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [account.tenantId, account.id, account.pointsBalance]);
    const { rows } = await c.query(
      `INSERT INTO loyalty_movements
         (tenant_id, account_id, order_id, type, points,
          balance_after, reason, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [account.tenantId, account.id, input.orderId, input.type,
       -points, account.pointsBalance, input.reason,
       input.actorId, input.at]);
    return toLoyaltyMovement(rows[0]);
  }
  private async upsertLoyaltyAccountTx(
    c: pg.PoolClient, tenantId: string,
    input: { phone: string; name: string | null;
             birthday: string | null },
  ): Promise<{ account: LoyaltyAccount; created: boolean;
               accessCode: string | null }> {
    const accessCode = newAccessCode();
    const { rows } = await c.query(
      `INSERT INTO loyalty_accounts
         (tenant_id, phone, name, birthday, access_code_hash)
       VALUES ($1,$2,$3,$4::date,$5)
       ON CONFLICT (tenant_id, phone) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, loyalty_accounts.name),
         birthday = COALESCE(EXCLUDED.birthday,
                             loyalty_accounts.birthday),
         updated_at = now()
       RETURNING *, birthday::text AS birthday_text,
                 (xmax = 0) AS inserted`,
      [tenantId, input.phone, input.name, input.birthday,
       hashOpaqueToken(accessCode)]);
    const created = rows[0].inserted === true;
    return {
      account: toLoyaltyAccount(rows[0]), created,
      accessCode: created ? accessCode : null,
    };
  }
  private async lockLoyaltyAccountByPhoneTx(
    c: pg.PoolClient, tenantId: string, phone: string,
  ): Promise<LoyaltyAccount | null> {
    const { rows } = await c.query(
      `SELECT *, birthday::text AS birthday_text
       FROM loyalty_accounts
       WHERE tenant_id = $1 AND phone = $2 FOR UPDATE`,
      [tenantId, phone]);
    return rows[0] ? toLoyaltyAccount(rows[0]) : null;
  }
  private async priorPurchasesTx(
    q: pg.Pool | pg.PoolClient, tenantId: string, phone: string,
    excludeOrderId?: string | null,
  ): Promise<number> {
    const { rows } = await q.query(
      `SELECT count(*)::bigint AS total FROM (
         SELECT o.id FROM orders o
         WHERE o.tenant_id = $1 AND o.customer_phone = $2
           AND o.status = 'closed'
           AND ($3::uuid IS NULL OR o.id <> $3)
         UNION
         SELECT d.order_id FROM delivery_orders d
         JOIN customers cu
           ON cu.tenant_id = d.tenant_id AND cu.id = d.customer_id
         WHERE d.tenant_id = $1 AND cu.phone = $2
           AND d.status = 'delivered'
           AND ($3::uuid IS NULL OR d.order_id <> $3)
       ) purchases`,
      [tenantId, phone, excludeOrderId ?? null]);
    const account = await q.query(
      `SELECT purchases_count FROM loyalty_accounts
       WHERE tenant_id = $1 AND phone = $2`, [tenantId, phone]);
    return Math.max(
      Number(rows[0].total),
      Number(account.rows[0]?.purchases_count ?? 0));
  }
  private async quoteBenefitsTx(
    c: pg.PoolClient, tenantId: string,
    benefits: OrderBenefitsInput, baseCents: number,
    excludeOrderId?: string | null,
  ): Promise<BenefitQuote> {
    const settings = await this.loyaltyConfigTx(c, tenantId);
    let coupon: Coupon | null = null;
    let usesTotal = 0;
    let usesByPhone = 0;
    if (benefits.couponCode) {
      const { rows } = await c.query(
        `SELECT cp.*,
           (SELECT count(*) FROM coupon_redemptions r
            WHERE r.tenant_id = cp.tenant_id AND r.coupon_id = cp.id
              AND r.status = 'active')::bigint AS redemption_count
         FROM coupons cp
         WHERE cp.tenant_id = $1 AND cp.code = $2`,
        [tenantId, normalizeCouponCode(benefits.couponCode)]);
      coupon = rows[0] ? toCoupon(rows[0]) : null;
      if (coupon) {
        const uses = await c.query(
          `SELECT
             count(*)::bigint AS total,
             count(*) FILTER (WHERE phone = $4)::bigint AS by_phone
           FROM coupon_redemptions
           WHERE tenant_id = $1 AND coupon_id = $2
             AND status = 'active'
             AND ($3::uuid IS NULL OR order_id <> $3)`,
          [tenantId, coupon.id, excludeOrderId ?? null,
           benefits.phone]);
        usesTotal = Number(uses.rows[0].total);
        usesByPhone = Number(uses.rows[0].by_phone);
      }
    }
    let account: LoyaltyAccount | null = null;
    if (benefits.phone) {
      account = await this.lockLoyaltyAccountByPhoneTx(
        c, tenantId, benefits.phone);
      if (account) await this.expireAccountTx(c, account, benefits.at);
    }
    return evaluateBenefits({
      settings, benefits, baseCents, coupon,
      couponUsesTotal: usesTotal, couponUsesByPhone: usesByPhone,
      account,
      priorPurchases: benefits.phone
        ? await this.priorPurchasesTx(
            c, tenantId, benefits.phone, excludeOrderId)
        : 0,
    });
  }
  private async applyQuoteToOrderTx(
    c: pg.PoolClient, order: Order, benefits: OrderBenefitsInput,
    quote: BenefitQuote, revealAccessCode: boolean,
  ): Promise<LoyaltyOrderSummary> {
    let account: LoyaltyAccount | null = null;
    let accessCode: string | null = null;
    if (benefits.phone) {
      const upserted = await this.upsertLoyaltyAccountTx(
        c, order.tenantId, {
          phone: benefits.phone,
          name: benefits.name ?? order.customerName,
          birthday: benefits.birthday,
        });
      account = upserted.account;
      if (upserted.created && revealAccessCode)
        accessCode = upserted.accessCode;
      order.customerPhone = benefits.phone;
      order.loyaltyAccountId = account.id;
      if (benefits.name) order.customerName = benefits.name;
    }
    if (quote.coupon) {
      order.couponId = quote.coupon.id;
      order.couponCode = quote.coupon.code;
      order.couponDiscountCents = quote.coupon.discountCents;
      await c.query(
        `INSERT INTO coupon_redemptions
           (tenant_id, coupon_id, order_id, loyalty_account_id,
            phone, channel, discount_cents, created_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [order.tenantId, quote.coupon.id, order.id,
         account?.id ?? null, benefits.phone, benefits.channel,
         quote.coupon.discountCents, benefits.actorId, benefits.at]);
    }
    if (quote.redeemPoints > 0) {
      account = account ?? await this.lockLoyaltyAccountByPhoneTx(
        c, order.tenantId, benefits.phone!);
      await this.debitPointsTx(c, account!, quote.redeemPoints, {
        type: "resgate", orderId: order.id,
        reason: "Resgate de pontos na comanda",
        actorId: benefits.actorId, at: benefits.at,
      });
      order.loyaltyPointsRedeemed = quote.redeemPoints;
      order.loyaltyDiscountCents = quote.loyaltyDiscountCents;
      order.loyaltyAccountId = account!.id;
    }
    order.discountCents += quote.totalDiscountCents;
    await c.query(
      `UPDATE orders SET
         customer_phone = $3, customer_name = $4,
         loyalty_account_id = $5, coupon_id = $6, coupon_code = $7,
         coupon_discount_cents = $8, loyalty_points_redeemed = $9,
         loyalty_discount_cents = $10, discount_cents = $11,
         updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [order.tenantId, order.id, order.customerPhone,
       order.customerName, order.loyaltyAccountId, order.couponId,
       order.couponCode, order.couponDiscountCents,
       order.loyaltyPointsRedeemed, order.loyaltyDiscountCents,
       order.discountCents]);
    return {
      accountId: account?.id ?? order.loyaltyAccountId,
      phone: order.customerPhone,
      couponCode: order.couponCode,
      couponDiscountCents: order.couponDiscountCents,
      redeemPoints: order.loyaltyPointsRedeemed,
      loyaltyDiscountCents: order.loyaltyDiscountCents,
      pointsEarned: order.loyaltyPointsEarned,
      pointsBalance: account?.pointsBalance ?? null,
      accessCode,
    };
  }
  private async reverseBenefitsTx(
    c: pg.PoolClient, order: Order,
    actorId: string | null, at: Date,
  ): Promise<void> {
    await c.query(
      `UPDATE coupon_redemptions
       SET status = 'reversed', reversed_at = $3
       WHERE tenant_id = $1 AND order_id = $2 AND status = 'active'`,
      [order.tenantId, order.id, at]);
    if (order.loyaltyPointsRedeemed > 0 && order.loyaltyAccountId) {
      const counts = await c.query(
        `SELECT
           count(*) FILTER (WHERE type = 'resgate')::bigint
             AS redeems,
           count(*) FILTER (WHERE type = 'ajuste' AND points > 0
             AND reason =
               'Estorno de pontos (comanda cancelada/removida)')
             ::bigint AS refunds
         FROM loyalty_movements
         WHERE tenant_id = $1 AND order_id = $2`,
        [order.tenantId, order.id]);
      if (Number(counts.rows[0].refunds) <
          Number(counts.rows[0].redeems)) {
        const { rows } = await c.query(
          `SELECT *, birthday::text AS birthday_text
           FROM loyalty_accounts
           WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [order.tenantId, order.loyaltyAccountId]);
        if (rows[0]) {
          const account = toLoyaltyAccount(rows[0]);
          await this.expireAccountTx(c, account, at);
          await this.creditPointsTx(
            c, account, order.loyaltyPointsRedeemed, {
              type: "ajuste", orderId: order.id,
              reason:
                "Estorno de pontos (comanda cancelada/removida)",
              actorId, at,
            });
        }
      }
    }
  }
  private async earnOnCloseTx(
    c: pg.PoolClient, order: Order, totalCents: number, at: Date,
    revealAccessCode: boolean,
  ): Promise<LoyaltyOrderSummary | null> {
    if (!order.customerPhone) return null;
    const settings = await this.loyaltyConfigTx(c, order.tenantId);
    const upserted = await this.upsertLoyaltyAccountTx(
      c, order.tenantId, {
        phone: order.customerPhone, name: order.customerName,
        birthday: null,
      });
    const account = upserted.account;
    await this.expireAccountTx(c, account, at);
    const already = await c.query(
      `SELECT id FROM loyalty_movements
       WHERE tenant_id = $1 AND order_id = $2 AND type = 'ganho'`,
      [order.tenantId, order.id]);
    if (already.rows.length === 0) {
      const points = earnPointsFor(settings, totalCents);
      if (points > 0) {
        await this.creditPointsTx(c, account, points, {
          type: "ganho", orderId: order.id,
          reason: "Pontos da compra", actorId: null, at,
        });
      }
      account.totalSpentCents += totalCents;
      account.purchasesCount += 1;
      account.lastPurchaseAt = at;
      await c.query(
        `UPDATE loyalty_accounts SET
           total_spent_cents = $3, purchases_count = $4,
           last_purchase_at = $5, updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [order.tenantId, account.id, account.totalSpentCents,
         account.purchasesCount, at]);
      order.loyaltyPointsEarned = points;
      await c.query(
        `UPDATE orders SET loyalty_account_id = $3,
           loyalty_points_earned = $4
         WHERE tenant_id = $1 AND id = $2`,
        [order.tenantId, order.id, account.id, points]);
    }
    order.loyaltyAccountId = account.id;
    return {
      accountId: account.id, phone: order.customerPhone,
      couponCode: order.couponCode,
      couponDiscountCents: order.couponDiscountCents,
      redeemPoints: order.loyaltyPointsRedeemed,
      loyaltyDiscountCents: order.loyaltyDiscountCents,
      pointsEarned: order.loyaltyPointsEarned,
      pointsBalance: account.pointsBalance,
      accessCode: upserted.created && revealAccessCode
        ? upserted.accessCode : null,
    };
  }

  async getLoyaltySettings(tenantId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM loyalty_settings WHERE tenant_id = $1",
      [tenantId]);
    return rows[0] ? toLoyaltySettings(rows[0]) : null;
  }
  private async upsertLoyaltySettingsTx(
    c: pg.PoolClient, tenantId: string,
    patch: LoyaltySettingsPatch & { publicTokenHash?: string },
  ): Promise<LoyaltySettings> {
    await c.query(
      "SELECT id FROM tenants WHERE id = $1 FOR UPDATE", [tenantId]);
    const current = await this.loyaltyConfigTx(c, tenantId);
    const clean = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined));
    const merged = { ...current, ...clean };
    const { rows } = await c.query(
      `INSERT INTO loyalty_settings (
         tenant_id, enabled, points_per_real, point_value_cents,
         min_redeem_points, points_expiry_days,
         allow_combine_coupon_points, public_token_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (tenant_id) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         points_per_real = EXCLUDED.points_per_real,
         point_value_cents = EXCLUDED.point_value_cents,
         min_redeem_points = EXCLUDED.min_redeem_points,
         points_expiry_days = EXCLUDED.points_expiry_days,
         allow_combine_coupon_points =
           EXCLUDED.allow_combine_coupon_points,
         public_token_hash = EXCLUDED.public_token_hash,
         updated_at = now()
       RETURNING *`,
      [tenantId, merged.enabled, merged.pointsPerReal,
       merged.pointValueCents, merged.minRedeemPoints,
       merged.pointsExpiryDays, merged.allowCombineCouponPoints,
       merged.publicTokenHash ?? null]);
    return toLoyaltySettings(rows[0]);
  }
  async upsertLoyaltySettings(
    tenantId: string, patch: LoyaltySettingsPatch,
  ) {
    return this.tx((c) =>
      this.upsertLoyaltySettingsTx(c, tenantId, patch));
  }
  async setLoyaltyPublicTokenHash(tenantId: string, hash: string) {
    return this.tx((c) => this.upsertLoyaltySettingsTx(
      c, tenantId, { publicTokenHash: hash }));
  }
  async findTenantByLoyaltyPublicTokenHash(hash: string) {
    const { rows } = await this.pool.query(
      `SELECT s.*, t.name AS tenant_name, t.slug AS tenant_slug,
              t.status AS tenant_status, t.plan AS tenant_plan,
              t.trial_ends_at AS tenant_trial_ends_at,
              t.created_at AS tenant_created_at,
              t.updated_at AS tenant_updated_at
       FROM loyalty_settings s JOIN tenants t ON t.id = s.tenant_id
       WHERE s.public_token_hash = $1`, [hash]);
    if (!rows[0]) return null;
    const r = rows[0] as Row;
    return {
      settings: toLoyaltySettings(r),
      tenant: {
        id: r.tenant_id, name: r.tenant_name, slug: r.tenant_slug,
        status: r.tenant_status, plan: r.tenant_plan,
        trialEndsAt: asDate(r.tenant_trial_ends_at),
        createdAt: asDate(r.tenant_created_at)!,
        updatedAt: asDate(r.tenant_updated_at)!,
      } as Tenant,
    };
  }

  private static COUPON_SQL = `
    SELECT cp.*,
      (SELECT count(*) FROM coupon_redemptions r
       WHERE r.tenant_id = cp.tenant_id AND r.coupon_id = cp.id
         AND r.status = 'active')::bigint AS redemption_count
    FROM coupons cp`;
  async listCoupons(tenantId: string) {
    const { rows } = await this.pool.query(
      `${PgStore.COUPON_SQL}
       WHERE cp.tenant_id = $1 ORDER BY lower(cp.code)`, [tenantId]);
    return rows.map(toCoupon);
  }
  async getCoupon(tenantId: string, id: string) {
    const { rows } = await this.pool.query(
      `${PgStore.COUPON_SQL}
       WHERE cp.tenant_id = $1 AND cp.id = $2`, [tenantId, id]);
    return rows[0] ? toCoupon(rows[0]) : null;
  }
  async createCoupon(tenantId: string, input: CouponInput) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO coupons (
           tenant_id, code, description, discount_type,
           discount_value, min_order_cents, starts_at, ends_at,
           total_limit, per_customer_limit, first_purchase_only,
           birthday_only, birthday_window, channels,
           restricted_phone, active, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
                 $15,$16,$17)
         RETURNING *, 0::bigint AS redemption_count`,
        [tenantId, normalizeCouponCode(input.code),
         input.description, input.discountType, input.discountValue,
         input.minOrderCents, input.startsAt, input.endsAt,
         input.totalLimit, input.perCustomerLimit,
         input.firstPurchaseOnly, input.birthdayOnly,
         input.birthdayWindow, input.channels, input.restrictedPhone,
         input.active, input.createdBy]);
      return toCoupon(rows[0]);
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === "23505" && e.constraint?.includes("coupons"))
        throw conflict(DUPLICATE_COUPON_MSG);
      throw err;
    }
  }
  async updateCoupon(
    tenantId: string, id: string, patch: CouponPatch,
  ) {
    const current = await this.getCoupon(tenantId, id);
    if (!current) return null;
    const clean = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined));
    const merged = { ...current, ...clean };
    try {
      const { rows } = await this.pool.query(
        `UPDATE coupons SET
           code = $3, description = $4, discount_type = $5,
           discount_value = $6, min_order_cents = $7,
           starts_at = $8, ends_at = $9, total_limit = $10,
           per_customer_limit = $11, first_purchase_only = $12,
           birthday_only = $13, birthday_window = $14,
           channels = $15, restricted_phone = $16, active = $17,
           updated_at = now()
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [tenantId, id, normalizeCouponCode(merged.code),
         merged.description, merged.discountType,
         merged.discountValue, merged.minOrderCents, merged.startsAt,
         merged.endsAt, merged.totalLimit, merged.perCustomerLimit,
         merged.firstPurchaseOnly, merged.birthdayOnly,
         merged.birthdayWindow, merged.channels,
         merged.restrictedPhone, merged.active]);
      return rows[0]
        ? { ...toCoupon(rows[0]),
            redemptionCount: current.redemptionCount }
        : null;
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === "23505" && e.constraint?.includes("coupons"))
        throw conflict(DUPLICATE_COUPON_MSG);
      throw err;
    }
  }
  async deleteCoupon(tenantId: string, id: string) {
    const current = await this.getCoupon(tenantId, id);
    if (!current) return false;
    if (current.redemptionCount > 0 ||
        (await this.pool.query(
          `SELECT id FROM coupon_redemptions
           WHERE tenant_id = $1 AND coupon_id = $2 LIMIT 1`,
          [tenantId, id])).rows.length > 0)
      throw conflict(
        "Cupom já foi usado; desative-o em vez de excluir");
    const { rowCount } = await this.pool.query(
      "DELETE FROM coupons WHERE tenant_id = $1 AND id = $2",
      [tenantId, id]);
    return (rowCount ?? 0) > 0;
  }

  async expireLoyaltyPoints(
    tenantId: string, now: Date, accountId?: string,
  ) {
    return this.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT *, birthday::text AS birthday_text
         FROM loyalty_accounts
         WHERE tenant_id = $1
           AND ($2::uuid IS NULL OR id = $2)
           AND EXISTS (SELECT 1 FROM loyalty_movements m
             WHERE m.tenant_id = loyalty_accounts.tenant_id
               AND m.account_id = loyalty_accounts.id
               AND m.remaining_points > 0
               AND m.expires_at IS NOT NULL AND m.expires_at <= $3)
         FOR UPDATE`,
        [tenantId, accountId ?? null, now]);
      let count = 0;
      for (const row of rows as Row[]) {
        const account = toLoyaltyAccount(row);
        if (await this.expireAccountTx(c, account, now) > 0)
          count += 1;
      }
      return count;
    });
  }
  async listLoyaltyAccounts(
    tenantId: string, filters: { q?: string; limit?: number },
  ) {
    await this.expireLoyaltyPoints(tenantId, new Date());
    const needle = filters.q?.trim() ?? "";
    const digits = needle.replace(/\D/g, "");
    const { rows } = await this.pool.query(
      `SELECT *, birthday::text AS birthday_text
       FROM loyalty_accounts
       WHERE tenant_id = $1
         AND ($2 = '' OR lower(coalesce(name,'')) LIKE
                '%' || lower($2) || '%'
              OR ($3 <> '' AND phone LIKE '%' || $3 || '%'))
       ORDER BY last_purchase_at DESC NULLS LAST, created_at DESC
       LIMIT $4`,
      [tenantId, needle, digits, filters.limit ?? 200]);
    return rows.map(toLoyaltyAccount);
  }
  async getLoyaltyAccount(tenantId: string, id: string) {
    await this.expireLoyaltyPoints(tenantId, new Date(), id);
    const { rows } = await this.pool.query(
      `SELECT *, birthday::text AS birthday_text
       FROM loyalty_accounts WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id]);
    return rows[0] ? toLoyaltyAccount(rows[0]) : null;
  }
  async getLoyaltyAccountByPhone(tenantId: string, phone: string) {
    const { rows } = await this.pool.query(
      `SELECT *, birthday::text AS birthday_text
       FROM loyalty_accounts WHERE tenant_id = $1 AND phone = $2`,
      [tenantId, phone]);
    if (!rows[0]) return null;
    await this.expireLoyaltyPoints(
      tenantId, new Date(), rows[0].id);
    const fresh = await this.pool.query(
      `SELECT *, birthday::text AS birthday_text
       FROM loyalty_accounts WHERE tenant_id = $1 AND phone = $2`,
      [tenantId, phone]);
    return fresh.rows[0] ? toLoyaltyAccount(fresh.rows[0]) : null;
  }
  async createLoyaltyAccount(tenantId: string, input: {
    phone: string; name: string | null; birthday: string | null;
    accessCodeHash: string;
  }) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO loyalty_accounts
           (tenant_id, phone, name, birthday, access_code_hash)
         VALUES ($1,$2,$3,$4::date,$5)
         RETURNING *, birthday::text AS birthday_text`,
        [tenantId, input.phone, input.name, input.birthday,
         input.accessCodeHash]);
      return toLoyaltyAccount(rows[0]);
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === "23505" &&
          e.constraint?.includes("loyalty_accounts"))
        throw conflict(DUPLICATE_LOYALTY_ACCOUNT_MSG);
      throw err;
    }
  }
  async updateLoyaltyAccount(tenantId: string, id: string, patch: {
    name?: string | null; birthday?: string | null;
  }) {
    const current = await this.getLoyaltyAccount(tenantId, id);
    if (!current) return null;
    const name = patch.name !== undefined ? patch.name : current.name;
    const birthday = patch.birthday !== undefined
      ? patch.birthday : current.birthday;
    const { rows } = await this.pool.query(
      `UPDATE loyalty_accounts
       SET name = $3, birthday = $4::date, updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING *, birthday::text AS birthday_text`,
      [tenantId, id, name, birthday]);
    return rows[0] ? toLoyaltyAccount(rows[0]) : null;
  }
  async setLoyaltyAccessCodeHash(
    tenantId: string, id: string, hash: string,
  ) {
    const { rows } = await this.pool.query(
      `UPDATE loyalty_accounts
       SET access_code_hash = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING *, birthday::text AS birthday_text`,
      [tenantId, id, hash]);
    return rows[0] ? toLoyaltyAccount(rows[0]) : null;
  }
  async listLoyaltyMovements(
    tenantId: string, accountId: string, limit = 100,
  ) {
    const { rows } = await this.pool.query(
      `SELECT * FROM loyalty_movements
       WHERE tenant_id = $1 AND account_id = $2
       ORDER BY created_at DESC, seq DESC LIMIT $3`,
      [tenantId, accountId, limit]);
    return rows.map(toLoyaltyMovement);
  }
  async adjustLoyaltyPoints(tenantId: string, accountId: string,
    input: { points: number; reason: string; actorId: string;
             at: Date }) {
    return this.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT *, birthday::text AS birthday_text
         FROM loyalty_accounts
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [tenantId, accountId]);
      if (!rows[0]) return null;
      const account = toLoyaltyAccount(rows[0]);
      await this.expireAccountTx(c, account, input.at);
      if (input.points < 0 &&
          -input.points > account.pointsBalance)
        throw conflict(
          "Ajuste maior que o saldo: saldo nunca fica negativo",
          { pointsBalance: account.pointsBalance });
      const movement = input.points > 0
        ? await this.creditPointsTx(c, account, input.points, {
            type: "ajuste", orderId: null, reason: input.reason,
            actorId: input.actorId, at: input.at,
          })
        : await this.debitPointsTx(c, account, -input.points, {
            type: "ajuste", orderId: null, reason: input.reason,
            actorId: input.actorId, at: input.at,
          });
      return { account, movement };
    });
  }
  async listLapsedLoyaltyAccounts(
    tenantId: string, days: number, now: Date,
  ) {
    await this.expireLoyaltyPoints(tenantId, now);
    const { rows } = await this.pool.query(
      `SELECT *, birthday::text AS birthday_text
       FROM loyalty_accounts
       WHERE tenant_id = $1 AND last_purchase_at IS NOT NULL
         AND last_purchase_at <= $2::timestamptz -
             ($3 || ' days')::interval
       ORDER BY last_purchase_at ASC`,
      [tenantId, now, String(days)]);
    return rows.map(toLoyaltyAccount);
  }

  async previewOrderBenefits(tenantId: string, input: {
    benefits: OrderBenefitsInput;
    baseCents: number;
    excludeOrderId?: string | null;
  }) {
    return this.tx((c) => this.quoteBenefitsTx(
      c, tenantId, input.benefits, input.baseCents,
      input.excludeOrderId));
  }
  async applyOrderBenefits(tenantId: string, orderId: string,
    input: { benefits: OrderBenefitsInput; baseCents: number }) {
    return this.tx(async (c) => {
      await this.loyaltyLockTx(c, tenantId);
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      if (order.couponId || order.loyaltyPointsRedeemed > 0)
        throw conflict(
          "Esta comanda já tem cupom/pontos aplicados; remova " +
          "antes de aplicar outro");
      const paid = await c.query(
        `SELECT COALESCE(sum(amount_cents),0)::bigint AS total
         FROM payments WHERE tenant_id = $1 AND order_id = $2
           AND reversed_at IS NULL`, [tenantId, orderId]);
      if (Number(paid.rows[0].total) > 0)
        throw conflict(
          "Comanda já tem pagamento registrado; benefício só " +
          "antes de pagar");
      const quote = await this.quoteBenefitsTx(
        c, tenantId, input.benefits, input.baseCents, orderId);
      const summary = await this.applyQuoteToOrderTx(
        c, order, input.benefits, quote,
        input.benefits.actorId !== null);
      const detail = (await this.orderDetail(c, tenantId, orderId))!;
      detail.loyalty = summary;
      return detail;
    });
  }
  async removeOrderBenefits(
    tenantId: string, orderId: string,
    input: { actorId: string | null; at: Date },
  ) {
    return this.tx(async (c) => {
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      const paid = await c.query(
        `SELECT COALESCE(sum(amount_cents),0)::bigint AS total
         FROM payments WHERE tenant_id = $1 AND order_id = $2
           AND reversed_at IS NULL`, [tenantId, orderId]);
      if (Number(paid.rows[0].total) > 0)
        throw conflict(
          "Comanda já tem pagamento registrado; não dá para " +
          "remover o benefício");
      await this.reverseBenefitsTx(c, order, input.actorId, input.at);
      await c.query(
        `UPDATE orders SET
           discount_cents = GREATEST(0, discount_cents -
             coupon_discount_cents - loyalty_discount_cents),
           coupon_id = NULL, coupon_code = NULL,
           coupon_discount_cents = 0, loyalty_points_redeemed = 0,
           loyalty_discount_cents = 0, updated_at = now()
         WHERE tenant_id = $1 AND id = $2`, [tenantId, orderId]);
      return this.orderDetail(c, tenantId, orderId);
    });
  }
  async identifyOrderCustomer(tenantId: string, orderId: string,
    input: { phone: string; name: string | null;
             birthday: string | null; revealAccessCode: boolean;
             at: Date }) {
    return this.tx(async (c) => {
      const order = await this.lockOrder(c, tenantId, orderId);
      if (!order) return null;
      if (order.status !== "open") throw conflict(ORDER_NOT_OPEN_MSG);
      const upserted = await this.upsertLoyaltyAccountTx(
        c, tenantId, {
          phone: input.phone,
          name: input.name ?? order.customerName,
          birthday: input.birthday,
        });
      await c.query(
        `UPDATE orders SET customer_phone = $3,
           loyalty_account_id = $4,
           customer_name = COALESCE($5, customer_name),
           updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, orderId, input.phone, upserted.account.id,
         input.name]);
      return {
        order: (await this.orderDetail(c, tenantId, orderId))!,
        account: upserted.account,
        accessCode: upserted.created && input.revealAccessCode
          ? upserted.accessCode : null,
        created: upserted.created,
      };
    });
  }

  // ---- Relatórios do dono + pacote do contador (0019) ----
  async getReportData(
    tenantId: string, from: Date, to: Date,
    fromDate: string, toDate: string,
  ): Promise<ReportRawData> {
    const ordersQ = await this.pool.query(
      `SELECT o.*, t.label AS table_label,
              d.channel_type AS d_channel_type,
              d.fulfillment AS d_fulfillment,
              d.channel_fee_percent AS d_channel_fee_percent,
              d.delivery_fee_cents AS d_delivery_fee_cents
       FROM orders o
       LEFT JOIN dining_tables t
         ON t.tenant_id = o.tenant_id AND t.id = o.table_id
       LEFT JOIN delivery_orders d
         ON d.tenant_id = o.tenant_id AND d.order_id = o.id
       WHERE o.tenant_id = $1
         AND ((o.status = 'closed' AND o.closed_at >= $2
               AND o.closed_at < $3)
           OR (o.status = 'cancelled' AND o.cancelled_at >= $2
               AND o.cancelled_at < $3))
       ORDER BY o.opened_at`, [tenantId, from, to]);
    const orders = (ordersQ.rows as Row[]).map((r) => ({
      order: toOrder(r),
      tableLabel: r.table_label ?? null,
      delivery: r.d_channel_type ? {
        channelType: r.d_channel_type,
        fulfillment: r.d_fulfillment,
        channelFeePercent: Number(r.d_channel_fee_percent),
        deliveryFeeCents: r.d_delivery_fee_cents,
      } : null,
    }));
    const orderIds = orders.map((o) => o.order.id);
    const itemsQ = await this.pool.query(
      `SELECT * FROM order_items
       WHERE tenant_id = $1
         AND (order_id = ANY($2::uuid[])
           OR (status = 'cancelled' AND cancelled_at >= $3
               AND cancelled_at < $4))
       ORDER BY created_at, id`, [tenantId, orderIds, from, to]);
    const items = await this.itemsWithSnapshots(
      this.pool, tenantId, itemsQ.rows);
    const paymentsQ = await this.pool.query(
      `SELECT * FROM payments
       WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])
       ORDER BY created_at, id`, [tenantId, orderIds]);
    const adjustmentsQ = await this.pool.query(
      `SELECT * FROM order_adjustments
       WHERE tenant_id = $1 AND created_at >= $2 AND created_at < $3
       ORDER BY created_at, id`, [tenantId, from, to]);
    const membersQ = await this.pool.query(
      `SELECT m.user_id, m.role, u.name
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = $1`, [tenantId]);
    const tablesQ = await this.pool.query(
      `SELECT count(*)::bigint AS total FROM dining_tables
       WHERE tenant_id = $1 AND active`, [tenantId]);
    const productsQ = await this.pool.query(
      `SELECT p.id, p.name, p.price_cents, p.active,
              (SELECT sum(r.quantity * i.cost_millicents_per_unit)
               FROM recipe_items r
               JOIN ingredients i
                 ON i.tenant_id = r.tenant_id
                AND i.id = r.ingredient_id
               WHERE r.tenant_id = p.tenant_id
                 AND r.product_id = p.id) AS recipe_cost
       FROM products p WHERE p.tenant_id = $1`, [tenantId]);
    const optionCostsQ = await this.pool.query(
      `SELECT r.option_id,
              sum(r.quantity * i.cost_millicents_per_unit) AS cost
       FROM option_recipe_items r
       JOIN ingredients i
         ON i.tenant_id = r.tenant_id AND i.id = r.ingredient_id
       WHERE r.tenant_id = $1
       GROUP BY r.option_id`, [tenantId]);
    const fiscalQ = await this.pool.query(
      `SELECT * FROM fiscal_documents
       WHERE tenant_id = $1
         AND ((COALESCE(issued_at, created_at) >= $2
               AND COALESCE(issued_at, created_at) < $3)
           OR (cancelled_at >= $2 AND cancelled_at < $3))
       ORDER BY created_at`, [tenantId, from, to]);
    const entriesQ = await this.pool.query(
      `SELECT * FROM financial_entries
       WHERE tenant_id = $1 AND due_date >= $2 AND due_date <= $3
       ORDER BY due_date, created_at`, [tenantId, fromDate, toDate]);
    const movementsQ = await this.pool.query(
      `SELECT * FROM stock_movements
       WHERE tenant_id = $1 AND created_at >= $2 AND created_at < $3
       ORDER BY created_at, id`, [tenantId, from, to]);
    const ingredientsQ = await this.pool.query(
      "SELECT * FROM ingredients WHERE tenant_id = $1", [tenantId]);
    const redemptionsQ = await this.pool.query(
      `SELECT r.*, c.code AS coupon_code
       FROM coupon_redemptions r
       LEFT JOIN coupons c
         ON c.tenant_id = r.tenant_id AND c.id = r.coupon_id
       WHERE r.tenant_id = $1 AND r.created_at >= $2
         AND r.created_at < $3
       ORDER BY r.created_at`, [tenantId, from, to]);
    const loyaltyQ = await this.pool.query(
      `SELECT * FROM loyalty_movements
       WHERE tenant_id = $1 AND created_at >= $2 AND created_at < $3
       ORDER BY created_at, seq`, [tenantId, from, to]);
    const optionRecipeCostMillicents: Record<string, number> = {};
    for (const r of optionCostsQ.rows as Row[])
      optionRecipeCostMillicents[r.option_id] = Number(r.cost);
    return {
      orders,
      items,
      payments: (paymentsQ.rows as Row[]).map(toPayment),
      adjustments: (adjustmentsQ.rows as Row[]).map(toOrderAdjustment),
      members: (membersQ.rows as Row[]).map((r) => ({
        userId: r.user_id, name: r.name, role: r.role,
      })),
      activeTables: Number(tablesQ.rows[0]?.total ?? 0),
      products: (productsQ.rows as Row[]).map((r) => ({
        id: r.id, name: r.name, priceCents: r.price_cents,
        active: r.active,
        recipeCostMillicents: r.recipe_cost === null ||
            r.recipe_cost === undefined
          ? null : Number(r.recipe_cost),
      })),
      optionRecipeCostMillicents,
      fiscalDocuments: (fiscalQ.rows as Row[]).map(toFiscalDocument),
      financialEntries: (entriesQ.rows as Row[]).map(toFinancialEntry),
      stockMovements: (movementsQ.rows as Row[]).map(toStockMovement),
      ingredients: (ingredientsQ.rows as Row[]).map(toIngredient),
      couponRedemptions: (redemptionsQ.rows as Row[]).map((r) => ({
        ...toCouponRedemption(r), couponCode: r.coupon_code ?? null,
      })),
      loyaltyMovements: (loyaltyQ.rows as Row[]).map(toLoyaltyMovement),
    };
  }
}
