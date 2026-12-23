// Admin da plataforma (fase 5): só para user.platformRole === "admin"
// (o item de menu nem aparece para os demais; a API responde 404).
// Overview, estabelecimentos com busca/filtros/paginação e detalhe com
// suspender/reativar e troca de plano/trial.

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  AnimatedNumber,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Modal,
  SkeletonCards,
  SkeletonList,
  useToast,
} from "../components";
import { Icon } from "../icons";
import { formatDate, formatDateTime, formatPrice } from "../lib";
import {
  getAdminOverview,
  getAdminTenant,
  listAdminTenants,
  patchAdminTenant,
} from "../resources";
import {
  ROLE_LABELS,
  TENANT_PLAN_LABELS,
  TENANT_STATUS_LABELS,
  type AdminOverview,
  type AdminTenant,
  type AdminTenantDetail,
  type AdminTenantPage,
  type TenantPlan,
  type TenantStatus,
} from "../types";

const PAGE_SIZE = 20;
const PLANS: TenantPlan[] = ["trial", "basico", "pro"];

export function AdminPage() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState<TenantStatus | "">("");
  const [plan, setPlan] = useState<TenantPlan | "">("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<AdminTenantPage | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const listSeq = useRef(0);

  // Busca com debounce: digitar não vira uma requisição por tecla.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadOverview = useCallback(async () => {
    setOverviewError(null);
    try {
      setOverview(await getAdminOverview());
    } catch (err) {
      setOverviewError(errorMessage(err));
    }
  }, []);

  const loadList = useCallback(async () => {
    const seq = ++listSeq.current;
    setListLoading(true);
    setListError(null);
    try {
      const next = await listAdminTenants({
        search: debouncedSearch,
        status,
        plan,
        page,
        pageSize: PAGE_SIZE,
      });
      if (seq !== listSeq.current) return;
      setResult(next);
    } catch (err) {
      if (seq !== listSeq.current) return;
      setListError(errorMessage(err));
    } finally {
      if (seq === listSeq.current) setListLoading(false);
    }
  }, [debouncedSearch, status, plan, page]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const totalPages = result
    ? Math.max(1, Math.ceil(result.total / result.pageSize))
    : 1;

  return (
    <div className="page admin-page">
      <header className="page-header">
        <div>
          <h1>
            Admin <span className="badge badge-platform">Plataforma</span>
          </h1>
          <p className="page-subtitle">
            Todos os estabelecimentos do Olho Certo — planos, suspensão e uso.
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => {
              void loadOverview();
              void loadList();
            }}
          >
            <Icon name="refresh" size={15} /> Atualizar
          </button>
        </div>
      </header>

      {overviewError && !overview ? (
        <ErrorState message={overviewError} onRetry={() => void loadOverview()} />
      ) : !overview ? (
        <SkeletonCards cards={5} />
      ) : (
        <div className="kpi-grid admin-kpis">
          <article className="kpi-card kpi-card-main">
            <span className="kpi-label">Estabelecimentos</span>
            <strong className="kpi-value">
              <AnimatedNumber value={overview.tenants.total} format={(v) => String(Math.round(v))} />
            </strong>
            <span className="kpi-hint">
              {overview.tenants.active} ativos · {overview.tenants.suspended}{" "}
              suspensos
            </span>
          </article>
          <article className="kpi-card">
            <span className="kpi-label">Por plano</span>
            <strong className="kpi-value kpi-value-text">
              {PLANS.map((p) => overview.tenants.byPlan[p]).join(" · ")}
            </strong>
            <span className="kpi-hint">trial · básico · pro</span>
          </article>
          <article className="kpi-card">
            <span className="kpi-label">Usuários</span>
            <strong className="kpi-value">
              <AnimatedNumber value={overview.users.total} format={(v) => String(Math.round(v))} />
            </strong>
            <span className="kpi-hint">contas na plataforma</span>
          </article>
          <article className="kpi-card">
            <span className="kpi-label">Comandas hoje</span>
            <strong className="kpi-value">
              <AnimatedNumber value={overview.orders.today} format={(v) => String(Math.round(v))} />
            </strong>
            <span className="kpi-hint">
              {overview.orders.last30d} nos últimos 30 dias
            </span>
          </article>
          <article className="kpi-card">
            <span className="kpi-label">Volume hoje</span>
            <strong className="kpi-value">
              <AnimatedNumber
                value={overview.volumeCents.today}
                format={(v) => formatPrice(Math.round(v))}
              />
            </strong>
            <span className="kpi-hint">
              {formatPrice(overview.volumeCents.last30d)} nos últimos 30 dias
            </span>
          </article>
        </div>
      )}

      <section className="card">
        <h2>Estabelecimentos</h2>
        <div className="filters admin-filters">
          <label className="field field-grow">
            <span>Buscar</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nome do estabelecimento ou do dono…"
              type="search"
            />
          </label>
          <label className="field">
            <span>Status</span>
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
              onChange={(e) => {
                setPlan(e.target.value as TenantPlan | "");
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              {PLANS.map((p) => (
                <option key={p} value={p}>
                  {TENANT_PLAN_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {listError ? (
          <ErrorState message={listError} onRetry={() => void loadList()} />
        ) : !result ? (
          <SkeletonList rows={5} label="Carregando estabelecimentos…" />
        ) : result.items.length === 0 ? (
          <EmptyState
            icon="store"
            title="Nenhum estabelecimento"
            message="Nada encontrado com esses filtros. Limpe a busca ou troque status/plano."
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Estabelecimento</th>
                    <th>Status</th>
                    <th>Plano</th>
                    <th className="num">Equipe</th>
                    <th className="num">Mesas</th>
                    <th className="num">Vendas 30d</th>
                    <th>Última atividade</th>
                    <th>
                      <span className="sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((tenant) => (
                    <tr
                      key={tenant.id}
                      className="data-row-clickable"
                      onClick={() => setSelectedId(tenant.id)}
                    >
                      <td>
                        <strong>{tenant.name}</strong>
                        <span className="item-meta block">
                          {tenant.owner
                            ? `${tenant.owner.name} · ${tenant.owner.email}`
                            : "sem dono"}
                        </span>
                      </td>
                      <td>
                        <StatusBadge status={tenant.status} />
                      </td>
                      <td>
                        <span className="badge badge-plan">
                          {TENANT_PLAN_LABELS[tenant.plan]}
                        </span>
                        {tenant.plan === "trial" && tenant.trialEndsAt && (
                          <span className="item-meta block">
                            até {formatDate(tenant.trialEndsAt)}
                          </span>
                        )}
                      </td>
                      <td className="num">{tenant.membersCount}</td>
                      <td className="num">{tenant.tablesCount}</td>
                      <td className="num">{formatPrice(tenant.sales30dCents)}</td>
                      <td>{formatDateTime(tenant.lastActivityAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="button button-small button-secondary"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(tenant.id);
                          }}
                        >
                          Detalhes
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="pagination">
              <span className="muted">
                {result.total}{" "}
                {result.total === 1 ? "estabelecimento" : "estabelecimentos"} ·
                página {result.page} de {totalPages}
                {listLoading ? " · atualizando…" : ""}
              </span>
              <div className="page-actions">
                <button
                  type="button"
                  className="button button-small button-secondary"
                  disabled={page <= 1 || listLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Anterior
                </button>
                <button
                  type="button"
                  className="button button-small button-secondary"
                  disabled={page >= totalPages || listLoading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Próxima
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {selectedId && (
        <TenantDetailModal
          tenantId={selectedId}
          onClose={() => setSelectedId(null)}
          onChanged={() => {
            void loadOverview();
            void loadList();
          }}
        />
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: TenantStatus }) {
  return (
    <span
      className={`badge ${status === "suspended" ? "badge-suspended" : "badge-on"}`}
    >
      {TENANT_STATUS_LABELS[status]}
    </span>
  );
}

function TenantDetailModal({
  tenantId,
  onClose,
  onChanged,
}: {
  tenantId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const { activeTenant, refreshSession } = useAuth();
  const [detail, setDetail] = useState<AdminTenantDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<TenantPlan>("trial");
  const [trialDate, setTrialDate] = useState("");
  const [savingPlan, setSavingPlan] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const next = await getAdminTenant(tenantId);
      setDetail(next);
      setPlan(next.plan);
      setTrialDate(next.trialEndsAt ? next.trialEndsAt.slice(0, 10) : "");
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Depois de mexer no tenant em que estou, o shell reflete na hora. */
  async function syncShellIfMine(changed: AdminTenant) {
    if (activeTenant?.id === changed.id) {
      await refreshSession().catch(() => undefined);
    }
  }

  async function applyPatch(
    patch: Parameters<typeof patchAdminTenant>[1],
    successMessage: string,
  ): Promise<boolean> {
    try {
      const changed = await patchAdminTenant(tenantId, patch);
      toast("success", successMessage);
      setDetail((current) => (current ? { ...current, ...changed } : current));
      setPlan(changed.plan);
      setTrialDate(changed.trialEndsAt ? changed.trialEndsAt.slice(0, 10) : "");
      onChanged();
      await syncShellIfMine(changed);
      return true;
    } catch (err) {
      throw err;
    }
  }

  async function handleStatus(nextStatus: TenantStatus) {
    if (!detail) return;
    setStatusBusy(true);
    setStatusError(null);
    try {
      await applyPatch(
        { status: nextStatus },
        nextStatus === "suspended"
          ? `“${detail.name}” suspenso. A equipe vê o aviso ao entrar.`
          : `“${detail.name}” reativado.`,
      );
      setConfirmSuspend(false);
    } catch (err) {
      setStatusError(errorMessage(err));
    } finally {
      setStatusBusy(false);
    }
  }

  async function handlePlanSubmit(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setSavingPlan(true);
    setPlanError(null);
    try {
      await applyPatch(
        {
          plan,
          // Data vazia limpa o fim do trial; preenchida vale até o fim do dia.
          trialEndsAt: trialDate
            ? new Date(`${trialDate}T23:59:59`).toISOString()
            : null,
        },
        `Plano de “${detail.name}” atualizado para ${TENANT_PLAN_LABELS[plan]}.`,
      );
    } catch (err) {
      setPlanError(errorMessage(err));
    } finally {
      setSavingPlan(false);
    }
  }

  return (
    <Modal
      title={detail ? detail.name : "Estabelecimento"}
      onClose={onClose}
      wide
    >
      {error && !detail ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !detail ? (
        <SkeletonList rows={3} label="Carregando o estabelecimento…" />
      ) : (
        <div className="admin-detail">
          <div className="badge-row">
            <span className="badge badge-platform">Plataforma</span>
            <StatusBadge status={detail.status} />
            <span className="badge badge-plan">
              Plano {TENANT_PLAN_LABELS[detail.plan]}
              {detail.plan === "trial" && detail.trialEndsAt
                ? ` até ${formatDate(detail.trialEndsAt)}`
                : ""}
            </span>
          </div>

          <dl className="detail-grid">
            <div>
              <dt>Dono</dt>
              <dd>
                {detail.owner
                  ? `${detail.owner.name} · ${detail.owner.email}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Criado em</dt>
              <dd>{formatDate(detail.createdAt)}</dd>
            </div>
            <div>
              <dt>Equipe / mesas</dt>
              <dd>
                {detail.membersCount} pessoas · {detail.tablesCount} mesas
              </dd>
            </div>
            <div>
              <dt>Vendas (30 dias)</dt>
              <dd>{formatPrice(detail.sales30dCents)}</dd>
            </div>
            <div>
              <dt>Última atividade</dt>
              <dd>{formatDateTime(detail.lastActivityAt)}</dd>
            </div>
          </dl>

          <section>
            <h3>Equipe ({detail.members.length})</h3>
            {detail.members.length === 0 ? (
              <p className="muted">Nenhum membro.</p>
            ) : (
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
            )}
          </section>

          <section className="admin-actions">
            <h3>Plano e trial</h3>
            <form onSubmit={handlePlanSubmit} className="inline-form">
              <label className="field">
                <span>Plano</span>
                <select
                  value={plan}
                  onChange={(e) => setPlan(e.target.value as TenantPlan)}
                >
                  {PLANS.map((p) => (
                    <option key={p} value={p}>
                      {TENANT_PLAN_LABELS[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Fim do trial</span>
                <input
                  type="date"
                  value={trialDate}
                  onChange={(e) => setTrialDate(e.target.value)}
                />
                <small>Deixe vazio para limpar a data.</small>
              </label>
              <button
                type="submit"
                className="button button-primary"
                disabled={savingPlan}
              >
                {savingPlan ? "Salvando…" : "Salvar plano"}
              </button>
            </form>
            {planError && (
              <div className="alert alert-error" role="alert">
                {planError}
              </div>
            )}
          </section>

          <section className="admin-actions">
            <h3>Acesso</h3>
            {detail.status === "active" ? (
              <>
                <p className="muted">
                  Suspender bloqueia o estabelecimento na hora: a equipe entra e
                  vê o aviso de suspenso, sem acesso às telas.
                </p>
                <button
                  type="button"
                  className="button button-danger"
                  disabled={statusBusy}
                  onClick={() => setConfirmSuspend(true)}
                >
                  Suspender estabelecimento
                </button>
              </>
            ) : (
              <>
                <p className="muted">
                  Este estabelecimento está suspenso. Reativar devolve o acesso
                  da equipe imediatamente.
                </p>
                <button
                  type="button"
                  className="button button-primary"
                  disabled={statusBusy}
                  onClick={() => void handleStatus("active")}
                >
                  {statusBusy ? "Reativando…" : "Reativar estabelecimento"}
                </button>
              </>
            )}
            {statusError && !confirmSuspend && (
              <div className="alert alert-error" role="alert">
                {statusError}
              </div>
            )}
          </section>

          <div className="modal-actions">
            <button type="button" className="button button-ghost" onClick={onClose}>
              Fechar
            </button>
          </div>

          {confirmSuspend && (
            <ConfirmDialog
              title="Suspender estabelecimento"
              message={`Suspender “${detail.name}”? A equipe perde o acesso às telas na hora e vê o aviso para falar com o suporte. Dá para reativar depois.`}
              confirmLabel="Suspender"
              busyLabel="Suspendendo…"
              busy={statusBusy}
              error={statusError}
              onConfirm={() => void handleStatus("suspended")}
              onClose={() => setConfirmSuspend(false)}
            />
          )}
        </div>
      )}
    </Modal>
  );
}
