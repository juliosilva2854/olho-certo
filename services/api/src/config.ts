export interface ServerConfig {
  port: number;
  host: string;
  jwtSecret: string;
  databaseUrl: string | null;
  allowMemoryStore: boolean;
  corsOrigins: string[];
  pixWebhookSecret?: string;
  /** Segredo HMAC do webhook de delivery (env DELIVERY_WEBHOOK_SECRET). */
  deliveryWebhookSecret?: string;
  /** Segredo HMAC do webhook de cobrança da assinatura. */
  billingWebhookSecret?: string;
  /** Varredura da régua de cobrança (segundos); 0 desliga. */
  billingScanSeconds: number;
  /** E-mails promovidos a admin da plataforma (fase 5). */
  platformAdminEmails: string[];
  /** Base do web p/ links de e-mail (recuperação de senha). */
  appBaseUrl?: string;
  /**
   * Base pública do web p/ links gerados (QR, delivery, convite).
   * Env PUBLIC_BASE_URL (domínio em produção) tem prioridade sobre
   * APP_BASE_URL; sem nenhuma, o web usa o IP da rede local em dev.
   */
  publicBaseUrl?: string;
  nodeEnv?: string;
  /**
   * Varredura periódica do motor de alertas (segundos).
   * Env ALERT_SCAN_SECONDS; padrão 60; 0 desliga.
   */
  alertScanSeconds: number;
  /**
   * Chave (material) p/ cifrar o segredo TOTP do admin em repouso
   * (env TOTP_ENCRYPTION_KEY). Ausente = deriva do JWT_SECRET.
   * Trocar a chave invalida o segredo guardado (recuperação vale).
   */
  totpEncryptionKey?: string;
  /** Poda de retenção LGPD: varredura em segundos (0 desliga). */
  retentionScanSeconds: number;
  /** Dias de retenção de occupancy_events (padrão 90). */
  occupancyRetentionDays: number;
  /** Dias de retenção de alertas resolvidos (padrão 180). */
  resolvedAlertRetentionDays: number;
  /** Dias de retenção da auditoria (padrão 365). */
  auditRetentionDays: number;
  /**
   * Confiar no X-Forwarded-For (env TRUST_PROXY: "1" = 1 hop,
   * número = hops, "loopback" = só proxy local). Ausente/false =
   * não confiar: req.ip é o IP da conexão. Ligar SÓ atrás de proxy
   * reverso próprio — senão o cliente forja o IP e fura rate-limit.
   */
  trustProxy?: boolean | number | string;
}

/**
 * Segredo conhecido/padrão? (exemplo do .env.example, sandbox
 * documentado, placeholder "troque...", dev-only). Em produção a
 * API recusa subir com um destes — segredo público assina token e
 * webhook de qualquer um.
 */
const WEAK_SECRET_PATTERN =
  /sandbox|example|exemplo|troque|change[-_ ]?me|placeholder|dev[-_ ]?only|nao[-_ ]?usar|não[-_ ]?usar|your[-_ ]?(secret|key)|segredo[-_ ]?(de[-_ ]?)?(teste|dev|exemplo)|olho[-_ ]?certo[-_ ]?(dev|teste|sandbox)/i;

function assertStrongSecret(
  name: string, value: string | undefined, minLength: number,
): void {
  if (value === undefined) return;
  if (value.length < minLength)
    throw new Error(
      `${name} forte (${minLength}+ caracteres) é obrigatório em produção`);
  if (WEAK_SECRET_PATTERN.test(value))
    throw new Error(
      `${name} parece ser o valor de exemplo/sandbox/documentado; ` +
      `gere um segredo próprio (ex.: openssl rand -hex 32) em produção`);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const isProduction = env.NODE_ENV === "production";
  const jwtSecret = env.JWT_SECRET ?? "";
  if (isProduction) {
    // Fail-fast: produção não sobe com segredo fraco, de exemplo ou
    // sandbox (JWT assina access/PIN/impersonação/SSE; webhook
    // assina confirmação de pagamento/cobrança/delivery).
    assertStrongSecret("JWT_SECRET", jwtSecret, 32);
    assertStrongSecret(
      "PIX_WEBHOOK_SECRET", env.PIX_WEBHOOK_SECRET || undefined, 16);
    assertStrongSecret(
      "DELIVERY_WEBHOOK_SECRET",
      env.DELIVERY_WEBHOOK_SECRET || undefined, 16);
    assertStrongSecret(
      "BILLING_WEBHOOK_SECRET",
      env.BILLING_WEBHOOK_SECRET || undefined, 16);
    assertStrongSecret(
      "TOTP_ENCRYPTION_KEY", env.TOTP_ENCRYPTION_KEY || undefined, 32);
    if ((env.CORS_ORIGINS ?? "").split(",")
        .some((o) => o.trim() === "*"))
      throw new Error(
        "CORS_ORIGINS não pode ser \"*\" em produção; " +
        "liste a origem exata do web");
  }
  const port = Number(env.PORT ?? 3333);
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error(`PORT inválida: "${env.PORT}" (use 1–65535)`);
  return {
    port,
    host: env.HOST ?? "0.0.0.0",
    jwtSecret: jwtSecret || "dev-only-secret-nao-usar-em-producao",
    databaseUrl: env.DATABASE_URL ?? null,
    allowMemoryStore: env.ALLOW_MEMORY_STORE === "1",
    // Origens do web autorizadas via CORS, separadas por vírgula.
    corsOrigins: (env.CORS_ORIGINS ?? "http://localhost:5173")
      .split(",").map((o) => o.trim()).filter(Boolean),
    // Segredo HMAC do webhook Pix; sem ele, só o provedor simulado
    // aceita webhook (com o segredo sandbox documentado).
    pixWebhookSecret: env.PIX_WEBHOOK_SECRET || undefined,
    // Sem ele, o webhook de delivery aceita o segredo sandbox
    // documentado e marca o pedido como sandbox (fase 6 simulada).
    deliveryWebhookSecret: env.DELIVERY_WEBHOOK_SECRET || undefined,
    // Sem ele, o webhook de cobrança aceita o segredo sandbox
    // documentado (cobrança simulada; ver src/billing.ts).
    billingWebhookSecret: env.BILLING_WEBHOOK_SECRET || undefined,
    // Régua de cobrança: varredura a cada N segundos (padrão 1h;
    // trial/fatura vencem em dias, não precisa ser frequente).
    billingScanSeconds: (() => {
      const raw = env.BILLING_SCAN_SECONDS;
      if (raw === undefined || raw.trim() === "") return 3600;
      const parsed = Number(raw);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 3600;
    })(),
    // Bootstrap do admin da plataforma: lista separada por vírgula,
    // case-insensitive, aplicada no cadastro e no login (promove
    // platform_role='admin'). Não há endpoint público p/ virar admin;
    // tirar o e-mail da lista NÃO rebaixa quem já foi promovido.
    platformAdminEmails: (env.PLATFORM_ADMIN_EMAILS ?? "")
      .split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
    // .env antigo trazia APP_BASE_URL=http://localhost:5173: fora de
    // produção isso é ignorado, senão os links gerados voltam a ser
    // localhost e não abrem no celular (vale o IP da rede local).
    publicBaseUrl: publicBaseUrl(env, isProduction),
    appBaseUrl: publicBaseUrl(env, isProduction),
    nodeEnv: env.NODE_ENV,
    // Motor de alertas: varredura a cada N segundos (alertas por
    // tempo, ex.: esperando_pedido, disparam mesmo sem evento novo).
    // 0 desliga; valor inválido cai no padrão de 60s.
    totpEncryptionKey: env.TOTP_ENCRYPTION_KEY || undefined,
    // Poda de retenção (LGPD): diária por padrão; 0 desliga a
    // varredura (o admin ainda pode rodar na mão pelo painel/API).
    retentionScanSeconds: daysEnv(env.RETENTION_SCAN_SECONDS, 86_400),
    occupancyRetentionDays: daysEnv(env.OCCUPANCY_RETENTION_DAYS, 90),
    resolvedAlertRetentionDays: daysEnv(
      env.RESOLVED_ALERT_RETENTION_DAYS, 180),
    auditRetentionDays: daysEnv(env.AUDIT_RETENTION_DAYS, 365),
    alertScanSeconds: (() => {
      const raw = env.ALERT_SCAN_SECONDS;
      if (raw === undefined || raw.trim() === "") return 60;
      const parsed = Number(raw);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60;
    })(),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
  };
}

function publicBaseUrl(
  env: NodeJS.ProcessEnv, isProduction: boolean,
): string | undefined {
  const raw = (env.PUBLIC_BASE_URL || env.APP_BASE_URL || "")
    .trim().replace(/\/+$/, "");
  if (!raw) return undefined;
  if (!isProduction) {
    try {
      const host = new URL(raw).hostname.toLowerCase();
      if (host === "localhost" || host === "127.0.0.1" || host === "::1")
        return undefined;
    } catch {
      return undefined;
    }
  }
  return raw;
}

/** TRUST_PROXY: ausente/0/false = não confiar; 1..n = hops; texto = regra do Fastify (ex.: "loopback"). */
function parseTrustProxy(
  raw: string | undefined,
): boolean | number | string | undefined {
  const value = (raw ?? "").trim();
  if (!value || value === "0" || value.toLowerCase() === "false")
    return undefined;
  if (value.toLowerCase() === "true") return 1;
  const hops = Number(value);
  if (Number.isInteger(hops) && hops > 0) return hops;
  return value;
}

/** Env numérica >= 0 com padrão (inválida/ausente = padrão). */
function daysEnv(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}
