import { useState, type FormEvent } from "react";
import { errorMessage } from "./api";
import { useAuth } from "./auth";
import { Brand, Loading, Logo, Modal, useToast } from "./components";
import { initials } from "./lib";
import { AuthPage } from "./pages/AuthPage";
import { CatalogPage } from "./pages/CatalogPage";
import { HomePage } from "./pages/HomePage";
import { SalonPage } from "./pages/SalonPage";
import { TeamPage } from "./pages/TeamPage";
import { ROLE_LABELS } from "./types";

export type Page = "home" | "catalog" | "salon" | "team";

const NAV: { page: Page; label: string; icon: string }[] = [
  { page: "home", label: "Início", icon: "⌂" },
  { page: "catalog", label: "Catálogo", icon: "▦" },
  { page: "salon", label: "Salão", icon: "◎" },
  { page: "team", label: "Equipe", icon: "☰" },
];

export function App() {
  const { status, activeTenant } = useAuth();
  const [page, setPage] = useState<Page>("home");

  if (status === "loading") {
    return (
      <main className="splash">
        <Logo size={64} />
        <Loading label="Abrindo o Olho Certo…" />
      </main>
    );
  }

  if (status === "anonymous") return <AuthPage />;

  if (!activeTenant) return <TenantChooser />;

  return (
    <div className="shell">
      <aside className="sidebar">
        <Brand compact />
        <TenantSwitcher />
        <nav className="sidebar-nav" aria-label="Principal">
          {NAV.map((item) => (
            <button
              key={item.page}
              type="button"
              className={`nav-item${page === item.page ? " nav-item-active" : ""}`}
              aria-current={page === item.page ? "page" : undefined}
              onClick={() => setPage(item.page)}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>
        <UserBox />
      </aside>

      <div className="shell-main">
        <header className="mobile-topbar">
          <Brand compact />
          <TenantSwitcher compact />
          <MobileLogout />
        </header>

        {/* key por tenant: trocar de estabelecimento recarrega as telas. */}
        <main className="shell-content" key={activeTenant.id}>
          {page === "home" && <HomePage onNavigate={setPage} />}
          {page === "catalog" && <CatalogPage />}
          {page === "salon" && <SalonPage />}
          {page === "team" && <TeamPage />}
        </main>

        <nav className="mobile-nav" aria-label="Principal">
          {NAV.map((item) => (
            <button
              key={item.page}
              type="button"
              className={`mobile-nav-item${page === item.page ? " mobile-nav-item-active" : ""}`}
              aria-current={page === item.page ? "page" : undefined}
              onClick={() => setPage(item.page)}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}

function TenantSwitcher({ compact = false }: { compact?: boolean }) {
  const { tenants, activeTenant, selectTenant } = useAuth();
  const [creating, setCreating] = useState(false);

  if (!activeTenant) return null;

  return (
    <div className={`tenant-switcher${compact ? " tenant-switcher-compact" : ""}`}>
      <label className="field">
        <span className="sr-only">Estabelecimento</span>
        <select
          value={activeTenant.id}
          onChange={(e) => {
            if (e.target.value === "__new__") setCreating(true);
            else selectTenant(e.target.value);
          }}
          aria-label="Estabelecimento ativo"
        >
          {tenants.map((tenant) => (
            <option key={tenant.id} value={tenant.id}>
              {tenant.name} · {ROLE_LABELS[tenant.role]}
            </option>
          ))}
          <option value="__new__">+ Novo estabelecimento…</option>
        </select>
      </label>
      {!compact && (
        <span className="tenant-role">
          Seu papel: <strong>{ROLE_LABELS[activeTenant.role]}</strong>
        </span>
      )}
      {creating && <CreateTenantModal onClose={() => setCreating(false)} />}
    </div>
  );
}

function UserBox() {
  const { user, logout } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function handleLogout() {
    setBusy(true);
    await logout();
  }

  return (
    <div className="user-box">
      <span className="avatar" aria-hidden="true">{initials(user.name)}</span>
      <div className="user-box-text">
        <strong>{user.name}</strong>
        <span>{user.email}</span>
      </div>
      <button
        type="button"
        className="button button-small button-ghost-light"
        onClick={() => void handleLogout()}
        disabled={busy}
      >
        {busy ? "Saindo…" : "Sair"}
      </button>
    </div>
  );
}

function MobileLogout() {
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="button button-small button-ghost-light"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void logout();
      }}
    >
      {busy ? "…" : "Sair"}
    </button>
  );
}

function TenantChooser() {
  const { user, tenants, selectTenant, logout } = useAuth();
  const [creating, setCreating] = useState(false);

  return (
    <main className="chooser-page">
      <Brand />
      <h1>Qual estabelecimento?</h1>
      <p className="muted">
        {user ? `${user.name.split(/\s+/)[0]}, você` : "Você"} tem acesso a{" "}
        {tenants.length === 0
          ? "nenhum estabelecimento no momento."
          : "mais de um estabelecimento. Escolha onde vai trabalhar agora — dá para trocar depois."}
      </p>

      <div className="chooser-grid">
        {tenants.map((tenant) => (
          <button
            key={tenant.id}
            type="button"
            className="chooser-card"
            onClick={() => selectTenant(tenant.id)}
          >
            <strong>{tenant.name}</strong>
            <span>
              {tenant.slug} · você é {ROLE_LABELS[tenant.role].toLowerCase()}
            </span>
          </button>
        ))}
        <button
          type="button"
          className="chooser-card chooser-card-new"
          onClick={() => setCreating(true)}
        >
          <strong>+ Novo estabelecimento</strong>
          <span>Criar outra loja e ser o dono dela</span>
        </button>
      </div>

      <button type="button" className="link-button" onClick={() => void logout()}>
        Sair da conta
      </button>

      {creating && <CreateTenantModal onClose={() => setCreating(false)} />}
    </main>
  );
}

function CreateTenantModal({ onClose }: { onClose: () => void }) {
  const { createTenant } = useAuth();
  const toast = useToast();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Dê um nome ao estabelecimento.");
    setBusy(true);
    setError(null);
    try {
      const tenant = await createTenant(name.trim());
      toast("success", `“${tenant.name}” criado. Você é o dono.`);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Novo estabelecimento" onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Nome da loja</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
            placeholder="Ex.: Lanchonete da Praça"
          />
        </label>
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? "Criando…" : "Criar estabelecimento"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
