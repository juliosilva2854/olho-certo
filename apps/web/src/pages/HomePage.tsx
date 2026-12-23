// Início (fase 5): dashboard do estabelecimento para dono/gerente
// (Hoje/7/30 dias) e caixa (só Hoje). Garçom e cozinha veem uma home
// simplificada com atalhos — a API responderia 403 ao dashboard deles,
// então a tela nem chama. Atualização ao vivo pelo SSE existente.

import { useCallback, useEffect, useRef, useState } from "react";
import { useSalonAlerts } from "../alerts-context";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  AnimatedNumber,
  ErrorState,
  LiveIndicator,
  SkeletonCards,
  useToast,
} from "../components";
import { Icon, type IconName } from "../icons";
import {
  formatChangePct,
  formatDate,
  formatElapsed,
  formatPrice,
  formatTime,
} from "../lib";
import { alertMessage, useTenantEvents } from "../realtime";
import {
  getCurrentCash,
  getDashboard,
  listAreas,
  listCategories,
  listOccupancy,
  listProducts,
  listTables,
} from "../resources";
import { useAppearance } from "../theme";
import {
  PAYMENT_METHOD_LABELS,
  ROLE_LABELS,
  STATION_LABELS,
  TENANT_PLAN_LABELS,
  canViewDashboard,
  canWrite,
  type DashboardData,
  type DashboardRange,
  type Occupancy,
  type Role,
} from "../types";
import type { Page } from "../App";

const RANGES: { value: DashboardRange; label: string }[] = [
  { value: "hoje", label: "Hoje" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
];

export function HomePage({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { user, activeTenant } = useAuth();
  const { settings } = useAppearance();
  if (!activeTenant) return null;
  const displayName = settings?.displayName ?? activeTenant.name;

  const firstName = user?.name.split(/\s+/)[0] ?? "";
  const header = (
    <header className="page-header">
      <div>
        <h1>Olá, {firstName}</h1>
        <p className="page-subtitle">
          {displayName} · você é {ROLE_LABELS[activeTenant.role].toLowerCase()}{" "}
          aqui
          {activeTenant.plan && (
            <>
              {" "}
              <span className="badge badge-plan">
                Plano {TENANT_PLAN_LABELS[activeTenant.plan]}
                {activeTenant.plan === "trial" && activeTenant.trialEndsAt
                  ? ` até ${formatDate(activeTenant.trialEndsAt)}`
                  : ""}
              </span>
            </>
          )}
        </p>
      </div>
    </header>
  );

  if (!canViewDashboard(activeTenant.role)) {
    return (
      <div className="page">
        {header}
        <Onboarding tenantId={activeTenant.id} role={activeTenant.role} onNavigate={onNavigate} />
        <SimpleHome
          role={activeTenant.role as "waiter" | "kitchen"}
          onNavigate={onNavigate}
        />
      </div>
    );
  }

  return (
    <div className="page">
      {header}
      <Onboarding tenantId={activeTenant.id} role={activeTenant.role} onNavigate={onNavigate} />
      <Dashboard
        tenantId={activeTenant.id}
        role={activeTenant.role as "owner" | "manager" | "cashier"}
        onNavigate={onNavigate}
      />
    </div>
  );
}

/** Garçom/cozinha: atalhos para as telas do trabalho, sem números de venda. */
function SimpleHome({
  role,
  onNavigate,
}: {
  role: "waiter" | "kitchen";
  onNavigate: (page: Page) => void;
}) {
  const { activeCount } = useSalonAlerts();
  const camerasShortcut: { page: Page; title: string; hint: string; icon: IconName } = {
    page: "cameras",
    title: "Câmeras e Alertas",
    hint:
      activeCount > 0
        ? `${activeCount} ${activeCount === 1 ? "alerta ativo" : "alertas ativos"} esperando atenção`
        : "Ocupação das mesas e avisos do salão",
    icon: "camera",
  };
  const shortcuts: { page: Page; title: string; hint: string; icon: IconName }[] =
    role === "kitchen"
      ? [
          { page: "kds", title: "KDS", hint: "Pedidos da cozinha e do bar, por status", icon: "kds" },
          { page: "catalog", title: "Catálogo", hint: "Cardápio e praças (modo leitura)", icon: "catalog" },
          { page: "salon", title: "Salão", hint: "Mapa e status das mesas", icon: "salon" },
          camerasShortcut,
        ]
      : [
          { page: "pdv", title: "PDV", hint: "Mesas, comandas e lançamento de pedidos", icon: "pdv" },
          { page: "salon", title: "Salão", hint: "Mapa e status das mesas", icon: "salon" },
          { page: "kds", title: "KDS", hint: "Acompanhe o que está saindo da cozinha", icon: "kds" },
          camerasShortcut,
          { page: "catalog", title: "Catálogo", hint: "Cardápio e preços (modo leitura)", icon: "catalog" },
        ];
  return (
    <>
      <p className="muted">
        Os números de venda do estabelecimento ficam com dono, gerente e caixa.
        Por aqui, direto ao trabalho:
      </p>
      <div className="summary-grid">
        {shortcuts.map((item) => (
          <button
            key={item.page}
            type="button"
            className="summary-card shortcut-card"
            onClick={() => onNavigate(item.page)}
          >
            <span className="shortcut-icon" aria-hidden="true">
              <Icon name={item.icon} size={24} />
            </span>
            <span className="shortcut-title">{item.title}</span>
            <span className="summary-label">{item.hint}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function Dashboard({
  tenantId,
  role,
  onNavigate,
}: {
  tenantId: string;
  role: "owner" | "manager" | "cashier";
  onNavigate: (page: Page) => void;
}) {
  const toast = useToast();
  const [range, setRange] = useState<DashboardRange>("hoje");
  const [data, setData] = useState<DashboardData | null>(null);
  const [occupancy, setOccupancy] = useState<Occupancy[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const requestSeq = useRef(0);

  const load = useCallback(
    async (silent = false) => {
      const seq = ++requestSeq.current;
      if (!silent) setRefreshing(true);
      try {
        // Ocupação é complementar: se a API de câmeras falhar, o
        // dashboard continua de pé e o card avisa.
        const [next, nextOccupancy] = await Promise.all([
          getDashboard(tenantId, range),
          listOccupancy(tenantId).catch(() => null),
        ]);
        if (seq !== requestSeq.current) return; // resposta velha (troca de range)
        setData(next);
        setOccupancy(nextOccupancy);
        setError(null);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        setError(errorMessage(err));
      } finally {
        if (seq === requestSeq.current) setRefreshing(false);
      }
    },
    [tenantId, range],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Tempo real: qualquer evento do tenant recarrega (debounce no hook);
  // alertas do QR viram toast, como nas outras telas.
  const connected = useTenantEvents(tenantId, {
    onRefresh: () => void load(true),
    onAlert: (event) => toast("info", alertMessage(event)),
  });

  return (
    <>
      <div className="dashboard-toolbar">
        <div className="segmented" role="group" aria-label="Período do dashboard">
          {RANGES.map((item) => {
            const locked = role === "cashier" && item.value !== "hoje";
            return (
              <button
                key={item.value}
                type="button"
                className={range === item.value ? "segmented-active" : undefined}
                disabled={locked}
                title={locked ? "Caixa vê só o movimento de hoje" : undefined}
                aria-pressed={range === item.value}
                onClick={() => setRange(item.value)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <div className="page-actions">
          <LiveIndicator connected={connected} />
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => void load()}
            disabled={refreshing}
          >
            <Icon name="refresh" size={15} />
            {refreshing ? "Atualizando…" : "Atualizar"}
          </button>
        </div>
      </div>
      {role === "cashier" && (
        <p className="muted small-note">
          Você vê o movimento de hoje; períodos maiores ficam com dono e gerente.
        </p>
      )}

      {error && !data ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !data ? (
        <SkeletonCards cards={6} />
      ) : (
        <>
          {error && (
            <div className="alert alert-warning dashboard-stale" role="alert">
              Não consegui atualizar agora ({error}) — mostrando os últimos
              números carregados.{" "}
              <button
                type="button"
                className="link-button"
                onClick={() => void load()}
              >
                Tentar de novo
              </button>
            </div>
          )}
          <DashboardBody data={data} occupancy={occupancy} onNavigate={onNavigate} />
        </>
      )}
    </>
  );
}

function DashboardBody({
  data,
  occupancy,
  onNavigate,
}: {
  data: DashboardData;
  occupancy: Occupancy[] | null;
  onNavigate: (page: Page) => void;
}) {
  const { sales } = data;
  const { activeCount, acknowledgedCount, criticalCount } = useSalonAlerts();
  const tablesWithPeople = new Set(
    (occupancy ?? []).filter((o) => o.people > 0).map((o) => o.tableId),
  ).size;
  const totalPeople = (occupancy ?? []).reduce((sum, o) => sum + o.people, 0);
  // Rótulo pelo range dos dados carregados (não do seletor), para não
  // rotular números velhos durante a troca de período.
  const rangeLabel =
    data.range === "hoje"
      ? "hoje"
      : data.range === "7d"
        ? "nos últimos 7 dias"
        : "nos últimos 30 dias";
  const noSales = sales.totalCents === 0 && sales.ordersClosed === 0;

  return (
    <>
      {noSales && (
        <div className="alert alert-info dashboard-empty-note" role="status">
          Nenhuma venda {rangeLabel} ainda. Quando as comandas fecharem, os
          números aparecem aqui — e atualizam sozinhos.
        </div>
      )}

      <div className="kpi-grid">
        <article className="kpi-card kpi-card-main">
          <span className="kpi-label">
            <Icon name="sparkle" size={16} /> Vendas {rangeLabel}
          </span>
          <strong className="kpi-value">
            <AnimatedNumber value={sales.totalCents} format={(v) => formatPrice(Math.round(v))} />
          </strong>
          <span className="kpi-hint">
            {sales.changePct === null ? (
              <>sem base no período anterior ({formatPrice(sales.previousTotalCents)})</>
            ) : (
              <>
                <span
                  className={
                    sales.changePct > 0
                      ? "kpi-delta kpi-delta-up"
                      : sales.changePct < 0
                        ? "kpi-delta kpi-delta-down"
                        : "kpi-delta"
                  }
                >
                  {sales.changePct > 0 ? (
                    <Icon name="arrow-up" size={13} />
                  ) : sales.changePct < 0 ? (
                    <Icon name="arrow-down" size={13} />
                  ) : null}{" "}
                  {formatChangePct(sales.changePct)}
                </span>{" "}
                vs. período anterior ({formatPrice(sales.previousTotalCents)})
              </>
            )}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">
            <Icon name="receipt" size={16} /> Comandas fechadas
          </span>
          <strong className="kpi-value">
            <AnimatedNumber value={sales.ordersClosed} format={(v) => String(Math.round(v))} />
          </strong>
          <span className="kpi-hint">período anterior: {sales.previousOrdersClosed}</span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">
            <Icon name="card" size={16} /> Ticket médio
          </span>
          <strong className="kpi-value">
            <AnimatedNumber value={sales.avgTicketCents} format={(v) => formatPrice(Math.round(v))} />
          </strong>
          <span className="kpi-hint">por comanda fechada</span>
        </article>

        <button
          type="button"
          className="kpi-card kpi-card-button"
          onClick={() => onNavigate("pdv")}
        >
          <span className="kpi-label">
            <Icon name="pdv" size={16} /> Comandas abertas agora
          </span>
          <strong className="kpi-value">
            <AnimatedNumber value={data.openOrders.count} format={(v) => String(Math.round(v))} />
          </strong>
          <span className="kpi-hint">
            {formatPrice(data.openOrders.totalCents)} em aberto · abrir o PDV
          </span>
        </button>

        <button
          type="button"
          className="kpi-card kpi-card-button"
          onClick={() => onNavigate("salon")}
        >
          <span className="kpi-label">
            <Icon name="salon" size={16} /> Mesas ocupadas
          </span>
          <strong className="kpi-value">
            <AnimatedNumber value={data.tables.occupied} format={(v) => String(Math.round(v))} />
            <span className="kpi-value-total">/{data.tables.total}</span>
          </strong>
          <span className="kpi-hint">
            {data.tables.total === 0
              ? "nenhuma mesa cadastrada"
              : `${data.tables.total - data.tables.occupied} livres · ver o salão`}
          </span>
        </button>

        <button
          type="button"
          className={`kpi-card kpi-card-button${criticalCount > 0 ? " kpi-card-alert-critical" : activeCount > 0 ? " kpi-card-alert" : ""}`}
          onClick={() => onNavigate("cameras")}
          aria-label={`Câmeras e Alertas: ${activeCount} ${activeCount === 1 ? "alerta ativo" : "alertas ativos"}${occupancy ? `, ocupação ${tablesWithPeople} de ${data.tables.total} mesas com gente` : ""}`}
        >
          <span className="kpi-label">
            <Icon name="camera" size={16} /> Alertas ativos
          </span>
          <strong className="kpi-value">
            <AnimatedNumber value={activeCount} format={(v) => String(Math.round(v))} />
          </strong>
          <span className="kpi-hint">
            {criticalCount > 0
              ? `${criticalCount} crítico${criticalCount === 1 ? "" : "s"} · `
              : acknowledgedCount > 0
                ? `${acknowledgedCount} reconhecido${acknowledgedCount === 1 ? "" : "s"} · `
                : ""}
            {occupancy
              ? `ocupação: ${tablesWithPeople}/${data.tables.total} mesas com gente (${totalPeople} ${totalPeople === 1 ? "pessoa" : "pessoas"})`
              : "ocupação indisponível agora"}
            {" · abrir Câmeras e Alertas"}
          </span>
        </button>

        <button
          type="button"
          className="kpi-card kpi-card-button"
          onClick={() => onNavigate("cash")}
        >
          <span className="kpi-label">
            <Icon name="cash" size={16} /> Caixa
          </span>
          <strong className="kpi-value kpi-value-text">
            {data.cash.open ? "Aberto" : "Fechado"}
          </strong>
          <span className="kpi-hint">
            {data.cash.open
              ? `esperado ${formatPrice(data.cash.expectedCents ?? 0)}${
                  data.cash.openedAt ? ` · desde ${formatTime(data.cash.openedAt)}` : ""
                }`
              : "abrir o turno na tela de Caixa"}
          </span>
        </button>
      </div>

      <section className="card">
        <div className="card-head-row">
          <h2>Vendas {data.range === "hoje" ? "por hora" : "por dia"}</h2>
          <span className="muted small-note">
            {periodLabel(data)} · {data.tz}
          </span>
        </div>
        <SalesChart data={data} />
      </section>

      <div className="dashboard-columns">
        <section className="card">
          <h2>Mais vendidos</h2>
          {data.topProducts.length === 0 ? (
            <p className="muted">Nada vendido no período ainda.</p>
          ) : (
            <ol className="rank-list">
              {data.topProducts.slice(0, 5).map((product, index) => {
                const max = data.topProducts[0]?.revenueCents || 1;
                return (
                  <li key={product.productId || index} className="rank-row">
                    <span className="rank-position">{index + 1}</span>
                    <div className="rank-main">
                      <div className="rank-head">
                        <strong>{product.name}</strong>
                        <span className="price">{formatPrice(product.revenueCents)}</span>
                      </div>
                      <div className="rank-bar" aria-hidden="true">
                        <span
                          style={{
                            width: `${Math.max(2, (product.revenueCents / max) * 100)}%`,
                          }}
                        />
                      </div>
                      <span className="item-meta">
                        {product.quantity}{" "}
                        {product.quantity === 1 ? "unidade" : "unidades"}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <section className="card">
          <h2>Por forma de pagamento</h2>
          {data.paymentsByMethod.length === 0 ? (
            <p className="muted">Nenhum pagamento no período ainda.</p>
          ) : (
            <ul className="rank-list">
              {data.paymentsByMethod.map((payment) => {
                const total =
                  data.paymentsByMethod.reduce((sum, p) => sum + p.totalCents, 0) || 1;
                const share = Math.round((payment.totalCents / total) * 100);
                return (
                  <li key={payment.method} className="rank-row">
                    <div className="rank-main">
                      <div className="rank-head">
                        <strong>
                          {PAYMENT_METHOD_LABELS[payment.method] ?? payment.method}
                        </strong>
                        <span className="price">{formatPrice(payment.totalCents)}</span>
                      </div>
                      <div className="rank-bar rank-bar-payment" aria-hidden="true">
                        <span style={{ width: `${Math.max(2, share)}%` }} />
                      </div>
                      <span className="item-meta">
                        {share}% · {payment.count}{" "}
                        {payment.count === 1 ? "pagamento" : "pagamentos"}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="card">
        <div className="card-head-row">
          <h2>Cozinha e bar agora</h2>
          <span className="muted small-note">
            tempo médio de preparo:{" "}
            <strong>
              {data.kitchen.avgPrepSeconds && data.kitchen.avgPrepSeconds > 0
                ? formatElapsed(data.kitchen.avgPrepSeconds)
                : "—"}
            </strong>
          </span>
        </div>
        {data.kitchen.itemsByStation.length === 0 ? (
          <p className="muted">Nenhum item nas praças no momento.</p>
        ) : (
          <div className="station-grid">
            {data.kitchen.itemsByStation.map((row) => (
              <article key={row.station} className="station-card">
                <h3>{STATION_LABELS[row.station] ?? row.station}</h3>
                <ul className="station-counts">
                  <li>
                    <span className="badge badge-item-pending">Pendente</span>
                    <strong>{row.pending}</strong>
                  </li>
                  <li>
                    <span className="badge badge-item-preparing">Preparando</span>
                    <strong>{row.preparing}</strong>
                  </li>
                  <li>
                    <span className="badge badge-item-ready">Pronto</span>
                    <strong>{row.ready}</strong>
                  </li>
                  <li>
                    <span className="badge badge-item-delivered">Entregue</span>
                    <strong>{row.delivered}</strong>
                  </li>
                </ul>
              </article>
            ))}
          </div>
        )}
        <button
          type="button"
          className="link-button station-kds-link"
          onClick={() => onNavigate("kds")}
        >
          Abrir o KDS
        </button>
      </section>
    </>
  );
}

function periodLabel(data: DashboardData): string {
  const from = data.period.from;
  const to = data.period.to;
  if (!from) return "";
  if (data.range === "hoje" || !to) return formatDate(from);
  return `${formatDate(from)} a ${formatDate(to)}`;
}

/**
 * Rótulo curto de um bucket da série. Aceita ISO com hora, data pura
 * ("2026-12-22") e rótulo pronto ("14:00"). Com ISO, formata no fuso
 * que a API declarou (tz), para a hora não deslocar no navegador.
 */
function bucketLabel(bucket: string, range: DashboardRange, tz: string): string {
  const hourOnly = bucket.match(/^(\d{1,2})(?::00)?$/);
  if (hourOnly) return `${hourOnly[1]}h`;
  const timeOnly = bucket.match(/^(\d{1,2}):(\d{2})/);
  if (timeOnly && !bucket.includes("-")) return `${timeOnly[1]}h`;

  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(bucket);
  const date = new Date(isDateOnly ? `${bucket}T12:00:00` : bucket);
  if (Number.isNaN(date.getTime())) return bucket;
  try {
    if (range === "hoje") {
      const hour = new Intl.DateTimeFormat("pt-BR", {
        hour: "numeric",
        hour12: false,
        timeZone: isDateOnly ? undefined : tz,
      }).format(date);
      return `${hour.replace(/\D/g, "")}h`;
    }
    return new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      timeZone: isDateOnly ? undefined : tz,
    }).format(date);
  } catch {
    // tz desconhecido para o navegador: cai para o fuso local.
    return range === "hoje"
      ? `${date.getHours()}h`
      : date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  }
}

/** Gráfico de barras em CSS puro, com eixo (máx/0), tooltip e rótulos. */
function SalesChart({ data }: { data: DashboardData }) {
  const series = data.salesSeries;
  if (series.length === 0) {
    return (
      <div className="chart-empty" role="img" aria-label="Sem vendas no período">
        <div className="chart-baseline" />
        <p className="muted">
          Sem vendas no período — o gráfico aparece com a primeira comanda fechada.
        </p>
      </div>
    );
  }

  const max = Math.max(...series.map((point) => point.totalCents), 0);
  // Rótulos do eixo X: todos em 7d; espaçados em 24h/30d para não embolar.
  const labelStep = series.length > 14 ? Math.ceil(series.length / 8) : 1;

  return (
    <div
      className="chart"
      role="img"
      aria-label={`Gráfico de vendas ${data.range === "hoje" ? "por hora" : "por dia"}, máximo de ${formatPrice(max)}`}
    >
      <div className="chart-axis" aria-hidden="true">
        <span>{formatPrice(max)}</span>
        <span>R$ 0</span>
      </div>
      <div className="chart-plot">
        <div className="chart-bars">
          {series.map((point, index) => {
            const label = bucketLabel(point.bucket, data.range, data.tz);
            const heightPct = max > 0 ? (point.totalCents / max) * 100 : 0;
            return (
              <div
                key={`${point.bucket}-${index}`}
                className="chart-column"
                title={`${label} · ${formatPrice(point.totalCents)} · ${point.orders} ${
                  point.orders === 1 ? "comanda" : "comandas"
                }`}
              >
                <div
                  className={`chart-bar${point.totalCents === 0 ? " chart-bar-zero" : ""}`}
                  style={{
                    height: `${Math.max(heightPct, point.totalCents > 0 ? 3 : 0)}%`,
                    animationDelay: `${Math.min(index * 35, 700)}ms`,
                  }}
                />
              </div>
            );
          })}
        </div>
        <div className="chart-labels" aria-hidden="true">
          {series.map((point, index) => (
            <span key={`${point.bucket}-label-${index}`} className="chart-label">
              {index % labelStep === 0
                ? bucketLabel(point.bucket, data.range, data.tz)
                : ""}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Onboarding acolhedor (fase 6): tenant ainda sem catálogo/mesas vê um
 * checklist guiado no Início. Só dono/gerente (quem cadastra); some
 * quando a montagem termina ou ao dispensar (localStorage por tenant).
 * Abrir o caixa é o passo final, mas caixa fechado sozinho (rotina do
 * dia a dia) não traz o checklist de volta.
 */
function Onboarding({
  tenantId,
  role,
  onNavigate,
}: {
  tenantId: string;
  role: Role;
  onNavigate: (page: Page) => void;
}) {
  const dismissKey = `olho-certo.onboarding.dismissed.${tenantId}`;
  const [dismissed, setDismissed] = useState(
    () => localStorage.getItem(dismissKey) === "1",
  );
  const [steps, setSteps] = useState<boolean[] | null>(null);

  useEffect(() => {
    if (!canWrite(role) || dismissed) return;
    let cancelled = false;
    Promise.all([
      listCategories(tenantId),
      listProducts(tenantId),
      listAreas(tenantId),
      listTables(tenantId),
      getCurrentCash(tenantId).catch(() => null),
    ])
      .then(([categories, products, areas, tables, cash]) => {
        if (cancelled) return;
        setSteps([
          categories.length > 0,
          products.length > 0,
          areas.length > 0,
          tables.length > 0,
          cash?.session != null,
        ]);
      })
      .catch(() => {
        // Sem os dados, o Início segue normal (sem checklist quebrado).
        if (!cancelled) setSteps(null);
      });
    return () => {
      cancelled = true;
    };
  }, [tenantId, role, dismissed]);

  if (!canWrite(role) || dismissed || !steps) return null;
  const setupDone = steps.slice(0, 4).every(Boolean);
  if (setupDone) return null;

  const definitions: {
    title: string;
    hint: string;
    page: Page;
    cta: string;
  }[] = [
    {
      title: "Criar uma categoria",
      hint: "Lanches, Bebidas, Sobremesas… o cardápio começa aqui.",
      page: "catalog",
      cta: "Ir ao Catálogo",
    },
    {
      title: "Cadastrar um produto",
      hint: "Nome, preço e praça de preparo (cozinha, bar…).",
      page: "catalog",
      cta: "Ir ao Catálogo",
    },
    {
      title: "Criar uma área",
      hint: "Salão principal, Varanda, Balcão — os setores da casa.",
      page: "salon",
      cta: "Ir ao Salão",
    },
    {
      title: "Adicionar as mesas",
      hint: "Monte o mapa arrastando cada mesa para o lugar dela.",
      page: "salon",
      cta: "Ir ao Salão",
    },
    {
      title: "Abrir o caixa",
      hint: "Informe o fundo inicial e comece a vender.",
      page: "cash",
      cta: "Ir ao Caixa",
    },
  ];
  const doneCount = steps.filter(Boolean).length;
  const nextIndex = steps.findIndex((done) => !done);

  function dismiss() {
    localStorage.setItem(dismissKey, "1");
    setDismissed(true);
  }

  return (
    <section className="onboarding" aria-label="Primeiros passos">
      <div className="onboarding-head">
        <div>
          <h2>
            <Icon name="sparkle" size={22} /> Vamos deixar a casa pronta?
          </h2>
          <p className="muted">
            {doneCount} de {definitions.length} passos — em poucos minutos o
            salão está vendendo.
          </p>
        </div>
        <button type="button" className="button button-ghost button-small" onClick={dismiss}>
          Dispensar
        </button>
      </div>
      <div
        className="onboarding-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={definitions.length}
        aria-valuenow={doneCount}
        aria-label="Progresso da montagem"
      >
        <span style={{ width: `${(doneCount / definitions.length) * 100}%` }} />
      </div>
      <ol className="onboarding-steps">
        {definitions.map((step, index) => {
          const done = steps[index];
          const isNext = index === nextIndex;
          return (
            <li
              key={step.title}
              className={`onboarding-step${done ? " onboarding-step-done" : ""}${isNext ? " onboarding-step-next" : ""}`}
            >
              <span className="onboarding-step-head">
                <span className="onboarding-step-mark" aria-hidden="true">
                  {done ? <Icon name="check" size={15} /> : index + 1}
                </span>
                {step.title}
              </span>
              <p>{done ? "Pronto!" : step.hint}</p>
              {!done && (
                <button
                  type="button"
                  className={`button button-small ${isNext ? "button-primary" : "button-secondary"}`}
                  onClick={() => onNavigate(step.page)}
                >
                  {step.cta} <Icon name="arrow-right" size={15} />
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
