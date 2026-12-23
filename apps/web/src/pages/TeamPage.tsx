import { useCallback, useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Loading,
  useToast,
} from "../components";
import { initials } from "../lib";
import {
  addMember,
  listMembers,
  removeMember,
  updateMemberRole,
} from "../resources";
import { ROLE_LABELS, canWrite, type Member, type Role } from "../types";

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

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !members ? (
        <Loading label="Carregando a equipe…" />
      ) : members.length === 0 ? (
        <EmptyState title="Equipe vazia" message="Ninguém tem acesso a este estabelecimento ainda." />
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
                {canManage && !lockedForMe && (
                  <div className="item-actions">
                    <button
                      type="button"
                      className="button button-small button-ghost button-text-danger"
                      onClick={() => setRemoving(member)}
                    >
                      Remover
                    </button>
                  </div>
                )}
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
