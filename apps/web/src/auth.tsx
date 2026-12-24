import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ApiError,
  api,
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setAccessTokenOnly,
  setSessionExpiredHandler,
  setTenantSuspendedHandler,
  setTokens,
  unwrapItem,
} from "./api";
import { clearReadCache } from "./offline/db";
import type { Tenant, User } from "./types";

const TENANT_KEY = "olho-certo.activeTenantId";
// Retrato da sessão (usuário + estabelecimentos, SEM token) p/
// reabrir o app offline: sem ele, recarregar sem rede derrubava
// p/ o login e o PDV parava. Limpo no logout/bloqueio.
const SNAPSHOT_KEY = "olho-certo.sessionSnapshot";

interface SessionSnapshot {
  user: User;
  tenants: Tenant[];
}

function saveSnapshot(user: User, tenants: Tenant[]): void {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ user, tenants }));
  } catch { /* armazenamento cheio/indisponível: segue sem retrato */ }
}
function loadSnapshot(): SessionSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionSnapshot;
    return parsed.user && Array.isArray(parsed.tenants) ? parsed : null;
  } catch {
    return null;
  }
}

interface AuthState {
  status: "loading" | "anonymous" | "authenticated";
  user: User | null;
  tenants: Tenant[];
  activeTenant: Tenant | null;
  /**
   * Retorna o desafio do 2FA quando a conta tem TOTP ativo
   * (admin da plataforma); null = login fechado.
   */
  login: (email: string, password: string) => Promise<string | null>;
  /** Fecha o login com o código do autenticador/recuperação. */
  completeTotpLogin: (
    challengeToken: string, code: string,
  ) => Promise<void>;
  /**
   * Retorno do login com Google (/auth/google?ticket=...): troca o
   * ticket pela sessão. Retorna o desafio do 2FA quando ativo;
   * lança ApiError 409 "google_needs_tenant" quando a conta é nova
   * e ainda falta o nome do estabelecimento (googleComplete).
   */
  googleExchange: (ticket: string) => Promise<string | null>;
  /** Conta nova via Google: cria o estabelecimento e entra. */
  googleComplete: (
    ticket: string, tenantName: string,
  ) => Promise<string | null>;
  /** Login rápido por PIN no terminal compartilhado. */
  pinLogin: (tenantSlug: string, pin: string) => Promise<void>;
  /** "pin" = sessão curta de terminal (sem áreas sensíveis). */
  authMethod: "password" | "pin";
  /** Bloqueio automático da sessão de PIN (min; 0 = nunca). */
  pinAutoLockMinutes: number;
  /** Bloquear/trocar usuário: encerra a sessão e volta ao PIN. */
  lock: () => void;
  register: (input: {
    tenantName: string;
    name: string;
    email: string;
    password: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  selectTenant: (tenantId: string) => void;
  createTenant: (name: string) => Promise<Tenant>;
  refreshSession: () => Promise<{ user: User; tenants: Tenant[] }>;
  /**
   * Fase 5: o tenant ativo está suspenso — pelo status vindo do /me ou
   * porque alguma rota respondeu 403 TENANT_SUSPENDED nesta sessão.
   */
  activeTenantSuspended: boolean;
}

/** Respostas antigas podem não trazer os campos da fase 5: normaliza. */
function normalizeUser(user: User): User {
  return { ...user, platformRole: user.platformRole === "admin" ? "admin" : "none" };
}

function normalizeTenant(tenant: Tenant): Tenant {
  return {
    ...tenant,
    status: tenant.status === "suspended" ? "suspended" : "active",
    plan: typeof tenant.plan === "string" && tenant.plan ? tenant.plan : "trial",
    trialEndsAt: tenant.trialEndsAt ?? null,
  };
}

const AuthContext = createContext<AuthState | null>(null);

interface SessionResponse {
  user: User;
  tenants?: Tenant[];
  tenant?: Tenant;
  accessToken: string;
  refreshToken: string;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthState["status"]>("loading");
  const [authMethod, setAuthMethod] =
    useState<"password" | "pin">("password");
  const [pinAutoLockMinutes, setPinAutoLockMinutes] = useState(5);
  const [user, setUser] = useState<User | null>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [activeTenantId, setActiveTenantId] = useState<string | null>(
    () => localStorage.getItem(TENANT_KEY),
  );
  // Tenants que responderam TENANT_SUSPENDED nesta sessão (a suspensão
  // pode acontecer com a pessoa já dentro, sem novo /me).
  const [suspendedIds, setSuspendedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const activeTenantIdRef = useRef(activeTenantId);
  activeTenantIdRef.current = activeTenantId;
  const restored = useRef(false);

  const applySession = useCallback(
    (rawUser: User, rawTenants: Tenant[], preferredTenantId?: string) => {
      const nextUser = normalizeUser(rawUser);
      const nextTenants = rawTenants.map(normalizeTenant);
      saveSnapshot(nextUser, nextTenants);
      setUser(nextUser);
      setTenants(nextTenants);
      // /me é a fonte da verdade: quem voltou a "active" sai da lista
      // de suspensos detectados por erro.
      setSuspendedIds((current) => {
        if (current.size === 0) return current;
        const next = new Set(
          [...current].filter(
            (id) =>
              !nextTenants.some((t) => t.id === id && t.status === "active"),
          ),
        );
        return next.size === current.size ? current : next;
      });
      setStatus("authenticated");
      setActiveTenantId((current) => {
        // Mantém a escolha anterior se ela ainda vale; com um único
        // estabelecimento, entra direto; com vários e nenhuma escolha,
        // fica null e a tela de escolha aparece.
        const candidate = preferredTenantId ?? current;
        if (candidate && nextTenants.some((t) => t.id === candidate)) {
          localStorage.setItem(TENANT_KEY, candidate);
          return candidate;
        }
        if (nextTenants.length === 1 && nextTenants[0]) {
          localStorage.setItem(TENANT_KEY, nextTenants[0].id);
          return nextTenants[0].id;
        }
        localStorage.removeItem(TENANT_KEY);
        return null;
      });
    },
    [],
  );

  const clearSession = useCallback(() => {
    clearTokens();
    setAuthMethod("password");
    localStorage.removeItem(TENANT_KEY);
    localStorage.removeItem(SNAPSHOT_KEY);
    void clearReadCache().catch(() => undefined);
    setUser(null);
    setTenants([]);
    setActiveTenantId(null);
    setSuspendedIds(new Set());
    setStatus("anonymous");
  }, []);

  // Sessão morreu (refresh recusado): volta pro login.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      localStorage.removeItem(SNAPSHOT_KEY);
      void clearReadCache().catch(() => undefined);
      setUser(null);
      setTenants([]);
      setActiveTenantId(null);
      setSuspendedIds(new Set());
      setStatus("anonymous");
    });
    // Rota do tenant respondeu TENANT_SUSPENDED: marca o tenant ativo
    // para o shell mostrar a tela de suspenso em vez de telas quebradas.
    setTenantSuspendedHandler(() => {
      const tenantId = activeTenantIdRef.current;
      if (!tenantId) return;
      setSuspendedIds((current) =>
        current.has(tenantId) ? current : new Set([...current, tenantId]),
      );
    });
    return () => {
      setSessionExpiredHandler(null);
      setTenantSuspendedHandler(null);
    };
  }, []);

  // Ao abrir já logado, restaura a sessão com GET /me (o cliente renova
  // o access token sozinho se ele tiver vencido).
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    // Retorno do Google: quem manda é a troca do ticket; restaurar a
    // sessão antiga aqui poderia limpar os tokens novos no meio.
    if (/^\/auth\/google\/?$/.test(window.location.pathname)) {
      setStatus("anonymous");
      return;
    }
    if (!getAccessToken() && !getRefreshToken()) {
      setStatus("anonymous");
      return;
    }
    api<{ user: User; tenants: Tenant[]; authMethod?: string }>("/me")
      .then((data) => {
        setAuthMethod(data.authMethod === "pin" ? "pin" : "password");
        applySession(data.user, data.tenants ?? []);
      })
      .catch((err: unknown) => {
        // Sessão recusada de verdade (401): limpa. Rede fora/API
        // caída: reabre pelo retrato local e o PDV segue offline;
        // se a sessão tiver morrido, a sincronização avisa e pede
        // login sem apagar a fila.
        const snapshot = loadSnapshot();
        if ((err instanceof ApiError && err.status === 401) || !snapshot) {
          clearSession();
          return;
        }
        setAuthMethod(getRefreshToken() ? "password" : "pin");
        applySession(snapshot.user, snapshot.tenants);
      });
  }, [applySession, clearSession]);

  // Resposta de login (senha ou Google): desafio do 2FA ou sessão
  // fechada. O cadastro via Google pode trazer `tenant` singular.
  const applyAuthResponse = useCallback(
    (data: SessionResponse & {
      totpRequired?: boolean; challengeToken?: string;
    }): string | null => {
      if (data.totpRequired && data.challengeToken)
        return data.challengeToken;
      void clearReadCache().catch(() => undefined);
      setTokens(data.accessToken, data.refreshToken);
      setAuthMethod("password");
      const tenants = data.tenants ?? (data.tenant ? [data.tenant] : []);
      applySession(data.user, tenants, data.tenant?.id);
      return null;
    },
    [applySession],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await api<SessionResponse & {
        totpRequired?: boolean; challengeToken?: string;
      }>("/auth/login", {
        method: "POST",
        body: { email, password },
        auth: false,
      });
      return applyAuthResponse(data);
    },
    [applyAuthResponse],
  );

  const googleExchange = useCallback(
    async (ticket: string) => {
      const data = await api<SessionResponse & {
        totpRequired?: boolean; challengeToken?: string;
      }>("/auth/google/exchange", {
        method: "POST",
        body: { ticket },
        auth: false,
      });
      return applyAuthResponse(data);
    },
    [applyAuthResponse],
  );

  const googleComplete = useCallback(
    async (ticket: string, tenantName: string) => {
      const data = await api<SessionResponse & {
        totpRequired?: boolean; challengeToken?: string;
      }>("/auth/google/complete", {
        method: "POST",
        body: { ticket, tenantName },
        auth: false,
      });
      return applyAuthResponse(data);
    },
    [applyAuthResponse],
  );

  const completeTotpLogin = useCallback(
    async (challengeToken: string, code: string) => {
      const data = await api<SessionResponse>("/auth/login/totp", {
        method: "POST",
        body: { challengeToken, code },
        auth: false,
      });
      void clearReadCache().catch(() => undefined);
      setTokens(data.accessToken, data.refreshToken);
      setAuthMethod("password");
      applySession(data.user, data.tenants ?? []);
    },
    [applySession],
  );

  const pinLogin = useCallback(
    async (tenantSlug: string, pin: string) => {
      const data = await api<{
        user: User; tenants?: Tenant[]; tenant?: Tenant;
        accessToken: string; pinAutoLockMinutes?: number;
      }>("/auth/pin-login", {
        method: "POST", body: { tenantSlug, pin }, auth: false,
      });
      // Sessão de PIN não tem refresh: guarda só o access token curto.
      void clearReadCache().catch(() => undefined);
      setAccessTokenOnly(data.accessToken);
      setAuthMethod("pin");
      setPinAutoLockMinutes(data.pinAutoLockMinutes ?? 5);
      const tenants = data.tenants ?? (data.tenant ? [data.tenant] : []);
      applySession(data.user, tenants, tenants[0]?.id);
    },
    [applySession],
  );

  const lock = useCallback(() => {
    clearSession();
  }, [clearSession]);

  const register = useCallback(
    async (input: {
      tenantName: string;
      name: string;
      email: string;
      password: string;
    }) => {
      const data = await api<SessionResponse>("/auth/register", {
        method: "POST",
        body: input,
        auth: false,
      });
      void clearReadCache().catch(() => undefined);
      setTokens(data.accessToken, data.refreshToken);
      const created = data.tenant ? [data.tenant] : (data.tenants ?? []);
      applySession(data.user, created, data.tenant?.id);
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    const refreshToken = getRefreshToken();
    try {
      if (refreshToken) {
        await api("/auth/logout", {
          method: "POST",
          body: { refreshToken },
          auth: false,
        });
      }
    } catch {
      // Mesmo se a revogação falhar (rede), a sessão local é encerrada.
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const selectTenant = useCallback((tenantId: string) => {
    const previous = activeTenantIdRef.current;
    if (previous && previous !== tenantId)
      void clearReadCache(previous).catch(() => undefined);
    localStorage.setItem(TENANT_KEY, tenantId);
    setActiveTenantId(tenantId);
  }, []);

  const createTenant = useCallback(
    async (name: string) => {
      const data = await api<unknown>("/tenants", {
        method: "POST",
        body: { name },
      });
      const tenant = normalizeTenant(unwrapItem<Tenant>(data, "tenant"));
      setTenants((current) => [...current, tenant]);
      localStorage.setItem(TENANT_KEY, tenant.id);
      setActiveTenantId(tenant.id);
      return tenant;
    },
    [],
  );

  const refreshSession = useCallback(async () => {
    const data = await api<{ user: User; tenants: Tenant[] }>("/me");
    applySession(data.user, data.tenants ?? []);
    return {
      user: normalizeUser(data.user),
      tenants: (data.tenants ?? []).map(normalizeTenant),
    };
  }, [applySession]);

  const value = useMemo<AuthState>(
    () => ({
      status,
      user,
      tenants,
      activeTenant: tenants.find((t) => t.id === activeTenantId) ?? null,
      login,
      completeTotpLogin,
      googleExchange,
      googleComplete,
      pinLogin,
      authMethod,
      pinAutoLockMinutes,
      lock,
      register,
      logout,
      selectTenant,
      createTenant,
      refreshSession,
      activeTenantSuspended:
        tenants.some(
          (t) => t.id === activeTenantId && t.status === "suspended",
        ) ||
        (activeTenantId !== null && suspendedIds.has(activeTenantId)),
    }),
    [
      status,
      user,
      tenants,
      activeTenantId,
      login,
      completeTotpLogin,
      googleExchange,
      googleComplete,
      pinLogin,
      authMethod,
      pinAutoLockMinutes,
      lock,
      register,
      logout,
      selectTenant,
      createTenant,
      refreshSession,
      suspendedIds,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth fora do AuthProvider");
  return ctx;
}
