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
  api,
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setSessionExpiredHandler,
  setTokens,
  unwrapItem,
} from "./api";
import type { Tenant, User } from "./types";

const TENANT_KEY = "olho-certo.activeTenantId";

interface AuthState {
  status: "loading" | "anonymous" | "authenticated";
  user: User | null;
  tenants: Tenant[];
  activeTenant: Tenant | null;
  login: (email: string, password: string) => Promise<void>;
  register: (input: {
    tenantName: string;
    name: string;
    email: string;
    password: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  selectTenant: (tenantId: string) => void;
  createTenant: (name: string) => Promise<Tenant>;
  refreshSession: () => Promise<void>;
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
  const [user, setUser] = useState<User | null>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [activeTenantId, setActiveTenantId] = useState<string | null>(
    () => localStorage.getItem(TENANT_KEY),
  );
  const restored = useRef(false);

  const applySession = useCallback(
    (nextUser: User, nextTenants: Tenant[], preferredTenantId?: string) => {
      setUser(nextUser);
      setTenants(nextTenants);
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
    localStorage.removeItem(TENANT_KEY);
    setUser(null);
    setTenants([]);
    setActiveTenantId(null);
    setStatus("anonymous");
  }, []);

  // Sessão morreu (refresh recusado): volta pro login.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      setUser(null);
      setTenants([]);
      setActiveTenantId(null);
      setStatus("anonymous");
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  // Ao abrir já logado, restaura a sessão com GET /me (o cliente renova
  // o access token sozinho se ele tiver vencido).
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    if (!getAccessToken() && !getRefreshToken()) {
      setStatus("anonymous");
      return;
    }
    api<{ user: User; tenants: Tenant[] }>("/me")
      .then((data) => applySession(data.user, data.tenants ?? []))
      .catch(() => clearSession());
  }, [applySession, clearSession]);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await api<SessionResponse>("/auth/login", {
        method: "POST",
        body: { email, password },
        auth: false,
      });
      setTokens(data.accessToken, data.refreshToken);
      applySession(data.user, data.tenants ?? []);
    },
    [applySession],
  );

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
    localStorage.setItem(TENANT_KEY, tenantId);
    setActiveTenantId(tenantId);
  }, []);

  const createTenant = useCallback(
    async (name: string) => {
      const data = await api<unknown>("/tenants", {
        method: "POST",
        body: { name },
      });
      const tenant = unwrapItem<Tenant>(data, "tenant");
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
  }, [applySession]);

  const value = useMemo<AuthState>(
    () => ({
      status,
      user,
      tenants,
      activeTenant: tenants.find((t) => t.id === activeTenantId) ?? null,
      login,
      register,
      logout,
      selectTenant,
      createTenant,
      refreshSession,
    }),
    [
      status,
      user,
      tenants,
      activeTenantId,
      login,
      register,
      logout,
      selectTenant,
      createTenant,
      refreshSession,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth fora do AuthProvider");
  return ctx;
}
