// Painel master (apps/admin, plataforma separada do sistema do
// cliente): só platform admin entra (login recusa os demais; a API
// responde 404 em /admin/* para não-admin). Métricas comerciais (MRR, receita, trials,
// inadimplentes, churn, crescimento), clientes com ficha completa
// (assinatura, faturas simuladas, uso x limites, notas, ações),
// gestão de planos e auditoria da plataforma. Cobrança é SIMULADA
// (ambiente de teste) e marcada como tal em toda a tela.

import {
  useCallback, useEffect, useRef, useState, type FormEvent,
} from "react";
import { errorMessage } from "./api";
import {
  AnimatedNumber, ConfirmDialog, EmptyState, ErrorState, Modal,
  SkeletonCards, SkeletonList, useToast,
} from "./components";
import { Icon } from "./icons";
import {
  centsToInput, formatDate, formatDateTime, formatPrice,
  parsePriceToCents, formatPercent, plural } from "./lib";
import {
  addTenantNote, assignTenantPlan, cancelInvoice,
  cancelTenantSubscription, createPlatformPlan, createTenantInvoice,
  deleteTenantNote, evaluateBillingNow, extendTenantTrial,
  getAdminTenant, getPlatformOverview, impersonateTenant,
  listAdminTenants, listPlatformAudit, listPlatformPlans,
  markInvoicePaid, patchAdminTenant, patchPlatformPlan,
  type ImpersonationView,
} from "./resources";
import {
  BILLING_METHOD_LABELS, INVOICE_STATUS_LABELS, PLAN_FEATURE_LABELS,
  ROLE_LABELS, SUBSCRIPTION_STATUS_LABELS, TENANT_STATUS_LABELS,
  planLabel,
  type AdminTenantDetail, type AdminTenantPage, type BillingMethod,
  type InvoiceStatus, type PlanFeature, type PlatformAuditEntry,
  type PlatformOverview, type PlatformPlan, type SubscriptionStatus,
  type TenantStatus,
} from "./types";

const PAGE_SIZE = 20;
type Tab = "overview" | "clients" | "plans" | "audit";
const FEATURES = Object.keys(PLAN_FEATURE_LABELS) as PlanFeature[];
const SUBSCRIPTION_STATUSES = Object.keys(
  SUBSCRIPTION_STATUS_LABELS) as SubscriptionStatus[];

export function AdminPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("overview");
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [plans, setPlans] = useState<PlatformPlan[] | null>(null);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);

  const loadOverview = useCallback(async () => {
    setOverviewError(null);
    try {
      setOverview(await getPlatformOverview());
    } catch (err) {
      setOverviewError(errorMessage(err));
    }
  }, []);
  const loadPlans = useCallback(async () => {
    try {
      setPlans(await listPlatformPlans());
      setPlansError(null);
    } catch (err) {
      // Sem guardar o erro, a aba Planos ficava no skeleton
      // "Carregando planos…" para sempre.
      setPlansError(errorMessage(err));
    }
  }, []);

  useEffect(() => { void loadOverview(); }, [loadOverview]);
  useEffect(() => { void loadPlans(); }, [loadPlans]);

  async function runBilling() {
    setEvaluating(true);
    try {
      const result = await evaluateBillingNow();
      toast("success",
        `Régua executada: ${plural(result.invoicesCreated ?? 0, "fatura gerada", "faturas geradas")}, ` +
        `${plural(result.invoicesOverdue ?? 0, "vencida", "vencidas")}, ` +
        `${plural(result.subscriptionsSuspended ?? 0, "suspensão", "suspensões")}.`);
      void loadOverview();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setEvaluating(false);
    }
  }

  return (
    <div className="page admin-page">
      <header className="page-header">
        <div>
          <h1>
            Plataforma <span className="badge badge-platform">Vendedor</span>{" "}
            <span className="badge badge-sandbox">cobrança simulada</span>
          </h1>
          <p className="page-subtitle">
            Painel do dono do Olho Certo: receita recorrente, clientes,
            planos, cobrança simulada e auditoria.
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="button button-secondary button-small"
            disabled={evaluating}
            onClick={() => void runBilling()}
          >
            <Icon name="refresh" size={15} />
            {evaluating ? "Rodando régua…" : "Rodar régua de cobrança"}
          </button>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => { void loadOverview(); void loadPlans(); }}
          >
            <Icon name="refresh" size={15} /> Atualizar
          </button>
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="Plataforma">
        {([
          ["overview", "Visão geral"],
          ["clients", "Clientes"],
          ["plans", "Planos"],
          ["audit", "Auditoria"],
        ] as Array<[Tab, string]>).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? "tab active" : "tab"}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <OverviewTab
          overview={overview}
          error={overviewError}
          onRetry={() => void loadOverview()}
          onOpenTenant={setSelectedId}
        />
      )}
      {tab === "clients" && (
        <ClientsTab plans={plans ?? []} onOpenTenant={setSelectedId} />
      )}
      {tab === "plans" && (
        <PlansTab
          plans={plans}
          error={plansError}
          onRetry={() => void loadPlans()}
          onChanged={() => void loadPlans()}
        />
      )}
      {tab === "audit" && <AuditTab />}

      {selectedId && (
        <TenantDetailModal
          tenantId={selectedId}
          plans={plans ?? []}
          onClose={() => setSelectedId(null)}
          onChanged={() => void loadOverview()}
        />
      )}
    </div>
  );
}

function OverviewTab({
  overview, error, onRetry, onOpenTenant,
}: {
  overview: PlatformOverview | null;
  error: string | null;
  onRetry: () => void;
  onOpenTenant: (id: string) => void;
}) {
  if (error && !overview)
    return <ErrorState message={error} onRetry={onRetry} />;
  if (!overview) return <SkeletonCards cards={6} />;
  const maxGrowth = Math.max(
    1, ...overview.growth.map((g) => g.totalTenants));
  return (
    <>
      <div className="kpi-grid admin-kpis">
        <article className="kpi-card kpi-card-main">
          <span className="kpi-label">MRR (receita recorrente)</span>
          <strong className="kpi-value">
            <AnimatedNumber
              value={overview.mrrCents}
              format={(v) => formatPrice(Math.round(v))}
            />
          </strong>
          <span className="kpi-hint">
            assinaturas ativas + inadimplentes em graça
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Receita do mês</span>
          <strong className="kpi-value">
            {formatPrice(overview.revenueMonthCents)}
          </strong>
          <span className="kpi-hint">
            {plural(overview.revenueMonthInvoices, "fatura paga", "faturas pagas")} · simulado
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Estabelecimentos</span>
          <strong className="kpi-value">{overview.tenantsTotal}</strong>
          <span className="kpi-hint">
            {plural(overview.tenantsSuspended, "suspenso", "suspensos")}
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Assinaturas</span>
          <strong className="kpi-value kpi-value-text">
            {SUBSCRIPTION_STATUSES
              .map((s) => overview.subscriptionsByStatus[s] ?? 0)
              .join(" · ")}
          </strong>
          <span className="kpi-hint">
            trial · ativa · inadimplente · cancelada · suspensa
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Inadimplência</span>
          <strong className="kpi-value">
            {formatPrice(overview.overdueInvoicesCents)}
          </strong>
          <span className="kpi-hint">
            {plural(overview.overdue.length, "cliente", "clientes")} ·{" "}
            {formatPrice(overview.openInvoicesCents)} em aberto
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Churn (30 dias)</span>
          <strong className="kpi-value">
            {overview.churn30d.cancelled}
          </strong>
          <span className="kpi-hint">
            {overview.churn30d.ratePct === null
              ? "sem base pagante no período"
              : `${formatPercent(overview.churn30d.ratePct)} da base pagante`}
          </span>
        </article>
      </div>

      <section className="card">
        <h2>Crescimento de estabelecimentos (12 meses)</h2>
        <div
          className="platform-growth"
          role="img"
          aria-label={`Total atual: ${overview.tenantsTotal} estabelecimentos`}
        >
          {overview.growth.map((point) => (
            <div key={point.month} className="platform-growth-col">
              <span className="platform-growth-value">
                {point.totalTenants}
              </span>
              <div
                className="platform-growth-bar"
                style={{
                  height: `${Math.max(4,
                    (point.totalTenants / maxGrowth) * 100)}%`,
                }}
                title={`${point.month}: +${plural(point.newTenants, "novo", "novos")}, ` +
                  `${point.totalTenants} no total`}
              />
              <span className="platform-growth-label">
                {point.month.slice(5)}/{point.month.slice(2, 4)}
              </span>
            </div>
          ))}
        </div>
      </section>

      <div className="platform-columns">
        <section className="card">
          <h2>Trials acabando (7 dias)</h2>
          {overview.trialsEnding7d.length === 0 ? (
            <p className="muted">Nenhum trial vencendo na próxima semana.</p>
          ) : (
            <ul className="item-list">
              {overview.trialsEnding7d.map((trial) => (
                <li key={trial.tenantId} className="item-row">
                  <div className="item-main">
                    <strong>{trial.tenantName}</strong>
                    <span className="item-meta">
                      trial até {formatDate(trial.trialEndsAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="button button-small button-secondary"
                    onClick={() => onOpenTenant(trial.tenantId)}
                  >
                    Abrir ficha
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card">
          <h2>Inadimplentes e suspensos</h2>
          {overview.overdue.length === 0 ? (
            <p className="muted">Ninguém inadimplente. 🎉</p>
          ) : (
            <ul className="item-list">
              {overview.overdue.map((item) => (
                <li key={item.tenantId} className="item-row">
                  <div className="item-main">
                    <strong>{item.tenantName}</strong>
                    <span className="item-meta">
                      plano {planLabel(item.planSlug)} ·{" "}
                      {SUBSCRIPTION_STATUS_LABELS[
                        item.status as SubscriptionStatus] ?? item.status}
                      {item.overdueCents > 0
                        ? ` · ${formatPrice(item.overdueCents)} vencido`
                        : ""}
                      {item.oldestDueAt
                        ? ` desde ${formatDate(item.oldestDueAt)}` : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="button button-small button-secondary"
                    onClick={() => onOpenTenant(item.tenantId)}
                  >
                    Abrir ficha
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

function ClientsTab({
  plans, onOpenTenant,
}: {
  plans: PlatformPlan[];
  onOpenTenant: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState<TenantStatus | "">("");
  const [plan, setPlan] = useState("");
  const [subscriptionStatus, setSubscriptionStatus] =
    useState<SubscriptionStatus | "">("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<AdminTenantPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const current = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const next = await listAdminTenants({
        search: debouncedSearch, status, plan, subscriptionStatus,
        page, pageSize: PAGE_SIZE,
      });
      if (current === seq.current) setResult(next);
    } catch (err) {
      if (current === seq.current) setError(errorMessage(err));
    } finally {
      if (current === seq.current) setLoading(false);
    }
  }, [debouncedSearch, status, plan, subscriptionStatus, page]);

  useEffect(() => { void load(); }, [load]);
  const totalPages = result
    ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;

  return (
    <section className="card">
      <h2>Clientes</h2>
      <div className="filters admin-filters">
        <label className="field field-grow">
          <span>Buscar</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Nome do estabelecimento…"
            type="search"
          />
        </label>
        <label className="field">
          <span>Acesso</span>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as TenantStatus | "");
              setPage(1);
            }}
          >
            <option value="">Todos</option>
            <option value="active">Ativos</option>
            <option value="suspended">Suspensos</option>
          </select>
        </label>
        <label className="field">
          <span>Plano</span>
          <select
            value={plan}
            onChange={(e) => { setPlan(e.target.value); setPage(1); }}
          >
            <option value="">Todos</option>
            {plans.map((p) => (
              <option key={p.id} value={p.slug}>{p.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Assinatura</span>
          <select
            value={subscriptionStatus}
            onChange={(e) => {
              setSubscriptionStatus(
                e.target.value as SubscriptionStatus | "");
              setPage(1);
            }}
          >
            <option value="">Todas</option>
            {SUBSCRIPTION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {SUBSCRIPTION_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !result ? (
        <SkeletonList rows={5} label="Carregando clientes…" />
      ) : result.items.length === 0 ? (
        <EmptyState
          icon="store"
          title="Nenhum cliente"
          message="Nada encontrado com esses filtros."
        />
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table" aria-label="Clientes da plataforma">
              <thead>
                <tr>
                  <th scope="col">Estabelecimento</th>
                  <th scope="col">Plano / assinatura</th>
                  <th scope="col">Acesso</th>
                  <th scope="col" className="num">Equipe</th>
                  <th scope="col" className="num">Mesas</th>
                  <th scope="col" className="num">Vendas 30d</th>
                  <th scope="col">Última atividade</th>
                  <th><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((tenant) => (
                  <tr
                    key={tenant.id}
                    className="data-row-clickable"
                    onClick={() => onOpenTenant(tenant.id)}
                  >
                    <td data-label="Estabelecimento">
                      <strong>{tenant.name}</strong>
                      <span className="item-meta block">
                        {tenant.owner
                          ? `${tenant.owner.name} · ${tenant.owner.email}`
                          : "sem dono"}
                      </span>
                    </td>
                    <td data-label="Plano / assinatura">
                      <span className="badge badge-plan">
                        {planLabel(tenant.plan, tenant.planName)}
                      </span>{" "}
                      {tenant.subscriptionStatus && (
                        <SubscriptionBadge
                          status={tenant.subscriptionStatus} />
                      )}
                    </td>
                    <td data-label="Acesso"><StatusBadge status={tenant.status} /></td>
                    <td className="num" data-label="Equipe">{tenant.membersCount}</td>
                    <td className="num" data-label="Mesas">{tenant.tablesCount}</td>
                    <td className="num" data-label="Vendas 30d">
                      {formatPrice(tenant.sales30dCents)}
                    </td>
                    <td data-label="Última atividade">{formatDateTime(tenant.lastActivityAt)}</td>
                    <td className="data-actions">
                      <button
                        type="button"
                        className="button button-small button-secondary"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenTenant(tenant.id);
                        }}
                      >
                        Ficha
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <span className="muted">
              {plural(result.total, "cliente", "clientes")} · página {result.page} de{" "}
              {totalPages}{loading ? " · atualizando…" : ""}
            </span>
            <div className="page-actions">
              <button
                type="button"
                className="button button-small button-secondary"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Anterior
              </button>
              <button
                type="button"
                className="button button-small button-secondary"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Próxima
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function StatusBadge({ status }: { status: TenantStatus }) {
  return (
    <span className={`badge ${
      status === "suspended" ? "badge-suspended" : "badge-on"}`}>
      {TENANT_STATUS_LABELS[status]}
    </span>
  );
}

function SubscriptionBadge({ status }: { status: SubscriptionStatus }) {
  const kind = status === "ativa" ? "badge-on"
    : status === "trial" ? "badge-plan"
    : status === "inadimplente" ? "badge-stock-low"
    : "badge-suspended";
  return (
    <span className={`badge ${kind}`}>
      {SUBSCRIPTION_STATUS_LABELS[status]}
    </span>
  );
}

function InvoiceBadge({ status }: { status: InvoiceStatus }) {
  const kind = status === "paga" ? "badge-on"
    : status === "aberta" ? "badge-plan"
    : status === "vencida" ? "badge-suspended" : "badge-off";
  return <span className={`badge ${kind}`}>{INVOICE_STATUS_LABELS[status]}</span>;
}

function UsageBar({
  label, current, limit,
}: {
  label: string; current: number; limit: number | null;
}) {
  const pct = limit === null || limit === 0
    ? (current > 0 ? 100 : 0)
    : Math.min(100, (current / limit) * 100);
  return (
    <div className="platform-usage">
      <div className="platform-usage-head">
        <span>{label}</span>
        <strong>
          {current} / {limit === null ? "ilimitado" : limit}
        </strong>
      </div>
      <div className="platform-usage-track" aria-hidden="true">
        <div
          className={`platform-usage-fill${
            limit !== null && current >= limit ? " platform-usage-full" : ""}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function TenantDetailModal({
  tenantId, plans, onClose, onChanged,
}: {
  tenantId: string;
  plans: PlatformPlan[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [detail, setDetail] = useState<AdminTenantDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [planSlug, setPlanSlug] = useState("");
  const [method, setMethod] = useState<BillingMethod>("pix");
  const [noteBody, setNoteBody] = useState("");
  const [confirm, setConfirm] = useState<
    "suspend" | "cancel-subscription" | null>(null);
  const [noteToDelete, setNoteToDelete] = useState<string | null>(null);
  const [view, setView] = useState<ImpersonationView | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const next = await getAdminTenant(tenantId);
      setDetail(next);
      setPlanSlug(next.plan);
      if (next.subscription?.paymentMethod)
        setMethod(next.subscription.paymentMethod);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);
  useEffect(() => { void load(); }, [load]);

  async function act(
    key: string, fn: () => Promise<AdminTenantDetail | void>,
    success: string,
  ) {
    setBusy(key);
    try {
      const next = await fn();
      if (next) setDetail(next);
      else await load();
      toast("success", success);
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  return (
    <Modal title={detail ? detail.name : "Cliente"} onClose={onClose} wide>
      {error && !detail ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !detail ? (
        <SkeletonList rows={4} label="Carregando a ficha…" />
      ) : (
        <div className="admin-detail">
          <div className="badge-row">
            <span className="badge badge-platform">Plataforma</span>
            <StatusBadge status={detail.status} />
            <span className="badge badge-plan">
              Plano {planLabel(detail.plan, detail.planName)}
              {detail.planDetail
                ? ` · ${formatPrice(detail.planDetail.priceCents)}/mês`
                : ""}
            </span>
            {detail.subscription && (
              <SubscriptionBadge status={detail.subscription.status} />
            )}
            <span className="badge badge-sandbox">cobrança simulada</span>
          </div>

          <dl className="detail-grid">
            <div>
              <dt>Dono</dt>
              <dd>{detail.owner
                ? `${detail.owner.name} · ${detail.owner.email}` : "—"}</dd>
            </div>
            <div>
              <dt>Cliente desde</dt>
              <dd>{formatDate(detail.createdAt)}</dd>
            </div>
            <div>
              <dt>Última atividade</dt>
              <dd>{formatDateTime(detail.lastActivityAt)}</dd>
            </div>
            <div>
              <dt>Vendas do tenant</dt>
              <dd>
                {formatPrice(detail.sales30dCents)} (30d) ·{" "}
                {formatPrice(detail.salesTotalCents)} (total)
              </dd>
            </div>
            <div>
              <dt>Assinatura</dt>
              <dd>
                {detail.subscription
                  ? <>
                      {SUBSCRIPTION_STATUS_LABELS[detail.subscription.status]}
                      {detail.subscription.trialEndsAt
                        ? ` · trial até ${formatDate(
                            detail.subscription.trialEndsAt)}` : ""}
                      {detail.subscription.nextBillingAt
                        ? ` · próxima cobrança ${formatDate(
                            detail.subscription.nextBillingAt)}` : ""}
                      {` · graça de ${plural(detail.subscription.graceDays, "dia", "dias")}`}
                    </>
                  : "sem assinatura"}
              </dd>
            </div>
          </dl>

          <section>
            <h3>Uso x limites do plano</h3>
            <div className="platform-usage-grid">
              <UsageBar label="Mesas" current={detail.usage.tables}
                limit={detail.usage.limits?.tables ?? null} />
              <UsageBar label="Usuários" current={detail.usage.users}
                limit={detail.usage.limits?.users ?? null} />
              <UsageBar label="Câmeras" current={detail.usage.cameras}
                limit={detail.usage.limits?.cameras ?? null} />
              <UsageBar label="Estabelecimentos do dono"
                current={detail.usage.ownerTenants}
                limit={detail.usage.limits?.tenantsPerOwner ?? null} />
            </div>
            {detail.planDetail && (
              <p className="muted">
                Recursos: {FEATURES.map((f) =>
                  `${PLAN_FEATURE_LABELS[f]} ${
                    detail.planDetail!.features[f] ? "✓" : "✗"}`)
                  .join(" · ")}
              </p>
            )}
          </section>

          <section className="admin-actions">
            <h3>Plano e assinatura</h3>
            <div className="inline-form">
              <label className="field">
                <span>Plano</span>
                <select
                  value={planSlug}
                  onChange={(e) => setPlanSlug(e.target.value)}
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.slug} disabled={!p.active}>
                      {p.name} — {formatPrice(p.priceCents)}/mês
                      {p.active ? "" : " (inativo)"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Método de pagamento</span>
                <select
                  value={method}
                  onChange={(e) =>
                    setMethod(e.target.value as BillingMethod)}
                >
                  {(Object.keys(BILLING_METHOD_LABELS) as BillingMethod[])
                    .map((m) => (
                      <option key={m} value={m}>
                        {BILLING_METHOD_LABELS[m]}
                      </option>
                    ))}
                </select>
              </label>
              <button
                type="button"
                className="button button-primary"
                disabled={busy !== null || !planSlug}
                onClick={() => void act("plan",
                  () => assignTenantPlan(tenantId, planSlug, method),
                  `Plano de “${detail.name}” atualizado.`)}
              >
                {busy === "plan" ? "Salvando…" : "Trocar plano"}
              </button>
            </div>
            <div className="page-actions">
              <button
                type="button"
                className="button button-secondary button-small"
                disabled={busy !== null}
                onClick={() => void act("trial",
                  () => extendTenantTrial(tenantId, 14),
                  "Trial estendido por 14 dias.")}
              >
                Estender trial (+14 dias)
              </button>
              <button
                type="button"
                className="button button-secondary button-small"
                disabled={busy !== null}
                onClick={() => void act("charge", async () => {
                  const invoice = await createTenantInvoice(tenantId, {
                    method,
                  });
                  toast("success",
                    `Cobrança simulada gerada: ` +
                    `${formatPrice(invoice.amountCents)} via ` +
                    `${BILLING_METHOD_LABELS[invoice.method]}, vence ` +
                    `${formatDate(invoice.dueAt)}.`);
                }, "Cobrança gerada.")}
              >
                Gerar cobrança manual
              </button>
              {detail.subscription?.status !== "cancelada" && (
                <button
                  type="button"
                  className="button button-ghost button-small"
                  disabled={busy !== null}
                  onClick={() => setConfirm("cancel-subscription")}
                >
                  Cancelar assinatura
                </button>
              )}
            </div>
          </section>

          <section>
            <h3>Faturas da assinatura (simuladas)</h3>
            {detail.invoices.length === 0 ? (
              <p className="muted">Nenhuma fatura ainda.</p>
            ) : (
              <ul className="item-list">
                {detail.invoices.map((invoice) => (
                  <li key={invoice.id} className="item-row">
                    <div className="item-main">
                      <strong>{formatPrice(invoice.amountCents)}</strong>{" "}
                      <InvoiceBadge status={invoice.status} />{" "}
                      <span className="badge badge-sandbox">simulada</span>
                      <span className="item-meta block">
                        {BILLING_METHOD_LABELS[invoice.method]} · vence{" "}
                        {formatDate(invoice.dueAt)}
                        {invoice.paidAt
                          ? ` · paga em ${formatDate(invoice.paidAt)}` : ""}
                        {invoice.description
                          ? ` · ${invoice.description}` : ""}
                      </span>
                      {invoice.paymentInstructions &&
                        invoice.status !== "paga" && (
                        <span className="item-meta block platform-instructions">
                          {invoice.paymentInstructions}
                        </span>
                      )}
                    </div>
                    <div className="page-actions">
                      {(invoice.status === "aberta" ||
                        invoice.status === "vencida") && (
                        <>
                          <button
                            type="button"
                            className="button button-small button-primary"
                            disabled={busy !== null}
                            onClick={() => void act(
                              `pay-${invoice.id}`, async () => {
                                await markInvoicePaid(invoice.id);
                              }, "Fatura marcada como paga.")}
                          >
                            Marcar paga
                          </button>
                          <button
                            type="button"
                            className="button button-small button-ghost"
                            disabled={busy !== null}
                            onClick={() => void act(
                              `cancel-${invoice.id}`, async () => {
                                await cancelInvoice(invoice.id);
                              }, "Fatura cancelada.")}
                          >
                            Cancelar
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h3>Equipe ({detail.members.length})</h3>
            <ul className="item-list admin-members">
              {detail.members.map((member) => (
                <li key={member.userId} className="item-row">
                  <div className="item-main">
                    <strong>{member.name}</strong>
                    <span className="item-meta">{member.email}</span>
                  </div>
                  <span className="badge badge-role">
                    {ROLE_LABELS[member.role]}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="admin-actions">
            <h3>Notas internas (só a plataforma vê)</h3>
            {detail.notes.length === 0 ? (
              <p className="muted">Nenhuma nota.</p>
            ) : (
              <ul className="item-list">
                {detail.notes.map((note) => (
                  <li key={note.id} className="item-row">
                    <div className="item-main">
                      <span>{note.body}</span>
                      <span className="item-meta block">
                        {note.authorName ?? "plataforma"} ·{" "}
                        {formatDateTime(note.createdAt)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="button button-small button-ghost"
                      disabled={busy !== null}
                      onClick={() => setNoteToDelete(note.id)}
                    >
                      Excluir
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="inline-form"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (!noteBody.trim()) return;
                void act("note", async () => {
                  await addTenantNote(tenantId, noteBody.trim());
                  setNoteBody("");
                }, "Nota registrada.");
              }}
            >
              <label className="field field-grow">
                <span>Nova nota</span>
                <input
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Ex.: pediu desconto na renovação…"
                  maxLength={2000}
                />
              </label>
              <button
                type="submit"
                className="button button-secondary"
                disabled={busy !== null || !noteBody.trim()}
              >
                Adicionar
              </button>
            </form>
          </section>

          <section className="admin-actions">
            <h3>Acesso e suporte</h3>
            <div className="page-actions">
              <button
                type="button"
                className="button button-secondary button-small"
                disabled={busy !== null}
                onClick={() => {
                  setBusy("impersonate");
                  impersonateTenant(tenantId)
                    .then(setView)
                    .catch((err) => toast("error", errorMessage(err)))
                    .finally(() => setBusy(null));
                }}
              >
                {busy === "impersonate"
                  ? "Abrindo visão…" : "Ver como o cliente (somente leitura)"}
              </button>
              {detail.status === "active" ? (
                <button
                  type="button"
                  className="button button-danger button-small"
                  disabled={busy !== null}
                  onClick={() => setConfirm("suspend")}
                >
                  Suspender estabelecimento
                </button>
              ) : (
                <button
                  type="button"
                  className="button button-primary button-small"
                  disabled={busy !== null}
                  onClick={() => void act("reactivate", async () => {
                    await patchAdminTenant(tenantId, { status: "active" });
                  }, `“${detail.name}” reativado.`)}
                >
                  Reativar estabelecimento
                </button>
              )}
            </div>
            {view && (
              <div className="alert alert-info platform-impersonation">
                <strong>
                  Visão somente leitura de “{view.tenantName}”
                </strong>{" "}
                — token de 15 min, preso a este cliente, escrita bloqueada
                no servidor e emissão registrada na auditoria.
                <span className="item-meta block">
                  {plural(view.tables, "mesa", "mesas")} ·{" "}
                  {plural(view.products, "produto", "produtos")} ·{" "}
                  {plural(view.members, "pessoa", "pessoas")} na equipe
                  {view.salesTodayCents !== null
                    ? ` · vendas de hoje ${formatPrice(view.salesTodayCents)}`
                    : ""}
                  {view.openOrders !== null
                    ? ` · ${plural(view.openOrders, "comanda aberta", "comandas abertas")}` : ""}
                </span>
              </div>
            )}
          </section>

          <div className="modal-actions">
            <button
              type="button" className="button button-ghost" onClick={onClose}
            >
              Fechar
            </button>
          </div>

          {noteToDelete && (
            <ConfirmDialog
              title="Excluir nota interna"
              message="Excluir esta nota interna? Não dá para desfazer."
              confirmLabel="Excluir nota"
              busyLabel="Excluindo…"
              busy={busy !== null}
              onConfirm={() => void act(
                `note-${noteToDelete}`,
                async () => {
                  await deleteTenantNote(tenantId, noteToDelete);
                  setNoteToDelete(null);
                }, "Nota excluída.")}
              onClose={() => setNoteToDelete(null)}
            />
          )}
          {confirm === "suspend" && (
            <ConfirmDialog
              title="Suspender estabelecimento"
              message={`Suspender “${detail.name}”? A equipe perde o ` +
                "acesso às telas na hora. Dá para reativar depois."}
              confirmLabel="Suspender"
              busyLabel="Suspendendo…"
              busy={busy !== null}
              onConfirm={() => void act("suspend", async () => {
                await patchAdminTenant(tenantId, { status: "suspended" });
              }, `“${detail.name}” suspenso.`)}
              onClose={() => setConfirm(null)}
            />
          )}
          {confirm === "cancel-subscription" && (
            <ConfirmDialog
              title="Cancelar assinatura"
              message={`Cancelar a assinatura de “${detail.name}”? ` +
                "O acesso continua até o fim do período atual e a " +
                "régua suspende depois. Entra no churn."}
              confirmLabel="Cancelar assinatura"
              busyLabel="Cancelando…"
              busy={busy !== null}
              onConfirm={() => void act("cancel-sub",
                () => cancelTenantSubscription(tenantId),
                "Assinatura cancelada.")}
              onClose={() => setConfirm(null)}
            />
          )}
        </div>
      )}
    </Modal>
  );
}

function PlansTab({
  plans, error, onRetry, onChanged,
}: {
  plans: PlatformPlan[] | null;
  error: string | null;
  onRetry: () => void;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<PlatformPlan | "new" | null>(null);
  return (
    <section className="card">
      <div className="platform-section-head">
        <h2>Planos</h2>
        <button
          type="button"
          className="button button-primary button-small"
          onClick={() => setEditing("new")}
        >
          Novo plano
        </button>
      </div>
      <p className="muted">
        Preço mensal, limites (vazio = ilimitado) e recursos de cada
        plano. Limites e recursos valem na hora para quem assina;
        editar o preço não recobra faturas já geradas.
      </p>
      {error && !plans ? (
        <ErrorState
          message={`Não deu para carregar os planos: ${error}`}
          onRetry={onRetry}
        />
      ) : !plans ? (
        <SkeletonList rows={3} label="Carregando planos…" />
      ) : plans.length === 0 ? (
        <EmptyState
          icon="box"
          title="Nenhum plano cadastrado"
          message="Crie o primeiro plano para poder atribuir aos estabelecimentos."
        />
      ) : (
        <div className="platform-plans">
          {plans.map((plan) => (
            <article key={plan.id} className="platform-plan-card">
              <div className="platform-section-head">
                <strong>{plan.name}</strong>
                {!plan.active && (
                  <span className="badge badge-off">inativo</span>
                )}
              </div>
              <span className="item-meta">{plan.slug}</span>
              <strong className="platform-plan-price">
                {formatPrice(plan.priceCents)}
                <span className="muted">/mês</span>
              </strong>
              <ul className="platform-plan-list">
                <li>Mesas: {plan.limits.tables ?? "ilimitado"}</li>
                <li>Usuários: {plan.limits.users ?? "ilimitado"}</li>
                <li>
                  Estabelecimentos/dono:{" "}
                  {plan.limits.tenantsPerOwner ?? "ilimitado"}
                </li>
                <li>Câmeras: {plan.limits.cameras ?? "ilimitado"}</li>
                <li>Graça após vencimento: {plural(plan.graceDays, "dia", "dias")}</li>
                <li>
                  Recursos: {FEATURES
                    .filter((f) => plan.features[f])
                    .map((f) => PLAN_FEATURE_LABELS[f])
                    .join(", ") || "nenhum"}
                </li>
              </ul>
              <button
                type="button"
                className="button button-secondary button-small"
                onClick={() => setEditing(plan)}
              >
                Editar
              </button>
            </article>
          ))}
        </div>
      )}
      {editing && (
        <PlanFormModal
          plan={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); onChanged(); }}
        />
      )}
    </section>
  );
}

function PlanFormModal({
  plan, onClose, onSaved,
}: {
  plan: PlatformPlan | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(plan?.name ?? "");
  const [slug, setSlug] = useState(plan?.slug ?? "");
  const [price, setPrice] = useState(
    plan ? centsToInput(plan.priceCents) : "");
  const [limits, setLimits] = useState<Record<string, string>>({
    tables: plan?.limits.tables?.toString() ?? "",
    users: plan?.limits.users?.toString() ?? "",
    tenantsPerOwner: plan?.limits.tenantsPerOwner?.toString() ?? "",
    cameras: plan?.limits.cameras?.toString() ?? "",
  });
  const [features, setFeatures] = useState<Record<PlanFeature, boolean>>(
    plan?.features ?? {
      delivery: false, cameras: false, estoque: true,
      financeiro: true, qr: true,
    });
  const [graceDays, setGraceDays] = useState(String(plan?.graceDays ?? 7));
  const [active, setActive] = useState(plan?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const priceCents = parsePriceToCents(price);
    if (priceCents === null) {
      setError("Preço inválido (ex.: 99,90).");
      return;
    }
    const parseLimit = (value: string): number | null | undefined => {
      if (value.trim() === "") return null;
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
    };
    const parsedLimits = {
      tables: parseLimit(limits.tables ?? ""),
      users: parseLimit(limits.users ?? ""),
      tenantsPerOwner: parseLimit(limits.tenantsPerOwner ?? ""),
      cameras: parseLimit(limits.cameras ?? ""),
    };
    if (Object.values(parsedLimits).some((v) => v === undefined)) {
      setError("Limites devem ser números inteiros ou vazios (ilimitado).");
      return;
    }
    const grace = Number(graceDays);
    if (!Number.isInteger(grace) || grace < 0 || grace > 60) {
      setError("Graça deve ser um número de dias entre 0 e 60.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const input = {
        name: name.trim(), priceCents,
        limits: parsedLimits as PlatformPlan["limits"],
        features, graceDays: grace, active,
      };
      if (plan) await patchPlatformPlan(plan.id, input);
      else await createPlatformPlan({ ...input, slug: slug.trim() });
      toast("success", plan ? "Plano atualizado." : "Plano criado.");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const limitField = (key: string, label: string) => (
    <label className="field">
      <span>{label}</span>
      <input
        inputMode="numeric"
        value={limits[key] ?? ""}
        onChange={(e) => setLimits({ ...limits, [key]: e.target.value })}
        placeholder="ilimitado"
      />
    </label>
  );

  return (
    <Modal title={plan ? `Editar plano ${plan.name}` : "Novo plano"}
      onClose={onClose}>
      <form onSubmit={submit} className="admin-detail">
        <div className="inline-form">
          <label className="field field-grow">
            <span>Nome</span>
            <input value={name} onChange={(e) => setName(e.target.value)}
              required maxLength={80} />
          </label>
          <label className="field">
            <span>Slug</span>
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              disabled={plan !== null}
              required
              placeholder="ex.: rede"
            />
            {plan && <small>Slug não muda depois de criado.</small>}
          </label>
          <label className="field">
            <span>Preço mensal (R$)</span>
            <input
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              required
              placeholder="99,90"
            />
          </label>
        </div>
        <div className="inline-form">
          {limitField("tables", "Máx. mesas")}
          {limitField("users", "Máx. usuários")}
          {limitField("tenantsPerOwner", "Máx. estabelecimentos/dono")}
          {limitField("cameras", "Máx. câmeras")}
          <label className="field">
            <span>Graça (dias)</span>
            <input
              inputMode="numeric" value={graceDays}
              onChange={(e) => setGraceDays(e.target.value)} required
            />
          </label>
        </div>
        <fieldset className="platform-features">
          <legend>Recursos incluídos</legend>
          {FEATURES.map((feature) => (
            <label key={feature} className="platform-feature">
              <input
                type="checkbox"
                checked={features[feature]}
                onChange={(e) => setFeatures({
                  ...features, [feature]: e.target.checked,
                })}
              />
              {PLAN_FEATURE_LABELS[feature]}
            </label>
          ))}
          <label className="platform-feature">
            <input
              type="checkbox" checked={active}
              onChange={(e) => setActive(e.target.checked)}
            />
            Plano ativo p/ novas assinaturas
          </label>
        </fieldset>
        {error && (
          <div className="alert alert-error" role="alert">{error}</div>
        )}
        <div className="modal-actions">
          <button type="button" className="button button-ghost"
            onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="button button-primary"
            disabled={busy}>
            {busy ? "Salvando…" : plan ? "Salvar plano" : "Criar plano"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AuditTab() {
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<PlatformAuditEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await listPlatformAudit({
        action: action.trim() || undefined, page, pageSize: 50,
      });
      setItems(result.items);
      setTotal(result.total);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [action, page]);
  useEffect(() => { void load(); }, [load]);

  return (
    <section className="card">
      <h2>Auditoria da plataforma</h2>
      <p className="muted">
        Ações do vendedor e da régua automática (ator “régua/webhook”
        quando não foi uma pessoa). Impersonação somente-leitura também
        fica registrada aqui.
      </p>
      <div className="filters admin-filters">
        <label className="field field-grow">
          <span>Filtrar por ação</span>
          <input
            value={action}
            onChange={(e) => { setAction(e.target.value); setPage(1); }}
            placeholder="Ex.: billing.invoice_paid"
            type="search"
          />
        </label>
      </div>
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !items ? (
        <SkeletonList rows={5} label="Carregando auditoria…" />
      ) : items.length === 0 ? (
        <EmptyState
          icon="store" title="Nenhum registro"
          message="Nada com esse filtro ainda."
        />
      ) : (
        <>
          <ul className="item-list">
            {items.map((entry) => (
              <li key={entry.id} className="item-row">
                <div className="item-main">
                  <strong>{entry.action}</strong>
                  <span className="item-meta block">
                    {entry.actorEmail ?? "régua/webhook"}
                    {entry.tenantName ? ` · ${entry.tenantName}` : ""}
                    {" · "}{formatDateTime(entry.createdAt)}
                  </span>
                  <span className="item-meta block platform-audit-details">
                    {JSON.stringify(entry.details)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <div className="pagination">
            <span className="muted">{plural(total, "registro", "registros")} · página {page}</span>
            <div className="page-actions">
              <button
                type="button"
                className="button button-small button-secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Anterior
              </button>
              <button
                type="button"
                className="button button-small button-secondary"
                disabled={page * 50 >= total}
                onClick={() => setPage((p) => p + 1)}
              >
                Próxima
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
