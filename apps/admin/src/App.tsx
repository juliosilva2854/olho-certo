// Painel master do Olho Certo — plataforma SEPARADA do sistema do
// cliente (apps/web). Login próprio, porta própria (5174) e sessão
// própria: só entra quem é admin da plataforma (platformRole
// "admin", definido no servidor via PLATFORM_ADMIN_EMAILS). Quem não
// é admin é recusado no login e não vê tela nenhuma; a API também
// responde 404 em /admin/* para não-admin.

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  api, clearTokens, errorMessage, getAccessToken, getRefreshToken,
  setSessionExpiredHandler, setTokens,
} from "./api";
import { AdminPage } from "./AdminPage";
import { Brand, Loading, ToastProvider } from "./components";
import { Icon } from "./icons";
import type { User } from "./types";

type Status = "loading" | "anonymous" | "admin";

const NOT_ADMIN =
  "Esta conta não é administradora da plataforma. " +
  "O painel master é só para o desenvolvedor/vendedor do Olho Certo; " +
  "para usar o sistema do estabelecimento, abra o endereço do cliente.";

export function App() {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<User | null>(null);
  const restored = useRef(false);

  const clearSession = useCallback(() => {
    clearTokens();
    setUser(null);
    setStatus("anonymous");
  }, []);

  useEffect(() => {
    setSessionExpiredHandler(clearSession);
    return () => setSessionExpiredHandler(null);
  }, [clearSession]);

  // Restaura a sessão; se a conta deixou de ser admin, encerra.
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    if (!getAccessToken() && !getRefreshToken()) {
      setStatus("anonymous");
      return;
    }
    api<{ user: User }>("/me")
      .then((data) => {
        if (data.user.platformRole !== "admin") {
          clearSession();
          return;
        }
        setUser(data.user);
        setStatus("admin");
      })
      .catch(clearSession);
  }, [clearSession]);

  async function handleLogin(email: string, password: string) {
    const data = await api<{
      user: User; accessToken: string; refreshToken: string;
    }>("/auth/login", {
      method: "POST", body: { email, password }, auth: false,
    });
    if (data.user.platformRole !== "admin") {
      // Recusa clara e nenhuma sessão guardada.
      throw new Error(NOT_ADMIN);
    }
    setTokens(data.accessToken, data.refreshToken);
    setUser(data.user);
    setStatus("admin");
  }

  async function handleLogout() {
    const refreshToken = getRefreshToken();
    try {
      if (refreshToken) {
        await api("/auth/logout", {
          method: "POST", body: { refreshToken }, auth: false,
        });
      }
    } catch {
      // Sessão local encerra de qualquer forma.
    } finally {
      clearSession();
    }
  }

  if (status === "loading") {
    return (
      <div className="admin-boot">
        <Loading label="Abrindo o painel master…" />
      </div>
    );
  }

  if (status === "anonymous") {
    return (
      <ToastProvider>
        <AdminLogin onLogin={handleLogin} />
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      <div className="admin-shell">
        <header className="admin-topbar">
          <div className="admin-brand">
            <Brand />
            <span className="badge badge-platform">
              Painel master · desenvolvedor
            </span>
          </div>
          <div className="admin-user">
            <span className="muted">
              {user?.name} · {user?.email}
            </span>
            <button
              type="button"
              className="button button-small button-secondary"
              onClick={() => void handleLogout()}
            >
              <Icon name="logout" size={15} /> Sair
            </button>
          </div>
        </header>
        <main className="admin-main">
          <AdminPage />
        </main>
      </div>
    </ToastProvider>
  );
}

function AdminLogin({
  onLogin,
}: {
  onLogin: (email: string, password: string) => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onLogin(email.trim(), password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-login">
      <form className="card admin-login-card" onSubmit={submit}>
        <Brand />
        <span className="badge badge-platform">
          Painel master · desenvolvedor
        </span>
        <h1>Console do desenvolvedor</h1>
        <p className="muted">
          Clientes, planos, assinaturas e cobrança da plataforma.
          Acesso restrito ao admin — o sistema do estabelecimento
          fica em outro endereço.
        </p>
        {error && (
          <p className="form-error" role="alert">{error}</p>
        )}
        <label className="field">
          <span>E-mail do admin</span>
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Senha</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className="button button-primary"
          disabled={busy}
        >
          {busy ? "Entrando…" : "Entrar no painel master"}
        </button>
      </form>
    </div>
  );
}
