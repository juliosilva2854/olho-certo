import {
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 } as const;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT.keylen, SCRYPT);
  return [
    "scrypt",
    SCRYPT.N,
    SCRYPT.r,
    SCRYPT.p,
    salt.toString("base64url"),
    hash.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, hashB64] = parts as [
    string, string, string, string, string, string,
  ];
  const expected = Buffer.from(hashB64, "base64url");
  const actual = await scryptAsync(
    password,
    Buffer.from(saltB64, "base64url"),
    expected.length,
    { N: Number(n), r: Number(r), p: Number(p) },
  );
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// JWT HS256 mínimo, sem dependência: claims sub/iat/exp apenas.
const b64url = (data: Buffer | string) =>
  Buffer.from(data).toString("base64url");

export interface AccessTokenClaims {
  userId: string;
  /** "pin" = sessao curta de terminal, presa a um tenant. */
  authMethod: "password" | "pin";
  tenantId?: string;
}

export function signAccessToken(
  userId: string,
  secret: string,
  ttlSeconds: number,
  now = Math.floor(Date.now() / 1000),
  extra: { authMethod?: "password" | "pin"; tenantId?: string } = {},
): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({
      sub: userId, iat: now, exp: now + ttlSeconds,
      ...(extra.authMethod ? { amr: extra.authMethod } : {}),
      ...(extra.tenantId ? { tid: extra.tenantId } : {}),
    }),
  );
  const signature = createHmac("sha256", secret)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

export function verifyAccessToken(
  token: string,
  secret: string,
  now = Math.floor(Date.now() / 1000),
): AccessTokenClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts as [string, string, string];
  const expected = createHmac("sha256", secret)
    .update(`${header}.${payload}`)
    .digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { sub?: unknown; exp?: unknown; amr?: unknown; tid?: unknown };
    if (typeof claims.sub !== "string" || typeof claims.exp !== "number")
      return null;
    if (claims.exp <= now) return null;
    return {
      userId: claims.sub,
      authMethod: claims.amr === "pin" ? "pin" : "password",
      tenantId: typeof claims.tid === "string" ? claims.tid : undefined,
    };
  } catch {
    return null;
  }
}

export function newRefreshToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashRefreshToken(token) };
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Ticket curto para o stream SSE (EventSource não manda Authorization).
// Assinado com o mesmo segredo do JWT, mas NÃO é access nem refresh
// token: carrega typ="events", usuário, tenant e expira em ~60s. A rota
// do stream revalida a membership antes de abrir a conexão.
export function signEventTicket(
  userId: string,
  tenantId: string,
  secret: string,
  ttlSeconds = 60,
  now = Math.floor(Date.now() / 1000),
): string {
  const payload = b64url(JSON.stringify({
    typ: "events", sub: userId, tenantId, iat: now, exp: now + ttlSeconds,
  }));
  const signature = createHmac("sha256", secret)
    .update(`events.${payload}`)
    .digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyEventTicket(
  ticket: string,
  secret: string,
  now = Math.floor(Date.now() / 1000),
): { userId: string; tenantId: string } | null {
  const parts = ticket.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts as [string, string];
  const expected = createHmac("sha256", secret)
    .update(`events.${payload}`)
    .digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { typ?: unknown; sub?: unknown; tenantId?: unknown; exp?: unknown };
    if (claims.typ !== "events" || typeof claims.sub !== "string" ||
        typeof claims.tenantId !== "string" ||
        typeof claims.exp !== "number")
      return null;
    if (claims.exp <= now) return null;
    return { userId: claims.sub, tenantId: claims.tenantId };
  } catch {
    return null;
  }
}

/** Hash SHA-256 de token opaco (QR da mesa), guardado no banco. */
export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newOpaqueToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

/**
 * Token de impersonação SOMENTE-LEITURA do painel da plataforma
 * ("ver como o cliente"): assinado, curto (15 min), preso a UM
 * tenant e ao admin que o emitiu. Não é access token: a API só o
 * aceita em GET de rotas daquele tenant e bloqueia qualquer escrita
 * no servidor (ver requireMembership em app.ts). Emissão sempre
 * registrada em platform_audit_log.
 */
export function signImpersonationToken(
  adminId: string,
  tenantId: string,
  secret: string,
  ttlSeconds = 15 * 60,
  now = Math.floor(Date.now() / 1000),
): string {
  const payload = b64url(JSON.stringify({
    typ: "impersonate", sub: adminId, tenantId,
    iat: now, exp: now + ttlSeconds,
  }));
  const signature = createHmac("sha256", secret)
    .update(`impersonate.${payload}`)
    .digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyImpersonationToken(
  token: string,
  secret: string,
  now = Math.floor(Date.now() / 1000),
): { adminId: string; tenantId: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts as [string, string];
  const expected = createHmac("sha256", secret)
    .update(`impersonate.${payload}`)
    .digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { typ?: unknown; sub?: unknown; tenantId?: unknown; exp?: unknown };
    if (claims.typ !== "impersonate" || typeof claims.sub !== "string" ||
        typeof claims.tenantId !== "string" ||
        typeof claims.exp !== "number")
      return null;
    if (claims.exp <= now) return null;
    return { adminId: claims.sub, tenantId: claims.tenantId };
  } catch {
    return null;
  }
}

/**
 * Índice do PIN por tenant: HMAC com o segredo do servidor. Permite
 * achar a pessoa só pelo PIN (único no tenant) sem guardar o PIN em
 * claro nem varrer hashes scrypt. Trocar o segredo invalida os
 * lookups (o dono redefine os PINs); o hash scrypt continua válido.
 */
export function pinLookup(
  tenantId: string, pin: string, secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`pin:${tenantId}:${pin}`)
    .digest("hex");
}
