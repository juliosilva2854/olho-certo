import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { MemoryStore } from "./memory-store.js";
import { PgStore } from "./pg-store.js";
import type { Store } from "./store.js";

const config = loadConfig();
let store: Store;
if (config.databaseUrl) {
  store = new PgStore(config.databaseUrl);
} else if (config.allowMemoryStore &&
    config.nodeEnv === "production") {
  throw new Error(
    "ALLOW_MEMORY_STORE não pode ser usado em produção: " +
      "configure DATABASE_URL (PostgreSQL).",
  );
} else if (config.allowMemoryStore) {
  console.warn(
    "AVISO: ALLOW_MEMORY_STORE=1 — dados em memória, somem ao reiniciar.",
  );
  store = new MemoryStore();
} else {
  throw new Error(
    "DATABASE_URL não definida. Configure o PostgreSQL ou use " +
      "ALLOW_MEMORY_STORE=1 só para experimentar.",
  );
}

const app = buildApp(store, {
  jwtSecret: config.jwtSecret,
  corsOrigins: config.corsOrigins,
  pixWebhookSecret: config.pixWebhookSecret,
  deliveryWebhookSecret: config.deliveryWebhookSecret,
  billingWebhookSecret: config.billingWebhookSecret,
  billingScanSeconds: config.billingScanSeconds,
  platformAdminEmails: config.platformAdminEmails,
  appBaseUrl: config.appBaseUrl,
  publicBaseUrl: config.publicBaseUrl,
  nodeEnv: config.nodeEnv,
  alertScanSeconds: config.alertScanSeconds,
  totpEncryptionKey: config.totpEncryptionKey,
  retentionScanSeconds: config.retentionScanSeconds,
  occupancyRetentionDays: config.occupancyRetentionDays,
  resolvedAlertRetentionDays: config.resolvedAlertRetentionDays,
  auditRetentionDays: config.auditRetentionDays,
  trustProxy: config.trustProxy,
  googleAuth: config.googleAuth,
  logger: true,
});
await app.listen({ port: config.port, host: config.host });
console.log(`Olho Certo API ouvindo em http://${config.host}:${config.port}`);
