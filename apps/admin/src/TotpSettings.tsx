// Segurança da conta do admin: 2FA TOTP opcional do painel master.
// Setup pede a senha de novo, mostra QR + chave manual e só ativa
// com um código válido do autenticador; os códigos de recuperação
// aparecem uma única vez. Ativar/desativar revoga as sessões no
// servidor — por isso o fluxo termina pedindo novo login.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorMessage } from "./api";
import { ConfirmDialog, useToast } from "./components";
import { Icon } from "./icons";
import { copyText } from "./lib";

interface TotpStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
}

type Step =
  | "status"      // mostra estado + ações
  | "setup"       // QR/chave na tela, aguardando código
  | "recovery";   // códigos de recuperação recém-gerados

export function TotpSettings({ onForceLogout }: {
  /** Ativar/desativar derruba as sessões: volta p/ o login. */
  onForceLogout: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<TotpStatus | null>(null);
  const [step, setStep] = useState<Step>("status");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [savedCodes, setSavedCodes] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await api<TotpStatus>("/admin/totp"));
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => { void loadStatus(); }, [loadStatus]);

  function reset(next: Step = "status") {
    setStep(next);
    setPassword("");
    setCode("");
    setError(null);
    setSavedCodes(false);
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function startSetup(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const data = await api<{ secret: string; otpauthUri: string }>(
        "/admin/totp/setup",
        { method: "POST", body: { password } },
      );
      setSecret(data.secret);
      setPassword("");
      setCode("");
      setStep("setup");
      // QR gerado no navegador: o segredo não vai p/ serviço externo.
      try {
        const mod = await import("qrcode");
        setQrImage(await mod.default.toDataURL(data.otpauthUri, {
          width: 440, margin: 2,
          color: { dark: "#2e2a24", light: "#ffffff" },
        }));
      } catch {
        setQrImage(null); // chave manual continua valendo
      }
    });
  }

  async function confirmSetup(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const data = await api<{ recoveryCodes: string[] }>(
        "/admin/totp/confirm",
        { method: "POST", body: { code: code.trim() } },
      );
      setRecoveryCodes(data.recoveryCodes);
      setSecret("");
      setQrImage(null);
      reset("recovery");
      await loadStatus();
    });
  }

  async function regenerate(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const data = await api<{ recoveryCodes: string[] }>(
        "/admin/totp/recovery-codes",
        { method: "POST", body: { password, code: code.trim() } },
      );
      setRecoveryCodes(data.recoveryCodes);
      reset("recovery");
      await loadStatus();
    });
  }

  async function disable() {
    await run(async () => {
      await api("/admin/totp/disable", {
        method: "POST", body: { password, code: code.trim() },
      });
      setConfirmDisable(false);
      toast("success", "2FA desativado. Faça login novamente.");
      onForceLogout();
    });
  }

  const codeField = (
    <label className="field">
      <span>Código do autenticador (ou de recuperação)</span>
      <input
        value={code}
        onChange={(e) => setCode(e.target.value)}
        autoComplete="one-time-code"
        inputMode="numeric"
        placeholder="000000"
        required
      />
    </label>
  );
  const passwordField = (
    <label className="field">
      <span>Sua senha atual</span>
      <input
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
      />
    </label>
  );

  return (
    <section className="card" aria-label="Segurança da conta">
      <div className="page-actions" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>
          <Icon name="settings" size={20} /> Segurança da conta · 2FA
        </h2>
        <span className={status?.enabled
          ? "badge badge-on" : "badge"}>
          {status === null ? "…"
            : status.enabled ? "2FA ativo" : "2FA desligado"}
        </span>
      </div>
      {!open ? (
        <>
          <p className="muted">
            {status?.enabled
              ? `Login do painel master pede o código do autenticador. ` +
                `${status.recoveryCodesRemaining} código(s) de ` +
                "recuperação restantes."
              : "Ative a verificação em duas etapas (app autenticador) " +
                "para o login do painel master pedir senha + código."}
          </p>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => setOpen(true)}
          >
            Gerenciar 2FA
          </button>
        </>
      ) : step === "recovery" ? (
        <div>
          <div className="alert alert-warning" role="alert">
            <strong>Guarde estes códigos de recuperação agora.</strong>{" "}
            Eles aparecem só desta vez, cada um vale uma única vez e
            são o caminho de volta se você perder o autenticador.
          </div>
          <ul className="item-list" aria-label="Códigos de recuperação">
            {recoveryCodes.map((recovery) => (
              <li key={recovery} className="item-row">
                <code>{recovery}</code>
              </li>
            ))}
          </ul>
          <div className="page-actions">
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() => void copyText(recoveryCodes.join("\n"))
                .then((ok) => toast(ok ? "success" : "error",
                  ok ? "Códigos copiados." : "Não consegui copiar."))}
            >
              Copiar códigos
            </button>
          </div>
          <label className="field" style={{ flexDirection: "row", gap: 8 }}>
            <input
              type="checkbox"
              checked={savedCodes}
              onChange={(e) => setSavedCodes(e.target.checked)}
            />
            <span>Salvei os códigos em lugar seguro</span>
          </label>
          <button
            type="button"
            className="button button-primary"
            disabled={!savedCodes}
            onClick={() => {
              setRecoveryCodes([]);
              reset("status");
              if (status?.enabled) {
                // Ativação revogou as sessões: login novo já com 2FA.
                toast("success",
                  "2FA ativo. Faça login novamente com o código.");
                onForceLogout();
              }
            }}
          >
            Concluir
          </button>
        </div>
      ) : step === "setup" ? (
        <form onSubmit={confirmSetup} className="form">
          <p className="muted">
            Escaneie o QR com seu app autenticador (Google
            Authenticator, Authy, 1Password…) ou digite a chave
            manualmente. Depois informe o código de 6 dígitos para
            confirmar — o 2FA só liga com um código válido.
          </p>
          {qrImage && (
            <img
              src={qrImage}
              alt="QR code para configurar o autenticador"
              width={220}
              height={220}
              decoding="async"
            />
          )}
          <label className="field">
            <span>Chave manual (não compartilhe)</span>
            <input value={secret} readOnly autoComplete="off"
              onFocus={(e) => e.target.select()} />
          </label>
          {codeField}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="page-actions">
            <button type="submit" className="button button-primary"
              disabled={busy}>
              {busy ? "Confirmando…" : "Confirmar e ativar o 2FA"}
            </button>
            <button type="button" className="button button-ghost"
              disabled={busy} onClick={() => reset("status")}>
              Cancelar
            </button>
          </div>
        </form>
      ) : status?.enabled ? (
        <div>
          <p className="muted">
            Para gerar códigos de recuperação novos (os antigos param
            de valer) ou desativar o 2FA, confirme senha + código.
            Desativar derruba as sessões e pede login novo.
          </p>
          <form onSubmit={regenerate} className="form">
            {passwordField}
            {codeField}
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="page-actions">
              <button type="submit" className="button button-secondary"
                disabled={busy}>
                {busy ? "Gerando…" : "Gerar códigos de recuperação novos"}
              </button>
              <button
                type="button"
                className="button button-danger"
                disabled={busy || !password || !code.trim()}
                onClick={() => setConfirmDisable(true)}
              >
                Desativar 2FA
              </button>
              <button type="button" className="button button-ghost"
                disabled={busy} onClick={() => setOpen(false)}>
                Fechar
              </button>
            </div>
          </form>
          {confirmDisable && (
            <ConfirmDialog
              title="Desativar o 2FA?"
              message={"O login do painel master volta a pedir só a " +
                "senha, os códigos de recuperação são apagados e " +
                "você precisará fazer login novamente."}
              confirmLabel="Desativar 2FA"
              busyLabel="Desativando…"
              busy={busy}
              error={error ?? undefined}
              onConfirm={() => void disable()}
              onClose={() => setConfirmDisable(false)}
            />
          )}
        </div>
      ) : (
        <form onSubmit={startSetup} className="form">
          <p className="muted">
            Confirme sua senha para começar. Você vai escanear um QR
            com o app autenticador e confirmar com um código; ao
            ativar, as sessões são derrubadas e o próximo login já
            pede o código.
          </p>
          {passwordField}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="page-actions">
            <button type="submit" className="button button-primary"
              disabled={busy}>
              {busy ? "Preparando…" : "Ativar 2FA"}
            </button>
            <button type="button" className="button button-ghost"
              disabled={busy} onClick={() => setOpen(false)}>
              Fechar
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
