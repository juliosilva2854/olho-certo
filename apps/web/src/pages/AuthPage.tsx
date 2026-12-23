// Login / cadastro / esqueci minha senha (fase 5).
// AuthPage é a tela cheia; AuthForm é o mesmo formulário embutível
// (página pública de convite usa com e-mail travado no do convite).

import { useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import { Brand } from "../components";
import { Icon, type IconName } from "../icons";
import { forgotPassword } from "../resources";

type AuthMode = "login" | "register" | "forgot";

export function AuthPage() {
  return (
    <main className="auth-page">
      <section className="auth-hero">
        <Brand />
        <h1>Nenhuma mesa esperando à toa.</h1>
        <p>
          Catálogo, mapa do salão e equipe num lugar só — e, em breve, a câmera
          de olho nas mesas vagas e nos pedidos parados.
        </p>
        <ul className="auth-hero-points">
          {(
            [
              ["catalog", "Cardápio e praças organizados"],
              ["salon", "Mapa do salão do seu jeito"],
              ["team", "Equipe com papéis por estabelecimento"],
              ["qr", "Cardápio QR na mesa, com a sua cor"],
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
  const { login, register } = useAuth();
  const [mode, setMode] = useState<AuthMode>("login");
  const [tenantName, setTenantName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [forgotSent, setForgotSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") {
        await login(email.trim(), password);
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
                required
                autoComplete="name"
              />
            </label>
          </>
        )}
        <label className="field">
          <span>E-mail</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@exemplo.com"
            required
            readOnly={lockEmail}
            autoComplete="email"
          />
          {lockEmail && <small>E-mail do convite — use este para aceitar.</small>}
        </label>
        <label className="field">
          <span>Senha</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === "register" ? "Mínimo de 8 caracteres" : "Sua senha"}
            required
            minLength={mode === "register" ? 8 : undefined}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
          />
        </label>

        {mode === "login" && (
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
    </div>
  );
}
