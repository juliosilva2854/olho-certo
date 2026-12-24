// Painel master do Olho Certo — plataforma SEPARADA do sistema do
// cliente (apps/web). Login próprio, porta própria (5174) e sessão
// própria: só entra quem é admin da plataforma (platformRole
// "admin", definido no servidor via PLATFORM_ADMIN_EMAILS). Quem não
// é admin é recusado no login e não vê tela nenhuma; a API também
// responde 404 em /admin/* para não-admin.

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError, api, clearTokens, errorMessage, getAccessToken,
  getGoogleAuthEnabled, getRefreshToken, googleAuthStartUrl,
  setSessionExpiredHandler, setTokens,
} from "./api";
import { AdminPage } from "./AdminPage";
import { TotpSettings } from "./TotpSettings";
import { Brand, Loading, ToastProvider } from "./components";
import { Icon } from "./icons";
import type { User } from "./types";
import "./auth.css";

type Status = "loading" | "anonymous" | "admin";

const NOT_ADMIN =
  "Esta conta não é administradora da plataforma. " +
  "O painel master é só para o desenvolvedor/vendedor do Olho Certo; " +
  "para usar o sistema do estabelecimento, abra o endereço do cliente.";

/** Erro do retorno do Google, exibido uma vez na tela de login. */
const GOOGLE_ERROR_FLASH_KEY = "olho-certo-admin.googleAuthError";

/** Mensagem pt-BR para cada código de erro do fluxo do Google. */
function googleErrorMessage(code: string): string {
  switch (code) {
    case "google_not_admin":
    case "google_needs_tenant":
      return "Esta conta Google não é administradora da plataforma. " +
        "O painel master é só para o desenvolvedor/vendedor do " +
        "Olho Certo — entre com o Google do admin ou com e-mail e senha.";
    case "google_email_unverified":
    case "google_unverified_email":
    case "email_not_verified":
    case "email_unverified":
      return "O e-mail desta conta Google ainda não foi verificado " +
        "no Google. Verifique o e-mail na sua conta Google ou " +
        "entre com e-mail e senha.";
    case "google_not_configured":
    case "google_disabled":
      return "Login com Google ainda não configurado neste servidor. " +
        "Entre com e-mail e senha.";
    case "google_cancelled":
    case "google_canceled":
    case "access_denied":
      return "Login com Google cancelado. Você pode tentar de novo " +
        "ou entrar com e-mail e senha.";
    default:
      return "Não foi possível entrar com o Google agora. " +
        "Tente de novo ou entre com e-mail e senha.";
  }
}

/**
 * Retorno do Google (/auth/google?ticket=... ou ?error=...), lido
 * uma vez na carga do módulo: o ticket é de uso único e sai da URL
 * imediatamente (histórico/compartilhamento).
 */
const GOOGLE_CALLBACK: {
  ticket: string | null;
  error: string | null;
  needsTenant: boolean;
} | null = (() => {
  if (!/^\/auth\/google\/?$/.test(window.location.pathname)) return null;
  const params = new URLSearchParams(window.location.search);
  const callback = {
    ticket: params.get("ticket"),
    error: params.get("error"),
    needsTenant: params.get("needsTenant") === "1",
  };
  window.history.replaceState(null, "", window.location.pathname);
  return callback;
})();

/** Logo "G" oficial do Google (SVG inline, cores oficiais). */
function GoogleLogo() {
  return (
    <svg
      className="auth-google-logo"
      width="20"
      height="20"
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#FFC107"
        d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"
      />
      <path
        fill="#FF3D00"
        d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.412-11.283-8.095l-6.522 5.025C9.505 39.556 16.227 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571.001-.001.002-.001.003-.002l6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"
      />
    </svg>
  );
}

type GoogleConfigState = "loading" | "enabled" | "disabled" | "error";

/**
 * Botão "Entrar com Google". Sem Google configurado no servidor, o
 * botão fica desabilitado COM a explicação — nunca some sem dizer
 * o porquê.
 */
function GoogleSignInButton() {
  const [config, setConfig] = useState<GoogleConfigState>("loading");

  useEffect(() => {
    let cancelled = false;
    getGoogleAuthEnabled()
      .then((enabled) => {
        if (!cancelled) setConfig(enabled ? "enabled" : "disabled");
      })
      .catch(() => {
        if (!cancelled) setConfig("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const note =
    config === "disabled"
      ? "Login com Google ainda não configurado neste servidor"
      : config === "error"
        ? "Não foi possível verificar o login com Google neste " +
          "servidor agora — e-mail e senha continuam funcionando."
        : config === "loading"
          ? "Verificando o login com Google…"
          : null;

  return (
    <>
      <button
        type="button"
        className="button button-secondary auth-google-button"
        disabled={config !== "enabled"}
        aria-describedby={note ? "auth-google-note" : undefined}
        onClick={() => {
          window.location.assign(googleAuthStartUrl());
        }}
      >
        <GoogleLogo />
        Entrar com Google
      </button>
      {note && (
        <p className="auth-google-note" id="auth-google-note">
          {note}
        </p>
      )}
    </>
  );
}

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
    // Retorno do Google: quem manda é a troca do ticket.
    if (GOOGLE_CALLBACK) {
      setStatus("anonymous");
      return;
    }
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

  /**
   * Retorno do Google: troca o ticket pela sessão. Retorna o
   * desafio quando o 2FA está ativo (continua exigido após o
   * Google); conta que não é admin é recusada sem guardar sessão.
   */
  async function handleGoogleExchange(
    ticket: string,
  ): Promise<string | null> {
    const data = await api<{
      user?: User; accessToken?: string; refreshToken?: string;
      totpRequired?: boolean; challengeToken?: string;
    }>("/auth/google/exchange", {
      method: "POST", body: { ticket }, auth: false,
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

  // Retorno do Google tem tela própria até entrar (ou voltar ao
  // login com a mensagem do erro).
  if (GOOGLE_CALLBACK) {
    return (
      <ToastProvider>
        <AdminGoogleCallback
          callback={GOOGLE_CALLBACK}
          onExchange={handleGoogleExchange}
          onTotp={handleTotpLogin}
        />
      </ToastProvider>
    );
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

  // Erro do retorno do Google: a tela de retorno guarda a mensagem
  // e volta para cá; exibe uma vez só.
  useEffect(() => {
    try {
      const flash = sessionStorage.getItem(GOOGLE_ERROR_FLASH_KEY);
      if (flash) {
        sessionStorage.removeItem(GOOGLE_ERROR_FLASH_KEY);
        setError(flash);
      }
    } catch {
      // sessionStorage indisponível: segue sem a mensagem.
    }
  }, []);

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
        {!challenge && (
          <>
            <div className="auth-divider" aria-hidden="true">
              <span>ou</span>
            </div>
            <GoogleSignInButton />
          </>
        )}
      </form>
    </div>
  );
}

/**
 * Retorno do login com Google no master (/auth/google). Conta nova
 * (needsTenant) aqui significa "não é admin": o painel master não
 * cria estabelecimento. Com 2FA ativo, o código continua exigido.
 */
function AdminGoogleCallback({
  callback, onExchange, onTotp,
}: {
  callback: {
    ticket: string | null;
    error: string | null;
    needsTenant: boolean;
  };
  /** Retorna o desafio do 2FA quando ativo; null = já entrou. */
  onExchange: (ticket: string) => Promise<string | null>;
  onTotp: (challengeToken: string, code: string) => Promise<void>;
}) {
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // Ticket é de uso único: troca uma vez só (StrictMode em dev
    // roda o efeito duas vezes).
    if (started.current) return;
    started.current = true;

    function backToLogin(message: string) {
      try {
        sessionStorage.setItem(GOOGLE_ERROR_FLASH_KEY, message);
      } catch {
        // Sem sessionStorage a mensagem se perde, mas o login abre.
      }
      window.location.replace("/");
    }

    if (callback.error || !callback.ticket) {
      backToLogin(googleErrorMessage(callback.error ?? "google_error"));
      return;
    }
    if (callback.needsTenant) {
      backToLogin(googleErrorMessage("google_not_admin"));
      return;
    }
    void (async () => {
      try {
        const next = await onExchange(callback.ticket as string);
        if (next) {
          setChallenge(next);
        } else {
          window.location.replace("/");
        }
      } catch (err) {
        if (
          err instanceof ApiError &&
          (err.status === 409 || err.code === "google_needs_tenant")
        ) {
          backToLogin(googleErrorMessage("google_not_admin"));
        } else if (
          err instanceof ApiError && err.code.startsWith("google_")
        ) {
          backToLogin(googleErrorMessage(err.code));
        } else {
          // Inclui a recusa local de conta não-admin (applyLogin).
          backToLogin(errorMessage(err));
        }
      }
    })();
    // Só na montagem: callbacks e handlers são estáveis aqui.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitTotp(e: FormEvent) {
    e.preventDefault();
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      await onTotp(challenge, code.trim());
      window.location.replace("/");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="admin-login">
      <div className="card admin-login-card">
        <Brand />
        <span className="badge badge-platform">
          Painel master · desenvolvedor
        </span>
        {challenge ? (
          <form onSubmit={submitTotp} className="form">
            <h1>Verificação em duas etapas</h1>
            <p className="muted">
              Conta Google confirmada. Informe o código de 6 dígitos
              do seu app autenticador — ou um código de recuperação.
            </p>
            {error && (
              <p className="form-error" role="alert">{error}</p>
            )}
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
            <button
              type="submit"
              className="button button-primary"
              disabled={busy}
            >
              {busy ? "Confirmando…" : "Confirmar código"}
            </button>
            <a className="button button-ghost" href="/">
              Cancelar e voltar para o login
            </a>
          </form>
        ) : (
          <>
            <h1>Entrando com o Google…</h1>
            <Loading label="Confirmando sua conta Google…" />
          </>
        )}
      </div>
    </div>
  );
}
