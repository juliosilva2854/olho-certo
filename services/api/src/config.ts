export interface ServerConfig {
  port: number;
  host: string;
  jwtSecret: string;
  databaseUrl: string | null;
  allowMemoryStore: boolean;
  corsOrigins: string[];
  pixWebhookSecret?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const isProduction = env.NODE_ENV === "production";
  const jwtSecret = env.JWT_SECRET ?? "";
  if (isProduction && jwtSecret.length < 32)
    throw new Error("JWT_SECRET forte (32+ caracteres) é obrigatório em produção");
  return {
    port: Number(env.PORT ?? 3333),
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
  };
}
