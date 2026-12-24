// PDV: mapa/lista de mesas com status, total e tempo da comanda aberta,
// comandas de balcão/retirada/delivery e abertura de novas comandas.
// Atualiza sozinho via SSE (polling de 15s se o SSE cair).

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { alertSeverityIcon, useSalonAlerts } from "../alerts-context";
import { ApiError, errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  EmptyState,
  ErrorState,
  LiveIndicator,
  Modal,
  SkeletonList,
  useNow,
  useToast,
} from "../components";
import { Icon } from "../icons";
import { useOffline } from "../offline/offline-context";
import { isOffline } from "../offline/sync";
import {
  elapsedSecondsSince, formatElapsed, formatPrice, plural,
} from "../lib";
import { alertMessage, useTenantEvents } from "../realtime";
import {
  closeTableSession, createOrder, listAreas, listOpenOrders, listTables,
} from "../resources";
import {
  ALERT_SEVERITY_WEIGHT,
  ALERT_TYPE_LABELS,
  ORDER_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  STATUS_LABELS,
  STATUS_ORDER,
  canCloseOrder,
  orderTitle,
  type Area,
  type DiningTable,
  type OrderSummary,
  type OrderType,
  type PaymentMethod,
  type SalonAlert,
  type TableStatus,
} from "../types";
import type { Page } from "../App";
import { OrderModal } from "./OrderModal";

type CounterOrderType = Exclude<OrderType, "table">;

export function PdvPage({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const offlineState = useOffline();
  const offline = isOffline(offlineState);
  const { alertsByTable } = useSalonAlerts();
  const now = useNow(5000);
  const tenantId = activeTenant?.id;
  const canOperate = activeTenant?.role !== "kitchen";
  const canCloseSession = canCloseOrder(activeTenant?.role);

  const [areas, setAreas] = useState<Area[] | null>(null);
  const [tables, setTables] = useState<DiningTable[] | null>(null);
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // No celular a lista é operável de uma mão; o mapa fica p/ telas
  // maiores (dá para trocar no segmentado).
  const [view, setView] = useState<"map" | "list">(() =>
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 900px)").matches
      ? "list" : "map");
  const [areaFilter, setAreaFilter] = useState<string>("all");
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [creatingType, setCreatingType] = useState<CounterOrderType | null>(null);
  const [confirmTable, setConfirmTable] = useState<DiningTable | null>(null);
  const [busyTableId, setBusyTableId] = useState<string | null>(null);
  const [closingTable, setClosingTable] = useState<DiningTable | null>(null);
  const [closeMethod, setCloseMethod] = useState<PaymentMethod>("pix");
  const [closingBusy, setClosingBusy] = useState(false);

  const load = useCallback(async () => {
    if (!tenantId) return;
    try {
      const [loadedAreas, loadedTables, loadedOrders] = await Promise.all([
        listAreas(tenantId),
        listTables(tenantId),
        listOpenOrders(tenantId),
      ]);
      setAreas(loadedAreas);
      setTables(loadedTables);
      setOrders(loadedOrders);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onSynced = () => {
      void load();
      setRefreshKey((k) => k + 1);
    };
    window.addEventListener("olho-certo:offline-synced", onSynced);
    return () =>
      window.removeEventListener("olho-certo:offline-synced", onSynced);
  }, [load]);

  const connected = useTenantEvents(tenantId, {
    onRefresh: () => {
      void load();
      setRefreshKey((k) => k + 1);
    },
    onAlert: (event) => toast("info", alertMessage(event)),
  });

  // Sessão da mesa (0011): raiz (coletiva) + comandas individuais.
  const ordersByTable = useMemo(() => {
    const map = new Map<string, OrderSummary[]>();
    for (const order of orders ?? []) {
      if (!order.tableId) continue;
      const list = map.get(order.tableId) ?? [];
      list.push(order);
      map.set(order.tableId, list);
    }
    return map;
  }, [orders]);
  const orderByTable = useMemo(() => {
    const map = new Map<string, OrderSummary>();
    for (const [tableId, list] of ordersByTable) {
      const root = list.find((o) => !o.parentOrderId) ?? list[0];
      if (root) map.set(tableId, root);
    }
    return map;
  }, [ordersByTable]);
  const tableTotal = (tableId: string) =>
    (ordersByTable.get(tableId) ?? [])
      .reduce((sum, o) => sum + o.totalCents, 0);
  const tableChildren = (tableId: string) =>
    (ordersByTable.get(tableId) ?? []).filter((o) => o.parentOrderId);
  const sessionGroups = useMemo(() => {
    if (!tables) return [];
    return tables
      .filter((t) => t.active && tableChildren(t.id).length > 0)
      .map((table) => ({
        table,
        root: orderByTable.get(table.id) ?? null,
        children: tableChildren(table.id),
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tables, ordersByTable, orderByTable]);

  const counterOrders = useMemo(
    () => (orders ?? []).filter((o) => o.type !== "table"),
    [orders],
  );

  const visibleTables = useMemo(() => {
    if (!tables) return [];
    const active = tables.filter((t) => t.active);
    return areaFilter === "all" ? active : active.filter((t) => t.areaId === areaFilter);
  }, [tables, areaFilter]);

  /** Status exibido: conta pedida manda; comanda aberta = ocupada/esperando. */
  function displayStatus(table: DiningTable): TableStatus {
    const order = orderByTable.get(table.id);
    if ((ordersByTable.get(table.id) ?? [])
      .some((o) => o.billRequestedAt)) return "bill_requested";
    if (order) {
      return table.status === "waiting_service" || table.status === "waiting_order"
        ? table.status
        : "occupied";
    }
    return table.status;
  }

  /** Alerta mais grave em aberto na mesa (ícone/pulso no mapa e na lista). */
  function topAlert(tableId: string): SalonAlert | null {
    const list = alertsByTable.get(tableId);
    if (!list || list.length === 0) return null;
    return [...list].sort(
      (a, b) =>
        ALERT_SEVERITY_WEIGHT[b.severity] - ALERT_SEVERITY_WEIGHT[a.severity],
    )[0] ?? null;
  }

  function alertTitle(table: DiningTable): string {
    const list = alertsByTable.get(table.id) ?? [];
    if (list.length === 0) return "";
    const names = list.map((a) => ALERT_TYPE_LABELS[a.type]).join(", ");
    return ` · ${list.length} ${list.length === 1 ? "alerta" : "alertas"}: ${names}`;
  }

  const stats = useMemo(() => {
    const all = (tables ?? []).filter((t) => t.active);
    return {
      free: all.filter((t) => !orderByTable.has(t.id) && t.status === "free").length,
      occupied: orderByTable.size,
      bill: new Set((orders ?? []).filter((o) => o.billRequestedAt)
        .map((o) => o.tableId ?? o.id)).size,
      openTotal: (orders ?? []).reduce((sum, o) => sum + o.totalCents, 0),
    };
  }, [tables, orders, orderByTable]);

  async function openTableOrder(table: DiningTable) {
    if (!tenantId) return;
    const existing = orderByTable.get(table.id);
    if (existing) {
      setOpenOrderId(existing.id);
      return;
    }
    setBusyTableId(table.id);
    try {
      const order = await createOrder(tenantId, { type: "table", tableId: table.id });
      if (order.id.startsWith("local:"))
        toast("info",
          `${table.label} aberta offline — sincroniza quando a conexão voltar.`);
      setOpenOrderId(order.id);
      void load();
    } catch (err) {
      // Corrida: outra pessoa abriu a mesa agora há pouco.
      const existingId =
        err instanceof ApiError && err.status === 409
          ? err.details?.orderId
          : undefined;
      if (typeof existingId === "string") {
        toast("info", `${table.label} já tinha comanda aberta — abrindo ela.`);
        setOpenOrderId(existingId);
        void load();
      } else {
        toast("error", errorMessage(err));
      }
    } finally {
      setBusyTableId(null);
    }
  }

  async function handleCloseTableSession() {
    if (!tenantId || !closingTable) return;
    setClosingBusy(true);
    try {
      const closed = await closeTableSession(
        tenantId, closingTable.id, { method: closeMethod });
      toast("success",
        `${closingTable.label} fechada (${closed.length} ` +
        `${closed.length === 1 ? "comanda" : "comandas"}).`);
      setClosingTable(null);
      void load();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setClosingBusy(false);
    }
  }

  function handleTableClick(table: DiningTable) {
    if (!canOperate && !orderByTable.has(table.id)) {
      toast("info", "Mesa livre — abrir comanda é da equipe do salão.");
      return;
    }
    if (orderByTable.has(table.id)) {
      void openTableOrder(table);
    } else if (table.status === "reserved" || table.status === "cleaning") {
      setConfirmTable(table);
    } else {
      void openTableOrder(table);
    }
  }

  if (!activeTenant || !tenantId) return null;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>PDV</h1>
          <p className="page-subtitle">
            Toque numa mesa livre para abrir a comanda; numa ocupada, para ver a conta.
          </p>
        </div>
        <div className="page-actions">
          <LiveIndicator connected={connected} />
          <div className="segmented" role="group" aria-label="Ver mesas como">
            <button
              type="button"
              className={view === "map" ? "segmented-active" : ""}
              aria-pressed={view === "map"}
              onClick={() => setView("map")}
            >
              Mapa
            </button>
            <button
              type="button"
              className={view === "list" ? "segmented-active" : ""}
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
            >
              Lista
            </button>
          </div>
        </div>
      </header>

      {offline && (
        <p className="alert alert-warning" role="status">
          Sem conexão com o servidor: mesas e balcão funcionam offline
          e sincronizam depois
          {offlineState.pending.length > 0
            ? ` (${offlineState.pending.length} ` +
              `${offlineState.pending.length === 1 ? "operação" : "operações"} na fila)`
            : ""}
          . Retirada, delivery, Pix/cartão, fiscal e câmeras precisam
          de conexão.
        </p>
      )}

      {error && !tables ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !areas || !tables || !orders ? (
        <SkeletonList rows={5} label="Carregando mesas e comandas…" />
      ) : (
        <>
          <div className="pdv-stats">
            <span>{plural(stats.free, "mesa livre", "mesas livres")}</span>
            <span>{plural(stats.occupied, "ocupada", "ocupadas")}</span>
            <span>{plural(stats.bill, "conta pedida", "contas pedidas")}</span>
            <span>
              <strong>{formatPrice(stats.openTotal)}</strong> em comandas abertas
            </span>
          </div>

          {canOperate ? (
          <div className="page-actions">
            {(["counter", "takeout", "delivery"] as CounterOrderType[]).map((type) => (
              <button
                key={type}
                type="button"
                className="button button-secondary"
                disabled={offline && type !== "counter"}
                title={offline && type !== "counter"
                  ? "Retirada/delivery não abrem offline"
                  : undefined}
                onClick={() => setCreatingType(type)}
              >
                <Icon name="plus" size={17} /> Comanda {ORDER_TYPE_LABELS[type].toLowerCase()}
              </button>
            ))}
          </div>
          ) : (
            <p className="muted">
              Você está em modo leitura no PDV: abrir e lançar comandas é
              da equipe do salão. Sua tela de produção é o KDS.
            </p>
          )}

          {tables.filter((t) => t.active).length === 0 ? (
            <EmptyState
              icon="salon"
              title="Nenhuma mesa ativa"
              message="Monte o mapa no Salão para atender mesas aqui — balcão, retirada e delivery já funcionam pelos botões acima."
              action={
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => onNavigate("salon")}
                >
                  Ir para o Salão
                </button>
              }
            />
          ) : (
            <>
              {areas.length > 1 && (
                <div className="area-chips" role="group" aria-label="Filtrar por área">
                  <button
                    type="button"
                    className={`chip${areaFilter === "all" ? " chip-active" : ""}`}
                    aria-pressed={areaFilter === "all"}
                    onClick={() => setAreaFilter("all")}
                  >
                    Todas
                  </button>
                  {areas.map((area) => (
                    <button
                      key={area.id}
                      type="button"
                      className={`chip${areaFilter === area.id ? " chip-active" : ""}`}
                      aria-pressed={areaFilter === area.id}
                      onClick={() => setAreaFilter(area.id)}
                    >
                      {area.name}
                    </button>
                  ))}
                </div>
              )}

              {view === "map" ? (
                <div className="map-card">
                  <div className="salon-map salon-map-pdv">
                    {visibleTables.length === 0 && (
                      <p className="map-empty">Nenhuma mesa nesta área.</p>
                    )}
                    {visibleTables.map((table) => {
                      const order = orderByTable.get(table.id);
                      const status = displayStatus(table);
                      const alert = topAlert(table.id);
                      const alertCount = alertsByTable.get(table.id)?.length ?? 0;
                      return (
                        <button
                          key={table.id}
                          type="button"
                          className={`map-table shape-${table.shape} status-${status}${alert ? ` map-table-alert map-table-alert-${alert.severity}` : ""}`}
                          style={{ left: `${table.posX}%`, top: `${table.posY}%` }}
                          title={`${table.label} · ${STATUS_LABELS[status]}${order ? ` · ${formatPrice(tableTotal(table.id))}` : ""}${alertTitle(table)}`}
                          aria-label={`${table.label}, ${STATUS_LABELS[status]}${alertTitle(table)}`}
                          disabled={busyTableId === table.id}
                          onClick={() => handleTableClick(table)}
                        >
                          {alert && (
                            <span
                              className={`map-table-alert-badge map-table-alert-badge-${alert.severity}`}
                              aria-hidden="true"
                            >
                              <Icon name={alertSeverityIcon(alert.severity)} size={13} />
                              {alertCount > 1 ? alertCount : null}
                            </span>
                          )}
                          <span className="map-table-label">{table.label}</span>
                          {order ? (
                            <>
                              <span className="map-table-total">
                                {formatPrice(tableTotal(table.id))}
                              </span>
                              <span className="map-table-seats">
                                {tableChildren(table.id).length > 0
                                  ? `${tableChildren(table.id).length} ${tableChildren(table.id).length === 1 ? "comanda individual" : "comandas individuais"}`
                                  : `há ${formatElapsed(elapsedSecondsSince(order.openedAt, now))}`}
                              </span>
                            </>
                          ) : (
                            <span className="map-table-seats">{STATUS_LABELS[status]}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <ul className="map-legend" aria-label="Legenda de status">
                    {STATUS_ORDER.map((status) => (
                      <li key={status}>
                        <span className={`status-dot status-${status}`} aria-hidden="true" />
                        {STATUS_LABELS[status]}
                      </li>
                    ))}
                    <li>
                      <span className="map-legend-alert" aria-hidden="true">
                        <Icon name="bell" size={12} />
                      </span>
                      Com alerta ativo
                    </li>
                  </ul>
                </div>
              ) : (
                <div className="pdv-table-grid">
                  {visibleTables.map((table) => {
                    const order = orderByTable.get(table.id);
                    const status = displayStatus(table);
                    const alert = topAlert(table.id);
                    const alertCount = alertsByTable.get(table.id)?.length ?? 0;
                    return (
                      <button
                        key={table.id}
                        type="button"
                        className={`pdv-table-card status-${status}${alert ? ` pdv-table-card-alert pdv-table-card-alert-${alert.severity}` : ""}`}
                        aria-label={`${table.label}, ${STATUS_LABELS[status]}${alertTitle(table)}`}
                        disabled={busyTableId === table.id}
                        onClick={() => handleTableClick(table)}
                      >
                        <span className="pdv-table-head">
                          <strong>{table.label}</strong>
                          <span className="badge-row">
                            {alert && (
                              <span className={`badge badge-severity-${alert.severity}`}>
                                <Icon name={alertSeverityIcon(alert.severity)} size={13} />
                                {alertCount} {alertCount === 1 ? "alerta" : "alertas"}:{" "}
                                {ALERT_TYPE_LABELS[alert.type]}
                              </span>
                            )}
                            <span className="badge badge-status">
                              {STATUS_LABELS[status]}
                            </span>
                          </span>
                        </span>
                        {order ? (
                          <>
                            <span className="pdv-table-total">
                              {formatPrice(tableTotal(table.id))}
                            </span>
                            <span className="item-meta">
                              {tableChildren(table.id).length > 0
                                ? `${tableChildren(table.id).length} ${tableChildren(table.id).length === 1 ? "comanda individual" : "comandas individuais"} · `
                                : ""}
                              há{" "}
                              {formatElapsed(elapsedSecondsSince(order.openedAt, now))}
                              {order.customerName ? ` · ${order.customerName}` : ""}
                              {(order as { pendingSync?: boolean }).pendingSync
                                ? " · aguardando sincronização" : ""}
                            </span>
                          </>
                        ) : (
                          <span className="item-meta">
                            {table.seats} lugares · toque para abrir
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {sessionGroups.length > 0 && (
            <section className="card" aria-label="Comandas individuais por mesa">
              <h2>Comandas individuais por mesa</h2>
              <p className="muted">
                Cada pessoa com sua comanda: abra para fechar uma a uma ou
                feche a mesa inteira de uma vez.
              </p>
              <div className="pdv-session-groups">
                {sessionGroups.map(({ table, root, children }) => (
                  <div key={table.id} className="pdv-session-group">
                    <div className="pdv-session-head">
                      <strong>
                        {table.label} · {children.length}{" "}
                        {children.length === 1 ? "pessoa" : "pessoas"} ·{" "}
                        {formatPrice(
                          (root?.totalCents ?? 0) +
                          children.reduce((sum, o) => sum + o.totalCents, 0))}
                      </strong>
                      {canCloseSession && (
                        <button
                          type="button"
                          className="button button-small button-primary"
                          disabled={offline}
                          title={offline
                            ? "Fechar a mesa inteira precisa de conexão; feche comanda a comanda em dinheiro/manual"
                            : undefined}
                          onClick={() => setClosingTable(table)}
                        >
                          Fechar mesa inteira
                        </button>
                      )}
                    </div>
                    <ul className="item-list">
                      {root && root.itemCount > 0 && (
                        <li className="item-row">
                          <div className="item-main">
                            <strong>Comanda da mesa (coletiva)</strong>
                            <span className="item-meta">
                              {root.itemCount}{" "}
                              {root.itemCount === 1 ? "item" : "itens"}
                              {root.billRequestedAt ? " · conta pedida" : ""}
                            </span>
                          </div>
                          <span className="price">
                            {formatPrice(root.totalCents)}
                          </span>
                          <button
                            type="button"
                            className="button button-small button-secondary"
                            onClick={() => setOpenOrderId(root.id)}
                          >
                            Abrir
                          </button>
                        </li>
                      )}
                      {children.map((child) => (
                        <li key={child.id} className="item-row">
                          <div className="item-main">
                            <strong>
                              {child.participantName ??
                                child.customerName ?? "Cliente"}
                            </strong>
                            <span className="item-meta">
                              {child.itemCount}{" "}
                              {child.itemCount === 1 ? "item" : "itens"} · há{" "}
                              {formatElapsed(
                                elapsedSecondsSince(child.openedAt, now))}
                              {child.billRequestedAt
                                ? " · conta pedida" : " · aberta"}
                            </span>
                          </div>
                          <span className="price">
                            {formatPrice(child.totalCents)}
                          </span>
                          <button
                            type="button"
                            className="button button-small button-secondary"
                            onClick={() => setOpenOrderId(child.id)}
                          >
                            Abrir
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card">
            <h2>Balcão, retirada e delivery</h2>
            {counterOrders.length === 0 ? (
              <p className="muted">
                Nenhuma comanda fora de mesa agora. Abra uma pelos botões acima.
              </p>
            ) : (
              <ul className="item-list">
                {counterOrders.map((order) => (
                  <li key={order.id} className="item-row">
                    <div className="item-main">
                      <strong>{orderTitle(order)}</strong>
                      <span className="item-meta">
                        {order.itemCount} {order.itemCount === 1 ? "item" : "itens"} · há{" "}
                        {formatElapsed(elapsedSecondsSince(order.openedAt, now))}
                        {order.billRequestedAt ? " · conta pedida" : ""}
                        {(order as { pendingSync?: boolean }).pendingSync
                          ? " · aguardando sincronização" : ""}
                      </span>
                    </div>
                    <span className="price">{formatPrice(order.totalCents)}</span>
                    <button
                      type="button"
                      className="button button-small button-secondary"
                      onClick={() => setOpenOrderId(order.id)}
                    >
                      Abrir
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {creatingType && (
        <NewCounterOrderModal
          tenantId={tenantId}
          type={creatingType}
          onClose={() => setCreatingType(null)}
          onCreated={(orderId) => {
            setCreatingType(null);
            setOpenOrderId(orderId);
            void load();
          }}
        />
      )}

      {confirmTable && (
        <Modal title={`Abrir ${confirmTable.label}?`} onClose={() => setConfirmTable(null)}>
          <p className="confirm-message">
            Essa mesa está marcada como{" "}
            <strong>{STATUS_LABELS[confirmTable.status].toLowerCase()}</strong>. Abrir a
            comanda mesmo assim?
          </p>
          <div className="modal-actions">
            <button
              type="button"
              className="button button-ghost"
              onClick={() => setConfirmTable(null)}
            >
              Voltar
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                const table = confirmTable;
                setConfirmTable(null);
                void openTableOrder(table);
              }}
            >
              Abrir comanda
            </button>
          </div>
        </Modal>
      )}

      {closingTable && (
        <Modal
          title={`Fechar ${closingTable.label} inteira`}
          onClose={() => setClosingTable(null)}
        >
          <p className="confirm-message">
            Fecha as comandas individuais abertas e a comanda da mesa,
            cobrando o restante de cada uma na forma escolhida (com a taxa
            de serviço padrão da casa). Total aberto agora:{" "}
            <strong>{formatPrice(tableTotal(closingTable.id))}</strong>{" "}
            (sem a taxa).
          </p>
          <label className="field">
            <span>Forma de pagamento do restante</span>
            <select
              value={closeMethod}
              onChange={(e) => setCloseMethod(e.target.value as PaymentMethod)}
            >
              {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[])
                .map((method) => (
                  <option key={method} value={method}>
                    {PAYMENT_METHOD_LABELS[method]}
                  </option>
                ))}
            </select>
            <small>
              Quem já pagou pelo Pix do celular não é cobrado de novo.
            </small>
          </label>
          <div className="modal-actions">
            <button
              type="button"
              className="button button-ghost"
              onClick={() => setClosingTable(null)}
              disabled={closingBusy}
            >
              Voltar
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => void handleCloseTableSession()}
              disabled={closingBusy}
            >
              {closingBusy ? "Fechando…" : "Fechar mesa inteira"}
            </button>
          </div>
        </Modal>
      )}

      {openOrderId && tables && (
        <OrderModal
          tenantId={tenantId}
          orderId={openOrderId}
          role={activeTenant.role}
          tables={tables}
          occupiedTableIds={new Set(orderByTable.keys())}
          refreshKey={refreshKey}
          onClose={() => setOpenOrderId(null)}
          onChanged={() => void load()}
        />
      )}
    </div>
  );
}

function NewCounterOrderModal({
  tenantId,
  type,
  onClose,
  onCreated,
}: {
  tenantId: string;
  type: CounterOrderType;
  onClose: () => void;
  onCreated: (orderId: string) => void;
}) {
  const toast = useToast();
  const [customerName, setCustomerName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const order = await createOrder(tenantId, {
        type,
        customerName: customerName.trim() || undefined,
      });
      toast("success", `Comanda de ${ORDER_TYPE_LABELS[type].toLowerCase()} aberta.`);
      onCreated(order.id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Nova comanda · ${ORDER_TYPE_LABELS[type]}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Nome do cliente (opcional)</span>
          <input
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            autoFocus
            maxLength={120}
            placeholder="Ex.: Maria"
          />
          <small>Ajuda a chamar pelo nome quando ficar pronto.</small>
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
            {busy ? "Abrindo…" : "Abrir comanda"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
