// Páginas públicas da fase 5, no mesmo mecanismo do /menu/:token
// (detectadas no main.tsx, sem roteador):
// - /redefinir-senha/:token — nova senha a partir do link do e-mail.
// - /convite/:token — aceitar convite de equipe (login/cadastro embutido
//   quando deslogado, voltando para aceitar sem sair da página).

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError, errorMessage } from "../api";
import { useAuth } from "../auth";
import { Brand, EmptyState, ErrorState, Loading, SuccessCheck } from "../components";
import { Icon } from "../icons";
import { formatDateTime } from "../lib";
import { acceptInvite, getPublicInvite, resetPassword } from "../resources";
import { ROLE_LABELS, type PublicInvite } from "../types";
import { AuthForm } from "./AuthPage";

function PublicShell({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <main className="public-auth-page">
      <Brand />
      <section className="card public-auth-card">
        <h1>{title}</h1>
        {children}
      </section>
      <a className="link-button" href="/">
        <Icon name="arrow-right" size={16} /> Ir para o Olho Certo
      </a>
    </main>
  );
}

// ---- Redefinir senha ----

export function ResetPasswordPage({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [invalidToken, setInvalidToken] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      return setError("A senha nova precisa de pelo menos 8 caracteres.");
    }
    if (password !== confirmation) {
      return setError("A confirmação não bate com a senha nova.");
    }
    setBusy(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      // Token vencido/usado/inválido: mensagem amigável e caminho de volta.
      if (err instanceof ApiError && (err.status === 400 || err.status === 404)) {
        setInvalidToken(true);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <PublicShell title="Senha redefinida">
        <SuccessCheck size={76} />
        <div className="alert alert-success" role="status">
          Pronto! Sua senha nova já vale. Faça login para entrar.
        </div>
        <a className="button button-primary button-block" href="/">
          Ir para o login
        </a>
      </PublicShell>
    );
  }

  if (invalidToken) {
    return (
      <PublicShell title="Link inválido ou vencido">
        <p className="muted">
          Este link de redefinição não vale mais — ele pode ter vencido ou já
          ter sido usado. Peça um link novo em “Esqueci minha senha” na tela de
          login.
        </p>
        <a className="button button-primary button-block" href="/">
          Ir para o login
        </a>
      </PublicShell>
    );
  }

  return (
    <PublicShell title="Criar senha nova">
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Senha nova</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mínimo de 8 caracteres"
            required
            minLength={8}
            autoComplete="new-password"
            autoFocus
          />
        </label>
        <label className="field">
          <span>Repita a senha nova</span>
          <input
            type="password"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            placeholder="A mesma senha, de novo"
            required
            minLength={8}
            autoComplete="new-password"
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
          {busy ? "Salvando…" : "Salvar senha nova"}
        </button>
      </form>
    </PublicShell>
  );
}

// ---- Convite de equipe ----

export function InvitePage({ token }: { token: string }) {
  const { status, user, logout, refreshSession, selectTenant } = useAuth();
  const [invite, setInvite] = useState<PublicInvite | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    setInvalid(false);
    try {
      setInvite(await getPublicInvite(token));
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
        setInvalid(true);
      } else {
        setLoadError(errorMessage(err));
      }
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAccept() {
    if (!invite) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const { tenantId } = await acceptInvite(token);
      // Atualiza a sessão para o novo estabelecimento aparecer e já
      // entra nele (pelo id da resposta ou pelo nome, se não vier id).
      const session = await refreshSession();
      const target =
        session.tenants.find((t) => t.id === tenantId) ??
        session.tenants.find((t) => t.name === invite.tenantName);
      if (target) selectTenant(target.id);
      setAccepted(true);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
        setInvalid(true);
      } else {
        setAcceptError(errorMessage(err));
      }
    } finally {
      setAccepting(false);
    }
  }

  if (accepted && invite) {
    return (
      <PublicShell title="Convite aceito">
        <SuccessCheck size={76} />
        <div className="alert alert-success" role="status">
          Você agora faz parte de <strong>{invite.tenantName}</strong> como{" "}
          {ROLE_LABELS[invite.role].toLowerCase()}. Bom trabalho!
        </div>
        <a className="button button-primary button-block" href="/">
          Entrar no estabelecimento
        </a>
      </PublicShell>
    );
  }

  if (invalid) {
    return (
      <PublicShell title="Convite inválido ou vencido">
        <EmptyState
          title="Este link não vale mais"
          message="O convite pode ter vencido, sido revogado ou já ter sido aceito. Peça um link novo para quem te convidou (em Equipe → Convidar por link)."
        />
      </PublicShell>
    );
  }

  if (loadError) {
    return (
      <PublicShell title="Convite para a equipe">
        <ErrorState message={loadError} onRetry={() => void load()} />
      </PublicShell>
    );
  }

  if (!invite || status === "loading") {
    return (
      <PublicShell title="Convite para a equipe">
        <Loading label="Carregando o convite…" />
      </PublicShell>
    );
  }

  const expired =
    invite.expiresAt !== "" && Date.parse(invite.expiresAt) < Date.now();
  const sameEmail =
    user !== null &&
    user.email.trim().toLowerCase() === invite.email.trim().toLowerCase();

  return (
    <PublicShell title="Convite para a equipe">
      <p className="invite-summary">
        Você foi convidado para <strong>{invite.tenantName}</strong> como{" "}
        <strong>{ROLE_LABELS[invite.role]}</strong>.
      </p>
      <p className="muted">
        Convite para <strong>{invite.email}</strong>
        {invite.expiresAt
          ? ` · válido até ${formatDateTime(invite.expiresAt)}`
          : ""}
        .
      </p>

      {expired ? (
        <div className="alert alert-warning" role="alert">
          Este convite já venceu. Peça um link novo para quem te convidou.
        </div>
      ) : status === "anonymous" ? (
        <>
          <p className="muted">
            Entre com o e-mail do convite — ou crie sua conta — e aceite aqui
            mesmo, sem sair desta página.
          </p>
          <AuthForm
            initialEmail={invite.email}
            lockEmail
            registerHint="Criar a conta também cria um estabelecimento seu; depois é só aceitar o convite acima para entrar na equipe."
          />
        </>
      ) : sameEmail ? (
        <>
          {acceptError && (
            <div className="alert alert-error" role="alert">
              {acceptError}
            </div>
          )}
          <button
            type="button"
            className="button button-primary button-block"
            disabled={accepting}
            onClick={() => void handleAccept()}
          >
            {accepting
              ? "Aceitando…"
              : `Aceitar e entrar em ${invite.tenantName}`}
          </button>
          <p className="muted small-note">
            Logado como {user?.name} ({user?.email}).
          </p>
        </>
      ) : (
        <>
          <div className="alert alert-warning" role="alert">
            Você está logado como <strong>{user?.email}</strong>, mas o convite
            é para <strong>{invite.email}</strong>. Saia e entre com o e-mail
            do convite para aceitar.
          </div>
          <button
            type="button"
            className="button button-secondary button-block"
            onClick={() => void logout()}
          >
            Sair e entrar com outro e-mail
          </button>
        </>
      )}
    </PublicShell>
  );
}
