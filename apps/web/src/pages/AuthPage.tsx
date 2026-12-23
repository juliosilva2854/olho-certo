import { useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import { Brand } from "../components";

export function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [tenantName, setTenantName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") {
        await login(email.trim(), password);
      } else {
        await register({
          tenantName: tenantName.trim(),
          name: name.trim(),
          email: email.trim(),
          password,
        });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function switchMode(next: "login" | "register") {
    setMode(next);
    setError(null);
  }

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
          <li>Cardápio e praças organizados</li>
          <li>Mapa do salão do seu jeito</li>
          <li>Papéis por estabelecimento</li>
        </ul>
      </section>

      <section className="auth-card">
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
              autoComplete="email"
            />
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

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="button button-primary button-block" disabled={busy}>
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
                <button type="button" className="link-button" onClick={() => switchMode("register")}>
                  Cadastre seu estabelecimento
                </button>
              </>
            ) : (
              <>
                Já tem conta?{" "}
                <button type="button" className="link-button" onClick={() => switchMode("login")}>
                  Faça login
                </button>
              </>
            )}
          </p>
        </form>
      </section>
    </main>
  );
}
