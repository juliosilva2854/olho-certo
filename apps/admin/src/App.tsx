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
import { TotpSettings } from "./TotpSettings";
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
  const handleLogoutRef = useRef<() => Promise<void>>(
    async () => undefined);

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

  async function applyLogin(data: {
    user: User; accessToken: string; refreshToken: string;
  }) {
    if (data.user.platformRole !== "admin") {
      // Recusa clara e nenhuma sessão guardada.
      throw new Error(NOT_ADMIN);
    }
    setTokens(data.accessToken, data.refreshToken);
    setUser(data.user);
    setStatus("admin");
  }

  /** Retorna o desafio quando o 2FA está ativo; null = já entrou. */
  async function handleLogin(
    email: string, password: string,
  ): Promise<string | null> {
    const data = await api<{
      user?: User; accessToken?: string; refreshToken?: string;
      totpRequired?: boolean; challengeToken?: string;
    }>("/auth/login", {
      method: "POST", body: { email, password }, auth: false,
    });
    if (data.totpRequired && data.challengeToken)
      return data.challengeToken;
    await applyLogin(data as {
      user: User; accessToken: string; refreshToken: string;
    });
    return null;
  }

  async function handleTotpLogin(challengeToken: string, code: string) {
    const data = await api<{
      user: User; accessToken: string; refreshToken: string;
    }>("/auth/login/totp", {
      method: "POST", body: { challengeToken, code }, auth: false,
    });
    await applyLogin(data);
  }

  // Bloqueio por inatividade do master: 30 min sem interagir
  // encerra a sessão (revoga o refresh e volta ao login). O painel
  // concentra todos os clientes; aba esquecida aberta não pode
  // ficar logada o dia todo.
  useEffect(() => {
    if (status !== "admin") return;
    let timer = window.setTimeout(
      () => void handleLogoutRef.current(), 30 * 60 * 1000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => void handleLogoutRef.current(), 30 * 60 * 1000);
    };
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    for (const event of events)
      window.addEventListener(event, reset, { passive: true });
    return () => {
      window.clearTimeout(timer);
      for (const event of events)
        window.removeEventListener(event, reset);
    };
  }, [status]);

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

  handleLogoutRef.current = handleLogout;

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
        <AdminLogin onLogin={handleLogin} onTotp={handleTotpLogin} />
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
          <TotpSettings onForceLogout={clearSession} />
          <AdminPage />
        </main>
      </div>
    </ToastProvider>
  );
}

function AdminLogin({
  onLogin, onTotp,
}: {
  /** Retorna o desafio do 2FA quando ativo; null = login fechado. */
  onLogin: (email: string, password: string) => Promise<string | null>;
  onTotp: (challengeToken: string, code: string) => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (challenge) {
        await onTotp(challenge, code.trim());
      } else {
        const next = await onLogin(email.trim(), password);
        if (next) {
          setChallenge(next);
          setPassword("");
        }
      }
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
        {challenge ? (
          <>
            <p className="muted">
              Senha conferida. Informe o código de 6 dígitos do seu
              app autenticador — ou um código de recuperação.
            </p>
            <label className="field">
              <span>Código de verificação</span>
              <input
                autoComplete="one-time-code"
                inputMode="numeric"
                autoFocus
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="000000"
              />
            </label>
          </>
        ) : (
        <>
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
        </>
        )}
        <button
          type="submit"
          className="button button-primary"
          disabled={busy}
        >
          {busy ? "Entrando…"
            : challenge ? "Confirmar código"
            : "Entrar no painel master"}
        </button>
        {challenge && (
          <button
            type="button"
            className="button button-ghost"
            disabled={busy}
            onClick={() => {
              setChallenge(null);
              setCode("");
              setError(null);
            }}
          >
            Voltar
          </button>
        )}
      </form>
    </div>
  );
}
