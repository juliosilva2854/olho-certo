// Login / cadastro / esqueci minha senha (fase 5).
// AuthPage é a tela cheia; AuthForm é o mesmo formulário embutível
// (página pública de convite usa com e-mail travado no do convite).
// Três caminhos de entrada: e-mail+senha (principal), Google e PIN
// da equipe. GoogleCallbackPage é o retorno /auth/google do OAuth.

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError, errorMessage, getGoogleAuthEnabled, googleAuthStartUrl,
} from "../api";
import { useAuth } from "../auth";
import { Brand, Loading } from "../components";
import { Icon, type IconName } from "../icons";
import { forgotPassword, getTerminal } from "../resources";
import "./auth.css";

type AuthMode = "login" | "register" | "forgot" | "pin";

/** Erro do retorno do Google, exibido uma vez na tela de entrada. */
const GOOGLE_ERROR_FLASH_KEY = "olho-certo.googleAuthError";

/** Mensagem pt-BR para cada código de erro do fluxo do Google. */
function googleErrorMessage(code: string): string {
  switch (code) {
    case "google_not_admin":
      return "Esta conta Google não é administradora da plataforma. " +
        "Entre com e-mail e senha ou com a conta certa.";
    case "google_invite_email_mismatch":
      return "A conta Google escolhida não é a do convite. " +
        "Entre com o Google do e-mail convidado ou use e-mail e senha.";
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
 * Botão "Entrar com Google". Se o servidor não tem o Google
 * configurado, o botão fica desabilitado COM a explicação — nunca
 * some sem dizer o porquê. `inviteToken` repassa o convite.
 */
function GoogleSignInButton({
  inviteToken,
}: {
  inviteToken?: string | null;
}) {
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
        className="button button-secondary button-block auth-google-button"
        disabled={config !== "enabled"}
        aria-describedby={note ? "auth-google-note" : undefined}
        onClick={() => {
          window.location.assign(googleAuthStartUrl(inviteToken));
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

export function AuthPage() {
  return (
    <main className="auth-page">
      <section className="auth-hero">
        <Brand />
        <h1>Nenhuma mesa esperando à toa.</h1>
        <p>
          PDV, cardápio QR, delivery e a câmera de olho nas mesas vagas
          e nos pedidos parados — num lugar só.
        </p>
        <ul className="auth-hero-points">
          {(
            [
              ["pdv", "PDV e mapa do salão ao vivo"],
              ["qr", "Cardápio QR coletivo ou individual"],
              ["delivery", "Delivery próprio e canais num quadro só"],
              ["camera", "Alertas de mesa vaga e pedido parado"],
            ] as [IconName, string][]
          ).map(([icon, label]) => (
            <li key={label}>
              <Icon name={icon} size={21} />
              {label}
            </li>
          ))}
        </ul>
      </section>

      <section className="auth-card">
        <AuthForm />
      </section>
    </main>
  );
}

export function AuthForm({
  initialEmail = "",
  lockEmail = false,
  registerHint,
  inviteToken,
}: {
  initialEmail?: string;
  /** Convite: o e-mail precisa ser o do convite, então não edita. */
  lockEmail?: boolean;
  /** Texto extra no cadastro (ex.: convite cria conta + loja própria). */
  registerHint?: string;
  /**
   * Token do convite de equipe: repassado ao login com Google para
   * o aceite acontecer no mesmo fluxo. Sem a prop, é lido da URL
   * /convite/:token (é onde este formulário aparece com convite).
   */
  inviteToken?: string;
}) {
  const inviteFromUrl =
    window.location.pathname.match(/^\/convite\/([^/]+)\/?$/)?.[1];
  let invite: string | null = inviteToken ?? null;
  if (!invite && inviteFromUrl) {
    try {
      invite = decodeURIComponent(inviteFromUrl);
    } catch {
      invite = inviteFromUrl;
    }
  }
  const { login, completeTotpLogin, register } = useAuth();
  const [mode, setMode] = useState<AuthMode>("login");
  const [tenantName, setTenantName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [forgotSent, setForgotSent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // 2FA (admin da plataforma): desafio + código do autenticador.
  const [totpChallenge, setTotpChallenge] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [busy, setBusy] = useState(false);

  // Erro do retorno do Google (/auth/google?error=...): a página de
  // retorno guarda a mensagem e volta para cá; exibe uma vez só.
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

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login" && totpChallenge) {
        await completeTotpLogin(totpChallenge, totpCode.trim());
      } else if (mode === "login") {
        const challenge = await login(email.trim(), password);
        if (challenge) {
          setTotpChallenge(challenge);
          setPassword("");
        }
      } else if (mode === "register") {
        await register({
          tenantName: tenantName.trim(),
          name: name.trim(),
          email: email.trim(),
          password,
        });
      } else {
        // A API responde ok sempre (não revela se o e-mail existe) e a
        // mensagem é genérica pelo mesmo motivo.
        await forgotPassword(email.trim());
        setForgotSent(true);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setForgotSent(false);
    setTotpChallenge(null);
    setTotpCode("");
  }

  if (mode === "forgot") {
    return (
      <div className="auth-form-wrap">
        <h2 className="auth-form-title">Esqueci minha senha</h2>
        {forgotSent ? (
          <>
            <div className="alert alert-success" role="status">
              Se houver uma conta com <strong>{email.trim()}</strong>, enviamos
              um link para redefinir a senha. Confira sua caixa de entrada (e o
              spam) — o link vale por tempo limitado.
            </div>
            <button
              type="button"
              className="button button-primary button-block"
              onClick={() => switchMode("login")}
            >
              Voltar para o login
            </button>
          </>
        ) : (
          <form onSubmit={handleSubmit} className="form">
            <p className="muted">
              Informe o e-mail da conta e enviamos um link para criar uma senha
              nova.
            </p>
            <label className="field">
              <span>E-mail</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@exemplo.com"
            maxLength={254}
                required
                readOnly={lockEmail}
                autoComplete="email"
              />
            </label>
            {error && (
              <div className="alert alert-error" role="alert">
                {error}
              </div>
            )}
            <button
              type="submit"
              className="button button-primary button-block"
              disabled={busy}
            >
              {busy ? "Enviando…" : "Enviar link de redefinição"}
            </button>
            <p className="auth-switch">
              Lembrou a senha?{" "}
              <button
                type="button"
                className="link-button"
                onClick={() => switchMode("login")}
              >
                Faça login
              </button>
            </p>
          </form>
        )}
      </div>
    );
  }

  if (mode === "pin") {
    return (
      <div className="auth-form-wrap">
        <h2 className="auth-form-title">PIN da equipe</h2>
        <PinTerminal />
        <p className="auth-switch">
          <button
            type="button"
            className="link-button"
            onClick={() => switchMode("login")}
          >
            Voltar para e-mail e senha
          </button>
        </p>
      </div>
    );
  }

  return (
    <div className="auth-form-wrap">
      <div className="auth-tabs" role="tablist" aria-label="Entrar ou criar conta">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "login"}
          className={mode === "login" ? "auth-tab active" : "auth-tab"}
          onClick={() => switchMode("login")}
        >
          Entrar
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "register"}
          className={mode === "register" ? "auth-tab active" : "auth-tab"}
          onClick={() => switchMode("register")}
        >
          Criar estabelecimento
        </button>
      </div>

      <form onSubmit={handleSubmit} className="form">
        {mode === "register" && (
          <>
            {registerHint && <p className="muted">{registerHint}</p>}
            <label className="field">
              <span>Nome da loja</span>
              <input
                value={tenantName}
                onChange={(e) => setTenantName(e.target.value)}
                placeholder="Ex.: Bar do Julio"
                maxLength={120}
                required
                autoComplete="organization"
              />
            </label>
            <label className="field">
              <span>Seu nome</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Como a equipe te conhece"
                maxLength={120}
                required
                autoComplete="name"
              />
            </label>
          </>
        )}
        {totpChallenge ? (
          <>
            <p className="muted">
              Senha conferida. Informe o código de 6 dígitos do seu
              app autenticador — ou um código de recuperação.
            </p>
            <label className="field">
              <span>Código de verificação</span>
              <input
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="000000"
                autoComplete="one-time-code"
                inputMode="numeric"
                autoFocus
                required
              />
            </label>
          </>
        ) : (
        <>
        <label className="field">
          <span>E-mail</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@exemplo.com"
            maxLength={254}
            required
            readOnly={lockEmail}
            autoComplete="email"
          />
          {lockEmail && <small>E-mail do convite — use este para aceitar.</small>}
        </label>
        <label className="field">
          <span>Senha</span>
          <span className="password-field">
          <input
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === "register" ? "Mínimo de 8 caracteres" : "Sua senha"}
            required
            minLength={mode === "register" ? 8 : undefined}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            maxLength={200}
          />
              <button
                type="button"
                className="password-toggle"
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((v) => !v)}
              >
                <Icon name="eye" size={19} />
              </button>
              </span>
        </label>

        </>
        )}
        {mode === "login" && !totpChallenge && (
          <p className="auth-forgot-row">
            <button
              type="button"
              className="link-button"
              onClick={() => switchMode("forgot")}
            >
              Esqueci minha senha
            </button>
          </p>
        )}

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        <button
          type="submit"
          className="button button-primary button-block"
          disabled={busy}
        >
          {busy
            ? "Aguarde…"
            : totpChallenge
              ? "Confirmar código"
              : mode === "login"
                ? "Entrar"
                : "Criar conta e estabelecimento"}
        </button>

        <p className="auth-switch">
          {mode === "login" ? (
            <>
              Ainda não tem conta?{" "}
              <button
                type="button"
                className="link-button"
                onClick={() => switchMode("register")}
              >
                Cadastre seu estabelecimento
              </button>
            </>
          ) : (
            <>
              Já tem conta?{" "}
              <button
                type="button"
                className="link-button"
                onClick={() => switchMode("login")}
              >
                Faça login
              </button>
            </>
          )}
        </p>
      </form>

      {/* Caminhos alternativos de entrada (somem no desafio 2FA,
          que precisa ser concluído para entrar). */}
      {!totpChallenge && (
        <div className="auth-alt-actions">
          <div className="auth-divider" aria-hidden="true">
            <span>ou</span>
          </div>
          <GoogleSignInButton inviteToken={invite} />
          {mode === "login" && !lockEmail && (
            <>
              <button
                type="button"
                className="button button-secondary button-block"
                onClick={() => switchMode("pin")}
              >
                Entrar com PIN
              </button>
              <p className="auth-pin-note">
                Para a equipe, no terminal compartilhado — PIN de
                8 dígitos definido pelo gerente.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}


// Terminal compartilhado: estabelecimento lembrado neste aparelho +
// teclado numérico grande. Digitar o PIN entra direto com o papel da
// pessoa (sessão curta, sem áreas sensíveis). O slug é confirmado na
// API sem listar a equipe.
const TERMINAL_KEY = "olho-certo.terminalTenant";

function PinTerminal() {
  const { pinLogin } = useAuth();
  const [tenant, setTenant] = useState<{ name: string; slug: string } | null>(
    () => {
      try {
        const raw = localStorage.getItem(TERMINAL_KEY);
        return raw ? (JSON.parse(raw) as { name: string; slug: string }) : null;
      } catch {
        return null;
      }
    },
  );
  const [slug, setSlug] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function chooseTenant(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await getTerminal(slug.trim().toLowerCase());
      const chosen = { name: data.tenant.name, slug: data.tenant.slug };
      localStorage.setItem(TERMINAL_KEY, JSON.stringify(chosen));
      setTenant(chosen);
      setPin("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitPin(nextPin: string) {
    if (!tenant || busy || nextPin.length !== 8) return;
    setBusy(true);
    setError(null);
    try {
      await pinLogin(tenant.slug, nextPin);
    } catch (err) {
      // PIN recusado pode ser PIN antigo (4–6 dígitos): eles foram
      // desativados na troca para 8 dígitos.
      const base = errorMessage(err);
      setError(
        err instanceof ApiError && err.status === 401
          ? `${base} PINs antigos foram desativados por segurança; ` +
            "peça ao gerente para definir um novo PIN de 8 dígitos."
          : base,
      );
      setPin("");
    } finally {
      setBusy(false);
    }
  }

  function press(digit: string) {
    if (busy || pin.length >= 8) return;
    setError(null);
    const next = pin + digit;
    setPin(next);
    // Completou os 8 dígitos: entra direto, sem botão extra.
    if (next.length === 8) void submitPin(next);
  }

  if (!tenant) {
    return (
      <form onSubmit={chooseTenant} className="form">
        <p className="muted">
          Terminal da equipe: informe o código do estabelecimento uma
          vez — ele fica lembrado neste aparelho. Depois é só digitar
          o PIN de 8 dígitos.
        </p>
        <label className="field">
          <span>Código do estabelecimento</span>
          <input
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="Ex.: bar-do-julio"
            autoComplete="off"
            required
          />
          <small>É o endereço curto da loja, definido no cadastro.</small>
        </label>
        {error && (
          <div className="alert alert-error" role="alert">{error}</div>
        )}
        <button
          type="submit"
          className="button button-primary button-block"
          disabled={busy}
        >
          {busy ? "Conferindo…" : "Usar este estabelecimento"}
        </button>
      </form>
    );
  }

  return (
    <div className="pin-terminal">
      <p className="muted">
        <strong>{tenant.name}</strong> · digite seu PIN de 8 dígitos
        para entrar
      </p>
      <div
        className="pin-dots"
        aria-label={`PIN com ${pin.length} de 8 dígitos`}
      >
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <span
            key={i}
            className={`pin-dot${i < pin.length ? " pin-dot-filled" : ""}`}
          />
        ))}
      </div>
      {error && (
        <div className="alert alert-error" role="alert">{error}</div>
      )}
      <div className="pin-keypad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "limpar", "0", "apagar"]
          .map((key) => (
            <button
              key={key}
              type="button"
              className="pin-key"
              disabled={busy}
              aria-label={
                key === "limpar" ? "Limpar PIN"
                  : key === "apagar" ? "Apagar último dígito" : key
              }
              onClick={() => {
                if (key === "limpar") setPin("");
                else if (key === "apagar") setPin((p) => p.slice(0, -1));
                else press(key);
              }}
            >
              {key === "limpar" ? "C" : key === "apagar" ? "⌫" : key}
            </button>
          ))}
      </div>
      <button
        type="button"
        className="button button-primary button-block"
        disabled={busy || pin.length !== 8}
        onClick={() => void submitPin(pin)}
      >
        {busy ? "Entrando…" : "Entrar com PIN"}
      </button>
      <p className="auth-switch">
        Outro estabelecimento?{" "}
        <button
          type="button"
          className="link-button"
          onClick={() => {
            localStorage.removeItem(TERMINAL_KEY);
            setTenant(null);
            setPin("");
            setError(null);
          }}
        >
          Trocar
        </button>
      </p>
    </div>
  );
}

// ---- Retorno do login com Google (/auth/google) ----

/**
 * O servidor devolve o navegador para cá com ?ticket=... (sessão
 * pronta ou conta nova), ?ticket=...&needsTenant=1 (falta o nome do
 * estabelecimento) ou ?error=<código>. O ticket é de uso único e
 * sai da URL assim que é lido.
 */
export function GoogleCallbackPage() {
  const { googleExchange, googleComplete, completeTotpLogin } = useAuth();
  const [step, setStep] = useState<
    "working" | "needsTenant" | "totp"
  >("working");
  const [tenantName, setTenantName] = useState("");
  const [totpChallenge, setTotpChallenge] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ticketRef = useRef<string | null>(null);
  const startedRef = useRef(false);

  function backToEntry(message: string) {
    try {
      sessionStorage.setItem(GOOGLE_ERROR_FLASH_KEY, message);
    } catch {
      // Sem sessionStorage a mensagem se perde, mas a entrada abre.
    }
    window.location.replace("/");
  }

  useEffect(() => {
    // Ticket é de uso único: o StrictMode roda o efeito duas vezes
    // em dev, mas a troca só pode acontecer uma.
    if (startedRef.current) return;
    startedRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const ticket = params.get("ticket");
    const errorCode = params.get("error");
    const needsTenant = params.get("needsTenant") === "1";
    // Limpa ticket/erro da URL (histórico e compartilhamento).
    window.history.replaceState(null, "", window.location.pathname);

    if (errorCode || !ticket) {
      backToEntry(googleErrorMessage(errorCode ?? "google_error"));
      return;
    }
    ticketRef.current = ticket;
    if (needsTenant) {
      setStep("needsTenant");
      return;
    }
    void (async () => {
      try {
        const challenge = await googleExchange(ticket);
        if (challenge) {
          setTotpChallenge(challenge);
          setStep("totp");
        } else {
          window.location.replace("/");
        }
      } catch (err) {
        if (
          err instanceof ApiError &&
          (err.status === 409 || err.code === "google_needs_tenant")
        ) {
          setStep("needsTenant");
        } else if (err instanceof ApiError && err.code.startsWith("google_")) {
          backToEntry(googleErrorMessage(err.code));
        } else {
          backToEntry(
            `Não foi possível entrar com o Google. ${errorMessage(err)}`,
          );
        }
      }
    })();
    // Só na montagem: googleExchange é estável (useCallback).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitTenant(e: FormEvent) {
    e.preventDefault();
    const ticket = ticketRef.current;
    if (!ticket) return;
    setBusy(true);
    setError(null);
    try {
      const challenge = await googleComplete(ticket, tenantName.trim());
      if (challenge) {
        setTotpChallenge(challenge);
        setStep("totp");
        setBusy(false);
      } else {
        window.location.replace("/");
      }
    } catch (err) {
      setError(
        err instanceof ApiError && err.code.startsWith("google_")
          ? googleErrorMessage(err.code)
          : errorMessage(err),
      );
      setBusy(false);
    }
  }

  async function submitTotp(e: FormEvent) {
    e.preventDefault();
    if (!totpChallenge) return;
    setBusy(true);
    setError(null);
    try {
      await completeTotpLogin(totpChallenge, totpCode.trim());
      window.location.replace("/");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main className="public-auth-page">
      <Brand />
      <section className="card public-auth-card">
        {step === "working" && (
          <>
            <h1>Entrando com o Google…</h1>
            <Loading label="Confirmando sua conta Google…" />
          </>
        )}

        {step === "needsTenant" && (
          <>
            <h1>Quase lá!</h1>
            <form onSubmit={submitTenant} className="form">
              <p className="muted">
                Sua conta Google foi confirmada. Como se chama o seu
                estabelecimento? É o nome que a equipe e os clientes
                vão ver.
              </p>
              <label className="field">
                <span>Nome do estabelecimento</span>
                <input
                  value={tenantName}
                  onChange={(e) => setTenantName(e.target.value)}
                  placeholder="Ex.: Bar do Julio"
                  maxLength={120}
                  required
                  autoComplete="organization"
                  autoFocus
                />
              </label>
              {error && (
                <div className="alert alert-error" role="alert">
                  {error}
                </div>
              )}
              <button
                type="submit"
                className="button button-primary button-block"
                disabled={busy || !tenantName.trim()}
              >
                {busy ? "Criando…" : "Criar estabelecimento e entrar"}
              </button>
              <p className="auth-switch">
                <a className="link-button" href="/">
                  Cancelar e voltar para a entrada
                </a>
              </p>
            </form>
          </>
        )}

        {step === "totp" && (
          <>
            <h1>Verificação em duas etapas</h1>
            <form onSubmit={submitTotp} className="form">
              <p className="muted">
                Conta Google confirmada. Informe o código de 6
                dígitos do seu app autenticador — ou um código de
                recuperação.
              </p>
              <label className="field">
                <span>Código de verificação</span>
                <input
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="000000"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  autoFocus
                  required
                />
              </label>
              {error && (
                <div className="alert alert-error" role="alert">
                  {error}
                </div>
              )}
              <button
                type="submit"
                className="button button-primary button-block"
                disabled={busy}
              >
                {busy ? "Confirmando…" : "Confirmar código"}
              </button>
              <p className="auth-switch">
                <a className="link-button" href="/">
                  Cancelar e voltar para a entrada
                </a>
              </p>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
