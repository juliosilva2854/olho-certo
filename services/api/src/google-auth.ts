// Login com Google — OAuth 2.0 authorization code + PKCE (S256) e
// validação do id_token (OpenID Connect) sem dependência nova:
// assinatura RS256 conferida com as chaves públicas do Google
// (JWKS), via node:crypto (createPublicKey com JWK + verify).
//
// Fluxo (rotas em src/app.ts):
//   GET /auth/google/start    -> 302 p/ accounts.google.com
//   GET /auth/google/callback -> troca o code, valida o id_token e
//                                redireciona p/ o front com um
//                                ticket de uso único (2 min)
//   POST /auth/google/exchange|complete -> sessão (ou TOTP)
//
// O "state" vai CIFRADO (AES-256-GCM, chave derivada do JWT_SECRET
// com separação de domínio): carrega nonce, code_verifier do PKCE,
// app, returnOrigin já validada e convite opcional. Cifrado (não só
// assinado) porque o code_verifier não pode vazar p/ quem vê a URL;
// adulterar qualquer byte faz a autenticação do GCM falhar e a API
// responde 400 JSON — nunca redirect p/ origem não validada.
//
// Testes injetam `exchangeCode` e `fetchJwks` (GoogleAuthDeps nas
// opções do buildApp) e geram um par RSA próprio: nenhuma rede.

import {
  createCipheriv, createDecipheriv, createHash, createPublicKey,
  randomBytes, timingSafeEqual, verify as cryptoVerify,
  type JsonWebKey, type KeyObject,
} from "node:crypto";
import { isPrivateLanOrigin } from "./network.js";

export interface GoogleAuthConfig {
  clientId: string;
  clientSecret: string;
  /** URI exata cadastrada no Google Cloud (callback desta API). */
  redirectUri: string;
  /**
   * Origens extras aceitas como returnOrigin (env
   * GOOGLE_ALLOWED_RETURN_ORIGINS), além das de CORS_ORIGINS.
   * Em produção só essas duas listas valem.
   */
  allowedReturnOrigins?: string[];
}

export interface GoogleTokenExchangeInput {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
}

/** Troca o authorization code pelo id_token (mockável em teste). */
export type GoogleTokenExchanger = (
  input: GoogleTokenExchangeInput,
) => Promise<{ idToken: string }>;

/** Busca o JWKS do Google (mockável em teste). */
export type GoogleJwksFetcher = () => Promise<{
  keys: JsonWebKey[];
  /** Cache-Control max-age da resposta, se houver. */
  maxAgeSeconds?: number;
}>;

export interface GoogleAuthDeps {
  exchangeCode?: GoogleTokenExchanger;
  fetchJwks?: GoogleJwksFetcher;
}

/** Erro do fluxo Google com código curto e seguro p/ o redirect. */
export class GoogleAuthError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_JWKS_URL =
  "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set([
  "accounts.google.com", "https://accounts.google.com",
]);

/** Config completa? (enabled só com os três campos presentes.) */
export function googleAuthEnabled(
  config: GoogleAuthConfig | undefined | null,
): config is GoogleAuthConfig {
  if (!config) return false;
  if (!config.clientId?.trim() || !config.clientSecret?.trim() ||
      !config.redirectUri?.trim())
    return false;
  try {
    const url = new URL(config.redirectUri);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Normaliza uma origem ("https://app.exemplo.com/" ->
 * "https://app.exemplo.com"). null = não é uma origem http(s)
 * limpa (sem caminho, query, fragmento ou credencial embutida).
 */
export function normalizeOrigin(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (url.search || url.hash) return null;
  return url.origin;
}

/**
 * returnOrigin aceita? É p/ onde o callback redireciona com o
 * ticket — aceitar origem arbitrária seria open redirect com
 * credencial de sessão no caminho.
 * - Sempre: origens de CORS_ORIGINS + GOOGLE_ALLOWED_RETURN_ORIGINS.
 * - Fora de produção: localhost, IP privado e *.local, qualquer
 *   porta (mesma regra do CORS de dev — web aberto pelo IP da rede).
 * - Produção: só as listas acima, nada de rede local implícita.
 */
export function validateReturnOrigin(
  raw: string | undefined,
  options: {
    isProduction: boolean;
    corsOrigins: string[];
    allowedReturnOrigins?: string[];
  },
): string | null {
  if (!raw) return null;
  const origin = normalizeOrigin(raw);
  if (!origin) return null;
  const allowed = new Set(
    [...options.corsOrigins, ...(options.allowedReturnOrigins ?? [])]
      .map((o) => normalizeOrigin(o))
      .filter((o): o is string => o !== null),
  );
  if (allowed.has(origin)) return origin;
  if (!options.isProduction) {
    if (isPrivateLanOrigin(origin)) return origin;
    // ::1 é o localhost IPv6 (isPrivateLanOrigin só cobre IPv4).
    try {
      if (new URL(origin).hostname === "::1") return origin;
    } catch { /* normalizeOrigin já validou */ }
  }
  return null;
}

// ---- PKCE + state cifrado ----

export interface GoogleStatePayload {
  v: 1;
  nonce: string;
  codeVerifier: string;
  app: "web" | "admin";
  returnOrigin: string;
  invite?: string;
  /** Expiração (epoch em segundos); state velho não vale. */
  exp: number;
}

export function newPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier)
    .digest("base64url");
  return { verifier, challenge };
}

const stateKey = (jwtSecret: string) =>
  createHash("sha256").update(`google-oauth-state:${jwtSecret}`).digest();

export function encryptGoogleState(
  payload: GoogleStatePayload, jwtSecret: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", stateKey(jwtSecret), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"), cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    "v1", iv.toString("base64url"), tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/** null = state adulterado, de outro segredo, malformado ou vencido. */
export function decryptGoogleState(
  state: string, jwtSecret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): GoogleStatePayload | null {
  if (state.length > 4096) return null;
  const parts = state.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const iv = Buffer.from(parts[1]!, "base64url");
    const tag = Buffer.from(parts[2]!, "base64url");
    const ciphertext = Buffer.from(parts[3]!, "base64url");
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv(
      "aes-256-gcm", stateKey(jwtSecret), iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(ciphertext), decipher.final(),
    ]).toString("utf8");
    const payload = JSON.parse(plain) as Partial<GoogleStatePayload>;
    if (payload.v !== 1 ||
        typeof payload.nonce !== "string" || !payload.nonce ||
        typeof payload.codeVerifier !== "string" ||
        !payload.codeVerifier ||
        (payload.app !== "web" && payload.app !== "admin") ||
        typeof payload.returnOrigin !== "string" ||
        !payload.returnOrigin ||
        typeof payload.exp !== "number" || payload.exp <= nowSeconds ||
        (payload.invite !== undefined &&
          (typeof payload.invite !== "string" ||
            payload.invite.length > 200)))
      return null;
    return payload as GoogleStatePayload;
  } catch {
    return null;
  }
}

/** URL de autorização do Google (authorization code + PKCE S256). */
export function buildGoogleAuthorizeUrl(
  config: GoogleAuthConfig,
  input: { state: string; nonce: string; codeChallenge: string },
): string {
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  // Terminal compartilhado / convite p/ outra conta: sempre deixar
  // escolher a conta em vez de reusar a sessão do navegador calado.
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

// ---- Troca do code + validação do id_token ----

const defaultExchangeCode: GoogleTokenExchanger = async (input) => {
  let response: Response;
  try {
    response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: input.redirectUri,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        code_verifier: input.codeVerifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new GoogleAuthError(
      "google_token_exchange_failed",
      "Não foi possível falar com o Google; tente novamente");
  }
  if (!response.ok)
    throw new GoogleAuthError(
      "google_token_exchange_failed",
      "O Google recusou a troca do código; tente entrar de novo");
  const body = await response.json().catch(() => null) as
    { id_token?: unknown } | null;
  if (!body || typeof body.id_token !== "string" || !body.id_token)
    throw new GoogleAuthError(
      "google_token_exchange_failed",
      "O Google não devolveu a identidade; tente entrar de novo");
  return { idToken: body.id_token };
};

const defaultFetchJwks: GoogleJwksFetcher = async () => {
  const response = await fetch(GOOGLE_JWKS_URL, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok)
    throw new GoogleAuthError(
      "google_invalid_token",
      "Não foi possível validar a identidade do Google");
  const cacheControl = response.headers.get("cache-control") ?? "";
  const maxAge = /max-age=(\d+)/.exec(cacheControl);
  const body = await response.json().catch(() => null) as
    { keys?: unknown } | null;
  if (!body || !Array.isArray(body.keys))
    throw new GoogleAuthError(
      "google_invalid_token",
      "Não foi possível validar a identidade do Google");
  return {
    keys: body.keys as JsonWebKey[],
    maxAgeSeconds: maxAge ? Number(maxAge[1]) : undefined,
  };
};

export interface GoogleIdentity {
  /** Identificador estável da conta Google. */
  sub: string;
  email: string;
  name: string;
}

const invalidToken = () => new GoogleAuthError(
  "google_invalid_token",
  "A identidade devolvida pelo Google não pôde ser validada; " +
  "tente entrar de novo");

/**
 * Validador do id_token com cache de JWKS por kid (por instância da
 * API). Kid desconhecido dispara uma nova busca (rotação de chave
 * do Google), com trava de 60s entre buscas p/ kid forjado não
 * virar amplificação de requisições contra o Google.
 */
export class GoogleIdTokenVerifier {
  private keysByKid = new Map<string, KeyObject>();
  private cacheExpiresAt = 0;
  private lastFetchAt = 0;
  private readonly exchangeCode: GoogleTokenExchanger;
  private readonly fetchJwks: GoogleJwksFetcher;

  constructor(
    private readonly config: GoogleAuthConfig,
    deps: GoogleAuthDeps = {},
  ) {
    this.exchangeCode = deps.exchangeCode ?? defaultExchangeCode;
    this.fetchJwks = deps.fetchJwks ?? defaultFetchJwks;
  }

  /** Troca o code e devolve a identidade comprovada do id_token. */
  async exchangeAndVerify(input: {
    code: string;
    codeVerifier: string;
    nonce: string;
    nowSeconds?: number;
  }): Promise<GoogleIdentity> {
    const { idToken } = await this.exchangeCode({
      code: input.code,
      codeVerifier: input.codeVerifier,
      redirectUri: this.config.redirectUri,
      clientId: this.config.clientId,
      clientSecret: this.config.clientSecret,
    });
    return this.verifyIdToken(idToken, input.nonce, input.nowSeconds);
  }

  async verifyIdToken(
    idToken: string, expectedNonce: string,
    nowSeconds = Math.floor(Date.now() / 1000),
  ): Promise<GoogleIdentity> {
    if (idToken.length > 8192) throw invalidToken();
    const parts = idToken.split(".");
    if (parts.length !== 3) throw invalidToken();
    const [headerPart, payloadPart, signaturePart] =
      parts as [string, string, string];
    let header: { alg?: unknown; kid?: unknown };
    let claims: Record<string, unknown>;
    try {
      header = JSON.parse(
        Buffer.from(headerPart, "base64url").toString("utf8"));
      claims = JSON.parse(
        Buffer.from(payloadPart, "base64url").toString("utf8"));
    } catch {
      throw invalidToken();
    }
    // Algoritmo fixo: RS256 com chave do JWKS do Google. Nada de
    // "none", HS256 com segredo público ou kid apontando p/ fora.
    if (header.alg !== "RS256" || typeof header.kid !== "string" ||
        !header.kid || header.kid.length > 200)
      throw invalidToken();
    const key = await this.keyForKid(header.kid);
    if (!key) throw invalidToken();
    const signature = Buffer.from(signaturePart, "base64url");
    let signatureOk = false;
    try {
      signatureOk = cryptoVerify(
        "RSA-SHA256",
        Buffer.from(`${headerPart}.${payloadPart}`),
        key, signature,
      );
    } catch {
      signatureOk = false;
    }
    if (!signatureOk) throw invalidToken();

    // Claims (só depois da assinatura conferir).
    if (typeof claims.iss !== "string" ||
        !GOOGLE_ISSUERS.has(claims.iss))
      throw invalidToken();
    if (claims.aud !== this.config.clientId) throw invalidToken();
    if (typeof claims.exp !== "number" || claims.exp <= nowSeconds)
      throw invalidToken();
    if (typeof claims.iat === "number" &&
        claims.iat > nowSeconds + 60)
      throw invalidToken();
    if (typeof claims.nonce !== "string" ||
        !safeEqual(claims.nonce, expectedNonce))
      throw invalidToken();
    if (typeof claims.sub !== "string" || !claims.sub ||
        claims.sub.length > 255)
      throw invalidToken();
    if (typeof claims.email !== "string" ||
        !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(claims.email.trim()))
      throw invalidToken();
    // E-mail não comprovado não vincula conta nem promove admin:
    // é a base de toda a confiança do vínculo por e-mail.
    if (claims.email_verified !== true)
      throw new GoogleAuthError(
        "google_email_unverified",
        "O e-mail desta conta Google não está verificado; " +
        "verifique-o no Google e tente de novo");
    const email = claims.email.trim().toLowerCase();
    const rawName = typeof claims.name === "string"
      ? claims.name.trim().slice(0, 120) : "";
    return {
      sub: claims.sub,
      email,
      name: rawName || email.split("@")[0]!.slice(0, 120),
    };
  }

  private async keyForKid(kid: string): Promise<KeyObject | null> {
    const now = Date.now();
    const cached = this.keysByKid.get(kid);
    if (cached && this.cacheExpiresAt > now) return cached;
    // Busca nova só se o cache venceu ou o kid é desconhecido — e
    // no máximo uma a cada 60s depois da primeira (kid forjado em
    // loop não martela o JWKS; chave rotacionada entra em <=60s).
    if (this.lastFetchAt !== 0 && now - this.lastFetchAt < 60_000 &&
        this.cacheExpiresAt > now)
      return cached ?? null;
    this.lastFetchAt = now;
    let fetched: { keys: JsonWebKey[]; maxAgeSeconds?: number };
    try {
      fetched = await this.fetchJwks();
    } catch (err) {
      if (err instanceof GoogleAuthError) throw err;
      throw invalidToken();
    }
    const next = new Map<string, KeyObject>();
    for (const jwk of fetched.keys) {
      const jwkKid = (jwk as { kid?: unknown }).kid;
      if (typeof jwkKid !== "string" || !jwkKid) continue;
      if (jwk.kty !== "RSA") continue;
      if (jwk.alg !== undefined && jwk.alg !== "RS256") continue;
      if (jwk.use !== undefined && jwk.use !== "sig") continue;
      try {
        next.set(jwkKid, createPublicKey({ key: jwk, format: "jwk" }));
      } catch {
        // Chave malformada no JWKS: ignora aquela, não o conjunto.
      }
    }
    if (next.size > 0) {
      this.keysByKid = next;
      const maxAge = fetched.maxAgeSeconds;
      this.cacheExpiresAt = now +
        (typeof maxAge === "number" && maxAge > 0
          ? Math.min(maxAge, 24 * 3600) : 3600) * 1000;
    }
    return this.keysByKid.get(kid) ?? null;
  }
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}
