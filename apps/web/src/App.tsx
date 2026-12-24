// Shell autenticado (fase 6): sidebar agrupada e recolhível
// (Operação/Gestão/Plataforma), menu do usuário, troca de
// estabelecimento, command palette Ctrl+K, barra inferior mobile com
// folha "Mais", tenant suspenso e escolha de estabelecimento.
// Os fluxos e papéis são os mesmos das fases anteriores.

import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useSalonAlerts } from "./alerts-context";
import { useDeliveryBadge } from "./delivery-context";
import { errorMessage } from "./api";
import { useAuth } from "./auth";
import {
  CommandPalette,
  ShortcutsDialog,
  type PaletteAction,
} from "./CommandPalette";
import {
  Brand, Loading, Logo, Modal, TenantAvatar, useDialogFocus, useToast,
} from "./components";
import { Icon, type IconName } from "./icons";
import { SyncIndicator, useOffline } from "./offline/offline-context";
import { initials } from "./lib";
import { AuthPage } from "./pages/AuthPage";

// Telas pesadas sob demanda (code-splitting por rota): quem abre o
// PDV não baixa Câmeras/Financeiro junto, e o chunk inicial
// fica bem abaixo do aviso de 500 kB do Vite.
const CamerasPage = lazy(() =>
  import("./pages/CamerasPage").then((m) => ({ default: m.CamerasPage })));
const CashPage = lazy(() =>
  import("./pages/CashPage").then((m) => ({ default: m.CashPage })));
const CatalogPage = lazy(() =>
  import("./pages/CatalogPage").then((m) => ({ default: m.CatalogPage })));
const DeliveryPage = lazy(() =>
  import("./pages/DeliveryPage").then((m) => ({ default: m.DeliveryPage })));
const FinancialPage = lazy(() =>
  import("./pages/FinancialPage").then((m) => ({ default: m.FinancialPage })));
const ReportsPage = lazy(() =>
  import("./pages/ReportsPage").then((m) => ({ default: m.ReportsPage })));
const HomePage = lazy(() =>
  import("./pages/HomePage").then((m) => ({ default: m.HomePage })));
const IntegrationsPage = lazy(() =>
  import("./pages/IntegrationsPage").then(
    (m) => ({ default: m.IntegrationsPage })));
const KdsPage = lazy(() =>
  import("./pages/KdsPage").then((m) => ({ default: m.KdsPage })));
const PdvPage = lazy(() =>
  import("./pages/PdvPage").then((m) => ({ default: m.PdvPage })));
const SalonPage = lazy(() =>
  import("./pages/SalonPage").then((m) => ({ default: m.SalonPage })));
const ReservationsPage = lazy(() =>
  import("./pages/ReservationsPage").then(
    (m) => ({ default: m.ReservationsPage })));
const LoyaltyPage = lazy(() =>
  import("./pages/LoyaltyPage").then(
    (m) => ({ default: m.LoyaltyPage })));
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const StockPage = lazy(() =>
  import("./pages/StockPage").then((m) => ({ default: m.StockPage })));
const TeamPage = lazy(() =>
  import("./pages/TeamPage").then((m) => ({ default: m.TeamPage })));
import { useAppearance } from "./theme";
import {
  ROLE_LABELS,
  planLabel,
  canOperateCash,
  canWrite,
  type ThemeMode,
} from "./types";

export type Page =
  | "home"
  | "pdv"
  | "kds"
  | "delivery"
  | "reservations"
  | "loyalty"
  | "cameras"
  | "catalog"
  | "stock"
  | "financial"
  | "reports"
  | "salon"
  | "cash"
  | "team"
  | "integrations"
  | "settings";

interface NavItem {
  page: Page;
  label: string;
  icon: IconName;
  keywords: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Operação",
    items: [
      { page: "home", label: "Início", icon: "home", keywords: "dashboard vendas resumo" },
      { page: "pdv", label: "PDV", icon: "pdv", keywords: "mesas comandas pedidos balcão" },
      { page: "kds", label: "KDS", icon: "kds", keywords: "cozinha bar produção pedidos" },
      { page: "delivery", label: "Delivery", icon: "delivery", keywords: "ifood 99food whatsapp entregas motoboy canais pedidos online" },
      { page: "reservations", label: "Reservas e Fila", icon: "calendar", keywords: "reservas fila de espera agenda mesa vaga chamar próximo no-show" },
      { page: "cameras", label: "Câmeras e Alertas", icon: "camera", keywords: "câmeras alertas ocupação zonas edge mesa vaga salão cheio simulador" },
      { page: "cash", label: "Caixa", icon: "cash", keywords: "turno sangria suprimento fechar" },
    ],
  },
  {
    label: "Gestão",
    items: [
      { page: "loyalty", label: "Fidelidade e Cupons", icon: "sparkle", keywords: "fidelidade pontos cupons desconto cliente sumido retorno saldo aniversário" },
      { page: "catalog", label: "Catálogo", icon: "catalog", keywords: "produtos categorias cardápio preços" },
      { page: "stock", label: "Estoque", icon: "box", keywords: "insumos ficha técnica cmv inventário perdas entrada mercadoria" },
      { page: "financial", label: "Financeiro", icon: "wallet", keywords: "dre fluxo de caixa contas pagar receber despesas receita resultado csv" },
      { page: "reports", label: "Relatórios", icon: "trend", keywords: "relatórios dono curva abc pico heatmap garçom cancelamentos descontos margem mesa giro canais contador pacote zip csv" },
      { page: "salon", label: "Salão", icon: "salon", keywords: "mesas áreas mapa qr" },
      { page: "team", label: "Equipe", icon: "team", keywords: "membros papéis convites" },
      { page: "integrations", label: "Integrações", icon: "integrations", keywords: "pix tef fiscal impressora" },
      { page: "settings", label: "Configurações", icon: "settings", keywords: "aparência cor tema taxa logo" },
    ],
  },
];


const MOBILE_PRIMARY: Page[] = ["home", "pdv", "delivery", "kds", "cash"];

export function App() {
  const {
    status, activeTenant, activeTenantSuspended, selectTenant, logout,
    authMethod, pinAutoLockMinutes, lock,
  } = useAuth();
  const isPinSession = authMethod === "pin";
  const { settings, sidebarCollapsed, setSidebarCollapsed, savePreferences, preferences } =
    useAppearance();
  const toast = useToast();
  const { activeCount: activeAlerts, criticalCount: criticalAlerts } =
    useSalonAlerts();
  const { activeCount: activeDelivery, receivedCount: receivedDelivery } =
    useDeliveryBadge();
  const [page, setPage] = useState<Page>("home");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [creatingTenant, setCreatingTenant] = useState(false);
  const landedTenantId = useRef<string | null>(null);

  // O painel master do desenvolvedor é outra plataforma (apps/admin,
  // porta 5174): nada dele existe neste app do cliente.
  const navGroups = useMemo<NavGroup[]>(
    () => isPinSession
      ? NAV_GROUPS.map((group) => ({
          ...group,
          items: group.items.filter((item) =>
            !["financial", "reports", "team", "integrations",
              "settings", "loyalty"].includes(item.page)),
        })).filter((group) => group.items.length > 0)
      : NAV_GROUPS,
    [isPinSession],
  );
  const allNavItems = useMemo(
    () => navGroups.flatMap((group) => group.items),
    [navGroups],
  );

  // Ao entrar num estabelecimento, cozinha cai direto no KDS (a tela dela);
  // os demais papéis começam no Início.
  useEffect(() => {
    if (!activeTenant || landedTenantId.current === activeTenant.id) return;
    landedTenantId.current = activeTenant.id;
    setPage(activeTenant.role === "kitchen" ? "kds" : "home");
  }, [activeTenant]);

  // Ctrl/Cmd+K abre a busca de telas e ações (só dentro do shell).
  useEffect(() => {
    if (!activeTenant) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [activeTenant]);

  // Sessão de PIN: bloqueia sozinha após inatividade (configurável
  // nas Configurações; 0 = nunca). Qualquer toque/tecla renova.
  const autoLockMinutes =
    settings?.pinAutoLockMinutes ?? pinAutoLockMinutes;
  useEffect(() => {
    if (!isPinSession || status !== "authenticated" ||
        autoLockMinutes <= 0)
      return;
    let timer = window.setTimeout(lock, autoLockMinutes * 60 * 1000);
    const renew = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lock, autoLockMinutes * 60 * 1000);
    };
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, renew, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, renew));
    };
  }, [isPinSession, status, autoLockMinutes, lock]);

  if (status === "loading") {
    return (
      <main className="splash">
        <Logo size={76} />
        <Loading label="Abrindo o Olho Certo…" />
      </main>
    );
  }

  if (status === "anonymous") return <AuthPage />;

  if (!activeTenant) return <TenantChooser />;

  const cashLocked = !canOperateCash(activeTenant.role);
  const managementLocked = !canWrite(activeTenant.role);
  // Estoque: leitura p/ caixa/cozinha (API), escrita dono/gerente;
  // garçom não entra. Delivery: cozinha não opera (só KDS).
  const stockLocked = activeTenant.role === "waiter";
  const deliveryLocked = activeTenant.role === "kitchen";
  const reservationsLocked = activeTenant.role === "kitchen";
  const loyaltyLocked = activeTenant.role === "kitchen";
  const isLockedPage = (pageId: Page) =>
    (isPinSession &&
      ["financial", "reports", "team", "integrations", "settings",
        "loyalty"].includes(pageId)) ||
    (pageId === "cash" && cashLocked) ||
    (pageId === "financial" && managementLocked) ||
    (pageId === "reports" && managementLocked) ||
    (pageId === "stock" && stockLocked) ||
    (pageId === "delivery" && deliveryLocked) ||
    (pageId === "reservations" && reservationsLocked) ||
    (pageId === "loyalty" && loyaltyLocked);
  const displayName = settings?.displayName ?? activeTenant.name;

  function navBadge(item: NavItem): ReactNode {
    if (item.page === "kds" && activeTenant!.role === "kitchen") {
      return <span className="nav-badge">principal</span>;
    }
    if (item.page === "cash" && cashLocked) {
      return <span className="nav-badge nav-badge-locked">restrito</span>;
    }
    if (isLockedPage(item.page) && item.page !== "cash") {
      return <span className="nav-badge nav-badge-locked">restrito</span>;
    }
    if (item.page === "delivery" && activeDelivery > 0) {
      return (
        <span
          className={`nav-badge nav-badge-alert${receivedDelivery > 0 ? " nav-badge-alert-critical" : ""}`}
          title={`${activeDelivery} ${activeDelivery === 1 ? "pedido ativo" : "pedidos ativos"}${receivedDelivery > 0 ? ` (${receivedDelivery} esperando aceite)` : ""}`}
        >
          {activeDelivery}
          <span className="sr-only">
            {" "}
            {activeDelivery === 1 ? "pedido ativo" : "pedidos ativos"}
            {receivedDelivery > 0
              ? `, ${receivedDelivery} esperando aceite`
              : ""}
          </span>
        </span>
      );
    }
    if (item.page === "cameras" && activeAlerts > 0) {
      return (
        <span
          className={`nav-badge nav-badge-alert${criticalAlerts > 0 ? " nav-badge-alert-critical" : ""}`}
          title={`${activeAlerts} ${activeAlerts === 1 ? "alerta ativo" : "alertas ativos"}${criticalAlerts > 0 ? ` (${criticalAlerts} crítico${criticalAlerts === 1 ? "" : "s"})` : ""}`}
        >
          {activeAlerts}
          <span className="sr-only">
            {" "}
            {activeAlerts === 1 ? "alerta ativo" : "alertas ativos"}
          </span>
        </span>
      );
    }
    return null;
  }

  function navTitle(item: NavItem): string | undefined {
    if (item.page === "cash" && cashLocked) return "Caixa é para dono, gerente e caixa";
    if (item.page === "financial" && managementLocked)
      return "Financeiro é para dono e gerente";
    if (item.page === "reports" && managementLocked)
      return "Relatórios são para dono e gerente";
    if (item.page === "stock" && stockLocked)
      return "Estoque não é para o papel garçom";
    if (item.page === "delivery" && deliveryLocked)
      return "Delivery não é para o papel cozinha (sua tela é o KDS)";
    if (item.page === "reservations" && reservationsLocked)
      return "Reservas e fila não são para o papel cozinha (sua tela é o KDS)";
    if (item.page === "loyalty" && loyaltyLocked)
      return "Fidelidade e cupons não são para o papel cozinha (sua tela é o KDS)";
    if (item.page === "kds" && activeTenant!.role === "kitchen") return "Sua tela principal";
    return sidebarCollapsed ? item.label : undefined;
  }

  function goTo(next: Page) {
    setPage(next);
    setMobileSheetOpen(false);
  }

  const paletteActions: PaletteAction[] = [
    ...navGroups.flatMap((group) =>
      group.items.map((item) => ({
        id: `go-${item.page}`,
        group: group.label,
        label: `Ir para ${item.label}`,
        hint:
          isLockedPage(item.page)
            ? "Restrito ao seu papel"
            : item.page === "delivery" && activeDelivery > 0
              ? `${activeDelivery} ${activeDelivery === 1 ? "pedido ativo" : "pedidos ativos"}${receivedDelivery > 0 ? ` · ${receivedDelivery} esperando aceite` : ""}`
            : item.page === "kds" && activeTenant.role === "kitchen"
              ? "Sua tela principal"
              : item.page === "cameras" && activeAlerts > 0
                ? `${activeAlerts} ${activeAlerts === 1 ? "alerta ativo" : "alertas ativos"}`
                : undefined,
        icon: item.icon,
        keywords: item.keywords,
        run: () => goTo(item.page),
      })),
    ),
    {
      id: "new-tenant",
      group: "Ações",
      label: "Novo estabelecimento",
      hint: "Criar outra loja e ser o dono dela",
      icon: "plus",
      keywords: "criar loja tenant",
      run: () => setCreatingTenant(true),
    },
    {
      id: "toggle-sidebar",
      group: "Ações",
      label: sidebarCollapsed ? "Expandir menu lateral" : "Recolher menu lateral",
      icon: sidebarCollapsed ? "expand" : "collapse",
      keywords: "sidebar menu recolher expandir",
      run: () => setSidebarCollapsed(!sidebarCollapsed),
    },
    ...(
      [
        ["light", "Tema claro", "sun"],
        ["dark", "Tema escuro", "moon"],
        ["auto", "Tema automático", "monitor"],
      ] as [ThemeMode, string, IconName][]
    ).map(([theme, label, icon]) => ({
      id: `theme-${theme}`,
      group: "Ações",
      label,
      hint: preferences?.theme === theme ? "Tema atual" : undefined,
      icon,
      keywords: "aparência modo",
      run: () => {
        void savePreferences({ theme }).catch((err: unknown) =>
          toast("error", errorMessage(err)),
        );
      },
    })),
    {
      id: "shortcuts",
      group: "Ações",
      label: "Atalhos de teclado",
      icon: "keyboard",
      keywords: "ctrl k teclas",
      run: () => setShortcutsOpen(true),
    },
    ...(isPinSession
      ? [{
          id: "lock",
          group: "Ações",
          label: "Bloquear / trocar usuário",
          icon: "lock" as IconName,
          keywords: "bloquear trocar usuario pin terminal sair",
          run: () => lock(),
        }]
      : [{
          id: "logout",
          group: "Ações",
          label: "Sair da conta",
          icon: "logout" as IconName,
          keywords: "logout encerrar sessão",
          run: () => void logout(),
        }]),
  ];

  return (
    <div className="shell">
      <aside className={`sidebar${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
        <div className="sidebar-head">
          <Brand compact />
          <button
            type="button"
            className="sidebar-toggle"
            aria-label={sidebarCollapsed ? "Expandir menu lateral" : "Recolher menu lateral"}
            title={sidebarCollapsed ? "Expandir menu" : "Recolher menu"}
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          >
            <Icon name={sidebarCollapsed ? "expand" : "collapse"} size={19} />
          </button>
        </div>

        <TenantMenu
          displayName={displayName}
          logoUrl={settings?.logoUrl}
          collapsed={sidebarCollapsed}
          onCreateTenant={() => setCreatingTenant(true)}
          onSelectTenant={selectTenant}
        />

        <button
          type="button"
          className="sidebar-search"
          onClick={() => setPaletteOpen(true)}
          aria-label="Buscar telas e ações (Ctrl+K)"
          title="Buscar telas e ações (Ctrl+K)"
        >
          <Icon name="search" size={19} />
          <span className="nav-label">Buscar…</span>
          <kbd>Ctrl K</kbd>
        </button>

        <nav className="sidebar-nav" aria-label="Principal">
          {navGroups.map((group) => (
            <div key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => (
                <button
                  key={item.page}
                  type="button"
                  className={[
                    "nav-item",
                    page === item.page ? "nav-item-active" : "",
                    item.page === "kds" && activeTenant.role === "kitchen"
                      ? "nav-highlight"
                      : "",
                    isLockedPage(item.page) ? "nav-locked" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  aria-current={page === item.page ? "page" : undefined}
                  aria-label={
                    item.page === "cameras" && activeAlerts > 0
                      ? `${item.label} (${activeAlerts} ${activeAlerts === 1 ? "alerta ativo" : "alertas ativos"})`
                      : item.page === "delivery" && activeDelivery > 0
                        ? `${item.label} (${activeDelivery} ${activeDelivery === 1 ? "pedido ativo" : "pedidos ativos"}${receivedDelivery > 0 ? `, ${receivedDelivery} esperando aceite` : ""})`
                        : item.label
                  }
                  title={navTitle(item)}
                  onClick={() => goTo(item.page)}
                >
                  <span className="nav-icon" aria-hidden="true">
                    <Icon name={item.icon} size={21} />
                  </span>
                  <span className="nav-label">{item.label}</span>
                  {navBadge(item)}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <SyncIndicator compact={sidebarCollapsed} />

        <UserMenu
          collapsed={sidebarCollapsed}
          onNavigate={goTo}
          onCreateTenant={() => setCreatingTenant(true)}
          onShortcuts={() => setShortcutsOpen(true)}
        />
      </aside>

      <div className="shell-main">
        <header className="mobile-topbar">
          <Brand compact />
          <TenantMenu
            displayName={displayName}
            logoUrl={settings?.logoUrl}
            compact
            onCreateTenant={() => setCreatingTenant(true)}
            onSelectTenant={selectTenant}
          />
          <SyncIndicator compact />
          <div className="mobile-user">
            <UserMenu
              compact
              onNavigate={goTo}
              onCreateTenant={() => setCreatingTenant(true)}
              onShortcuts={() => setShortcutsOpen(true)}
            />
          </div>
        </header>

        {/* key por tenant: trocar de estabelecimento recarrega as telas. */}
        <main
          className={`shell-content${page === "pdv" || page === "kds" || page === "delivery" || page === "cameras" || page === "reservations" ? " shell-content-wide" : ""}`}
          key={activeTenant.id}
        >
          {/* Tenant suspenso: aviso claro no lugar das telas. */}
          {activeTenantSuspended ? (
            <SuspendedScreen />
          ) : (
            <div className="page-enter" key={page}>
              <Suspense fallback={<Loading label="Abrindo a tela…" />}>
              {page === "home" && <HomePage onNavigate={setPage} />}
              {page === "pdv" && <PdvPage onNavigate={setPage} />}
              {page === "kds" && <KdsPage />}
              {page === "delivery" && <DeliveryPage />}
              {page === "reservations" && <ReservationsPage />}
              {page === "loyalty" && <LoyaltyPage />}
              {page === "cameras" && <CamerasPage />}
              {page === "catalog" && <CatalogPage />}
              {page === "stock" && <StockPage />}
              {page === "financial" && <FinancialPage />}
              {page === "reports" && <ReportsPage />}
              {page === "salon" && <SalonPage />}
              {page === "cash" && <CashPage />}
              {page === "team" && <TeamPage />}
              {page === "integrations" && <IntegrationsPage />}
              {page === "settings" && <SettingsPage />}
              </Suspense>
            </div>
          )}
        </main>

        <nav className="mobile-nav" aria-label="Principal">
          {MOBILE_PRIMARY.map((pageId) => {
            const item = allNavItems.find((i) => i.page === pageId);
            if (!item) return null;
            return (
              <button
                key={item.page}
                type="button"
                className={`mobile-nav-item${page === item.page ? " mobile-nav-item-active" : ""}`}
                aria-current={page === item.page ? "page" : undefined}
                aria-label={
                  item.page === "delivery" && activeDelivery > 0
                    ? `${item.label} (${activeDelivery} ${activeDelivery === 1 ? "pedido ativo" : "pedidos ativos"})`
                    : item.label
                }
                onClick={() => goTo(item.page)}
              >
                <span className="mobile-nav-icon">
                  <Icon name={item.icon} size={23} />
                  {item.page === "delivery" && activeDelivery > 0 && (
                    <span
                      className={`mobile-nav-badge${receivedDelivery > 0 ? " mobile-nav-badge-critical" : ""}`}
                      aria-hidden="true"
                    >
                      {activeDelivery}
                    </span>
                  )}
                </span>
                {item.label}
              </button>
            );
          })}
          <button
            type="button"
            className={`mobile-nav-item${mobileSheetOpen || !MOBILE_PRIMARY.includes(page) ? " mobile-nav-item-active" : ""}`}
            aria-haspopup="dialog"
            aria-expanded={mobileSheetOpen}
            onClick={() => setMobileSheetOpen(true)}
          >
            <span className="mobile-nav-icon">
              <Icon name="menu" size={23} />
              {activeAlerts > 0 && (
                <span
                  className={`mobile-nav-badge${criticalAlerts > 0 ? " mobile-nav-badge-critical" : ""}`}
                  aria-hidden="true"
                >
                  {activeAlerts}
                </span>
              )}
            </span>
            Mais
            {activeAlerts > 0 && (
              <span className="sr-only">
                ({activeAlerts}{" "}
                {activeAlerts === 1 ? "alerta ativo" : "alertas ativos"} em
                Câmeras e Alertas)
              </span>
            )}
          </button>
        </nav>
      </div>

      {mobileSheetOpen && (
        <MobileSheet onClose={() => setMobileSheetOpen(false)}>
            {navGroups.map((group) => (
              <div key={group.label}>
                <div className="nav-group-label">{group.label}</div>
                {group.items.map((item) => (
                  <button
                    key={item.page}
                    type="button"
                    className={`mobile-sheet-item${page === item.page ? " mobile-sheet-item-active" : ""}`}
                    aria-current={page === item.page ? "page" : undefined}
                    onClick={() => goTo(item.page)}
                  >
                    <Icon name={item.icon} size={22} />
                    <span className="nav-label">{item.label}</span>
                    {navBadge(item)}
                  </button>
                ))}
              </div>
            ))}
            <div className="menu-separator" />
            <button
              type="button"
              className="mobile-sheet-item"
              onClick={() => {
                setMobileSheetOpen(false);
                setPaletteOpen(true);
              }}
            >
              <Icon name="search" size={22} />
              <span className="nav-label">Buscar telas e ações</span>
            </button>
            <button
              type="button"
              className="mobile-sheet-item"
              onClick={() => setMobileSheetOpen(false)}
            >
              <Icon name="x" size={22} />
              <span className="nav-label">Fechar</span>
            </button>
        </MobileSheet>
      )}

      {paletteOpen && (
        <CommandPalette actions={paletteActions} onClose={() => setPaletteOpen(false)} />
      )}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {creatingTenant && (
        <CreateTenantModal onClose={() => setCreatingTenant(false)} />
      )}
    </div>
  );
}

/** Folha "Mais" do mobile: diálogo com Esc, foco preso e retorno. */
function MobileSheet({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  return (
    <div
      className="mobile-sheet-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="mobile-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Todas as telas"
      >
        <div className="mobile-sheet-grip" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

/** Fecha popover ao clicar fora ou apertar Esc. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return { open, setOpen, ref };
}

function TenantMenu({
  displayName,
  logoUrl,
  collapsed = false,
  compact = false,
  onCreateTenant,
  onSelectTenant,
}: {
  displayName: string;
  logoUrl?: string | null;
  collapsed?: boolean;
  compact?: boolean;
  onCreateTenant: () => void;
  onSelectTenant: (tenantId: string) => void;
}) {
  const { tenants, activeTenant } = useAuth();
  const { open, setOpen, ref } = usePopover();
  if (!activeTenant) return null;

  return (
    <div className="tenant-switcher" ref={ref}>
      <button
        type="button"
        className="tenant-card"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Estabelecimento ativo: ${displayName}. Trocar de estabelecimento`}
        title={collapsed ? displayName : undefined}
        onClick={() => setOpen(!open)}
      >
        <TenantAvatar name={displayName} logoUrl={logoUrl} size={compact ? 34 : 40} />
        {!collapsed && (
          <>
            <span className="tenant-card-text">
              <strong>{displayName}</strong>
              <span className="tenant-role">
                {ROLE_LABELS[activeTenant.role]}
                {activeTenant.plan &&
                  ` · plano ${planLabel(activeTenant.plan)}`}
                {activeTenant.status === "suspended" && (
                  <>
                    {" · "}
                    <strong className="tenant-suspended-tag">suspenso</strong>
                  </>
                )}
              </span>
            </span>
            <Icon name="chevron-down" size={17} />
          </>
        )}
      </button>

      {open && (
        <div className="menu-popover menu-popover-down" role="menu" aria-label="Estabelecimentos">
          <div className="menu-label">Trabalhar em</div>
          {tenants.map((tenant) => (
            <button
              key={tenant.id}
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false);
                if (tenant.id !== activeTenant.id) onSelectTenant(tenant.id);
              }}
            >
              <TenantAvatar
                name={tenant.id === activeTenant.id ? displayName : tenant.name}
                logoUrl={tenant.id === activeTenant.id ? logoUrl : null}
                size={34}
              />
              <span className="menu-item-text">
                {tenant.id === activeTenant.id ? displayName : tenant.name}
                <small>
                  {ROLE_LABELS[tenant.role]}
                  {tenant.plan ? ` · plano ${planLabel(tenant.plan)}` : ""}
                  {tenant.status === "suspended" ? " · suspenso" : ""}
                </small>
              </span>
              {tenant.id === activeTenant.id && <Icon name="check" size={18} />}
            </button>
          ))}
          <div className="menu-separator" />
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onCreateTenant();
            }}
          >
            <Icon name="plus" size={19} />
            Novo estabelecimento
          </button>
        </div>
      )}
    </div>
  );
}

function UserMenu({
  collapsed = false,
  compact = false,
  onNavigate,
  onCreateTenant,
  onShortcuts,
}: {
  collapsed?: boolean;
  compact?: boolean;
  onNavigate: (page: Page) => void;
  onCreateTenant: () => void;
  onShortcuts: () => void;
}) {
  const { user, tenants, activeTenant, selectTenant, logout, authMethod, lock } =
    useAuth();
  const { preferences, savePreferences } = useAppearance();
  const toast = useToast();
  const offlineState = useOffline();
  const { open, setOpen, ref } = usePopover();
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  function confirmLeaveWithQueue(action: string): boolean {
    const pending = offlineState.pending.length;
    const rejected = offlineState.rejected.length;
    if (pending === 0 && rejected === 0) return true;
    const parts = [
      pending > 0
        ? `${pending} ${pending === 1 ? "operação aguardando" : "operações aguardando"} sincronização`
        : null,
      rejected > 0
        ? `${rejected} ${rejected === 1 ? "operação recusada" : "operações recusadas"} p/ revisar`
        : null,
    ].filter(Boolean).join(" e ");
    return window.confirm(
      `Há ${parts} neste aparelho. Elas NÃO serão apagadas: ficam ` +
      `guardadas para este estabelecimento e sincronizam quando ` +
      `alguém entrar de novo com conexão. ${action} mesmo assim?`);
  }

  async function handleLogout() {
    if (!confirmLeaveWithQueue("Sair")) return;
    setBusy(true);
    await logout();
  }

  function handleLock() {
    if (!confirmLeaveWithQueue("Bloquear")) return;
    lock();
  }

  function handleTheme(theme: ThemeMode) {
    void savePreferences({ theme }).catch((err: unknown) =>
      toast("error", errorMessage(err)),
    );
  }

  const themeOptions: { value: ThemeMode; label: string; icon: IconName }[] = [
    { value: "light", label: "Claro", icon: "sun" },
    { value: "dark", label: "Escuro", icon: "moon" },
    { value: "auto", label: "Auto", icon: "monitor" },
  ];

  return (
    <div className={compact ? undefined : "user-box"} ref={ref}>
      {compact ? (
        <button
          type="button"
          className="mobile-user-button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Menu de ${user.name}`}
          onClick={() => setOpen(!open)}
        >
          <span className="avatar" aria-hidden="true">
            {initials(user.name)}
          </span>
        </button>
      ) : (
        <button
          type="button"
          className="user-button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Menu de ${user.name}`}
          title={collapsed ? user.name : undefined}
          onClick={() => setOpen(!open)}
        >
          <span className="avatar" aria-hidden="true">
            {initials(user.name)}
          </span>
          {!collapsed && (
            <>
              <span className="user-box-text">
                <strong>
                  {user.name}
                </strong>
                <span>{user.email}</span>
              </span>
              <Icon name="chevron-down" size={17} />
            </>
          )}
        </button>
      )}

      {open && (
        <div
          className={`menu-popover ${compact ? "menu-popover-down menu-popover-right" : "menu-popover-up"}`}
          role="menu"
          aria-label="Menu do usuário"
        >
          <div className="menu-head">
            <strong>{user.name}</strong>
            <span>
              {user.email}
              {activeTenant &&
                ` · ${ROLE_LABELS[activeTenant.role].toLowerCase()} em ${activeTenant.name}`}
            </span>
          </div>

          <div className="menu-label">Tema</div>
          <div className="menu-theme-row" role="group" aria-label="Tema">
            {themeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={
                  (preferences?.theme ?? "auto") === option.value
                    ? "menu-theme-active"
                    : ""
                }
                aria-pressed={(preferences?.theme ?? "auto") === option.value}
                onClick={() => handleTheme(option.value)}
              >
                <Icon name={option.icon} size={16} />
                {option.label}
              </button>
            ))}
          </div>

          {tenants.length > 1 && (
            <>
              <div className="menu-separator" />
              <div className="menu-label">Trocar de estabelecimento</div>
              {tenants.map((tenant) => (
                <button
                  key={tenant.id}
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    setOpen(false);
                    if (tenant.id !== activeTenant?.id) selectTenant(tenant.id);
                  }}
                >
                  <Icon name="store" size={19} />
                  <span className="menu-item-text">
                    {tenant.name}
                    <small>
                      {ROLE_LABELS[tenant.role]}
                      {tenant.status === "suspended" ? " · suspenso" : ""}
                    </small>
                  </span>
                  {tenant.id === activeTenant?.id && <Icon name="check" size={18} />}
                </button>
              ))}
            </>
          )}

          <div className="menu-separator" />
          {authMethod !== "pin" && (
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onNavigate("settings");
            }}
          >
            <Icon name="settings" size={19} />
            Configurações
          </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onCreateTenant();
            }}
          >
            <Icon name="plus" size={19} />
            Novo estabelecimento
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onShortcuts();
            }}
          >
            <Icon name="keyboard" size={19} />
            Atalhos de teclado
          </button>
          <div className="menu-separator" />
          {authMethod === "pin" ? (
            <button
              type="button"
              role="menuitem"
              className="menu-item menu-item-danger"
              onClick={() => {
                setOpen(false);
                handleLock();
              }}
            >
              <Icon name="lock" size={19} />
              Bloquear / trocar usuário
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="menu-item menu-item-danger"
              disabled={busy}
              onClick={() => void handleLogout()}
            >
              <Icon name="logout" size={19} />
              {busy ? "Saindo…" : "Sair da conta"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Estabelecimento suspenso (status no /me ou 403 TENANT_SUSPENDED):
 * aviso claro em vez de telas quebradas. Trocar de estabelecimento e
 * sair continuam disponíveis; "verificar de novo" relê o /me.
 */
function SuspendedScreen() {
  const { activeTenant, tenants, selectTenant, logout, refreshSession } =
    useAuth();
  const [checking, setChecking] = useState(false);
  const [stillSuspended, setStillSuspended] = useState(false);
  if (!activeTenant) return null;
  const others = tenants.filter((t) => t.id !== activeTenant.id);

  async function handleRecheck() {
    setChecking(true);
    setStillSuspended(false);
    try {
      const session = await refreshSession();
      const current = session.tenants.find((t) => t.id === activeTenant?.id);
      if (current?.status === "suspended") setStillSuspended(true);
    } catch {
      setStillSuspended(true);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="page suspended-page">
      <section className="card suspended-card" role="alert">
        <span className="state-illustration state-illustration-error" aria-hidden="true">
          <Icon name="lock" size={27} />
        </span>
        <span className="badge badge-suspended">Estabelecimento suspenso</span>
        <h1>{activeTenant.name} está suspenso</h1>
        <p className="muted">
          O acesso a este estabelecimento foi suspenso pela plataforma e as
          telas ficam bloqueadas até a reativação. Fale com o suporte do Olho
          Certo para regularizar — seus dados continuam guardados.
        </p>
        {stillSuspended && (
          <p className="muted small-note">
            Conferi agora: continua suspenso. Assim que o suporte reativar,
            toque em verificar de novo.
          </p>
        )}
        <div className="page-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={checking}
            onClick={() => void handleRecheck()}
          >
            <Icon name="refresh" size={17} />
            {checking ? "Verificando…" : "Verificar de novo"}
          </button>
          <button
            type="button"
            className="button button-ghost"
            onClick={() => void logout()}
          >
            Sair da conta
          </button>
        </div>
        {others.length > 0 && (
          <div className="suspended-switch">
            <p className="muted">Ou trabalhe em outro estabelecimento:</p>
            <div className="page-actions">
              {others.map((tenant) => (
                <button
                  key={tenant.id}
                  type="button"
                  className="button button-secondary button-small"
                  onClick={() => selectTenant(tenant.id)}
                >
                  {tenant.name}
                  {tenant.status === "suspended" ? " (suspenso)" : ""}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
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
            <TenantAvatar name={tenant.name} size={48} />
            <strong>{tenant.name}</strong>
            <span>
              {tenant.slug} · você é {ROLE_LABELS[tenant.role].toLowerCase()}
              {tenant.plan
                ? ` · plano ${planLabel(tenant.plan)}`
                : ""}
            </span>
            {tenant.status === "suspended" && (
              <span className="badge badge-suspended">Suspenso</span>
            )}
          </button>
        ))}
        <button
          type="button"
          className="chooser-card chooser-card-new"
          onClick={() => setCreating(true)}
        >
          <Icon name="plus" size={24} />
          <strong>Novo estabelecimento</strong>
          <span>Criar outra loja e ser o dono dela</span>
        </button>
      </div>


      <button type="button" className="link-button" onClick={() => void logout()}>
        <Icon name="logout" size={16} /> Sair da conta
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
          <small>Depois dá para personalizar cor, logo e taxa em Configurações.</small>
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
