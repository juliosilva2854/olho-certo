// PDV: mapa/lista de mesas com status, total e tempo da comanda aberta,
// comandas de balcão/retirada/delivery e abertura de novas comandas.
// Atualiza sozinho via SSE (polling de 15s se o SSE cair).

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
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
import { elapsedSecondsSince, formatElapsed, formatPrice } from "../lib";
import { alertMessage, useTenantEvents } from "../realtime";
import { createOrder, listAreas, listOpenOrders, listTables } from "../resources";
import {
  ORDER_TYPE_LABELS,
  STATUS_LABELS,
  STATUS_ORDER,
  orderTitle,
  type Area,
  type DiningTable,
  type OrderSummary,
  type OrderType,
  type TableStatus,
} from "../types";
import type { Page } from "../App";
import { OrderModal } from "./OrderModal";

type CounterOrderType = Exclude<OrderType, "table">;

export function PdvPage({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const now = useNow(5000);
  const tenantId = activeTenant?.id;

  const [areas, setAreas] = useState<Area[] | null>(null);
  const [tables, setTables] = useState<DiningTable[] | null>(null);
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"map" | "list">("map");
  const [areaFilter, setAreaFilter] = useState<string>("all");
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [creatingType, setCreatingType] = useState<CounterOrderType | null>(null);
  const [confirmTable, setConfirmTable] = useState<DiningTable | null>(null);
  const [busyTableId, setBusyTableId] = useState<string | null>(null);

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

  const connected = useTenantEvents(tenantId, {
    onRefresh: () => {
      void load();
      setRefreshKey((k) => k + 1);
    },
    onAlert: (event) => toast("info", alertMessage(event)),
  });

  const orderByTable = useMemo(() => {
    const map = new Map<string, OrderSummary>();
    for (const order of orders ?? []) {
      if (order.tableId) map.set(order.tableId, order);
    }
    return map;
  }, [orders]);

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
    if (order?.billRequestedAt) return "bill_requested";
    if (order) {
      return table.status === "waiting_service" || table.status === "waiting_order"
        ? table.status
        : "occupied";
    }
    return table.status;
  }

  const stats = useMemo(() => {
    const all = (tables ?? []).filter((t) => t.active);
    return {
      free: all.filter((t) => !orderByTable.has(t.id) && t.status === "free").length,
      occupied: orderByTable.size,
      bill: (orders ?? []).filter((o) => o.billRequestedAt).length,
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

  function handleTableClick(table: DiningTable) {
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
              onClick={() => setView("map")}
            >
              Mapa
            </button>
            <button
              type="button"
              className={view === "list" ? "segmented-active" : ""}
              onClick={() => setView("list")}
            >
              Lista
            </button>
          </div>
        </div>
      </header>

      {error && !tables ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !areas || !tables || !orders ? (
        <SkeletonList rows={5} label="Carregando mesas e comandas…" />
      ) : (
        <>
          <div className="pdv-stats">
            <span><strong>{stats.free}</strong> mesas livres</span>
            <span><strong>{stats.occupied}</strong> ocupadas</span>
            <span><strong>{stats.bill}</strong> contas pedidas</span>
            <span>
              <strong>{formatPrice(stats.openTotal)}</strong> em comandas abertas
            </span>
          </div>

          <div className="page-actions">
            {(["counter", "takeout", "delivery"] as CounterOrderType[]).map((type) => (
              <button
                key={type}
                type="button"
                className="button button-secondary"
                onClick={() => setCreatingType(type)}
              >
                <Icon name="plus" size={17} /> Comanda {ORDER_TYPE_LABELS[type].toLowerCase()}
              </button>
            ))}
          </div>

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
                    onClick={() => setAreaFilter("all")}
                  >
                    Todas
                  </button>
                  {areas.map((area) => (
                    <button
                      key={area.id}
                      type="button"
                      className={`chip${areaFilter === area.id ? " chip-active" : ""}`}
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
                      return (
                        <button
                          key={table.id}
                          type="button"
                          className={`map-table shape-${table.shape} status-${status}`}
                          style={{ left: `${table.posX}%`, top: `${table.posY}%` }}
                          title={`${table.label} · ${STATUS_LABELS[status]}${order ? ` · ${formatPrice(order.totalCents)}` : ""}`}
                          disabled={busyTableId === table.id}
                          onClick={() => handleTableClick(table)}
                        >
                          <span className="map-table-label">{table.label}</span>
                          {order ? (
                            <>
                              <span className="map-table-total">
                                {formatPrice(order.totalCents)}
                              </span>
                              <span className="map-table-seats">
                                há {formatElapsed(elapsedSecondsSince(order.openedAt, now))}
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
                  </ul>
                </div>
              ) : (
                <div className="pdv-table-grid">
                  {visibleTables.map((table) => {
                    const order = orderByTable.get(table.id);
                    const status = displayStatus(table);
                    return (
                      <button
                        key={table.id}
                        type="button"
                        className={`pdv-table-card status-${status}`}
                        disabled={busyTableId === table.id}
                        onClick={() => handleTableClick(table)}
                      >
                        <span className="pdv-table-head">
                          <strong>{table.label}</strong>
                          <span className="badge badge-status">
                            {STATUS_LABELS[status]}
                          </span>
                        </span>
                        {order ? (
                          <>
                            <span className="pdv-table-total">
                              {formatPrice(order.totalCents)}
                            </span>
                            <span className="item-meta">
                              {order.itemCount} {order.itemCount === 1 ? "item" : "itens"} · há{" "}
                              {formatElapsed(elapsedSecondsSince(order.openedAt, now))}
                              {order.customerName ? ` · ${order.customerName}` : ""}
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
