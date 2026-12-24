import { useCallback, useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { publicUrl } from "../public-url";
import { useAuth } from "../auth";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Modal,
  SkeletonList,
  useToast,
} from "../components";
import { Icon } from "../icons";
import { copyText, formatDateTime, initials } from "../lib";
import {
  addMember,
  clearMemberPin,
  createInvite,
  listInvites,
  listMembers,
  removeMember,
  revokeInvite,
  setMemberPin,
  updateMemberRole,
} from "../resources";
import {
  ROLE_LABELS,
  canWrite,
  type Invite,
  type Member,
  type Role,
} from "../types";

const ALL_ROLES: Role[] = ["owner", "manager", "cashier", "waiter", "kitchen"];

export function TeamPage() {
  const { user, activeTenant, refreshSession } = useAuth();
  const toast = useToast();
  const tenantId = activeTenant?.id;
  const myRole = activeTenant?.role;
  const canManage = canWrite(myRole);
  // Só dono concede/remove o papel de dono (a API também impõe).
  const grantableRoles = myRole === "owner" ? ALL_ROLES : ALL_ROLES.filter((r) => r !== "owner");

  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("waiter");
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [changingId, setChangingId] = useState<string | null>(null);
  // Convites por link (fase 5)
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [invitesError, setInvitesError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("waiter");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<Invite | null>(null);
  const [pinMember, setPinMember] = useState<Member | null>(null);

  const load = useCallback(async () => {
    if (!tenantId) return;
    setError(null);
    try {
      setMembers(await listMembers(tenantId));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);

  useEffect(() => {
    setMembers(null);
    void load();
  }, [load]);

  const loadInvites = useCallback(async () => {
    if (!tenantId || !canManage) return;
    setInvitesError(null);
    try {
      setInvites(await listInvites(tenantId));
    } catch (err) {
      setInvitesError(errorMessage(err));
    }
  }, [tenantId, canManage]);

  useEffect(() => {
    setInvites(null);
    void loadInvites();
  }, [loadInvites]);

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    if (!tenantId) return;
    setInviting(true);
    setInviteError(null);
    setInviteLink(null);
    try {
      const { token } = await createInvite(tenantId, inviteEmail.trim(), inviteRole);
      // O token só aparece na criação: monta o link copiável na hora.
      setInviteLink(await publicUrl(`/convite/${token}`));
      toast("success", "Convite criado. Copie o link e mande para a pessoa.");
      setInviteEmail("");
      await loadInvites();
    } catch (err) {
      setInviteError(errorMessage(err));
    } finally {
      setInviting(false);
    }
  }

  async function handleCopyInviteLink() {
    if (!inviteLink) return;
    const ok = await copyText(inviteLink);
    toast(
      ok ? "success" : "error",
      ok
        ? "Link do convite copiado."
        : "Não consegui copiar — selecione o link e copie manualmente.",
    );
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!tenantId) return;
    setAdding(true);
    setAddError(null);
    try {
      await addMember(tenantId, email.trim(), role);
      toast("success", "Membro adicionado à equipe.");
      setEmail("");
      await load();
    } catch (err) {
      setAddError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  }

  async function handleRoleChange(member: Member, nextRole: Role) {
    if (!tenantId || nextRole === member.role) return;
    setChangingId(member.user.id);
    try {
      await updateMemberRole(tenantId, member.user.id, nextRole);
      toast("success", `${member.user.name} agora é ${ROLE_LABELS[nextRole].toLowerCase()}.`);
      await load();
      // Se mudei meu próprio papel, o shell precisa refletir na hora.
      if (member.user.id === user?.id) await refreshSession();
    } catch (err) {
      toast("error", errorMessage(err));
      await load();
    } finally {
      setChangingId(null);
    }
  }

  if (!activeTenant || !tenantId) return null;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Equipe</h1>
          <p className="page-subtitle">
            Quem tem acesso a {activeTenant.name}
            {members ? ` · ${members.length} ${members.length === 1 ? "pessoa" : "pessoas"}` : ""}
          </p>
        </div>
      </header>

      {canManage && (
        <section className="card">
          <h2>Adicionar pessoa</h2>
          <p className="muted">
            A pessoa precisa já ter conta no Olho Certo com este e-mail.
          </p>
          <form onSubmit={handleAdd} className="inline-form">
            <label className="field field-grow">
              <span className="sr-only">E-mail</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e-mail da pessoa"
                required
              />
            </label>
            <label className="field">
              <span className="sr-only">Papel</span>
              <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {grantableRoles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="button button-primary" disabled={adding}>
              <Icon name="plus" size={16} />
              {adding ? "Adicionando…" : "Adicionar"}
            </button>
          </form>
          {addError && (
            <div className="alert alert-error" role="alert">
              {addError}
            </div>
          )}
        </section>
      )}

      {canManage && (
        <section className="card">
          <h2>Convidar por link</h2>
          <p className="muted">
            Para quem ainda não tem conta (ou prefere receber o link): gere o
            convite e mande pelo WhatsApp/e-mail. A pessoa entra com o e-mail
            convidado e aceita na página do link.
          </p>
          <form onSubmit={handleInvite} className="inline-form">
            <label className="field field-grow">
              <span className="sr-only">E-mail do convite</span>
              <input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="e-mail de quem vai entrar"
                required
              />
            </label>
            <label className="field">
              <span className="sr-only">Papel do convite</span>
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as Role)}
              >
                {grantableRoles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="button button-primary" disabled={inviting}>
              <Icon name="qr" size={16} />
              {inviting ? "Gerando…" : "Gerar link"}
            </button>
          </form>
          {inviteError && (
            <div className="alert alert-error" role="alert">
              {inviteError}
            </div>
          )}
          {inviteLink && (
            <div className="invite-link-box">
              <label className="field field-grow">
                <span>Link do convite (copie agora — ele não aparece de novo)</span>
                <input
                  readOnly
                  value={inviteLink}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => void handleCopyInviteLink()}
              >
                <Icon name="copy" size={16} /> Copiar link
              </button>
            </div>
          )}

          <h3 className="invites-title">Convites pendentes</h3>
          {invitesError ? (
            <ErrorState message={invitesError} onRetry={() => void loadInvites()} />
          ) : !invites ? (
            <SkeletonList rows={2} label="Carregando convites…" />
          ) : invites.length === 0 ? (
            <p className="muted">Nenhum convite pendente.</p>
          ) : (
            <ul className="item-list">
              {invites.map((invite) => {
                const expired =
                  invite.expiresAt !== "" &&
                  Date.parse(invite.expiresAt) < Date.now();
                return (
                  <li key={invite.id} className="item-row">
                    <div className="item-main">
                      <strong>{invite.email}</strong>
                      <span className="item-meta">
                        {ROLE_LABELS[invite.role]} ·{" "}
                        {expired
                          ? `venceu em ${formatDateTime(invite.expiresAt)}`
                          : `válido até ${formatDateTime(invite.expiresAt)}`}
                      </span>
                    </div>
                    {expired && <span className="badge badge-suspended">Vencido</span>}
                    <div className="item-actions">
                      <button
                        type="button"
                        className="button button-small button-ghost button-text-danger"
                        onClick={() => setRevoking(invite)}
                      >
                        <Icon name="trash" size={15} /> Revogar
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !members ? (
        <SkeletonList rows={4} label="Carregando a equipe…" />
      ) : members.length === 0 ? (
        <EmptyState icon="team" title="Equipe vazia" message="Ninguém tem acesso a este estabelecimento ainda." />
      ) : (
        <ul className="item-list">
          {members.map((member) => {
            const isMe = member.user.id === user?.id;
            const lockedForMe = member.role === "owner" && myRole !== "owner";
            return (
              <li key={member.user.id} className="item-row">
                <span className="avatar" aria-hidden="true">
                  {initials(member.user.name)}
                </span>
                <div className="item-main">
                  <strong>
                    {member.user.name}
                    {isMe && <span className="you-tag">você</span>}
                  </strong>
                  <span className="item-meta">{member.user.email}</span>
                  {member.hasPin && (
                    <span className="badge">PIN de terminal ativo</span>
                  )}
                </div>
                {canManage && !lockedForMe ? (
                  <label className="field field-inline">
                    <span className="sr-only">Papel de {member.user.name}</span>
                    <select
                      value={member.role}
                      disabled={changingId === member.user.id}
                      onChange={(e) => void handleRoleChange(member, e.target.value as Role)}
                    >
                      {grantableRoles.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                      {/* Papel atual fora das opções concedíveis continua visível. */}
                      {!grantableRoles.includes(member.role) && (
                        <option value={member.role}>{ROLE_LABELS[member.role]}</option>
                      )}
                    </select>
                  </label>
                ) : (
                  <span className="badge badge-role">{ROLE_LABELS[member.role]}</span>
                )}
                {(canManage && !lockedForMe) || isMe ? (
                  <div className="item-actions">
                    {canManage && !lockedForMe && (
                      <button
                        type="button"
                        className="button button-small button-ghost"
                        onClick={() => setPinMember(member)}
                      >
                        <Icon name="lock" size={15} />
                        {member.hasPin ? "Trocar PIN" : "Definir PIN"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-small button-ghost button-text-danger"
                      onClick={() => setRemoving(member)}
                    >
                      <Icon name="trash" size={15} />
                      {isMe && !canManage
                        ? "Sair do estabelecimento" : "Remover"}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {!canManage && (
        <p className="muted">
          Só dono e gerente adicionam, mudam papéis ou removem pessoas da equipe.
        </p>
      )}

      {pinMember && tenantId && (
        <PinDialog
          tenantId={tenantId}
          member={pinMember}
          onClose={() => setPinMember(null)}
          onDone={async () => {
            setPinMember(null);
            await load();
          }}
        />
      )}

      {revoking && (
        <RevokeInviteDialog
          tenantId={tenantId}
          invite={revoking}
          onClose={() => setRevoking(null)}
          onRevoked={async () => {
            setRevoking(null);
            await loadInvites();
          }}
        />
      )}

      {removing && (
        <RemoveMemberDialog
          tenantId={tenantId}
          member={removing}
          isMe={removing.user.id === user?.id}
          onClose={() => setRemoving(null)}
          onRemoved={async () => {
            setRemoving(null);
            await load();
            if (removing.user.id === user?.id) await refreshSession();
          }}
        />
      )}
    </div>
  );
}

function RemoveMemberDialog({
  tenantId,
  member,
  isMe,
  onClose,
  onRemoved,
}: {
  tenantId: string;
  member: Member;
  isMe: boolean;
  onClose: () => void;
  onRemoved: () => Promise<void>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    try {
      await removeMember(tenantId, member.user.id);
      toast("success", isMe ? "Você saiu do estabelecimento." : "Membro removido.");
      await onRemoved();
    } catch (err) {
      // 403/409: último dono, gerente tentando remover dono etc.
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title={isMe ? "Sair do estabelecimento" : "Remover da equipe"}
      message={
        isMe
          ? "Você perde o acesso a este estabelecimento na hora. Continuar?"
          : `${member.user.name} (${member.user.email}) perde o acesso a este estabelecimento na hora. Continuar?`
      }
      confirmLabel={isMe ? "Sair" : "Remover"}
      busy={busy}
      error={error}
      onConfirm={() => void handleConfirm()}
      onClose={onClose}
    />
  );
}

function RevokeInviteDialog({
  tenantId,
  invite,
  onClose,
  onRevoked,
}: {
  tenantId: string;
  invite: Invite;
  onClose: () => void;
  onRevoked: () => Promise<void>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    try {
      await revokeInvite(tenantId, invite.id);
      toast("success", "Convite revogado. O link para de funcionar.");
      await onRevoked();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title="Revogar convite"
      message={`Revogar o convite de ${invite.email}? O link enviado para de funcionar na hora.`}
      confirmLabel="Revogar"
      busyLabel="Revogando…"
      busy={busy}
      error={error}
      onConfirm={() => void handleConfirm()}
      onClose={onClose}
    />
  );
}

/**
 * PIN de terminal (login rápido da equipe): dono/gerente define,
 * troca ou desativa. O PIN nunca é exibido depois de salvo — só
 * entra um novo. Único por estabelecimento.
 */
function PinDialog({
  tenantId,
  member,
  onClose,
  onDone,
}: {
  tenantId: string;
  member: Member;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{8}$/.test(pin)) {
      setError("O PIN precisa ter exatamente 8 dígitos, só números.");
      return;
    }
    if (pin !== confirm) {
      setError("Os dois PINs não conferem.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setMemberPin(tenantId, member.user.id, pin);
      toast("success", `PIN de ${member.user.name} definido.`);
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setError(null);
    try {
      await clearMemberPin(tenantId, member.user.id);
      toast("success", `PIN de ${member.user.name} desativado.`);
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={`PIN de ${member.user.name}`} onClose={onClose}>
        <p className="muted">
          Com o PIN, {member.user.name} entra direto no terminal
          compartilhado com o papel de {ROLE_LABELS[member.role].toLowerCase()},
          sem e-mail e senha. A sessão é curta, bloqueia sozinha e não
          abre financeiro, configurações nem equipe. PINs antigos
          foram desativados por segurança — defina um novo PIN de
          8 dígitos.
        </p>
        <form onSubmit={save} className="form">
          <label className="field">
            <span>Novo PIN (8 dígitos)</span>
            <input
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(e) =>
                setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
              placeholder="Ex.: 12345678"
              minLength={8}
              maxLength={8}
              required
            />
          </label>
          <label className="field">
            <span>Repita o PIN</span>
            <input
              inputMode="numeric"
              autoComplete="off"
              value={confirm}
              onChange={(e) =>
                setConfirm(e.target.value.replace(/\D/g, "").slice(0, 8))}
              minLength={8}
              maxLength={8}
              required
            />
          </label>
          {error && (
            <div className="alert alert-error" role="alert">{error}</div>
          )}
          <div className="modal-actions">
            {member.hasPin && (
              <button
                type="button"
                className="button button-ghost button-text-danger"
                disabled={busy}
                onClick={() => void disable()}
              >
                Desativar PIN
              </button>
            )}
            <button
              type="button"
              className="button button-ghost"
              disabled={busy}
              onClick={onClose}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="button button-primary"
              disabled={busy}
            >
              {busy ? "Salvando…" : "Salvar PIN"}
            </button>
          </div>
        </form>
    </Modal>
  );
}
