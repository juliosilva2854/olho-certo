// Cliente da API do Olho Certo.
//
// - Base: VITE_API_URL ou o mesmo host do web na porta 3333 (rede local).
// - Tokens em localStorage; access token vai no header Authorization.
// - Ao receber 401 numa rota autenticada, tenta UM refresh (rotativo) e
//   repete a requisição uma vez. Requisições simultâneas compartilham o
//   mesmo refresh em andamento (fila simples via promise compartilhada) —
//   importante porque o refresh é rotativo e reusar um antigo revoga a
//   sessão inteira no servidor.
// - Erros da API vêm como { error: { code, message } } e viram ApiError
//   com a mensagem já amigável para exibir na tela.

/**
 * Base da API. VITE_API_URL explícita manda; sem ela, deriva do
 * endereço em que o web foi aberto: aberto pelo IP da rede
 * (http://192.168.x.x:5173, celular/outro PC), a API é o mesmo IP na
 * porta 3333. Antes era "localhost" fixo — no celular isso apontava
 * para o próprio celular e "a API não comunicava".
 */
export function resolveApiUrl(
  configured: string | undefined,
  hostname: string,
  protocol: string,
): string {
  if (configured) return configured.replace(/\/+$/, "");
  const host = hostname || "localhost";
  return `${protocol === "https:" ? "https" : "http"}://${host}:3333`;
}

export const API_URL = resolveApiUrl(
  import.meta.env.VITE_API_URL as string | undefined,
  typeof window !== "undefined" ? window.location.hostname : "",
  typeof window !== "undefined" ? window.location.protocol : "http:",
);

const ACCESS_KEY = "olho-certo.accessToken";
const REFRESH_KEY = "olho-certo.refreshToken";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Detalhes estruturados do erro (ex.: 409 com details.orderId). */
  readonly details: Record<string, unknown> | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// A API nomeia o campo inválido pelo nome interno (priceCents,
// categoryId...). Na tela, o rótulo em português ajuda a achar o
// campo; caminho desconhecido fica como veio.
const FIELD_LABELS: Record<string, string> = {
  name: "nome", email: "e-mail", password: "senha", phone: "telefone",
  priceCents: "preço", amountCents: "valor", categoryId: "categoria",
  productId: "produto", tableId: "mesa", areaId: "área",
  station: "praça", quantity: "quantidade", partySize: "pessoas",
  reservedAt: "data/hora da reserva", discountValue: "valor do desconto",
  code: "código", role: "papel", status: "status", type: "tipo",
  description: "descrição", label: "rótulo", seats: "lugares",
  sortOrder: "ordem", openingFloatCents: "fundo de caixa",
  countedCents: "valor contado", tenantName: "nome do estabelecimento",
  tenantSlug: "endereço do estabelecimento", customerName: "nome do cliente",
  customerPhone: "telefone do cliente", minStock: "estoque mínimo",
  unitCostCents: "custo unitário", dueDate: "vencimento",
  paidAt: "data do pagamento", days: "dias", points: "pontos",
  reason: "motivo", address: "endereço", neighborhood: "bairro",
  street: "rua", number: "número", slug: "identificador",
  graceDays: "dias de tolerância", trialEndsAt: "fim do teste",
};

function fieldLabel(path: string): string {
  const last = path.split(".").filter((part) => !/^\d+$/.test(part)).pop();
  return (last && FIELD_LABELS[last]) || path;
}

/** Mensagem amigável de qualquer erro (API, rede ou inesperado). */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    // Nunca mostrar "erro interno" cru: orienta a tentar de novo.
    if (err.status >= 500 || err.code === "internal_error")
      return "Algo deu errado no servidor. Tente novamente; " +
        "se continuar, avise o suporte.";
    if (err.code === "validation_error") {
      const details = err.details as unknown as
        | Array<{ path?: string; message?: string }> | undefined;
      const first = Array.isArray(details) ? details[0] : undefined;
      if (first?.message) {
        const label = first.path ? `${fieldLabel(first.path)} — ` : "";
        return `Dados inválidos: ${label}${first.message}`;
      }
    }
    return err.message;
  }
  if (err instanceof TypeError) {
    // fetch rejeita com TypeError quando não alcança o servidor.
    return "Não foi possível falar com o servidor. Confira se a API está rodando e tente de novo.";
  }
  if (err instanceof Error && err.message) return err.message;
  return "Algo deu errado. Tente novamente.";
}

export function getAccessToken(): string | null {
  return localStorage.getItem(ACCESS_KEY);
}

export function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY);
}

export function setTokens(accessToken: string, refreshToken: string): void {
  localStorage.setItem(ACCESS_KEY, accessToken);
  localStorage.setItem(REFRESH_KEY, refreshToken);
}

/** Sessão de PIN: só access token curto, sem refresh. */
export function setAccessTokenOnly(accessToken: string): void {
  localStorage.setItem(ACCESS_KEY, accessToken);
  localStorage.removeItem(REFRESH_KEY);
}

export function clearTokens(): void {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

// O AuthProvider registra aqui o que fazer quando a sessão morre de vez
// (refresh recusado), para voltar à tela de login sem recarregar a página.
let onSessionExpired: (() => void) | null = null;
export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

// Fase 5: tenant suspenso responde 403 TENANT_SUSPENDED em qualquer rota
// do tenant. O AuthProvider registra aqui o aviso para o shell trocar as
// telas quebradas pela tela de "estabelecimento suspenso" na hora, mesmo
// se a suspensão aconteceu com a pessoa já dentro do sistema.
let onTenantSuspended: (() => void) | null = null;
export function setTenantSuspendedHandler(handler: (() => void) | null): void {
  onTenantSuspended = handler;
}

export function isTenantSuspendedError(err: unknown): boolean {
  return err instanceof ApiError && err.code === "TENANT_SUSPENDED";
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** false para rotas públicas (login/cadastro/refresh/logout). */
  auth?: boolean;
  /** Headers extras (ex.: x-participant-token do cardápio QR). */
  headers?: Record<string, string>;
}

async function rawRequest<T>(path: string, opts: RequestOptions): Promise<T> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.auth !== false) {
    const token = getAccessToken();
    if (token) headers["authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  if (res.status === 204) return undefined as T;

  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error =
      data && typeof data === "object" && "error" in data
        ? (
            data as {
              error?: {
                code?: string;
                message?: string;
                details?: Record<string, unknown>;
              };
            }
          ).error
        : undefined;
    throw new ApiError(
      res.status,
      error?.code ?? "http_error",
      error?.message ?? `Erro ${res.status}. Tente novamente.`,
      error?.details,
    );
  }
  return data as T;
}

let refreshInFlight: Promise<boolean> | null = null;

/** Renova os tokens uma única vez, mesmo com várias requisições esperando. */
function refreshTokens(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return false;
    try {
      const data = await rawRequest<{
        accessToken: string;
        refreshToken: string;
      }>("/auth/refresh", {
        method: "POST",
        body: { refreshToken },
        auth: false,
      });
      setTokens(data.accessToken, data.refreshToken);
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  try {
    return await rawRequest<T>(path, opts);
  } catch (err) {
    if (isTenantSuspendedError(err)) onTenantSuspended?.();
    const is401 = err instanceof ApiError && err.status === 401;
    if (!is401 || opts.auth === false) throw err;
    // Access token vencido (15 min): renova e tenta de novo uma vez só.
    const refreshed = await refreshTokens();
    if (!refreshed) {
      clearTokens();
      onSessionExpired?.();
      throw new ApiError(401, "session_expired", "Sua sessão expirou. Faça login novamente.");
    }
    try {
      return await rawRequest<T>(path, opts);
    } catch (retryErr) {
      if (isTenantSuspendedError(retryErr)) onTenantSuspended?.();
      throw retryErr;
    }
  }
}

/** GET de texto puro (ex.: exportação CSV do financeiro), com o mesmo
 * refresh automático de 401 das rotas JSON. */
async function rawRequestText(path: string): Promise<string> {
  const headers: Record<string, string> = {};
  const token = getAccessToken();
  if (token) headers["authorization"] = `Bearer ${token}`;
  const res = await fetch(`${API_URL}${path}`, { headers });
  const text = await res.text();
  if (!res.ok) {
    let code = "http_error";
    let message = `Erro ${res.status}. Tente novamente.`;
    try {
      const data = JSON.parse(text) as {
        error?: { code?: string; message?: string };
      };
      code = data.error?.code ?? code;
      message = data.error?.message ?? message;
    } catch {
      // corpo não-JSON: mantém a mensagem genérica
    }
    throw new ApiError(res.status, code, message);
  }
  return text;
}

/** GET binário (ex.: pacote do contador .zip), mesmo refresh do texto. */
async function rawRequestBlob(path: string): Promise<Blob> {
  const headers: Record<string, string> = {};
  const token = getAccessToken();
  if (token) headers["authorization"] = `Bearer ${token}`;
  const res = await fetch(`${API_URL}${path}`, { headers });
  if (!res.ok) {
    let code = "http_error";
    let message = `Erro ${res.status}. Tente novamente.`;
    try {
      const data = await res.json() as {
        error?: { code?: string; message?: string };
      };
      code = data.error?.code ?? code;
      message = data.error?.message ?? message;
    } catch {
      // corpo não-JSON: mantém a mensagem genérica
    }
    throw new ApiError(res.status, code, message);
  }
  return res.blob();
}

export async function apiBlob(path: string): Promise<Blob> {
  try {
    return await rawRequestBlob(path);
  } catch (err) {
    if (isTenantSuspendedError(err)) onTenantSuspended?.();
    if (!(err instanceof ApiError) || err.status !== 401) throw err;
    const refreshed = await refreshTokens();
    if (!refreshed) {
      clearTokens();
      onSessionExpired?.();
      throw new ApiError(401, "session_expired", "Sua sessão expirou. Faça login novamente.");
    }
    return rawRequestBlob(path);
  }
}

export async function apiText(path: string): Promise<string> {
  try {
    return await rawRequestText(path);
  } catch (err) {
    if (isTenantSuspendedError(err)) onTenantSuspended?.();
    if (!(err instanceof ApiError) || err.status !== 401) throw err;
    const refreshed = await refreshTokens();
    if (!refreshed) {
      clearTokens();
      onSessionExpired?.();
      throw new ApiError(401, "session_expired", "Sua sessão expirou. Faça login novamente.");
    }
    return rawRequestText(path);
  }
}

/**
 * Normaliza respostas de lista: aceita array direto ou objeto com a chave
 * do recurso ({ categories: [...] }), { items: [...] } ou { data: [...] }.
 */
export function unwrapList<T>(data: unknown, key: string): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    for (const candidate of [key, "items", "data"]) {
      if (Array.isArray(record[candidate])) return record[candidate] as T[];
    }
  }
  return [];
}

/** Normaliza respostas de item único: { category: {...} } ou o item direto. */
export function unwrapItem<T>(data: unknown, key: string): T {
  if (data && typeof data === "object" && key in (data as object)) {
    return (data as Record<string, unknown>)[key] as T;
  }
  return data as T;
}

// ---- Login com Google (OAuth) ----

/** O servidor tem o login com Google configurado? (GET público) */
export async function getGoogleAuthEnabled(): Promise<boolean> {
  const data = await api<{ enabled?: boolean }>("/auth/google/config", {
    auth: false,
  });
  return data.enabled === true;
}

/**
 * URL que inicia o fluxo no servidor; a tela navega para ela e o
 * servidor devolve o navegador para {returnOrigin}/auth/google com
 * ?ticket=... (ou ?error=...). `invite` repassa o token do convite
 * de equipe para o aceite acontecer no mesmo fluxo.
 */
export function googleAuthStartUrl(inviteToken?: string | null): string {
  const params = new URLSearchParams({
    app: "web",
    returnOrigin: window.location.origin,
  });
  if (inviteToken) params.set("invite", inviteToken);
  return `${API_URL}/auth/google/start?${params.toString()}`;
}
