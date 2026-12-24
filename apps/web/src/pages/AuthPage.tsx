// Login / cadastro / esqueci minha senha (fase 5).
// AuthPage é a tela cheia; AuthForm é o mesmo formulário embutível
// (página pública de convite usa com e-mail travado no do convite).

import { useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import { Brand } from "../components";
import { Icon, type IconName } from "../icons";
import { forgotPassword, getTerminal } from "../resources";

type AuthMode = "login" | "register" | "forgot" | "pin";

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
}: {
  initialEmail?: string;
  /** Convite: o e-mail precisa ser o do convite, então não edita. */
  lockEmail?: boolean;
  /** Texto extra no cadastro (ex.: convite cria conta + loja própria). */
  registerHint?: string;
}) {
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
        {!lockEmail && (
          <button
            type="button"
            role="tab"
            aria-selected={mode === "pin"}
            className={mode === "pin" ? "auth-tab active" : "auth-tab"}
            onClick={() => switchMode("pin")}
          >
            PIN da equipe
          </button>
        )}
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

      {mode === "pin" ? (
        <PinTerminal />
      ) : (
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
    if (!tenant || busy) return;
    setBusy(true);
    setError(null);
    try {
      await pinLogin(tenant.slug, nextPin);
    } catch (err) {
      setError(errorMessage(err));
      setPin("");
    } finally {
      setBusy(false);
    }
  }

  function press(digit: string) {
    if (busy) return;
    setError(null);
    setPin((current) => {
      const next = (current + digit).slice(0, 6);
      return next;
    });
  }

  if (!tenant) {
    return (
      <form onSubmit={chooseTenant} className="form">
        <p className="muted">
          Terminal da equipe: informe o código do estabelecimento uma
          vez — ele fica lembrado neste aparelho. Depois é só digitar
          o PIN.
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
        <strong>{tenant.name}</strong> · digite seu PIN para entrar
      </p>
      <div className="pin-dots" aria-label={`PIN com ${pin.length} dígitos`}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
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
        disabled={busy || pin.length < 4}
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
