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
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const isProduction = env.NODE_ENV === "production";
  const jwtSecret = env.JWT_SECRET ?? "";
  if (isProduction && jwtSecret.length < 32)
    throw new Error("JWT_SECRET forte (32+ caracteres) é obrigatório em produção");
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
    alertScanSeconds: (() => {
      const raw = env.ALERT_SCAN_SECONDS;
      if (raw === undefined || raw.trim() === "") return 60;
      const parsed = Number(raw);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60;
    })(),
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
