import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

// Mensagens de validação em português (details do 400 vão p/ a tela).
z.config(z.locales.ptBR());
import {
  ApiError, badRequest, conflict, forbidden, notFound, unauthorized,
} from "./errors.js";
import {
  hashOpaqueToken, hashPassword, hashRefreshToken, newOpaqueToken,
  newRefreshToken, signAccessToken, signEventTicket,
  pinLookup, signImpersonationToken, signTotpChallenge,
  verifyAccessToken, verifyEventTicket, verifyImpersonationToken,
  verifyPassword, verifyTotpChallenge,
} from "./security.js";
import {
  decryptTotpSecret, encryptTotpSecret, hashRecoveryCode,
  looksLikeRecoveryCode, newRecoveryCode, newTotpSecret, totpUri,
  verifyTotpCode,
} from "./totp.js";
import {
  SANDBOX_BILLING_WEBHOOK_SECRET, SimulatedBillingProvider,
  addDays, assertPlanFeature, assertPlanLimit, assignPlan,
  computePlatformMetrics, evaluateBilling, payInvoice,
} from "./billing.js";
import { EventBus } from "./events.js";
import { evaluateAlerts, mergeAlertRules } from "./alerts.js";
import {
  SimulatedGuestNotifier, availabilitySlots, byArrival,
  dateWithinAdvance, estimatedWaitMinutes, newGuestCode,
  reservationSettingsDefaults, reservationTimeProblem,
  waitlistPositions, zonedDateTimeUtc,
  type ReservationConfig,
} from "./reservations.js";
import { isValidTimeZone } from "./analytics.js";
import {
  earnPointsFor, loyaltySettingsDefaults, newAccessCode,
  newReturnCouponCode, normalizeCouponCode, type LoyaltyConfig,
} from "./loyalty.js";
import {
  deliveryFeeForNeighborhood, isDeliveryOpen, nextDeliveryStatus,
  normalizePhone,
} from "./delivery.js";
import {
  addDaysToDateStr, buildFinanceCsv, computeAccounts, computeCashFlow,
  computeDre, computeSalesByChannel, financePeriod, zonedDateStr,
  type FinancePeriod,
} from "./finance.js";
import {
  REPORT_CSV_KINDS, buildAccountantPackage, buildReportCsv,
  buildZip, computeOwnerReports, previousPeriodOf,
  type ReportCsvKind,
} from "./reports.js";
import { LogEmailAdapter, type EmailAdapter } from "./email.js";
import {
  GoogleAuthError, GoogleIdTokenVerifier, buildGoogleAuthorizeUrl,
  decryptGoogleState, encryptGoogleState, googleAuthEnabled,
  newPkcePair, validateReturnOrigin,
  type GoogleAuthConfig, type GoogleAuthDeps, type GoogleIdentity,
  type GoogleStatePayload,
} from "./google-auth.js";
import {
  isNonPublicHost, isPrivateLanOrigin, primaryLanIp,
} from "./network.js";
import {
  SANDBOX_DELIVERY_WEBHOOK_SECRET, SANDBOX_WEBHOOK_SECRET,
  SimulatedFiscalProvider, SimulatedPixProvider,
  SimulatedTefProvider, buildDanfeHtml, buildDanfeText,
  buildEscPosReceipt, buildFiscalSnapshot, buildStaticPixBrCode,
  formatBillText, formatStationTicketText, isSimulatedProvider,
  verifyWebhookSignature, type FiscalConfigLike, type PrintWidth,
} from "./integrations.js";
import {
  ACCENT_COLORS, ALERT_SEVERITIES, ALERT_TYPES, BILLING_METHODS,
  CAMERA_STATUSES, DASHBOARD_RANGES, DELIVERY_CHANNEL_TYPES,
  DELIVERY_STATUSES, DENSITIES, FISCAL_DOCUMENT_TYPES, INGREDIENT_UNITS,
  MAX_CENTS, STOCK_MOVEMENT_TYPES, SUBSCRIPTION_STATUSES,
  INTEGRATION_TYPES, ITEM_STATUSES, MENU_MODES,
  PIZZA_PRICING_MODES, PRODUCT_KINDS,
  ORDER_STATUSES, ORDER_TYPES, PAYMENT_METHODS, PRINT_JOB_KINDS,
  PRINT_JOB_STATUSES, ROLES, STATIONS, TABLE_SHAPES,
  TABLE_STATUSES, TENANT_STATUSES, THEME_PREFERENCES,
  ACTIVE_WAITLIST_STATUSES, RESERVATION_STATUSES, WAITLIST_STATUSES,
  BENEFIT_CHANNELS, ADJUSTMENT_REASON_CODES,
  ADJUSTMENT_REASON_LABELS, ORDER_NOT_OPEN_MSG,
  tenantSettingsDefaults, userPreferencesDefaults,
  type AdminTenantPatch, type Area, type CashMovement, type CashSession,
  type Category, type DashboardRange, type MemberInvite,
  type DiningTable, type FiscalDocument, type FiscalDocumentType,
  type IntegrationType, type ItemStatus, type OrderDetailView,
  type MenuMode, type OrderItem, type OrderParticipant,
  type OrderType, type OrderView, type ParticipantMode, type Payment,
  type PaymentIntent, type PaymentMethod, type PrintJob,
  type PrintJobKind, type PrintJobStatus, type Product, type Role,
  type AccentColor, type Density, type Station, type Store,
  type TableShape, type TableStatus, type Tenant, type TenantIntegration,
  type TenantSettings, type ThemePreference, type User,
  type UserPreferences,
  type AlertRuleSetting, type AlertSeverity, type AlertType,
  type Camera, type CameraPatch, type CameraZone, type EdgeDevice,
  type OccupancyEvent, type TenantAlert,
  type Customer, type Courier, type DeliveryChannel,
  type DeliveryChannelType, type DeliveryOrderView, type DeliveryStatus,
  type FinancialEntry, type Ingredient, type IngredientUnit,
  type OrderItemInput, type RecipeItemView, type StockMovement,
  type ComboDefinition, type ModifierGroup, type ModifierOption,
  type PizzaPricingMode, type ProductKind,
  type StockMovementType,
  type BillingMethod, type InvoiceStatus, type Plan, type PlanFeature,
  type PlatformAuditEntry, type Subscription, type SubscriptionInvoice,
  type SubscriptionStatus, type TenantNote,
  type GuestNotification, type Reservation, type ReservationSettings,
  type ReservationStatus, type WaitlistEntry, type WaitlistStatus,
  type BenefitChannel, type BenefitQuote, type Coupon,
  type LoyaltyAccount, type LoyaltyMovement, type LoyaltySettings,
  type OrderBenefitsInput, type AdjustmentInput,
  type AdjustmentReasonCode,
} from "./store.js";

/**
 * Motor de alertas exposto na instância (testes injetam o relógio:
 * app.evaluateAlerts(tenantId, new Date(...))). Em produção quem
 * chama é o hook por evento + a varredura periódica.
 */
declare module "fastify" {
  interface FastifyInstance {
    evaluateAlerts: (
      tenantId: string, now?: Date,
    ) => Promise<TenantAlert[]>;
    /** Régua de cobrança (testes injetam o relógio). */
    evaluateBilling: (now?: Date) => Promise<{
      invoicesCreated: number; invoicesOverdue: number;
      trialsExpired: number; subscriptionsSuspended: number;
      tenantsSuspended: number;
    }>;
  }
}

export interface AppConfig {
  jwtSecret: string;
  accessTokenTtlSeconds?: number; // padrão 15 min
  refreshTokenTtlDays?: number;   // padrão 30 dias
  corsOrigins?: string[];         // padrão ["http://localhost:5173"]
  /** Segredo HMAC do webhook Pix (env PIX_WEBHOOK_SECRET no server). */
  pixWebhookSecret?: string;
  /**
   * Segredo HMAC do webhook de delivery (env DELIVERY_WEBHOOK_SECRET).
   * Ausente = segredo sandbox documentado, pedido marcado sandbox.
   */
  deliveryWebhookSecret?: string;
  /**
   * Bootstrap do admin da plataforma (env PLATFORM_ADMIN_EMAILS):
   * e-mails promovidos a platform_role='admin' SOMENTE no login
   * Google com e-mail verificado (migration 0014). Cadastro/login
   * por senha não promove. Case-insensitive. Sem endpoint público
   * de promoção; quem já é admin continua admin.
   */
  platformAdminEmails?: string[];
  /**
   * Login com Google (env GOOGLE_* no server). Ausente/incompleto
   * = desligado: /auth/google/config devolve {enabled:false} e o
   * start responde 503 google_not_configured.
   */
  googleAuth?: GoogleAuthConfig;
  /**
   * Dependências injetáveis do Google (testes): troca do code e
   * busca do JWKS sem rede. Produção usa os endpoints reais.
   */
  googleAuthDeps?: GoogleAuthDeps;
  /** Adaptador de e-mail; padrão: log/dev (ver src/email.ts). */
  emailAdapter?: EmailAdapter;
  /** Base do web p/ link de recuperação (env APP_BASE_URL). */
  appBaseUrl?: string;
  /** Base pública p/ links gerados (env PUBLIC_BASE_URL; produção). */
  publicBaseUrl?: string;
  /** NODE_ENV; 'production' nunca loga link de recuperação. */
  nodeEnv?: string;
  /**
   * Varredura periódica do motor de alertas, em segundos
   * (env ALERT_SCAN_SECONDS no server; padrão do server: 60).
   * Ausente/0 = desligada (testes usam evaluateAlerts com relógio
   * injetado). A avaliação por evento roda sempre.
   */
  alertScanSeconds?: number;
  /** Segredo HMAC do webhook de cobrança (env BILLING_WEBHOOK_SECRET). */
  billingWebhookSecret?: string;
  /**
   * Varredura da régua de cobrança, em segundos (env
   * BILLING_SCAN_SECONDS no server; padrão do server: 3600).
   * Ausente/0 = desligada (testes usam evaluateBilling injetado).
   */
  billingScanSeconds?: number;
  /** Relógio injetável (testes); padrão: hora real. */
  now?: () => Date;
  /** Log estruturado do Fastify (server liga; testes desligam). */
  logger?: boolean;
  /**
   * Material da chave que cifra o segredo TOTP do admin em repouso
   * (env TOTP_ENCRYPTION_KEY). Ausente = deriva do jwtSecret.
   */
  totpEncryptionKey?: string;
  /** Poda de retenção LGPD: varredura em segundos; 0/ausente desliga. */
  retentionScanSeconds?: number;
  /** Retenção (dias) de occupancy_events; padrão 90. */
  occupancyRetentionDays?: number;
  /** Retenção (dias) de alertas resolvidos; padrão 180. */
  resolvedAlertRetentionDays?: number;
  /** Retenção (dias) da auditoria; padrão 365. */
  auditRetentionDays?: number;
  /**
   * X-Forwarded-For confiável (env TRUST_PROXY no server). Ausente =
   * não confiar (req.ip = IP da conexão). Só ligar atrás de proxy
   * reverso próprio; senão o cliente forja o IP do rate-limit.
   */
  trustProxy?: boolean | number | string;
}

const emailSchema = z.string().trim().toLowerCase().email().max(254);
// Senhas óbvias recusadas mesmo com 8+ caracteres (credential
// stuffing usa exatamente estas). Lista curta de propósito.
const COMMON_PASSWORDS = new Set([
  "12345678", "123456789", "1234567890", "87654321", "11111111",
  "00000000", "password", "password1", "senha123", "senha1234",
  "qwerty123", "abc12345", "admin123", "letmein1", "iloveyou",
  "futebol1", "brasil123", "mudar123", "trocar123",
]);
const passwordSchema = z.string().min(8).max(200).refine(
  (v) => !COMMON_PASSWORDS.has(v.toLowerCase()),
  "Senha muito comum; escolha uma senha menos óbvia");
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

// Classificação fiscal (fase 4): NCM 8 dígitos, CFOP 4, CSOSN 3.
const ncmSchema = z.string().regex(/^\d{8}$/, "NCM deve ter 8 dígitos")
  .nullable().optional();
const cfopSchema = z.string().regex(/^\d{4}$/, "CFOP deve ter 4 dígitos")
  .nullable().optional();
const csosnSchema = z.string().regex(/^\d{3}$/, "CSOSN deve ter 3 dígitos")
  .nullable().optional();

const createCategorySchema = z.object({
  name: categoryNameSchema,
  sortOrder: sortOrderSchema.optional(),
  active: z.boolean().optional(),
  ncm: ncmSchema, cfop: cfopSchema, csosn: csosnSchema,
});
const patchCategorySchema = nonEmptyPatch({
  name: categoryNameSchema.optional(),
  sortOrder: sortOrderSchema.optional(),
  active: z.boolean().optional(),
  ncm: ncmSchema, cfop: cfopSchema, csosn: csosnSchema,
});

/**
 * URL de imagem exibida p/ cliente/equipe (logo, foto do produto):
 * só http(s), sem credencial embutida (user:pass@) e sem host
 * não-público — senão o navegador de quem abre o cardápio busca
 * endereço da rede interna (SSRF via <img>/tracking).
 */
const publicImageUrlSchema = (field: string) =>
  z.string().trim().max(500)
    .refine((v) => {
      try {
        const url = new URL(v);
        return (url.protocol === "http:" || url.protocol === "https:") &&
          !url.username && !url.password &&
          !isNonPublicHost(url.hostname);
      } catch { return false; }
    }, `${field} deve ser uma URL http(s) pública, sem credencial`)
    .nullable().optional();
const imageUrlSchema = publicImageUrlSchema("imageUrl");
const menuModeSchema = z.enum(MENU_MODES as [MenuMode, ...MenuMode[]]);
const productKindSchema = z.enum(
  PRODUCT_KINDS as [ProductKind, ...ProductKind[]]);
const pizzaPricingModeSchema = z.enum(
  PIZZA_PRICING_MODES as [PizzaPricingMode, ...PizzaPricingMode[]]);
const createProductSchema = z.object({
  name: productNameSchema,
  description: z.string().trim().max(2000).nullable().optional(),
  // Centavos inteiros; teto = limite do integer do Postgres.
  priceCents: z.number().int().min(0).max(2_147_483_647),
  categoryId: uuidSchema.nullable().optional(),
  station: stationSchema.optional(),
  active: z.boolean().optional(),
  imageUrl: imageUrlSchema,
  ncm: ncmSchema, cfop: cfopSchema, csosn: csosnSchema,
  kind: productKindSchema.optional(),
  pizzaPricingMode: pizzaPricingModeSchema.nullable().optional(),
});
const patchProductSchema = nonEmptyPatch({
  name: productNameSchema.optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  priceCents: z.number().int().min(0).max(2_147_483_647).optional(),
  categoryId: uuidSchema.nullable().optional(),
  station: stationSchema.optional(),
  active: z.boolean().optional(),
  imageUrl: imageUrlSchema,
  ncm: ncmSchema, cfop: cfopSchema, csosn: csosnSchema,
  kind: productKindSchema.optional(),
  pizzaPricingMode: pizzaPricingModeSchema.nullable().optional(),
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
  // Override do modo do cardápio nesta mesa; null = herda o tenant.
  menuMode: menuModeSchema.nullable().optional(),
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
  menuMode: menuModeSchema.nullable().optional(),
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
/** Escolhas do item (0016): só ids/qtd — preço é do servidor. */
const itemSelectionSchema = z.object({
  modifiers: z.array(z.object({
    optionId: uuidSchema,
    quantity: z.number().int().min(1).max(99).optional(),
  }).strict()).max(50).optional(),
  comboChoices: z.array(z.object({
    slotId: uuidSchema,
    productId: uuidSchema,
    quantity: z.number().int().min(1).max(99).optional(),
  }).strict()).max(50).optional(),
  pizza: z.object({
    secondFlavorProductId: uuidSchema,
    firstNote: z.string().trim().max(500).nullable().optional(),
    secondNote: z.string().trim().max(500).nullable().optional(),
  }).strict().nullable().optional(),
}).strict();
type ItemSelection = z.infer<typeof itemSelectionSchema>;
const addItemSchema = z.object({
  productId: uuidSchema,
  quantity: quantitySchema,
  note: noteSchema,
  selection: itemSelectionSchema.optional(),
});
const transferOrderSchema = z.object({ tableId: uuidSchema });
// Motivo de cancelamento/desconto (0019): código da lista e/ou
// texto livre. `reason` é o campo legado (texto livre) e continua
// aceito. A exigência (quando é obrigatório) é da rota, que conhece
// o limite configurado e o estado da comanda/item.
const reasonCodeSchema = z.enum(
  ADJUSTMENT_REASON_CODES as
    [AdjustmentReasonCode, ...AdjustmentReasonCode[]]);
// Data YYYY-MM-DD de verdade (2026-02-30 não passa) e aniversário
// plausível: vale p/ fechamento, delivery público e fidelidade —
// antes o fechamento/delivery só conferiam o formato e gravavam
// aniversário impossível/futuro na conta de fidelidade.
const dateStrSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/,
  "Data deve ser YYYY-MM-DD").refine((value) => {
    const [y, m, d] = value.split("-").map(Number) as
      [number, number, number];
    const date = new Date(0);
    date.setUTCFullYear(y, m - 1, d);
    return date.getUTCFullYear() === y &&
      date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, "Data inválida");
const birthdaySchema = dateStrSchema.refine((value) => {
  const year = Number(value.slice(0, 4));
  return year >= 1900 && year <= new Date().getFullYear();
}, "Aniversário inválido");
const closeOrderSchema = z.object({
  discountPercent: percentSchema.nullable().optional(),
  discountCents: moneyCentsSchema.nullable().optional(),
  // Motivo do desconto MANUAL (0019): obrigatório acima do limite
  // configurado nas configurações; opcional abaixo dele.
  discountReasonCode: reasonCodeSchema.nullable().optional(),
  discountReasonText: z.string().trim().max(500).nullable().optional(),
  // Fidelidade (0018): telefone identifica p/ ganhar pontos;
  // cupom/resgate são validados no servidor no fechamento.
  customerPhone: z.string().trim().min(8).max(20)
    .nullable().optional(),
  customerName: z.string().trim().min(1).max(120)
    .nullable().optional(),
  customerBirthday: birthdaySchema.nullable().optional(),
  couponCode: z.string().trim().min(3).max(40)
    .nullable().optional(),
  redeemPoints: z.number().int().min(0).max(10_000_000).optional(),
  serviceFeePercent: percentSchema.nullable().optional(),
  splitCount: z.number().int().min(1).max(100).optional(),
  payments: z.array(z.object({
    method: paymentMethodSchema,
    amountCents: z.number().int().min(1).max(2_147_483_647),
    // Origem eletrônica opcional (Pix/TEF fora do intent).
    provider: z.string().trim().min(1).max(60).nullable().optional(),
    externalId: z.string().trim().min(1).max(200).nullable().optional(),
    nsu: z.string().trim().min(1).max(60).nullable().optional(),
    authCode: z.string().trim().min(1).max(60).nullable().optional(),
  })).max(20).optional(),
});
const reasonFields = {
  reasonCode: reasonCodeSchema.nullable().optional(),
  reasonText: z.string().trim().max(500).nullable().optional(),
};
const cancelOrderSchema = z.object({
  reason: z.string().trim().max(500).nullable().optional(),
  ...reasonFields,
});
const cancelItemSchema = z.object({
  reason: z.string().trim().max(500).nullable().optional(),
  ...reasonFields,
});

// ---- Offline-first (0015): sincronização da fila local do PDV ----
// Só as operações que funcionam sem conexão: abrir comanda
// (mesa/balcão), lançar item, pedir conta e fechar com pagamento
// em dinheiro/manual ("other"). Pix/TEF/fiscal/delivery externo/
// câmera NÃO entram: exigem provedor/rede e são recusados aqui.
const syncOrderRefSchema = z.object({
  // Comanda que já existia no servidor…
  orderId: uuidSchema.optional(),
  // …ou comanda aberta offline, referenciada pela operação de
  // abertura dela (o servidor resolve pelo resultado gravado).
  orderClientOperationId: uuidSchema.optional(),
}).refine(
  (v) => Boolean(v.orderId) !== Boolean(v.orderClientOperationId),
  "Informe orderId ou orderClientOperationId (um dos dois)");
const syncOperationSchema = z.object({
  clientOperationId: uuidSchema,
  kind: z.enum([
    "order.create", "order.add_item",
    "order.request_bill", "order.close",
  ]),
  // Validado por kind na execução (payload inválido rejeita só
  // aquela operação, não o lote inteiro).
  payload: z.record(z.string(), z.unknown()),
  clientCreatedAt: z.iso.datetime({ offset: true })
    .nullable().optional(),
  /** Quem lançou offline (pode diferir de quem sincroniza). */
  createdByUserId: uuidSchema.nullable().optional(),
}).strict();
const syncBatchSchema = z.object({
  operations: z.array(syncOperationSchema).min(1).max(100),
}).strict();
const syncCreateOrderSchema = z.object({
  type: z.enum(["table", "counter"]),
  tableId: uuidSchema.nullable().optional(),
  customerName: z.string().trim().min(1).max(120).nullable().optional(),
}).strict();
const syncAddItemSchema = syncOrderRefSchema.extend({
  productId: uuidSchema,
  quantity: quantitySchema,
  note: noteSchema,
  // Escolhas feitas offline: servidor valida e precifica na
  // sincronização (preço pode ter mudado; vale o do catálogo).
  selection: itemSelectionSchema.optional(),
}).strict();
const syncRequestBillSchema = syncOrderRefSchema.extend({
  splitCount: z.number().int().min(1).max(100).optional(),
}).strict();
const syncCloseOrderSchema = syncOrderRefSchema.extend({
  discountPercent: percentSchema.nullable().optional(),
  discountCents: moneyCentsSchema.nullable().optional(),
  discountReasonCode: reasonCodeSchema.nullable().optional(),
  discountReasonText: z.string().trim().max(500).nullable().optional(),
  // Telefone offline só identifica p/ ganhar pontos na
  // sincronização; cupom/resgate offline NÃO valida (0018): se
  // vierem, a operação é rejeitada com aviso p/ revisão.
  customerPhone: z.string().trim().min(8).max(20)
    .nullable().optional(),
  customerName: z.string().trim().min(1).max(120)
    .nullable().optional(),
  couponCode: z.string().trim().min(3).max(40)
    .nullable().optional(),
  redeemPoints: z.number().int().min(0).max(10_000_000).optional(),
  serviceFeePercent: percentSchema.nullable().optional(),
  splitCount: z.number().int().min(1).max(100).optional(),
  // Offline só dinheiro/manual: pix/card aqui é rejeitado.
  payments: z.array(z.object({
    method: z.enum(["cash", "other"]),
    amountCents: z.number().int().min(1).max(2_147_483_647),
  }).strict()).max(20).optional(),
  /**
   * O operador fechou offline com itens ainda não entregues no
   * sistema (cliente pagou e saiu durante a queda): ao sincronizar,
   * os itens são marcados entregues antes de fechar, com auditoria.
   */
  deliverPendingItems: z.boolean().optional(),
}).strict();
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
  // Nome opcional no QR legado coletivo (autor dos itens).
  name: z.string().trim().min(1).max(60).nullable().optional(),
  items: z.array(z.object({
    productId: uuidSchema,
    quantity: quantitySchema,
    note: noteSchema,
    selection: itemSelectionSchema.optional(),
  })).min(1).max(50),
});
const publicCallSchema = z.object({
  kind: z.enum(["waiter", "bill"]),
  splitCount: z.number().int().min(1).max(100).optional(),
});
// Cardápio interativo (0011): entrar na mesa, pedir conta, Pix.
const publicJoinSchema = z.object({
  name: z.string().trim().min(1).max(60).nullable().optional(),
  mode: z.enum(["collective", "individual"]).optional(),
}).strict();
const publicBillSchema = z.object({
  splitCount: z.number().int().min(1).max(100).optional(),
}).strict();
const closeTableSessionSchema = z.object({
  method: paymentMethodSchema,
  serviceFeePercent: percentSchema.optional(),
}).strict();
const qrPrintSchema = z.object({
  rotateExisting: z.boolean().optional(),
}).strict();
const eventsQuerySchema = z.object({ ticket: z.string().min(1).max(1000) });

// ---- Integrações/pagamentos/fiscal/impressão (fase 4) ----
// Config por tipo é estrita: chave desconhecida (ex.: segredo colado
// por engano) é recusada com 400 — segredo só via secretRef.
const pixConfigSchema = z.object({
  pixKey: z.string().trim().min(1)
    .max(77, "Chave Pix longa demais para o QR Code (máx. 77 caracteres)")
    .optional(),
  merchantName: z.string().trim().min(1).max(60).optional(),
  merchantCity: z.string().trim().min(1).max(60).optional(),
  expiresInSeconds: z.number().int().min(1).max(604_800).optional(),
}).strict();
const tefConfigSchema = z.object({
  simulateOutcome: z.enum(["approved", "declined"]).optional(),
  terminalId: z.string().trim().min(1).max(60).optional(),
}).strict();
const fiscalConfigSchema = z.object({
  cnpj: z.string().trim().min(14).max(18).optional(),
  ie: z.string().trim().min(1).max(20).optional(),
  regime: z.enum(["simples", "presumido", "real"]).optional(),
  uf: z.string().trim().length(2).optional(),
  environment: z.enum(["homologacao", "producao"]).optional(),
  documentType: z.enum(
    FISCAL_DOCUMENT_TYPES as [FiscalDocumentType, ...FiscalDocumentType[]],
  ).optional(),
  simulateOutcome: z.enum(["authorize", "reject", "offline"]).optional(),
  defaultNcm: z.string().regex(/^\d{8}$/).optional(),
  defaultCfop: z.string().regex(/^\d{4}$/).optional(),
  defaultCsosn: z.string().regex(/^\d{3}$/).optional(),
  cancelWindowMinutes: z.number().int().min(0).max(10_080).optional(),
}).strict();
const printerStationSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  address: z.string().trim().min(1).max(200).optional(),
  width: z.union([z.literal(32), z.literal(42), z.literal(48)]).optional(),
}).strict();
const printerConfigSchema = z.object({
  stations: z.object({
    kitchen: printerStationSchema.optional(),
    bar: printerStationSchema.optional(),
    counter: printerStationSchema.optional(),
    bill: printerStationSchema.optional(),
  }).strict().optional(),
}).strict();
const integrationConfigSchemas = {
  pix: pixConfigSchema, tef: tefConfigSchema,
  fiscal: fiscalConfigSchema, printer: printerConfigSchema,
} as const;
const upsertIntegrationSchema = z.object({
  provider: z.string().trim().min(1).max(60),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()).optional(),
  secretRef: z.string().trim().min(1).max(200).nullable().optional(),
});
const createPixIntentSchema = z.object({
  amountCents: z.number().int().min(1).max(2_147_483_647),
  expiresInSeconds: z.number().int().min(1).max(604_800).optional(),
});
const staticPixQuerySchema = z.object({
  amountCents: z.coerce.number().int().min(1).max(2_147_483_647).optional(),
});
const createTefSchema = z.object({
  amountCents: z.number().int().min(1).max(2_147_483_647),
  simulateOutcome: z.enum(["approved", "declined"]).optional(),
});
const pixWebhookSchema = z.object({
  externalId: z.string().trim().min(1).max(200),
  status: z.literal("paid"),
  amountCents: z.number().int().min(1).max(2_147_483_647).optional(),
});
const createFiscalSchema = z.object({
  type: z.enum(
    FISCAL_DOCUMENT_TYPES as [FiscalDocumentType, ...FiscalDocumentType[]],
  ).optional(),
});
const cancelFiscalSchema = z.object({
  reason: z.string().trim().max(500).nullable().optional(),
});
const createPrintSchema = z.object({
  kind: z.enum(PRINT_JOB_KINDS as [PrintJobKind, ...PrintJobKind[]]),
});
const listPrintJobsQuerySchema = z.object({
  status: z.enum(
    PRINT_JOB_STATUSES as [PrintJobStatus, ...PrintJobStatus[]],
  ).optional(),
});
const patchPrintJobSchema = z.object({
  status: z.enum(["printed", "failed"]),
});

// ---- Plataforma/dashboard/admin/convites/reset (fase 5) ----
const dashboardQuerySchema = z.object({
  range: z.enum(DASHBOARD_RANGES as [DashboardRange, ...DashboardRange[]])
    .optional(),
  tz: z.string().trim().min(1).max(64)
    .refine(isValidTimeZone, "Fuso horário inválido").optional(),
});
const createInviteSchema = z.object({ email: emailSchema, role: roleSchema });
const planSlugSchema = z.string().trim().toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "Slug de plano inválido");
const subscriptionStatusSchema = z.enum(
  SUBSCRIPTION_STATUSES as [SubscriptionStatus, ...SubscriptionStatus[]]);
const billingMethodSchema = z.enum(
  BILLING_METHODS as [BillingMethod, ...BillingMethod[]]);
const adminTenantsQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(TENANT_STATUSES as ["active", "suspended"]).optional(),
  plan: planSlugSchema.optional(),
  subscriptionStatus: subscriptionStatusSchema.optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
const patchAdminTenantSchema = nonEmptyPatch({
  status: z.enum(TENANT_STATUSES as ["active", "suspended"]).optional(),
  plan: planSlugSchema.optional(),
  trialEndsAt: z.string().trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Data inválida")
    .transform((v) => new Date(v))
    .nullable().optional(),
});
// Painel do vendedor (0010): plano com limites (null = ilimitado) e
// recursos; slug é imutável depois de criado (espelho no tenant).
const planLimitSchema = z.number().int().min(0).max(100_000).nullable();
const planLimitsSchema = z.object({
  tables: planLimitSchema.optional(),
  users: planLimitSchema.optional(),
  tenantsPerOwner: planLimitSchema.optional(),
  cameras: planLimitSchema.optional(),
}).strict();
const planFeaturesSchema = z.object({
  delivery: z.boolean().optional(),
  cameras: z.boolean().optional(),
  estoque: z.boolean().optional(),
  financeiro: z.boolean().optional(),
  qr: z.boolean().optional(),
}).strict();
const createPlanSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: planSlugSchema,
  priceCents: z.number().int().min(0).max(MAX_CENTS),
  limits: planLimitsSchema.optional(),
  features: planFeaturesSchema.optional(),
  graceDays: z.number().int().min(0).max(60).optional(),
  active: z.boolean().optional(),
}).strict();
const patchPlanSchema = nonEmptyPatch({
  name: z.string().trim().min(1).max(80).optional(),
  priceCents: z.number().int().min(0).max(MAX_CENTS).optional(),
  limits: planLimitsSchema.optional(),
  features: planFeaturesSchema.optional(),
  graceDays: z.number().int().min(0).max(60).optional(),
  active: z.boolean().optional(),
});
const assignSubscriptionSchema = z.object({
  planSlug: planSlugSchema,
  paymentMethod: billingMethodSchema.nullable().optional(),
  trialDays: z.number().int().min(1).max(365).optional(),
}).strict();
const extendTrialSchema = z.object({
  days: z.number().int().min(1).max(365),
}).strict();
const createInvoiceSchema = z.object({
  amountCents: z.number().int().min(1).max(MAX_CENTS).optional(),
  method: billingMethodSchema.optional(),
  dueAt: z.string().trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Data inválida")
    .transform((v) => new Date(v)).optional(),
  description: z.string().trim().max(300).optional(),
}).strict();
const markPaidSchema = z.object({
  method: billingMethodSchema.optional(),
}).strict();
const createNoteSchema = z.object({
  body: z.string().trim().min(1).max(2000),
}).strict();
const adminAuditQuerySchema = z.object({
  tenantId: uuidSchema.optional(),
  action: z.string().trim().min(1).max(80).optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
const billingWebhookSchema = z.object({
  eventId: z.string().trim().min(1).max(200),
  type: z.string().trim().min(1).max(80),
  externalId: z.string().trim().min(1).max(200),
  amountCents: z.number().int().min(1).max(MAX_CENTS).optional(),
  method: billingMethodSchema.optional(),
  paidAt: z.string().trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Data inválida")
    .transform((v) => new Date(v)).optional(),
});
const forgotPasswordSchema = z.object({ email: emailSchema });
const resetPasswordSchema = z.object({
  token: z.string().trim().min(10).max(200),
  newPassword: passwordSchema,
});

// ---- Customização do tenant / preferências do usuário (0007) ----
// PUT parcial e ESTRITO: campo desconhecido (ex.: tenantId) = 400.
// null limpa displayName/logoUrl/qrMessage/suggestedTipPercent;
// campo ausente não mexe. Contrato exato com o web — não desviar.
const accentColorSchema = z.enum(
  ACCENT_COLORS as [AccentColor, ...AccentColor[]]);
const themeSchema = z.enum(
  THEME_PREFERENCES as [ThemePreference, ...ThemePreference[]]);
const densitySchema = z.enum(DENSITIES as [Density, ...Density[]]);
const logoUrlSchema = publicImageUrlSchema("logoUrl");
const putTenantSettingsSchema = z.object({
  displayName: z.string().trim().min(1).max(80).nullable().optional(),
  logoUrl: logoUrlSchema,
  accentColor: accentColorSchema.optional(),
  defaultTheme: themeSchema.optional(),
  density: densitySchema.optional(),
  // Aceita decimal (ex.: 10.5); 0 desliga a taxa padrão.
  serviceFeePercent: z.number().finite().min(0).max(30).optional(),
  qrMessage: z.string().trim().max(280).nullable().optional(),
  showServiceFee: z.boolean().optional(),
  suggestedTipPercent: z.number().int().min(0).max(50)
    .nullable().optional(),
  menuMode: menuModeSchema.optional(),
  pinAutoLockMinutes: z.number().int().min(0).max(60).optional(),
  pizzaPricingMode: pizzaPricingModeSchema.optional(),
  // Limite do desconto manual que exige motivo (0019).
  discountReasonThresholdPercent: z.number().finite().min(0).max(100)
    .optional(),
  discountReasonThresholdCents: z.number().int().min(0)
    .max(2_147_483_647).nullable().optional(),
}).strict();
const putUserPreferencesSchema = z.object({
  theme: themeSchema.optional(),
  // null limpa a preferência pessoal (herda a do estabelecimento).
  density: densitySchema.nullable().optional(),
  sidebarCollapsed: z.boolean().optional(),
}).strict();

// ---- Câmeras/zonas/edge/alertas (migration 0008) ----
// Credencial de câmera nunca em claro: rtspUrl com user:pass@ é
// rejeitada na rota (400 orientando secretRef). secretRef volta
// mascarado ("***"), como nas integrações da fase 4.
const cameraNameSchema = z.string().trim().min(1).max(80);
const secretRefSchema = z.string().trim().min(1).max(200)
  .nullable().optional();
const createCameraSchema = z.object({
  name: cameraNameSchema,
  areaId: uuidSchema.nullable().optional(),
  rtspUrl: z.string().trim().min(1).max(1000).optional(),
  rtspHost: z.string().trim().max(255).optional(),
  rtspPath: z.string().trim().min(1).max(500).optional(),
  secretRef: secretRefSchema,
});
const patchCameraSchema = nonEmptyPatch({
  name: cameraNameSchema.optional(),
  areaId: uuidSchema.nullable().optional(),
  rtspUrl: z.string().trim().min(1).max(1000).optional(),
  rtspHost: z.string().trim().max(255).optional(),
  rtspPath: z.string().trim().min(1).max(500).optional(),
  secretRef: secretRefSchema,
});
const polygonSchema = z.array(z.object({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
})).min(3).max(100);
const createZoneSchema = z.object({
  cameraId: uuidSchema,
  tableId: uuidSchema,
  polygon: polygonSchema,
});
const patchZoneSchema = nonEmptyPatch({
  cameraId: uuidSchema.optional(),
  tableId: uuidSchema.optional(),
  polygon: polygonSchema.optional(),
});
const alertTypeSchema = z.enum(
  ALERT_TYPES as [AlertType, ...AlertType[]]);
const alertSeveritySchema = z.enum(
  ALERT_SEVERITIES as [AlertSeverity, ...AlertSeverity[]]);
const putAlertRulesSchema = z.object({
  rules: z.array(z.object({
    type: alertTypeSchema,
    enabled: z.boolean().optional(),
    thresholdMinutes: z.number().finite().min(0).max(10_080).optional(),
    severity: alertSeveritySchema.optional(),
  })).min(1).max(8),
});
const listAlertsQuerySchema = z.object({
  status: z.enum(["active", "acknowledged", "resolved", "all"]).optional(),
});
const ackAlertSchema = z.object({
  silenceMinutes: z.number().finite().positive().max(10_080).optional(),
});
const createEdgeDeviceSchema = z.object({ name: cameraNameSchema });
const peopleSchema = z.number().int().min(0).max(1000);
const confidenceSchema = z.number().finite().min(0).max(1).optional();
const cameraStatusSchema = z.enum(
  CAMERA_STATUSES as ["online", "offline", "unknown"]);
const edgeHeartbeatSchema = z.object({
  version: z.string().trim().min(1).max(60).optional(),
  cameras: z.array(z.object({
    cameraId: uuidSchema, status: cameraStatusSchema,
  })).max(200).optional(),
});
const edgeOccupancySchema = z.object({
  zoneId: uuidSchema.optional(),
  tableId: uuidSchema.optional(),
  people: peopleSchema,
  confidence: confidenceSchema,
});
const edgeCameraStatusSchema = z.object({
  cameraId: uuidSchema,
  status: z.enum(["online", "offline"]),
});
const simulatorOccupancySchema = z.object({
  tableId: uuidSchema,
  people: peopleSchema,
  confidence: confidenceSchema,
});
const simulatorCameraSchema = z.object({
  cameraId: uuidSchema,
  status: z.enum(["online", "offline"]),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

const publicOrderItem = (i: OrderItem) => ({
  id: i.id, orderId: i.orderId, productId: i.productId,
  productName: i.productName, unitPriceCents: i.unitPriceCents,
  basePriceCents: i.basePriceCents,
  modifiers: i.modifiers.map((m) => ({
    id: m.id, optionId: m.optionId, groupId: m.groupId,
    groupName: m.groupName, optionName: m.optionName,
    priceCents: m.priceCents, quantity: m.quantity,
  })),
  components: i.components.map((c) => ({
    id: c.id, kind: c.kind, slotId: c.slotId, slotName: c.slotName,
    productId: c.productId, productName: c.productName,
    quantity: c.quantity, unitPriceCents: c.unitPriceCents,
    extraPriceCents: c.extraPriceCents, note: c.note,
  })),
  quantity: i.quantity, note: i.note, station: i.station,
  status: i.status, source: i.source, authorName: i.authorName,
  ncm: i.ncm, cfop: i.cfop, csosn: i.csosn,
  createdAt: i.createdAt.toISOString(), startedAt: iso(i.startedAt),
  readyAt: iso(i.readyAt), deliveredAt: iso(i.deliveredAt),
  cancelledAt: iso(i.cancelledAt),
});
const publicPayment = (p: Payment) => ({
  id: p.id, orderId: p.orderId, method: p.method,
  amountCents: p.amountCents, provider: p.provider,
  externalId: p.externalId, nsu: p.nsu, authCode: p.authCode,
  paymentIntentId: p.paymentIntentId, reversedAt: iso(p.reversedAt),
  createdAt: p.createdAt.toISOString(),
});
/** Participante do QR sem token/hash (0011). */
const publicParticipant = (part: OrderParticipant) => ({
  id: part.id, name: part.name, mode: part.mode,
  orderId: part.orderId, rootOrderId: part.rootOrderId,
  createdAt: part.createdAt.toISOString(),
});
/** secretRef nunca volta em claro: só "***" quando presente. */
const publicIntegration = (i: TenantIntegration) => ({
  id: i.id, type: i.type, provider: i.provider, enabled: i.enabled,
  config: i.config, secretRef: i.secretRef ? "***" : null,
  simulated: isSimulatedProvider(i.provider),
  createdAt: i.createdAt.toISOString(), updatedAt: i.updatedAt.toISOString(),
});
const publicPaymentIntent = (i: PaymentIntent) => ({
  id: i.id, orderId: i.orderId, method: i.method,
  amountCents: i.amountCents, status: i.status, provider: i.provider,
  externalId: i.externalId, txid: i.txid, payload: i.payload,
  expiresAt: iso(i.expiresAt), paidAt: iso(i.paidAt),
  refundedAt: iso(i.refundedAt), nsu: i.nsu, authCode: i.authCode,
  failureReason: i.failureReason,
  simulated: isSimulatedProvider(i.provider),
  createdAt: i.createdAt.toISOString(), updatedAt: i.updatedAt.toISOString(),
});
const publicFiscalDocument = (
  d: FiscalDocument, provider: string | null,
) => ({
  id: d.id, orderId: d.orderId, type: d.type, status: d.status,
  accessKey: d.accessKey, protocol: d.protocol, xmlRef: d.xmlRef,
  reason: d.reason, totalCents: d.totalCents, items: d.items,
  danfeText: d.danfeText,
  simulated: provider === null ? true : isSimulatedProvider(provider),
  issuedAt: iso(d.issuedAt), cancelledAt: iso(d.cancelledAt),
  createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString(),
});
const publicPrintJob = (j: PrintJob) => ({
  id: j.id, orderId: j.orderId, kind: j.kind, destination: j.destination,
  status: j.status, contentText: j.contentText,
  contentBase64: j.contentBase64, printedAt: iso(j.printedAt),
  createdAt: j.createdAt.toISOString(), updatedAt: j.updatedAt.toISOString(),
});
/**
 * Resumo da comanda. totalCents: comanda aberta/cancelada = subtotal dos
 * itens não cancelados; fechada = total final (subtotal - desconto + taxa).
 */
const publicOrderSummary = (v: OrderView) => ({
  id: v.order.id, type: v.order.type, status: v.order.status,
  tableId: v.order.tableId, tableLabel: v.tableLabel,
  parentOrderId: v.order.parentOrderId,
  participantName: v.order.participantName,
  customerName: v.order.customerName, waiterId: v.order.waiterId,
  openedAt: v.order.openedAt.toISOString(), closedAt: iso(v.order.closedAt),
  itemCount: v.itemCount,
  // Aberta com benefício aplicado: total já vem com o desconto.
  totalCents: v.order.status === "closed"
    ? v.order.totalCents
    : Math.max(0, v.itemsSubtotalCents - v.order.discountCents),
  billRequestedAt: iso(v.order.billRequestedAt),
});
const publicOrderDetail = (v: OrderDetailView) => {
  const o = v.order;
  const subtotalCents = o.status === "closed"
    ? o.subtotalCents : v.itemsSubtotalCents;
  const totalCents = o.status === "closed"
    ? o.totalCents
    : Math.max(0, subtotalCents - o.discountCents);
  // Pagamento estornado (reversedAt) não conta como pago.
  const paidCents = v.payments
    .filter((p) => p.reversedAt === null)
    .reduce((sum, p) => sum + p.amountCents, 0);
  return {
    ...publicOrderSummary(v),
    items: v.items.map(publicOrderItem),
    payments: v.payments.map(publicPayment),
    discountCents: o.discountCents, discountPercent: o.discountPercent,
    // Snapshot de fidelidade/cupom (0018); manual é o restante.
    customerPhone: o.customerPhone,
    couponCode: o.couponCode,
    couponDiscountCents: o.couponDiscountCents,
    loyaltyPointsRedeemed: o.loyaltyPointsRedeemed,
    loyaltyDiscountCents: o.loyaltyDiscountCents,
    loyaltyPointsEarned: o.loyaltyPointsEarned,
    manualDiscountCents: Math.max(0, o.discountCents -
      o.couponDiscountCents - o.loyaltyDiscountCents),
    ...(v.loyalty ? { loyalty: v.loyalty } : {}),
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

const publicUser = (u: User) => ({
  id: u.id, email: u.email, name: u.name, platformRole: u.platformRole,
});
const publicTenant = (t: Tenant, role?: Role) => ({
  id: t.id, name: t.name, slug: t.slug,
  status: t.status, plan: t.plan, trialEndsAt: iso(t.trialEndsAt),
  ...(role ? { role } : {}),
});
/** Convite sem token/hash: o token em claro só vai na criação. */
const publicInvite = (i: MemberInvite) => ({
  id: i.id, email: i.email, role: i.role,
  expiresAt: i.expiresAt.toISOString(),
  createdAt: i.createdAt.toISOString(), createdBy: i.createdBy,
});
/** Settings completas; displayName null/sem linha = nome do tenant. */
const publicTenantSettings = (
  s: Omit<TenantSettings, "updatedAt">, tenantName: string,
) => ({
  tenantId: s.tenantId, displayName: s.displayName ?? tenantName,
  logoUrl: s.logoUrl, accentColor: s.accentColor,
  defaultTheme: s.defaultTheme, density: s.density,
  serviceFeePercent: s.serviceFeePercent, qrMessage: s.qrMessage,
  showServiceFee: s.showServiceFee,
  suggestedTipPercent: s.suggestedTipPercent,
  menuMode: s.menuMode,
  pinAutoLockMinutes: s.pinAutoLockMinutes ?? 5,
  pizzaPricingMode: s.pizzaPricingMode ?? "highest",
  discountReasonThresholdPercent:
    s.discountReasonThresholdPercent ?? 10,
  discountReasonThresholdCents:
    s.discountReasonThresholdCents ?? null,
});
const publicUserPreferences = (
  p: Omit<UserPreferences, "updatedAt">,
) => ({
  theme: p.theme, density: p.density,
  sidebarCollapsed: p.sidebarCollapsed,
});
const publicCategory = (c: Category) => ({
  id: c.id, name: c.name, sortOrder: c.sortOrder, active: c.active,
  ncm: c.ncm, cfop: c.cfop, csosn: c.csosn,
  productCount: c.productCount,
  createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
});
const publicProduct = (p: Product) => ({
  id: p.id, categoryId: p.categoryId, name: p.name,
  description: p.description, priceCents: p.priceCents, station: p.station,
  active: p.active, imageUrl: p.imageUrl,
  ncm: p.ncm, cfop: p.cfop, csosn: p.csosn,
  kind: p.kind, pizzaPricingMode: p.pizzaPricingMode,
  createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
});
const publicModifierOption = (o: ModifierOption) => ({
  id: o.id, groupId: o.groupId, name: o.name,
  priceCents: o.priceCents, sortOrder: o.sortOrder, active: o.active,
  createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(),
});
const publicModifierGroup = (g: ModifierGroup) => ({
  id: g.id, name: g.name, required: g.required,
  minSelect: g.minSelect, maxSelect: g.maxSelect,
  sortOrder: g.sortOrder, active: g.active,
  productIds: g.productIds, categoryIds: g.categoryIds,
  options: g.options.map(publicModifierOption),
  createdAt: g.createdAt.toISOString(), updatedAt: g.updatedAt.toISOString(),
});
/** Grupo como o lançamento enxerga (só opções ativas). */
const publicEffectiveGroup = (g: ModifierGroup) => ({
  id: g.id, name: g.name, required: g.required,
  minSelect: g.minSelect, maxSelect: g.maxSelect,
  sortOrder: g.sortOrder,
  options: g.options.filter((o) => o.active).map((o) => ({
    id: o.id, name: o.name, priceCents: o.priceCents,
    sortOrder: o.sortOrder,
  })),
});
const publicComboDefinition = (d: ComboDefinition | null) => d === null
  ? null : {
    productId: d.productId,
    components: d.components.map((c) => ({
      id: c.id, componentProductId: c.componentProductId,
      componentName: c.componentName, quantity: c.quantity,
      sortOrder: c.sortOrder,
    })),
    slots: d.slots.map((sl) => ({
      id: sl.id, name: sl.name, required: sl.required,
      minSelect: sl.minSelect, maxSelect: sl.maxSelect,
      sortOrder: sl.sortOrder,
      options: sl.options.map((o) => ({
        id: o.id, componentProductId: o.componentProductId,
        componentName: o.componentName, quantity: o.quantity,
        extraPriceCents: o.extraPriceCents, sortOrder: o.sortOrder,
      })),
    })),
  };
const publicArea = (a: Area) => ({
  id: a.id, name: a.name, sortOrder: a.sortOrder, tableCount: a.tableCount,
  createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString(),
});
const publicTable = (t: DiningTable) => ({
  id: t.id, areaId: t.areaId, label: t.label, seats: t.seats,
  shape: t.shape, posX: t.posX, posY: t.posY, status: t.status,
  active: t.active, menuMode: t.menuMode,
  hasQrToken: Boolean(t.qrTokenHash),
  createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString(),
});
/** secretRef nunca volta em claro: só "***" quando presente. */
const publicCamera = (c: Camera) => ({
  id: c.id, tenantId: c.tenantId, name: c.name, areaId: c.areaId,
  rtspHost: c.rtspHost, rtspPath: c.rtspPath,
  secretRef: c.secretRef ? "***" : null,
  status: c.status, lastHeartbeatAt: iso(c.lastHeartbeatAt),
  createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
});
const publicZone = (z: CameraZone) => ({
  id: z.id, tenantId: z.tenantId, cameraId: z.cameraId,
  tableId: z.tableId, polygon: z.polygon,
  createdAt: z.createdAt.toISOString(), updatedAt: z.updatedAt.toISOString(),
});
/** Dispositivo edge sem token/hash: o token só vai na criação. */
const publicEdgeDevice = (d: EdgeDevice) => ({
  id: d.id, tenantId: d.tenantId, name: d.name,
  lastSeenAt: iso(d.lastSeenAt), version: d.version,
  createdAt: d.createdAt.toISOString(), revokedAt: iso(d.revokedAt),
});
const publicAlert = (a: TenantAlert) => ({
  id: a.id, tenantId: a.tenantId, type: a.type, tableId: a.tableId,
  cameraId: a.cameraId, ingredientId: a.ingredientId,
  status: a.status, severity: a.severity,
  message: a.message,
  createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString(),
  resolvedAt: iso(a.resolvedAt), acknowledgedBy: a.acknowledgedBy,
  acknowledgedAt: iso(a.acknowledgedAt),
  silencedUntil: iso(a.silencedUntil),
});
const publicOccupancy = (e: OccupancyEvent) => ({
  tableId: e.tableId, zoneId: e.zoneId, people: e.people,
  confidence: e.confidence, source: e.source,
  updatedAt: e.createdAt.toISOString(),
});


// ---- Delivery/estoque/financeiro (migration 0009, fase 6) ----
// Config de canal é ESTRITA: chave desconhecida (segredo colado por
// engano) = 400 — segredo só via secretRef, como nas fases 4/5.
const deliveryChannelTypeSchema = z.enum(
  DELIVERY_CHANNEL_TYPES as [DeliveryChannelType, ...DeliveryChannelType[]]);
const deliveryStatusSchema = z.enum(
  DELIVERY_STATUSES as [DeliveryStatus, ...DeliveryStatus[]]);
const phoneSchema = z.string().trim().min(8).max(20);
const addressSchema = z.object({
  street: z.string().trim().max(200).optional(),
  number: z.string().trim().max(30).optional(),
  complement: z.string().trim().max(120).optional(),
  neighborhood: z.string().trim().max(120).optional(),
  city: z.string().trim().max(120).optional(),
  reference: z.string().trim().max(200).optional(),
}).strict();
const hhmmSchema = z.string().regex(
  /^([01]\d|2[0-3]):[0-5]\d$/, "Horário deve ser HH:MM");
const deliveryChannelConfigSchema = z.object({
  autoAccept: z.boolean().optional(),
  estimatedMinutes: z.number().int().min(1).max(1440).optional(),
  feePercent: z.number().finite().min(0).max(100).optional(),
  merchantId: z.string().trim().min(1).max(200).optional(),
  productMap: z.record(z.string().min(1).max(200), uuidSchema).optional(),
  minOrderCents: moneyCentsSchema.optional(),
  deliveryFees: z.array(z.object({
    neighborhood: z.string().trim().min(1).max(120),
    feeCents: moneyCentsSchema,
  }).strict()).max(200).optional(),
  defaultFeeCents: moneyCentsSchema.nullable().optional(),
  openingHours: z.array(z.object({
    weekday: z.number().int().min(0).max(6),
    open: hhmmSchema, close: hhmmSchema,
  }).strict()).max(50).optional(),
  timezone: z.string().trim().min(1).max(64)
    .refine(isValidTimeZone, "Fuso horário inválido").optional(),
  acceptsDelivery: z.boolean().optional(),
  acceptsPickup: z.boolean().optional(),
}).strict();
const createChannelSchema = z.object({
  type: deliveryChannelTypeSchema,
  enabled: z.boolean().optional(),
  config: deliveryChannelConfigSchema.optional(),
  secretRef: secretRefSchema,
}).strict();
const patchChannelSchema = z.object({
  enabled: z.boolean().optional(),
  config: deliveryChannelConfigSchema.optional(),
  secretRef: secretRefSchema,
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const courierNameSchema = z.string().trim().min(1).max(120);
const createCourierSchema = z.object({
  name: courierNameSchema,
  phone: phoneSchema.nullable().optional(),
  active: z.boolean().optional(),
}).strict();
const patchCourierSchema = z.object({
  name: courierNameSchema.optional(),
  phone: phoneSchema.nullable().optional(),
  active: z.boolean().optional(),
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const listCustomersQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
});
const listDeliveryOrdersQuerySchema = z.object({
  status: z.string().trim().max(200).optional(),
});
const assignCourierSchema = z.object({
  courierId: uuidSchema.nullable(),
}).strict();
const advanceDeliverySchema = z.object({
  to: deliveryStatusSchema.optional(),
}).strict();
const cancelDeliverySchema = z.object({
  reason: z.string().trim().max(500).nullable().optional(),
  reasonCode: reasonCodeSchema.nullable().optional(),
  reasonText: z.string().trim().max(500).nullable().optional(),
}).strict();
const channelItemSchema = z.object({
  externalId: z.string().trim().min(1).max(200).optional(),
  productId: uuidSchema.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  quantity: quantitySchema,
  unitPriceCents: moneyCentsSchema.optional(),
  note: noteSchema,
}).strict();
const deliveryWebhookSchema = z.object({
  tenantId: uuidSchema.optional(),
  merchantId: z.string().trim().min(1).max(200).optional(),
  externalId: z.string().trim().min(1).max(200),
  customer: z.object({
    name: nameSchema, phone: phoneSchema,
    address: addressSchema.optional(),
  }).strict(),
  fulfillment: z.enum(["delivery", "pickup"]).optional(),
  address: addressSchema.optional(),
  neighborhood: z.string().trim().max(120).optional(),
  deliveryFeeCents: moneyCentsSchema.optional(),
  paymentChannel: z.enum(["online", "on_delivery"]).optional(),
  paymentMethod: paymentMethodSchema.nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(1440).optional(),
  note: z.string().trim().max(500).optional(),
  items: z.array(channelItemSchema).min(1).max(100),
}).strict();
const simulatorDeliverySchema = z.object({
  channelType: deliveryChannelTypeSchema,
  customerName: nameSchema.optional(),
  phone: phoneSchema.optional(),
  neighborhood: z.string().trim().max(120).optional(),
  deliveryFeeCents: moneyCentsSchema.optional(),
  paymentChannel: z.enum(["online", "on_delivery"]).optional(),
  items: z.array(channelItemSchema).min(1).max(100).optional(),
}).strict();
const publicDeliveryOrderSchema = z.object({
  name: nameSchema,
  phone: phoneSchema,
  // Fidelidade (0018): resgate exige o código de acesso do cliente.
  couponCode: z.string().trim().min(3).max(40)
    .nullable().optional(),
  redeemPoints: z.number().int().min(0).max(10_000_000).optional(),
  loyaltyCode: z.string().trim().min(4).max(20)
    .nullable().optional(),
  birthday: birthdaySchema.nullable().optional(),
  fulfillment: z.enum(["delivery", "pickup"]).optional(),
  address: addressSchema.optional(),
  paymentMethod: paymentMethodSchema.optional(),
  note: z.string().trim().max(500).optional(),
  items: z.array(z.object({
    productId: uuidSchema,
    quantity: quantitySchema,
    note: noteSchema,
    selection: itemSelectionSchema.optional(),
  }).strict()).min(1).max(50),
}).strict();

const ingredientUnitSchema = z.enum(
  INGREDIENT_UNITS as [IngredientUnit, ...IngredientUnit[]]);
const stockQuantitySchema = z.number().finite().min(0).max(1_000_000_000);
const createIngredientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  unit: ingredientUnitSchema,
  // Custo médio inicial em milésimos de centavo por unidade
  // (ex.: farinha R$ 3,00/kg = 300). Ver migration 0009.
  costMillicentsPerUnit: z.number().int().min(0).max(1_000_000_000)
    .optional(),
  minStockQuantity: stockQuantitySchema.optional(),
  active: z.boolean().optional(),
  // Estoque inicial opcional: vira movimento de entrada.
  initialQuantity: stockQuantitySchema.optional(),
  initialTotalCostCents: moneyCentsSchema.optional(),
}).strict();
const patchIngredientSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  unit: ingredientUnitSchema.optional(),
  costMillicentsPerUnit: z.number().int().min(0).max(1_000_000_000)
    .optional(),
  minStockQuantity: stockQuantitySchema.optional(),
  active: z.boolean().optional(),
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const stockEntrySchema = z.object({
  quantity: z.number().finite().positive().max(1_000_000_000),
  totalCostCents: moneyCentsSchema,
  reason: z.string().trim().max(500).optional(),
}).strict();
const stockMovementSchema = z.object({
  type: z.enum(["ajuste", "perda"]),
  // ajuste: delta com sinal; perda: quantidade positiva baixada.
  quantity: z.number().finite().max(1_000_000_000)
    .refine((v) => v !== 0, "quantity não pode ser zero"),
  reason: z.string().trim().min(1).max(500),
}).strict();
const putRecipeSchema = z.object({
  items: z.array(z.object({
    ingredientId: uuidSchema,
    quantity: z.number().finite().positive().max(1_000_000_000),
  }).strict()).max(100),
}).strict();
// ---- Adicionais/opções/combos (0016): gestão owner/manager ----
const selectCountSchema = z.number().int().min(0).max(99);
const modifierGroupShape = {
  name: z.string().trim().min(1).max(80),
  required: z.boolean().optional(),
  minSelect: selectCountSchema.optional(),
  maxSelect: z.number().int().min(1).max(99).nullable().optional(),
  sortOrder: sortOrderSchema.optional(),
  active: z.boolean().optional(),
  productIds: z.array(uuidSchema).max(500).optional(),
  categoryIds: z.array(uuidSchema).max(500).optional(),
};
const createModifierGroupSchema = z.object(modifierGroupShape).strict();
const patchModifierGroupSchema = z.object({
  ...modifierGroupShape,
  name: modifierGroupShape.name.optional(),
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const modifierOptionShape = {
  name: z.string().trim().min(1).max(120),
  priceCents: moneyCentsSchema.optional(),
  sortOrder: sortOrderSchema.optional(),
  active: z.boolean().optional(),
};
const createModifierOptionSchema = z.object(modifierOptionShape).strict();
const patchModifierOptionSchema = z.object({
  ...modifierOptionShape,
  name: modifierOptionShape.name.optional(),
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const putComboSchema = z.object({
  components: z.array(z.object({
    componentProductId: uuidSchema,
    quantity: z.number().int().min(1).max(99).optional(),
  }).strict()).max(50).optional(),
  slots: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    required: z.boolean().optional(),
    minSelect: selectCountSchema.optional(),
    maxSelect: z.number().int().min(1).max(99).nullable().optional(),
    options: z.array(z.object({
      componentProductId: uuidSchema,
      quantity: z.number().int().min(1).max(99).optional(),
      extraPriceCents: moneyCentsSchema.optional(),
    }).strict()).min(1).max(50),
  }).strict()).max(20).optional(),
}).strict();
const listStockMovementsQuerySchema = z.object({
  ingredientId: uuidSchema.optional(),
  type: z.enum(STOCK_MOVEMENT_TYPES as
    [StockMovementType, ...StockMovementType[]]).optional(),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
});

const financialCategorySchema = z.string().trim().min(1).max(80);
const createFinancialEntrySchema = z.object({
  type: z.enum(["receita", "despesa"]),
  category: financialCategorySchema,
  description: z.string().trim().max(500).optional(),
  amountCents: z.number().int().min(1).max(2_147_483_647),
  dueDate: dateStrSchema,
  paidAt: dateStrSchema.nullable().optional(),
  paymentMethod: paymentMethodSchema.nullable().optional(),
  origin: z.enum(["manual", "venda", "canal"]).optional(),
  orderId: uuidSchema.nullable().optional(),
}).strict();
const patchFinancialEntrySchema = z.object({
  type: z.enum(["receita", "despesa"]).optional(),
  category: financialCategorySchema.optional(),
  description: z.string().trim().max(500).optional(),
  amountCents: z.number().int().min(1).max(2_147_483_647).optional(),
  dueDate: dateStrSchema.optional(),
  paidAt: dateStrSchema.nullable().optional(),
  paymentMethod: paymentMethodSchema.nullable().optional(),
  origin: z.enum(["manual", "venda", "canal"]).optional(),
  orderId: uuidSchema.nullable().optional(),
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const listFinancialEntriesQuerySchema = z.object({
  type: z.enum(["receita", "despesa"]).optional(),
  status: z.enum(["open", "paid"]).optional(),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  category: financialCategorySchema.optional(),
});
const financePeriodQuerySchema = z.object({
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  tz: z.string().trim().min(1).max(64)
    .refine(isValidTimeZone, "Fuso horário inválido").optional(),
});

// ---- Reservas e fila de espera (migration 0017, item 3) ----
// Configurar: owner/manager. Operar: owner/manager/cashier/waiter
// (ORDER_STAFF). Cozinha sem acesso (403). Link público por token
// opaco (hash no banco) p/ reservar e entrar na fila da porta;
// acompanhamento por tracking token próprio. Avisos ao cliente são
// do adaptador SIMULADO (guest_notifications), nunca envio real.
const partySizeSchema = z.number().int().min(1).max(500);
const guestNotesSchema = z.string().trim().max(500).optional();
const reservedAtSchema = z.string().trim().min(10).max(40)
  .refine((v) => !Number.isNaN(Date.parse(v)), "Data/hora inválida")
  .transform((v) => new Date(v));
const reservationStatusSchema = z.enum(
  RESERVATION_STATUSES as [ReservationStatus, ...ReservationStatus[]]);
const waitlistStatusSchema = z.enum(
  WAITLIST_STATUSES as [WaitlistStatus, ...WaitlistStatus[]]);
const putReservationConfigSchema = z.object({
  reservationsEnabled: z.boolean().optional(),
  waitlistEnabled: z.boolean().optional(),
  autoConfirm: z.boolean().optional(),
  capacityPeople: z.number().int().min(1).max(10_000).optional(),
  slotMinutes: z.number().int().min(5).max(240).optional(),
  opensAt: hhmmSchema.optional(),
  closesAt: hhmmSchema.optional(),
  timezone: z.string().trim().min(1).max(64)
    .refine(isValidTimeZone, "Fuso horário inválido").optional(),
  minAdvanceMinutes: z.number().int().min(0).max(10_080).optional(),
  maxAdvanceDays: z.number().int().min(1).max(365).optional(),
  durationMinutes: z.number().int().min(15).max(720).optional(),
  toleranceMinutes: z.number().int().min(0).max(240).optional(),
  maxPartySize: partySizeSchema.optional(),
  reminderMinutesBefore: z.number().int().min(0).max(10_080).optional(),
  waitlistAvgTurnMinutes: z.number().int().min(5).max(720).optional(),
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const createReservationSchema = z.object({
  name: nameSchema,
  phone: phoneSchema,
  partySize: partySizeSchema,
  reservedAt: reservedAtSchema,
  notes: guestNotesSchema,
  tableId: uuidSchema.nullable().optional(),
  status: z.enum(["pendente", "confirmada"]).optional(),
  // Furar a capacidade da janela: só owner/manager (checado na rota).
  overrideCapacity: z.boolean().optional(),
}).strict();
const patchReservationSchema = z.object({
  name: nameSchema.optional(),
  phone: phoneSchema.optional(),
  partySize: partySizeSchema.optional(),
  reservedAt: reservedAtSchema.optional(),
  notes: guestNotesSchema,
  tableId: uuidSchema.nullable().optional(),
  overrideCapacity: z.boolean().optional(),
}).strict().refine(
  (obj) => Object.entries(obj).some(
    ([k, v]) => k !== "overrideCapacity" && v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const listReservationsQuerySchema = z.object({
  date: dateStrSchema.optional(),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  status: z.enum(["pendente", "confirmada", "sentada", "no_show",
                  "cancelada", "all"]).optional(),
}).strict();
const seatGuestSchema = z.object({
  tableId: uuidSchema.optional(),
}).strict();
const cancelGuestSchema = z.object({
  reason: z.string().trim().max(500).nullable().optional(),
}).strict();
const noShowSchema = z.object({
  force: z.boolean().optional(),
}).strict();
const createWaitlistSchema = z.object({
  name: nameSchema,
  phone: phoneSchema.nullable().optional(),
  partySize: partySizeSchema,
  notes: guestNotesSchema,
}).strict();
const patchWaitlistSchema = z.object({
  name: nameSchema.optional(),
  phone: phoneSchema.nullable().optional(),
  partySize: partySizeSchema.optional(),
  notes: guestNotesSchema,
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const listWaitlistQuerySchema = z.object({
  includeFinished: z.enum(["true", "false"]).optional(),
}).strict();
const callNextSchema = z.object({
  // Mesa que vagou (ex.: alerta mesa_vaga): contexto p/ auditoria;
  // quem senta onde é decisão da equipe no passo seguinte.
  tableId: uuidSchema.optional(),
}).strict();
const publicReservationSchema = z.object({
  name: nameSchema,
  phone: phoneSchema,
  partySize: partySizeSchema,
  reservedAt: reservedAtSchema,
  notes: guestNotesSchema,
}).strict();
const publicWaitlistSchema = z.object({
  name: nameSchema,
  phone: phoneSchema,
  partySize: partySizeSchema,
  notes: guestNotesSchema,
}).strict();
const availabilityQuerySchema = z.object({
  date: dateStrSchema,
  partySize: z.coerce.number().int().min(1).max(500).optional(),
}).strict();

// ---- Fidelidade e cupons (migration 0018, item 4) ----
// Gerir (config/cupons/clientes/ajuste/sumidos/link): owner/manager
// com senha completa. Aplicar (preview/benefício na comanda):
// owner/manager/cashier/waiter. Cozinha sem acesso (403). Saldo só
// com telefone + código de acesso (link público) — nunca só telefone.
const couponCodeSchema = z.string().trim().min(3).max(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/,
    "Código do cupom só pode ter letras, números, hífen e underline");
const benefitChannelSchema = z.enum(
  BENEFIT_CHANNELS as [BenefitChannel, ...BenefitChannel[]]);
const putLoyaltyConfigSchema = z.object({
  enabled: z.boolean().optional(),
  pointsPerReal: z.number().finite().min(0.01).max(1000).optional(),
  pointValueCents: z.number().int().min(1).max(100_000).optional(),
  minRedeemPoints: z.number().int().min(1).max(10_000_000).optional(),
  pointsExpiryDays: z.number().int().min(1).max(3650)
    .nullable().optional(),
  allowCombineCouponPoints: z.boolean().optional(),
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const couponFieldsSchema = {
  code: couponCodeSchema,
  description: z.string().trim().max(500).optional(),
  discountType: z.enum(["percent", "fixed"]),
  discountValue: z.number().finite().positive().max(2_147_483_647),
  minOrderCents: moneyCentsSchema.optional(),
  startsAt: reservedAtSchema.nullable().optional(),
  endsAt: reservedAtSchema.nullable().optional(),
  totalLimit: z.number().int().min(1).max(10_000_000)
    .nullable().optional(),
  perCustomerLimit: z.number().int().min(1).max(10_000_000)
    .nullable().optional(),
  firstPurchaseOnly: z.boolean().optional(),
  birthdayOnly: z.boolean().optional(),
  birthdayWindow: z.enum(["day", "month"]).optional(),
  channels: z.array(benefitChannelSchema).min(1).max(3).optional(),
  restrictedPhone: phoneSchema.nullable().optional(),
  active: z.boolean().optional(),
};
function checkCouponValues(
  value: { discountType?: string; discountValue?: number;
           startsAt?: Date | null; endsAt?: Date | null },
  ctx: z.RefinementCtx,
) {
  if (value.discountType === "percent" &&
      value.discountValue !== undefined &&
      value.discountValue > 100)
    ctx.addIssue({ code: "custom", path: ["discountValue"],
      message: "Cupom percentual vai até 100%" });
  if (value.startsAt && value.endsAt &&
      value.endsAt <= value.startsAt)
    ctx.addIssue({ code: "custom", path: ["endsAt"],
      message: "Validade final precisa ser depois do início" });
}
const createCouponSchema = z.object(couponFieldsSchema).strict()
  .superRefine(checkCouponValues);
const patchCouponSchema = z.object({
  ...couponFieldsSchema,
  code: couponCodeSchema.optional(),
  discountType: z.enum(["percent", "fixed"]).optional(),
  discountValue: z.number().finite().positive()
    .max(2_147_483_647).optional(),
}).strict().superRefine(checkCouponValues).refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const createLoyaltyAccountSchema = z.object({
  phone: phoneSchema,
  name: nameSchema.nullable().optional(),
  birthday: birthdaySchema.nullable().optional(),
}).strict();
const patchLoyaltyAccountSchema = z.object({
  name: nameSchema.nullable().optional(),
  birthday: birthdaySchema.nullable().optional(),
}).strict().refine(
  (obj) => Object.values(obj).some((v) => v !== undefined),
  { message: "Informe ao menos um campo para atualizar" });
const adjustPointsSchema = z.object({
  points: z.number().int().min(-10_000_000).max(10_000_000)
    .refine((v) => v !== 0, "Informe quantos pontos ajustar"),
  reason: z.string().trim().min(3).max(500),
}).strict();
const listLoyaltyAccountsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
}).strict();
const lapsedQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(3650).optional(),
}).strict();
const returnCouponSchema = z.object({
  discountType: z.enum(["percent", "fixed"]).optional(),
  discountValue: z.number().finite().positive()
    .max(2_147_483_647).optional(),
  minOrderCents: moneyCentsSchema.optional(),
  validDays: z.number().int().min(1).max(365).optional(),
  channels: z.array(benefitChannelSchema).min(1).max(3).optional(),
}).strict().superRefine(checkCouponValues);
const benefitRequestSchema = z.object({
  phone: phoneSchema.nullable().optional(),
  name: nameSchema.nullable().optional(),
  birthday: birthdaySchema.nullable().optional(),
  couponCode: couponCodeSchema.nullable().optional(),
  redeemPoints: z.number().int().min(0).max(10_000_000).optional(),
}).strict();
const previewBenefitsSchema = benefitRequestSchema.extend({
  orderId: uuidSchema.optional(),
  subtotalCents: moneyCentsSchema.optional(),
  channel: benefitChannelSchema.optional(),
}).strict();
const identifyCustomerSchema = z.object({
  phone: phoneSchema,
  name: nameSchema.nullable().optional(),
  birthday: birthdaySchema.nullable().optional(),
}).strict();
const publicBalanceSchema = z.object({
  phone: phoneSchema,
  code: z.string().trim().min(4).max(20),
}).strict();
const publicBenefitSchema = benefitRequestSchema.extend({
  // Código de acesso: obrigatório p/ resgatar pontos no público.
  loyaltyCode: z.string().trim().min(4).max(20)
    .nullable().optional(),
}).strict();

/** Config sem hash do token; hasPublicToken diz se o link existe. */
const publicLoyaltyConfig = (s: LoyaltyConfig) => ({
  enabled: s.enabled,
  pointsPerReal: s.pointsPerReal,
  pointValueCents: s.pointValueCents,
  minRedeemPoints: s.minRedeemPoints,
  pointsExpiryDays: s.pointsExpiryDays,
  allowCombineCouponPoints: s.allowCombineCouponPoints,
  hasPublicToken: Boolean(s.publicTokenHash),
});
/** Subconjunto público das regras (cardápio/delivery/link de saldo). */
const publicLoyaltyRules = (s: LoyaltyConfig) => ({
  enabled: s.enabled,
  pointsPerReal: s.pointsPerReal,
  pointValueCents: s.pointValueCents,
  minRedeemPoints: s.minRedeemPoints,
  pointsExpiryDays: s.pointsExpiryDays,
  allowCombineCouponPoints: s.allowCombineCouponPoints,
});
const publicCoupon = (c: Coupon) => ({
  id: c.id, code: c.code, description: c.description,
  discountType: c.discountType, discountValue: c.discountValue,
  minOrderCents: c.minOrderCents,
  startsAt: iso(c.startsAt), endsAt: iso(c.endsAt),
  totalLimit: c.totalLimit, perCustomerLimit: c.perCustomerLimit,
  firstPurchaseOnly: c.firstPurchaseOnly,
  birthdayOnly: c.birthdayOnly, birthdayWindow: c.birthdayWindow,
  channels: c.channels, restrictedPhone: c.restrictedPhone,
  active: c.active, redemptionCount: c.redemptionCount,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});
const publicLoyaltyAccount = (a: LoyaltyAccount) => ({
  id: a.id, phone: a.phone, name: a.name, birthday: a.birthday,
  pointsBalance: a.pointsBalance,
  totalSpentCents: a.totalSpentCents,
  purchasesCount: a.purchasesCount,
  lastPurchaseAt: iso(a.lastPurchaseAt),
  hasAccessCode: Boolean(a.accessCodeHash),
  createdAt: a.createdAt.toISOString(),
  updatedAt: a.updatedAt.toISOString(),
});
const publicLoyaltyMovement = (m: LoyaltyMovement) => ({
  id: m.id, accountId: m.accountId, orderId: m.orderId,
  type: m.type, points: m.points, balanceAfter: m.balanceAfter,
  remainingPoints: m.remainingPoints,
  expiresAt: iso(m.expiresAt), reason: m.reason,
  createdBy: m.createdBy, createdAt: m.createdAt.toISOString(),
});
const publicBenefitQuote = (q: BenefitQuote) => ({
  coupon: q.coupon,
  redeemPoints: q.redeemPoints,
  loyaltyDiscountCents: q.loyaltyDiscountCents,
  totalDiscountCents: q.totalDiscountCents,
  account: q.account,
});

/** Config sem o hash do token; hasPublicToken diz se o link existe. */
const publicReservationConfig = (s: ReservationConfig) => ({
  reservationsEnabled: s.reservationsEnabled,
  waitlistEnabled: s.waitlistEnabled,
  autoConfirm: s.autoConfirm,
  capacityPeople: s.capacityPeople,
  slotMinutes: s.slotMinutes,
  opensAt: s.opensAt,
  closesAt: s.closesAt,
  timezone: s.timezone,
  minAdvanceMinutes: s.minAdvanceMinutes,
  maxAdvanceDays: s.maxAdvanceDays,
  durationMinutes: s.durationMinutes,
  toleranceMinutes: s.toleranceMinutes,
  maxPartySize: s.maxPartySize,
  reminderMinutesBefore: s.reminderMinutesBefore,
  waitlistAvgTurnMinutes: s.waitlistAvgTurnMinutes,
  hasPublicToken: Boolean(s.publicTokenHash),
});
const publicGuestNotification = (n: GuestNotification) => ({
  id: n.id, kind: n.kind, channel: n.channel, status: n.status,
  simulated: true, message: n.message,
  scheduledAt: iso(n.scheduledAt), recordedAt: iso(n.recordedAt),
  createdAt: n.createdAt.toISOString(),
});
interface ReservationViewCtx {
  tableLabel: string | null;
  now: Date;
  toleranceMinutes: number;
  reminder: GuestNotification | null;
}
const publicReservation = (r: Reservation, ctx: ReservationViewCtx) => ({
  id: r.id, code: r.code, status: r.status,
  customerName: r.customerName, phone: r.phone,
  partySize: r.partySize,
  reservedAt: r.reservedAt.toISOString(),
  tableId: r.tableId, tableLabel: ctx.tableLabel, orderId: r.orderId,
  notes: r.notes, source: r.source,
  // Atrasado: horário + tolerância já passaram e ninguém sentou.
  late: (r.status === "pendente" || r.status === "confirmada") &&
    ctx.now.getTime() >
      r.reservedAt.getTime() + ctx.toleranceMinutes * 60_000,
  reminder: ctx.reminder ? {
    status: ctx.reminder.status, simulated: true,
    scheduledAt: iso(ctx.reminder.scheduledAt),
    recordedAt: iso(ctx.reminder.recordedAt),
  } : null,
  confirmedAt: iso(r.confirmedAt), seatedAt: iso(r.seatedAt),
  cancelledAt: iso(r.cancelledAt), noShowAt: iso(r.noShowAt),
  cancelReason: r.cancelReason,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});
interface WaitlistViewCtx {
  tableLabel: string | null;
  position: number | null;
  estimatedWaitMinutes: number | null;
}
const publicWaitlistEntry = (e: WaitlistEntry, ctx: WaitlistViewCtx) => ({
  id: e.id, code: e.code, status: e.status,
  customerName: e.customerName, phone: e.phone,
  partySize: e.partySize, notes: e.notes, source: e.source,
  position: ctx.position,
  estimatedWaitMinutes: ctx.estimatedWaitMinutes,
  tableId: e.tableId, tableLabel: ctx.tableLabel, orderId: e.orderId,
  calledAt: iso(e.calledAt), seatedAt: iso(e.seatedAt),
  cancelledAt: iso(e.cancelledAt),
  createdAt: e.createdAt.toISOString(),
  updatedAt: e.updatedAt.toISOString(),
});

/** secretRef nunca volta em claro: só "***" quando presente. */
const publicDeliveryChannel = (c: DeliveryChannel) => ({
  id: c.id, tenantId: c.tenantId, type: c.type, enabled: c.enabled,
  config: c.config, secretRef: c.secretRef ? "***" : null,
  hasPublicToken: Boolean(c.publicTokenHash),
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});
const publicCustomer = (c: Customer) => ({
  id: c.id, tenantId: c.tenantId, name: c.name, phone: c.phone,
  address: c.address, ordersCount: c.ordersCount,
  totalSpentCents: c.totalSpentCents, lastOrderAt: iso(c.lastOrderAt),
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});
const publicCourier = (c: Courier) => ({
  id: c.id, tenantId: c.tenantId, name: c.name, phone: c.phone,
  active: c.active,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});
const publicDeliveryOrder = (v: DeliveryOrderView) => {
  const d = v.deliveryOrder;
  return {
    id: d.id, tenantId: d.tenantId, orderId: d.orderId,
    channelId: d.channelId, channelType: d.channelType,
    externalId: d.externalId, customerId: d.customerId,
    fulfillment: d.fulfillment, address: d.address,
    neighborhood: d.neighborhood,
    deliveryFeeCents: d.deliveryFeeCents,
    channelFeePercent: d.channelFeePercent,
    paymentChannel: d.paymentChannel, paymentMethod: d.paymentMethod,
    status: d.status, courierId: d.courierId,
    estimatedMinutes: d.estimatedMinutes, code: d.code,
    sandbox: d.sandbox, note: d.note, cancelReason: d.cancelReason,
    receivedAt: d.receivedAt.toISOString(),
    acceptedAt: iso(d.acceptedAt), preparingAt: iso(d.preparingAt),
    readyAt: iso(d.readyAt), dispatchedAt: iso(d.dispatchedAt),
    deliveredAt: iso(d.deliveredAt), cancelledAt: iso(d.cancelledAt),
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    customer: v.customer ? publicCustomer(v.customer) : null,
    courier: v.courier ? publicCourier(v.courier) : null,
    order: publicOrderDetail(v.order),
    // Total cobrado (inclui taxa de entrega como item): fechada usa o
    // total gravado; aberta/cancelada, o subtotal dos itens ativos.
    totalCents: v.order.order.status === "closed"
      ? v.order.order.totalCents
      : Math.max(0, v.order.itemsSubtotalCents -
          v.order.order.discountCents),
  };
};
const publicIngredient = (i: Ingredient) => ({
  id: i.id, tenantId: i.tenantId, name: i.name, unit: i.unit,
  costMillicentsPerUnit: i.costMillicentsPerUnit,
  costCentsPerUnit: i.costMillicentsPerUnit / 1000,
  stockQuantity: i.stockQuantity, minStockQuantity: i.minStockQuantity,
  stockValueCents: Math.round(
    i.stockQuantity * i.costMillicentsPerUnit / 1000),
  lowStock: i.active && (i.stockQuantity < 0 ||
    (i.minStockQuantity > 0 &&
     i.stockQuantity <= i.minStockQuantity)),
  active: i.active,
  createdAt: i.createdAt.toISOString(),
  updatedAt: i.updatedAt.toISOString(),
});
const publicStockMovement = (m: StockMovement) => ({
  id: m.id, tenantId: m.tenantId, ingredientId: m.ingredientId,
  type: m.type, quantity: m.quantity,
  unitCostMillicents: m.unitCostMillicents,
  totalCostCents: m.totalCostCents, reason: m.reason,
  orderId: m.orderId, createdBy: m.createdBy,
  createdAt: m.createdAt.toISOString(),
});
const publicFinancialEntry = (e: FinancialEntry) => ({
  id: e.id, tenantId: e.tenantId, type: e.type, category: e.category,
  description: e.description, amountCents: e.amountCents,
  dueDate: e.dueDate, paidAt: e.paidAt,
  paymentMethod: e.paymentMethod, origin: e.origin,
  orderId: e.orderId, createdBy: e.createdBy,
  status: e.paidAt ? "paid" : "open",
  createdAt: e.createdAt.toISOString(),
  updatedAt: e.updatedAt.toISOString(),
});

// ---- Painel do vendedor (0010): serializers públicos do admin ----
const publicPlan = (plan: Plan) => ({
  id: plan.id, name: plan.name, slug: plan.slug,
  priceCents: plan.priceCents, limits: plan.limits,
  features: plan.features, graceDays: plan.graceDays,
  active: plan.active,
  createdAt: plan.createdAt.toISOString(),
  updatedAt: plan.updatedAt.toISOString(),
});
const publicSubscription = (sub: Subscription) => ({
  id: sub.id, tenantId: sub.tenantId, planId: sub.planId,
  status: sub.status, billingCycle: sub.billingCycle,
  paymentMethod: sub.paymentMethod,
  trialEndsAt: iso(sub.trialEndsAt),
  nextBillingAt: iso(sub.nextBillingAt),
  currentPeriodStart: iso(sub.currentPeriodStart),
  currentPeriodEnd: iso(sub.currentPeriodEnd),
  graceDays: sub.graceDays, startedAt: sub.startedAt.toISOString(),
  cancelledAt: iso(sub.cancelledAt),
  createdAt: sub.createdAt.toISOString(),
  updatedAt: sub.updatedAt.toISOString(),
});
const publicInvoice = (invoice: SubscriptionInvoice) => ({
  id: invoice.id, tenantId: invoice.tenantId,
  subscriptionId: invoice.subscriptionId,
  amountCents: invoice.amountCents, status: invoice.status,
  method: invoice.method, provider: invoice.provider,
  externalId: invoice.externalId, description: invoice.description,
  paymentInstructions: invoice.paymentInstructions,
  // Cobrança simulada é marcada em toda resposta (nunca fingir real).
  simulated: invoice.provider === "simulated",
  dueAt: invoice.dueAt.toISOString(), paidAt: iso(invoice.paidAt),
  createdAt: invoice.createdAt.toISOString(),
  updatedAt: invoice.updatedAt.toISOString(),
});
const publicTenantNote = (note: TenantNote) => ({
  id: note.id, tenantId: note.tenantId, authorId: note.authorId,
  authorName: note.authorName, body: note.body,
  createdAt: note.createdAt.toISOString(),
});
const publicPlatformAudit = (entry: PlatformAuditEntry) => ({
  id: entry.id, actorId: entry.actorId, actorName: entry.actorName,
  actorEmail: entry.actorEmail, action: entry.action,
  tenantId: entry.tenantId, tenantName: entry.tenantName,
  details: entry.details, createdAt: entry.createdAt.toISOString(),
});

/** URL sem token p/ log: rotas públicas carregam segredo no caminho. */
function maskUrlForLog(url: string): string {
  return url.split("?")[0]!
    .replace(
      /\/(public\/(?:menu|delivery|invites|reservations|loyalty))\/[^/]+/g,
      "/$1/[token]")
    .replace(/(\/orders)\/[^/]+$/, "$1/[token]")
    .replace(/\/redefinir-senha\/[^/]+/g, "/redefinir-senha/[token]");
}

export function buildApp(store: Store, config: AppConfig): FastifyInstance {
  const platformAdminEmails = new Set(
    (config.platformAdminEmails ?? [])
      .map((e) => e.trim().toLowerCase()).filter(Boolean));
  const googleConfig = googleAuthEnabled(config.googleAuth)
    ? config.googleAuth : null;
  const googleVerifier = googleConfig
    ? new GoogleIdTokenVerifier(googleConfig, config.googleAuthDeps)
    : null;
  const emailAdapter = config.emailAdapter ?? new LogEmailAdapter({
    production: (config.nodeEnv ?? process.env.NODE_ENV) === "production",
    appBaseUrl: config.appBaseUrl,
  });
  const accessTtl = config.accessTokenTtlSeconds ?? 15 * 60;
  const refreshTtlMs = (config.refreshTokenTtlDays ?? 30) * 24 * 3600 * 1000;
  const app = Fastify({
    // Sem TRUST_PROXY, X-Forwarded-For é ignorado (req.ip real).
    // Cast: a união boolean|number|string alarga os generics do
    // Fastify; em runtime o valor passa como veio da config.
    trustProxy: (config.trustProxy ?? false) as boolean,
    logger: config.logger
      ? {
          level: process.env.LOG_LEVEL ?? "info",
          // Nunca logar credencial/token, mesmo em erro. A URL vai
          // mascarada: token público mora no caminho/query.
          redact: [
            "req.headers.authorization", "req.headers['x-edge-token']",
            "req.headers['x-signature']", "req.headers.cookie",
            "req.headers['x-participant-token']",
          ],
          serializers: {
            req: (req: {
              method: string; url: string; ip?: string;
              headers: Record<string, unknown>;
            }) => ({
              method: req.method,
              url: maskUrlForLog(req.url ?? ""),
              remoteAddress: req.ip,
              headers: req.headers,
            }),
          },
        }
      : false,
    // Corpo acima de 1 MiB vira 413 tratado (ver setErrorHandler).
    bodyLimit: 1024 * 1024,
  });

  // Barramento SSE + motor de alertas (migration 0008). Avaliação por
  // evento: escritas que mudam comanda/item/mesa/câmera/zona/regras/
  // simulador disparam evaluateAlerts antes da resposta sair (hook
  // onSend), para o alerta já existir quando o web recarregar.
  // Ingestão do edge e QR público chamam evaluateAlertsQuiet direto
  // (não têm tenantId na rota). Ack/resolve NÃO avaliam: resolver na
  // mão com a condição presente não recria na hora (só na próxima
  // avaliação/varredura). Falha da avaliação nunca derruba a escrita.
  const events = new EventBus();
  const nowFn = config.now ?? (() => new Date());
  const evaluateBound = (tenantId: string, at?: Date) =>
    evaluateAlerts(store, tenantId, at ?? nowFn(), events);
  async function evaluateAlertsQuiet(tenantId: string) {
    try {
      await evaluateBound(tenantId);
    } catch (err) {
      app.log.error(err);
    }
  }
  app.decorate("evaluateAlerts", evaluateBound);
  const ALERT_EVAL_PATH =
    /^\/tenants\/[^/]+\/(orders|kds|tables|cameras|camera-zones|alert-rules|simulator|ingredients|stock|delivery-orders|reservations|waitlist)(\/|$)/;
  app.addHook("onSend", async (req, reply, payload) => {
    if (req.method !== "GET" && reply.statusCode < 300 &&
        ALERT_EVAL_PATH.test(req.url.split("?")[0] ?? "")) {
      const tenantId = (req.params as { tenantId?: string })?.tenantId;
      if (tenantId) await evaluateAlertsQuiet(tenantId);
    }
    return payload;
  });
  // Varredura periódica: alertas por tempo (esperando_pedido etc.)
  // disparam mesmo sem evento novo. 0/ausente desliga (testes).
  const alertScanSeconds = config.alertScanSeconds ?? 0;
  if (alertScanSeconds > 0) {
    const scan = setInterval(() => {
      void (async () => {
        for (const tenantId of await store.listTenantIds()) {
          await evaluateAlertsQuiet(tenantId);
          // Lembrete de reserva vencido: adaptador simulado registra
          // (0017); falha aqui não derruba a varredura de alertas.
          await store.recordDueGuestReminders(tenantId, nowFn())
            .catch((err) => app.log.error(err));
          // Pontos vencidos expiram também sem ninguém consultar.
          await store.expireLoyaltyPoints(tenantId, nowFn())
            .catch((err) => app.log.error(err));
        }
      })().catch((err) => app.log.error(err));
    }, alertScanSeconds * 1000);
    scan.unref?.();
    app.addHook("onClose", async () => clearInterval(scan));
  }

  // Régua de cobrança da assinatura (0010): mesma ideia da varredura
  // de alertas — relógio injetável p/ teste, intervalo no server.
  const billingProvider = new SimulatedBillingProvider();
  const evaluateBillingBound = (at?: Date) =>
    evaluateBilling(store, at ?? nowFn(), billingProvider);
  app.decorate("evaluateBilling", evaluateBillingBound);
  const billingScanSeconds = config.billingScanSeconds ?? 0;
  if (billingScanSeconds > 0) {
    const scan = setInterval(() => {
      void evaluateBillingBound().catch((err) => app.log.error(err));
    }, billingScanSeconds * 1000);
    scan.unref?.();
    app.addHook("onClose", async () => clearInterval(scan));
  }

  // Poda de retenção (LGPD): apaga ocupação/alertas resolvidos/
  // auditoria além do prazo e tokens/convites expirados. Nunca
  // toca dado operacional/financeiro. Varredura diária no server
  // (RETENTION_SCAN_SECONDS); o admin pode rodar na mão em
  // POST /admin/retention/run. Falha da poda nunca derruba a API.
  async function runRetentionPrune(at = nowFn()) {
    const dayMs = 24 * 3600 * 1000;
    const before = (days: number) =>
      new Date(at.getTime() - days * dayMs);
    return store.pruneRetention({
      occupancyBefore: before(config.occupancyRetentionDays ?? 90),
      resolvedAlertsBefore: before(
        config.resolvedAlertRetentionDays ?? 180),
      auditBefore: before(config.auditRetentionDays ?? 365),
      now: at,
    });
  }
  const retentionScanSeconds = config.retentionScanSeconds ?? 0;
  if (retentionScanSeconds > 0) {
    const scan = setInterval(() => {
      runRetentionPrune().catch((err) => app.log.error(err));
    }, retentionScanSeconds * 1000);
    scan.unref?.();
    app.addHook("onClose", async () => clearInterval(scan));
  }

  // Corpo cru guardado p/ conferir a assinatura HMAC do webhook Pix
  // (a assinatura é sobre os bytes recebidos, não do JSON reserializado).
  app.addContentTypeParser(
    "application/json", { parseAs: "string" },
    (req, body, done) => {
      const rawBody = typeof body === "string" ? body : "";
      (req as FastifyRequest & { rawBody?: string }).rawBody = rawBody;
      if (!rawBody.trim()) return done(null, {});
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return done(badRequest("JSON inválido"), undefined);
      }
      // Byte NUL em qualquer texto do corpo: o Postgres recusa
      // (22021, viraria 500) e nenhum campo legítimo o usa. Recusa
      // aqui, igual p/ MemoryStore e PgStore, em vez de gravar na
      // memória e explodir só em produção.
      const stack: unknown[] = [parsed];
      while (stack.length > 0) {
        const value = stack.pop();
        if (typeof value === "string") {
          if (value.includes("\u0000"))
            return done(badRequest(
              "Dados inválidos: caractere de controle não permitido"),
              undefined);
        } else if (Array.isArray(value)) {
          stack.push(...value);
        } else if (value !== null && typeof value === "object") {
          for (const [key, entry] of Object.entries(value)) {
            if (key.includes("\u0000"))
              return done(badRequest(
                "Dados inválidos: caractere de controle não permitido"),
                undefined);
            stack.push(entry);
          }
        }
      }
      done(null, parsed);
    },
  );

  // CORS manual (sem dependência nova): o web dev roda em outra origem
  // (http://localhost:5173) e chama a API com Authorization: Bearer.
  // Só origens da lista (CORS_ORIGINS) recebem os headers; preflight
  // (OPTIONS) responde 204 sem exigir autenticação.
  const corsOrigins = config.corsOrigins ?? ["http://localhost:5173"];
  const isProduction =
    (config.nodeEnv ?? process.env.NODE_ENV) === "production";
  // Em produção, confirmação simulada de pagamento NÃO existe: sem
  // provedor real, ninguém fecha conta "como se tivesse pago" e os
  // segredos sandbox conhecidos não assinam webhook nenhum.
  function webhookSecret(
    configured: string | undefined, sandboxSecret: string,
    sandboxAllowed: boolean,
  ): string | null {
    if (configured)
      return isProduction && configured === sandboxSecret
        ? null : configured;
    return sandboxAllowed && !isProduction ? sandboxSecret : null;
  }
  function forbidSimulatedPaymentConfirmation() {
    if (isProduction)
      throw new ApiError(403, "simulated_disabled",
        "Confirmação simulada de pagamento está desligada em " +
        "produção; conecte um provedor real para receber");
  }
  app.addHook("onRequest", async (req, reply) => {
    // %00 na URL (path/query): idem corpo — NUL não é id, token nem
    // busca legítima, e no Postgres viraria erro 22021/500.
    if (/%00/i.test(req.url ?? ""))
      return reply.status(400).send({
        error: {
          code: "bad_request",
          message: "Dados inválidos: caractere de controle " +
            "não permitido",
        },
      });
    // Headers de segurança em toda resposta (API JSON/DANFE/CSV):
    // sem sniffing de conteúdo, sem embutir em iframe de terceiros,
    // sem vazar URL (com token público) no Referer e sem cache de
    // dados sensíveis/tokenizados em proxy ou navegador.
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Cache-Control", "no-store");
    // API só devolve JSON/CSV/texto: nada aqui deve executar como
    // página nem ser embutido (DANFE HTML vai dentro do JSON).
    reply.header(
      "Content-Security-Policy",
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    if (isProduction)
      reply.header(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains");
    const origin = req.headers.origin;
    // Fora de produção, qualquer origem da rede local é liberada: o
    // web aberto pelo IP (celular/outro PC) tem origem
    // http://192.168.x.x:5173, que não está na lista fixa — sem isto
    // o navegador bloqueia e "a API não comunica". Em produção, só a
    // lista explícita (CORS_ORIGINS) vale.
    const originAllowed = origin !== undefined &&
      (corsOrigins.includes(origin) ||
        (!isProduction && isPrivateLanOrigin(origin)));
    if (origin) reply.header("Vary", "Origin");
    if (origin && originAllowed) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      );
      reply.header(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type, X-Signature, X-Edge-Token, " +
        "X-Participant-Token",
      );
      reply.header("Access-Control-Max-Age", "86400");
    }
    const isPreflight = req.method === "OPTIONS" && origin !== undefined &&
      req.headers["access-control-request-method"] !== undefined;
    if (isPreflight) return reply.status(204).send();
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send({
      error: { code: "not_found", message: "Rota não encontrada" },
    }));

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiError) {
      return reply.status(err.status).send({
        error: { code: err.code, message: err.message, details: err.details },
      });
    }
    if (err instanceof z.ZodError) {
      const details = err.issues.map((i) => ({
        path: i.path.join("."), message: i.message,
      }));
      const first = details[0];
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: first
            ? `Dados inválidos: ${first.path ? `${first.path} — ` : ""}` +
              first.message
            : "Dados inválidos",
          details,
        },
      });
    }
    // Erros do próprio Fastify (corpo grande demais, content-type
    // não suportado, URL malformada...): são 4xx do cliente, nunca
    // "erro interno". Mensagem em português, sem vazar detalhe interno.
    const fastifyErr = err as { statusCode?: number; code?: string };
    if (typeof fastifyErr.statusCode === "number" &&
        fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      const messages: Record<number, string> = {
        400: "Requisição inválida",
        404: "Rota não encontrada",
        413: "Dados enviados são grandes demais",
        415: "Formato de dados não suportado; envie JSON",
      };
      return reply.status(fastifyErr.statusCode).send({
        error: {
          code: fastifyErr.code ?? "bad_request",
          message: messages[fastifyErr.statusCode] ??
            "Requisição inválida",
        },
      });
    }
    // Rede de segurança p/ erro do Postgres que escapou dos stores
    // (constraint nova, corrida): vira 4xx amigável, nunca 500 cru.
    // O detalhe técnico fica só no log do servidor.
    const pgCode = (err as { code?: string }).code;
    const pgMessages: Record<string, [number, string]> = {
      "23505": [409, "Registro já existe ou está duplicado"],
      "23503": [409, "Registro ligado a outros dados; desative em vez de excluir"],
      "23514": [400, "Dados fora do limite permitido; confira os valores"],
      "23502": [400, "Faltou um campo obrigatório"],
      "22003": [400, "Valor acima do limite suportado"],
      "22P02": [400, "Identificador inválido"],
    };
    if (pgCode && pgMessages[pgCode]) {
      const [status, message] = pgMessages[pgCode];
      console.error(JSON.stringify({
        level: "warn", msg: "erro de banco tratado", pgCode,
        method: req.method, url: maskUrlForLog(req.url),
        constraint: (err as { constraint?: string }).constraint,
      }));
      return reply.status(status).send({
        error: { code: "database_constraint", message },
      });
    }
    // 500 de verdade: log estruturado no servidor (sem corpo, sem
    // headers, sem segredo) e mensagem genérica p/ o cliente.
    console.error(JSON.stringify({
      level: "error", msg: "erro interno",
      method: req.method, url: maskUrlForLog(req.url),
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    }));
    return reply.status(500).send({
      error: {
        code: "internal_error",
        message: "Algo deu errado no servidor. Tente novamente; " +
          "se continuar, avise o suporte.",
      },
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

  type AuthedUser = User & {
    /** Presente só no token "ver como" (somente leitura, 1 tenant). */
    impersonation?: { tenantId: string };
    /** Sessão de PIN do terminal: curta, presa a um tenant. */
    pinSession?: { tenantId: string };
  };

  /**
   * Áreas sensíveis que PIN não abre (pedem senha completa, se o
   * papel permitir): financeiro, configurações (escrita), equipe,
   * integrações e o painel master. Leitura de settings continua
   * liberada (aparência/bloqueio automático do terminal).
   */
  function pinBlockedPath(method: string, path: string): boolean {
    if (path.startsWith("/admin/") || path === "/admin") return true;
    // Ações de conta (não do terminal): criar estabelecimento e
    // aceitar convite pedem senha completa — PIN é sessão presa a
    // UM tenant e não pode ganhar acesso a outro.
    if (path === "/tenants" && method !== "GET") return true;
    if (path.startsWith("/public/invites/")) return true;
    const seg = path.split("/").filter(Boolean);
    if (seg[0] !== "tenants" || !seg[2]) return false;
    const resource = seg[2];
    if (["finance", "members", "invites", "integrations"].includes(resource))
      return true;
    if (resource === "settings" && method !== "GET") return true;
    // Configurar reservas/fila e girar o link público: idem
    // (operar reserva/fila no terminal continua liberado).
    if (resource === "reservations" &&
        (seg[3] === "public-token" ||
         (seg[3] === "config" && method !== "GET"))) return true;
    // Fidelidade: gerir (config/cupons/clientes/sumidos/link) pede
    // senha completa; aplicar cupom/pontos no terminal continua.
    if (resource === "loyalty" &&
        (seg[3] === "public-token" || seg[3] === "coupons" ||
         seg[3] === "accounts" || seg[3] === "lapsed" ||
         (seg[3] === "config" && method !== "GET"))) return true;
    // LGPD: exportar/anonimizar cliente de delivery pede senha
    // completa (PIN de terminal não abre).
    if (resource === "customers" &&
        (method !== "GET" || seg[4] === "export")) return true;
    return false;
  }

  async function requireUser(req: FastifyRequest): Promise<AuthedUser> {
    const header = req.headers.authorization ?? "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) throw unauthorized();
    const claims = verifyAccessToken(token, config.jwtSecret);
    if (claims) {
      const user = await store.findUserById(claims.userId);
      if (!user) throw unauthorized("Usuário não existe mais");
      if (claims.authMethod === "pin") {
        if (!claims.tenantId) throw unauthorized("Token inválido ou expirado");
        const path = req.url.split("?")[0] ?? "";
        if (pinBlockedPath(req.method, path))
          throw new ApiError(403, "pin_not_allowed",
            "Esta área pede a senha completa. Saia do PIN e entre " +
            "com e-mail e senha para continuar.");
        return { ...user, pinSession: { tenantId: claims.tenantId } };
      }
      return user;
    }
    // Token de impersonação somente-leitura do painel: preso a um
    // tenant, 15 min, qualquer escrita é bloqueada aqui no servidor
    // (não é só esconder botão no web).
    const impersonation = verifyImpersonationToken(token, config.jwtSecret);
    if (impersonation) {
      if (req.method !== "GET" && req.method !== "HEAD")
        throw new ApiError(403, "IMPERSONATION_READ_ONLY",
          "Visão somente leitura da plataforma: nenhuma alteração " +
          "pode ser feita como o cliente");
      // Preso às rotas do tenant: /me, /tenants e /admin não abrem
      // com o token "ver como" (nem a identidade do admin vaza).
      const path = req.url.split("?")[0] ?? "";
      if (!/^\/tenants\/[^/]+\//.test(path)) throw notFound();
      const admin = await store.findUserById(impersonation.adminId);
      if (!admin || admin.platformRole !== "admin")
        throw unauthorized("Token inválido ou expirado");
      return { ...admin, impersonation: { tenantId: impersonation.tenantId } };
    }
    throw unauthorized("Token inválido ou expirado");
  }

  /**
   * Resolve tenant + papel a partir da membership do usuário autenticado.
   * Nunca confia em tenant_id do cliente: quem não é membro recebe 404.
   */
  /** Recurso do plano exigido pela rota do tenant (0010), se houver. */
  function featureForTenantPath(path: string): PlanFeature | null {
    const segments = path.split("/").filter(Boolean);
    if (segments[0] !== "tenants") return null;
    const resource = segments[2];
    if (resource === "simulator")
      return segments[3] === "delivery" ? "delivery" : "cameras";
    if (["cameras", "camera-zones", "alert-rules", "alerts",
         "edge-devices", "occupancy"].includes(resource ?? ""))
      return "cameras";
    if (["delivery", "delivery-orders", "customers"].includes(resource ?? ""))
      return "delivery";
    if (resource === "ingredients" || resource === "stock" ||
        (resource === "products" && segments[4] === "recipe") ||
        (resource === "modifier-options" && segments[4] === "recipe"))
      return "estoque";
    if (resource === "finance") return "financeiro";
    // qr-token: /tables/:tableId/qr-token; qr-print: /tables/qr-print
    if (resource === "tables" &&
        (segments[4] === "qr-token" || segments[3] === "qr-print"))
      return "qr";
    return null;
  }

  async function requireMembership(req: FastifyRequest, tenantId: string) {
    const user = await requireUser(req);
    if (!uuidSchema.safeParse(tenantId).success) throw notFound();
    const tenant = await store.getTenant(tenantId);
    if (!tenant) throw notFound("Estabelecimento não encontrado");
    if (user.impersonation) {
      // "Ver como": só o tenant do token, só leitura (escrita já
      // barrada em requireUser), inclusive suspenso (suporte).
      if (user.impersonation.tenantId !== tenantId) throw notFound();
      return {
        user,
        membership: {
          tenantId, userId: user.id, role: "owner" as Role,
          createdAt: tenant.createdAt,
        },
        tenant,
      };
    }
    if (user.pinSession && user.pinSession.tenantId !== tenantId)
      throw notFound("Estabelecimento não encontrado");
    const membership = await store.getMembership(tenantId, user.id);
    if (!membership) throw notFound("Estabelecimento não encontrado");
    // Tenant suspenso (fase 5): bloqueia TODAS as rotas
    // /tenants/:id/* p/ membros (inclusive leitura), com código
    // próprio p/ o web mostrar a tela de suspensão. Não-membro
    // continua 404 (não vaza existência nem suspensão). GET /me,
    // login e /admin/* seguem funcionando; dados preservados.
    if (tenant.status === "suspended")
      throw new ApiError(403, "TENANT_SUSPENDED",
        "Estabelecimento suspenso; fale com o suporte da plataforma");
    // Recurso fora do plano (0010): 403 claro de upgrade nas rotas do
    // recurso. Admin da plataforma tem bypass (suporte/teste).
    const feature = featureForTenantPath(req.url.split("?")[0] ?? "");
    if (feature && user.platformRole !== "admin") {
      const current = await store.ensureTenantSubscription(
        tenantId, nowFn());
      if (current) assertPlanFeature(current.plan, feature);
    }
    return { user, membership, tenant };
  }

  /** Limite do plano ao criar mesa/usuário/câmera (admin: bypass). */
  async function enforcePlanLimit(
    user: AuthedUser, tenantId: string,
    kind: "tables" | "users" | "cameras",
  ) {
    if (user.platformRole === "admin") return;
    const current = await store.ensureTenantSubscription(tenantId, nowFn());
    if (!current) return;
    const usage = await store.tenantUsage(tenantId);
    const labels = {
      tables: "mesas", users: "usuários da equipe", cameras: "câmeras",
    } as const;
    assertPlanLimit(
      current.plan, labels[kind], current.plan.limits[kind], usage[kind]);
  }

  /** Recurso do plano em rota pública: desligado = 404 genérico. */
  async function assertPublicPlanFeature(
    tenantId: string, feature: PlanFeature,
  ) {
    const current = await store.ensureTenantSubscription(tenantId, nowFn());
    if (current && !current.plan.features[feature]) throw notFound();
  }

  /**
   * Admin da plataforma (platform_role='admin'). Qualquer outro
   * usuário autenticado — inclusive owner de tenant — recebe 404
   * (a área /admin não vaza existência). Sem token: 401.
   */
  async function requirePlatformAdmin(req: FastifyRequest) {
    const user = await requireUser(req);
    // Token "ver como" nunca abre o painel da plataforma.
    if (user.impersonation || user.pinSession ||
        user.platformRole !== "admin")
      throw notFound();
    return user;
  }

  // ---- 2FA TOTP do admin da plataforma (0013) ----
  const totpKeyMaterial = config.totpEncryptionKey ?? config.jwtSecret;

  /**
   * Confere código TOTP ou de recuperação de um usuário com 2FA
   * ativo, com anti-replay/uso único no store. Retorna como entrou
   * ("totp" | "recovery") ou null. Segredo ilegível (chave trocada)
   * só aceita código de recuperação — caminho p/ reconfigurar.
   */
  async function verifySecondFactor(
    userId: string, code: string,
  ): Promise<"totp" | "recovery" | null> {
    const totp = await store.getUserTotp(userId);
    if (!totp?.enabledAt) return null;
    if (looksLikeRecoveryCode(code)) {
      return await store.consumeRecoveryCode(
        userId, hashRecoveryCode(code)) ? "recovery" : null;
    }
    const secret = decryptTotpSecret(
      totp.secretEncrypted, totpKeyMaterial);
    if (!secret) return null;
    const step = verifyTotpCode(secret, code, nowFn().getTime());
    if (step === null) return null;
    // Anti-replay atômico: mesmo código duas vezes = segunda falha.
    return await store.recordTotpUse(userId, step) ? "totp" : null;
  }

  /** Senha atual confere? (reautenticação p/ mexer no 2FA). */
  async function passwordMatches(userId: string, password: string) {
    const user = await store.findUserById(userId);
    return user !== null &&
      await verifyPassword(password, user.passwordHash);
  }

  /**
   * Bootstrap PLATFORM_ADMIN_EMAILS (0014): promove SOMENTE com
   * e-mail comprovado no login Google (email_verified=true, já
   * gravado em email_verified_at pelo vínculo). Cadastro/login por
   * senha NÃO chama isto — qualquer um cadastrava o e-mail do
   * admin com senha própria e virava admin. Só promove (tirar da
   * lista não rebaixa quem já é admin); nenhum endpoint público.
   * `verifiedEmail` é o e-mail comprovado pelo Google, que pode
   * diferir do e-mail gravado na conta vinculada pelo sub.
   */
  async function maybePromotePlatformAdmin(
    user: User, verifiedEmail: string,
  ): Promise<User> {
    if (user.platformRole === "admin" ||
        !platformAdminEmails.has(verifiedEmail.toLowerCase()))
      return user;
    const updated = await store.setPlatformRole(user.id, "admin");
    await store.audit(null, user.id, "platform.admin_promote",
      { email: verifiedEmail, via: "google" });
    return updated ?? { ...user, platformRole: "admin" as const };
  }

  /**
   * Sessão pós-autenticação, igual p/ senha e Google: com TOTP
   * ativo NÃO emite token — devolve o desafio curto p/
   * POST /auth/login/totp (vale p/ web e painel master). Sem
   * TOTP, audita o login e devolve user + tenants + tokens.
   */
  async function sessionOrTotpChallenge(
    user: User, auditAction: string,
    metadata?: Record<string, unknown>,
  ) {
    const totp = await store.getUserTotp(user.id);
    if (totp?.enabledAt) {
      await store.audit(null, user.id, "auth.totp_challenge", metadata);
      return {
        totpRequired: true as const,
        challengeToken: signTotpChallenge(user.id, config.jwtSecret),
        expiresIn: 5 * 60,
      };
    }
    await store.audit(null, user.id, auditAction, metadata);
    const tenants = await store.listTenantsForUser(user.id);
    return {
      user: publicUser(user),
      tenants: tenants.map(({ tenant, role }) =>
        publicTenant(tenant, role)),
      ...(await issueTokens(user.id)),
    };
  }

  /** Escrita em catálogo/salão: só owner/manager (leitura é de qualquer membro). */
  async function requireWriter(req: FastifyRequest, tenantId: string) {
    const { user, membership } = await requireMembership(req, tenantId);
    if (membership.role !== "owner" && membership.role !== "manager")
      throw forbidden("Só dono ou gerente pode fazer alterações");
    return { user, membership };
  }

  // Rate-limit em memória (por processo; Redis quando escalar).
  // Dois usos: checkRate conta toda tentativa (endpoint público);
  // peek/record conta só FALHA (login/PIN/TOTP), p/ sucesso legítimo
  // não consumir a cota e o bloqueio valer mesmo p/ a credencial
  // certa depois de força bruta.
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();
  function pruneRateBuckets(now: number) {
    // Sem poda, chave nova por IP/e-mail/token = crescimento sem
    // limite (DoS de memória). Varre expirados quando fica grande.
    if (rateBuckets.size < 10_000) return;
    for (const [key, entry] of rateBuckets)
      if (entry.resetAt <= now) rateBuckets.delete(key);
  }
  function checkRate(key: string, limit: number, windowMs: number) {
    const now = Date.now();
    pruneRateBuckets(now);
    const entry = rateBuckets.get(key);
    if (!entry || entry.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return;
    }
    entry.count += 1;
    if (entry.count > limit)
      throw new ApiError(429, "rate_limited",
        "Muitas requisições; tente novamente em alguns instantes");
  }
  function rateExceeded(key: string, limit: number): boolean {
    const entry = rateBuckets.get(key);
    return Boolean(entry && entry.resetAt > Date.now() &&
      entry.count >= limit);
  }
  function recordRate(key: string, windowMs: number) {
    const now = Date.now();
    pruneRateBuckets(now);
    const entry = rateBuckets.get(key);
    if (!entry || entry.resetAt <= now)
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    else entry.count += 1;
  }
  const rateLimited = (msg: string) =>
    new ApiError(429, "rate_limited", msg);

  app.get("/health", async (_req, reply) => {
    const db = await store.ping();
    return reply.status(db ? 200 : 503).send({
      status: db ? "ok" : "degraded", database: db ? "ok" : "unreachable",
      // P/ o web montar links (QR/delivery/convite) com o IP da rede
      // local em vez de localhost. Em produção nenhum IP interno vaza:
      // quem manda é o domínio de PUBLIC_BASE_URL.
      ...(isProduction
        ? {}
        : { lanIp: primaryLanIp() }),
      ...(config.publicBaseUrl
        ? { publicBaseUrl: config.publicBaseUrl }
        : {}),
    });
  });

  app.post("/auth/register", async (req, reply) => {
    const body = registerSchema.parse(req.body);
    checkRate(`register:${req.ip}`, 30, 15 * 60 * 1000);
    checkRate(`register-email:${body.email}`, 5, 15 * 60 * 1000);
    const created = await store.createAccount({
      tenantName: body.tenantName,
      tenantSlug: body.tenantSlug ?? slugify(body.tenantName),
      email: body.email,
      name: body.name,
      passwordHash: await hashPassword(body.password),
    });
    const { tenant, membership } = created;
    // Sem promoção por senha (0014): PLATFORM_ADMIN_EMAILS só
    // promove no login Google com e-mail verificado.
    const user = created.user;
    await store.audit(tenant.id, user.id, "auth.register");
    const tokens = await issueTokens(user.id);
    return reply.status(201).send({
      user: publicUser(user),
      tenant: publicTenant(tenant, membership.role),
      ...tokens,
    });
  });

  // Hash descartável p/ gastar o mesmo scrypt quando o e-mail não
  // existe (sem ele, o tempo de resposta revela conta cadastrada).
  const DUMMY_PASSWORD_HASH =
    "scrypt$16384$8$1$" + "A".repeat(22) + "$" + "A".repeat(86);
  app.post("/auth/login", async (req) => {
    const body = loginSchema.parse(req.body);
    const loginWindow = 15 * 60 * 1000;
    if (rateExceeded(`login:${req.ip}:${body.email}`, 10) ||
        rateExceeded(`login-ip:${req.ip}`, 30) ||
        rateExceeded(`login-email:${body.email}`, 50))
      throw rateLimited(
        "Muitas tentativas de login; tente novamente em alguns minutos");
    const found = await store.findUserByEmail(body.email);
    const passwordOk = await verifyPassword(
      body.password, found?.passwordHash ?? DUMMY_PASSWORD_HASH);
    // Erro genérico: não revela se o e-mail existe.
    if (!found || !passwordOk) {
      recordRate(`login:${req.ip}:${body.email}`, loginWindow);
      recordRate(`login-ip:${req.ip}`, loginWindow);
      recordRate(`login-email:${body.email}`, loginWindow);
      throw unauthorized("E-mail ou senha inválidos");
    }
    // Login certo zera o contador deste IP+e-mail: o limite é p/
    // força bruta, não p/ quem entra e sai várias vezes no dia.
    rateBuckets.delete(`login:${req.ip}:${body.email}`);
    // Sem promoção por senha (0014) e com o mesmo 2FA do Google:
    // TOTP ativo devolve desafio, nunca token direto.
    return sessionOrTotpChallenge(found, "auth.login");
  });

  const totpLoginSchema = z.object({
    challengeToken: z.string().min(10).max(500),
    code: z.string().trim().min(6).max(40),
  });
  app.post("/auth/login/totp", async (req) => {
    const body = totpLoginSchema.parse(req.body);
    const challenge = verifyTotpChallenge(
      body.challengeToken, config.jwtSecret);
    if (!challenge)
      throw unauthorized(
        "Desafio expirado; faça login novamente");
    // Força bruta no código: mesmo espírito do rate-limit de login,
    // com teto global por usuário (trocar de IP não zera a conta).
    checkRate(`totp:${req.ip}:${challenge.userId}`, 10, 15 * 60 * 1000);
    if (rateExceeded(`totp-fail:${challenge.userId}`, 20))
      throw rateLimited(
        "Muitas tentativas de código; tente novamente em alguns minutos");
    const user = await store.findUserById(challenge.userId);
    if (!user) throw unauthorized("Usuário não existe mais");
    const method = await verifySecondFactor(user.id, body.code);
    if (!method) {
      recordRate(`totp-fail:${challenge.userId}`, 15 * 60 * 1000);
      await store.audit(null, user.id, "auth.totp_failed");
      throw unauthorized("Código inválido ou já usado");
    }
    await store.audit(null, user.id, "auth.login", { secondFactor: method });
    const tenants = await store.listTenantsForUser(user.id);
    return {
      user: publicUser(user),
      tenants: tenants.map(({ tenant, role }) => publicTenant(tenant, role)),
      ...(await issueTokens(user.id)),
    };
  });

  // ---- Login com Google (OAuth code + PKCE, migration 0014) ----
  // Contrato com o front (web e admin):
  //   GET  /auth/google/config   -> { enabled }
  //   GET  /auth/google/start?app=web|admin&returnOrigin=<origem>
  //        [&invite=<token>]     -> 302 accounts.google.com
  //   GET  /auth/google/callback -> 302 {returnOrigin}/auth/google
  //        ?ticket=<uso único, 2 min>[&needsTenant=1]
  //        ou ?error=<código curto> (sem detalhe sensível)
  //   POST /auth/google/exchange {ticket} -> sessão igual ao login
  //        por senha, ou {totpRequired, challengeToken}, ou
  //        409 google_needs_tenant p/ ticket de cadastro pendente
  //   POST /auth/google/complete {ticket, tenantName} -> cria
  //        conta (se nova) + estabelecimento e devolve a sessão
  // Vínculo: google_sub primeiro; senão e-mail verificado igual ao
  // de uma conta existente vincula o sub sem duplicar; sub
  // divergente já vinculado = erro. Convite no start: e-mail
  // verificado igual ao do convite aceita o convite (cria a conta
  // se nova, sem pedir tenant); diferente = mismatch. app=admin só
  // completa p/ admin da plataforma (após promoção verificada).
  const GOOGLE_TICKET_TTL_MS = 2 * 60 * 1000;
  const GOOGLE_STATE_TTL_SECONDS = 10 * 60;
  const googleNotConfigured = () => new ApiError(
    503, "google_not_configured",
    "Login com Google não está configurado neste servidor");
  const googleTicketInvalid = () => new ApiError(
    401, "google_ticket_invalid",
    "Ticket de login Google inválido ou expirado; entre de novo");

  /** Senha inutilizável da conta só-Google (login por senha não entra). */
  const googleOnlyPasswordHash = () =>
    `google-only$${randomBytes(32).toString("hex")}`;

  async function createGoogleTicket(
    kind: "session" | "needs_tenant", userId: string | null,
    identity: GoogleIdentity, app: "web" | "admin",
  ): Promise<string> {
    const token = newOpaqueToken(32);
    await store.createGoogleLoginTicket({
      tokenHash: hashOpaqueToken(token), kind, userId,
      googleSub: identity.sub, email: identity.email,
      name: identity.name, app,
      expiresAt: new Date(nowFn().getTime() + GOOGLE_TICKET_TTL_MS),
    });
    return token;
  }

  /**
   * Identidade Google comprovada -> ticket. Erros de fluxo sobem
   * como GoogleAuthError (código curto p/ o redirect de erro);
   * nenhum efeito colateral acontece antes das validações de
   * convite/admin (recusa não consome convite nem vincula conta).
   */
  async function resolveGoogleIdentity(
    state: GoogleStatePayload, identity: GoogleIdentity,
  ): Promise<{ ticket: string; needsTenant: boolean }> {
    const bySub = await store.findUserByGoogleSub(identity.sub);
    const byEmail = await store.findUserByEmail(identity.email);
    if (bySub && byEmail && bySub.id !== byEmail.id)
      throw new GoogleAuthError("google_account_conflict",
        "Esta conta Google e este e-mail já pertencem a contas " +
        "diferentes; fale com o suporte");
    let user = bySub ?? byEmail;
    if (user?.googleSub && user.googleSub !== identity.sub)
      throw new GoogleAuthError("google_account_conflict",
        "Este e-mail já está vinculado a outra conta Google");

    let inviteCtx: Awaited<
      ReturnType<Store["findMemberInviteByTokenHash"]>> = null;
    if (state.invite) {
      const found = state.invite.length >= 10
        ? await store.findMemberInviteByTokenHash(
            hashOpaqueToken(state.invite))
        : null;
      if (!found || found.invite.usedAt || found.invite.revokedAt ||
          found.invite.expiresAt.getTime() <= nowFn().getTime() ||
          found.tenant.status === "suspended")
        throw new GoogleAuthError("google_invite_invalid",
          "Convite inválido ou expirado; peça um novo link");
      if (found.invite.email.toLowerCase() !== identity.email)
        throw new GoogleAuthError("google_invite_email_mismatch",
          "Este convite é para outro e-mail; entre com a conta " +
          "Google convidada");
      inviteCtx = found;
    }

    const adminEligible = user?.platformRole === "admin" ||
      platformAdminEmails.has(identity.email);
    if (state.app === "admin" && !adminEligible)
      throw new GoogleAuthError("google_not_admin",
        "Esta conta não é administradora da plataforma");

    const verifiedAt = nowFn();
    const ensureUser = async (): Promise<User> => {
      if (!user) {
        user = await store.createGoogleUser({
          email: identity.email, name: identity.name,
          passwordHash: googleOnlyPasswordHash(),
          googleSub: identity.sub, emailVerifiedAt: verifiedAt,
        });
        return user;
      }
      const wasLinked = Boolean(user.googleSub);
      user = await store.linkGoogleAccount(
        user.id, identity.sub, verifiedAt) ?? user;
      if (!wasLinked)
        await store.audit(null, user.id, "auth.google_link",
          { email: identity.email });
      return user;
    };

    if (inviteCtx) {
      // Limite de usuários do plano, como no aceite por senha —
      // antes de criar conta/consumir o convite.
      if (!adminEligible) {
        try {
          await enforcePlanLimit(
            (user ?? { platformRole: "none" }) as AuthedUser,
            inviteCtx.tenant.id, "users");
        } catch (err) {
          if (err instanceof ApiError && err.code === "PLAN_LIMIT")
            throw new GoogleAuthError("google_plan_limit",
              "O estabelecimento atingiu o limite de usuários " +
              "do plano; fale com quem te convidou");
          throw err;
        }
      }
      const member = await maybePromotePlatformAdmin(
        await ensureUser(), identity.email);
      if (await store.getMembership(inviteCtx.tenant.id, member.id)) {
        // Já é membro: encerra o convite em vez de deixá-lo vivo.
        await store.consumeMemberInvite(inviteCtx.invite.id);
      } else {
        const accepted = await store.acceptMemberInvite(
          inviteCtx.invite.id, member.id);
        if (!accepted)
          throw new GoogleAuthError("google_invite_invalid",
            "Convite inválido ou expirado; peça um novo link");
        await store.audit(inviteCtx.tenant.id, member.id,
          "member.invite_accept",
          { inviteId: inviteCtx.invite.id,
            role: inviteCtx.invite.role, via: "google" });
      }
      return {
        ticket: await createGoogleTicket(
          "session", member.id, identity, state.app),
        needsTenant: false,
      };
    }

    if (user) {
      const linked = await maybePromotePlatformAdmin(
        await ensureUser(), identity.email);
      const tenants = await store.listTenantsForUser(linked.id);
      if (state.app === "web" && tenants.length === 0)
        return {
          ticket: await createGoogleTicket(
            "needs_tenant", linked.id, identity, state.app),
          needsTenant: true,
        };
      return {
        ticket: await createGoogleTicket(
          "session", linked.id, identity, state.app),
        needsTenant: false,
      };
    }

    // Conta nova sem convite: no painel master (e-mail de admin
    // verificado) a conta nasce e entra sem tenant; no web, o
    // cadastro só fecha no complete com o nome do estabelecimento
    // (nenhum usuário é criado antes disso).
    if (state.app === "admin") {
      const created = await maybePromotePlatformAdmin(
        await ensureUser(), identity.email);
      return {
        ticket: await createGoogleTicket(
          "session", created.id, identity, state.app),
        needsTenant: false,
      };
    }
    return {
      ticket: await createGoogleTicket(
        "needs_tenant", null, identity, state.app),
      needsTenant: true,
    };
  }

  app.get("/auth/google/config", async (req) => {
    checkRate(`google-config:${req.ip}`, 300, 60 * 1000);
    return { enabled: googleConfig !== null };
  });

  app.get("/auth/google/start", async (req, reply) => {
    checkRate(`google-start:${req.ip}`, 60, 15 * 60 * 1000);
    if (!googleConfig) throw googleNotConfigured();
    const query = req.query as Record<string, unknown>;
    const appParam = typeof query.app === "string" ? query.app : "web";
    if (appParam !== "web" && appParam !== "admin")
      throw new ApiError(400, "google_invalid_app",
        "Parâmetro app deve ser web ou admin");
    const returnOrigin = validateReturnOrigin(
      typeof query.returnOrigin === "string"
        ? query.returnOrigin : undefined,
      { isProduction, corsOrigins,
        allowedReturnOrigins: googleConfig.allowedReturnOrigins });
    if (!returnOrigin)
      throw new ApiError(400, "google_invalid_return_origin",
        "Origem de retorno não autorizada para o login Google");
    const invite = typeof query.invite === "string" && query.invite
      ? query.invite : undefined;
    if (invite && invite.length > 200)
      throw new ApiError(400, "google_invalid_invite",
        "Convite inválido");
    const nonce = randomBytes(16).toString("base64url");
    const pkce = newPkcePair();
    const state = encryptGoogleState({
      v: 1, nonce, codeVerifier: pkce.verifier, app: appParam,
      returnOrigin, invite,
      exp: Math.floor(nowFn().getTime() / 1000) +
        GOOGLE_STATE_TTL_SECONDS,
    }, config.jwtSecret);
    return reply.status(302).header("location",
      buildGoogleAuthorizeUrl(googleConfig, {
        state, nonce, codeChallenge: pkce.challenge,
      })).send();
  });

  app.get("/auth/google/callback", async (req, reply) => {
    checkRate(`google-callback:${req.ip}`, 60, 15 * 60 * 1000);
    const query = req.query as Record<string, unknown>;
    const state = typeof query.state === "string" && query.state
      ? decryptGoogleState(query.state, config.jwtSecret,
          Math.floor(nowFn().getTime() / 1000))
      : null;
    // State adulterado/vencido: 400 JSON, NUNCA redirect aberto.
    if (!state)
      throw new ApiError(400, "google_state_invalid",
        "Sessão de login Google inválida ou expirada; tente de novo");
    // Revalida a origem do state contra a política atual (a lista
    // pode ter mudado entre o start e o callback).
    const returnOrigin = validateReturnOrigin(state.returnOrigin, {
      isProduction, corsOrigins,
      allowedReturnOrigins: googleConfig?.allowedReturnOrigins ??
        config.googleAuth?.allowedReturnOrigins,
    });
    if (!returnOrigin)
      throw new ApiError(400, "google_invalid_return_origin",
        "Origem de retorno não autorizada para o login Google");
    const redirectTo = (params: Record<string, string>) =>
      reply.status(302).header("location",
        `${returnOrigin}/auth/google?` +
        new URLSearchParams(params).toString()).send();
    if (!googleConfig || !googleVerifier)
      return redirectTo({ error: "google_not_configured" });
    if (typeof query.error === "string" && query.error)
      return redirectTo({
        error: query.error === "access_denied"
          ? "google_cancelled" : "google_failed",
      });
    const code = typeof query.code === "string" ? query.code : "";
    if (!code) return redirectTo({ error: "google_missing_code" });
    try {
      const identity = await googleVerifier.exchangeAndVerify({
        code, codeVerifier: state.codeVerifier, nonce: state.nonce,
        nowSeconds: Math.floor(nowFn().getTime() / 1000),
      });
      const { ticket, needsTenant } =
        await resolveGoogleIdentity(state, identity);
      return redirectTo({
        ticket, ...(needsTenant ? { needsTenant: "1" } : {}),
      });
    } catch (err) {
      if (err instanceof GoogleAuthError)
        return redirectTo({ error: err.code });
      // Corrida de vínculo/cadastro (unique no store): conflito de
      // conta, sem detalhe sensível no redirect.
      if (err instanceof ApiError && err.status === 409)
        return redirectTo({ error: "google_account_conflict" });
      throw err;
    }
  });

  const googleTicketSchema = z.object({
    ticket: z.string().min(10).max(200),
  });
  app.post("/auth/google/exchange", async (req) => {
    checkRate(`google-exchange:${req.ip}`, 60, 15 * 60 * 1000);
    const body = googleTicketSchema.parse(req.body);
    const ticket = await store.peekGoogleLoginTicket(
      hashOpaqueToken(body.ticket), nowFn());
    if (!ticket) throw googleTicketInvalid();
    // Cadastro pendente não consome o ticket: o front chama o
    // complete com o mesmo ticket depois de pedir o nome da loja.
    if (ticket.kind === "needs_tenant")
      throw new ApiError(409, "google_needs_tenant",
        "Falta criar o estabelecimento para concluir o cadastro");
    if (!await store.consumeGoogleLoginTicket(ticket.id, nowFn()))
      throw googleTicketInvalid();
    const user = ticket.userId
      ? await store.findUserById(ticket.userId) : null;
    if (!user) throw googleTicketInvalid();
    // Mesmo 2FA do login por senha (web e admin).
    return sessionOrTotpChallenge(user, "auth.google_login",
      { app: ticket.app });
  });

  const googleCompleteSchema = z.object({
    ticket: z.string().min(10).max(200),
    tenantName: nameSchema,
    tenantSlug: slugSchema.optional(),
  });
  app.post("/auth/google/complete", async (req, reply) => {
    checkRate(`google-complete:${req.ip}`, 60, 15 * 60 * 1000);
    const body = googleCompleteSchema.parse(req.body);
    const ticket = await store.peekGoogleLoginTicket(
      hashOpaqueToken(body.ticket), nowFn());
    if (!ticket) throw googleTicketInvalid();
    if (ticket.kind !== "needs_tenant")
      throw new ApiError(409, "google_ticket_not_pending",
        "Este ticket não é de cadastro pendente");
    // Validações ANTES de consumir o ticket (erro corrigível não
    // queima o cadastro; o claim atômico vem logo antes de criar).
    let user = ticket.userId
      ? await store.findUserById(ticket.userId) : null;
    if (ticket.userId && !user) throw googleTicketInvalid();
    if (!user) {
      // Conta pode ter nascido em paralelo (outro callback): adota
      // se for a mesma identidade; divergência é conflito.
      const bySub = await store.findUserByGoogleSub(ticket.googleSub);
      const byEmail = await store.findUserByEmail(ticket.email);
      if (bySub && byEmail && bySub.id !== byEmail.id)
        throw new ApiError(409, "google_account_conflict",
          "Esta conta Google e este e-mail já pertencem a contas " +
          "diferentes; fale com o suporte");
      user = bySub ?? byEmail;
      if (user?.googleSub && user.googleSub !== ticket.googleSub)
        throw new ApiError(409, "google_account_conflict",
          "Este e-mail já está vinculado a outra conta Google");
    }
    const slug = body.tenantSlug ?? slugify(body.tenantName);
    if (body.tenantSlug && await store.getTenantBySlug(slug))
      throw conflict("Slug de estabelecimento já em uso");
    const adminEligible = user?.platformRole === "admin" ||
      platformAdminEmails.has(ticket.email);
    if (user && !adminEligible) {
      const [owned, limit] = await Promise.all([
        store.countOwnedTenants(user.id),
        store.maxTenantsPerOwnerForUser(user.id),
      ]);
      if (limit !== null && owned >= limit)
        throw new ApiError(409, "PLAN_LIMIT",
          `Limite do seu plano atingido: estabelecimentos ` +
          `(${owned} de ${limit}). Faça upgrade de plano ou fale ` +
          `com o suporte da plataforma para liberar.`,
          { limit, current: owned, upgrade: true });
    }
    if (!await store.consumeGoogleLoginTicket(ticket.id, nowFn()))
      throw googleTicketInvalid();
    if (!user) {
      user = await store.createGoogleUser({
        email: ticket.email, name: ticket.name,
        passwordHash: googleOnlyPasswordHash(),
        googleSub: ticket.googleSub, emailVerifiedAt: nowFn(),
      });
    } else if (!user.googleSub) {
      user = await store.linkGoogleAccount(
        user.id, ticket.googleSub, nowFn()) ?? user;
    }
    user = await maybePromotePlatformAdmin(user, ticket.email);
    const { tenant, membership } = await store.createTenantForUser(
      user.id, body.tenantName, slug);
    await store.audit(tenant.id, user.id, "auth.google_complete",
      { app: ticket.app });
    const session = await sessionOrTotpChallenge(
      user, "auth.google_login", { app: ticket.app, completed: true });
    return reply.status(201).send({
      ...session, tenant: publicTenant(tenant, membership.role),
    });
  });

  app.post("/auth/refresh", async (req) => {
    checkRate(`refresh:${req.ip}`, 300, 15 * 60 * 1000);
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
    // Claim atômico: duas rotações simultâneas do mesmo token não
    // podem gerar duas sessões válidas. Quem perde a corrida é
    // tratado como reuso (revoga tudo, incl. o substituto).
    const claimed = await store.revokeRefreshToken(
      record.id, replacement.id);
    if (!claimed) {
      await store.revokeAllRefreshTokens(record.userId);
      await store.audit(null, record.userId, "auth.refresh_reuse_detected");
      throw unauthorized("Sessão revogada; faça login novamente");
    }
    return {
      accessToken: signAccessToken(record.userId, config.jwtSecret, accessTtl),
      refreshToken: token, tokenType: "Bearer" as const, expiresIn: accessTtl,
    };
  });

  app.post("/auth/logout", async (req, reply) => {
    checkRate(`logout:${req.ip}`, 300, 15 * 60 * 1000);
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
    // Sessão de PIN: só o estabelecimento do terminal aparece.
    const visible = user.pinSession
      ? tenants.filter(({ tenant }) => tenant.id === user.pinSession!.tenantId)
      : tenants;
    return {
      user: publicUser(user),
      tenants: visible.map(({ tenant, role }) => publicTenant(tenant, role)),
      authMethod: user.pinSession ? "pin" as const : "password" as const,
    };
  });

  // Preferências do usuário (tema/densidade/sidebar): valem em
  // qualquer tenant; sem linha gravada, devolve os defaults.
  app.get("/me/preferences", async (req) => {
    const user = await requireUser(req);
    const preferences = await store.getUserPreferences(user.id);
    return {
      preferences: publicUserPreferences(
        preferences ?? userPreferencesDefaults(user.id)),
    };
  });

  app.put("/me/preferences", async (req) => {
    const user = await requireUser(req);
    const body = putUserPreferencesSchema.parse(req.body ?? {});
    const preferences = await store.upsertUserPreferences(user.id, body);
    await store.audit(null, user.id, "user.preferences_update",
      { fields: Object.keys(body) });
    return { preferences: publicUserPreferences(preferences) };
  });

  app.get("/tenants", async (req) => {
    const user = await requireUser(req);
    const tenants = await store.listTenantsForUser(user.id);
    // Sessão de PIN: só o estabelecimento do terminal (como em /me).
    const visible = user.pinSession
      ? tenants.filter(({ tenant }) => tenant.id === user.pinSession!.tenantId)
      : tenants;
    return {
      tenants: visible.map(({ tenant, role }) => publicTenant(tenant, role)),
    };
  });

  app.post("/tenants", async (req, reply) => {
    const user = await requireUser(req);
    const body = createTenantSchema.parse(req.body);
    // Limite de estabelecimentos por dono do plano (admin: bypass).
    if (user.platformRole !== "admin") {
      const [owned, limit] = await Promise.all([
        store.countOwnedTenants(user.id),
        store.maxTenantsPerOwnerForUser(user.id),
      ]);
      if (limit !== null && owned >= limit)
        throw new ApiError(409, "PLAN_LIMIT",
          `Limite do seu plano atingido: estabelecimentos ` +
          `(${owned} de ${limit}). Faça upgrade de plano ou fale ` +
          `com o suporte da plataforma para liberar.`,
          { limit, current: owned, upgrade: true });
    }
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
        hasPin: m.hasPin,
      })),
    };
  });

  app.post<{ Params: { id: string } }>("/tenants/:id/members", async (req, reply) => {
    const { user, membership } = await requireMembership(req, req.params.id);
    if (membership.role !== "owner" && membership.role !== "manager")
      throw forbidden("Só dono ou gerente gerencia membros");
    const body = addMemberSchema.parse(req.body);
    if (body.role === "owner" && membership.role !== "owner")
      throw forbidden("Só o dono pode conceder o papel de dono");
    await enforcePlanLimit(user, req.params.id, "users");
    const member = await store.addMemberByEmail(req.params.id, body.email, body.role);
    if (!member)
      throw notFound(
        "Nenhuma conta com este e-mail; peça para a pessoa se cadastrar primeiro",
      );
    await store.audit(req.params.id, user.id, "member.add",
      { memberUserId: member.user.id, role: body.role });
    return reply.status(201).send({
      member: { user: member.user, role: member.role,
                joinedAt: member.createdAt.toISOString(),
                hasPin: member.hasPin },
    });
  });

  app.patch<{ Params: { id: string; userId: string } }>(
    "/tenants/:id/members/:userId", async (req) => {
      const { user, membership } = await requireMembership(req, req.params.id);
      if (membership.role !== "owner" && membership.role !== "manager")
        throw forbidden("Só dono ou gerente gerencia membros");
      const body = patchMemberSchema.parse(req.body);
      const target = await store.getMembership(req.params.id, req.params.userId);
      if (!target) throw notFound("Membro não encontrado");
      if ((target.role === "owner" || body.role === "owner") &&
          membership.role !== "owner")
        throw forbidden("Só o dono pode alterar o papel de dono");
      if (target.role === "owner" && body.role !== "owner" &&
          (await store.countOwners(req.params.id)) <= 1)
        throw conflict("O último dono não pode ser rebaixado");
      await store.updateMemberRole(req.params.id, req.params.userId, body.role);
      await store.audit(req.params.id, user.id, "member.role_update",
        { memberUserId: req.params.userId, from: target.role, to: body.role });
      const members = await store.listMembers(req.params.id);
      const updated = members.find((m) => m.user.id === req.params.userId)!;
      return { member: { user: updated.user, role: updated.role,
                         joinedAt: updated.createdAt.toISOString(),
                         hasPin: updated.hasPin } };
    },
  );

  app.delete<{ Params: { id: string; userId: string } }>(
    "/tenants/:id/members/:userId", async (req, reply) => {
      const { user, membership } = await requireMembership(req, req.params.id);
      const isSelf = req.params.userId === user.id;
      if (!isSelf && membership.role !== "owner" && membership.role !== "manager")
        throw forbidden("Só dono ou gerente remove membros");
      const target = await store.getMembership(req.params.id, req.params.userId);
      if (!target) throw notFound("Membro não encontrado");
      if (target.role === "owner" && membership.role !== "owner")
        throw forbidden("Só o dono pode remover um dono");
      if (target.role === "owner" &&
          (await store.countOwners(req.params.id)) <= 1)
        throw conflict("O último dono não pode ser removido");
      await store.removeMember(req.params.id, req.params.userId);
      await store.audit(req.params.id, user.id, "member.remove",
        { memberUserId: req.params.userId });
      return reply.status(204).send();
    },
  );

// ---- Login rápido por PIN da equipe (terminal compartilhado) ----
  // Dono/gerente define o PIN (8 dígitos, único no tenant); a pessoa
  // entra só com o PIN no terminal, com o papel dela, numa sessão
  // curta presa ao estabelecimento e sem refresh. PIN não abre áreas
  // sensíveis nem o painel master (ver pinBlockedPath/requireUser).
  // 8 dígitos (0014): PINs antigos de 4-6 foram invalidados na
  // migration e precisam ser redefinidos na tela Equipe.
  const pinSchema = z.string().regex(/^\d{8}$/,
    "PIN deve ter 8 dígitos");
  const setPinSchema = z.object({ pin: pinSchema }).strict();
  const PIN_MAX_FAILURES = 5;
  const PIN_LOCK_MINUTES = 15;
  const PIN_SESSION_SECONDS = 60 * 60;

  async function requirePinManager(req: FastifyRequest, tenantId: string) {
    const { user, membership } = await requireMembership(req, tenantId);
    if (membership.role !== "owner" && membership.role !== "manager")
      throw forbidden("Só dono ou gerente define PIN da equipe");
    return { user, membership };
  }

  app.put<{ Params: { id: string; userId: string } }>(
    "/tenants/:id/members/:userId/pin", async (req) => {
      const { user, membership } = await requirePinManager(req, req.params.id);
      const body = setPinSchema.parse(req.body);
      const target = await store.getMembership(req.params.id, req.params.userId);
      if (!target) throw notFound("Membro não encontrado");
      if (target.role === "owner" && membership.role !== "owner")
        throw forbidden("Só o dono define o PIN de um dono");
      const result = await store.setMemberPin(
        req.params.id, req.params.userId,
        await hashPassword(body.pin),
        pinLookup(req.params.id, body.pin, config.jwtSecret),
      );
      if (result === "duplicate")
        throw conflict(
          "Este PIN já é de outra pessoa neste estabelecimento; " +
          "escolha outro");
      if (result === "not_found") throw notFound("Membro não encontrado");
      await store.audit(req.params.id, user.id, "member.pin_set",
        { memberUserId: req.params.userId });
      return { ok: true, hasPin: true };
    },
  );

  app.delete<{ Params: { id: string; userId: string } }>(
    "/tenants/:id/members/:userId/pin", async (req) => {
      const { user, membership } = await requirePinManager(req, req.params.id);
      const target = await store.getMembership(req.params.id, req.params.userId);
      if (!target) throw notFound("Membro não encontrado");
      if (target.role === "owner" && membership.role !== "owner")
        throw forbidden("Só o dono desativa o PIN de um dono");
      await store.clearMemberPin(req.params.id, req.params.userId);
      await store.audit(req.params.id, user.id, "member.pin_clear",
        { memberUserId: req.params.userId });
      return { ok: true, hasPin: false };
    },
  );

  /** Tela do terminal: confirma o estabelecimento pelo slug (público,
   * sem listar equipe) e devolve o bloqueio automático configurado. */
  app.get<{ Params: { slug: string } }>(
    "/public/terminal/:slug", async (req) => {
      checkRate(`terminal:${req.ip}`, 120, 60 * 1000);
      const tenant = await store.getTenantBySlug(
        req.params.slug.trim().toLowerCase());
      if (!tenant || tenant.status === "suspended") throw notFound(
        "Estabelecimento não encontrado");
      const settings = await store.getTenantSettings(tenant.id);
      return {
        tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
        pinAutoLockMinutes: settings?.pinAutoLockMinutes ?? 5,
      };
    },
  );

  app.post("/auth/pin-login", async (req) => {
    const body = z.object({
      tenantSlug: z.string().trim().min(1).max(80),
      pin: pinSchema,
    }).strict().parse(req.body);
    const slug = body.tenantSlug.toLowerCase();
    checkRate(`pin:${req.ip}:${slug}`, 20, 15 * 60 * 1000);
    // Trava por FALHAS: o lookup é pelo PIN exato, então PIN errado
    // nunca chega à trava por pessoa — sem estes tetos, força bruta
    // distribuída varre o espaço de PINs. Teto por IP e
    // teto global do estabelecimento (trocar de IP não zera).
    const pinWindow = 15 * 60 * 1000;
    const pinLocked = () => new ApiError(429, "pin_locked",
      "Muitas tentativas de PIN; aguarde alguns minutos ou peça " +
      "ao dono para redefinir");
    if (rateExceeded(`pin-fail-ip:${req.ip}:${slug}`, 10) ||
        rateExceeded(`pin-fail-tenant:${slug}`, 20))
      throw pinLocked();
    const recordPinFailure = () => {
      recordRate(`pin-fail-ip:${req.ip}:${slug}`, pinWindow);
      recordRate(`pin-fail-tenant:${slug}`, pinWindow);
    };
    const tenant = await store.getTenantBySlug(slug);
    // Erro genérico: não revela estabelecimento nem pessoa.
    const invalid = () => unauthorized("PIN inválido para este estabelecimento");
    if (!tenant || tenant.status === "suspended") {
      recordPinFailure();
      throw invalid();
    }
    const found = await store.findMemberByPinLookup(
      tenant.id, pinLookup(tenant.id, body.pin, config.jwtSecret));
    const pinHash = found?.membership.pinHash;
    if (!found || !pinHash) {
      // Mesmo custo scrypt do PIN existente (tempo não revela acerto).
      await verifyPassword(body.pin, DUMMY_PASSWORD_HASH);
      recordPinFailure();
      await store.audit(tenant.id, null, "auth.pin_login_failed",
        { reason: "unknown_pin" });
      throw invalid();
    }
    const { user, membership } = found;
    const now = nowFn();
    if (membership.pinLockedUntil &&
        membership.pinLockedUntil.getTime() > now.getTime()) {
      await store.audit(tenant.id, user.id, "auth.pin_login_failed",
        { reason: "locked" });
      throw new ApiError(429, "pin_locked",
        "PIN temporariamente bloqueado por tentativas erradas; " +
        "aguarde alguns minutos ou peça ao dono para redefinir");
    }
    if (!(await verifyPassword(body.pin, pinHash))) {
      recordPinFailure();
      const failures = (membership.pinFailedAttempts ?? 0) + 1;
      const lockedUntil = failures >= PIN_MAX_FAILURES
        ? new Date(now.getTime() + PIN_LOCK_MINUTES * 60 * 1000)
        : null;
      await store.registerPinAttempt(tenant.id, user.id, false, lockedUntil);
      await store.audit(tenant.id, user.id, "auth.pin_login_failed",
        { reason: "wrong_pin", failures, locked: Boolean(lockedUntil) });
      if (lockedUntil)
        throw new ApiError(429, "pin_locked",
          "PIN bloqueado por tentativas erradas; aguarde " +
          `${PIN_LOCK_MINUTES} minutos ou peça ao dono para redefinir`);
      throw invalid();
    }
    await store.registerPinAttempt(tenant.id, user.id, true, null);
    rateBuckets.delete(`pin-fail-ip:${req.ip}:${slug}`);
    await store.audit(tenant.id, user.id, "auth.pin_login",
      { role: membership.role });
    const settings = await store.getTenantSettings(tenant.id);
    return {
      user: publicUser(user),
      tenant: publicTenant(tenant, membership.role),
      tenants: [publicTenant(tenant, membership.role)],
      authMethod: "pin" as const,
      pinAutoLockMinutes: settings?.pinAutoLockMinutes ?? 5,
      accessToken: signAccessToken(
        user.id, config.jwtSecret, PIN_SESSION_SECONDS,
        Math.floor(now.getTime() / 1000),
        { authMethod: "pin", tenantId: tenant.id }),
      tokenType: "Bearer" as const,
      expiresIn: PIN_SESSION_SECONDS,
    };
  });

  // ---- Customização do estabelecimento (migration 0007) ----
  // Leitura: qualquer membro. Escrita: owner/manager (403 p/ demais
  // papéis). Não-membro: 404; tenant suspenso: 403 TENANT_SUSPENDED
  // (requireMembership). Sem linha gravada: defaults, com
  // displayName = nome do tenant.
  app.get<{ Params: { tenantId: string } }>(
    "/tenants/:tenantId/settings", async (req) => {
      const { tenant } = await requireMembership(req, req.params.tenantId);
      const settings = await store.getTenantSettings(tenant.id);
      return {
        settings: publicTenantSettings(
          settings ?? tenantSettingsDefaults(tenant.id, tenant.name),
          tenant.name),
      };
    },
  );

  app.put<{ Params: { tenantId: string } }>(
    "/tenants/:tenantId/settings", async (req) => {
      const { user, membership, tenant } =
        await requireMembership(req, req.params.tenantId);
      if (membership.role !== "owner" && membership.role !== "manager")
        throw forbidden(
          "Só dono ou gerente altera as configurações do estabelecimento");
      const body = putTenantSettingsSchema.parse(req.body ?? {});
      if (body.serviceFeePercent !== undefined)
        body.serviceFeePercent =
          Math.round(body.serviceFeePercent * 100) / 100;
      if (body.discountReasonThresholdPercent !== undefined)
        body.discountReasonThresholdPercent =
          Math.round(body.discountReasonThresholdPercent * 100) / 100;
      const settings = await store.upsertTenantSettings(tenant.id, body);
      await store.audit(tenant.id, user.id, "tenant.settings_update",
        { fields: Object.keys(body) });
      return { settings: publicTenantSettings(settings, tenant.name) };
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
        ncm: body.ncm ?? null, cfop: body.cfop ?? null,
        csosn: body.csosn ?? null,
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
      const [products, extras] = await Promise.all([
        store.listProducts(req.params.tenantId, query),
        catalogExtras(req.params.tenantId),
      ]);
      return { products: products.map((p) => enrichProduct(p, extras)) };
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
        imageUrl: body.imageUrl ?? null,
        ncm: body.ncm ?? null, cfop: body.cfop ?? null,
        csosn: body.csosn ?? null,
        kind: body.kind ?? "standard",
        pizzaPricingMode: body.pizzaPricingMode ?? null,
      });
      await store.audit(req.params.tenantId, user.id, "product.create",
        { productId: product.id, name: product.name });
      return reply.status(201).send({
        product: enrichProduct(
          product, await catalogExtras(req.params.tenantId)),
      });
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
      return {
        product: enrichProduct(
          product, await catalogExtras(req.params.tenantId)),
      };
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


  // ---- Adicionais/opções/combos (0016): gestão no Catálogo ----
  // Leitura: qualquer membro. Escrita: owner/manager (requireWriter).
  // Vínculo p/ produto/categoria de outro tenant = 404.
  async function requireGroupLinksInTenant(
    tenantId: string,
    productIds: string[] | undefined,
    categoryIds: string[] | undefined,
  ) {
    for (const productId of productIds ?? [])
      if (!await store.getProduct(tenantId, productId))
        throw notFound("Produto não encontrado");
    for (const categoryId of categoryIds ?? [])
      if (!await store.getCategory(tenantId, categoryId))
        throw notFound("Categoria não encontrada");
  }
  function checkGroupShape(input: {
    required: boolean; minSelect: number; maxSelect: number | null;
  }) {
    if (input.required && input.minSelect < 1)
      throw badRequest(
        "Grupo obrigatório exige minSelect de pelo menos 1");
    if (input.maxSelect !== null && input.maxSelect < input.minSelect)
      throw badRequest("maxSelect não pode ser menor que minSelect");
  }

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/modifier-groups", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const groups = await store.listModifierGroups(req.params.tenantId);
      return { groups: groups.map(publicModifierGroup) };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/modifier-groups", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = createModifierGroupSchema.parse(req.body);
      const input = {
        name: body.name, required: body.required ?? false,
        minSelect: body.minSelect ?? (body.required ? 1 : 0),
        maxSelect: body.maxSelect ?? null,
        sortOrder: body.sortOrder ?? 0, active: body.active ?? true,
        productIds: body.productIds ?? [],
        categoryIds: body.categoryIds ?? [],
      };
      checkGroupShape(input);
      await requireGroupLinksInTenant(
        req.params.tenantId, input.productIds, input.categoryIds);
      const group = await store.createModifierGroup(
        req.params.tenantId, input);
      await store.audit(req.params.tenantId, user.id,
        "modifier_group.create",
        { groupId: group.id, name: group.name });
      return reply.status(201).send({ group: publicModifierGroup(group) });
    },
  );
  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/modifier-groups/:id", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Grupo de opções não encontrado");
      const body = patchModifierGroupSchema.parse(req.body);
      const current = await store.getModifierGroup(
        req.params.tenantId, req.params.id);
      if (!current) throw notFound("Grupo de opções não encontrado");
      checkGroupShape({
        required: body.required ?? current.required,
        minSelect: body.minSelect ?? current.minSelect,
        maxSelect: body.maxSelect !== undefined
          ? body.maxSelect : current.maxSelect,
      });
      await requireGroupLinksInTenant(
        req.params.tenantId, body.productIds, body.categoryIds);
      const group = await store.updateModifierGroup(
        req.params.tenantId, req.params.id, body);
      if (!group) throw notFound("Grupo de opções não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "modifier_group.update",
        { groupId: group.id, fields: Object.keys(body) });
      return { group: publicModifierGroup(group) };
    },
  );
  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/modifier-groups/:id", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Grupo de opções não encontrado");
      const deleted = await store.deleteModifierGroup(
        req.params.tenantId, req.params.id);
      if (!deleted) throw notFound("Grupo de opções não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "modifier_group.delete", { groupId: req.params.id });
      return reply.status(204).send();
    },
  );
  app.post<{ Params: { tenantId: string; id: string } }>(
    "/tenants/:tenantId/modifier-groups/:id/options",
    async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Grupo de opções não encontrado");
      const body = createModifierOptionSchema.parse(req.body);
      const option = await store.createModifierOption(
        req.params.tenantId, req.params.id, {
          name: body.name, priceCents: body.priceCents ?? 0,
          sortOrder: body.sortOrder ?? 0, active: body.active ?? true,
        });
      if (!option) throw notFound("Grupo de opções não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "modifier_option.create",
        { groupId: req.params.id, optionId: option.id,
          name: option.name });
      return reply.status(201).send(
        { option: publicModifierOption(option) });
    },
  );
  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/modifier-options/:id", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Opção não encontrada");
      const body = patchModifierOptionSchema.parse(req.body);
      const option = await store.updateModifierOption(
        req.params.tenantId, req.params.id, body);
      if (!option) throw notFound("Opção não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "modifier_option.update",
        { optionId: option.id, fields: Object.keys(body) });
      return { option: publicModifierOption(option) };
    },
  );
  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/modifier-options/:id", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.id, "Opção não encontrada");
      const deleted = await store.deleteModifierOption(
        req.params.tenantId, req.params.id);
      if (!deleted) throw notFound("Opção não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "modifier_option.delete", { optionId: req.params.id });
      return reply.status(204).send();
    },
  );

  app.get<{ Params: { tenantId: string; productId: string } }>(
    "/tenants/:tenantId/products/:productId/combo", async (req) => {
      await requireMembership(req, req.params.tenantId);
      requireUuidId(req.params.productId, "Produto não encontrado");
      const definition = await store.getComboDefinition(
        req.params.tenantId, req.params.productId);
      if (!definition) throw notFound("Produto não encontrado");
      return { combo: publicComboDefinition(definition) };
    },
  );
  app.put<{ Params: { tenantId: string; productId: string } }>(
    "/tenants/:tenantId/products/:productId/combo", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.productId, "Produto não encontrado");
      const body = putComboSchema.parse(req.body ?? {});
      const product = await store.getProduct(
        req.params.tenantId, req.params.productId);
      if (!product) throw notFound("Produto não encontrado");
      if (product.kind !== "combo")
        throw badRequest(
          "Só produto marcado como combo tem componentes; " +
          "mude o tipo do produto para combo antes");
      const slots = (body.slots ?? []).map((slot) => {
        const input = {
          name: slot.name, required: slot.required ?? true,
          minSelect: slot.minSelect ?? (slot.required === false ? 0 : 1),
          maxSelect: slot.maxSelect ?? null,
          options: slot.options.map((o) => ({
            componentProductId: o.componentProductId,
            quantity: o.quantity ?? 1,
            extraPriceCents: o.extraPriceCents ?? 0,
          })),
        };
        checkGroupShape(input);
        const seen = new Set<string>();
        for (const option of input.options) {
          if (seen.has(option.componentProductId))
            throw badRequest(
              `Componente duplicado em "${slot.name}"`);
          seen.add(option.componentProductId);
        }
        return input;
      });
      const definition = await store.replaceComboDefinition(
        req.params.tenantId, req.params.productId, {
          components: (body.components ?? []).map((c) => ({
            componentProductId: c.componentProductId,
            quantity: c.quantity ?? 1,
          })),
          slots,
        });
      if (!definition) throw notFound("Produto não encontrado");
      await store.audit(req.params.tenantId, user.id, "combo.update", {
        productId: product.id,
        componentCount: definition.components.length,
        slotCount: definition.slots.length,
      });
      return { combo: publicComboDefinition(definition) };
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
      await enforcePlanLimit(user, req.params.tenantId, "tables");
      const table = await store.createTable(req.params.tenantId, {
        areaId: body.areaId ?? null,
        label: body.label,
        seats: body.seats ?? 4,
        shape: body.shape ?? "square",
        posX: body.posX ?? 0,
        posY: body.posY ?? 0,
        status: body.status ?? "free",
        active: body.active ?? true,
        menuMode: body.menuMode ?? null,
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
  const ORDER_STAFF: Role[] = ["owner", "manager", "cashier", "waiter"];
  const CASH_STAFF: Role[] = ["owner", "manager", "cashier"];

  async function requireRoles(
    req: FastifyRequest, tenantId: string, roles: Role[],
  ) {
    const { user, membership, tenant } =
      await requireMembership(req, tenantId);
    if (!roles.includes(membership.role))
      throw forbidden("Seu papel não permite esta ação");
    return { user, membership, tenant };
  }

  async function requireTableInTenant(tenantId: string, tableId: string) {
    const table = await store.getTable(tenantId, tableId);
    if (!table) throw notFound("Mesa não encontrada");
    if (!table.active) throw conflict("Mesa inativa");
    return table;
  }

  /** Snapshot fiscal do item: produto ?? categoria do produto. */
  async function resolveItemFiscal(tenantId: string, product: Product) {
    const category = product.categoryId
      ? await store.getCategory(tenantId, product.categoryId) : null;
    return {
      ncm: product.ncm ?? category?.ncm ?? null,
      cfop: product.cfop ?? category?.cfop ?? null,
      csosn: product.csosn ?? category?.csosn ?? null,
    };
  }


  // ---- Adicionais/combos/pizza (0016): validação + preço ----
  // O cliente manda só ids e quantidades das escolhas. Preço,
  // obrigatoriedade e min/max são conferidos aqui, a partir do
  // catálogo do tenant: opção de outro tenant = 404, obrigatório
  // sem escolha / acima do máximo = 400. O snapshot (nome/preço)
  // vai gravado no item.
  interface ResolvedSelection {
    productName: string;
    basePriceCents: number;
    unitPriceCents: number;
    modifiers: NonNullable<OrderItemInput["modifiers"]>;
    components: NonNullable<OrderItemInput["components"]>;
  }
  function checkSelectCount(
    label: string, required: boolean, minSelect: number,
    maxSelect: number | null, count: number,
  ) {
    const min = Math.max(minSelect, required ? 1 : 0);
    if (count < min)
      throw badRequest(
        `"${label}" é obrigatório: escolha pelo menos ${min} ` +
        `${min === 1 ? "opção" : "opções"}`,
        { group: label, minSelect: min, count });
    if (maxSelect !== null && count > maxSelect)
      throw badRequest(
        `"${label}" aceita no máximo ${maxSelect} ` +
        `${maxSelect === 1 ? "opção" : "opções"}`,
        { group: label, maxSelect, count });
  }
  async function resolveItemSelection(
    tenantId: string, product: Product,
    selection: ItemSelection | undefined,
  ): Promise<ResolvedSelection> {
    const groups = await store.listModifierGroups(tenantId);
    const effective = groups.filter((g) => g.active && (
      g.productIds.includes(product.id) ||
      (product.categoryId !== null &&
       g.categoryIds.includes(product.categoryId))));
    const chosen = new Map<string, number>();
    for (const line of selection?.modifiers ?? [])
      chosen.set(line.optionId,
        (chosen.get(line.optionId) ?? 0) + (line.quantity ?? 1));
    // Opção inexistente neste tenant (incl. outro tenant) = 404.
    const allOptions = new Map<string, {
      group: ModifierGroup; option: ModifierOption;
    }>();
    for (const g of groups)
      for (const o of g.options) allOptions.set(o.id, { group: g, option: o });
    for (const optionId of chosen.keys())
      if (!allOptions.has(optionId))
        throw notFound("Opção não encontrada");
    const modifiers: ResolvedSelection["modifiers"] = [];
    let modifiersCents = 0;
    for (const group of effective) {
      let count = 0;
      for (const option of group.options) {
        const quantity = chosen.get(option.id);
        if (!quantity) continue;
        if (!option.active)
          throw badRequest(`Opção "${option.name}" está inativa`);
        count += quantity;
        modifiers.push({
          optionId: option.id, groupId: group.id,
          groupName: group.name, optionName: option.name,
          priceCents: option.priceCents, quantity,
        });
        modifiersCents += option.priceCents * quantity;
        chosen.delete(option.id);
      }
      checkSelectCount(
        group.name, group.required, group.minSelect,
        group.maxSelect, count);
    }
    // Sobrou escolha fora dos grupos do produto (grupo inativo ou
    // de outro produto/categoria): não é deste item.
    if (chosen.size > 0) {
      const first = allOptions.get([...chosen.keys()][0]!)!;
      throw badRequest(
        `Opção "${first.option.name}" não vale para este produto`);
    }

    const components: ResolvedSelection["components"] = [];
    let basePriceCents = product.priceCents;
    let productName = product.name;
    let extrasCents = 0;

    if (selection?.pizza) {
      if (product.kind !== "pizza")
        throw badRequest(
          "Meio a meio só vale para produto marcado como pizza");
      const second = await store.getProduct(
        tenantId, selection.pizza.secondFlavorProductId);
      if (!second) throw notFound("Sabor não encontrado");
      if (second.kind !== "pizza")
        throw badRequest(
          `"${second.name}" não é um sabor de pizza`);
      if (!second.active) throw conflict("Sabor inativo");
      const settings = await store.getTenantSettings(tenantId);
      const mode = product.pizzaPricingMode ??
        settings?.pizzaPricingMode ?? "highest";
      basePriceCents = mode === "average"
        ? Math.ceil((product.priceCents + second.priceCents) / 2)
        : Math.max(product.priceCents, second.priceCents);
      components.push(
        { kind: "pizza_half", slotId: null, slotName: null,
          productId: product.id, productName: product.name,
          quantity: 1, unitPriceCents: product.priceCents,
          extraPriceCents: 0,
          note: selection.pizza.firstNote?.trim() ?? "" },
        { kind: "pizza_half", slotId: null, slotName: null,
          productId: second.id, productName: second.name,
          quantity: 1, unitPriceCents: second.priceCents,
          extraPriceCents: 0,
          note: selection.pizza.secondNote?.trim() ?? "" },
      );
      const full = `${product.name} / ${second.name} (meio a meio)`;
      productName = full.length <= 120 ? full
        : `${full.slice(0, 117)}…`;
    }

    const comboChoices = selection?.comboChoices ?? [];
    if (product.kind === "combo") {
      const definition = await store.getComboDefinition(
        tenantId, product.id);
      const priceOf = async (productId: string) => {
        const found = await store.getProduct(tenantId, productId);
        return found?.priceCents ?? 0;
      };
      for (const comp of definition?.components ?? []) {
        components.push({
          kind: "combo", slotId: null, slotName: null,
          productId: comp.componentProductId,
          productName: comp.componentName,
          quantity: comp.quantity,
          unitPriceCents: await priceOf(comp.componentProductId),
          extraPriceCents: 0, note: "",
        });
      }
      const bySlot = new Map<string, typeof comboChoices>();
      for (const choice of comboChoices) {
        const list = bySlot.get(choice.slotId) ?? [];
        list.push(choice);
        bySlot.set(choice.slotId, list);
      }
      const knownSlots = new Set(
        (definition?.slots ?? []).map((sl) => sl.id));
      for (const slotId of bySlot.keys())
        if (!knownSlots.has(slotId))
          throw badRequest("Escolha de combo inválida para este produto");
      for (const slot of definition?.slots ?? []) {
        const choices = bySlot.get(slot.id) ?? [];
        let count = 0;
        for (const choice of choices) {
          const quantity = choice.quantity ?? 1;
          const option = slot.options.find(
            (o) => o.componentProductId === choice.productId);
          if (!option) {
            const found = await store.getProduct(
              tenantId, choice.productId);
            if (!found) throw notFound("Produto não encontrado");
            throw badRequest(
              `"${found.name}" não é opção de "${slot.name}"`);
          }
          const component = await store.getProduct(
            tenantId, choice.productId);
          if (component && !component.active)
            throw conflict(`"${component.name}" está inativo`);
          count += quantity;
          extrasCents += option.extraPriceCents * quantity;
          components.push({
            kind: "combo", slotId: slot.id, slotName: slot.name,
            productId: option.componentProductId,
            productName: option.componentName,
            quantity: option.quantity * quantity,
            unitPriceCents: component?.priceCents ?? 0,
            extraPriceCents: option.extraPriceCents * quantity,
            note: "",
          });
        }
        checkSelectCount(
          slot.name, slot.required, slot.minSelect,
          slot.maxSelect, count);
      }
    } else if (comboChoices.length > 0) {
      throw badRequest(
        "Escolha de componentes só vale para produto combo");
    }

    const unitPriceCents = basePriceCents + modifiersCents + extrasCents;
    if (unitPriceCents > MAX_CENTS)
      throw badRequest(
        "Preço do item acima do limite suportado; confira os " +
        "preços dos adicionais");
    return {
      productName, basePriceCents, unitPriceCents,
      modifiers, components,
    };
  }

  /** Grupos efetivos + combo p/ enriquecer o produto na API. */
  async function catalogExtras(tenantId: string) {
    const [groups, combos] = await Promise.all([
      store.listModifierGroups(tenantId),
      store.listComboDefinitions(tenantId),
    ]);
    return {
      groups: groups.filter((g) => g.active),
      combos: new Map(combos.map((d) => [d.productId, d])),
    };
  }
  type CatalogExtras = Awaited<ReturnType<typeof catalogExtras>>;
  const enrichProduct = (p: Product, extras: CatalogExtras) => ({
    ...publicProduct(p),
    modifierGroups: extras.groups
      .filter((g) => g.productIds.includes(p.id) ||
        (p.categoryId !== null && g.categoryIds.includes(p.categoryId)))
      .map(publicEffectiveGroup),
    combo: p.kind === "combo"
      ? publicComboDefinition(extras.combos.get(p.id) ?? {
          productId: p.id, components: [], slots: [],
        })
      : null,
  });

  // Operações de comanda compartilhadas entre as rotas online e a
  // sincronização offline (0015): mesma regra, mesmo cálculo, mesma
  // auditoria (a sincronização só acrescenta meta: clientOperationId,
  // autor offline). Papel/tenant são conferidos por quem chama.
  type AuditMeta = Record<string, unknown>;

  async function performCreateOrder(
    tenantId: string, actor: User,
    body: z.infer<typeof createOrderSchema>, meta: AuditMeta = {},
  ) {
    const tableId = body.tableId ?? null;
    if (body.type === "table" && !tableId)
      throw badRequest("Comanda de mesa exige tableId");
    if (body.type !== "table" && tableId)
      throw badRequest("tableId só se aplica a comanda de mesa");
    if (tableId) await requireTableInTenant(tenantId, tableId);
    const view = await store.createOrder(tenantId, {
      type: body.type, tableId,
      customerName: body.customerName ?? null, waiterId: actor.id,
    });
    await store.audit(tenantId, actor.id, "order.create",
      { orderId: view.order.id, type: body.type, tableId, ...meta });
    events.emit("order.updated", tenantId,
      { orderId: view.order.id, tableId: tableId ?? undefined });
    if (tableId)
      events.emit("table.updated", tenantId, { tableId });
    return view;
  }

  async function performAddOrderItem(
    tenantId: string, actor: User, orderId: string,
    body: z.infer<typeof addItemSchema>, meta: AuditMeta = {},
  ) {
    const order = await store.getOrder(tenantId, orderId);
    if (!order) throw notFound("Comanda não encontrada");
    const product = await store.getProduct(tenantId, body.productId);
    if (!product) throw notFound("Produto não encontrado");
    if (!product.active) throw conflict("Produto inativo");
    const resolved = await resolveItemSelection(
      tenantId, product, body.selection);
    const item = await store.addOrderItem(tenantId, orderId, {
      productId: product.id, productName: resolved.productName,
      unitPriceCents: resolved.unitPriceCents,
      basePriceCents: resolved.basePriceCents,
      modifiers: resolved.modifiers, components: resolved.components,
      quantity: body.quantity,
      note: body.note ?? "", station: product.station, source: "staff",
      ...(await resolveItemFiscal(tenantId, product)),
    });
    if (!item) throw notFound("Comanda não encontrada");
    await store.audit(tenantId, actor.id, "order.item_add",
      { orderId, itemId: item.id, productId: product.id,
        quantity: body.quantity, ...meta });
    events.emit("item.updated", tenantId,
      { orderId, itemId: item.id,
        tableId: order.order.tableId ?? undefined });
    events.emit("order.updated", tenantId,
      { orderId, tableId: order.order.tableId ?? undefined });
    return item;
  }

  async function performRequestBill(
    tenantId: string, actor: User, orderId: string,
    splitCount: number | undefined, meta: AuditMeta = {},
  ) {
    const view = await store.requestBill(tenantId, orderId, splitCount);
    if (!view) throw notFound("Comanda não encontrada");
    await store.audit(tenantId, actor.id, "order.request_bill",
      { orderId, ...meta });
    events.emit("order.updated", tenantId,
      { orderId, tableId: view.order.tableId ?? undefined });
    if (view.order.tableId)
      events.emit("table.updated", tenantId,
        { tableId: view.order.tableId });
    return view;
  }

  // ---- Fidelidade/cupons (0018): montagem do benefício ----
  /** Base do benefício: itens sem a taxa de entrega. */
  function benefitBaseForOrder(view: OrderDetailView): number {
    const feeCents = view.items
      .filter((i) => i.status !== "cancelled" &&
        i.productId === null && i.source === "delivery" &&
        i.productName === "Taxa de entrega")
      .reduce((sum, i) => sum + i.quantity * i.unitPriceCents, 0);
    return Math.max(0, view.itemsSubtotalCents - feeCents);
  }
  function channelForOrder(order: OrderDetailView["order"]):
    BenefitChannel {
    return order.type === "delivery" ? "delivery" : "salao";
  }
  function buildBenefits(
    input: {
      phone?: string | null; name?: string | null;
      birthday?: string | null; couponCode?: string | null;
      redeemPoints?: number;
    },
    channel: BenefitChannel, actorId: string | null,
  ): OrderBenefitsInput | null {
    const phone = input.phone ? requireValidPhone(input.phone) : null;
    const couponCode = input.couponCode
      ? normalizeCouponCode(input.couponCode) : null;
    const redeemPoints = input.redeemPoints ?? 0;
    if (!phone && !couponCode && redeemPoints <= 0) return null;
    return {
      phone, name: input.name?.trim() || null,
      birthday: input.birthday ?? null,
      couponCode, redeemPoints, channel, actorId, at: nowFn(),
    };
  }
  /**
   * Código de acesso confere? Erro genérico (anti-enumeração):
   * telefone inexistente e código errado respondem igual.
   */
  async function verifyLoyaltyAccessCode(
    tenantId: string, phone: string, code: string | null | undefined,
  ): Promise<LoyaltyAccount> {
    await store.expireLoyaltyPoints(tenantId, nowFn());
    const account = await store.getLoyaltyAccountByPhone(
      tenantId, phone);
    const ok = Boolean(account?.accessCodeHash && code &&
      hashOpaqueToken(code.trim().toUpperCase()) ===
        account.accessCodeHash);
    if (!ok)
      throw badRequest(
        "Telefone ou código de acesso não conferem; peça o código " +
        "à equipe se não tiver");
    return account!;
  }

  // ---- Motivo de cancelamento/desconto (0019) ----
  interface ReasonInput {
    reasonCode?: AdjustmentReasonCode | null;
    reasonText?: string | null;
    /** Campo legado: texto livre. */
    reason?: string | null;
  }
  /**
   * Normaliza o motivo: código da lista e/ou texto livre (reasonText
   * ou o legado reason). 'outro' sem texto não explica nada = 400.
   * null = nenhum motivo informado.
   */
  function normalizeReason(input: ReasonInput):
    { reasonCode: AdjustmentReasonCode | null;
      reasonText: string | null } | null {
    const reasonCode = input.reasonCode ?? null;
    const reasonText = (input.reasonText ?? input.reason ?? "")
      .trim() || null;
    if (!reasonCode && !reasonText) return null;
    if (reasonCode === "outro" && !reasonText)
      throw badRequest(
        "Motivo 'outro' pede uma explicação no texto livre",
        { reasonRequired: true, reasonCodes: ADJUSTMENT_REASON_CODES });
    return { reasonCode, reasonText };
  }
  /** Exige motivo (cancelamento sempre; desconto acima do limite). */
  function requireReason(input: ReasonInput, message: string) {
    const reason = normalizeReason(input);
    if (!reason)
      throw badRequest(message, {
        reasonRequired: true, reasonCodes: ADJUSTMENT_REASON_CODES,
      });
    return reason;
  }
  const adjustmentOf = (
    reason: { reasonCode: AdjustmentReasonCode | null;
              reasonText: string | null } | null,
    author: { userId: string; role: Role },
  ): AdjustmentInput => ({
    reasonCode: reason?.reasonCode ?? null,
    reasonText: reason?.reasonText ?? null,
    authorUserId: author.userId, authorRole: author.role,
  });

  async function performCloseOrder(
    tenantId: string, actor: User, orderId: string,
    body: z.infer<typeof closeOrderSchema>,
    opts: {
      meta?: AuditMeta; deliverPendingItems?: boolean;
      /** Autor do desconto manual (quem fechou / lançou offline). */
      author?: { userId: string; role: Role };
    } = {},
  ) {
    const meta = opts.meta ?? {};
    const view = await store.getOrder(tenantId, orderId);
    if (!view) throw notFound("Comanda não encontrada");
    if (view.order.status !== "open")
      throw conflict("Comanda não está aberta");
    if (view.order.parentOrderId === null) {
      const session = await store.getSessionByRootOrder(tenantId, orderId);
      const openChildren = session?.participantOrders
        .filter((o) => o.order.status === "open") ?? [];
      if (openChildren.length > 0)
        throw conflict(
          "A mesa tem comandas individuais abertas; feche cada uma " +
          "ou use fechar a mesa inteira",
          { orderIds: openChildren.map((o) => o.order.id) });
    }
    const pending = view.items.filter((i) =>
      i.status === "pending" || i.status === "preparing" ||
      i.status === "ready");
    // Online: item pendente bloqueia. No fechamento sincronizado do
    // offline o operador já recebeu em dinheiro e o cliente saiu:
    // os itens são marcados entregues (depois de validar o
    // pagamento, abaixo) e a auditoria registra quantos eram.
    if (pending.length > 0 && !opts.deliverPendingItems)
      throw conflict(
        "Há itens não entregues; entregue ou cancele antes de fechar",
        { itemIds: pending.map((i) => i.id) });
    // numeric(5,2) no Postgres: arredonda p/ 2 casas nos dois
    // stores, senão o valor gravado diverge do exibido.
    const roundPercent = (v: number) => Math.round(v * 100) / 100;
    const discountPercent = body.discountPercent == null
      ? null : roundPercent(body.discountPercent);
    const discountCentsInput = body.discountCents ?? null;
    if (discountPercent !== null && discountPercent > 0 &&
        discountCentsInput !== null && discountCentsInput > 0)
      throw badRequest(
        "Desconto em percentual e em reais não podem coexistir");
    const subtotalCents = view.itemsSubtotalCents;
    const manualDiscountCents =
      discountPercent !== null && discountPercent > 0
        ? Math.round(subtotalCents * discountPercent / 100)
        : (discountCentsInput ?? 0);
    // Benefício já aplicado na comanda (QR/delivery/equipe) +
    // benefício informado agora no fechamento (cotado aqui e
    // revalidado/gravado pelo store na transação).
    const attachedDiscountCents = view.order.couponDiscountCents +
      view.order.loyaltyDiscountCents;
    const benefits = buildBenefits({
      phone: body.customerPhone ?? view.order.customerPhone,
      name: body.customerName ?? view.order.customerName,
      birthday: body.customerBirthday ?? null,
      couponCode: body.couponCode ?? null,
      redeemPoints: body.redeemPoints ?? 0,
    }, channelForOrder(view.order), actor.id);
    const benefitBaseCents = benefitBaseForOrder(view);
    let newBenefitDiscountCents = 0;
    if (benefits &&
        (benefits.couponCode || benefits.redeemPoints > 0)) {
      const quote = await store.previewOrderBenefits(tenantId, {
        benefits, baseCents: benefitBaseCents,
        excludeOrderId: orderId,
      });
      newBenefitDiscountCents = quote.totalDiscountCents;
    }
    const discountCents = manualDiscountCents +
      attachedDiscountCents + newBenefitDiscountCents;
    if (discountCents > subtotalCents)
      throw badRequest(
        "Descontos somados passam do subtotal; reduza o desconto " +
        "manual ou os pontos");
    const serviceFeePercent = roundPercent(body.serviceFeePercent ?? 0);
    const serviceFeeCents = Math.round(
      (subtotalCents - discountCents) * serviceFeePercent / 100);
    const totalCents = subtotalCents - discountCents + serviceFeeCents;
    const payments = body.payments ?? [];
    // Pix/TEF já confirmados (intent pago) contam no fechamento;
    // estornados, não. O corpo só precisa cobrir o restante.
    const existingPaidCents = view.payments
      .filter((p) => p.reversedAt === null)
      .reduce((sum, p) => sum + p.amountCents, 0);
    const bodyPaidCents = payments.reduce(
      (sum, p) => sum + p.amountCents, 0);
    const paidCents = existingPaidCents + bodyPaidCents;
    if (subtotalCents > 2_147_483_647 || totalCents > 2_147_483_647 ||
        paidCents > 2_147_483_647)
      throw badRequest(
        "Valor da comanda acima do limite suportado; confira os " +
        "preços e quantidades dos itens");
    if (paidCents < totalCents)
      throw badRequest("Pagamento insuficiente", {
        totalCents, paidCents, remainingCents: totalCents - paidCents,
      });
    // Troco só sai do excesso em dinheiro informado no fechamento:
    // eletrônico a maior não vira troco (estorne/ajuste antes).
    const excessCents = paidCents - totalCents;
    const cashInBodyCents = payments
      .filter((p) => p.method === "cash")
      .reduce((sum, p) => sum + p.amountCents, 0);
    if (excessCents > cashInBodyCents)
      throw badRequest("Pagamento eletrônico excede o total", {
        totalCents, paidCents, excessCents,
      });
    // Desconto manual acima do limite configurado exige motivo
    // (0019). Abaixo do limite o motivo é opcional, mas o ajuste é
    // gravado de qualquer forma p/ o relatório por atendente.
    // Cupom/pontos não contam p/ o limite (têm registro próprio).
    let manualDiscount: (AdjustmentInput & { amountCents: number }) | null =
      null;
    if (manualDiscountCents > 0) {
      const storedSettings = await store.getTenantSettings(tenantId);
      const thresholdPercent =
        storedSettings?.discountReasonThresholdPercent ?? 10;
      const thresholdCents =
        storedSettings?.discountReasonThresholdCents ?? null;
      const percentOfSubtotal = subtotalCents > 0
        ? manualDiscountCents / subtotalCents * 100 : 100;
      const aboveLimit = percentOfSubtotal > thresholdPercent ||
        (thresholdCents !== null &&
          manualDiscountCents > thresholdCents);
      const reason = aboveLimit
        ? requireReason(
            { reasonCode: body.discountReasonCode,
              reasonText: body.discountReasonText },
            "Desconto acima do limite configurado " +
            `(${thresholdPercent}% do subtotal` +
            (thresholdCents !== null
              ? ` ou R$ ${(thresholdCents / 100).toFixed(2)}` : "") +
            ") exige motivo: escolha um da lista ou explique")
        : normalizeReason(
            { reasonCode: body.discountReasonCode,
              reasonText: body.discountReasonText });
      manualDiscount = {
        ...adjustmentOf(reason,
          opts.author ?? { userId: actor.id, role: "cashier" }),
        amountCents: manualDiscountCents,
      };
    }
    const splitCount = body.splitCount ?? 1;
    let deliveredPendingItems = 0;
    if (pending.length > 0 && opts.deliverPendingItems) {
      deliveredPendingItems =
        await store.deliverPendingOrderItems(tenantId, orderId) ?? 0;
    }
    const closed = await store.closeOrder(tenantId, orderId, {
      discountCents,
      discountPercent: discountPercent !== null && discountPercent > 0
        ? discountPercent : null,
      serviceFeePercent, serviceFeeCents, subtotalCents, totalCents,
      splitCount, changeCents: excessCents, payments,
      benefits, benefitBaseCents,
      expectedBenefitDiscountCents: newBenefitDiscountCents,
      manualDiscount,
    });
    if (!closed) throw notFound("Comanda não encontrada");
    await store.audit(tenantId, actor.id, "order.close",
      { orderId, subtotalCents, discountCents,
        serviceFeeCents, totalCents, paidCents, existingPaidCents,
        splitCount, cashSessionId: closed.order.cashSessionId,
        ...(closed.order.couponCode
          ? { couponCode: closed.order.couponCode,
              couponDiscountCents: closed.order.couponDiscountCents }
          : {}),
        ...(closed.order.loyaltyPointsRedeemed > 0
          ? { loyaltyPointsRedeemed:
                closed.order.loyaltyPointsRedeemed,
              loyaltyDiscountCents:
                closed.order.loyaltyDiscountCents }
          : {}),
        ...(closed.order.loyaltyPointsEarned > 0
          ? { loyaltyPointsEarned: closed.order.loyaltyPointsEarned }
          : {}),
        ...(manualDiscount
          ? { manualDiscountCents: manualDiscount.amountCents,
              discountReasonCode: manualDiscount.reasonCode,
              discountReasonText: manualDiscount.reasonText }
          : {}),
        ...(deliveredPendingItems > 0 ? { deliveredPendingItems } : {}),
        ...meta });
    events.emit("order.closed", tenantId,
      { orderId, tableId: closed.order.tableId ?? undefined });
    if (closed.order.tableId)
      events.emit("table.updated", tenantId,
        { tableId: closed.order.tableId });
    if (closed.order.cashSessionId)
      events.emit("cash.updated", tenantId, { orderId });
    return closed;
  }

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/orders", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = createOrderSchema.parse(req.body);
      const view = await performCreateOrder(
        req.params.tenantId, user, body);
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
      const item = await performAddOrderItem(
        req.params.tenantId, user, req.params.id, body);
      return reply.status(201).send({ item: publicOrderItem(item) });
    },
  );

  app.delete<{ Params: { tenantId: string; id: string; itemId: string } }>(
    "/tenants/:tenantId/orders/:id/items/:itemId", async (req) => {
      const { user, membership } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      requireUuidId(req.params.itemId, "Item não encontrado");
      const body = cancelItemSchema.parse(req.body ?? {});
      // Estado primeiro (item em preparo = 409 como sempre), motivo
      // depois: cancelar item exige motivo (0019).
      const view = await store.getOrder(
        req.params.tenantId, req.params.id);
      const existing = view?.items.find(
        (i) => i.id === req.params.itemId);
      if (!view || !existing) throw notFound("Item não encontrado");
      if (view.order.status !== "open")
        throw conflict(ORDER_NOT_OPEN_MSG);
      if (existing.status !== "pending")
        throw conflict("Só item pendente pode ser cancelado");
      const reason = requireReason(body,
        "Cancelar item exige motivo: escolha um da lista ou explique");
      const item = await store.cancelOrderItem(
        req.params.tenantId, req.params.id, req.params.itemId,
        adjustmentOf(reason,
          { userId: user.id, role: membership.role }));
      if (!item) throw notFound("Item não encontrado");
      await store.audit(req.params.tenantId, user.id, "order.item_cancel",
        { orderId: req.params.id, itemId: item.id,
          reasonCode: reason.reasonCode,
          reasonText: reason.reasonText,
          amountCents: item.quantity * item.unitPriceCents });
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
      const view = await performRequestBill(
        req.params.tenantId, user, req.params.id, undefined);
      return { order: publicOrderDetail(view) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/close", async (req) => {
      const { user, membership } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const body = closeOrderSchema.parse(req.body ?? {});
      const closed = await performCloseOrder(
        req.params.tenantId, user, req.params.id, body,
        { author: { userId: user.id, role: membership.role } });
      return { order: publicOrderDetail(closed) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/cancel", async (req) => {
      const { user, membership } = await requireRoles(
        req, req.params.tenantId, ["owner", "manager"]);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const body = cancelOrderSchema.parse(req.body ?? {});
      const existing = await store.getOrder(
        req.params.tenantId, req.params.id);
      if (!existing) throw notFound("Comanda não encontrada");
      if (existing.order.status !== "open")
        throw conflict(ORDER_NOT_OPEN_MSG);
      const reason = requireReason(body,
        "Cancelar comanda exige motivo: escolha um da lista ou " +
        "explique");
      const reasonText = reason.reasonText ??
        (reason.reasonCode ? null : body.reason ?? null);
      const view = await store.cancelOrder(
        req.params.tenantId, req.params.id,
        reasonText ?? (reason.reasonCode
          ? ADJUSTMENT_REASON_LABELS[reason.reasonCode] : null),
        adjustmentOf(reason,
          { userId: user.id, role: membership.role }));
      if (!view) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id, "order.cancel",
        { orderId: req.params.id, reason: reasonText,
          reasonCode: reason.reasonCode });
      events.emit("order.cancelled", req.params.tenantId,
        { orderId: req.params.id,
          tableId: view.order.tableId ?? undefined });
      if (view.order.tableId)
        events.emit("table.updated", req.params.tenantId,
          { tableId: view.order.tableId });
      return { order: publicOrderDetail(view) };
    },
  );

  // ---- Offline-first (0015): sincronização da fila local ----
  // POST /tenants/:tenantId/sync/operations { operations: [...] }
  // Executa em ordem, uma a uma, e responde 200 com o desfecho de
  // cada uma (applied | duplicate | rejected | in_progress): um
  // conflito (ex.: mesa já fechada por outro) rejeita SÓ aquela
  // operação — o aparelho mostra o aviso p/ revisão humana, nada
  // some em silêncio e o servidor sempre vence em estado.
  // Reenvio do mesmo clientOperationId devolve o desfecho original
  // sem repetir o efeito (dedupe pela trava da migration 0015).
  type SyncOperationInput = z.infer<typeof syncOperationSchema>;
  interface SyncOperationResult {
    clientOperationId: string;
    status: "applied" | "duplicate" | "rejected" | "in_progress";
    result?: Record<string, unknown>;
    error?: { code: string; message: string; details?: unknown };
  }

  /** JSON canônico (chaves ordenadas) p/ o hash do payload. */
  function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== "object")
      return JSON.stringify(value) ?? "null";
    if (Array.isArray(value))
      return `[${value.map(canonicalJson).join(",")}]`;
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) =>
      `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/sync/operations", async (req) => {
      const tenantId = req.params.tenantId;
      const { user, membership } = await requireMembership(req, tenantId);
      const body = syncBatchSchema.parse(req.body);
      const results: SyncOperationResult[] = [];
      // Mapa abertura-offline -> comanda do servidor, p/ resolver
      // dependências dentro do lote sem reler o banco a cada uma.
      const resolvedOrders = new Map<string, string>();

      async function resolveOrderId(ref: {
        orderId?: string; orderClientOperationId?: string;
      }): Promise<string> {
        if (ref.orderId) return ref.orderId;
        const dependencyId = ref.orderClientOperationId!;
        const cached = resolvedOrders.get(dependencyId);
        if (cached) return cached;
        const dependency = await store.getClientOperation(
          tenantId, dependencyId);
        const order = dependency?.result?.order as
          { id?: unknown } | undefined;
        if (!dependency || dependency.kind !== "order.create" ||
            dependency.status !== "applied" ||
            typeof order?.id !== "string")
          throw conflict(
            "A comanda aberta offline não foi aceita pelo servidor; " +
            "revise a abertura antes desta operação",
            { dependencyClientOperationId: dependencyId });
        resolvedOrders.set(dependencyId, order.id);
        return order.id;
      }

      async function executeOperation(
        op: SyncOperationInput,
      ): Promise<Record<string, unknown>> {
        const meta: AuditMeta = {
          offlineSync: true,
          clientOperationId: op.clientOperationId,
          ...(op.createdByUserId
            ? { createdByUserId: op.createdByUserId } : {}),
          ...(op.clientCreatedAt
            ? { clientCreatedAt: op.clientCreatedAt } : {}),
        };
        const roles = op.kind === "order.close" ? CASH_STAFF : ORDER_STAFF;
        if (!roles.includes(membership.role))
          throw forbidden(
            "Seu papel não permite esta ação; peça a quem pode " +
            "sincronizar esta operação");
        switch (op.kind) {
          case "order.create": {
            const payload = syncCreateOrderSchema.parse(op.payload);
            const view = await performCreateOrder(
              tenantId, user, payload, meta);
            resolvedOrders.set(op.clientOperationId, view.order.id);
            return { order: publicOrderDetail(view) };
          }
          case "order.add_item": {
            const payload = syncAddItemSchema.parse(op.payload);
            const orderId = await resolveOrderId(payload);
            const item = await performAddOrderItem(
              tenantId, user, orderId, payload, meta);
            return { item: publicOrderItem(item), orderId };
          }
          case "order.request_bill": {
            const payload = syncRequestBillSchema.parse(op.payload);
            const orderId = await resolveOrderId(payload);
            const view = await performRequestBill(
              tenantId, user, orderId, payload.splitCount, meta);
            return { order: publicOrderDetail(view) };
          }
          case "order.close": {
            const payload = syncCloseOrderSchema.parse(op.payload);
            // Cupom/pontos offline não valida (0018): rejeita a
            // operação com aviso, nunca aplica desconto no escuro.
            if (payload.couponCode ||
                (payload.redeemPoints ?? 0) > 0)
              throw conflict(
                "Cupom e resgate de pontos não funcionam offline: " +
                "a comanda foi fechada sem o benefício no aparelho. " +
                "Revise com o cliente/gerente antes de sincronizar " +
                "de novo sem cupom/pontos");
            const orderId = await resolveOrderId(payload);
            // Autor do desconto = quem lançou offline, se ainda for
            // membro; senão, quem está sincronizando.
            let author = { userId: user.id, role: membership.role };
            if (op.createdByUserId &&
                op.createdByUserId !== user.id) {
              const creator = await store.getMembership(
                tenantId, op.createdByUserId);
              if (creator)
                author = { userId: creator.userId, role: creator.role };
            }
            const closed = await performCloseOrder(
              tenantId, user, orderId, payload, {
                meta, author,
                deliverPendingItems: payload.deliverPendingItems === true,
              });
            return { order: publicOrderDetail(closed) };
          }
        }
      }

      for (const op of body.operations) {
        const payloadHash = createHash("sha256")
          .update(canonicalJson({ kind: op.kind, payload: op.payload }))
          .digest("hex");
        const { claimed, operation } = await store.claimClientOperation({
          tenantId, userId: user.id,
          clientOperationId: op.clientOperationId, kind: op.kind,
          payloadHash,
          clientCreatedAt: op.clientCreatedAt
            ? new Date(op.clientCreatedAt) : null,
        });
        if (!claimed) {
          if (operation.payloadHash !== payloadHash ||
              operation.kind !== op.kind) {
            results.push({
              clientOperationId: op.clientOperationId,
              status: "rejected",
              error: {
                code: "operation_id_reused",
                message: "Este identificador de operação já foi usado " +
                  "com outro conteúdo; a operação não foi executada " +
                  "de novo. Revise no painel de sincronização.",
              },
            });
          } else if (operation.status === "applied") {
            const order = operation.result?.order as
              { id?: unknown } | undefined;
            if (op.kind === "order.create" &&
                typeof order?.id === "string")
              resolvedOrders.set(op.clientOperationId, order.id);
            results.push({
              clientOperationId: op.clientOperationId,
              status: "duplicate",
              result: operation.result ?? {},
            });
          } else if (operation.status === "rejected") {
            results.push({
              clientOperationId: op.clientOperationId,
              status: "rejected",
              error: operation.error ?? {
                code: "rejected",
                message: "Operação recusada pelo servidor.",
              },
            });
          } else {
            // processing: outra sincronização executando, ou a API
            // caiu no meio. Não reexecuta (o efeito pode ter
            // acontecido); o aparelho mantém pendente e tenta de
            // novo com backoff — se travar, fica visível p/ revisão.
            results.push({
              clientOperationId: op.clientOperationId,
              status: "in_progress",
              error: {
                code: "operation_in_progress",
                message: "Esta operação já está sendo sincronizada; " +
                  "aguarde e tente de novo.",
              },
            });
          }
          continue;
        }
        try {
          const result = await executeOperation(op);
          await store.completeClientOperation(
            tenantId, op.clientOperationId,
            { status: "applied", result, error: null });
          results.push({
            clientOperationId: op.clientOperationId,
            status: "applied", result,
          });
        } catch (err) {
          // Erro de regra/validação = rejeição definitiva (revisão
          // humana). Erro inesperado (banco fora etc.) NÃO grava
          // desfecho: a operação fica 'processing' e o reenvio
          // responde in_progress em vez de duplicar o efeito.
          const isZod = err instanceof z.ZodError;
          if (!isZod && !(err instanceof ApiError)) throw err;
          const error = isZod
            ? {
                code: "validation_error",
                message: "Dados da operação inválidos: " +
                  err.issues.map((i) =>
                    `${i.path.join(".") || "payload"} — ${i.message}`)
                    .join("; "),
              }
            : {
                code: err.code, message: err.message,
                ...(err.details !== undefined
                  ? { details: err.details } : {}),
              };
          await store.completeClientOperation(
            tenantId, op.clientOperationId,
            { status: "rejected", result: null, error });
          results.push({
            clientOperationId: op.clientOperationId,
            status: "rejected", error,
          });
        }
      }
      return { results };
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
          participantName: v.participantName,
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
      await requireRoles(req, req.params.tenantId, CASH_STAFF);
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

  // ---- Sessão da mesa no PDV + impressão de QRs (0011) ----
  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/tables/:id/session", async (req) => {
      await requireMembership(req, req.params.tenantId);
      requireUuidId(req.params.id, "Mesa não encontrada");
      const table = await store.getTable(req.params.tenantId, req.params.id);
      if (!table) throw notFound("Mesa não encontrada");
      const session = await store.getTableSession(
        req.params.tenantId, req.params.id);
      if (!session) return { session: null };
      const openOrders = [session.root, ...session.participantOrders]
        .filter((o) => o.order.status === "open");
      return {
        session: {
          root: publicOrderDetail(session.root),
          participants: session.participants.map(publicParticipant),
          participantOrders: session.participantOrders
            .map(publicOrderDetail),
          openTotalCents: openOrders.reduce(
            (sum, o) => sum + Math.max(
              0, o.itemsSubtotalCents - o.order.discountCents), 0),
        },
      };
    },
  );

  // Fecha a mesa inteira: individuais abertas + raiz, cobrando o
  // restante de cada uma na forma informada.
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/tables/:id/close-session", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      requireUuidId(req.params.id, "Mesa não encontrada");
      const body = closeTableSessionSchema.parse(req.body ?? {});
      const table = await store.getTable(req.params.tenantId, req.params.id);
      if (!table) throw notFound("Mesa não encontrada");
      const stored = await store.getTenantSettings(req.params.tenantId);
      const settings = stored ?? tenantSettingsDefaults(
        req.params.tenantId, table.label);
      const serviceFeePercent = body.serviceFeePercent ??
        (settings.showServiceFee ? settings.serviceFeePercent : 0);
      const result = await store.closeTableSession(
        req.params.tenantId, req.params.id,
        { method: body.method, serviceFeePercent });
      if (!result) throw conflict("Mesa sem comanda aberta");
      await store.audit(req.params.tenantId, user.id,
        "order.close_table_session",
        { tableId: req.params.id, method: body.method,
          orderIds: result.closed.map((o) => o.order.id),
          totalCents: result.closed
            .reduce((sum, o) => sum + o.order.totalCents, 0) });
      for (const closed of result.closed)
        events.emit("order.closed", req.params.tenantId,
          { orderId: closed.order.id, tableId: req.params.id });
      events.emit("table.updated", req.params.tenantId,
        { tableId: req.params.id });
      events.emit("cash.updated", req.params.tenantId);
      return { closed: result.closed.map(publicOrderDetail) };
    },
  );

  // QRs de todas as mesas p/ imprimir. Token existente não é
  // recuperável (só hash): sem rotateExisting, mesas que já têm QR
  // voltam com token null; com rotateExisting, todos são gerados de
  // novo (os impressos antigos param de funcionar).
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/tables/qr-print", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const tenant = await store.getTenant(req.params.tenantId);
      if (!tenant) throw notFound("Estabelecimento não encontrado");
      const body = qrPrintSchema.parse(req.body ?? {});
      const tables = (await store.listTables(req.params.tenantId, {}))
        .filter((t) => t.active);
      const entries = [];
      for (const table of tables) {
        if (table.qrTokenHash && !body.rotateExisting) {
          entries.push({
            tableId: table.id, label: table.label, menuMode: table.menuMode,
            token: null, path: null, exists: true, rotated: false,
          });
          continue;
        }
        const token = newOpaqueToken();
        await store.setTableQrTokenHash(
          req.params.tenantId, table.id, hashOpaqueToken(token));
        entries.push({
          tableId: table.id, label: table.label, menuMode: table.menuMode,
          token, path: `/menu/${token}`, exists: true,
          rotated: Boolean(table.qrTokenHash),
        });
      }
      const stored = await store.getTenantSettings(req.params.tenantId);
      const settings = stored ??
        tenantSettingsDefaults(tenant.id, tenant.name);
      await store.audit(req.params.tenantId, user.id, "table.qr_print",
        { count: entries.length, rotateExisting: Boolean(body.rotateExisting),
          generated: entries.filter((e) => e.token).length });
      return {
        tenant: { name: tenant.name },
        settings: {
          displayName: settings.displayName ?? tenant.name,
          logoUrl: settings.logoUrl, accentColor: settings.accentColor,
          menuMode: settings.menuMode,
        },
        tables: entries,
      };
    },
  );

  // ---- Público (QR do cliente, sem autenticação) ----
  // Token da mesa inválido = 404 genérico. Rate-limit por IP+token nos
  // POST. Participante (0011) se identifica pelo header
  // x-participant-token (opaco; no banco só o hash) — token de outra
  // mesa/pessoa não acessa esta sessão (404).
  function checkPublicRate(req: FastifyRequest, token: string) {
    checkRate(
      `public:${req.ip}:${hashOpaqueToken(token)}`, 60, 60 * 1000);
  }
  /** Leitura pública (polling do cardápio/tracking): teto maior. */
  function checkPublicReadRate(req: FastifyRequest, token: string) {
    checkRate(
      `public-read:${req.ip}:${hashOpaqueToken(token)}`, 300, 60 * 1000);
  }
  async function resolveQrTable(token: string) {
    if (token.length < 10 || token.length > 200) throw notFound();
    const found = await store.findTableByQrTokenHash(hashOpaqueToken(token));
    // Tenant suspenso não vende nem pelo QR (404 genérico, como no
    // delivery público e no terminal de PIN).
    if (!found || found.tenant.status === "suspended") throw notFound();
    // Cardápio QR fora do plano: link público responde 404 genérico.
    await assertPublicPlanFeature(found.tenant.id, "qr");
    return found;
  }
  /** Mesa + settings + modo efetivo (override da mesa vence o tenant). */
  async function menuContext(token: string) {
    const { tenant, table } = await resolveQrTable(token);
    const stored = await store.getTenantSettings(tenant.id);
    const settings = stored ?? tenantSettingsDefaults(tenant.id, tenant.name);
    const menuMode: MenuMode = table.menuMode ?? settings.menuMode;
    return { tenant, table, settings, menuMode };
  }
  type MenuContext = Awaited<ReturnType<typeof menuContext>>;

  function participantTokenOf(req: FastifyRequest): string | null {
    const raw = req.headers["x-participant-token"];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return value && value.length >= 10 && value.length <= 200
      ? value : null;
  }
  async function requireParticipant(req: FastifyRequest, ctx: MenuContext) {
    const raw = participantTokenOf(req);
    if (!raw)
      throw unauthorized(
        "Entre na mesa pelo cardápio para ver e pedir na sua comanda");
    const found = await store.findParticipantByTokenHash(
      hashOpaqueToken(raw));
    // Token de outra mesa/tenant: 404 genérico (isolamento).
    if (!found || found.tenant.id !== ctx.tenant.id ||
        found.table.id !== ctx.table.id)
      throw notFound();
    // Participante expira em 24 h: token esquecido no aparelho não
    // expõe a comanda/nomes da sessão para sempre.
    if (found.participant.createdAt.getTime() <
        Date.now() - 24 * 3600 * 1000)
      throw notFound();
    return found.participant;
  }

  /** Totais da comanda p/ o cliente (taxa da casa quando exibida). */
  function clientTotals(
    view: OrderDetailView, settings: Omit<TenantSettings, "updatedAt">,
  ) {
    const o = view.order;
    const subtotalCents = o.status === "closed"
      ? o.subtotalCents : view.itemsSubtotalCents;
    const serviceFeePercent = o.status === "closed"
      ? o.serviceFeePercent
      : settings.showServiceFee ? settings.serviceFeePercent : 0;
    const discountCents = o.discountCents;
    const serviceFeeCents = o.status === "closed"
      ? o.serviceFeeCents
      : Math.round(
          Math.max(0, subtotalCents - discountCents) *
            serviceFeePercent / 100);
    const totalCents = o.status === "closed"
      ? o.totalCents
      : Math.max(0, subtotalCents - discountCents) + serviceFeeCents;
    const paidCents = view.payments
      .filter((x) => x.reversedAt === null)
      .reduce((sum, x) => sum + x.amountCents, 0);
    return {
      subtotalCents, discountCents, serviceFeePercent,
      serviceFeeCents, totalCents,
      paidCents, remainingCents: Math.max(totalCents - paidCents, 0),
      perPersonCents: Math.ceil(totalCents / Math.max(o.splitCount, 1)),
    };
  }
  const clientOrder = (
    view: OrderDetailView, settings: Omit<TenantSettings, "updatedAt">,
  ) => ({
    id: view.order.id, status: view.order.status,
    parentOrderId: view.order.parentOrderId,
    participantName: view.order.participantName,
    billRequestedAt: iso(view.order.billRequestedAt),
    splitCount: view.order.splitCount,
    loyalty: {
      identifiedPhoneMasked: view.order.customerPhone
        ? `••••${view.order.customerPhone.slice(-4)}` : null,
      couponCode: view.order.couponCode,
      couponDiscountCents: view.order.couponDiscountCents,
      loyaltyPointsRedeemed: view.order.loyaltyPointsRedeemed,
      loyaltyDiscountCents: view.order.loyaltyDiscountCents,
      loyaltyPointsEarned: view.order.loyaltyPointsEarned,
    },
    items: view.items.map((i) => ({
      id: i.id, productName: i.productName, quantity: i.quantity,
      unitPriceCents: i.unitPriceCents, note: i.note, status: i.status,
      authorName: i.authorName, createdAt: i.createdAt.toISOString(),
      modifiers: i.modifiers.map((m) => ({
        groupName: m.groupName, optionName: m.optionName,
        priceCents: m.priceCents, quantity: m.quantity,
      })),
      components: i.components.map((c) => ({
        kind: c.kind, slotName: c.slotName,
        productName: c.productName, quantity: c.quantity,
        extraPriceCents: c.extraPriceCents, note: c.note,
      })),
    })),
    ...clientTotals(view, settings),
  });

  /**
   * Visão da sessão p/ o participante: coletivo vê a comanda da mesa
   * (itens de todos, com autor); individual vê só a sua. A lista de
   * pessoas da mesa (nome/modo) aparece nos dois modos.
   */
  async function sessionPayload(
    ctx: MenuContext, participant: OrderParticipant,
  ) {
    const session = await store.getSessionByRootOrder(
      ctx.tenant.id, participant.rootOrderId);
    if (!session) throw notFound();
    const mine = participant.mode === "individual"
      ? session.participantOrders
          .find((o) => o.order.id === participant.orderId)
      : session.root;
    if (!mine) throw notFound();
    return {
      menuMode: ctx.menuMode,
      mode: participant.mode,
      table: { label: ctx.table.label },
      me: {
        id: participant.id, name: participant.name,
        mode: participant.mode, orderId: participant.orderId,
      },
      participants: session.participants.map((part) => ({
        ...publicParticipant(part), isMe: part.id === participant.id,
      })),
      order: clientOrder(mine, ctx.settings),
      // No coletivo, a comanda da mesa é a própria `order`.
      tableOrder: participant.mode === "collective"
        ? clientOrder(session.root, ctx.settings) : null,
    };
  }

  app.get<{ Params: { token: string } }>(
    "/public/menu/:token", async (req) => {
      checkPublicReadRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const [categories, products, extras] = await Promise.all([
        store.listCategories(ctx.tenant.id),
        store.listProducts(ctx.tenant.id, { active: true }),
        catalogExtras(ctx.tenant.id),
      ]);
      const { settings } = ctx;
      return {
        tenant: { name: ctx.tenant.name },
        // Só o subconjunto público da customização (identidade +
        // taxa/gorjeta/mensagem/modo do cardápio).
        settings: {
          displayName: settings.displayName ?? ctx.tenant.name,
          logoUrl: settings.logoUrl,
          accentColor: settings.accentColor,
          qrMessage: settings.qrMessage,
          showServiceFee: settings.showServiceFee,
          serviceFeePercent: settings.serviceFeePercent,
          suggestedTipPercent: settings.suggestedTipPercent,
          menuMode: ctx.menuMode,
          pizzaPricingMode: settings.pizzaPricingMode ?? "highest",
          loyalty: publicLoyaltyRules(
            await loadLoyaltyConfig(ctx.tenant.id)),
        },
        table: { label: ctx.table.label, menuMode: ctx.menuMode },
        categories: categories.filter((c) => c.active)
          .map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder })),
        products: products.map((prod) => {
          const enriched = enrichProduct(prod, extras);
          return {
            id: prod.id, categoryId: prod.categoryId, name: prod.name,
            description: prod.description, priceCents: prod.priceCents,
            station: prod.station, imageUrl: prod.imageUrl, active: true,
            kind: prod.kind, pizzaPricingMode: prod.pizzaPricingMode,
            modifierGroups: enriched.modifierGroups,
            combo: enriched.combo,
          };
        }),
      };
    },
  );

  // Entrar na mesa: coletivo (nome opcional) ou individual (nome
  // obrigatório). Em 'both', o cliente escolhe; omitido = coletivo.
  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/join", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const body = publicJoinSchema.parse(req.body ?? {});
      let mode: ParticipantMode;
      if (ctx.menuMode === "both") {
        mode = body.mode ?? "collective";
      } else {
        if (body.mode && body.mode !== ctx.menuMode)
          throw conflict(ctx.menuMode === "collective"
            ? "Nesta mesa a comanda é coletiva (compartilhada)"
            : "Nesta mesa cada pessoa tem sua comanda individual");
        mode = ctx.menuMode;
      }
      const name = body.name?.trim() || null;
      if (mode === "individual" && !name)
        throw badRequest(
          "Informe seu nome ou apelido para abrir sua comanda individual");
      const participantToken = newOpaqueToken();
      const joined = await store.joinTableSession(
        ctx.tenant.id, ctx.table.id,
        { name, mode, tokenHash: hashOpaqueToken(participantToken) });
      await store.audit(ctx.tenant.id, null, "order.participant_join",
        { tableId: ctx.table.id, participantId: joined.participant.id,
          mode, orderId: joined.order.order.id,
          rootOrderId: joined.rootOrder.order.id });
      events.emit("order.updated", ctx.tenant.id,
        { orderId: joined.order.order.id, tableId: ctx.table.id });
      events.emit("table.updated", ctx.tenant.id, { tableId: ctx.table.id });
      await evaluateAlertsQuiet(ctx.tenant.id);
      return reply.status(201).send({
        participantToken,
        participant: publicParticipant(joined.participant),
        session: await sessionPayload(ctx, joined.participant),
      });
    },
  );

  // Minha comanda / comanda da mesa ao vivo (polling do cardápio).
  app.get<{ Params: { token: string } }>(
    "/public/menu/:token/session", async (req) => {
      checkPublicReadRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const participant = await requireParticipant(req, ctx);
      return { session: await sessionPayload(ctx, participant) };
    },
  );

  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/orders", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const body = publicOrderSchema.parse(req.body);
      // Com token de participante, cai na comanda dele (coletiva da
      // mesa ou individual); sem token, QR legado coletivo.
      const participant = participantTokenOf(req)
        ? await requireParticipant(req, ctx) : null;
      if (!participant && ctx.menuMode === "individual")
        throw conflict(
          "Nesta mesa cada pessoa tem sua comanda: entre com seu nome " +
          "pelo cardápio para pedir");
      const authorName = participant?.name ?? body.name?.trim() ?? null;
      const inputs = [];
      for (const line of body.items) {
        const product = await store.getProduct(ctx.tenant.id, line.productId);
        if (!product || !product.active)
          throw notFound("Produto não encontrado");
        const resolved = await resolveItemSelection(
          ctx.tenant.id, product, line.selection);
        inputs.push({
          productId: product.id, productName: resolved.productName,
          unitPriceCents: resolved.unitPriceCents,
          basePriceCents: resolved.basePriceCents,
          modifiers: resolved.modifiers,
          components: resolved.components,
          quantity: line.quantity,
          note: line.note ?? "", station: product.station,
          source: "qr" as const,
          authorName, authorParticipantId: participant?.id ?? null,
          ...(await resolveItemFiscal(ctx.tenant.id, product)),
        });
      }
      const { order, items } = await store.addQrOrderItems(
        ctx.tenant.id, ctx.table.id, inputs, participant?.orderId);
      await store.audit(ctx.tenant.id, null, "order.qr_items_add",
        { orderId: order.id, tableId: ctx.table.id,
          itemCount: items.length, participantId: participant?.id ?? null });
      for (const item of items)
        events.emit("item.updated", ctx.tenant.id,
          { orderId: order.id, itemId: item.id, tableId: ctx.table.id });
      events.emit("order.updated", ctx.tenant.id,
        { orderId: order.id, tableId: ctx.table.id });
      events.emit("table.updated", ctx.tenant.id, { tableId: ctx.table.id });
      await evaluateAlertsQuiet(ctx.tenant.id);
      return reply.status(201).send({
        orderId: order.id, items: items.map(publicOrderItem),
        session: participant
          ? await sessionPayload(ctx, participant) : null,
      });
    },
  );

  // Pedir minha conta (individual) ou a conta da mesa (coletivo, com
  // divisão igualitária opcional registrada).
  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/bill", async (req) => {
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const participant = await requireParticipant(req, ctx);
      const body = publicBillSchema.parse(req.body ?? {});
      const view = await store.requestBill(
        ctx.tenant.id, participant.orderId, body.splitCount);
      if (!view) throw notFound();
      await store.audit(ctx.tenant.id, null, "alert.bill_requested",
        { tableId: ctx.table.id, orderId: participant.orderId,
          participantId: participant.id, splitCount: view.order.splitCount });
      events.emit("alert.bill_requested", ctx.tenant.id,
        { tableId: ctx.table.id, orderId: participant.orderId });
      events.emit("order.updated", ctx.tenant.id,
        { orderId: participant.orderId, tableId: ctx.table.id });
      events.emit("table.updated", ctx.tenant.id, { tableId: ctx.table.id });
      await evaluateAlertsQuiet(ctx.tenant.id);
      const totals = clientTotals(view, ctx.settings);
      return {
        ok: true,
        split: {
          splitCount: view.order.splitCount,
          totalCents: totals.totalCents,
          perPersonCents: totals.perPersonCents,
        },
        session: await sessionPayload(ctx, participant),
      };
    },
  );


  // ---- Fidelidade no cardápio QR (0018) ----
  // Identificar pelo telefone ganha pontos no fechamento; resgatar
  // exige o código de acesso (ninguém gasta ponto alheio digitando
  // o telefone). Cupom valida no servidor, canal "qr".
  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/loyalty/identify", async (req) => {
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const participant = await requireParticipant(req, ctx);
      const body = identifyCustomerSchema.extend({
        loyaltyCode: z.string().trim().min(4).max(20)
          .nullable().optional(),
      }).strict().parse(req.body ?? {});
      const phone = requireValidPhone(body.phone);
      const result = await store.identifyOrderCustomer(
        ctx.tenant.id, participant.orderId, {
          phone, name: body.name ?? participant.name,
          birthday: body.birthday ?? null,
          revealAccessCode: false, at: nowFn(),
        });
      if (!result) throw notFound();
      await store.audit(ctx.tenant.id, null, "order.identify_qr",
        { orderId: participant.orderId,
          accountId: result.account.id,
          participantId: participant.id });
      // Saldo só com código de acesso; sem código, só confirma.
      let pointsBalance: number | null = null;
      if (body.loyaltyCode) {
        const account = await verifyLoyaltyAccessCode(
          ctx.tenant.id, phone, body.loyaltyCode);
        pointsBalance = account.pointsBalance;
      }
      const config = await loadLoyaltyConfig(ctx.tenant.id);
      return {
        identified: true,
        phoneMasked: `••••${phone.slice(-4)}`,
        pointsBalance,
        loyalty: publicLoyaltyRules(config),
        session: await sessionPayload(ctx, participant),
      };
    },
  );

  async function qrBenefitsOf(
    ctx: MenuContext, participant: OrderParticipant,
    body: z.infer<typeof publicBenefitSchema>,
  ) {
    const view = await store.getOrder(ctx.tenant.id, participant.orderId);
    if (!view) throw notFound();
    const benefits = buildBenefits({
      phone: body.phone ?? view.order.customerPhone,
      name: body.name ?? participant.name,
      birthday: body.birthday ?? null,
      couponCode: body.couponCode ?? null,
      redeemPoints: body.redeemPoints ?? 0,
    }, "qr", null);
    if (!benefits ||
        (!benefits.couponCode && benefits.redeemPoints <= 0))
      throw badRequest("Informe um cupom ou pontos para aplicar");
    if (benefits.redeemPoints > 0) {
      if (!benefits.phone)
        throw badRequest("Informe o telefone para resgatar pontos");
      await verifyLoyaltyAccessCode(
        ctx.tenant.id, benefits.phone, body.loyaltyCode);
    }
    return { view, benefits };
  }

  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/loyalty/preview", async (req) => {
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const participant = await requireParticipant(req, ctx);
      const body = publicBenefitSchema.parse(req.body ?? {});
      const { view, benefits } = await qrBenefitsOf(
        ctx, participant, body);
      const baseCents = benefitBaseForOrder(view);
      const quote = await store.previewOrderBenefits(ctx.tenant.id, {
        benefits, baseCents, excludeOrderId: view.order.id,
      });
      return { quote: publicBenefitQuote(quote), baseCents };
    },
  );
  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/loyalty/apply", async (req) => {
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const participant = await requireParticipant(req, ctx);
      const body = publicBenefitSchema.parse(req.body ?? {});
      const { view, benefits } = await qrBenefitsOf(
        ctx, participant, body);
      const updated = await store.applyOrderBenefits(
        ctx.tenant.id, participant.orderId,
        { benefits, baseCents: benefitBaseForOrder(view) });
      if (!updated) throw notFound();
      await store.audit(ctx.tenant.id, null, "order.benefits_apply_qr",
        { orderId: participant.orderId,
          couponCode: updated.order.couponCode,
          couponDiscountCents: updated.order.couponDiscountCents,
          loyaltyPointsRedeemed:
            updated.order.loyaltyPointsRedeemed,
          loyaltyDiscountCents: updated.order.loyaltyDiscountCents,
          participantId: participant.id });
      events.emit("order.updated", ctx.tenant.id,
        { orderId: participant.orderId, tableId: ctx.table.id });
      return {
        loyalty: updated.loyalty ?? null,
        session: await sessionPayload(ctx, participant),
      };
    },
  );
  app.delete<{ Params: { token: string } }>(
    "/public/menu/:token/loyalty/apply", async (req) => {
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const participant = await requireParticipant(req, ctx);
      const updated = await store.removeOrderBenefits(
        ctx.tenant.id, participant.orderId,
        { actorId: null, at: nowFn() });
      if (!updated) throw notFound();
      await store.audit(ctx.tenant.id, null,
        "order.benefits_remove_qr",
        { orderId: participant.orderId,
          participantId: participant.id });
      events.emit("order.updated", ctx.tenant.id,
        { orderId: participant.orderId, tableId: ctx.table.id });
      return { session: await sessionPayload(ctx, participant) };
    },
  );

  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/call", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const { tenant, table } = ctx;
      const body = publicCallSchema.parse(req.body);
      const participant = participantTokenOf(req)
        ? await requireParticipant(req, ctx) : null;
      if (body.kind === "bill") {
        if (!participant && ctx.menuMode === "individual")
          throw conflict(
            "Nesta mesa cada pessoa pede sua conta: entre com seu nome " +
            "pelo cardápio");
        const targetOrderId = participant?.orderId ??
          (await store.getOpenOrderForTable(tenant.id, table.id))
            ?.order.id ?? null;
        if (targetOrderId)
          await store.requestBill(tenant.id, targetOrderId, body.splitCount);
        else await store.setTableStatus(tenant.id, table.id, "bill_requested");
        await store.audit(tenant.id, null, "alert.bill_requested",
          { tableId: table.id, orderId: targetOrderId,
            participantId: participant?.id ?? null });
        events.emit("alert.bill_requested", tenant.id,
          { tableId: table.id, orderId: targetOrderId ?? undefined });
        if (targetOrderId)
          events.emit("order.updated", tenant.id,
            { orderId: targetOrderId, tableId: table.id });
        events.emit("table.updated", tenant.id, { tableId: table.id });
      } else {
        if (table.status === "occupied")
          await store.setTableStatus(tenant.id, table.id, "waiting_service");
        await store.audit(tenant.id, null, "alert.call_waiter",
          { tableId: table.id, participantId: participant?.id ?? null });
        events.emit("alert.call_waiter", tenant.id, { tableId: table.id });
        if (table.status === "occupied")
          events.emit("table.updated", tenant.id, { tableId: table.id });
      }
      await evaluateAlertsQuiet(tenant.id);
      return reply.status(202).send({ ok: true });
    },
  );

  // ---- Pix pelo celular (adaptador simulado existente) ----
  // Cria a cobrança do restante da comanda do participante (individual
  // ou coletiva). Confirmação: webhook assinado (provedor real) ou
  // simulate-pay (sandbox). Pago + itens entregues = comanda fecha.
  async function createPixIntentForOrder(
    tenantId: string, orderId: string, amountCents: number,
  ) {
    const integration = await requireIntegration(tenantId, "pix");
    requireSimulatedProvider(integration, "Pix");
    const config = integration.config as {
      pixKey?: string; merchantName?: string; merchantCity?: string;
      expiresInSeconds?: number;
    };
    const tenant = await store.getTenant(tenantId);
    const merchantName = config.merchantName ?? tenant?.name ?? "Loja";
    const merchantCity = config.merchantCity ?? "Cidade";
    const expiresInSeconds = config.expiresInSeconds ?? 900;
    const txid = newTxid();
    let charge: { externalId: string; payload: string; expiresAt: Date };
    if (integration.provider === "static") {
      if (!config.pixKey)
        throw conflict(
          "Integração Pix estática sem pixKey configurada; " +
          "informe config.pixKey em PUT .../integrations/pix");
      let payload: string;
      try {
        payload = buildStaticPixBrCode({
          pixKey: config.pixKey, merchantName, merchantCity,
          amountCents, txid,
        });
      } catch {
        throw conflict(
          "Chave Pix longa demais para o QR Code; confira a chave " +
          "configurada na integração Pix");
      }
      charge = {
        externalId: txid, payload,
        expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
      };
    } else {
      charge = await new SimulatedPixProvider().createDynamicCharge({
        amountCents, expiresInSeconds, merchantName, merchantCity,
        txid, orderId,
      });
    }
    const intent = await store.createPaymentIntent(tenantId, {
      orderId, method: "pix", amountCents,
      provider: integration.provider, externalId: charge.externalId,
      txid, payload: charge.payload, expiresAt: charge.expiresAt,
    });
    if (!intent) throw notFound("Comanda não encontrada");
    return intent;
  }

  /** Fecha a comanda do participante se paga e sem item pendente. */
  async function maybeAutoClosePaidOrder(
    ctx: MenuContext, orderId: string,
  ): Promise<boolean> {
    const view = await store.getOrder(ctx.tenant.id, orderId);
    if (!view || view.order.status !== "open") return false;
    const pending = view.items.some((i) =>
      i.status === "pending" || i.status === "preparing" ||
      i.status === "ready");
    if (pending) return false;
    const totals = clientTotals(view, ctx.settings);
    if (totals.paidCents < totals.totalCents) return false;
    if (totals.paidCents > totals.totalCents) return false;
    try {
      await store.closeOrder(ctx.tenant.id, orderId, {
        discountCents: view.order.discountCents,
        discountPercent: null,
        serviceFeePercent: totals.serviceFeePercent,
        serviceFeeCents: totals.serviceFeeCents,
        subtotalCents: totals.subtotalCents,
        totalCents: totals.totalCents,
        splitCount: view.order.splitCount, changeCents: 0, payments: [],
      });
    } catch {
      // Ex.: raiz coletiva com individuais abertas — fica paga/aberta
      // p/ o caixa fechar; não é erro do cliente.
      return false;
    }
    events.emit("order.closed", ctx.tenant.id,
      { orderId, tableId: ctx.table.id });
    events.emit("table.updated", ctx.tenant.id, { tableId: ctx.table.id });
    events.emit("cash.updated", ctx.tenant.id, { orderId });
    return true;
  }

  app.post<{ Params: { token: string } }>(
    "/public/menu/:token/pix", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const participant = await requireParticipant(req, ctx);
      const view = await store.getOrder(ctx.tenant.id, participant.orderId);
      if (!view) throw notFound();
      if (view.order.status !== "open")
        throw conflict("Esta comanda já foi fechada");
      const totals = clientTotals(view, ctx.settings);
      if (totals.remainingCents <= 0)
        throw conflict("Não há nada a pagar nesta comanda");
      const intent = await createPixIntentForOrder(
        ctx.tenant.id, participant.orderId, totals.remainingCents);
      await store.audit(ctx.tenant.id, null, "payment.pix_intent_create",
        { orderId: participant.orderId, intentId: intent.id,
          amountCents: totals.remainingCents,
          participantId: participant.id });
      events.emit("payment.updated", ctx.tenant.id,
        { orderId: participant.orderId, paymentIntentId: intent.id });
      return reply.status(201).send({
        intent: publicPaymentIntent(intent),
        session: await sessionPayload(ctx, participant),
      });
    },
  );

  app.get<{ Params: { token: string; intentId: string } }>(
    "/public/menu/:token/pix/:intentId", async (req) => {
      checkPublicReadRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const participant = await requireParticipant(req, ctx);
      requireUuidId(req.params.intentId, "Cobrança não encontrada");
      const intent = await store.getPaymentIntent(
        ctx.tenant.id, req.params.intentId);
      if (!intent || intent.orderId !== participant.orderId)
        throw notFound("Cobrança não encontrada");
      return {
        intent: publicPaymentIntent(intent),
        session: await sessionPayload(ctx, participant),
      };
    },
  );

  // Sandbox: confirma como se o webhook tivesse chegado (só provedor
  // simulado), marcando a comanda da pessoa como paga.
  app.post<{ Params: { token: string; intentId: string } }>(
    "/public/menu/:token/pix/:intentId/simulate-pay", async (req) => {
      forbidSimulatedPaymentConfirmation();
      checkPublicRate(req, req.params.token);
      const ctx = await menuContext(req.params.token);
      const participant = await requireParticipant(req, ctx);
      requireUuidId(req.params.intentId, "Cobrança não encontrada");
      const existing = await store.getPaymentIntent(
        ctx.tenant.id, req.params.intentId);
      if (!existing || existing.orderId !== participant.orderId)
        throw notFound("Cobrança não encontrada");
      if (!isSimulatedProvider(existing.provider))
        throw conflict(
          "simulate-pay só existe para provedor simulado (sandbox)");
      const result = await store.confirmPaymentIntent(
        ctx.tenant.id, req.params.intentId);
      if (!result) throw notFound("Cobrança não encontrada");
      await store.audit(ctx.tenant.id, null, "payment.simulate_pay",
        { orderId: participant.orderId, intentId: result.intent.id,
          duplicate: result.alreadyPaid, participantId: participant.id });
      events.emit("payment.updated", ctx.tenant.id,
        { orderId: participant.orderId, paymentIntentId: result.intent.id });
      events.emit("order.updated", ctx.tenant.id,
        { orderId: participant.orderId, tableId: ctx.table.id });
      const closed = await maybeAutoClosePaidOrder(
        ctx, participant.orderId);
      return {
        intent: publicPaymentIntent(result.intent),
        duplicate: result.alreadyPaid, paid: true, closed,
        session: await sessionPayload(ctx, participant),
      };
    },
  );

  // ---- SSE (tempo real) ----
  // Teto de streams abertos (ticket de 60 s é reutilizável na
  // janela; sem teto, um membro abre milhares de sockets).
  const sseByTenant = new Map<string, number>();
  const sseByUser = new Map<string, number>();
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
      const sseTenant = await store.getTenant(req.params.tenantId);
      if (sseTenant?.status === "suspended")
        throw new ApiError(403, "TENANT_SUSPENDED",
          "Estabelecimento suspenso; fale com o suporte da plataforma");
      if ((sseByTenant.get(req.params.tenantId) ?? 0) >= 200 ||
          (sseByUser.get(claims.userId) ?? 0) >= 20)
        throw new ApiError(429, "rate_limited",
          "Muitas conexões em tempo real abertas; feche alguma aba");
      sseByTenant.set(req.params.tenantId,
        (sseByTenant.get(req.params.tenantId) ?? 0) + 1);
      sseByUser.set(claims.userId,
        (sseByUser.get(claims.userId) ?? 0) + 1);
      let sseReleased = false;
      const releaseSse = () => {
        if (sseReleased) return;
        sseReleased = true;
        sseByTenant.set(req.params.tenantId,
          Math.max(0, (sseByTenant.get(req.params.tenantId) ?? 1) - 1));
        sseByUser.set(claims.userId,
          Math.max(0, (sseByUser.get(claims.userId) ?? 1) - 1));
      };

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
      const safeWrite = (chunk: string) => {
        // Socket já fechado pelo cliente não pode derrubar o processo.
        try {
          if (!reply.raw.writableEnded && !reply.raw.destroyed)
            reply.raw.write(chunk);
        } catch { /* cliente desconectou */ }
      };
      const unsubscribe = events.subscribe(req.params.tenantId, (event) => {
        safeWrite(
          `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      });
      const heartbeat = setInterval(() => {
        safeWrite(": heartbeat\n\n");
      }, 25_000);
      heartbeat.unref?.();
      req.raw.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
        releaseSse();
      });
    },
  );


  // ---- Integrações/pagamentos/fiscal/impressão (fase 4) ----
  // Adaptadores plugáveis por tenant; provedores desta fase são
  // SIMULADOS/sandbox (simulated/static/escpos) — nada chama PSP,
  // adquirente ou SEFAZ. Segredo nunca em claro: só secretRef.
  const MANAGER_STAFF: Role[] = ["owner", "manager"];

  async function requireIntegration(
    tenantId: string, type: IntegrationType,
  ): Promise<TenantIntegration> {
    const integration = await store.getIntegration(tenantId, type);
    if (!integration || !integration.enabled)
      throw conflict(
        `Integração ${type} não configurada ou desativada; configure ` +
        `em PUT /tenants/:tenantId/integrations/${type}`,
        { integrationType: type });
    return integration;
  }
  function requireSimulatedProvider(
    integration: TenantIntegration, label: string,
  ) {
    if (!isSimulatedProvider(integration.provider))
      throw conflict(
        `Provedor ${label} "${integration.provider}" ainda não ` +
        "suportado nesta fase (sandbox: simulated/static/escpos)");
  }
  async function requireOrderInTenant(tenantId: string, orderId: string) {
    requireUuidId(orderId, "Comanda não encontrada");
    const view = await store.getOrder(tenantId, orderId);
    if (!view) throw notFound("Comanda não encontrada");
    return view;
  }
  const newTxid = () =>
    `oc${randomBytes(9).toString("hex")}`.slice(0, 20);

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/integrations", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const integrations = await store.listIntegrations(req.params.tenantId);
      return { integrations: integrations.map(publicIntegration) };
    },
  );

  app.put<{ Params: { tenantId: string; type: string } }>(
    "/tenants/:tenantId/integrations/:type", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      if (!INTEGRATION_TYPES.includes(req.params.type as IntegrationType))
        throw badRequest("Tipo de integração inválido");
      const type = req.params.type as IntegrationType;
      const body = upsertIntegrationSchema.parse(req.body ?? {});
      // Config validada por tipo (estrita: segredo colado = 400).
      const config = integrationConfigSchemas[type].parse(
        body.config ?? {}) as Record<string, unknown>;
      const integration = await store.upsertIntegration(
        req.params.tenantId, {
          type, provider: body.provider, enabled: body.enabled, config,
          secretRef: body.secretRef ?? null,
        });
      // Auditoria sem config/secretRef: só type/provider/enabled.
      await store.audit(req.params.tenantId, user.id, "integration.update",
        { type, provider: body.provider, enabled: body.enabled });
      return { integration: publicIntegration(integration) };
    },
  );

  // ---- Pix ----
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/pix/intents", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      const body = createPixIntentSchema.parse(req.body ?? {});
      const view = await requireOrderInTenant(
        req.params.tenantId, req.params.id);
      if (view.order.status !== "open")
        throw conflict("Comanda não está aberta");
      const integration = await requireIntegration(req.params.tenantId, "pix");
      requireSimulatedProvider(integration, "Pix");
      const config = integration.config as {
        pixKey?: string; merchantName?: string; merchantCity?: string;
        expiresInSeconds?: number;
      };
      const tenant = await store.getTenant(req.params.tenantId);
      const merchantName = config.merchantName ?? tenant?.name ?? "Loja";
      const merchantCity = config.merchantCity ?? "Cidade";
      const expiresInSeconds = body.expiresInSeconds ??
        config.expiresInSeconds ?? 900;
      const txid = newTxid();
      let charge: { externalId: string; payload: string; expiresAt: Date };
      if (integration.provider === "static") {
        if (!config.pixKey)
          throw conflict(
            "Integração Pix estática sem pixKey configurada; " +
            "informe config.pixKey em PUT .../integrations/pix");
        let payload: string;
        try {
          payload = buildStaticPixBrCode({
            pixKey: config.pixKey, merchantName, merchantCity,
            amountCents: body.amountCents, txid,
          });
        } catch {
          throw conflict(
            "Chave Pix longa demais para o QR Code; confira a chave " +
            "configurada na integração Pix");
        }
        charge = {
          externalId: txid,
          payload,
          expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
        };
      } else {
        charge = await new SimulatedPixProvider().createDynamicCharge({
          amountCents: body.amountCents, expiresInSeconds,
          merchantName, merchantCity, txid, orderId: req.params.id,
        });
      }
      const intent = await store.createPaymentIntent(req.params.tenantId, {
        orderId: req.params.id, method: "pix",
        amountCents: body.amountCents, provider: integration.provider,
        externalId: charge.externalId, txid, payload: charge.payload,
        expiresAt: charge.expiresAt,
      });
      if (!intent) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "payment.pix_intent_create",
        { orderId: req.params.id, intentId: intent.id,
          amountCents: body.amountCents, provider: integration.provider });
      events.emit("payment.updated", req.params.tenantId,
        { orderId: req.params.id, paymentIntentId: intent.id });
      return reply.status(201).send({ intent: publicPaymentIntent(intent) });
    },
  );

  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/pix/static", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const query = staticPixQuerySchema.parse(req.query);
      await requireOrderInTenant(req.params.tenantId, req.params.id);
      const integration = await requireIntegration(req.params.tenantId, "pix");
      const config = integration.config as {
        pixKey?: string; merchantName?: string; merchantCity?: string;
      };
      if (!config.pixKey)
        throw conflict(
          "Integração Pix sem pixKey configurada; informe " +
          "config.pixKey em PUT .../integrations/pix");
      const tenant = await store.getTenant(req.params.tenantId);
      let brCode: string;
      try {
        brCode = buildStaticPixBrCode({
          pixKey: config.pixKey,
          merchantName: config.merchantName ?? tenant?.name ?? "Loja",
          merchantCity: config.merchantCity ?? "Cidade",
          amountCents: query.amountCents, txid: newTxid(),
        });
      } catch {
        throw conflict(
          "Chave Pix longa demais para o QR Code; confira a chave " +
          "configurada na integração Pix");
      }
      return { brCode, amountCents: query.amountCents ?? null };
    },
  );

  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/payment-intents", async (req) => {
      await requireMembership(req, req.params.tenantId);
      await requireOrderInTenant(req.params.tenantId, req.params.id);
      const intents = await store.listPaymentIntents(
        req.params.tenantId, req.params.id);
      return { intents: intents.map(publicPaymentIntent) };
    },
  );

  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/payment-intents/:id", async (req) => {
      await requireMembership(req, req.params.tenantId);
      requireUuidId(req.params.id, "Cobrança não encontrada");
      const intent = await store.getPaymentIntent(
        req.params.tenantId, req.params.id);
      if (!intent) throw notFound("Cobrança não encontrada");
      return { intent: publicPaymentIntent(intent) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/payment-intents/:id/cancel", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      requireUuidId(req.params.id, "Cobrança não encontrada");
      const intent = await store.cancelPaymentIntent(
        req.params.tenantId, req.params.id);
      if (!intent) throw notFound("Cobrança não encontrada");
      await store.audit(req.params.tenantId, user.id, "payment.intent_cancel",
        { orderId: intent.orderId, intentId: intent.id });
      events.emit("payment.updated", req.params.tenantId,
        { orderId: intent.orderId, paymentIntentId: intent.id });
      return { intent: publicPaymentIntent(intent) };
    },
  );

  // Sandbox: confirma como se o webhook tivesse chegado. Só provedor
  // simulado — em provedor real, quem confirma é o webhook assinado.
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/payment-intents/:id/simulate-pay", async (req) => {
      forbidSimulatedPaymentConfirmation();
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      requireUuidId(req.params.id, "Cobrança não encontrada");
      const existing = await store.getPaymentIntent(
        req.params.tenantId, req.params.id);
      if (!existing) throw notFound("Cobrança não encontrada");
      if (!isSimulatedProvider(existing.provider))
        throw conflict(
          "simulate-pay só existe para provedor simulado (sandbox)");
      const result = await store.confirmPaymentIntent(
        req.params.tenantId, req.params.id);
      if (!result) throw notFound("Cobrança não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "payment.simulate_pay",
        { orderId: result.intent.orderId, intentId: result.intent.id,
          duplicate: result.alreadyPaid });
      events.emit("payment.updated", req.params.tenantId,
        { orderId: result.intent.orderId,
          paymentIntentId: result.intent.id });
      events.emit("order.updated", req.params.tenantId,
        { orderId: result.intent.orderId });
      return {
        intent: publicPaymentIntent(result.intent),
        duplicate: result.alreadyPaid,
      };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/payment-intents/:id/refund", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cobrança não encontrada");
      const intent = await store.refundPaymentIntent(
        req.params.tenantId, req.params.id);
      if (!intent) throw notFound("Cobrança não encontrada");
      await store.audit(req.params.tenantId, user.id, "payment.refund",
        { orderId: intent.orderId, intentId: intent.id,
          amountCents: intent.amountCents });
      events.emit("payment.updated", req.params.tenantId,
        { orderId: intent.orderId, paymentIntentId: intent.id });
      events.emit("order.updated", req.params.tenantId,
        { orderId: intent.orderId });
      return { intent: publicPaymentIntent(intent) };
    },
  );

  // ---- TEF (simulado) ----
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/tef", async (req, reply) => {
      forbidSimulatedPaymentConfirmation();
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      const body = createTefSchema.parse(req.body ?? {});
      const view = await requireOrderInTenant(
        req.params.tenantId, req.params.id);
      if (view.order.status !== "open")
        throw conflict("Comanda não está aberta");
      const integration = await requireIntegration(req.params.tenantId, "tef");
      requireSimulatedProvider(integration, "TEF");
      const config = integration.config as {
        simulateOutcome?: "approved" | "declined"; terminalId?: string;
      };
      const externalId = `sim-tef-${randomBytes(9).toString("hex")}`;
      const created = await store.createPaymentIntent(req.params.tenantId, {
        orderId: req.params.id, method: "card",
        amountCents: body.amountCents, provider: integration.provider,
        externalId, txid: null, payload: null, expiresAt: null,
      });
      if (!created) throw notFound("Comanda não encontrada");
      const outcome = body.simulateOutcome ?? config.simulateOutcome ??
        "approved";
      const result = await new SimulatedTefProvider().start({
        amountCents: body.amountCents, externalId, outcome,
      });
      let intent: PaymentIntent;
      if (result.status === "approved") {
        const confirmed = await store.confirmPaymentIntent(
          req.params.tenantId, created.id,
          { nsu: result.nsu, authCode: result.authCode });
        intent = confirmed!.intent;
      } else {
        intent = (await store.failPaymentIntent(
          req.params.tenantId, created.id,
          result.failureReason ?? "Transação recusada (simulado)"))!;
      }
      await store.audit(req.params.tenantId, user.id,
        result.status === "approved"
          ? "payment.tef_approved" : "payment.tef_declined",
        { orderId: req.params.id, intentId: intent.id,
          amountCents: body.amountCents, nsu: intent.nsu,
          terminalId: config.terminalId ?? null });
      events.emit("payment.updated", req.params.tenantId,
        { orderId: req.params.id, paymentIntentId: intent.id });
      if (result.status === "approved")
        events.emit("order.updated", req.params.tenantId,
          { orderId: req.params.id });
      return reply.status(201).send({ intent: publicPaymentIntent(intent) });
    },
  );

  // ---- Webhook Pix (sem auth; HMAC do corpo cru) ----
  app.post<{ Params: { provider: string } }>(
    "/webhooks/pix/:provider", async (req) => {
      checkRate(`webhook-pix:${req.ip}`, 600, 60 * 1000);
      const provider = req.params.provider;
      const secret = webhookSecret(
        config.pixWebhookSecret, SANDBOX_WEBHOOK_SECRET,
        provider === "simulated");
      if (!secret)
        throw new ApiError(503, "webhook_not_configured",
          "Webhook Pix sem segredo configurado (PIX_WEBHOOK_SECRET)");
      const rawBody =
        (req as FastifyRequest & { rawBody?: string }).rawBody ??
        JSON.stringify(req.body ?? {});
      const signature = req.headers["x-signature"];
      if (!verifyWebhookSignature(
        secret, rawBody,
        Array.isArray(signature) ? signature[0] : signature))
        throw unauthorized("Assinatura inválida");
      const body = pixWebhookSchema.parse(req.body ?? {});
      const found = await store.findPaymentIntentByExternalId(
        provider, body.externalId);
      if (!found) throw notFound();
      if (body.amountCents !== undefined &&
          body.amountCents !== found.amountCents)
        throw badRequest("Valor do webhook diverge da cobrança", {
          expectedCents: found.amountCents,
          receivedCents: body.amountCents,
        });
      // Expirada/cancelada/falha -> 409; já paga -> duplicate (idempotente).
      const result = await store.confirmPaymentIntent(
        found.tenantId, found.id);
      if (!result) throw notFound();
      await store.audit(found.tenantId, null, "payment.webhook_pix",
        { orderId: result.intent.orderId, intentId: result.intent.id,
          provider, duplicate: result.alreadyPaid });
      if (!result.alreadyPaid) {
        events.emit("payment.updated", found.tenantId,
          { orderId: result.intent.orderId,
            paymentIntentId: result.intent.id });
        events.emit("order.updated", found.tenantId,
          { orderId: result.intent.orderId });
      }
      return {
        ok: true, duplicate: result.alreadyPaid,
        intentId: result.intent.id, orderId: result.intent.orderId,
      };
    },
  );

  // ---- Fiscal (simulado) ----
  async function fiscalProviderName(tenantId: string) {
    const integration = await store.getIntegration(tenantId, "fiscal");
    return integration?.provider ?? null;
  }

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/fiscal", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, CASH_STAFF);
      const body = createFiscalSchema.parse(req.body ?? {});
      const view = await requireOrderInTenant(
        req.params.tenantId, req.params.id);
      if (view.order.status !== "closed")
        throw conflict("Documento fiscal exige comanda fechada");
      const integration = await requireIntegration(
        req.params.tenantId, "fiscal");
      requireSimulatedProvider(integration, "fiscal");
      const config = integration.config as FiscalConfigLike & {
        simulateOutcome?: "authorize" | "reject" | "offline";
      };
      const type = body.type ?? config.documentType ?? "nfce";
      const snapshot = buildFiscalSnapshot(
        view.order, view.items, config);
      const tenant = await store.getTenant(req.params.tenantId);
      const issued = await new SimulatedFiscalProvider(
        config.simulateOutcome ?? "authorize").issue({
          documentType: type, totalCents: view.order.totalCents,
          items: snapshot.items, cnpj: config.cnpj, uf: config.uf,
          regime: config.regime, environment: config.environment,
          seed: `${view.order.id}:${randomBytes(6).toString("hex")}`,
        });
      const danfeText = buildDanfeText({
        tenantName: tenant?.name, cnpj: config.cnpj, type,
        status: issued.status, accessKey: issued.accessKey,
        protocol: issued.protocol, reason: issued.reason,
        totalCents: view.order.totalCents, items: snapshot.items,
        issuedAt: issued.issuedAt, simulated: true,
      });
      const document = await store.createFiscalDocument(
        req.params.tenantId, {
          orderId: req.params.id, type, status: issued.status,
          accessKey: issued.accessKey, protocol: issued.protocol,
          xmlRef: issued.xmlRef, reason: issued.reason,
          totalCents: view.order.totalCents, items: snapshot.items,
          danfeText, issuedAt: issued.issuedAt,
        });
      if (!document) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id, "fiscal.issue",
        { orderId: req.params.id, documentId: document.id, type,
          status: document.status, totalCents: document.totalCents });
      events.emit("fiscal.updated", req.params.tenantId,
        { orderId: req.params.id, fiscalDocumentId: document.id });
      return reply.status(201).send({
        document: publicFiscalDocument(document, integration.provider),
      });
    },
  );

  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/fiscal", async (req) => {
      await requireMembership(req, req.params.tenantId);
      await requireOrderInTenant(req.params.tenantId, req.params.id);
      const documents = await store.listFiscalDocuments(
        req.params.tenantId, req.params.id);
      const provider = await fiscalProviderName(req.params.tenantId);
      return {
        documents: documents.map((d) => publicFiscalDocument(d, provider)),
      };
    },
  );

  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/fiscal-documents/:id", async (req) => {
      await requireMembership(req, req.params.tenantId);
      requireUuidId(req.params.id, "Documento fiscal não encontrado");
      const document = await store.getFiscalDocument(
        req.params.tenantId, req.params.id);
      if (!document) throw notFound("Documento fiscal não encontrado");
      const provider = await fiscalProviderName(req.params.tenantId);
      return { document: publicFiscalDocument(document, provider) };
    },
  );

  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/fiscal-documents/:id/danfe", async (req) => {
      await requireMembership(req, req.params.tenantId);
      requireUuidId(req.params.id, "Documento fiscal não encontrado");
      const document = await store.getFiscalDocument(
        req.params.tenantId, req.params.id);
      if (!document) throw notFound("Documento fiscal não encontrado");
      const tenant = await store.getTenant(req.params.tenantId);
      const integration = await store.getIntegration(
        req.params.tenantId, "fiscal");
      const config = (integration?.config ?? {}) as FiscalConfigLike;
      const danfeInput = {
        tenantName: tenant?.name, cnpj: config.cnpj, type: document.type,
        status: document.status, accessKey: document.accessKey,
        protocol: document.protocol, reason: document.reason,
        totalCents: document.totalCents, items: document.items,
        issuedAt: document.issuedAt,
        simulated: integration
          ? isSimulatedProvider(integration.provider) : true,
      };
      return {
        text: document.danfeText ?? buildDanfeText(danfeInput),
        html: buildDanfeHtml(danfeInput),
      };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/fiscal-documents/:id/cancel", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Documento fiscal não encontrado");
      const body = cancelFiscalSchema.parse(req.body ?? {});
      const document = await store.getFiscalDocument(
        req.params.tenantId, req.params.id);
      if (!document) throw notFound("Documento fiscal não encontrado");
      if (document.status !== "authorized" &&
          document.status !== "contingency")
        throw conflict(
          `Documento ${document.status} não pode ser cancelado`);
      const integration = await store.getIntegration(
        req.params.tenantId, "fiscal");
      const config = (integration?.config ?? {}) as FiscalConfigLike;
      const windowMinutes = config.cancelWindowMinutes ?? 30;
      const issuedAt = document.issuedAt ?? document.createdAt;
      if (windowMinutes === 0 ||
          Date.now() - issuedAt.getTime() > windowMinutes * 60_000)
        throw conflict(
          `Prazo de cancelamento (${windowMinutes} min) expirado`);
      const cancelled = await new SimulatedFiscalProvider().cancel({
        accessKey: document.accessKey, reason: body.reason ?? undefined,
      });
      const updated = await store.updateFiscalDocument(
        req.params.tenantId, req.params.id, {
          status: "cancelled", cancelledAt: new Date(),
          reason: body.reason ?? document.reason,
        });
      if (!updated) throw notFound("Documento fiscal não encontrado");
      await store.audit(req.params.tenantId, user.id, "fiscal.cancel",
        { orderId: document.orderId, documentId: document.id,
          cancelProtocol: cancelled.protocol });
      events.emit("fiscal.updated", req.params.tenantId,
        { orderId: document.orderId, fiscalDocumentId: document.id });
      return {
        document: publicFiscalDocument(
          updated, integration?.provider ?? null),
      };
    },
  );

  // ---- Impressão (ESC/POS; entrega é do agente local) ----
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/print", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = createPrintSchema.parse(req.body ?? {});
      const view = await requireOrderInTenant(
        req.params.tenantId, req.params.id);
      const integration = await store.getIntegration(
        req.params.tenantId, "printer");
      const config = (integration?.enabled ? integration.config : {}) as {
        stations?: Partial<Record<PrintJobKind, {
          name?: string; address?: string; width?: PrintWidth;
        }>>;
      };
      const station = config.stations?.[body.kind];
      const width: PrintWidth = station?.width ?? 42;
      const destination = (station?.name && station?.address
        ? `${station.name} (${station.address})`
        : station?.name ?? station?.address ??
          "Impressora simulada (sandbox)").slice(0, 200);
      const tenant = await store.getTenant(req.params.tenantId);
      const activeItems = view.items.filter((i) => i.status !== "cancelled");
      const orderLike = {
        id: view.order.id, tableLabel: view.tableLabel,
        customerName: view.order.customerName, type: view.order.type,
      };
      let contentText: string;
      let title: string;
      if (body.kind === "bill") {
        const closed = view.order.status === "closed";
        const paidCents = view.payments
          .filter((p) => p.reversedAt === null)
          .reduce((sum, p) => sum + p.amountCents, 0);
        contentText = formatBillText({
          order: orderLike, items: activeItems,
          subtotalCents: closed
            ? view.order.subtotalCents : view.itemsSubtotalCents,
          discountCents: view.order.discountCents,
          serviceFeeCents: view.order.serviceFeeCents,
          totalCents: closed
            ? view.order.totalCents
            : Math.max(0, view.itemsSubtotalCents -
                view.order.discountCents),
          paidCents, width, tenantName: tenant?.name,
        });
        title = tenant?.name ?? "Olho Certo";
      } else {
        contentText = formatStationTicketText({
          kind: body.kind, order: orderLike,
          items: activeItems.filter((i) => i.station === body.kind),
          width, tenantName: tenant?.name,
        });
        title = tenant?.name ?? "Olho Certo";
      }
      const contentBase64 = buildEscPosReceipt({
        title, lines: contentText.split("\n"), width,
      }).toString("base64");
      const job = await store.createPrintJob(req.params.tenantId, {
        orderId: req.params.id, kind: body.kind, destination,
        contentText, contentBase64,
      });
      if (!job) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id, "print.create",
        { orderId: req.params.id, jobId: job.id, kind: body.kind,
          destination });
      events.emit("print.updated", req.params.tenantId,
        { orderId: req.params.id, printJobId: job.id });
      return reply.status(201).send({ job: publicPrintJob(job) });
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/print-jobs", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const query = listPrintJobsQuerySchema.parse(req.query);
      const jobs = await store.listPrintJobs(
        req.params.tenantId, { status: query.status });
      return { jobs: jobs.map(publicPrintJob) };
    },
  );

  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/print-jobs/:id", async (req) => {
      const { user } = await requireMembership(req, req.params.tenantId);
      requireUuidId(req.params.id, "Job de impressão não encontrado");
      const body = patchPrintJobSchema.parse(req.body ?? {});
      const job = await store.updatePrintJobStatus(
        req.params.tenantId, req.params.id, body.status);
      if (!job) throw notFound("Job de impressão não encontrado");
      await store.audit(req.params.tenantId, user.id, "print.update",
        { jobId: job.id, status: body.status });
      events.emit("print.updated", req.params.tenantId,
        { orderId: job.orderId ?? undefined, printJobId: job.id });
      return { job: publicPrintJob(job) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/print-jobs/:id/reprint", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Job de impressão não encontrado");
      const source = await store.getPrintJob(
        req.params.tenantId, req.params.id);
      if (!source) throw notFound("Job de impressão não encontrado");
      const job = await store.createPrintJob(req.params.tenantId, {
        orderId: source.orderId, kind: source.kind,
        destination: source.destination, contentText: source.contentText,
        contentBase64: source.contentBase64,
      });
      if (!job) throw notFound("Job de impressão não encontrado");
      await store.audit(req.params.tenantId, user.id, "print.reprint",
        { jobId: job.id, sourceJobId: source.id, kind: job.kind });
      events.emit("print.updated", req.params.tenantId,
        { orderId: job.orderId ?? undefined, printJobId: job.id });
      return reply.status(201).send({ job: publicPrintJob(job) });
    },
  );

  // ---- Dashboard (fase 5) ----
  // owner/manager: qualquer range. cashier: só 'hoje' (visão do dia
  // p/ conferir o caixa). waiter/kitchen: 403. Não-membro: 404;
  // tenant suspenso: 403 TENANT_SUSPENDED (requireMembership).
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/dashboard", async (req) => {
      const { membership } = await requireMembership(
        req, req.params.tenantId);
      const query = dashboardQuerySchema.parse(req.query);
      const range = query.range ?? "hoje";
      const tz = query.tz ?? "America/Sao_Paulo";
      if (membership.role === "waiter" || membership.role === "kitchen")
        throw forbidden("Seu papel não permite ver o dashboard");
      if (membership.role === "cashier" && range !== "hoje")
        throw forbidden(
          "Caixa só pode ver o dashboard de hoje (range=hoje)");
      return store.getDashboard(
        req.params.tenantId, range, tz, new Date());
    },
  );

  // ---- Convites de membro por link (fase 5) ----
  // owner/manager convida; só owner convida/revoga convite de owner.
  // Token em claro só na resposta da criação (hash no banco, 7 dias);
  // quem convida compartilha o link. Novo convite p/ o mesmo e-mail
  // revoga o pendente anterior. E-mail de quem já é membro: 409.
  const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/invites", async (req, reply) => {
      const { user, membership } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = createInviteSchema.parse(req.body);
      if (body.role === "owner" && membership.role !== "owner")
        throw forbidden("Só owner pode convidar um owner");
      const existing = await store.findUserByEmail(body.email);
      if (existing &&
          await store.getMembership(req.params.tenantId, existing.id))
        throw conflict("Esta pessoa já é membro deste estabelecimento");
      await enforcePlanLimit(user, req.params.tenantId, "users");
      const token = newOpaqueToken(32);
      const invite = await store.createMemberInvite(req.params.tenantId, {
        email: body.email, role: body.role,
        tokenHash: hashOpaqueToken(token),
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        createdBy: user.id,
      });
      await store.audit(req.params.tenantId, user.id, "member.invite_create",
        { inviteId: invite.id, email: invite.email, role: invite.role });
      return reply.status(201).send({ invite: publicInvite(invite), token });
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/invites", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const invites = await store.listPendingMemberInvites(
        req.params.tenantId);
      return { invites: invites.map(publicInvite) };
    },
  );

  app.delete<{ Params: { tenantId: string; inviteId: string } }>(
    "/tenants/:tenantId/invites/:inviteId", async (req, reply) => {
      const { user, membership } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.inviteId, "Convite não encontrado");
      const invite = await store.getMemberInvite(
        req.params.tenantId, req.params.inviteId);
      if (!invite) throw notFound("Convite não encontrado");
      if (invite.role === "owner" && membership.role !== "owner")
        throw forbidden("Só owner pode revogar convite de owner");
      const revoked = await store.revokeMemberInvite(
        req.params.tenantId, req.params.inviteId);
      if (!revoked) throw notFound("Convite não encontrado");
      await store.audit(req.params.tenantId, user.id, "member.invite_revoke",
        { inviteId: invite.id, email: invite.email, role: invite.role });
      return reply.status(204).send();
    },
  );

  // Público: validar o link antes do aceite. Inválido, expirado,
  // revogado ou já usado = 404 genérico (não vaza o motivo).
  // Rate-limit por IP+token, mesmo padrão do QR público.
  async function resolveInvite(token: string) {
    if (token.length < 10 || token.length > 200) throw notFound();
    const found = await store.findMemberInviteByTokenHash(
      hashOpaqueToken(token));
    if (!found) throw notFound();
    const { invite, tenant } = found;
    if (invite.usedAt || invite.revokedAt ||
        invite.expiresAt.getTime() <= Date.now() ||
        tenant.status === "suspended")
      throw notFound();
    return { invite, tenant };
  }

  app.get<{ Params: { token: string } }>(
    "/public/invites/:token", async (req) => {
      checkPublicRate(req, req.params.token);
      const { invite, tenant } = await resolveInvite(req.params.token);
      return {
        tenantName: tenant.name, email: invite.email, role: invite.role,
        expiresAt: invite.expiresAt.toISOString(),
      };
    },
  );

  app.post<{ Params: { token: string } }>(
    "/public/invites/:token/accept", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const user = await requireUser(req);
      const { invite, tenant } = await resolveInvite(req.params.token);
      if (user.email.toLowerCase() !== invite.email.toLowerCase())
        throw forbidden(
          "Este convite é para outro e-mail; entre com a conta convidada");
      await enforcePlanLimit(user, tenant.id, "users");
      // 409 se já membro (store); null = convite deixou de valer.
      const accepted = await store.acceptMemberInvite(invite.id, user.id);
      if (!accepted) throw notFound();
      await store.audit(tenant.id, user.id, "member.invite_accept",
        { inviteId: invite.id, role: invite.role });
      return reply.status(201).send({
        ok: true,
        tenant: publicTenant(tenant, accepted.membership.role),
        role: accepted.membership.role,
      });
    },
  );

  // ---- Admin da plataforma / painel do vendedor (fase 5 + 0010) ----
  // Só platform_role='admin' (bootstrap PLATFORM_ADMIN_EMAILS);
  // qualquer outro autenticado — inclusive owner de tenant — recebe
  // 404. Cobrança é SIMULADA (adaptador sandbox em src/billing.ts):
  // toda fatura/resposta carrega simulated=true.
  app.get("/admin/overview", async (req) => {
    await requirePlatformAdmin(req);
    return store.adminOverview(nowFn());
  });

  /** Métricas do vendedor: MRR, receita do mês, trials, churn etc. */
  app.get("/admin/platform/overview", async (req) => {
    await requirePlatformAdmin(req);
    const [metrics, overview] = await Promise.all([
      computePlatformMetrics(store, nowFn()),
      store.adminOverview(nowFn()),
    ]);
    return { ...metrics, overview, simulated: true };
  });

  /** Roda a régua de cobrança agora (a varredura periódica também). */
  app.post("/admin/billing/evaluate", async (req) => {
    const admin = await requirePlatformAdmin(req);
    const result = await evaluateBillingBound();
    await store.addPlatformAudit(
      admin.id, "billing.evaluate_manual", null, { ...result });
    return { ok: true, ...result, simulated: true };
  });

  /** Poda de retenção LGPD agora (a varredura diária também roda). */
  app.post("/admin/retention/run", async (req) => {
    const admin = await requirePlatformAdmin(req);
    const result = await runRetentionPrune();
    await store.addPlatformAudit(
      admin.id, "retention.prune_manual", null, { ...result });
    return { ok: true, pruned: result };
  });

  // ---- 2FA TOTP do próprio admin (painel master) ----
  // Setup exige a senha de novo; ativar exige um código válido do
  // app autenticador; desativar/regenerar exige senha + código.
  // Ativar/desativar revoga os refresh tokens: o próximo login já
  // passa (ou deixa de passar) pelo segundo fator, provando o fluxo.
  const totpPasswordSchema = z.object({
    password: z.string().min(1).max(200),
  });
  const totpCodeSchema = z.object({
    code: z.string().trim().min(6).max(40),
  });
  const totpPasswordCodeSchema = totpPasswordSchema.extend({
    code: z.string().trim().min(6).max(40),
  });

  app.get("/admin/totp", async (req) => {
    const admin = await requirePlatformAdmin(req);
    const totp = await store.getUserTotp(admin.id);
    return {
      enabled: Boolean(totp?.enabledAt),
      enabledAt: totp?.enabledAt?.toISOString() ?? null,
      recoveryCodesRemaining: totp?.enabledAt
        ? await store.countRecoveryCodes(admin.id) : 0,
    };
  });

  app.post("/admin/totp/setup", async (req) => {
    const admin = await requirePlatformAdmin(req);
    const body = totpPasswordSchema.parse(req.body ?? {});
    checkRate(`totp-setup:${req.ip}:${admin.id}`, 10, 15 * 60 * 1000);
    if (!await passwordMatches(admin.id, body.password))
      throw unauthorized("Senha inválida");
    const existing = await store.getUserTotp(admin.id);
    if (existing?.enabledAt)
      throw conflict(
        "O 2FA já está ativo; desative (senha + código) antes de " +
        "configurar um novo autenticador");
    const secret = newTotpSecret();
    await store.savePendingTotp(
      admin.id, encryptTotpSecret(secret, totpKeyMaterial));
    await store.audit(null, admin.id, "auth.totp_setup_started");
    // O segredo em claro só aparece NESTA resposta (QR/manual);
    // no banco fica cifrado e ele só vale após a confirmação.
    return {
      secret, otpauthUri: totpUri(secret, admin.email),
      issuer: "Olho Certo", account: admin.email,
    };
  });

  app.post("/admin/totp/confirm", async (req) => {
    const admin = await requirePlatformAdmin(req);
    const body = totpCodeSchema.parse(req.body ?? {});
    checkRate(`totp-confirm:${req.ip}:${admin.id}`, 10, 15 * 60 * 1000);
    const totp = await store.getUserTotp(admin.id);
    if (!totp || totp.enabledAt)
      throw conflict("Nenhuma configuração de 2FA pendente");
    const secret = decryptTotpSecret(
      totp.secretEncrypted, totpKeyMaterial);
    const step = secret
      ? verifyTotpCode(secret, body.code, nowFn().getTime()) : null;
    if (step === null) throw unauthorized("Código inválido");
    const recoveryCodes = Array.from(
      { length: 8 }, () => newRecoveryCode());
    // step - 1: o código da confirmação ainda vale UMA vez no
    // login imediato (ativar revoga as sessões); depois disso o
    // anti-replay barra reuso normalmente.
    const enabled = await store.enableTotp(
      admin.id, step - 1, recoveryCodes.map(hashRecoveryCode));
    if (!enabled) throw conflict("Nenhuma configuração de 2FA pendente");
    await store.revokeAllRefreshTokens(admin.id);
    await store.audit(null, admin.id, "auth.totp_enabled");
    await store.addPlatformAudit(admin.id, "totp.enabled", null, {});
    // Códigos de recuperação em claro só nesta resposta, uma vez.
    return { enabled: true, recoveryCodes };
  });

  app.post("/admin/totp/disable", async (req) => {
    const admin = await requirePlatformAdmin(req);
    const body = totpPasswordCodeSchema.parse(req.body ?? {});
    checkRate(`totp-disable:${req.ip}:${admin.id}`, 10, 15 * 60 * 1000);
    const totp = await store.getUserTotp(admin.id);
    if (!totp?.enabledAt) throw conflict("O 2FA não está ativo");
    if (!await passwordMatches(admin.id, body.password))
      throw unauthorized("Senha inválida");
    if (!await verifySecondFactor(admin.id, body.code))
      throw unauthorized("Código inválido ou já usado");
    await store.deleteUserTotp(admin.id);
    await store.revokeAllRefreshTokens(admin.id);
    await store.audit(null, admin.id, "auth.totp_disabled");
    await store.addPlatformAudit(admin.id, "totp.disabled", null, {});
    return { enabled: false };
  });

  app.post("/admin/totp/recovery-codes", async (req) => {
    const admin = await requirePlatformAdmin(req);
    const body = totpPasswordCodeSchema.parse(req.body ?? {});
    checkRate(`totp-recovery:${req.ip}:${admin.id}`, 10, 15 * 60 * 1000);
    const totp = await store.getUserTotp(admin.id);
    if (!totp?.enabledAt) throw conflict("O 2FA não está ativo");
    if (!await passwordMatches(admin.id, body.password))
      throw unauthorized("Senha inválida");
    if (!await verifySecondFactor(admin.id, body.code))
      throw unauthorized("Código inválido ou já usado");
    const recoveryCodes = Array.from(
      { length: 8 }, () => newRecoveryCode());
    await store.replaceRecoveryCodes(
      admin.id, recoveryCodes.map(hashRecoveryCode));
    await store.audit(null, admin.id, "auth.totp_recovery_regenerated");
    return { recoveryCodes };
  });

  // ---- Planos ----
  app.get("/admin/plans", async (req) => {
    await requirePlatformAdmin(req);
    const plans = await store.listPlans();
    return { plans: plans.map(publicPlan) };
  });

  app.post("/admin/plans", async (req, reply) => {
    const admin = await requirePlatformAdmin(req);
    const body = createPlanSchema.parse(req.body ?? {});
    const plan = await store.createPlan({
      name: body.name, slug: body.slug, priceCents: body.priceCents,
      limits: {
        tables: body.limits?.tables ?? null,
        users: body.limits?.users ?? null,
        tenantsPerOwner: body.limits?.tenantsPerOwner ?? null,
        cameras: body.limits?.cameras ?? null,
      },
      features: {
        delivery: body.features?.delivery ?? false,
        cameras: body.features?.cameras ?? false,
        estoque: body.features?.estoque ?? false,
        financeiro: body.features?.financeiro ?? false,
        qr: body.features?.qr ?? true,
      },
      graceDays: body.graceDays ?? 7,
      active: body.active ?? true,
    });
    await store.addPlatformAudit(admin.id, "platform.plan_create", null, {
      planId: plan.id, slug: plan.slug, priceCents: plan.priceCents,
    });
    return reply.status(201).send({ plan: publicPlan(plan) });
  });

  app.patch<{ Params: { id: string } }>(
    "/admin/plans/:id", async (req) => {
      const admin = await requirePlatformAdmin(req);
      requireUuidId(req.params.id, "Plano não encontrado");
      const body = patchPlanSchema.parse(req.body ?? {});
      const before = await store.getPlanById(req.params.id);
      if (!before) throw notFound("Plano não encontrado");
      const plan = await store.updatePlan(req.params.id, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.priceCents !== undefined
          ? { priceCents: body.priceCents } : {}),
        ...(body.limits !== undefined
          ? { limits: { ...before.limits, ...body.limits } } : {}),
        ...(body.features !== undefined
          ? { features: { ...before.features, ...body.features } } : {}),
        ...(body.graceDays !== undefined
          ? { graceDays: body.graceDays } : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
      });
      if (!plan) throw notFound("Plano não encontrado");
      await store.addPlatformAudit(admin.id, "platform.plan_update", null, {
        planId: plan.id, slug: plan.slug, fields: Object.keys(body),
        priceCents: plan.priceCents,
      });
      return { plan: publicPlan(plan) };
    },
  );

  // ---- Clientes ----
  app.get("/admin/tenants", async (req) => {
    await requirePlatformAdmin(req);
    const query = adminTenantsQuerySchema.parse(req.query);
    // Plano inexistente = 400 (não vaza como lista vazia silenciosa).
    if (query.plan && !(await store.getPlanBySlug(query.plan)))
      throw badRequest(`Plano desconhecido: ${query.plan}`);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const { items, total } = await store.listAdminTenants({
      search: query.search || undefined,
      status: query.status, plan: query.plan,
      subscriptionStatus: query.subscriptionStatus, page, pageSize,
    }, nowFn());
    return { items, total, page, pageSize };
  });

  /** Ficha do cliente: assinatura, plano, faturas, uso x limites, notas. */
  async function adminTenantDetail(tenantId: string) {
    const detail = await store.getAdminTenant(tenantId, nowFn());
    if (!detail) return null;
    const [current, invoices, usage, notes] = await Promise.all([
      store.ensureTenantSubscription(tenantId, nowFn()),
      store.listInvoices(tenantId),
      store.tenantUsage(tenantId),
      store.listTenantNotes(tenantId),
    ]);
    return {
      ...detail,
      subscription: current
        ? publicSubscription(current.subscription) : null,
      planDetail: current ? publicPlan(current.plan) : null,
      invoices: invoices.map(publicInvoice),
      usage: {
        ...usage,
        limits: current?.plan.limits ?? null,
      },
      notes: notes.map(publicTenantNote),
    };
  }

  app.get<{ Params: { id: string } }>("/admin/tenants/:id", async (req) => {
    await requirePlatformAdmin(req);
    if (!uuidSchema.safeParse(req.params.id).success) throw notFound();
    const tenant = await adminTenantDetail(req.params.id);
    if (!tenant) throw notFound();
    return { tenant };
  });

  app.patch<{ Params: { id: string } }>(
    "/admin/tenants/:id", async (req) => {
      const admin = await requirePlatformAdmin(req);
      if (!uuidSchema.safeParse(req.params.id).success) throw notFound();
      const body = patchAdminTenantSchema.parse(req.body ?? {});
      const beforeTenant = await store.getTenant(req.params.id);
      if (!beforeTenant) throw notFound();
      // Snapshot dos valores: o store pode devolver referência viva.
      const before = {
        status: beforeTenant.status, plan: beforeTenant.plan,
        trialEndsAt: beforeTenant.trialEndsAt,
      };
      let plan: Plan | null = null;
      if (body.plan !== undefined) {
        plan = await store.getPlanBySlug(body.plan);
        if (!plan) throw badRequest(`Plano desconhecido: ${body.plan}`);
      }
      const patch: AdminTenantPatch = {
        status: body.status, plan: body.plan,
        trialEndsAt: body.trialEndsAt,
      };
      const updated = await store.updateTenantAdmin(req.params.id, patch);
      if (!updated) throw notFound();
      // Sincroniza a assinatura com o PATCH legado: trocar plano
      // assina o plano; mexer no trial ajusta a assinatura;
      // suspender/reativar espelha o status comercial.
      const now = nowFn();
      if (plan && plan.slug !== before.plan) {
        await assignPlan(store, updated, plan, {
          now, trialEndsAt: body.trialEndsAt ?? undefined,
        });
      } else if (body.trialEndsAt !== undefined) {
        const current = await store.ensureTenantSubscription(
          req.params.id, now);
        if (current)
          await store.updateSubscription(current.subscription.id, {
            trialEndsAt: body.trialEndsAt,
          });
      }
      if (body.status !== undefined && body.status !== before.status) {
        const current = await store.ensureTenantSubscription(
          req.params.id, now);
        if (current && current.subscription.status !== "cancelada") {
          if (body.status === "suspended") {
            await store.updateSubscription(current.subscription.id, {
              status: "suspensa",
            });
          } else if (current.subscription.status === "suspensa") {
            await store.updateSubscription(current.subscription.id, {
              status: current.plan.slug === "trial" &&
                  current.subscription.trialEndsAt &&
                  current.subscription.trialEndsAt.getTime() > now.getTime()
                ? "trial" : "ativa",
            });
          }
        }
      }
      // Auditoria de cada mudança (campo, de, para) — legado + plataforma.
      const changes: Array<[string, unknown, unknown]> = [
        ["status", before.status, updated.status],
        ["plan", before.plan, updated.plan],
        ["trialEndsAt", iso(before.trialEndsAt), iso(updated.trialEndsAt)],
      ];
      for (const [field, from, to] of changes) {
        if (from !== to) {
          await store.audit(req.params.id, admin.id, "admin.tenant_update",
            { field, from, to });
          await store.addPlatformAudit(
            admin.id, "platform.tenant_update", req.params.id,
            { field, from, to });
        }
      }
      const detail = await adminTenantDetail(req.params.id);
      return { tenant: detail };
    },
  );

  /** Trocar/assinar plano (não gera fatura; cobrança é ação própria). */
  app.post<{ Params: { id: string } }>(
    "/admin/tenants/:id/subscription", async (req) => {
      const admin = await requirePlatformAdmin(req);
      if (!uuidSchema.safeParse(req.params.id).success) throw notFound();
      const body = assignSubscriptionSchema.parse(req.body ?? {});
      const tenant = await store.getTenant(req.params.id);
      if (!tenant) throw notFound();
      const plan = await store.getPlanBySlug(body.planSlug);
      if (!plan) throw badRequest(`Plano desconhecido: ${body.planSlug}`);
      if (!plan.active)
        throw conflict(`Plano ${plan.name} está inativo para novas assinaturas`);
      const before = await store.ensureTenantSubscription(
        tenant.id, nowFn());
      const { subscription } = await assignPlan(store, tenant, plan, {
        now: nowFn(),
        paymentMethod: body.paymentMethod ?? undefined,
        trialDays: body.trialDays,
      });
      await store.addPlatformAudit(
        admin.id, "platform.subscription_change", tenant.id, {
          fromPlan: before?.plan.slug ?? null, toPlan: plan.slug,
          subscriptionId: subscription.id, status: subscription.status,
        });
      return {
        subscription: publicSubscription(subscription),
        plan: publicPlan(plan),
        tenant: await adminTenantDetail(tenant.id),
      };
    },
  );

  /** Estender trial: soma dias, volta p/ trial e reativa se suspenso. */
  app.post<{ Params: { id: string } }>(
    "/admin/tenants/:id/extend-trial", async (req) => {
      const admin = await requirePlatformAdmin(req);
      if (!uuidSchema.safeParse(req.params.id).success) throw notFound();
      const body = extendTrialSchema.parse(req.body ?? {});
      const tenant = await store.getTenant(req.params.id);
      if (!tenant) throw notFound();
      const now = nowFn();
      const current = await store.ensureTenantSubscription(tenant.id, now);
      if (!current) throw notFound();
      const base = current.subscription.trialEndsAt &&
          current.subscription.trialEndsAt.getTime() > now.getTime()
        ? current.subscription.trialEndsAt : now;
      const trialEndsAt = addDays(base, body.days);
      const subscription = await store.updateSubscription(
        current.subscription.id, {
          status: "trial", trialEndsAt, cancelledAt: null,
        });
      await store.updateTenantAdmin(tenant.id, {
        status: "active", trialEndsAt,
      });
      await store.addPlatformAudit(
        admin.id, "platform.trial_extend", tenant.id, {
          days: body.days, trialEndsAt: trialEndsAt.toISOString(),
        });
      return {
        subscription: subscription
          ? publicSubscription(subscription) : null,
        tenant: await adminTenantDetail(tenant.id),
      };
    },
  );

  /** Cancelar assinatura: acesso até o fim do período (régua suspende). */
  app.post<{ Params: { id: string } }>(
    "/admin/tenants/:id/cancel-subscription", async (req) => {
      const admin = await requirePlatformAdmin(req);
      if (!uuidSchema.safeParse(req.params.id).success) throw notFound();
      const tenant = await store.getTenant(req.params.id);
      if (!tenant) throw notFound();
      const current = await store.ensureTenantSubscription(
        tenant.id, nowFn());
      if (!current) throw notFound();
      if (current.subscription.status === "cancelada")
        throw conflict("Assinatura já está cancelada");
      const subscription = await store.updateSubscription(
        current.subscription.id, {
          status: "cancelada", cancelledAt: nowFn(),
        });
      await store.addPlatformAudit(
        admin.id, "platform.subscription_cancel", tenant.id, {
          subscriptionId: current.subscription.id,
          plan: current.plan.slug,
        });
      return {
        subscription: subscription
          ? publicSubscription(subscription) : null,
        tenant: await adminTenantDetail(tenant.id),
      };
    },
  );

  /** Gerar cobrança manual (adaptador simulado, marcado como tal). */
  app.post<{ Params: { id: string } }>(
    "/admin/tenants/:id/invoices", async (req, reply) => {
      const admin = await requirePlatformAdmin(req);
      if (!uuidSchema.safeParse(req.params.id).success) throw notFound();
      const body = createInvoiceSchema.parse(req.body ?? {});
      const tenant = await store.getTenant(req.params.id);
      if (!tenant) throw notFound();
      const current = await store.ensureTenantSubscription(
        tenant.id, nowFn());
      if (!current) throw notFound();
      if (current.subscription.status === "cancelada")
        throw conflict(
          "Assinatura cancelada; troque o plano antes de cobrar");
      const amountCents = body.amountCents ?? current.plan.priceCents;
      if (amountCents <= 0)
        throw badRequest(
          "Informe amountCents: o plano atual não tem preço mensal");
      const method = body.method ??
        current.subscription.paymentMethod ?? "pix";
      const dueAt = body.dueAt ?? addDays(nowFn(), 3);
      const description = body.description ??
        `Assinatura Olho Certo — plano ${current.plan.name} (mensal)`;
      const charge = await billingProvider.createCharge({
        amountCents, method, description, dueAt,
      });
      const invoice = await store.createInvoice({
        tenantId: tenant.id, subscriptionId: current.subscription.id,
        amountCents, method, provider: charge.provider,
        externalId: charge.externalId, description,
        paymentInstructions: charge.paymentInstructions, dueAt,
      });
      await store.addPlatformAudit(
        admin.id, "billing.invoice_created_manual", tenant.id, {
          invoiceId: invoice.id, amountCents, method,
          dueAt: dueAt.toISOString(), simulated: true,
        });
      return reply.status(201).send({
        invoice: publicInvoice(invoice), simulated: true,
      });
    },
  );

  /** Marcar fatura como paga (baixa manual; reativa se suspenso). */
  app.post<{ Params: { id: string } }>(
    "/admin/invoices/:id/mark-paid", async (req) => {
      const admin = await requirePlatformAdmin(req);
      requireUuidId(req.params.id, "Fatura não encontrada");
      const body = markPaidSchema.parse(req.body ?? {});
      const invoice = await store.getInvoice(req.params.id);
      if (!invoice) throw notFound("Fatura não encontrada");
      const result = await payInvoice(store, invoice, {
        method: body.method, paidAt: nowFn(),
        actorId: admin.id, source: "manual",
      });
      return {
        invoice: publicInvoice(result.invoice),
        duplicate: result.duplicate, simulated: true,
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/admin/invoices/:id/cancel", async (req) => {
      const admin = await requirePlatformAdmin(req);
      requireUuidId(req.params.id, "Fatura não encontrada");
      const invoice = await store.getInvoice(req.params.id);
      if (!invoice) throw notFound("Fatura não encontrada");
      if (invoice.status === "paga")
        throw conflict("Fatura paga não pode ser cancelada");
      if (invoice.status === "cancelada")
        return { invoice: publicInvoice(invoice), duplicate: true };
      const updated = await store.updateInvoice(invoice.id, {
        status: "cancelada",
      });
      await store.addPlatformAudit(
        admin.id, "billing.invoice_cancelled", invoice.tenantId, {
          invoiceId: invoice.id, amountCents: invoice.amountCents,
        });
      return {
        invoice: publicInvoice(updated ?? invoice), duplicate: false,
      };
    },
  );

  // ---- Notas internas do cliente ----
  app.post<{ Params: { id: string } }>(
    "/admin/tenants/:id/notes", async (req, reply) => {
      const admin = await requirePlatformAdmin(req);
      if (!uuidSchema.safeParse(req.params.id).success) throw notFound();
      const body = createNoteSchema.parse(req.body ?? {});
      const tenant = await store.getTenant(req.params.id);
      if (!tenant) throw notFound();
      const note = await store.addTenantNote(tenant.id, admin.id, body.body);
      await store.addPlatformAudit(
        admin.id, "platform.tenant_note_create", tenant.id, {
          noteId: note.id,
        });
      return reply.status(201).send({ note: publicTenantNote(note) });
    },
  );

  app.delete<{ Params: { id: string; noteId: string } }>(
    "/admin/tenants/:id/notes/:noteId", async (req, reply) => {
      const admin = await requirePlatformAdmin(req);
      if (!uuidSchema.safeParse(req.params.id).success) throw notFound();
      requireUuidId(req.params.noteId, "Nota não encontrada");
      const deleted = await store.deleteTenantNote(
        req.params.id, req.params.noteId);
      if (!deleted) throw notFound("Nota não encontrada");
      await store.addPlatformAudit(
        admin.id, "platform.tenant_note_delete", req.params.id, {
          noteId: req.params.noteId,
        });
      return reply.status(204).send();
    },
  );

  // ---- Auditoria da plataforma ----
  app.get("/admin/audit", async (req) => {
    await requirePlatformAdmin(req);
    const query = adminAuditQuerySchema.parse(req.query);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const { items, total } = await store.listPlatformAudit({
      tenantId: query.tenantId, action: query.action, page, pageSize,
    });
    return { items: items.map(publicPlatformAudit), total, page, pageSize };
  });

  /**
   * "Ver como o cliente" SOMENTE-LEITURA: token curto (15 min),
   * preso a este tenant, escrita bloqueada no servidor, emissão
   * auditada. Nunca impersonação com escrita silenciosa.
   */
  app.post<{ Params: { id: string } }>(
    "/admin/tenants/:id/impersonate", async (req) => {
      const admin = await requirePlatformAdmin(req);
      if (!uuidSchema.safeParse(req.params.id).success) throw notFound();
      const tenant = await store.getTenant(req.params.id);
      if (!tenant) throw notFound();
      const expiresIn = 15 * 60;
      const token = signImpersonationToken(
        admin.id, tenant.id, config.jwtSecret, expiresIn);
      await store.addPlatformAudit(
        admin.id, "platform.impersonate_start", tenant.id, {
          readOnly: true, expiresInSeconds: expiresIn,
        });
      return {
        token, tokenType: "Bearer" as const, expiresIn,
        readOnly: true,
        tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
      };
    },
  );

  // ---- Webhook de cobrança da assinatura (HMAC, idempotente) ----
  // Sem BILLING_WEBHOOK_SECRET, só o provedor simulado aceita, com o
  // segredo sandbox documentado. Idempotência por evento (tabela
  // billing_webhook_events) e por fatura já paga.
  app.post<{ Params: { provider: string } }>(
    "/webhooks/billing/:provider", async (req) => {
      checkRate(`webhook-billing:${req.ip}`, 600, 60 * 1000);
      const provider = req.params.provider;
      const secret = webhookSecret(
        config.billingWebhookSecret, SANDBOX_BILLING_WEBHOOK_SECRET,
        provider === "simulated");
      if (!secret)
        throw new ApiError(503, "webhook_not_configured",
          "Webhook de cobrança sem segredo configurado " +
          "(BILLING_WEBHOOK_SECRET)");
      const rawBody =
        (req as FastifyRequest & { rawBody?: string }).rawBody ??
        JSON.stringify(req.body ?? {});
      const signature = req.headers["x-signature"];
      if (!verifyWebhookSignature(
        secret, rawBody,
        Array.isArray(signature) ? signature[0] : signature))
        throw unauthorized("Assinatura inválida");
      const body = billingWebhookSchema.parse(req.body ?? {});
      if (body.type !== "invoice.paid")
        throw badRequest(`Tipo de evento não suportado: ${body.type}`);
      const invoice = await store.findInvoiceByExternalId(
        provider, body.externalId);
      if (!invoice) throw notFound();
      if (body.amountCents !== undefined &&
          body.amountCents !== invoice.amountCents)
        throw badRequest("Valor do webhook diverge da fatura", {
          expectedCents: invoice.amountCents,
          receivedCents: body.amountCents,
        });
      if (invoice.status === "paga")
        return {
          ok: true, duplicate: true, invoiceId: invoice.id,
          simulated: provider === "simulated",
        };
      // Cancelada: 409 sem registrar o evento — registrar antes de
      // pagar envenenaria a idempotência (replay viraria "duplicate"
      // 200 com a fatura nunca paga).
      if (invoice.status === "cancelada")
        throw conflict("Fatura cancelada não pode ser paga");
      const result = await payInvoice(store, invoice, {
        method: body.method, paidAt: body.paidAt ?? nowFn(),
        actorId: null, source: "webhook",
      });
      await store.recordBillingWebhookEvent(
        provider, body.eventId, body.externalId);
      return {
        ok: true, duplicate: result.duplicate,
        invoiceId: result.invoice.id, tenantId: result.invoice.tenantId,
        simulated: provider === "simulated",
      };
    },
  );

  // ---- Recuperação de senha (fase 5) ----
  // forgot é sempre 200 {ok:true} (não revela se o e-mail existe).
  // Se existir, cria token (hash, 1h, só o mais novo vale) e "envia"
  // pelo EmailAdapter (log/dev fora de produção; em produção sem
  // provedor, só aviso sem link — ver src/email.ts).
  const RESET_TTL_MS = 3600 * 1000;

  app.post("/auth/forgot", async (req) => {
    const body = forgotPasswordSchema.parse(req.body);
    checkRate(`forgot:${req.ip}:${body.email}`, 10, 15 * 60 * 1000);
    checkRate(`forgot-email:${body.email}`, 10, 15 * 60 * 1000);
    checkRate(`forgot-ip:${req.ip}`, 30, 15 * 60 * 1000);
    const user = await store.findUserByEmail(body.email);
    if (user) {
      const token = newOpaqueToken(32);
      const expiresAt = new Date(Date.now() + RESET_TTL_MS);
      await store.createPasswordReset(
        user.id, hashOpaqueToken(token), expiresAt);
      await store.audit(null, user.id, "auth.password_reset_requested");
      await emailAdapter.sendPasswordReset({
        to: user.email, name: user.name, token, expiresAt,
      });
    }
    return { ok: true };
  });

  app.post("/auth/reset", async (req) => {
    const body = resetPasswordSchema.parse(req.body);
    checkRate(
      `reset:${req.ip}:${hashOpaqueToken(body.token)}`,
      10, 15 * 60 * 1000);
    checkRate(`reset-ip:${req.ip}`, 30, 15 * 60 * 1000);
    const invalid = () => new ApiError(400, "invalid_token",
      "Token inválido ou expirado; peça um novo link de recuperação");
    const reset = await store.findPasswordResetByTokenHash(
      hashOpaqueToken(body.token));
    if (!reset || reset.usedAt ||
        reset.expiresAt.getTime() <= Date.now())
      throw invalid();
    // Consome atômicamente: troca a senha e revoga TODOS os refresh
    // tokens. Access token já emitido vale até expirar (≤15 min).
    const consumed = await store.consumePasswordReset(
      reset.id, await hashPassword(body.newPassword));
    if (!consumed) throw invalid();
    await store.audit(null, reset.userId, "auth.password_reset");
    return { ok: true };
  });

  // ---- Câmeras, zonas, regras, alertas, edge, simulador (0008) ----
  // Leitura: qualquer membro. Escrita: owner/manager (ack/resolve de
  // alerta é operacional: qualquer membro). Não-membro: 404; tenant
  // suspenso: 403 TENANT_SUSPENDED (requireMembership). O edge local
  // autentica com x-edge-token (hash no banco, revogável) e só
  // publica eventos de ocupação/heartbeat — nunca vídeo. O motor de
  // alertas (src/alerts.ts) avalia por evento (hook onSend + rotas
  // /edge/*) e na varredura periódica (ALERT_SCAN_SECONDS).

  const RTSP_CREDENTIAL_MSG =
    "Não envie credencial de câmera na URL (user:pass@): a API não " +
    "guarda senha em texto claro. Informe rtspHost/rtspPath (ou a " +
    "rtspUrl sem credencial) e a referência do segredo em secretRef " +
    "(a senha fica no cofre local do edge)";

  function parseRtspUrl(raw: string): { rtspHost: string; rtspPath: string } {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw badRequest("rtspUrl inválida");
    }
    if (url.protocol !== "rtsp:" && url.protocol !== "rtsps:")
      throw badRequest("rtspUrl deve começar com rtsp:// ou rtsps://");
    if (url.username || url.password)
      throw badRequest(RTSP_CREDENTIAL_MSG);
    const rtspHost = url.hostname + (url.port ? `:${url.port}` : "");
    const rtspPath = (url.pathname || "/") + url.search;
    if (rtspHost.length > 255 || rtspPath.length > 500)
      throw badRequest(
        "rtspUrl longa demais; informe rtspHost e rtspPath separados");
    return {
      rtspHost: validateRtspHost(rtspHost),
      rtspPath: validateRtspPath(rtspPath),
    };
  }
  function validateRtspHost(host: string): string {
    if (host === "") return host;
    const invalid = () => badRequest(
      "rtspHost deve ser só host[:porta], sem credencial nem caminho; " +
      "use secretRef para a senha");
    // host[:porta] ou [ipv6][:porta]; câmera é LAN por desenho, mas
    // metadata de nuvem e 0.0.0.0 nunca são câmera.
    const match = host.match(
      /^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?)(?::(\d{1,5}))?$/);
    if (!match) throw invalid();
    const hostname = match[1]!.replace(/^\[|\]$/g, "").toLowerCase();
    if (hostname === "169.254.169.254" || hostname === "0.0.0.0" ||
        hostname === "::")
      throw invalid();
    if (match[2] !== undefined) {
      const port = Number(match[2]);
      if (port < 1 || port > 65_535) throw invalid();
    }
    return host;
  }
  function validateRtspPath(path: string): string {
    if (!path.startsWith("/") || /[\s\\]/.test(path) ||
        /[\u0000-\u001f\u007f]/.test(path))
      throw badRequest("rtspPath deve começar com / e não ter espaços");
    // Credencial disfarçada na query (?password=...) também não
    // pode ser gravada/devolvida: senha só via secretRef.
    const query = path.split("?")[1] ?? "";
    for (const pair of query.split("&")) {
      const key = decodeURIComponent(pair.split("=")[0] ?? "")
        .toLowerCase();
      if (["user", "username", "pass", "password", "pwd", "token",
           "secret", "auth"].includes(key))
        throw badRequest(RTSP_CREDENTIAL_MSG);
    }
    return path;
  }
  /** rtspUrl (sem credencial) vira host/path; campo explícito vence. */
  function resolveRtsp(body: {
    rtspUrl?: string; rtspHost?: string; rtspPath?: string;
  }): { rtspHost?: string; rtspPath?: string } {
    const parsed: { rtspHost?: string; rtspPath?: string } =
      body.rtspUrl ? parseRtspUrl(body.rtspUrl) : {};
    const rtspHost = body.rtspHost !== undefined
      ? validateRtspHost(body.rtspHost) : parsed.rtspHost;
    const rtspPath = body.rtspPath !== undefined
      ? validateRtspPath(body.rtspPath) : parsed.rtspPath;
    return {
      ...(rtspHost !== undefined ? { rtspHost } : {}),
      ...(rtspPath !== undefined ? { rtspPath } : {}),
    };
  }

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/cameras", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const cameras = await store.listCameras(req.params.tenantId);
      return { cameras: cameras.map(publicCamera) };
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/cameras", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = createCameraSchema.parse(req.body);
      await requireAreaInTenant(req.params.tenantId, body.areaId);
      await enforcePlanLimit(user, req.params.tenantId, "cameras");
      const rtsp = resolveRtsp(body);
      const camera = await store.createCamera(req.params.tenantId, {
        name: body.name,
        areaId: body.areaId ?? null,
        rtspHost: rtsp.rtspHost ?? "",
        rtspPath: rtsp.rtspPath ?? "/",
        secretRef: body.secretRef ?? null,
      });
      await store.audit(req.params.tenantId, user.id, "camera.create",
        { cameraId: camera.id, name: camera.name });
      return reply.status(201).send({ camera: publicCamera(camera) });
    },
  );

  app.patch<{ Params: { tenantId: string; cameraId: string } }>(
    "/tenants/:tenantId/cameras/:cameraId", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.cameraId, "Câmera não encontrada");
      const body = patchCameraSchema.parse(req.body);
      await requireAreaInTenant(req.params.tenantId, body.areaId);
      const patch: CameraPatch = {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.areaId !== undefined ? { areaId: body.areaId } : {}),
        ...resolveRtsp(body),
        ...(body.secretRef !== undefined
          ? { secretRef: body.secretRef } : {}),
      };
      const camera = await store.updateCamera(
        req.params.tenantId, req.params.cameraId, patch);
      if (!camera) throw notFound("Câmera não encontrada");
      await store.audit(req.params.tenantId, user.id, "camera.update",
        { cameraId: camera.id, fields: Object.keys(body) });
      events.emit("camera.updated", req.params.tenantId,
        { cameraId: camera.id });
      return { camera: publicCamera(camera) };
    },
  );

  app.delete<{ Params: { tenantId: string; cameraId: string } }>(
    "/tenants/:tenantId/cameras/:cameraId", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.cameraId, "Câmera não encontrada");
      const deleted = await store.deleteCamera(
        req.params.tenantId, req.params.cameraId);
      if (!deleted) throw notFound("Câmera não encontrada");
      await store.audit(req.params.tenantId, user.id, "camera.delete",
        { cameraId: req.params.cameraId });
      events.emit("camera.updated", req.params.tenantId,
        { cameraId: req.params.cameraId });
      return reply.status(204).send();
    },
  );

  async function requireCameraInTenant(tenantId: string, cameraId: string) {
    const camera = await store.getCamera(tenantId, cameraId);
    if (!camera) throw notFound("Câmera não encontrada");
    return camera;
  }

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/camera-zones", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const zones = await store.listCameraZones(req.params.tenantId);
      return { zones: zones.map(publicZone) };
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/camera-zones", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = createZoneSchema.parse(req.body);
      await requireCameraInTenant(req.params.tenantId, body.cameraId);
      await requireTableInTenant(req.params.tenantId, body.tableId);
      const zone = await store.createCameraZone(req.params.tenantId, body);
      await store.audit(req.params.tenantId, user.id, "camera_zone.create",
        { zoneId: zone.id, cameraId: zone.cameraId, tableId: zone.tableId });
      return reply.status(201).send({ zone: publicZone(zone) });
    },
  );

  app.patch<{ Params: { tenantId: string; zoneId: string } }>(
    "/tenants/:tenantId/camera-zones/:zoneId", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.zoneId, "Zona não encontrada");
      const body = patchZoneSchema.parse(req.body);
      if (body.cameraId !== undefined)
        await requireCameraInTenant(req.params.tenantId, body.cameraId);
      if (body.tableId !== undefined)
        await requireTableInTenant(req.params.tenantId, body.tableId);
      const zone = await store.updateCameraZone(
        req.params.tenantId, req.params.zoneId, body);
      if (!zone) throw notFound("Zona não encontrada");
      await store.audit(req.params.tenantId, user.id, "camera_zone.update",
        { zoneId: zone.id, fields: Object.keys(body) });
      return { zone: publicZone(zone) };
    },
  );

  app.delete<{ Params: { tenantId: string; zoneId: string } }>(
    "/tenants/:tenantId/camera-zones/:zoneId", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.zoneId, "Zona não encontrada");
      const deleted = await store.deleteCameraZone(
        req.params.tenantId, req.params.zoneId);
      if (!deleted) throw notFound("Zona não encontrada");
      await store.audit(req.params.tenantId, user.id, "camera_zone.delete",
        { zoneId: req.params.zoneId });
      return reply.status(204).send();
    },
  );

  // Regras: GET devolve a lista completa dos 8 tipos (defaults se não
  // configurado). Para salao_cheio, thresholdMinutes é o percentual
  // (1–100) de mesas com gente; em estoque_baixo não se aplica (o
  // limiar é o estoque mínimo do insumo) — ver src/alerts.ts.
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/alert-rules", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const stored = await store.listAlertRules(req.params.tenantId);
      return mergeAlertRules(stored);
    },
  );

  app.put<{ Params: TenantParams }>(
    "/tenants/:tenantId/alert-rules", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = putAlertRulesSchema.parse(req.body);
      const seen = new Set<string>();
      for (const rule of body.rules) {
        if (seen.has(rule.type))
          throw badRequest(`Regra duplicada no payload: ${rule.type}`);
        seen.add(rule.type);
        if (rule.type === "salao_cheio" &&
            rule.thresholdMinutes !== undefined &&
            (rule.thresholdMinutes < 1 || rule.thresholdMinutes > 100))
          throw badRequest(
            "Para salao_cheio, thresholdMinutes é o percentual de " +
            "mesas com gente (1–100)");
      }
      const current = mergeAlertRules(
        await store.listAlertRules(req.params.tenantId));
      const merged: AlertRuleSetting[] = body.rules.map((rule) => ({
        ...current.find((r) => r.type === rule.type)!,
        ...Object.fromEntries(
          Object.entries(rule).filter(([, v]) => v !== undefined)),
      }));
      const stored = await store.upsertAlertRules(
        req.params.tenantId, merged);
      await store.audit(req.params.tenantId, user.id, "alert_rules.update",
        { rules: merged });
      return mergeAlertRules(stored);
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/alerts", async (req) => {
      const { membership } = await requireMembership(
        req, req.params.tenantId);
      const query = listAlertsQuerySchema.parse(req.query);
      const statuses = query.status === undefined
        ? ["active", "acknowledged"] as const
        : query.status === "all"
          ? ["active", "acknowledged", "resolved"] as const
          : [query.status] as const;
      const alerts = await store.listAlerts(
        req.params.tenantId, [...statuses]);
      // Câmera + fila (0017): mesa_vaga aberto com gente aguardando
      // sugere chamar o próximo — sugestão p/ confirmação humana,
      // nunca automação. Só equipe do salão vê quem é o próximo
      // (cozinha recebe null, sem nome de cliente).
      let suggestion: {
        entryId: string; customerName: string; partySize: number;
        code: string; waitingCount: number;
      } | null = null;
      if (ORDER_STAFF.includes(membership.role) &&
          alerts.some((a) => a.type === "mesa_vaga" &&
            a.status !== "resolved")) {
        const [settings, entries] = await Promise.all([
          store.getReservationSettings(req.params.tenantId),
          store.listWaitlistEntries(
            req.params.tenantId, ACTIVE_WAITLIST_STATUSES),
        ]);
        const config = settings ??
          reservationSettingsDefaults(req.params.tenantId);
        const waiting = entries
          .filter((e) => e.status === "aguardando")
          .sort(byArrival);
        if (config.waitlistEnabled && waiting.length > 0) {
          const next = waiting[0]!;
          suggestion = {
            entryId: next.id, customerName: next.customerName,
            partySize: next.partySize, code: next.code,
            waitingCount: waiting.length,
          };
        }
      }
      return alerts.map((alert) => ({
        ...publicAlert(alert),
        waitlistSuggestion:
          alert.type === "mesa_vaga" && alert.status !== "resolved"
            ? suggestion : null,
      }));
    },
  );

  app.post<{ Params: { tenantId: string; alertId: string } }>(
    "/tenants/:tenantId/alerts/:alertId/ack", async (req) => {
      const { user } = await requireMembership(req, req.params.tenantId);
      requireUuidId(req.params.alertId, "Alerta não encontrado");
      const body = ackAlertSchema.parse(req.body ?? {});
      const existing = await store.getAlert(
        req.params.tenantId, req.params.alertId);
      if (!existing) throw notFound("Alerta não encontrado");
      if (existing.status === "resolved")
        throw conflict("Alerta já resolvido");
      const at = nowFn();
      const alert = await store.updateAlert(
        req.params.tenantId, req.params.alertId, {
          status: "acknowledged",
          acknowledgedBy: user.id,
          acknowledgedAt: at,
          silencedUntil: body.silenceMinutes !== undefined
            ? new Date(at.getTime() + body.silenceMinutes * 60_000)
            : null,
        }, at);
      if (!alert) throw notFound("Alerta não encontrado");
      await store.audit(req.params.tenantId, user.id, "alert.ack",
        { alertId: alert.id, type: alert.type,
          silenceMinutes: body.silenceMinutes ?? null });
      events.emit("alert.updated", req.params.tenantId, {
        alertId: alert.id,
        tableId: alert.tableId ?? undefined,
        cameraId: alert.cameraId ?? undefined,
        ingredientId: alert.ingredientId ?? undefined,
      });
      return { alert: publicAlert(alert) };
    },
  );

  app.post<{ Params: { tenantId: string; alertId: string } }>(
    "/tenants/:tenantId/alerts/:alertId/resolve", async (req) => {
      const { user } = await requireMembership(req, req.params.tenantId);
      requireUuidId(req.params.alertId, "Alerta não encontrado");
      const existing = await store.getAlert(
        req.params.tenantId, req.params.alertId);
      if (!existing) throw notFound("Alerta não encontrado");
      // Idempotente: resolver de novo devolve o alerta como está.
      if (existing.status === "resolved")
        return { alert: publicAlert(existing) };
      const at = nowFn();
      const alert = await store.updateAlert(
        req.params.tenantId, req.params.alertId, {
          status: "resolved", resolvedAt: at, silencedUntil: null,
        }, at);
      if (!alert) throw notFound("Alerta não encontrado");
      await store.audit(req.params.tenantId, user.id, "alert.resolve",
        { alertId: alert.id, type: alert.type });
      events.emit("alert.updated", req.params.tenantId, {
        alertId: alert.id,
        tableId: alert.tableId ?? undefined,
        cameraId: alert.cameraId ?? undefined,
        ingredientId: alert.ingredientId ?? undefined,
      });
      return { alert: publicAlert(alert) };
    },
  );

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/occupancy", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const latest = await store.listLatestOccupancy(req.params.tenantId);
      return latest.map(publicOccupancy);
    },
  );

  // Pareamento do edge: token em claro só nesta resposta (hash no
  // banco). Revogar invalida na hora.
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/edge-devices", async (req) => {
      await requireMembership(req, req.params.tenantId);
      const devices = await store.listEdgeDevices(req.params.tenantId);
      return { devices: devices.map(publicEdgeDevice) };
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/edge-devices", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = createEdgeDeviceSchema.parse(req.body);
      const token = `oc_edge_${newOpaqueToken(32)}`;
      const device = await store.createEdgeDevice(req.params.tenantId, {
        name: body.name, tokenHash: hashOpaqueToken(token),
      });
      await store.audit(req.params.tenantId, user.id, "edge_device.pair",
        { deviceId: device.id, name: device.name });
      return reply.status(201).send({
        device: publicEdgeDevice(device), token,
      });
    },
  );

  app.delete<{ Params: { tenantId: string; deviceId: string } }>(
    "/tenants/:tenantId/edge-devices/:deviceId", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      requireUuidId(req.params.deviceId, "Dispositivo não encontrado");
      const device = await store.revokeEdgeDevice(
        req.params.tenantId, req.params.deviceId, nowFn());
      if (!device) throw notFound("Dispositivo não encontrado");
      await store.audit(req.params.tenantId, user.id, "edge_device.revoke",
        { deviceId: device.id, name: device.name });
      return reply.status(204).send();
    },
  );

  // Simulador sandbox (owner/manager): injeta ocupação/status de
  // câmera marcados como simulated, p/ testar alertas sem hardware.
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/simulator/occupancy", async (req, reply) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = simulatorOccupancySchema.parse(req.body);
      const table = await store.getTable(req.params.tenantId, body.tableId);
      if (!table) throw notFound("Mesa não encontrada");
      const event = await store.createOccupancyEvent(req.params.tenantId, {
        tableId: body.tableId, zoneId: null, cameraId: null,
        people: body.people, confidence: body.confidence ?? 1,
        source: "simulated", at: nowFn(),
      });
      await store.audit(req.params.tenantId, user.id,
        "simulator.occupancy",
        { tableId: body.tableId, people: body.people });
      events.emit("occupancy.updated", req.params.tenantId,
        { tableId: body.tableId });
      return reply.status(201).send({ occupancy: publicOccupancy(event) });
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/simulator/camera", async (req) => {
      const { user } = await requireWriter(req, req.params.tenantId);
      const body = simulatorCameraSchema.parse(req.body);
      const camera = await store.setCameraStatus(
        req.params.tenantId, body.cameraId, body.status, nowFn());
      if (!camera) throw notFound("Câmera não encontrada");
      await store.audit(req.params.tenantId, user.id, "simulator.camera",
        { cameraId: body.cameraId, status: body.status });
      events.emit("camera.updated", req.params.tenantId,
        { cameraId: camera.id });
      return { camera: publicCamera(camera) };
    },
  );

  // ---- Ingestão do edge (x-edge-token) ----
  // Token inválido/revogado: 401 genérico. Tudo é validado contra o
  // tenant do token: zona/mesa/câmera de outro tenant = 404.
  async function requireEdgeDevice(req: FastifyRequest) {
    checkRate(`edge-ip:${req.ip}`, 1200, 60_000);
    const token = req.headers["x-edge-token"];
    if (typeof token !== "string" || token.length < 10 ||
        token.length > 200)
      throw unauthorized("Token de edge inválido");
    const hash = hashOpaqueToken(token);
    checkRate(`edge:${hash}`, 600, 60_000);
    const found = await store.findEdgeDeviceByTokenHash(hash);
    if (!found || found.device.revokedAt)
      throw unauthorized("Token de edge inválido");
    if (found.tenant.status === "suspended")
      throw new ApiError(403, "TENANT_SUSPENDED",
        "Estabelecimento suspenso; fale com o suporte da plataforma");
    // Câmeras fora do plano: edge não ingere (403 de upgrade).
    const current = await store.ensureTenantSubscription(
      found.tenant.id, nowFn());
    if (current) assertPlanFeature(current.plan, "cameras");
    return found;
  }

  app.post("/edge/heartbeat", async (req) => {
    const { device, tenant } = await requireEdgeDevice(req);
    const body = edgeHeartbeatSchema.parse(req.body ?? {});
    const at = nowFn();
    // Valida todas as câmeras antes de aplicar qualquer status.
    const cameras = [];
    for (const entry of body.cameras ?? []) {
      const camera = await store.getCamera(tenant.id, entry.cameraId);
      if (!camera) throw notFound("Câmera não encontrada");
      cameras.push({ camera, status: entry.status });
    }
    await store.touchEdgeDevice(device.id,
      { version: body.version ?? null, at });
    for (const { camera, status } of cameras) {
      await store.setCameraStatus(tenant.id, camera.id, status, at);
      if (camera.status !== status)
        events.emit("camera.updated", tenant.id, { cameraId: camera.id });
    }
    await evaluateAlertsQuiet(tenant.id);
    return {
      ok: true, deviceId: device.id, tenantId: tenant.id,
      serverTime: at.toISOString(),
    };
  });

  app.post("/edge/occupancy", async (req, reply) => {
    const { device, tenant } = await requireEdgeDevice(req);
    const body = edgeOccupancySchema.parse(req.body);
    if (!body.zoneId && !body.tableId)
      throw badRequest("Informe zoneId ou tableId");
    let tableId = body.tableId ?? null;
    let cameraId: string | null = null;
    if (body.zoneId) {
      const zone = await store.getCameraZone(tenant.id, body.zoneId);
      if (!zone) throw notFound("Zona não encontrada");
      if (tableId && tableId !== zone.tableId)
        throw badRequest("tableId não corresponde à zona informada");
      tableId = zone.tableId;
      cameraId = zone.cameraId;
    }
    const table = await store.getTable(tenant.id, tableId!);
    if (!table) throw notFound("Mesa não encontrada");
    const at = nowFn();
    const event = await store.createOccupancyEvent(tenant.id, {
      tableId: table.id, zoneId: body.zoneId ?? null, cameraId,
      people: body.people, confidence: body.confidence ?? 1,
      source: "edge", at,
    });
    await store.touchEdgeDevice(device.id, { at });
    events.emit("occupancy.updated", tenant.id, {
      tableId: table.id, zoneId: body.zoneId,
    });
    await evaluateAlertsQuiet(tenant.id);
    return reply.status(201).send({
      ok: true, occupancy: publicOccupancy(event),
    });
  });

  app.post("/edge/camera-status", async (req) => {
    const { device, tenant } = await requireEdgeDevice(req);
    const body = edgeCameraStatusSchema.parse(req.body);
    const at = nowFn();
    const camera = await store.setCameraStatus(
      tenant.id, body.cameraId, body.status, at);
    if (!camera) throw notFound("Câmera não encontrada");
    await store.touchEdgeDevice(device.id, { at });
    events.emit("camera.updated", tenant.id, { cameraId: camera.id });
    await evaluateAlertsQuiet(tenant.id);
    return { ok: true, camera: publicCamera(camera) };
  });


  // ---- Delivery, estoque/CMV e financeiro (migration 0009) ----
  // Canais externos são SIMULADOS: webhook HMAC (segredo sandbox sem
  // DELIVERY_WEBHOOK_SECRET) + simulador; nenhum iFood/99Food/
  // WhatsApp real conectado. Papéis: canais/estoque-escrita/
  // financeiro owner/manager; operação de delivery ORDER_STAFF
  // (kitchen só KDS); leitura de estoque sem waiter.
  const STOCK_READ: Role[] = ["owner", "manager", "cashier", "kitchen"];

  function requireValidPhone(raw: string): string {
    const phone = normalizePhone(raw);
    if (!/^[0-9]{8,15}$/.test(phone))
      throw badRequest("Telefone inválido (informe DDD + número)");
    return phone;
  }

  /**
   * Resolve itens vindos de canal: mapa externo da config ->
   * productId informado -> nome igual (case-insensitive) no catálogo
   * -> item avulso snapshot (productId null, praça kitchen, nome/preço
   * como vieram; documentado no README). Preço do canal vence o do
   * catálogo quando informado.
   */
  async function resolveChannelItems(
    tenantId: string, channel: DeliveryChannel,
    items: Array<{
      externalId?: string; productId?: string; name?: string;
      quantity: number; unitPriceCents?: number; note?: string | null;
    }>,
  ): Promise<OrderItemInput[]> {
    const products = await store.listProducts(tenantId, {});
    const inputs: OrderItemInput[] = [];
    for (const line of items) {
      const mappedId = line.externalId
        ? channel.config.productMap?.[line.externalId] : undefined;
      const product =
        products.find((p) => p.id === (mappedId ?? line.productId)) ??
        (line.name
          ? products.find((p) =>
              p.name.toLowerCase() === line.name!.trim().toLowerCase())
          : undefined);
      if (product) {
        inputs.push({
          productId: product.id, productName: product.name,
          unitPriceCents: line.unitPriceCents ?? product.priceCents,
          quantity: line.quantity, note: line.note ?? "",
          station: product.station, source: "delivery",
          ...(await resolveItemFiscal(tenantId, product)),
        });
      } else {
        if (!line.name)
          throw badRequest(
            "Item de canal sem mapeamento precisa de name e " +
            "unitPriceCents (item avulso)");
        inputs.push({
          productId: null, productName: line.name,
          unitPriceCents: line.unitPriceCents ?? 0,
          quantity: line.quantity, note: line.note ?? "",
          station: "kitchen", source: "delivery",
          ncm: null, cfop: null, csosn: null,
        });
      }
    }
    return inputs;
  }

  function withDeliveryFeeItem(
    items: OrderItemInput[], deliveryFeeCents: number,
  ): OrderItemInput[] {
    if (deliveryFeeCents <= 0) return items;
    return [...items, {
      productId: null, productName: "Taxa de entrega",
      unitPriceCents: deliveryFeeCents, quantity: 1, note: "",
      station: "none" as const, source: "delivery" as const,
      ncm: null, cfop: null, csosn: null,
    }];
  }

  function emitDelivery(tenantId: string, view: DeliveryOrderView) {
    events.emit("delivery.updated", tenantId, {
      deliveryOrderId: view.deliveryOrder.id,
      orderId: view.deliveryOrder.orderId,
    });
    events.emit("order.updated", tenantId, {
      orderId: view.deliveryOrder.orderId,
    });
  }

  // ---- Canais de delivery (owner/manager) ----
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/delivery/channels", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const channels = await store.listDeliveryChannels(
        req.params.tenantId);
      return { channels: channels.map(publicDeliveryChannel) };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/delivery/channels", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = createChannelSchema.parse(req.body);
      const channel = await store.createDeliveryChannel(
        req.params.tenantId, {
          type: body.type, enabled: body.enabled ?? true,
          config: body.config ?? {}, secretRef: body.secretRef ?? null,
        });
      await store.audit(req.params.tenantId, user.id,
        "delivery_channel.create",
        { channelId: channel.id, type: channel.type });
      return reply.status(201).send(
        { channel: publicDeliveryChannel(channel) });
    },
  );
  app.patch<{ Params: { tenantId: string; channelId: string } }>(
    "/tenants/:tenantId/delivery/channels/:channelId", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.channelId, "Canal não encontrado");
      const body = patchChannelSchema.parse(req.body);
      // config informada SUBSTITUI a config inteira (não mescla).
      const channel = await store.updateDeliveryChannel(
        req.params.tenantId, req.params.channelId, body);
      if (!channel) throw notFound("Canal não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "delivery_channel.update",
        { channelId: channel.id, type: channel.type,
          fields: Object.keys(body) });
      return { channel: publicDeliveryChannel(channel) };
    },
  );
  app.delete<{ Params: { tenantId: string; channelId: string } }>(
    "/tenants/:tenantId/delivery/channels/:channelId",
    async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.channelId, "Canal não encontrado");
      const deleted = await store.deleteDeliveryChannel(
        req.params.tenantId, req.params.channelId);
      if (!deleted) throw notFound("Canal não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "delivery_channel.delete", { channelId: req.params.channelId });
      return reply.status(204).send();
    },
  );

  // ---- Entregadores e clientes ----
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/delivery/couriers", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      const couriers = await store.listCouriers(req.params.tenantId);
      return { couriers: couriers.map(publicCourier) };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/delivery/couriers", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = createCourierSchema.parse(req.body);
      const courier = await store.createCourier(req.params.tenantId, {
        name: body.name,
        phone: body.phone ? requireValidPhone(body.phone) : null,
        active: body.active ?? true,
      });
      await store.audit(req.params.tenantId, user.id, "courier.create",
        { courierId: courier.id, name: courier.name });
      return reply.status(201).send({ courier: publicCourier(courier) });
    },
  );
  app.patch<{ Params: { tenantId: string; courierId: string } }>(
    "/tenants/:tenantId/delivery/couriers/:courierId", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.courierId, "Entregador não encontrado");
      const body = patchCourierSchema.parse(req.body);
      const courier = await store.updateCourier(
        req.params.tenantId, req.params.courierId, {
          ...body,
          ...(body.phone !== undefined
            ? { phone: body.phone ? requireValidPhone(body.phone) : null }
            : {}),
        });
      if (!courier) throw notFound("Entregador não encontrado");
      await store.audit(req.params.tenantId, user.id, "courier.update",
        { courierId: courier.id, fields: Object.keys(body) });
      return { courier: publicCourier(courier) };
    },
  );
  app.delete<{ Params: { tenantId: string; courierId: string } }>(
    "/tenants/:tenantId/delivery/couriers/:courierId",
    async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.courierId, "Entregador não encontrado");
      const deleted = await store.deleteCourier(
        req.params.tenantId, req.params.courierId);
      if (!deleted) throw notFound("Entregador não encontrado");
      await store.audit(req.params.tenantId, user.id, "courier.delete",
        { courierId: req.params.courierId });
      return reply.status(204).send();
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/customers", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      const query = listCustomersQuerySchema.parse(req.query);
      const customers = await store.listCustomers(
        req.params.tenantId, query.q);
      return { customers: customers.map(publicCustomer) };
    },
  );
  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/customers/:id", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Cliente não encontrado");
      const customer = await store.getCustomer(
        req.params.tenantId, req.params.id);
      if (!customer) throw notFound("Cliente não encontrado");
      return { customer: publicCustomer(customer) };
    },
  );

  // LGPD do cliente de delivery: exportar os dados dele e
  // anonimizar (direito de acesso/eliminação). Só dono/gerente,
  // PIN de terminal não abre (pinBlockedPath), tudo auditado sem
  // gravar nome/telefone na auditoria.
  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/customers/:id/export", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cliente não encontrado");
      const customer = await store.getCustomer(
        req.params.tenantId, req.params.id);
      if (!customer) throw notFound("Cliente não encontrado");
      const orders = await store.listDeliveryOrdersByCustomer(
        req.params.tenantId, req.params.id);
      await store.audit(req.params.tenantId, user.id,
        "customer.export", { customerId: customer.id });
      return {
        exportedAt: nowFn().toISOString(),
        customer: publicCustomer(customer),
        deliveryOrders: orders.map((d) => ({
          id: d.id, code: d.code, channelType: d.channelType,
          fulfillment: d.fulfillment, status: d.status,
          address: d.address, neighborhood: d.neighborhood,
          deliveryFeeCents: d.deliveryFeeCents, note: d.note,
          receivedAt: d.receivedAt.toISOString(),
          deliveredAt: iso(d.deliveredAt),
          cancelledAt: iso(d.cancelledAt),
        })),
      };
    },
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/customers/:id/anonymize", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cliente não encontrado");
      const customer = await store.anonymizeCustomer(
        req.params.tenantId, req.params.id);
      if (!customer) throw notFound("Cliente não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "customer.anonymize", { customerId: customer.id });
      return { customer: publicCustomer(customer) };
    },
  );

  // ---- Operação de pedidos de delivery ----
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/delivery-orders", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      const query = listDeliveryOrdersQuerySchema.parse(req.query);
      const statuses = query.status
        ? query.status.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined;
      if (statuses && statuses.some(
          (s) => !DELIVERY_STATUSES.includes(s as DeliveryStatus)))
        throw badRequest("status inválido para delivery-orders");
      const views = await store.listDeliveryOrders(
        req.params.tenantId, statuses as DeliveryStatus[] | undefined);
      return { deliveryOrders: views.map(publicDeliveryOrder) };
    },
  );
  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/delivery-orders/:id", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Pedido de delivery não encontrado");
      const view = await store.getDeliveryOrder(
        req.params.tenantId, req.params.id);
      if (!view) throw notFound("Pedido de delivery não encontrado");
      return { deliveryOrder: publicDeliveryOrder(view) };
    },
  );

  async function transitionDelivery(
    req: FastifyRequest, tenantId: string, id: string,
    to: DeliveryStatus, action: string,
    reasonInput?: ReasonInput | null,
  ) {
    const { user, membership } = await requireRoles(
      req, tenantId, ORDER_STAFF);
    requireUuidId(id, "Pedido de delivery não encontrado");
    // Cancelar/recusar pedido é cancelar a comanda: exige motivo
    // (0019) e grava o ajuste com autor. A transição inválida
    // continua 409: confere o estado antes de cobrar o motivo.
    let adjustment: AdjustmentInput | null = null;
    let reason: string | null = null;
    if (to === "cancelled") {
      const current = await store.getDeliveryOrder(tenantId, id);
      if (!current)
        throw notFound("Pedido de delivery não encontrado");
      const cancellable = ["received", "accepted", "preparing"]
        .includes(current.deliveryOrder.status);
      if (cancellable) {
        const parsed = requireReason(reasonInput ?? {},
          "Cancelar pedido exige motivo: escolha um da lista ou " +
          "explique");
        reason = parsed.reasonText ?? (parsed.reasonCode
          ? ADJUSTMENT_REASON_LABELS[parsed.reasonCode] : null);
        adjustment = adjustmentOf(parsed,
          { userId: user.id, role: membership.role });
      }
    }
    const view = await store.transitionDeliveryOrder(tenantId, id, {
      to, reason, at: nowFn(), adjustment,
    });
    if (!view) throw notFound("Pedido de delivery não encontrado");
    await store.audit(tenantId, user.id, action, {
      deliveryOrderId: id, orderId: view.deliveryOrder.orderId,
      status: view.deliveryOrder.status, reason,
      ...(adjustment
        ? { reasonCode: adjustment.reasonCode } : {}),
    });
    emitDelivery(tenantId, view);
    if (view.order.order.status === "closed")
      events.emit("order.closed", tenantId,
        { orderId: view.deliveryOrder.orderId });
    if (view.order.order.status === "cancelled")
      events.emit("order.cancelled", tenantId,
        { orderId: view.deliveryOrder.orderId });
    return { deliveryOrder: publicDeliveryOrder(view) };
  }

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/delivery-orders/:id/accept", async (req) =>
      transitionDelivery(req, req.params.tenantId, req.params.id,
        "accepted", "delivery.accept"),
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/delivery-orders/:id/reject", async (req) => {
      const body = cancelDeliverySchema.parse(req.body ?? {});
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Pedido de delivery não encontrado");
      const current = await store.getDeliveryOrder(
        req.params.tenantId, req.params.id);
      if (!current) throw notFound("Pedido de delivery não encontrado");
      if (current.deliveryOrder.status !== "received")
        throw conflict(
          "Só pedido recebido pode ser recusado; use cancelar");
      return transitionDelivery(req, req.params.tenantId, req.params.id,
        "cancelled", "delivery.reject", body);
    },
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/delivery-orders/:id/advance", async (req) => {
      const body = advanceDeliverySchema.parse(req.body ?? {});
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Pedido de delivery não encontrado");
      const current = await store.getDeliveryOrder(
        req.params.tenantId, req.params.id);
      if (!current) throw notFound("Pedido de delivery não encontrado");
      const to = body.to ?? nextDeliveryStatus(
        current.deliveryOrder.status,
        current.deliveryOrder.fulfillment);
      if (!to)
        throw conflict(
          `Pedido ${current.deliveryOrder.status} não avança ` +
          "(recebido exige aceitar; entregue/cancelado é terminal)",
          { from: current.deliveryOrder.status });
      return transitionDelivery(req, req.params.tenantId, req.params.id,
        to, "delivery.advance");
    },
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/delivery-orders/:id/cancel", async (req) => {
      const body = cancelDeliverySchema.parse(req.body ?? {});
      return transitionDelivery(req, req.params.tenantId, req.params.id,
        "cancelled", "delivery.cancel", body);
    },
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/delivery-orders/:id/assign-courier",
    async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Pedido de delivery não encontrado");
      const body = assignCourierSchema.parse(req.body);
      if (body.courierId) {
        const courier = await store.getCourier(
          req.params.tenantId, body.courierId);
        if (!courier) throw notFound("Entregador não encontrado");
        if (!courier.active) throw conflict("Entregador inativo");
      }
      const view = await store.assignDeliveryCourier(
        req.params.tenantId, req.params.id, body.courierId);
      if (!view) throw notFound("Pedido de delivery não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "delivery.assign_courier",
        { deliveryOrderId: req.params.id, courierId: body.courierId });
      emitDelivery(req.params.tenantId, view);
      return { deliveryOrder: publicDeliveryOrder(view) };
    },
  );

  // Simulador sandbox (owner/manager): injeta pedido de exemplo do
  // canal, marcado sandbox, sem provedor real. Cria o canal se não
  // existir (config padrão); canal desabilitado = 409.
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/simulator/delivery", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = simulatorDeliverySchema.parse(req.body);
      let channel = await store.getDeliveryChannelByType(
        req.params.tenantId, body.channelType);
      if (!channel) {
        channel = await store.createDeliveryChannel(req.params.tenantId, {
          type: body.channelType, enabled: true,
          config: {
            autoAccept: false, estimatedMinutes: 45,
            feePercent: body.channelType === "ifood" ? 12
              : body.channelType === "99food" ? 10 : 0,
          },
          secretRef: null,
        });
      }
      if (!channel.enabled)
        throw conflict(
          `Canal ${body.channelType} desabilitado; habilite em ` +
          "delivery/channels para simular");
      let itemLines = body.items;
      if (!itemLines) {
        const products = await store.listProducts(
          req.params.tenantId, { active: true });
        itemLines = products.length > 0
          ? products.slice(0, 2).map((p, index) => ({
              productId: p.id, quantity: index === 0 ? 1 : 2,
            }))
          : [
              { name: "Pizza (simulado)", quantity: 1,
                unitPriceCents: 4990 },
              { name: "Refrigerante (simulado)", quantity: 2,
                unitPriceCents: 800 },
            ];
      }
      const deliveryFeeCents = body.deliveryFeeCents ?? 700;
      const items = withDeliveryFeeItem(
        await resolveChannelItems(req.params.tenantId, channel, itemLines),
        deliveryFeeCents);
      const trackingToken = newOpaqueToken(32);
      const { view } = await store.createDeliveryOrder(
        req.params.tenantId, {
          channel,
          externalId:
            `sim-${body.channelType}-${randomBytes(6).toString("hex")}`,
          customer: {
            name: body.customerName ?? "Cliente Simulado",
            phone: requireValidPhone(body.phone ?? "11999990000"),
            address: {
              street: "Rua Exemplo", number: "123",
              neighborhood: body.neighborhood ?? "Centro",
              city: "Cidade",
            },
          },
          fulfillment: "delivery",
          address: {
            street: "Rua Exemplo", number: "123",
            neighborhood: body.neighborhood ?? "Centro", city: "Cidade",
          },
          neighborhood: body.neighborhood ?? "Centro",
          deliveryFeeCents,
          paymentChannel: body.paymentChannel ?? "online",
          paymentMethod: "card",
          estimatedMinutes: channel.config.estimatedMinutes ?? 45,
          sandbox: true, note: "Pedido simulado (sandbox)",
          trackingTokenHash: hashOpaqueToken(trackingToken),
          items, at: nowFn(),
        });
      await store.audit(req.params.tenantId, user.id,
        "simulator.delivery",
        { deliveryOrderId: view.deliveryOrder.id,
          channelType: body.channelType });
      emitDelivery(req.params.tenantId, view);
      await evaluateAlertsQuiet(req.params.tenantId);
      return reply.status(201).send({
        deliveryOrder: publicDeliveryOrder(view), trackingToken,
      });
    },
  );

  // ---- Webhook de entrada dos canais (HMAC, idempotente) ----
  // Sem DELIVERY_WEBHOOK_SECRET, vale o segredo sandbox documentado e
  // o pedido nasce sandbox. Canal resolvido por merchantId da config
  // ou tenantId+tipo; canal inexistente/desabilitado = 404 genérico.
  app.post<{ Params: { channelType: string } }>(
    "/webhooks/delivery/:channelType", async (req, reply) => {
      checkRate(`webhook-delivery:${req.ip}`, 600, 60 * 1000);
      const channelType = req.params.channelType;
      if (!DELIVERY_CHANNEL_TYPES.includes(
          channelType as DeliveryChannelType) ||
          channelType === "proprio")
        throw notFound();
      const secret = webhookSecret(
        config.deliveryWebhookSecret, SANDBOX_DELIVERY_WEBHOOK_SECRET,
        true);
      if (!secret)
        throw new ApiError(503, "webhook_not_configured",
          "Webhook de delivery sem segredo configurado " +
          "(DELIVERY_WEBHOOK_SECRET)");
      const sandbox = !config.deliveryWebhookSecret;
      const rawBody =
        (req as FastifyRequest & { rawBody?: string }).rawBody ??
        JSON.stringify(req.body ?? {});
      const signature = req.headers["x-signature"];
      if (!verifyWebhookSignature(
          secret, rawBody,
          Array.isArray(signature) ? signature[0] : signature))
        throw unauthorized("Assinatura inválida");
      const body = deliveryWebhookSchema.parse(req.body ?? {});
      let channel: DeliveryChannel | null = null;
      if (body.merchantId && body.tenantId) {
        channel = await store.getDeliveryChannelByType(
          body.tenantId, channelType as DeliveryChannelType);
        if (channel && (!channel.enabled ||
            channel.config.merchantId !== body.merchantId))
          channel = null;
      } else if (body.merchantId) {
        // merchantId repetido em 2 tenants = ambíguo: store devolve
        // null (pedido não cai na loja errada).
        channel = await store.findDeliveryChannelByMerchant(
          channelType as DeliveryChannelType, body.merchantId);
      } else if (body.tenantId) {
        channel = await store.getDeliveryChannelByType(
          body.tenantId, channelType as DeliveryChannelType);
        if (channel && !channel.enabled) channel = null;
      }
      if (!channel) throw notFound();
      const tenant = await store.getTenant(channel.tenantId);
      if (!tenant || tenant.status === "suspended") throw notFound();
      await assertPublicPlanFeature(tenant.id, "delivery");
      const fulfillment = body.fulfillment ?? "delivery";
      const address = body.address ?? body.customer.address ?? {};
      const neighborhood = body.neighborhood ??
        address.neighborhood ?? null;
      const deliveryFeeCents = fulfillment === "pickup"
        ? 0 : body.deliveryFeeCents ?? 0;
      const items = withDeliveryFeeItem(
        await resolveChannelItems(channel.tenantId, channel, body.items),
        deliveryFeeCents);
      const trackingToken = newOpaqueToken(32);
      const { view, created } = await store.createDeliveryOrder(
        channel.tenantId, {
          channel, externalId: body.externalId,
          customer: {
            name: body.customer.name,
            phone: requireValidPhone(body.customer.phone),
            address: body.customer.address ?? address,
          },
          fulfillment, address, neighborhood, deliveryFeeCents,
          paymentChannel: body.paymentChannel ?? "online",
          paymentMethod: body.paymentMethod ?? null,
          estimatedMinutes: body.estimatedMinutes ??
            channel.config.estimatedMinutes ?? 45,
          sandbox, note: body.note ?? "",
          trackingTokenHash: hashOpaqueToken(trackingToken),
          items, at: nowFn(),
        });
      await store.audit(channel.tenantId, null, "delivery.webhook", {
        deliveryOrderId: view.deliveryOrder.id,
        channelType, externalId: body.externalId, duplicate: !created,
        sandbox,
      });
      if (created) {
        emitDelivery(channel.tenantId, view);
        await evaluateAlertsQuiet(channel.tenantId);
      }
      return reply.status(created ? 201 : 200).send({
        ok: true, duplicate: !created,
        deliveryOrderId: view.deliveryOrder.id,
        orderId: view.deliveryOrder.orderId,
        code: view.deliveryOrder.code,
        status: view.deliveryOrder.status,
      });
    },
  );

  // ---- Delivery próprio: token público + link do cliente ----
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/delivery/public-token", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const channel = await store.getDeliveryChannelByType(
        req.params.tenantId, "proprio");
      return {
        token: null, path: null,
        exists: Boolean(channel?.publicTokenHash),
      };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/delivery/public-token", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const token = newOpaqueToken(32);
      await store.setDeliveryPublicTokenHash(
        req.params.tenantId, hashOpaqueToken(token));
      await store.audit(req.params.tenantId, user.id,
        "delivery.public_token_rotate");
      return { token, path: `/delivery/${token}`, exists: true };
    },
  );

  async function resolvePublicDelivery(token: string) {
    if (token.length < 10 || token.length > 200) throw notFound();
    const found = await store.findProprioChannelByPublicTokenHash(
      hashOpaqueToken(token));
    if (!found || found.tenant.status === "suspended") throw notFound();
    await assertPublicPlanFeature(found.tenant.id, "delivery");
    return found;
  }
  const publicDeliveryConfig = (channel: DeliveryChannel) => ({
    open: isDeliveryOpen(channel.config, channel.enabled, nowFn()),
    enabled: channel.enabled,
    minOrderCents: channel.config.minOrderCents ?? 0,
    deliveryFees: channel.config.deliveryFees ?? [],
    defaultFeeCents: channel.config.defaultFeeCents ?? null,
    openingHours: channel.config.openingHours ?? [],
    timezone: channel.config.timezone ?? "America/Sao_Paulo",
    acceptsDelivery: channel.config.acceptsDelivery ?? true,
    acceptsPickup: channel.config.acceptsPickup ?? true,
    estimatedMinutes: channel.config.estimatedMinutes ?? 45,
  });

  app.get<{ Params: { token: string } }>(
    "/public/delivery/:token", async (req) => {
      checkPublicRate(req, req.params.token);
      const { channel, tenant } = await resolvePublicDelivery(
        req.params.token);
      const [categories, products, storedSettings, extras] =
        await Promise.all([
          store.listCategories(tenant.id),
          store.listProducts(tenant.id, { active: true }),
          store.getTenantSettings(tenant.id),
          catalogExtras(tenant.id),
        ]);
      const settings = storedSettings ??
        tenantSettingsDefaults(tenant.id, tenant.name);
      return {
        tenant: { name: tenant.name },
        settings: {
          displayName: settings.displayName ?? tenant.name,
          accentColor: settings.accentColor,
          logoUrl: settings.logoUrl,
          pizzaPricingMode: settings.pizzaPricingMode ?? "highest",
        },
        config: {
          ...publicDeliveryConfig(channel),
          loyalty: publicLoyaltyRules(
            await loadLoyaltyConfig(tenant.id)),
        },
        categories: categories.filter((c) => c.active)
          .map((c) => ({ id: c.id, name: c.name })),
        products: products.map((p) => {
          const enriched = enrichProduct(p, extras);
          return {
            id: p.id, categoryId: p.categoryId, name: p.name,
            description: p.description, priceCents: p.priceCents,
            station: p.station, imageUrl: p.imageUrl,
            kind: p.kind, pizzaPricingMode: p.pizzaPricingMode,
            modifierGroups: enriched.modifierGroups,
            combo: enriched.combo,
          };
        }),
      };
    },
  );

  // Preview de cupom/pontos do delivery: subtotal calculado no
  // servidor a partir dos itens; resgate exige código de acesso.
  app.post<{ Params: { token: string } }>(
    "/public/delivery/:token/loyalty/preview", async (req) => {
      checkPublicRate(req, req.params.token);
      const { tenant } = await resolvePublicDelivery(req.params.token);
      const body = publicBenefitSchema.extend({
        items: z.array(z.object({
          productId: uuidSchema,
          quantity: quantitySchema,
          selection: itemSelectionSchema.optional(),
        }).strict()).min(1).max(50),
      }).strict().parse(req.body ?? {});
      let subtotalCents = 0;
      for (const line of body.items) {
        const product = await store.getProduct(
          tenant.id, line.productId);
        if (!product || !product.active)
          throw notFound("Produto não encontrado");
        const resolved = await resolveItemSelection(
          tenant.id, product, line.selection);
        subtotalCents += line.quantity * resolved.unitPriceCents;
      }
      const benefits = buildBenefits(body, "delivery", null);
      if (!benefits ||
          (!benefits.couponCode && benefits.redeemPoints <= 0))
        throw badRequest("Informe um cupom ou pontos para conferir");
      if (benefits.redeemPoints > 0) {
        if (!benefits.phone)
          throw badRequest(
            "Informe o telefone para resgatar pontos");
        await verifyLoyaltyAccessCode(
          tenant.id, benefits.phone, body.loyaltyCode);
      }
      const quote = await store.previewOrderBenefits(tenant.id, {
        benefits, baseCents: subtotalCents,
      });
      return {
        quote: publicBenefitQuote(quote),
        subtotalCents,
        discountCents: quote.totalDiscountCents,
      };
    },
  );

  app.post<{ Params: { token: string } }>(
    "/public/delivery/:token/orders", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const { channel, tenant } = await resolvePublicDelivery(
        req.params.token);
      const body = publicDeliveryOrderSchema.parse(req.body);
      const config = publicDeliveryConfig(channel);
      if (!config.open)
        throw conflict("Delivery fechado no momento");
      const fulfillment = body.fulfillment ?? "delivery";
      if (fulfillment === "delivery" && !config.acceptsDelivery)
        throw conflict("Delivery não aceita entrega no momento");
      if (fulfillment === "pickup" && !config.acceptsPickup)
        throw conflict("Delivery não aceita retirada no momento");
      const inputs: OrderItemInput[] = [];
      for (const line of body.items) {
        const product = await store.getProduct(tenant.id, line.productId);
        if (!product || !product.active)
          throw notFound("Produto não encontrado");
        const resolved = await resolveItemSelection(
          tenant.id, product, line.selection);
        inputs.push({
          productId: product.id, productName: resolved.productName,
          unitPriceCents: resolved.unitPriceCents,
          basePriceCents: resolved.basePriceCents,
          modifiers: resolved.modifiers,
          components: resolved.components,
          quantity: line.quantity,
          note: line.note ?? "", station: product.station,
          source: "delivery",
          ...(await resolveItemFiscal(tenant.id, product)),
        });
      }
      const subtotalCents = inputs.reduce(
        (sum, i) => sum + i.quantity * i.unitPriceCents, 0);
      if (subtotalCents < config.minOrderCents)
        throw badRequest("Pedido abaixo do valor mínimo", {
          minOrderCents: config.minOrderCents, subtotalCents,
        });
      const address = body.address ?? {};
      const neighborhood = address.neighborhood ?? null;
      let deliveryFeeCents = 0;
      if (fulfillment === "delivery") {
        if (!neighborhood)
          throw badRequest("Informe o bairro para entrega");
        const fee = deliveryFeeForNeighborhood(channel.config, neighborhood);
        if (fee === null)
          throw badRequest("Bairro não atendido pelo delivery",
            { neighborhood });
        deliveryFeeCents = fee;
      }
      // Fidelidade (0018): resgate exige código de acesso; cupom
      // e pontos validados/gravados pelo store na criação.
      const benefits = buildBenefits({
        phone: body.phone, name: body.name,
        birthday: body.birthday ?? null,
        couponCode: body.couponCode ?? null,
        redeemPoints: body.redeemPoints ?? 0,
      }, "delivery", null);
      if (benefits && benefits.redeemPoints > 0)
        await verifyLoyaltyAccessCode(
          tenant.id, benefits.phone!, body.loyaltyCode);
      const trackingToken = newOpaqueToken(32);
      const { view } = await store.createDeliveryOrder(tenant.id, {
        channel, externalId: null,
        customer: {
          name: body.name, phone: requireValidPhone(body.phone), address,
        },
        fulfillment, address, neighborhood, deliveryFeeCents,
        paymentChannel: "on_delivery",
        paymentMethod: body.paymentMethod ?? "cash",
        estimatedMinutes: config.estimatedMinutes,
        sandbox: false, note: body.note ?? "",
        trackingTokenHash: hashOpaqueToken(trackingToken),
        items: withDeliveryFeeItem(inputs, deliveryFeeCents),
        at: nowFn(),
        benefits, benefitBaseCents: subtotalCents,
      });
      const discountCents = view.order.order.discountCents;
      const totalCents =
        subtotalCents + deliveryFeeCents - discountCents;
      await store.audit(tenant.id, null, "delivery.public_order", {
        deliveryOrderId: view.deliveryOrder.id, fulfillment,
        subtotalCents, deliveryFeeCents, discountCents,
        couponCode: view.order.order.couponCode,
      });
      emitDelivery(tenant.id, view);
      await evaluateAlertsQuiet(tenant.id);
      const loyaltyConfig = await loadLoyaltyConfig(tenant.id);
      return reply.status(201).send({
        deliveryOrder: {
          id: view.deliveryOrder.id, code: view.deliveryOrder.code,
          status: view.deliveryOrder.status, fulfillment,
          estimatedMinutes: view.deliveryOrder.estimatedMinutes,
          subtotalCents, deliveryFeeCents, discountCents,
          couponCode: view.order.order.couponCode,
          couponDiscountCents:
            view.order.order.couponDiscountCents,
          loyaltyPointsRedeemed:
            view.order.order.loyaltyPointsRedeemed,
          loyaltyDiscountCents:
            view.order.order.loyaltyDiscountCents,
          pointsToEarnEstimate: earnPointsFor(
            loyaltyConfig, totalCents),
          totalCents,
        },
        trackingToken,
        trackingPath:
          `/delivery/${req.params.token}/orders/${trackingToken}`,
      });
    },
  );

  app.get<{ Params: { token: string; trackingToken: string } }>(
    "/public/delivery/:token/orders/:trackingToken", async (req) => {
      checkPublicRate(req, req.params.token);
      const { tenant } = await resolvePublicDelivery(req.params.token);
      if (req.params.trackingToken.length < 10 ||
          req.params.trackingToken.length > 200)
        throw notFound();
      const view = await store.findDeliveryOrderByTrackingHash(
        tenant.id, hashOpaqueToken(req.params.trackingToken));
      if (!view) throw notFound();
      const d = view.deliveryOrder;
      const items = view.order.items
        .filter((i) => i.status !== "cancelled")
        .map((i) => ({
          name: i.productName, quantity: i.quantity,
          unitPriceCents: i.unitPriceCents,
          modifiers: i.modifiers.map((m) => ({
            groupName: m.groupName, optionName: m.optionName,
            priceCents: m.priceCents, quantity: m.quantity,
          })),
          components: i.components.map((c) => ({
            kind: c.kind, slotName: c.slotName,
            productName: c.productName, quantity: c.quantity,
            extraPriceCents: c.extraPriceCents, note: c.note,
          })),
        }));
      return {
        tenant: { name: tenant.name },
        code: d.code, status: d.status, fulfillment: d.fulfillment,
        channelType: d.channelType,
        estimatedMinutes: d.estimatedMinutes,
        receivedAt: d.receivedAt.toISOString(),
        acceptedAt: iso(d.acceptedAt), preparingAt: iso(d.preparingAt),
        readyAt: iso(d.readyAt), dispatchedAt: iso(d.dispatchedAt),
        deliveredAt: iso(d.deliveredAt), cancelledAt: iso(d.cancelledAt),
        items,
        deliveryFeeCents: d.deliveryFeeCents,
        discountCents: view.order.order.discountCents,
        couponCode: view.order.order.couponCode,
        couponDiscountCents: view.order.order.couponDiscountCents,
        loyaltyPointsRedeemed:
          view.order.order.loyaltyPointsRedeemed,
        loyaltyDiscountCents: view.order.order.loyaltyDiscountCents,
        loyaltyPointsEarned: view.order.order.loyaltyPointsEarned,
        totalCents: view.order.order.status === "closed"
          ? view.order.order.totalCents
          : Math.max(0, view.order.itemsSubtotalCents -
              view.order.order.discountCents),
        courier: view.courier ? { name: view.courier.name } : null,
      };
    },
  );

  // ---- Estoque/CMV ----
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/ingredients", async (req) => {
      await requireRoles(req, req.params.tenantId, STOCK_READ);
      const ingredients = await store.listIngredients(req.params.tenantId);
      return { ingredients: ingredients.map(publicIngredient) };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/ingredients", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = createIngredientSchema.parse(req.body);
      let ingredient = await store.createIngredient(req.params.tenantId, {
        name: body.name, unit: body.unit,
        costMillicentsPerUnit: body.costMillicentsPerUnit ?? 0,
        minStockQuantity: body.minStockQuantity ?? 0,
        active: body.active ?? true,
      });
      if (body.initialQuantity && body.initialQuantity > 0) {
        const totalCostCents = body.initialTotalCostCents ?? Math.round(
          body.initialQuantity *
            (body.costMillicentsPerUnit ?? 0) / 1000);
        const result = await store.createStockMovement(
          req.params.tenantId, {
            ingredientId: ingredient.id, type: "entrada",
            quantity: body.initialQuantity, totalCostCents,
            reason: "Estoque inicial", createdBy: user.id, at: nowFn(),
          });
        if (result) ingredient = result.ingredient;
      }
      await store.audit(req.params.tenantId, user.id, "ingredient.create",
        { ingredientId: ingredient.id, name: ingredient.name });
      return reply.status(201).send(
        { ingredient: publicIngredient(ingredient) });
    },
  );
  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/ingredients/:id", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Insumo não encontrado");
      const body = patchIngredientSchema.parse(req.body);
      const ingredient = await store.updateIngredient(
        req.params.tenantId, req.params.id, body);
      if (!ingredient) throw notFound("Insumo não encontrado");
      await store.audit(req.params.tenantId, user.id, "ingredient.update",
        { ingredientId: ingredient.id, fields: Object.keys(body) });
      return { ingredient: publicIngredient(ingredient) };
    },
  );
  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/ingredients/:id", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Insumo não encontrado");
      const deleted = await store.deleteIngredient(
        req.params.tenantId, req.params.id);
      if (!deleted) throw notFound("Insumo não encontrado");
      await store.audit(req.params.tenantId, user.id, "ingredient.delete",
        { ingredientId: req.params.id });
      return reply.status(204).send();
    },
  );

  function recipeResponse(
    product: Product, items: RecipeItemView[],
  ) {
    const cmvMillicents = items.reduce(
      (sum, i) => sum + i.costMillicents, 0);
    const cmvCents = Math.round(cmvMillicents / 1000);
    return {
      productId: product.id, productName: product.name,
      priceCents: product.priceCents,
      items: items.map((i) => ({
        ingredientId: i.ingredientId,
        ingredientName: i.ingredientName, unit: i.unit,
        quantity: i.quantity,
        costMillicentsPerUnit: i.costMillicentsPerUnit,
        costMillicents: i.costMillicents,
        costCents: Math.round(i.costMillicents / 1000),
      })),
      cmvMillicents, cmvCents,
      cmvPercent: product.priceCents > 0
        ? Math.round(cmvCents / product.priceCents * 10000) / 100
        : null,
    };
  }
  app.get<{ Params: { tenantId: string; productId: string } }>(
    "/tenants/:tenantId/products/:productId/recipe", async (req) => {
      await requireRoles(req, req.params.tenantId, STOCK_READ);
      requireUuidId(req.params.productId, "Produto não encontrado");
      const product = await store.getProduct(
        req.params.tenantId, req.params.productId);
      if (!product) throw notFound("Produto não encontrado");
      const items = await store.getRecipe(
        req.params.tenantId, req.params.productId);
      return { recipe: recipeResponse(product, items) };
    },
  );
  app.put<{ Params: { tenantId: string; productId: string } }>(
    "/tenants/:tenantId/products/:productId/recipe", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.productId, "Produto não encontrado");
      const body = putRecipeSchema.parse(req.body);
      const seen = new Set<string>();
      for (const item of body.items) {
        if (seen.has(item.ingredientId))
          throw badRequest("Insumo duplicado na ficha técnica");
        seen.add(item.ingredientId);
      }
      const product = await store.getProduct(
        req.params.tenantId, req.params.productId);
      if (!product) throw notFound("Produto não encontrado");
      const items = await store.replaceRecipe(
        req.params.tenantId, req.params.productId, body.items);
      if (!items) throw notFound("Produto não encontrado");
      await store.audit(req.params.tenantId, user.id, "recipe.update",
        { productId: product.id, itemCount: items.length });
      return { recipe: recipeResponse(product, items) };
    },
  );

  // Ficha técnica da opção/adicional (0016): baixa no fechamento.
  function optionRecipeResponse(
    optionId: string,
    items: Awaited<ReturnType<Store["getOptionRecipe"]>>,
  ) {
    const cmvMillicents = items.reduce(
      (sum, i) => sum + i.costMillicents, 0);
    return {
      optionId,
      items: items.map((i) => ({
        ingredientId: i.ingredientId,
        ingredientName: i.ingredientName, unit: i.unit,
        quantity: i.quantity,
        costMillicentsPerUnit: i.costMillicentsPerUnit,
        costMillicents: i.costMillicents,
        costCents: Math.round(i.costMillicents / 1000),
      })),
      cmvMillicents, cmvCents: Math.round(cmvMillicents / 1000),
    };
  }
  async function requireModifierOption(
    tenantId: string, optionId: string,
  ) {
    const groups = await store.listModifierGroups(tenantId);
    for (const group of groups) {
      const option = group.options.find((o) => o.id === optionId);
      if (option) return { group, option };
    }
    throw notFound("Opção não encontrada");
  }
  app.get<{ Params: { tenantId: string; optionId: string } }>(
    "/tenants/:tenantId/modifier-options/:optionId/recipe",
    async (req) => {
      await requireRoles(req, req.params.tenantId, STOCK_READ);
      requireUuidId(req.params.optionId, "Opção não encontrada");
      await requireModifierOption(
        req.params.tenantId, req.params.optionId);
      const items = await store.getOptionRecipe(
        req.params.tenantId, req.params.optionId);
      return { recipe: optionRecipeResponse(req.params.optionId, items) };
    },
  );
  app.put<{ Params: { tenantId: string; optionId: string } }>(
    "/tenants/:tenantId/modifier-options/:optionId/recipe",
    async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.optionId, "Opção não encontrada");
      const body = putRecipeSchema.parse(req.body);
      const seen = new Set<string>();
      for (const item of body.items) {
        if (seen.has(item.ingredientId))
          throw badRequest("Insumo duplicado na ficha técnica");
        seen.add(item.ingredientId);
      }
      await requireModifierOption(
        req.params.tenantId, req.params.optionId);
      const items = await store.replaceOptionRecipe(
        req.params.tenantId, req.params.optionId, body.items);
      if (!items) throw notFound("Opção não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "option_recipe.update",
        { optionId: req.params.optionId, itemCount: items.length });
      return { recipe: optionRecipeResponse(req.params.optionId, items) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/ingredients/:id/entries", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Insumo não encontrado");
      const body = stockEntrySchema.parse(req.body);
      const result = await store.createStockMovement(
        req.params.tenantId, {
          ingredientId: req.params.id, type: "entrada",
          quantity: body.quantity, totalCostCents: body.totalCostCents,
          reason: body.reason ?? "Entrada de mercadoria",
          createdBy: user.id, at: nowFn(),
        });
      if (!result) throw notFound("Insumo não encontrado");
      await store.audit(req.params.tenantId, user.id, "stock.entry", {
        ingredientId: req.params.id, quantity: body.quantity,
        totalCostCents: body.totalCostCents,
        costMillicentsPerUnit: result.ingredient.costMillicentsPerUnit,
      });
      events.emit("stock.updated", req.params.tenantId,
        { ingredientId: req.params.id });
      return reply.status(201).send({
        ingredient: publicIngredient(result.ingredient),
        movement: publicStockMovement(result.movement),
      });
    },
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/ingredients/:id/movements", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Insumo não encontrado");
      const body = stockMovementSchema.parse(req.body);
      if (body.type === "perda" && body.quantity < 0)
        throw badRequest("Perda exige quantity positiva");
      const result = await store.createStockMovement(
        req.params.tenantId, {
          ingredientId: req.params.id, type: body.type,
          quantity: body.quantity, reason: body.reason,
          createdBy: user.id, at: nowFn(),
        });
      if (!result) throw notFound("Insumo não encontrado");
      await store.audit(req.params.tenantId, user.id,
        body.type === "perda" ? "stock.loss" : "stock.adjust", {
          ingredientId: req.params.id, quantity: body.quantity,
          reason: body.reason,
        });
      events.emit("stock.updated", req.params.tenantId,
        { ingredientId: req.params.id });
      return reply.status(201).send({
        ingredient: publicIngredient(result.ingredient),
        movement: publicStockMovement(result.movement),
      });
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/stock/movements", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const query = listStockMovementsQuerySchema.parse(req.query);
      const parseInstant = (value?: string) => {
        if (!value) return undefined;
        const date = new Date(value);
        if (Number.isNaN(date.getTime()))
          throw badRequest("Data inválida em from/to");
        return date;
      };
      const movements = await store.listStockMovements(
        req.params.tenantId, {
          ingredientId: query.ingredientId, type: query.type,
          from: parseInstant(query.from), to: parseInstant(query.to),
        });
      return { movements: movements.map(publicStockMovement) };
    },
  );

  // ---- Financeiro (owner/manager) ----
  function parseFinancePeriod(query: {
    from?: string; to?: string; tz?: string;
  }): FinancePeriod {
    const tz = query.tz ?? "America/Sao_Paulo";
    const to = query.to ?? zonedDateStr(nowFn(), tz);
    const from = query.from ?? addDaysToDateStr(to, -29);
    if (from > to)
      throw badRequest("Período inválido: from depois de to");
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    if (days > 366)
      throw badRequest("Período máximo de 366 dias");
    return financePeriod(from, to, tz);
  }

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/finance/entries", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const query = listFinancialEntriesQuerySchema.parse(req.query);
      const entries = await store.listFinancialEntries(
        req.params.tenantId, query);
      return { entries: entries.map(publicFinancialEntry) };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/finance/entries", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = createFinancialEntrySchema.parse(req.body);
      if (body.orderId)
        await requireOrderInTenant(req.params.tenantId, body.orderId);
      const entry = await store.createFinancialEntry(req.params.tenantId, {
        type: body.type, category: body.category,
        description: body.description ?? "",
        amountCents: body.amountCents, dueDate: body.dueDate,
        paidAt: body.paidAt ?? null,
        paymentMethod: body.paymentMethod ?? null,
        origin: body.origin ?? "manual",
        orderId: body.orderId ?? null, createdBy: user.id,
      });
      await store.audit(req.params.tenantId, user.id,
        "financial_entry.create",
        { entryId: entry.id, type: entry.type,
          amountCents: entry.amountCents, origin: entry.origin });
      return reply.status(201).send(
        { entry: publicFinancialEntry(entry) });
    },
  );
  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/finance/entries/:id", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Lançamento não encontrado");
      const body = patchFinancialEntrySchema.parse(req.body);
      if (body.orderId)
        await requireOrderInTenant(req.params.tenantId, body.orderId);
      const entry = await store.updateFinancialEntry(
        req.params.tenantId, req.params.id, body);
      if (!entry) throw notFound("Lançamento não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "financial_entry.update",
        { entryId: entry.id, fields: Object.keys(body) });
      return { entry: publicFinancialEntry(entry) };
    },
  );
  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/finance/entries/:id", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Lançamento não encontrado");
      const deleted = await store.deleteFinancialEntry(
        req.params.tenantId, req.params.id);
      if (!deleted) throw notFound("Lançamento não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "financial_entry.delete", { entryId: req.params.id });
      return reply.status(204).send();
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/finance/accounts", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const query = financePeriodQuerySchema.parse(req.query);
      const tz = query.tz ?? "America/Sao_Paulo";
      const today = zonedDateStr(nowFn(), tz);
      const open = await store.listFinancialEntries(
        req.params.tenantId, { status: "open" });
      const accounts = computeAccounts(open, today);
      const serialize = (side: typeof accounts.payable) => ({
        ...side,
        entries: side.entries.map((e) => ({
          ...publicFinancialEntry(e), overdue: e.dueDate < today,
        })),
      });
      return {
        today,
        payable: serialize(accounts.payable),
        receivable: serialize(accounts.receivable),
      };
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/finance/dre", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const period = parseFinancePeriod(
        financePeriodQuerySchema.parse(req.query));
      const [sales, entries, movements] = await Promise.all([
        store.listClosedOrderSales(
          req.params.tenantId, period.fromUtc, period.toUtc),
        store.listFinancialEntries(req.params.tenantId,
          { from: period.from, to: period.to }),
        store.listStockMovements(req.params.tenantId,
          { from: period.fromUtc, to: period.toUtc }),
      ]);
      return computeDre(sales, entries, movements, period);
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/finance/cash-flow", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const period = parseFinancePeriod(
        financePeriodQuerySchema.parse(req.query));
      const [sales, entries] = await Promise.all([
        store.listClosedOrderSales(
          req.params.tenantId, period.fromUtc, period.toUtc),
        store.listFinancialEntries(req.params.tenantId,
          { status: "paid" }),
      ]);
      return computeCashFlow(sales, entries, period);
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/finance/sales-by-channel", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const period = parseFinancePeriod(
        financePeriodQuerySchema.parse(req.query));
      const sales = await store.listClosedOrderSales(
        req.params.tenantId, period.fromUtc, period.toUtc);
      const channels = computeSalesByChannel(sales);
      return {
        period: { from: period.from, to: period.to, tz: period.tz },
        channels,
        totalGrossCents: channels.reduce(
          (sum, c) => sum + c.grossCents, 0),
        totalEstimatedFeeCents: channels.reduce(
          (sum, c) => sum + c.estimatedFeeCents, 0),
        totalNetCents: channels.reduce((sum, c) => sum + c.netCents, 0),
      };
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/finance/export.csv", async (req, reply) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const period = parseFinancePeriod(
        financePeriodQuerySchema.parse(req.query));
      const [sales, entries] = await Promise.all([
        store.listClosedOrderSales(
          req.params.tenantId, period.fromUtc, period.toUtc),
        store.listFinancialEntries(req.params.tenantId,
          { from: period.from, to: period.to }),
      ]);
      const csv = "\uFEFF" + buildFinanceCsv(sales, entries, period);
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition",
          `attachment; filename="financeiro-${period.from}-a-` +
          `${period.to}.csv"`)
        .send(csv);
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/stock/cmv", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const period = parseFinancePeriod(
        financePeriodQuerySchema.parse(req.query));
      const [movements, ingredients, sales] = await Promise.all([
        store.listStockMovements(req.params.tenantId,
          { from: period.fromUtc, to: period.toUtc }),
        store.listIngredients(req.params.tenantId),
        store.listClosedOrderSales(
          req.params.tenantId, period.fromUtc, period.toUtc),
      ]);
      const nameById = new Map(ingredients.map((i) => [i.id, i]));
      const byIngredientMap = new Map<string, {
        ingredientId: string; ingredientName: string; unit: string;
        quantity: number; cmvCents: number; lossCents: number;
      }>();
      let cmvCents = 0;
      let lossCents = 0;
      for (const movement of movements) {
        if (movement.type !== "saida" && movement.type !== "perda")
          continue;
        const ingredient = nameById.get(movement.ingredientId);
        const row = byIngredientMap.get(movement.ingredientId) ?? {
          ingredientId: movement.ingredientId,
          ingredientName: ingredient?.name ?? "(excluído)",
          unit: ingredient?.unit ?? "",
          quantity: 0, cmvCents: 0, lossCents: 0,
        };
        if (movement.type === "saida") {
          row.quantity += movement.quantity;
          row.cmvCents += movement.totalCostCents;
          cmvCents += movement.totalCostCents;
        } else {
          row.lossCents += movement.totalCostCents;
          lossCents += movement.totalCostCents;
        }
        byIngredientMap.set(movement.ingredientId, row);
      }
      const grossRevenueCents = sales.reduce(
        (sum, s) => sum + s.order.totalCents, 0);
      return {
        period: { from: period.from, to: period.to, tz: period.tz },
        cmvCents, lossCents, grossRevenueCents,
        cmvPercentOfSales: grossRevenueCents > 0
          ? Math.round(cmvCents / grossRevenueCents * 10000) / 100
          : null,
        byIngredient: [...byIngredientMap.values()]
          .sort((a, b) => b.cmvCents - a.cmvCents),
      };
    },
  );

  // ---- Relatórios do dono + pacote do contador (0019) ----
  // Só owner/manager (403 p/ cashier/waiter/kitchen, 404 não-membro).
  // Período configurável [from, to] no fuso (default
  // America/Sao_Paulo) com comparativo do período anterior de mesmo
  // tamanho. Conta pura em src/reports.ts sobre as linhas cruas de
  // [anterior.from, atual.to).
  const reportPeriodQuerySchema = financePeriodQuerySchema;
  const accountantQuerySchema = financePeriodQuerySchema.extend({
    // Atalho do pacote mensal: month=YYYY-MM (from/to vencem se vierem).
    month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  });
  async function loadOwnerReports(
    tenantId: string, period: FinancePeriod,
  ) {
    const previous = previousPeriodOf(period, financePeriod);
    const raw = await store.getReportData(
      tenantId, previous.fromUtc, period.toUtc,
      previous.from, period.to);
    return {
      reports: computeOwnerReports(raw, { current: period, previous }),
      raw, previous,
    };
  }

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/reports", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const period = parseFinancePeriod(
        reportPeriodQuerySchema.parse(req.query));
      const { reports } = await loadOwnerReports(
        req.params.tenantId, period);
      return reports;
    },
  );
  app.get<{ Params: { tenantId: string; report: string } }>(
    "/tenants/:tenantId/reports/:report.csv", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      if (!(REPORT_CSV_KINDS as readonly string[])
          .includes(req.params.report))
        throw notFound("Relatório não encontrado");
      const kind = req.params.report as ReportCsvKind;
      const period = parseFinancePeriod(
        reportPeriodQuerySchema.parse(req.query));
      const { reports } = await loadOwnerReports(
        req.params.tenantId, period);
      await store.audit(req.params.tenantId, user.id,
        "reports.export_csv",
        { report: kind, from: period.from, to: period.to,
          tz: period.tz });
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition",
          `attachment; filename="relatorio-${kind}-` +
          `${period.from}-a-${period.to}.csv"`)
        .send("\uFEFF" + buildReportCsv(kind, reports));
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/reports/accountant-package.zip",
    async (req, reply) => {
      const { user, tenant } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const query = accountantQuerySchema.parse(req.query);
      let { from, to } = query;
      if ((!from || !to) && query.month) {
        const [year, month] = query.month.split("-").map(Number) as
          [number, number];
        if (month < 1 || month > 12)
          throw badRequest("Mês inválido (use YYYY-MM)");
        from = from ?? `${query.month}-01`;
        const lastDay = new Date(Date.UTC(year, month, 0))
          .getUTCDate();
        to = to ?? `${query.month}-${String(lastDay).padStart(2, "0")}`;
      }
      const period = parseFinancePeriod({ from, to, tz: query.tz });
      const raw = await store.getReportData(
        req.params.tenantId, period.fromUtc, period.toUtc,
        period.from, period.to);
      const pkg = buildAccountantPackage(raw, period, {
        tenantName: tenant.name, generatedAt: nowFn(),
      });
      const zip = buildZip(pkg.files);
      // Auditoria da exportação: quem baixou, período e totais.
      await store.audit(req.params.tenantId, user.id,
        "reports.accountant_export",
        { from: period.from, to: period.to, tz: period.tz,
          files: pkg.files.map((f) => f.name), totals: pkg.totals });
      return reply
        .header("content-type", "application/zip")
        .header("content-disposition",
          `attachment; filename="pacote-contador-` +
          `${period.from}-a-${period.to}.zip"`)
        .send(zip);
    },
  );

  // ---- Reservas e fila de espera (migration 0017, item 3) ----
  // Papéis: configurar owner/manager; operar ORDER_STAFF (garçom e
  // caixa incluídos); cozinha sem acesso (403 nas rotas da equipe).
  // Link público: token opaco do estabelecimento (hash no banco)
  // p/ reservar e entrar na fila da porta; cada cliente acompanha
  // só a própria reserva/fila pelo tracking token (hash) — código
  // curto é referência, não credencial, e nada enumera terceiros.
  const guestNotifier = new SimulatedGuestNotifier();

  async function loadReservationConfig(
    tenantId: string,
  ): Promise<ReservationConfig> {
    const stored = await store.getReservationSettings(tenantId);
    return stored ?? reservationSettingsDefaults(tenantId);
  }

  /** Mesas p/ sentar/estimar: livres = ativas, status free, sem comanda. */
  async function salonTablesContext(tenantId: string) {
    const [tables, openOrders] = await Promise.all([
      store.listTables(tenantId, {}),
      store.listOrders(tenantId, "open"),
    ]);
    const busyTableIds = new Set(
      openOrders.map((o) => o.order.tableId).filter(Boolean));
    const active = tables.filter((t) => t.active);
    const free = active.filter(
      (t) => t.status === "free" && !busyTableIds.has(t.id));
    return {
      tables, activeTables: active.length, freeTables: free.length,
      freeTableList: free.map((t) => ({
        id: t.id, label: t.label, seats: t.seats,
      })),
      labelOf: (tableId: string | null) => tableId
        ? tables.find((t) => t.id === tableId)?.label ?? null : null,
    };
  }

  async function serializeReservations(
    tenantId: string, reservations: Reservation[],
    config: ReservationConfig,
  ) {
    const [salon, reminders] = await Promise.all([
      salonTablesContext(tenantId),
      store.listGuestNotifications(
        tenantId, { kind: "reminder", limit: 1000 }),
    ]);
    const reminderByReservation = new Map<string, GuestNotification>();
    for (const n of reminders)
      if (n.reservationId && !reminderByReservation.has(n.reservationId))
        reminderByReservation.set(n.reservationId, n);
    const now = nowFn();
    return reservations.map((r) => publicReservation(r, {
      tableLabel: salon.labelOf(r.tableId), now,
      toleranceMinutes: config.toleranceMinutes,
      reminder: reminderByReservation.get(r.id) ?? null,
    }));
  }

  async function serializeWaitlist(
    tenantId: string, entries: WaitlistEntry[],
    config: ReservationConfig,
    salon?: Awaited<ReturnType<typeof salonTablesContext>>,
  ) {
    const ctx = salon ?? await salonTablesContext(tenantId);
    const positions = waitlistPositions(entries);
    return entries.map((e) => {
      const position = positions.get(e.id) ?? null;
      return publicWaitlistEntry(e, {
        tableLabel: ctx.labelOf(e.tableId),
        position,
        estimatedWaitMinutes: e.status === "chamado" ? 0
          : position === null ? null
          : estimatedWaitMinutes(
              position, ctx.freeTables, ctx.activeTables,
              config.waitlistAvgTurnMinutes),
      });
    });
  }

  const emitReservation = (tenantId: string, reservation: Reservation) =>
    events.emit("reservation.updated", tenantId, {
      reservationId: reservation.id,
      tableId: reservation.tableId ?? undefined,
      orderId: reservation.orderId ?? undefined,
    });
  const emitWaitlist = (tenantId: string, entry: WaitlistEntry) =>
    events.emit("waitlist.updated", tenantId, {
      waitlistEntryId: entry.id,
      tableId: entry.tableId ?? undefined,
      orderId: entry.orderId ?? undefined,
    });

  /** Confirmação + lembrete simulados registrados na criação. */
  async function notifyReservationCreated(
    tenant: Tenant, config: ReservationConfig,
    reservation: Reservation,
  ) {
    const now = nowFn();
    await guestNotifier.reservationConfirmation(
      store, tenant.id, tenant.name, reservation, config.timezone, now);
    if (reservation.status === "pendente" ||
        reservation.status === "confirmada")
      await guestNotifier.reservationReminder(
        store, tenant.id, tenant.name, reservation, config, now);
  }

  async function requireReservation(
    tenantId: string, id: string,
  ): Promise<Reservation> {
    requireUuidId(id, "Reserva não encontrada");
    const reservation = await store.getReservation(tenantId, id);
    if (!reservation) throw notFound("Reserva não encontrada");
    return reservation;
  }
  async function requireWaitlistEntry(
    tenantId: string, id: string,
  ): Promise<WaitlistEntry> {
    requireUuidId(id, "Entrada da fila não encontrada");
    const entry = await store.getWaitlistEntry(tenantId, id);
    if (!entry) throw notFound("Entrada da fila não encontrada");
    return entry;
  }

  // Configuração (leitura ORDER_STAFF; escrita owner/manager).
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/reservations/config", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      const config = await loadReservationConfig(req.params.tenantId);
      return { config: publicReservationConfig(config) };
    },
  );

  app.put<{ Params: TenantParams }>(
    "/tenants/:tenantId/reservations/config", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = putReservationConfigSchema.parse(req.body ?? {});
      const current = await loadReservationConfig(req.params.tenantId);
      const merged = { ...current, ...body };
      if (merged.closesAt <= merged.opensAt)
        throw badRequest(
          "O fechamento das reservas precisa ser depois da abertura");
      if (merged.maxPartySize > merged.capacityPeople)
        throw badRequest(
          "O tamanho máximo do grupo não pode passar da capacidade " +
          "por janela");
      if (merged.minAdvanceMinutes > merged.maxAdvanceDays * 24 * 60)
        throw badRequest(
          "A antecedência mínima não pode passar da máxima");
      const saved = await store.upsertReservationSettings(
        req.params.tenantId, body);
      await store.audit(req.params.tenantId, user.id,
        "reservation_config.update", { fields: Object.keys(body) });
      return { config: publicReservationConfig(saved) };
    },
  );

  // Link público (reserva + fila da porta): token só na rotação.
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/reservations/public-token", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const config = await loadReservationConfig(req.params.tenantId);
      return { exists: Boolean(config.publicTokenHash) };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/reservations/public-token", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const token = newOpaqueToken(32);
      await store.setReservationPublicTokenHash(
        req.params.tenantId, hashOpaqueToken(token));
      await store.audit(req.params.tenantId, user.id,
        "reservation.public_token_rotate");
      return { token, path: `/reservar/${token}`, exists: true };
    },
  );

  // Agenda: ?date=YYYY-MM-DD (padrão hoje no fuso da casa) ou
  // ?from=&to= (agenda de vários dias); ?status= filtra.
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/reservations", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      const query = listReservationsQuerySchema.parse(req.query);
      const config = await loadReservationConfig(req.params.tenantId);
      await store.recordDueGuestReminders(req.params.tenantId, nowFn());
      const today = zonedDateStr(nowFn(), config.timezone);
      const fromDate = query.from ?? query.date ?? today;
      const toDate = query.to ?? query.date ?? today;
      if (toDate < fromDate)
        throw badRequest("Período inválido: fim antes do início");
      const from = zonedDateTimeUtc(fromDate, "00:00", config.timezone);
      const to = zonedDateTimeUtc(
        addDaysToDateStr(toDate, 1), "00:00", config.timezone);
      if (to.getTime() - from.getTime() > 62 * 24 * 3600 * 1000)
        throw badRequest("Período máximo de 62 dias por consulta");
      const reservations = await store.listReservations(
        req.params.tenantId, {
          from, to,
          statuses: query.status && query.status !== "all"
            ? [query.status] : undefined,
        });
      return {
        date: query.date ?? (query.from ? null : today),
        from: fromDate, to: toDate, timezone: config.timezone,
        reservations: await serializeReservations(
          req.params.tenantId, reservations, config),
      };
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/reservations", async (req, reply) => {
      const { user, membership, tenant } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = createReservationSchema.parse(req.body);
      if (body.overrideCapacity &&
          !MANAGER_STAFF.includes(membership.role))
        throw forbidden(
          "Só dono ou gerente pode reservar acima da capacidade");
      const config = await loadReservationConfig(req.params.tenantId);
      if (body.tableId)
        await requireTableInTenant(req.params.tenantId, body.tableId);
      const status = body.status ??
        (config.autoConfirm ? "confirmada" : "pendente");
      const trackingToken = newOpaqueToken(32);
      const reservation = await store.createReservation(
        req.params.tenantId, {
          reservedAt: body.reservedAt, partySize: body.partySize,
          customerName: body.name,
          phone: requireValidPhone(body.phone),
          status, tableId: body.tableId ?? null,
          code: newGuestCode("R"),
          trackingTokenHash: hashOpaqueToken(trackingToken),
          notes: body.notes ?? "", source: "staff",
          createdBy: user.id,
          confirmedAt: status === "confirmada" ? nowFn() : null,
        }, {
          capacityPeople: config.capacityPeople,
          durationMinutes: config.durationMinutes,
          overrideCapacity: Boolean(body.overrideCapacity),
        });
      await notifyReservationCreated(tenant, config, reservation);
      await store.audit(req.params.tenantId, user.id,
        "reservation.create", {
          reservationId: reservation.id, code: reservation.code,
          partySize: reservation.partySize, status,
          overrideCapacity: Boolean(body.overrideCapacity),
        });
      emitReservation(req.params.tenantId, reservation);
      const [view] = await serializeReservations(
        req.params.tenantId, [reservation], config);
      // Sem trackingPath: o link do cliente precisa do token público
      // da casa (só hash guardado); a equipe passa código/horário.
      return reply.status(201).send({ reservation: view, trackingToken });
    },
  );

  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/reservations/:id", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      const config = await loadReservationConfig(req.params.tenantId);
      await store.recordDueGuestReminders(req.params.tenantId, nowFn());
      const reservation = await requireReservation(
        req.params.tenantId, req.params.id);
      const [view] = await serializeReservations(
        req.params.tenantId, [reservation], config);
      const notifications = await store.listGuestNotifications(
        req.params.tenantId, { reservationId: reservation.id });
      return {
        reservation: view,
        notifications: notifications.map(publicGuestNotification),
      };
    },
  );

  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/reservations/:id", async (req) => {
      const { user, membership } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = patchReservationSchema.parse(req.body ?? {});
      if (body.overrideCapacity &&
          !MANAGER_STAFF.includes(membership.role))
        throw forbidden(
          "Só dono ou gerente pode reservar acima da capacidade");
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireReservation(
        req.params.tenantId, req.params.id);
      if (current.status !== "pendente" &&
          current.status !== "confirmada")
        throw conflict(
          "Só reserva pendente ou confirmada pode ser alterada");
      if (body.tableId)
        await requireTableInTenant(req.params.tenantId, body.tableId);
      const updated = await store.updateReservation(
        req.params.tenantId, current.id, {
          reservedAt: body.reservedAt, partySize: body.partySize,
          customerName: body.name,
          phone: body.phone ? requireValidPhone(body.phone) : undefined,
          notes: body.notes, tableId: body.tableId,
        }, {
          capacityPeople: config.capacityPeople,
          durationMinutes: config.durationMinutes,
          overrideCapacity: Boolean(body.overrideCapacity),
        });
      if (!updated) throw notFound("Reserva não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "reservation.update", {
          reservationId: updated.id,
          fields: Object.keys(body).filter(
            (k) => k !== "overrideCapacity"),
        });
      emitReservation(req.params.tenantId, updated);
      const [view] = await serializeReservations(
        req.params.tenantId, [updated], config);
      return { reservation: view };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/reservations/:id/confirm", async (req) => {
      const { user, tenant } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireReservation(
        req.params.tenantId, req.params.id);
      if (current.status === "confirmada") {
        const [view] = await serializeReservations(
          req.params.tenantId, [current], config);
        return { reservation: view };
      }
      if (current.status !== "pendente")
        throw conflict("Só reserva pendente pode ser confirmada");
      const updated = await store.updateReservation(
        req.params.tenantId, current.id,
        { status: "confirmada", confirmedAt: nowFn() },
        { capacityPeople: config.capacityPeople,
          durationMinutes: config.durationMinutes,
          overrideCapacity: true });
      if (!updated) throw notFound("Reserva não encontrada");
      await guestNotifier.reservationConfirmation(
        store, tenant.id, tenant.name, updated, config.timezone,
        nowFn());
      await store.audit(req.params.tenantId, user.id,
        "reservation.confirm", { reservationId: updated.id });
      emitReservation(req.params.tenantId, updated);
      const [view] = await serializeReservations(
        req.params.tenantId, [updated], config);
      return { reservation: view };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/reservations/:id/seat", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = seatGuestSchema.parse(req.body ?? {});
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireReservation(
        req.params.tenantId, req.params.id);
      const tableId = body.tableId ?? current.tableId;
      if (!tableId)
        throw badRequest("Escolha a mesa para sentar a reserva");
      await requireTableInTenant(req.params.tenantId, tableId);
      const seated = await store.seatReservation(
        req.params.tenantId, current.id,
        { tableId, waiterId: user.id, at: nowFn() });
      if (!seated) throw notFound("Reserva não encontrada");
      await store.cancelScheduledGuestReminders(
        req.params.tenantId, current.id);
      await store.audit(req.params.tenantId, user.id,
        "reservation.seat", {
          reservationId: current.id, tableId,
          orderId: seated.order.order.id,
        });
      emitReservation(req.params.tenantId, seated.reservation);
      events.emit("order.updated", req.params.tenantId, {
        orderId: seated.order.order.id, tableId,
      });
      events.emit("table.updated", req.params.tenantId, { tableId });
      const [view] = await serializeReservations(
        req.params.tenantId, [seated.reservation], config);
      return {
        reservation: view,
        order: publicOrderDetail(seated.order),
      };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/reservations/:id/no-show", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = noShowSchema.parse(req.body ?? {});
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireReservation(
        req.params.tenantId, req.params.id);
      if (current.status === "no_show") {
        const [view] = await serializeReservations(
          req.params.tenantId, [current], config);
        return { reservation: view };
      }
      if (current.status !== "pendente" &&
          current.status !== "confirmada")
        throw conflict("Só reserva ativa pode virar no-show");
      const toleranceUntil = new Date(
        current.reservedAt.getTime() +
          config.toleranceMinutes * 60_000);
      if (!body.force && nowFn().getTime() < toleranceUntil.getTime())
        throw conflict(
          `A tolerância de ${config.toleranceMinutes} min ainda não ` +
          "passou; aguarde ou confirme o no-show mesmo assim",
          { toleranceUntil: toleranceUntil.toISOString() });
      const updated = await store.updateReservation(
        req.params.tenantId, current.id,
        { status: "no_show", noShowAt: nowFn() },
        { capacityPeople: config.capacityPeople,
          durationMinutes: config.durationMinutes,
          overrideCapacity: true });
      if (!updated) throw notFound("Reserva não encontrada");
      await store.cancelScheduledGuestReminders(
        req.params.tenantId, current.id);
      await store.audit(req.params.tenantId, user.id,
        "reservation.no_show", {
          reservationId: current.id, force: Boolean(body.force),
        });
      emitReservation(req.params.tenantId, updated);
      const [view] = await serializeReservations(
        req.params.tenantId, [updated], config);
      return { reservation: view };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/reservations/:id/cancel", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = cancelGuestSchema.parse(req.body ?? {});
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireReservation(
        req.params.tenantId, req.params.id);
      if (current.status === "cancelada") {
        const [view] = await serializeReservations(
          req.params.tenantId, [current], config);
        return { reservation: view };
      }
      if (current.status !== "pendente" &&
          current.status !== "confirmada")
        throw conflict(
          "Reserva sentada ou no-show não pode ser cancelada");
      const updated = await store.updateReservation(
        req.params.tenantId, current.id, {
          status: "cancelada", cancelledAt: nowFn(),
          cancelReason: body.reason ?? null,
        }, { capacityPeople: config.capacityPeople,
             durationMinutes: config.durationMinutes,
             overrideCapacity: true });
      if (!updated) throw notFound("Reserva não encontrada");
      await store.cancelScheduledGuestReminders(
        req.params.tenantId, current.id);
      await store.audit(req.params.tenantId, user.id,
        "reservation.cancel", {
          reservationId: current.id, reason: body.reason ?? null,
        });
      emitReservation(req.params.tenantId, updated);
      const [view] = await serializeReservations(
        req.params.tenantId, [updated], config);
      return { reservation: view };
    },
  );

  // Fila de espera da equipe: posição/estimativa derivadas, resumo
  // do salão e sugestão quando a câmera aponta mesa vaga.
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/waitlist", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      const query = listWaitlistQuerySchema.parse(req.query);
      const config = await loadReservationConfig(req.params.tenantId);
      const [active, salon, alerts] = await Promise.all([
        store.listWaitlistEntries(
          req.params.tenantId, ACTIVE_WAITLIST_STATUSES),
        salonTablesContext(req.params.tenantId),
        store.listAlerts(req.params.tenantId,
          ["active", "acknowledged"]),
      ]);
      let entries = active;
      if (query.includeFinished === "true") {
        const today = zonedDateStr(nowFn(), config.timezone);
        const dayStart = zonedDateTimeUtc(
          today, "00:00", config.timezone);
        const finished = await store.listWaitlistEntries(
          req.params.tenantId, ["sentado", "cancelado"]);
        entries = [...active, ...finished
          .filter((e) => (e.seatedAt ?? e.cancelledAt ?? e.createdAt) >=
            dayStart)
          .sort((a, b) => b.updatedAt.getTime() -
            a.updatedAt.getTime())
          .slice(0, 30)];
      }
      const waiting = active
        .filter((e) => e.status === "aguardando").sort(byArrival);
      const freeTableAlerts = alerts
        .filter((a) => a.type === "mesa_vaga" && a.tableId)
        .map((a) => ({
          alertId: a.id, tableId: a.tableId,
          tableLabel: salon.labelOf(a.tableId),
          message: a.message,
          createdAt: a.createdAt.toISOString(),
        }));
      return {
        entries: await serializeWaitlist(
          req.params.tenantId, entries, config, salon),
        summary: {
          waiting: waiting.length,
          called: active.filter((e) => e.status === "chamado").length,
          freeTables: salon.freeTables,
          activeTables: salon.activeTables,
          nextEntryId: waiting[0]?.id ?? null,
        },
        freeTables: salon.freeTableList,
        // Sugestão câmera→fila: confirmação humana sempre.
        freeTableAlerts: config.waitlistEnabled && waiting.length > 0
          ? freeTableAlerts : [],
      };
    },
  );

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/waitlist", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = createWaitlistSchema.parse(req.body);
      const config = await loadReservationConfig(req.params.tenantId);
      const trackingToken = newOpaqueToken(32);
      const entry = await store.createWaitlistEntry(
        req.params.tenantId, {
          customerName: body.name,
          phone: body.phone ? requireValidPhone(body.phone) : null,
          partySize: body.partySize, source: "staff",
          code: newGuestCode("F"),
          trackingTokenHash: hashOpaqueToken(trackingToken),
          notes: body.notes ?? "", createdBy: user.id,
        });
      await store.audit(req.params.tenantId, user.id, "waitlist.create", {
        waitlistEntryId: entry.id, code: entry.code,
        partySize: entry.partySize,
      });
      emitWaitlist(req.params.tenantId, entry);
      const active = await store.listWaitlistEntries(
        req.params.tenantId, ACTIVE_WAITLIST_STATUSES);
      const views = await serializeWaitlist(
        req.params.tenantId, active, config);
      return reply.status(201).send({
        entry: views.find((v) => v.id === entry.id),
        trackingToken,
      });
    },
  );

  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/waitlist/:id", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = patchWaitlistSchema.parse(req.body ?? {});
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireWaitlistEntry(
        req.params.tenantId, req.params.id);
      if (current.status !== "aguardando" &&
          current.status !== "chamado")
        throw conflict("Só entrada ativa da fila pode ser alterada");
      const updated = await store.updateWaitlistEntry(
        req.params.tenantId, current.id, {
          customerName: body.name,
          phone: body.phone === undefined ? undefined
            : body.phone === null ? null
            : requireValidPhone(body.phone),
          partySize: body.partySize, notes: body.notes,
        });
      if (!updated) throw notFound("Entrada da fila não encontrada");
      await store.audit(req.params.tenantId, user.id, "waitlist.update", {
        waitlistEntryId: updated.id, fields: Object.keys(body),
      });
      emitWaitlist(req.params.tenantId, updated);
      const active = await store.listWaitlistEntries(
        req.params.tenantId, ACTIVE_WAITLIST_STATUSES);
      const views = await serializeWaitlist(
        req.params.tenantId, active, config);
      return { entry: views.find((v) => v.id === updated.id) };
    },
  );

  /** Chama (ou rechama) uma entrada: aviso simulado + tela da equipe. */
  async function callWaitlistEntry(
    tenant: Tenant, entry: WaitlistEntry, actorId: string,
    action: string, meta: Record<string, unknown> = {},
  ) {
    const updated = await store.updateWaitlistEntry(
      tenant.id, entry.id,
      { status: "chamado", calledAt: nowFn() });
    if (!updated) throw notFound("Entrada da fila não encontrada");
    await guestNotifier.waitlistCalled(
      store, tenant.id, tenant.name, updated, nowFn());
    await store.audit(tenant.id, actorId, action, {
      waitlistEntryId: updated.id, code: updated.code, ...meta,
    });
    emitWaitlist(tenant.id, updated);
    return updated;
  }

  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/waitlist/call-next", async (req) => {
      const { user, tenant } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = callNextSchema.parse(req.body ?? {});
      const config = await loadReservationConfig(req.params.tenantId);
      if (body.tableId)
        await requireTableInTenant(req.params.tenantId, body.tableId);
      const active = await store.listWaitlistEntries(
        req.params.tenantId, ACTIVE_WAITLIST_STATUSES);
      const next = active
        .filter((e) => e.status === "aguardando")
        .sort(byArrival)[0];
      if (!next) throw conflict("Ninguém aguardando na fila");
      const called = await callWaitlistEntry(
        tenant, next, user.id, "waitlist.call_next",
        { tableId: body.tableId ?? null });
      const refreshed = await store.listWaitlistEntries(
        req.params.tenantId, ACTIVE_WAITLIST_STATUSES);
      const views = await serializeWaitlist(
        req.params.tenantId, refreshed, config);
      return {
        entry: views.find((v) => v.id === called.id),
        tableId: body.tableId ?? null,
      };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/waitlist/:id/call", async (req) => {
      const { user, tenant } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireWaitlistEntry(
        req.params.tenantId, req.params.id);
      if (current.status !== "aguardando" &&
          current.status !== "chamado")
        throw conflict("Só quem aguarda ou já foi chamado pode ser chamado");
      const called = await callWaitlistEntry(
        tenant, current, user.id,
        current.status === "chamado"
          ? "waitlist.recall" : "waitlist.call");
      const active = await store.listWaitlistEntries(
        req.params.tenantId, ACTIVE_WAITLIST_STATUSES);
      const views = await serializeWaitlist(
        req.params.tenantId, active, config);
      return { entry: views.find((v) => v.id === called.id) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/waitlist/:id/requeue", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireWaitlistEntry(
        req.params.tenantId, req.params.id);
      if (current.status !== "chamado")
        throw conflict("Só quem foi chamado pode voltar para a fila");
      const updated = await store.updateWaitlistEntry(
        req.params.tenantId, current.id,
        { status: "aguardando", calledAt: null });
      if (!updated) throw notFound("Entrada da fila não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "waitlist.requeue", { waitlistEntryId: updated.id });
      emitWaitlist(req.params.tenantId, updated);
      const active = await store.listWaitlistEntries(
        req.params.tenantId, ACTIVE_WAITLIST_STATUSES);
      const views = await serializeWaitlist(
        req.params.tenantId, active, config);
      return { entry: views.find((v) => v.id === updated.id) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/waitlist/:id/seat", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = seatGuestSchema.parse(req.body ?? {});
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireWaitlistEntry(
        req.params.tenantId, req.params.id);
      if (!body.tableId)
        throw badRequest("Escolha a mesa para sentar quem saiu da fila");
      await requireTableInTenant(req.params.tenantId, body.tableId);
      const seated = await store.seatWaitlistEntry(
        req.params.tenantId, current.id,
        { tableId: body.tableId, waiterId: user.id, at: nowFn() });
      if (!seated) throw notFound("Entrada da fila não encontrada");
      await store.audit(req.params.tenantId, user.id, "waitlist.seat", {
        waitlistEntryId: current.id, tableId: body.tableId,
        orderId: seated.order.order.id,
      });
      emitWaitlist(req.params.tenantId, seated.entry);
      events.emit("order.updated", req.params.tenantId, {
        orderId: seated.order.order.id, tableId: body.tableId,
      });
      events.emit("table.updated", req.params.tenantId,
        { tableId: body.tableId });
      const [view] = await serializeWaitlist(
        req.params.tenantId, [seated.entry], config);
      return { entry: view, order: publicOrderDetail(seated.order) };
    },
  );

  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/waitlist/:id/cancel", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      cancelGuestSchema.parse(req.body ?? {});
      const config = await loadReservationConfig(req.params.tenantId);
      const current = await requireWaitlistEntry(
        req.params.tenantId, req.params.id);
      if (current.status === "cancelado") {
        const [view] = await serializeWaitlist(
          req.params.tenantId, [current], config);
        return { entry: view };
      }
      if (current.status !== "aguardando" &&
          current.status !== "chamado")
        throw conflict("Quem já sentou não sai da fila pelo cancelamento");
      const updated = await store.updateWaitlistEntry(
        req.params.tenantId, current.id,
        { status: "cancelado", cancelledAt: nowFn() });
      if (!updated) throw notFound("Entrada da fila não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "waitlist.cancel", { waitlistEntryId: updated.id });
      emitWaitlist(req.params.tenantId, updated);
      const [view] = await serializeWaitlist(
        req.params.tenantId, [updated], config);
      return { entry: view };
    },
  );

  // ---- Público: link de reserva + fila da porta (sem login) ----
  // Token inválido/suspenso = 404 genérico. Rate-limit por IP+token
  // e, na criação, por IP+telefone (anti-abuso). O cliente só
  // enxerga a própria reserva/fila pelo tracking token.
  async function resolvePublicReservations(token: string) {
    if (token.length < 10 || token.length > 200) throw notFound();
    const found = await store.findTenantByReservationPublicTokenHash(
      hashOpaqueToken(token));
    if (!found || found.tenant.status === "suspended") throw notFound();
    return found;
  }
  const publicReservationConfigView = (config: ReservationConfig) => ({
    reservationsEnabled: config.reservationsEnabled,
    waitlistEnabled: config.waitlistEnabled,
    autoConfirm: config.autoConfirm,
    slotMinutes: config.slotMinutes,
    opensAt: config.opensAt, closesAt: config.closesAt,
    timezone: config.timezone,
    minAdvanceMinutes: config.minAdvanceMinutes,
    maxAdvanceDays: config.maxAdvanceDays,
    durationMinutes: config.durationMinutes,
    toleranceMinutes: config.toleranceMinutes,
    maxPartySize: config.maxPartySize,
  });
  async function publicTenantSettingsView(tenant: Tenant) {
    const stored = await store.getTenantSettings(tenant.id);
    const settings = stored ??
      tenantSettingsDefaults(tenant.id, tenant.name);
    return {
      displayName: settings.displayName ?? tenant.name,
      accentColor: settings.accentColor,
      logoUrl: settings.logoUrl,
    };
  }
  async function waitlistPublicSummary(
    tenantId: string, config: ReservationConfig,
  ) {
    const [active, salon] = await Promise.all([
      store.listWaitlistEntries(tenantId, ACTIVE_WAITLIST_STATUSES),
      salonTablesContext(tenantId),
    ]);
    const waiting = active.filter((e) => e.status === "aguardando");
    return {
      waitingCount: waiting.length,
      calledCount: active.filter((e) => e.status === "chamado").length,
      estimatedWaitMinutes: estimatedWaitMinutes(
        waiting.length + 1, salon.freeTables, salon.activeTables,
        config.waitlistAvgTurnMinutes),
    };
  }

  app.get<{ Params: { token: string } }>(
    "/public/reservations/:token", async (req) => {
      checkPublicReadRate(req, req.params.token);
      const { tenant, settings } = await resolvePublicReservations(
        req.params.token);
      return {
        tenant: { name: tenant.name },
        settings: await publicTenantSettingsView(tenant),
        config: publicReservationConfigView(settings),
        waitlist: await waitlistPublicSummary(tenant.id, settings),
        serverNow: nowFn().toISOString(),
      };
    },
  );

  app.get<{ Params: { token: string } }>(
    "/public/reservations/:token/availability", async (req) => {
      checkPublicReadRate(req, req.params.token);
      const { tenant, settings } = await resolvePublicReservations(
        req.params.token);
      const query = availabilityQuerySchema.parse(req.query);
      const partySize = query.partySize ?? 2;
      if (partySize > settings.maxPartySize)
        throw badRequest(
          `Grupos de até ${settings.maxPartySize} pessoas pelo link; ` +
          "para grupos maiores, fale com a casa");
      const now = nowFn();
      if (!settings.reservationsEnabled ||
          !dateWithinAdvance(settings, query.date, now)) {
        return {
          date: query.date, timezone: settings.timezone,
          reservationsEnabled: settings.reservationsEnabled,
          withinAdvance: dateWithinAdvance(settings, query.date, now),
          slots: [],
        };
      }
      const dayStart = zonedDateTimeUtc(
        query.date, "00:00", settings.timezone);
      const reservations = await store.listReservations(tenant.id, {
        from: new Date(dayStart.getTime() - 12 * 3600 * 1000),
        to: new Date(dayStart.getTime() + 36 * 3600 * 1000),
        statuses: ["pendente", "confirmada"],
      });
      const slots = availabilitySlots(
        settings, query.date, reservations, partySize, now);
      return {
        date: query.date, timezone: settings.timezone,
        reservationsEnabled: true, withinAdvance: true,
        slots: slots.map((slot) => ({
          time: slot.time, startsAt: slot.startsAt.toISOString(),
          remainingPeople: slot.remainingPeople,
          available: slot.available, reason: slot.reason,
        })),
      };
    },
  );

  app.post<{ Params: { token: string } }>(
    "/public/reservations/:token/reservations", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const { tenant, settings } = await resolvePublicReservations(
        req.params.token);
      const body = publicReservationSchema.parse(req.body);
      const phone = requireValidPhone(body.phone);
      if (!settings.reservationsEnabled)
        throw conflict(
          "A casa não está aceitando reservas pelo link no momento");
      if (body.partySize > settings.maxPartySize)
        throw badRequest(
          `Grupos de até ${settings.maxPartySize} pessoas pelo link; ` +
          "para grupos maiores, fale com a casa");
      const problem = reservationTimeProblem(
        settings, body.reservedAt, nowFn());
      if (problem) throw badRequest(problem);
      // Anti-abuso conta tentativa válida (erro de validação não
      // trava quem só errou o horário); o teto por IP+token acima
      // continua valendo p/ qualquer requisição.
      checkRate(
        `public-reservation:${req.ip}:${hashOpaqueToken(phone)}`,
        5, 15 * 60 * 1000);
      const status = settings.autoConfirm ? "confirmada" : "pendente";
      const trackingToken = newOpaqueToken(32);
      const reservation = await store.createReservation(tenant.id, {
        reservedAt: body.reservedAt, partySize: body.partySize,
        customerName: body.name, phone, status, tableId: null,
        code: newGuestCode("R"),
        trackingTokenHash: hashOpaqueToken(trackingToken),
        notes: body.notes ?? "", source: "public", createdBy: null,
        confirmedAt: status === "confirmada" ? nowFn() : null,
      }, {
        capacityPeople: settings.capacityPeople,
        durationMinutes: settings.durationMinutes,
      });
      await notifyReservationCreated(tenant, settings, reservation);
      await store.audit(tenant.id, null, "reservation.public_create", {
        reservationId: reservation.id, code: reservation.code,
        partySize: reservation.partySize, status,
      });
      emitReservation(tenant.id, reservation);
      const [view] = await serializeReservations(
        tenant.id, [reservation], settings);
      return reply.status(201).send({
        reservation: view, trackingToken,
        trackingPath:
          `/reservar/${req.params.token}/acompanhar/${trackingToken}`,
      });
    },
  );

  async function resolveTrackedReservation(
    token: string, trackingToken: string,
  ) {
    const { tenant, settings } = await resolvePublicReservations(token);
    if (trackingToken.length < 10 || trackingToken.length > 200)
      throw notFound();
    const reservation = await store.findReservationByTrackingHash(
      tenant.id, hashOpaqueToken(trackingToken));
    if (!reservation) throw notFound();
    return { tenant, settings, reservation };
  }

  app.get<{ Params: { token: string; trackingToken: string } }>(
    "/public/reservations/:token/reservations/:trackingToken",
    async (req) => {
      checkPublicReadRate(req, req.params.token);
      const { tenant, settings, reservation } =
        await resolveTrackedReservation(
          req.params.token, req.params.trackingToken);
      await store.recordDueGuestReminders(tenant.id, nowFn());
      const [view] = await serializeReservations(
        tenant.id, [reservation], settings);
      return {
        tenant: { name: tenant.name },
        settings: await publicTenantSettingsView(tenant),
        reservation: view,
        toleranceMinutes: settings.toleranceMinutes,
        timezone: settings.timezone,
      };
    },
  );

  app.post<{ Params: { token: string; trackingToken: string } }>(
    "/public/reservations/:token/reservations/:trackingToken/cancel",
    async (req) => {
      checkPublicRate(req, req.params.token);
      const { tenant, settings, reservation } =
        await resolveTrackedReservation(
          req.params.token, req.params.trackingToken);
      if (reservation.status === "cancelada") {
        const [view] = await serializeReservations(
          tenant.id, [reservation], settings);
        return { reservation: view };
      }
      if (reservation.status !== "pendente" &&
          reservation.status !== "confirmada")
        throw conflict(
          "Esta reserva não pode mais ser cancelada pelo link; " +
          "fale com a casa");
      const updated = await store.updateReservation(
        tenant.id, reservation.id, {
          status: "cancelada", cancelledAt: nowFn(),
          cancelReason: "Cancelada pelo cliente no link",
        }, { capacityPeople: settings.capacityPeople,
             durationMinutes: settings.durationMinutes,
             overrideCapacity: true });
      if (!updated) throw notFound();
      await store.cancelScheduledGuestReminders(
        tenant.id, reservation.id);
      await store.audit(tenant.id, null, "reservation.public_cancel", {
        reservationId: reservation.id,
      });
      emitReservation(tenant.id, updated);
      const [view] = await serializeReservations(
        tenant.id, [updated], settings);
      return { reservation: view };
    },
  );

  app.post<{ Params: { token: string } }>(
    "/public/reservations/:token/waitlist", async (req, reply) => {
      checkPublicRate(req, req.params.token);
      const { tenant, settings } = await resolvePublicReservations(
        req.params.token);
      const body = publicWaitlistSchema.parse(req.body);
      const phone = requireValidPhone(body.phone);
      if (!settings.waitlistEnabled)
        throw conflict("A fila de espera está desligada no momento");
      if (body.partySize > settings.maxPartySize)
        throw badRequest(
          `Grupos de até ${settings.maxPartySize} pessoas pela fila ` +
          "virtual; procure a equipe na porta");
      checkRate(
        `public-waitlist:${req.ip}:${hashOpaqueToken(phone)}`,
        5, 15 * 60 * 1000);
      const trackingToken = newOpaqueToken(32);
      const entry = await store.createWaitlistEntry(tenant.id, {
        customerName: body.name, phone, partySize: body.partySize,
        source: "public", code: newGuestCode("F"),
        trackingTokenHash: hashOpaqueToken(trackingToken),
        notes: body.notes ?? "", createdBy: null,
      });
      await store.audit(tenant.id, null, "waitlist.public_create", {
        waitlistEntryId: entry.id, code: entry.code,
        partySize: entry.partySize,
      });
      emitWaitlist(tenant.id, entry);
      const active = await store.listWaitlistEntries(
        tenant.id, ACTIVE_WAITLIST_STATUSES);
      const views = await serializeWaitlist(tenant.id, active, settings);
      return reply.status(201).send({
        entry: views.find((v) => v.id === entry.id),
        trackingToken,
        trackingPath:
          `/reservar/${req.params.token}/fila/${trackingToken}`,
      });
    },
  );

  async function resolveTrackedWaitlist(
    token: string, trackingToken: string,
  ) {
    const { tenant, settings } = await resolvePublicReservations(token);
    if (trackingToken.length < 10 || trackingToken.length > 200)
      throw notFound();
    const entry = await store.findWaitlistEntryByTrackingHash(
      tenant.id, hashOpaqueToken(trackingToken));
    if (!entry) throw notFound();
    return { tenant, settings, entry };
  }

  app.get<{ Params: { token: string; trackingToken: string } }>(
    "/public/reservations/:token/waitlist/:trackingToken",
    async (req) => {
      checkPublicReadRate(req, req.params.token);
      const { tenant, settings, entry } = await resolveTrackedWaitlist(
        req.params.token, req.params.trackingToken);
      const active = await store.listWaitlistEntries(
        tenant.id, ACTIVE_WAITLIST_STATUSES);
      const all = active.some((e) => e.id === entry.id)
        ? active : [...active, entry];
      const views = await serializeWaitlist(tenant.id, all, settings);
      return {
        tenant: { name: tenant.name },
        settings: await publicTenantSettingsView(tenant),
        entry: views.find((v) => v.id === entry.id),
        waitlist: await waitlistPublicSummary(tenant.id, settings),
      };
    },
  );

  app.post<{ Params: { token: string; trackingToken: string } }>(
    "/public/reservations/:token/waitlist/:trackingToken/cancel",
    async (req) => {
      checkPublicRate(req, req.params.token);
      const { tenant, settings, entry } = await resolveTrackedWaitlist(
        req.params.token, req.params.trackingToken);
      if (entry.status === "cancelado") {
        const [view] = await serializeWaitlist(
          tenant.id, [entry], settings);
        return { entry: view };
      }
      if (entry.status !== "aguardando" && entry.status !== "chamado")
        throw conflict("Você já foi sentado; bom apetite!");
      const updated = await store.updateWaitlistEntry(
        tenant.id, entry.id,
        { status: "cancelado", cancelledAt: nowFn() });
      if (!updated) throw notFound();
      await store.audit(tenant.id, null, "waitlist.public_cancel", {
        waitlistEntryId: entry.id,
      });
      emitWaitlist(tenant.id, updated);
      const [view] = await serializeWaitlist(
        tenant.id, [updated], settings);
      return { entry: view };
    },
  );


  // ---- Fidelidade e cupons (0018) ----
  // Gerir: owner/manager (senha completa; PIN bloqueado no
  // pinBlockedPath). Aplicar: ORDER_STAFF (caixa/garçom inclusive).
  // Cozinha: 403 em tudo. Auditoria sem telefone/código em claro.
  async function loadLoyaltyConfig(
    tenantId: string,
  ): Promise<LoyaltyConfig> {
    const stored = await store.getLoyaltySettings(tenantId);
    return stored ?? loyaltySettingsDefaults(tenantId);
  }
  const couponInputOf = (
    body: z.infer<typeof createCouponSchema>, createdBy: string,
  ) => ({
    code: normalizeCouponCode(body.code),
    description: body.description ?? "",
    discountType: body.discountType,
    discountValue: body.discountValue,
    minOrderCents: body.minOrderCents ?? 0,
    startsAt: body.startsAt ?? null,
    endsAt: body.endsAt ?? null,
    totalLimit: body.totalLimit ?? null,
    perCustomerLimit: body.perCustomerLimit ?? null,
    firstPurchaseOnly: body.firstPurchaseOnly ?? false,
    birthdayOnly: body.birthdayOnly ?? false,
    birthdayWindow: body.birthdayWindow ?? "month" as const,
    channels: body.channels ?? [...BENEFIT_CHANNELS],
    restrictedPhone: body.restrictedPhone
      ? requireValidPhone(body.restrictedPhone) : null,
    active: body.active ?? true,
    createdBy,
  });

  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/config", async (req) => {
      await requireRoles(req, req.params.tenantId, ORDER_STAFF);
      const config = await loadLoyaltyConfig(req.params.tenantId);
      return { config: publicLoyaltyConfig(config) };
    },
  );
  app.put<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/config", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = putLoyaltyConfigSchema.parse(req.body ?? {});
      const saved = await store.upsertLoyaltySettings(
        req.params.tenantId, body);
      await store.audit(req.params.tenantId, user.id,
        "loyalty_config.update", { fields: Object.keys(body) });
      return { config: publicLoyaltyConfig(saved) };
    },
  );
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/public-token", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const config = await loadLoyaltyConfig(req.params.tenantId);
      return { exists: Boolean(config.publicTokenHash) };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/public-token", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const token = newOpaqueToken(32);
      await store.setLoyaltyPublicTokenHash(
        req.params.tenantId, hashOpaqueToken(token));
      await store.audit(req.params.tenantId, user.id,
        "loyalty.public_token_rotate");
      return { token, path: `/fidelidade/${token}`, exists: true };
    },
  );

  // Cupons CRUD (gestão).
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/coupons", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const coupons = await store.listCoupons(req.params.tenantId);
      return { coupons: coupons.map(publicCoupon) };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/coupons", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = createCouponSchema.parse(req.body ?? {});
      const coupon = await store.createCoupon(
        req.params.tenantId, couponInputOf(body, user.id));
      await store.audit(req.params.tenantId, user.id,
        "coupon.create", { couponId: coupon.id, code: coupon.code });
      return reply.status(201).send({ coupon: publicCoupon(coupon) });
    },
  );
  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/loyalty/coupons/:id", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cupom não encontrado");
      const body = patchCouponSchema.parse(req.body ?? {});
      const current = await store.getCoupon(
        req.params.tenantId, req.params.id);
      if (!current) throw notFound("Cupom não encontrado");
      // Validação cruzada com o estado atual (percentual/validade).
      const mergedType = body.discountType ?? current.discountType;
      const mergedValue = body.discountValue ?? current.discountValue;
      if (mergedType === "percent" && mergedValue > 100)
        throw badRequest("Cupom percentual vai até 100%");
      const startsAt = body.startsAt !== undefined
        ? body.startsAt : current.startsAt;
      const endsAt = body.endsAt !== undefined
        ? body.endsAt : current.endsAt;
      if (startsAt && endsAt && endsAt <= startsAt)
        throw badRequest(
          "Validade final precisa ser depois do início");
      const coupon = await store.updateCoupon(
        req.params.tenantId, req.params.id, {
          ...body,
          ...(body.code
            ? { code: normalizeCouponCode(body.code) } : {}),
          ...(body.restrictedPhone !== undefined
            ? { restrictedPhone: body.restrictedPhone
                ? requireValidPhone(body.restrictedPhone) : null }
            : {}),
        });
      if (!coupon) throw notFound("Cupom não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "coupon.update",
        { couponId: coupon.id, fields: Object.keys(body) });
      return { coupon: publicCoupon(coupon) };
    },
  );
  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/loyalty/coupons/:id", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cupom não encontrado");
      const deleted = await store.deleteCoupon(
        req.params.tenantId, req.params.id);
      if (!deleted) throw notFound("Cupom não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "coupon.delete", { couponId: req.params.id });
      return reply.status(204).send();
    },
  );

  // Clientes de fidelidade (gestão): saldo, histórico, ajuste.
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/accounts", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const query = listLoyaltyAccountsQuerySchema.parse(req.query);
      await store.expireLoyaltyPoints(req.params.tenantId, nowFn());
      const accounts = await store.listLoyaltyAccounts(
        req.params.tenantId, { q: query.q });
      return { accounts: accounts.map(publicLoyaltyAccount) };
    },
  );
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/accounts", async (req, reply) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      const body = createLoyaltyAccountSchema.parse(req.body ?? {});
      const accessCode = newAccessCode();
      const account = await store.createLoyaltyAccount(
        req.params.tenantId, {
          phone: requireValidPhone(body.phone),
          name: body.name ?? null, birthday: body.birthday ?? null,
          accessCodeHash: hashOpaqueToken(accessCode),
        });
      await store.audit(req.params.tenantId, user.id,
        "loyalty_account.create", { accountId: account.id });
      // Código em claro só nesta resposta, p/ entregar ao cliente.
      return reply.status(201).send({
        account: publicLoyaltyAccount(account), accessCode,
      });
    },
  );
  app.get<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/loyalty/accounts/:id", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cliente não encontrado");
      await store.expireLoyaltyPoints(
        req.params.tenantId, nowFn(), req.params.id);
      const account = await store.getLoyaltyAccount(
        req.params.tenantId, req.params.id);
      if (!account) throw notFound("Cliente não encontrado");
      const movements = await store.listLoyaltyMovements(
        req.params.tenantId, account.id, 100);
      return {
        account: publicLoyaltyAccount(account),
        movements: movements.map(publicLoyaltyMovement),
      };
    },
  );
  app.patch<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/loyalty/accounts/:id", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cliente não encontrado");
      const body = patchLoyaltyAccountSchema.parse(req.body ?? {});
      const account = await store.updateLoyaltyAccount(
        req.params.tenantId, req.params.id, body);
      if (!account) throw notFound("Cliente não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "loyalty_account.update",
        { accountId: account.id, fields: Object.keys(body) });
      return { account: publicLoyaltyAccount(account) };
    },
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/loyalty/accounts/:id/adjust",
    async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cliente não encontrado");
      const body = adjustPointsSchema.parse(req.body ?? {});
      const result = await store.adjustLoyaltyPoints(
        req.params.tenantId, req.params.id, {
          points: body.points, reason: body.reason,
          actorId: user.id, at: nowFn(),
        });
      if (!result) throw notFound("Cliente não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "loyalty_points.adjust",
        { accountId: req.params.id, points: body.points,
          reason: body.reason });
      return {
        account: publicLoyaltyAccount(result.account),
        movement: publicLoyaltyMovement(result.movement),
      };
    },
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/loyalty/accounts/:id/access-code",
    async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cliente não encontrado");
      const accessCode = newAccessCode();
      const account = await store.setLoyaltyAccessCodeHash(
        req.params.tenantId, req.params.id,
        hashOpaqueToken(accessCode));
      if (!account) throw notFound("Cliente não encontrado");
      await store.audit(req.params.tenantId, user.id,
        "loyalty_account.access_code_reset",
        { accountId: account.id });
      return {
        account: publicLoyaltyAccount(account), accessCode,
      };
    },
  );

  // Clientes sumidos + cupom de retorno único (gestão).
  app.get<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/lapsed", async (req) => {
      await requireRoles(req, req.params.tenantId, MANAGER_STAFF);
      const query = lapsedQuerySchema.parse(req.query);
      const days = query.days ?? 30;
      const accounts = await store.listLapsedLoyaltyAccounts(
        req.params.tenantId, days, nowFn());
      return {
        days,
        accounts: accounts.map((a) => ({
          ...publicLoyaltyAccount(a),
          daysSinceLastPurchase: a.lastPurchaseAt
            ? Math.floor((nowFn().getTime() -
                a.lastPurchaseAt.getTime()) / (24 * 3600 * 1000))
            : null,
        })),
      };
    },
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/loyalty/accounts/:id/return-coupon",
    async (req, reply) => {
      const { user, tenant } = await requireRoles(
        req, req.params.tenantId, MANAGER_STAFF);
      requireUuidId(req.params.id, "Cliente não encontrado");
      const body = returnCouponSchema.parse(req.body ?? {});
      const account = await store.getLoyaltyAccount(
        req.params.tenantId, req.params.id);
      if (!account) throw notFound("Cliente não encontrado");
      const validDays = body.validDays ?? 30;
      let coupon: Coupon | null = null;
      for (let attempt = 0; attempt < 5 && !coupon; attempt++) {
        try {
          coupon = await store.createCoupon(req.params.tenantId, {
            code: newReturnCouponCode(),
            description: "Cupom de retorno (cliente sumido)",
            discountType: body.discountType ?? "percent",
            discountValue: body.discountValue ?? 15,
            minOrderCents: body.minOrderCents ?? 0,
            startsAt: nowFn(),
            endsAt: new Date(
              nowFn().getTime() + validDays * 24 * 3600 * 1000),
            totalLimit: 1, perCustomerLimit: 1,
            firstPurchaseOnly: false, birthdayOnly: false,
            birthdayWindow: "month",
            channels: body.channels ?? [...BENEFIT_CHANNELS],
            restrictedPhone: account.phone,
            active: true, createdBy: user.id,
          });
        } catch (err) {
          if (attempt === 4) throw err;
        }
      }
      await store.audit(req.params.tenantId, user.id,
        "coupon.return_create",
        { couponId: coupon!.id, accountId: account.id });
      const discountLabel = coupon!.discountType === "percent"
        ? `${coupon!.discountValue}% de desconto`
        : `R$ ${(coupon!.discountValue / 100)
            .toFixed(2).replace(".", ",")} de desconto`;
      const firstName = account.name?.split(" ")[0] ?? "";
      const message =
        `Oi${firstName ? `, ${firstName}` : ""}! Sentimos sua falta ` +
        `no ${tenant.name}. Preparamos um cupom só seu: ` +
        `${coupon!.code} (${discountLabel}), válido por ` +
        `${validDays} dias. É só informar seu telefone e o cupom ` +
        `na próxima compra. Te esperamos!`;
      return reply.status(201).send({
        coupon: publicCoupon(coupon!), message,
      });
    },
  );

  // Preview p/ equipe aplicar (caixa/garçom): valida sem gravar.
  app.post<{ Params: TenantParams }>(
    "/tenants/:tenantId/loyalty/preview", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      const body = previewBenefitsSchema.parse(req.body ?? {});
      let baseCents = body.subtotalCents ?? 0;
      let channel: BenefitChannel = body.channel ?? "salao";
      let excludeOrderId: string | null = null;
      if (body.orderId) {
        const view = await store.getOrder(
          req.params.tenantId, body.orderId);
        if (!view) throw notFound("Comanda não encontrada");
        baseCents = benefitBaseForOrder(view);
        channel = body.channel ?? channelForOrder(view.order);
        excludeOrderId = view.order.id;
      }
      const benefits = buildBenefits(body, channel, user.id);
      if (!benefits)
        throw badRequest(
          "Informe telefone, cupom ou pontos para conferir");
      const quote = await store.previewOrderBenefits(
        req.params.tenantId,
        { benefits, baseCents, excludeOrderId });
      const config = await loadLoyaltyConfig(req.params.tenantId);
      return {
        quote: publicBenefitQuote(quote),
        baseCents,
        pointsToEarnEstimate: earnPointsFor(
          config, Math.max(0, baseCents - quote.totalDiscountCents)),
      };
    },
  );

  // Aplicar/remover benefício e identificar cliente na comanda
  // (garçom/caixa aplicam; cozinha não).
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/benefits", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const body = benefitRequestSchema.parse(req.body ?? {});
      const view = await store.getOrder(
        req.params.tenantId, req.params.id);
      if (!view) throw notFound("Comanda não encontrada");
      const benefits = buildBenefits(
        body, channelForOrder(view.order), user.id);
      if (!benefits ||
          (!benefits.couponCode && benefits.redeemPoints <= 0))
        throw badRequest("Informe um cupom ou pontos para aplicar");
      const updated = await store.applyOrderBenefits(
        req.params.tenantId, req.params.id,
        { benefits, baseCents: benefitBaseForOrder(view) });
      if (!updated) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "order.benefits_apply",
        { orderId: req.params.id,
          couponCode: updated.order.couponCode,
          couponDiscountCents: updated.order.couponDiscountCents,
          loyaltyPointsRedeemed:
            updated.order.loyaltyPointsRedeemed,
          loyaltyDiscountCents: updated.order.loyaltyDiscountCents });
      events.emit("order.updated", req.params.tenantId,
        { orderId: req.params.id,
          tableId: updated.order.tableId ?? undefined });
      return { order: publicOrderDetail(updated) };
    },
  );
  app.delete<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/benefits", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const updated = await store.removeOrderBenefits(
        req.params.tenantId, req.params.id,
        { actorId: user.id, at: nowFn() });
      if (!updated) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "order.benefits_remove", { orderId: req.params.id });
      events.emit("order.updated", req.params.tenantId,
        { orderId: req.params.id,
          tableId: updated.order.tableId ?? undefined });
      return { order: publicOrderDetail(updated) };
    },
  );
  app.post<{ Params: TenantResourceParams }>(
    "/tenants/:tenantId/orders/:id/identify", async (req) => {
      const { user } = await requireRoles(
        req, req.params.tenantId, ORDER_STAFF);
      requireUuidId(req.params.id, "Comanda não encontrada");
      const body = identifyCustomerSchema.parse(req.body ?? {});
      const result = await store.identifyOrderCustomer(
        req.params.tenantId, req.params.id, {
          phone: requireValidPhone(body.phone),
          name: body.name ?? null, birthday: body.birthday ?? null,
          revealAccessCode: true, at: nowFn(),
        });
      if (!result) throw notFound("Comanda não encontrada");
      await store.audit(req.params.tenantId, user.id,
        "order.identify",
        { orderId: req.params.id, accountId: result.account.id,
          created: result.created });
      events.emit("order.updated", req.params.tenantId,
        { orderId: req.params.id,
          tableId: result.order.order.tableId ?? undefined });
      return {
        order: publicOrderDetail(result.order),
        account: publicLoyaltyAccount(result.account),
        accessCode: result.accessCode, created: result.created,
      };
    },
  );

  // ---- Público: consulta de saldo (telefone + código) ----
  // Token da casa no link; saldo NUNCA só com telefone. Erro
  // genérico p/ telefone/código errados + rate-limit de falhas.
  async function resolvePublicLoyalty(token: string) {
    if (token.length < 10 || token.length > 200) throw notFound();
    const found = await store.findTenantByLoyaltyPublicTokenHash(
      hashOpaqueToken(token));
    if (!found || found.tenant.status === "suspended")
      throw notFound();
    return found;
  }
  app.get<{ Params: { token: string } }>(
    "/public/loyalty/:token", async (req) => {
      checkPublicReadRate(req, req.params.token);
      const { tenant, settings } = await resolvePublicLoyalty(
        req.params.token);
      const tenantSettings = await store.getTenantSettings(tenant.id);
      return {
        tenant: {
          name: tenantSettings?.displayName ?? tenant.name,
          logoUrl: tenantSettings?.logoUrl ?? null,
          accentColor: tenantSettings?.accentColor ?? null,
        },
        loyalty: publicLoyaltyRules(settings),
      };
    },
  );
  app.post<{ Params: { token: string } }>(
    "/public/loyalty/:token/balance", async (req) => {
      checkPublicRate(req, req.params.token);
      const { tenant, settings } = await resolvePublicLoyalty(
        req.params.token);
      const body = publicBalanceSchema.parse(req.body ?? {});
      const phone = normalizePhone(body.phone);
      const failKey =
        `loyalty-balance:${req.ip}:${tenant.id}:${phone}`;
      if (rateExceeded(failKey, 10))
        throw rateLimited(
          "Muitas tentativas; tente novamente em alguns instantes");
      let account: LoyaltyAccount;
      try {
        account = await verifyLoyaltyAccessCode(
          tenant.id, phone, body.code);
      } catch (err) {
        recordRate(failKey, 15 * 60 * 1000);
        throw err;
      }
      const movements = await store.listLoyaltyMovements(
        tenant.id, account.id, 20);
      const nextExpiry = movements
        .filter((m) => m.remainingPoints > 0 && m.expiresAt)
        .sort((a, b) =>
          a.expiresAt!.getTime() - b.expiresAt!.getTime())[0];
      return {
        tenant: { name: tenant.name },
        loyalty: publicLoyaltyRules(settings),
        account: {
          name: account.name,
          pointsBalance: account.pointsBalance,
          pointsValueCents:
            account.pointsBalance * settings.pointValueCents,
          purchasesCount: account.purchasesCount,
          lastPurchaseAt: iso(account.lastPurchaseAt),
          nextExpiryAt: iso(nextExpiry?.expiresAt ?? null),
          nextExpiryPoints: nextExpiry?.remainingPoints ?? null,
        },
        movements: movements.map((m) => ({
          type: m.type, points: m.points,
          balanceAfter: m.balanceAfter,
          expiresAt: iso(m.expiresAt),
          createdAt: m.createdAt.toISOString(),
        })),
      };
    },
  );


  return app;
}
