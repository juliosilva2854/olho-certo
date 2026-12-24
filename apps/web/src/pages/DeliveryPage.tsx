// Delivery (fase 6): kanban de pedidos por status com canais
// iFood/99Food/WhatsApp/próprio (sandbox até a integração real),
// aceite/recusa, avanço de status, entregador, impressão, configuração
// de canais, simulador, link público do delivery próprio, entregadores
// e clientes. Atualiza via SSE (polling de reserva do realtime.ts).

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { publicUrl } from "../public-url";
import { useAuth } from "../auth";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LiveIndicator,
  Loading,
  Modal,
  ReadOnlyNotice,
  ReasonPicker,
  SkeletonList,
  Switch,
  useNow,
  useToast,
} from "../components";
import { Icon } from "../icons";
import {
  centsToInput,
  copyText,
  elapsedSecondsSince,
  formatElapsed,
  formatPrice,
  formatTime,
  parsePercent,
  parsePriceToCents,
} from "../lib";
import { alertMessage, useTenantEvents } from "../realtime";
import {
  anonymizeDeliveryCustomer,
  assignDeliveryCourier,
  createCourier,
  createDeliveryPublicToken,
  createPrintJob,
  deliveryOrderAction,
  exportDeliveryCustomer,
  getDeliveryChannels,
  listCouriers,
  listDeliveryCustomers,
  listDeliveryOrders,
  simulateDeliveryOrder,
  updateCourier,
  updateDeliveryChannels,
  type CourierInput,
} from "../resources";
import {
  DELIVERY_CHANNEL_LABELS,
  DELIVERY_CHANNEL_ORDER,
  DELIVERY_KANBAN_STATUSES,
  DELIVERY_STATUS_LABELS,
  FULFILLMENT_LABELS,
  canWrite,
  reasonIsValid,
  reasonPayload,
  type AdjustmentReasonCode,
  type Courier,
  type ReasonInput,
  type DeliveryChannel,
  type DeliveryChannelType,
  type DeliveryCustomer,
  type DeliveryOrder,
  type DeliveryOrderStatus,
} from "../types";

type Tab = "orders" | "channels" | "couriers" | "customers";

const ADVANCE_LABELS: Partial<Record<DeliveryOrderStatus, string>> = {
  accepted: "Começar preparo",
  preparing: "Marcar pronto",
  ready: "Saiu para entrega",
  dispatched: "Confirmar entrega",
};

const COLUMN_EMPTY: Record<DeliveryOrderStatus, string> = {
  received: "Nenhum pedido esperando aceite.",
  accepted: "Nada aceito aguardando preparo.",
  preparing: "Nada em preparo agora.",
  ready: "Nada pronto aguardando saída.",
  dispatched: "Nenhum pedido na rua.",
  delivered: "Nenhuma entrega concluída ainda.",
  cancelled: "Nenhum pedido cancelado.",
};

const PAYMENT_LABELS: Record<string, string> = {
  pix: "Pix",
  card: "Cartão",
  credit: "Cartão de crédito",
  debit: "Cartão de débito",
  cash: "Dinheiro",
  dinheiro: "Dinheiro",
  other: "Outro",
  online: "Pago no app",
};

function paymentLabel(order: DeliveryOrder): string {
  const raw = (order.paymentMethod ?? "").toLowerCase();
  const label = PAYMENT_LABELS[raw] ?? order.paymentMethod;
  if (order.prepaid) return label ? `${label} · pago online` : "Pago online";
  return label ? `${label} · pagar na entrega` : "Pagar na entrega";
}

/** Atraso: recebido esperando aceite aperta mais cedo que o resto. */
function ageClass(order: DeliveryOrder, elapsedSeconds: number): string {
  if (order.status === "delivered" || order.status === "cancelled") {
    return "";
  }
  const warn = order.status === "received" ? 10 * 60 : 30 * 60;
  const late = order.status === "received" ? 20 * 60 : 50 * 60;
  if (elapsedSeconds > late) return " delivery-card-late";
  if (elapsedSeconds > warn) return " delivery-card-warn";
  return "";
}

export function DeliveryPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const now = useNow(1000);
  const tenantId = activeTenant?.id;
  const writable = canWrite(activeTenant?.role);
  const canOperate = activeTenant?.role !== "kitchen";

  const [tab, setTab] = useState<Tab>("orders");
  const [orders, setOrders] = useState<DeliveryOrder[] | null>(null);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [channelFilter, setChannelFilter] = useState<"all" | DeliveryChannelType>("all");
  const [showFinishedBad, setShowFinishedBad] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<DeliveryOrder | null>(null);
  const [cancelling, setCancelling] = useState<DeliveryOrder | null>(null);
  const [reason, setReason] = useState("");
  const [reasonCode, setReasonCode] =
    useState<AdjustmentReasonCode | "">("");

  const load = useCallback(async () => {
    if (!tenantId || !canOperate) return;
    try {
      const [loadedOrders, loadedCouriers] = await Promise.all([
        listDeliveryOrders(tenantId),
        listCouriers(tenantId).catch(() => [] as Courier[]),
      ]);
      setOrders(loadedOrders);
      setCouriers(loadedCouriers);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, canOperate]);

  useEffect(() => {
    void load();
  }, [load]);

  const connected = useTenantEvents(canOperate ? tenantId : undefined, {
    onRefresh: () => void load(),
    onAlert: (event) => toast("info", alertMessage(event)),
  });

  const visible = useMemo(
    () =>
      (orders ?? []).filter(
        (order) => channelFilter === "all" || order.channelType === channelFilter,
      ),
    [orders, channelFilter],
  );
  const activeCount = (orders ?? []).filter(
    (order) =>
      order.status !== "delivered" && order.status !== "cancelled",
  ).length;
  const receivedCount = (orders ?? []).filter(
    (order) => order.status === "received",
  ).length;
  const finishedBad = visible.filter(
    (order) => order.status === "cancelled",
  );

  async function runAction(
    order: DeliveryOrder,
    action: "accept" | "reject" | "advance" | "cancel",
    actionReason?: ReasonInput,
  ) {
    if (!tenantId) return;
    setBusyId(order.id);
    try {
      await deliveryOrderAction(tenantId, order.id, action, actionReason);
      if (action === "accept") toast("success", "Pedido aceito. Bora preparar!");
      if (action === "reject") toast("info", "Pedido recusado.");
      if (action === "cancel") toast("info", "Pedido cancelado.");
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
      void load();
    } finally {
      setBusyId(null);
    }
  }

  async function handleAssignCourier(order: DeliveryOrder, courierId: string) {
    if (!tenantId) return;
    setBusyId(order.id);
    try {
      await assignDeliveryCourier(tenantId, order.id, courierId || null);
      toast(
        "success",
        courierId
          ? "Entregador atribuído ao pedido."
          : "Entregador removido do pedido.",
      );
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
      void load();
    } finally {
      setBusyId(null);
    }
  }

  async function handlePrint(order: DeliveryOrder) {
    if (!tenantId) return;
    setBusyId(order.id);
    try {
      await createPrintJob(tenantId, order.orderId ?? order.id, "counter");
      toast("success", "Comanda enviada para a fila de impressão do balcão.");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  if (!activeTenant || !tenantId) return null;

  if (!canOperate) {
    return (
      <div className="page">
        <header className="page-header">
          <div>
            <h1>
              <Icon name="delivery" size={26} /> Delivery
            </h1>
          </div>
        </header>
        <EmptyState
          icon="lock"
          title="Delivery não é para o papel cozinha"
          message="Aceitar e despachar pedidos é da equipe do salão/caixa. Os itens de delivery chegam para você no KDS, por praça."
        />
      </div>
    );
  }

  const tabs: { value: Tab; label: string }[] = [
    { value: "orders", label: `Pedidos${activeCount > 0 ? ` (${activeCount})` : ""}` },
    // Canais/link público: API só dono/gerente — não mostrar aba que
    // só devolveria erro para caixa/garçom.
    ...(writable
      ? [{ value: "channels" as Tab, label: "Canais e link público" }]
      : []),
    { value: "couriers", label: "Entregadores" },
    { value: "customers", label: "Clientes" },
  ];

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>
            <Icon name="delivery" size={26} /> Delivery
          </h1>
          <p className="page-subtitle">
            iFood, 99Food, WhatsApp e seu delivery próprio num quadro só.
            {receivedCount > 0 &&
              ` ${receivedCount} ${receivedCount === 1 ? "pedido esperando" : "pedidos esperando"} aceite.`}
          </p>
        </div>
        <div className="page-actions">
          <LiveIndicator connected={connected} />
          <button
            type="button"
            className="button button-secondary"
            onClick={() => void load()}
          >
            <Icon name="refresh" size={17} /> Atualizar
          </button>
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="Seções do delivery">
        {tabs.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={tab === item.value}
            className={`tab${tab === item.value ? " active" : ""}`}
            onClick={() => setTab(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "orders" && (
        <>
          <div className="area-chips" role="group" aria-label="Filtrar por canal">
            <button
              type="button"
              className={`chip${channelFilter === "all" ? " chip-active" : ""}`}
              aria-pressed={channelFilter === "all"}
              onClick={() => setChannelFilter("all")}
            >
              Todos os canais
            </button>
            {DELIVERY_CHANNEL_ORDER.map((channel) => (
              <button
                key={channel}
                type="button"
                className={`chip${channelFilter === channel ? " chip-active" : ""}`}
                aria-pressed={channelFilter === channel}
                onClick={() => setChannelFilter(channel)}
              >
                {DELIVERY_CHANNEL_LABELS[channel]}
              </button>
            ))}
            {finishedBad.length > 0 && (
              <button
                type="button"
                className={`chip${showFinishedBad ? " chip-active" : ""}`}
                aria-pressed={showFinishedBad}
                onClick={() => setShowFinishedBad((value) => !value)}
              >
                Recusados/cancelados ({finishedBad.length})
              </button>
            )}
          </div>

          {error && !orders ? (
            <ErrorState message={error} onRetry={() => void load()} />
          ) : !orders ? (
            <SkeletonList rows={4} label="Carregando os pedidos de delivery…" />
          ) : orders.length === 0 ? (
            <EmptyState
              icon="delivery"
              title="Nenhum pedido de delivery ainda"
              message="Quando um pedido chegar pelo iFood, 99Food, WhatsApp ou pelo seu link próprio, ele aparece aqui. Quer testar? Gere um pedido simulado na aba Canais."
              action={
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => setTab("channels")}
                >
                  <Icon name="flask" size={17} /> Abrir canais e simulador
                </button>
              }
            />
          ) : (
            <>
              <div className="delivery-board">
                {DELIVERY_KANBAN_STATUSES.map((status) => {
                  const columnOrders = visible.filter(
                    (order) => order.status === status,
                  );
                  return (
                    <section
                      key={status}
                      className={`kds-column delivery-column delivery-column-${status}`}
                      aria-label={DELIVERY_STATUS_LABELS[status]}
                    >
                      <h2 className="kds-column-title">
                        {DELIVERY_STATUS_LABELS[status]}
                        <span className="kds-count">{columnOrders.length}</span>
                      </h2>
                      {columnOrders.length === 0 ? (
                        <p className="kds-empty">{COLUMN_EMPTY[status]}</p>
                      ) : (
                        columnOrders.map((order) => (
                          <DeliveryCard
                            key={order.id}
                            order={order}
                            couriers={couriers}
                            now={now}
                            busy={busyId === order.id}
                            onAccept={() => void runAction(order, "accept")}
                            onReject={() => {
                              setReason("");
                              setRejecting(order);
                            }}
                            onAdvance={() => void runAction(order, "advance")}
                            onCancel={() => {
                              setReason("");
                              setCancelling(order);
                            }}
                            onAssignCourier={(courierId) =>
                              void handleAssignCourier(order, courierId)
                            }
                            onPrint={() => void handlePrint(order)}
                          />
                        ))
                      )}
                    </section>
                  );
                })}
              </div>

              {showFinishedBad && finishedBad.length > 0 && (
                <section className="card" aria-label="Pedidos recusados e cancelados">
                  <h2>Recusados e cancelados</h2>
                  <ul className="item-list">
                    {finishedBad.map((order) => (
                      <li key={order.id} className="item-row item-inactive">
                        <div className="item-main">
                          <strong>
                            {order.customerName ?? "Cliente"} ·{" "}
                            {DELIVERY_CHANNEL_LABELS[order.channelType]}
                          </strong>
                          <span className="item-meta">
                            {DELIVERY_STATUS_LABELS[order.status]} ·{" "}
                            {formatTime(order.createdAt)} ·{" "}
                            {formatPrice(order.totalCents)}
                            {order.note ? ` · ${order.note}` : ""}
                          </span>
                        </div>
                        <span className="badge badge-off">
                          {DELIVERY_STATUS_LABELS[order.status]}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </>
      )}

      {tab === "channels" && (
        <ChannelsTab
          tenantId={tenantId}
          writable={writable}
          onSimulated={() => {
            setTab("orders");
            void load();
          }}
        />
      )}
      {tab === "couriers" && (
        <CouriersTab
          tenantId={tenantId}
          couriers={couriers}
          writable={writable}
          onChanged={() => void load()}
        />
      )}
      {tab === "customers" && (
        <CustomersTab tenantId={tenantId} writable={writable} />
      )}

      {rejecting && (
        <Modal title="Recusar pedido" onClose={() => setRejecting(null)}>
          <form
            className="form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (!reasonIsValid(reasonCode, reason)) return;
              const order = rejecting;
              setRejecting(null);
              void runAction(order, "reject",
                reasonPayload(reasonCode, reason));
              setReason("");
              setReasonCode("");
            }}
          >
            <p className="muted">
              Recusar o pedido de{" "}
              <strong>{rejecting.customerName ?? "cliente"}</strong> (
              {DELIVERY_CHANNEL_LABELS[rejecting.channelType]},{" "}
              {formatPrice(rejecting.totalCents)})? O cliente é avisado pelo
              canal.
            </p>
            <ReasonPicker
              code={reasonCode}
              text={reason}
              onCodeChange={setReasonCode}
              onTextChange={setReason}
              label="Motivo da recusa"
            />
            <div className="modal-actions">
              <button
                type="button"
                className="button button-ghost"
                onClick={() => setRejecting(null)}
              >
                Voltar
              </button>
              <button
                type="submit"
                className="button button-danger"
                disabled={!reasonIsValid(reasonCode, reason)}
              >
                Recusar pedido
              </button>
            </div>
          </form>
        </Modal>
      )}

      {cancelling && (
        <Modal title="Cancelar pedido" onClose={() => setCancelling(null)}>
          <form
            className="form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (!reasonIsValid(reasonCode, reason)) return;
              const order = cancelling;
              setCancelling(null);
              void runAction(order, "cancel",
                reasonPayload(reasonCode, reason));
              setReason("");
              setReasonCode("");
            }}
          >
            <p className="muted">
              Cancelar o pedido de{" "}
              <strong>{cancelling.customerName ?? "cliente"}</strong> (
              {formatPrice(cancelling.totalCents)})? Essa ação não tem
              volta e o motivo fica registrado com seu nome.
            </p>
            <ReasonPicker
              code={reasonCode}
              text={reason}
              onCodeChange={setReasonCode}
              onTextChange={setReason}
              label="Motivo do cancelamento"
            />
            <div className="modal-actions">
              <button
                type="button"
                className="button button-ghost"
                onClick={() => setCancelling(null)}
              >
                Voltar
              </button>
              <button
                type="submit"
                className="button button-danger"
                disabled={busyId === cancelling.id ||
                  !reasonIsValid(reasonCode, reason)}
              >
                {busyId === cancelling.id
                  ? "Cancelando…" : "Cancelar pedido"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function DeliveryCard({
  order,
  couriers,
  now,
  busy,
  onAccept,
  onReject,
  onAdvance,
  onCancel,
  onAssignCourier,
  onPrint,
}: {
  order: DeliveryOrder;
  couriers: Courier[];
  now: number;
  busy: boolean;
  onAccept: () => void;
  onReject: () => void;
  onAdvance: () => void;
  onCancel: () => void;
  onAssignCourier: (courierId: string) => void;
  onPrint: () => void;
}) {
  const elapsed = elapsedSecondsSince(order.createdAt, now);
  const advanceLabel =
    order.status === "ready" && order.fulfillmentType === "pickup"
      ? "Entregar ao cliente"
      : ADVANCE_LABELS[order.status];
  const showCourier =
    order.fulfillmentType === "delivery" &&
    order.status !== "received" &&
    order.status !== "delivered";
  const activeCouriers = couriers.filter(
    (courier) => courier.active || courier.id === order.courierId,
  );

  return (
    <article className={`kds-card delivery-card${ageClass(order, elapsed)}`}>
      <div className="delivery-card-head">
        <span className={`badge badge-channel badge-channel-${order.channelType}`}>
          {DELIVERY_CHANNEL_LABELS[order.channelType]}
        </span>
        {order.simulated && <span className="badge badge-sandbox">teste</span>}
        {order.code && (
          <span className="item-meta">#{order.code}</span>
        )}
        <span
          className="kds-elapsed"
          title={`Recebido às ${formatTime(order.createdAt)}`}
        >
          <Icon name="clock" size={14} />
          {order.status === "delivered" ? formatTime(order.createdAt) : formatElapsed(elapsed)}
        </span>
      </div>

      <div className="delivery-customer">
        <strong>{order.customerName ?? "Cliente"}</strong>
        <span className="badge badge-status">
          {FULFILLMENT_LABELS[order.fulfillmentType]}
        </span>
      </div>
      {order.customerPhone && (
        <p className="item-meta delivery-line">
          <Icon name="phone" size={14} /> {order.customerPhone}
        </p>
      )}
      {order.fulfillmentType === "delivery" && order.address.text && (
        <p className="item-meta delivery-line">
          <Icon name="pin" size={14} /> {order.address.text}
          {order.address.reference ? ` (ref.: ${order.address.reference})` : ""}
        </p>
      )}

      <ul className="delivery-items">
        {order.items.map((item, index) => (
          <li key={item.id ?? `${item.name}-${index}`}>
            <span>
              <strong>{item.quantity}×</strong> {item.name}
              {item.note && <span className="delivery-item-note"> — {item.note}</span>}
            </span>
            {item.unitPriceCents > 0 && (
              <span className="item-meta">
                {formatPrice(item.unitPriceCents * item.quantity)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {order.note && <p className="kds-note">“{order.note}”</p>}

      <dl className="delivery-totals">
        <div>
          <dt>Itens</dt>
          <dd>{formatPrice(order.subtotalCents)}</dd>
        </div>
        {order.fulfillmentType === "delivery" && (
          <div>
            <dt>Taxa de entrega</dt>
            <dd>{formatPrice(order.deliveryFeeCents)}</dd>
          </div>
        )}
        <div className="delivery-total-strong">
          <dt>Total</dt>
          <dd>{formatPrice(order.totalCents)}</dd>
        </div>
      </dl>
      <p className="item-meta">{paymentLabel(order)}</p>

      {showCourier && (
        <label className="field delivery-courier-field">
          <span>Entregador</span>
          <select
            value={order.courierId ?? ""}
            disabled={busy}
            onChange={(e) => onAssignCourier(e.target.value)}
            aria-label={`Entregador do pedido de ${order.customerName ?? "cliente"}`}
          >
            <option value="">Sem entregador</option>
            {activeCouriers.map((courier) => (
              <option key={courier.id} value={courier.id}>
                {courier.name}
                {courier.active ? "" : " (inativo)"}
              </option>
            ))}
          </select>
          {activeCouriers.length === 0 && (
            <small>Cadastre entregadores na aba Entregadores.</small>
          )}
        </label>
      )}
      {order.status === "dispatched" && order.courierName && (
        <p className="item-meta delivery-line">
          <Icon name="delivery" size={15} /> Com {order.courierName}
        </p>
      )}

      <div className="delivery-card-actions">
        {order.status === "received" && (
          <>
            <button
              type="button"
              className="button button-primary delivery-main-action"
              disabled={busy}
              onClick={onAccept}
            >
              <Icon name="check" size={18} /> {busy ? "Aceitando…" : "Aceitar"}
            </button>
            <button
              type="button"
              className="button button-secondary delivery-main-action"
              disabled={busy}
              onClick={onReject}
            >
              Recusar
            </button>
          </>
        )}
        {advanceLabel && (
          <button
            type="button"
            className="button button-primary delivery-main-action"
            disabled={busy}
            onClick={onAdvance}
          >
            {busy ? "Avançando…" : advanceLabel}
            {!busy && <Icon name="arrow-right" size={18} />}
          </button>
        )}
        <button
          type="button"
          className="icon-button delivery-icon-action"
          disabled={busy}
          onClick={onPrint}
          aria-label="Imprimir comanda do pedido"
          title="Imprimir comanda"
        >
          <Icon name="printer" size={19} />
        </button>
        {/* API só cancela até o preparo; pronto/despachado não cancela. */}
        {(order.status === "accepted" || order.status === "preparing") && (
            <button
              type="button"
              className="button button-ghost button-small delivery-cancel"
              disabled={busy}
              onClick={onCancel}
            >
              Cancelar
            </button>
          )}
      </div>
    </article>
  );
}

// ---- Aba de canais, simulador e link público ----

const CHANNEL_DESCRIPTIONS: Record<DeliveryChannelType, string> = {
  ifood: "Pedidos do iFood caem direto no quadro (integração em ambiente de teste por enquanto).",
  "99food": "Pedidos do 99Food no mesmo fluxo da cozinha (ambiente de teste).",
  whatsapp: "Pedidos fechados pelo WhatsApp, organizados como os demais canais (ambiente de teste).",
  proprio: "Seu link próprio para divulgar: sem comissão de marketplace, com taxa por bairro e pedido mínimo.",
};

function ChannelsTab({
  tenantId,
  writable,
  onSimulated,
}: {
  tenantId: string;
  writable: boolean;
  onSimulated: () => void;
}) {
  const toast = useToast();
  const [channels, setChannels] = useState<DeliveryChannel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [simulating, setSimulating] = useState<DeliveryChannelType | null>(null);
  const [publicLink, setPublicLink] = useState<string | null>(null);
  const [generatingLink, setGeneratingLink] = useState(false);

  const load = useCallback(async () => {
    try {
      setChannels(await getDeliveryChannels(tenantId));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  function patchChannel(type: DeliveryChannelType, patch: Partial<DeliveryChannel>) {
    setChannels((current) =>
      (current ?? []).map((channel) =>
        channel.type === type ? { ...channel, ...patch } : channel,
      ),
    );
  }

  function patchConfig(
    type: DeliveryChannelType,
    patch: Partial<DeliveryChannel["config"]>,
  ) {
    setChannels((current) =>
      (current ?? []).map((channel) =>
        channel.type === type
          ? { ...channel, config: { ...channel.config, ...patch } }
          : channel,
      ),
    );
  }

  async function handleSave() {
    if (!channels) return;
    const proprio = channels.find((channel) => channel.type === "proprio");
    if (
      proprio &&
      Boolean(proprio.config.opensAt) !== Boolean(proprio.config.closesAt)
    ) {
      toast(
        "error",
        "Informe abre e fecha juntos — ou deixe os dois vazios para aceitar pedidos sem restrição de horário.",
      );
      return;
    }
    setSaving(true);
    try {
      setChannels(await updateDeliveryChannels(tenantId, channels));
      toast("success", "Canais de delivery salvos.");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSimulate(channelType: DeliveryChannelType) {
    setSimulating(channelType);
    try {
      await simulateDeliveryOrder(tenantId, channelType);
      toast(
        "success",
        `Pedido simulado do ${DELIVERY_CHANNEL_LABELS[channelType]} criado (ambiente de teste).`,
      );
      onSimulated();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setSimulating(null);
    }
  }

  async function handleGenerateLink() {
    setGeneratingLink(true);
    try {
      const result = await createDeliveryPublicToken(tenantId);
      const link =
        result.path
          ? await publicUrl(result.path)
          : result.token
            ? await publicUrl(
                `/delivery/${encodeURIComponent(result.token)}`)
            : result.url ?? null;
      if (!link) {
        toast("error", "A API não retornou o link. Tente gerar de novo.");
        return;
      }
      setPublicLink(link);
      toast("success", "Link do delivery próprio gerado. Copie e divulgue!");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setGeneratingLink(false);
    }
  }

  async function handleCopyLink() {
    if (!publicLink) return;
    const ok = await copyText(publicLink);
    toast(
      ok ? "success" : "error",
      ok ? "Link copiado." : "Não deu para copiar — selecione e copie manualmente.",
    );
  }

  if (error && !channels) {
    return <ErrorState message={error} onRetry={() => void load()} />;
  }
  if (!channels) return <Loading label="Carregando os canais de delivery…" />;

  const proprio = channels.find((channel) => channel.type === "proprio");

  return (
    <div className="delivery-channels">
      {!writable && <ReadOnlyNotice />}
      <div className="alert alert-info">
        <Icon name="flask" size={16} />
        <span>
          iFood, 99Food e WhatsApp estão em ambiente de teste: use o simulador
          abaixo para treinar a equipe. O delivery próprio já funciona pelo
          link público.
        </span>
      </div>

      <div className="settings-grid">
        {channels.map((channel) => (
          <section key={channel.type} className="card settings-card">
            <div className="card-head-row">
              <h2>
                <span className={`badge badge-channel badge-channel-${channel.type}`}>
                  {DELIVERY_CHANNEL_LABELS[channel.type]}
                </span>
              </h2>
              {channel.simulated && channel.type !== "proprio" && (
                <span className="badge badge-sandbox">teste</span>
              )}
            </div>
            <p className="muted">{CHANNEL_DESCRIPTIONS[channel.type]}</p>
            <Switch
              label="Canal ligado"
              hint={
                channel.enabled
                  ? "Recebendo pedidos deste canal."
                  : "Pedidos deste canal não entram."
              }
              checked={channel.enabled}
              disabled={!writable}
              onChange={(enabled) => patchChannel(channel.type, { enabled })}
            />
            <Switch
              label="Aceite automático"
              hint="Aceita o pedido sozinho, sem esperar alguém tocar em Aceitar."
              checked={channel.config.autoAccept ?? false}
              disabled={!writable}
              onChange={(autoAccept) => patchConfig(channel.type, { autoAccept })}
            />
            <label className="field">
              <span>Taxa do canal (%)</span>
              <input
                inputMode="decimal"
                disabled={!writable}
                defaultValue={String((channel.config.feePercent ?? 0)).replace(".", ",")}
                key={`${channel.type}-${(channel.config.feePercent ?? 0)}`}
                onBlur={(e) => {
                  const parsed = parsePercent(e.target.value || "0");
                  if (parsed === null || parsed > 100) {
                    toast("error", "Taxa inválida: use um percentual entre 0 e 100.");
                    e.target.value = String((channel.config.feePercent ?? 0)).replace(".", ",");
                    return;
                  }
                  patchConfig(channel.type, { feePercent: parsed });
                }}
                aria-label={`Taxa do canal ${DELIVERY_CHANNEL_LABELS[channel.type]} em percentual`}
              />
              <small>Usada para estimar o custo do canal no Financeiro.</small>
            </label>
          </section>
        ))}
      </div>

      {proprio && (
        <section className="card" aria-label="Configuração do delivery próprio">
          <div className="card-head-row">
            <h2>
              <Icon name="store" size={20} /> Delivery próprio: taxas e horário
            </h2>
            {!proprio.enabled && <span className="badge badge-off">canal desligado</span>}
          </div>
          <div className="form-row form-row-3">
            <label className="field">
              <span>Taxa de entrega padrão (R$)</span>
              <input
                inputMode="decimal"
                disabled={!writable}
                defaultValue={
                  proprio.config.defaultFeeCents === null ||
                  proprio.config.defaultFeeCents === undefined
                    ? ""
                    : centsToInput(proprio.config.defaultFeeCents)
                }
                key={`fee-${proprio.config.defaultFeeCents ?? "null"}`}
                placeholder="Vazio = só bairros da lista"
                onBlur={(e) => {
                  const value = e.target.value.trim();
                  if (value === "") {
                    patchConfig("proprio", { defaultFeeCents: null });
                    return;
                  }
                  const parsed = parsePriceToCents(value);
                  if (parsed === null) {
                    toast("error", "Taxa de entrega inválida.");
                    return;
                  }
                  patchConfig("proprio", { defaultFeeCents: parsed });
                }}
              />
              <small>
                Vale para bairro fora da lista abaixo. Vazio = só atende os
                bairros listados.
              </small>
            </label>
            <label className="field">
              <span>Pedido mínimo (R$)</span>
              <input
                inputMode="decimal"
                disabled={!writable}
                defaultValue={centsToInput(proprio.config.minOrderCents ?? 0)}
                key={`min-${proprio.config.minOrderCents ?? 0}`}
                onBlur={(e) => {
                  const parsed = parsePriceToCents(e.target.value || "0");
                  if (parsed === null) {
                    toast("error", "Pedido mínimo inválido.");
                    return;
                  }
                  patchConfig("proprio", { minOrderCents: parsed });
                }}
              />
            </label>
            <label className="field">
              <span>Tempo estimado (min)</span>
              <input
                inputMode="numeric"
                disabled={!writable}
                defaultValue={proprio.config.estimatedMinutes ?? ""}
                key={`eta-${proprio.config.estimatedMinutes ?? ""}`}
                placeholder="Ex.: 45"
                onBlur={(e) => {
                  const value = e.target.value.trim();
                  const parsed = value === "" ? undefined : Number(value);
                  if (parsed !== undefined &&
                      (!Number.isInteger(parsed) || parsed < 1 ||
                       parsed > 1440)) {
                    toast("error",
                      "Tempo estimado deve ser um número inteiro de " +
                      "minutos (1 a 1440).");
                    return;
                  }
                  patchConfig("proprio", { estimatedMinutes: parsed });
                }}
              />
            </label>
          </div>
          <div className="form-row">
            <label className="field">
              <span>Abre às</span>
              <input
                type="time"
                disabled={!writable}
                value={proprio.config.opensAt ?? ""}
                onChange={(e) =>
                  patchConfig("proprio", { opensAt: e.target.value || null })
                }
              />
            </label>
            <label className="field">
              <span>Fecha às</span>
              <input
                type="time"
                disabled={!writable}
                value={proprio.config.closesAt ?? ""}
                onChange={(e) =>
                  patchConfig("proprio", { closesAt: e.target.value || null })
                }
              />
            </label>
          </div>
          <p className="muted small-note">
            O horário vale todos os dias. Os dois vazios = sem restrição de
            horário (só o canal ligado/desligado manda).
          </p>
          <Switch
            label="Aceitar entrega"
            hint="O cliente pode pedir pelo link para receber em casa, com a taxa do bairro."
            checked={proprio.config.acceptsDelivery ?? true}
            disabled={!writable}
            onChange={(acceptsDelivery) =>
              patchConfig("proprio", { acceptsDelivery })
            }
          />
          <Switch
            label="Aceitar retirada no balcão"
            hint="O cliente pode pedir pelo link e buscar na loja, sem taxa."
            checked={proprio.config.acceptsPickup ?? true}
            disabled={!writable}
            onChange={(pickupEnabled) => patchConfig("proprio", { acceptsPickup: pickupEnabled })}
          />

          <div>
            <h3 className="delivery-subhead">Taxa por bairro</h3>
            <p className="muted small-note">
              Bairros fora da lista pagam a taxa padrão (se houver). O
              cliente escolhe o bairro na página do delivery.
            </p>
            <ul className="neighborhood-fees">
              {(proprio.config.deliveryFees ?? []).map((fee, index) => (
                <li key={`${fee.neighborhood}-${index}`} className="neighborhood-fee-row">
                  <label className="field field-grow">
                    <span className="sr-only">Bairro</span>
                    <input
                      value={fee.neighborhood}
                      disabled={!writable}
                      placeholder="Nome do bairro"
                      aria-label="Nome do bairro"
                      onChange={(e) => {
                        const next = [...(proprio.config.deliveryFees ?? [])];
                        next[index] = { ...fee, neighborhood: e.target.value };
                        patchConfig("proprio", { deliveryFees: next });
                      }}
                    />
                  </label>
                  <label className="field neighborhood-fee-value">
                    <span className="sr-only">Taxa em reais</span>
                    <input
                      inputMode="decimal"
                      disabled={!writable}
                      defaultValue={centsToInput(fee.feeCents)}
                      key={`${index}-${fee.feeCents}`}
                      aria-label={`Taxa para ${fee.neighborhood || "bairro"} em reais`}
                      onBlur={(e) => {
                        const parsed = parsePriceToCents(e.target.value || "0");
                        if (parsed === null) {
                          toast("error", "Taxa do bairro inválida.");
                          return;
                        }
                        const next = [...(proprio.config.deliveryFees ?? [])];
                        next[index] = { ...fee, feeCents: parsed };
                        patchConfig("proprio", { deliveryFees: next });
                      }}
                    />
                  </label>
                  {writable && (
                    <button
                      type="button"
                      className="icon-button delivery-icon-action"
                      aria-label={`Remover bairro ${fee.neighborhood || index + 1}`}
                      onClick={() =>
                        patchConfig("proprio", {
                          deliveryFees: (proprio.config.deliveryFees ?? []).filter(
                            (_, i) => i !== index,
                          ),
                        })
                      }
                    >
                      <Icon name="trash" size={18} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {writable && (
              <button
                type="button"
                className="button button-secondary button-small"
                onClick={() =>
                  patchConfig("proprio", {
                    deliveryFees: [
                      ...(proprio.config.deliveryFees ?? []),
                      { neighborhood: "", feeCents: proprio.config.defaultFeeCents ?? 0 },
                    ],
                  })
                }
              >
                <Icon name="plus" size={16} /> Adicionar bairro
              </button>
            )}
          </div>
        </section>
      )}

      {writable && (
        <div className="page-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            <Icon name="check" size={17} />
            {saving ? "Salvando…" : "Salvar canais"}
          </button>
        </div>
      )}

      <section className="card" aria-label="Link público do delivery próprio">
        <h2>
          <Icon name="qr" size={20} /> Link do delivery próprio
        </h2>
        <p className="muted">
          Divulgue este link no Instagram, no WhatsApp e na embalagem: o
          cliente monta o pedido sem login e acompanha pelo código. Gerar um
          link novo invalida o anterior na hora — o link só aparece aqui uma
          vez, então copie antes de sair da tela.
        </p>
        {publicLink ? (
          <div className="invite-link-box">
            <label className="field field-grow">
              <span className="sr-only">Link público do delivery</span>
              <input value={publicLink} readOnly onFocus={(e) => e.target.select()} />
            </label>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void handleCopyLink()}
            >
              <Icon name="copy" size={17} /> Copiar
            </button>
            <a
              className="button button-ghost"
              href={publicLink}
              target="_blank"
              rel="noreferrer"
            >
              Abrir <Icon name="arrow-right" size={16} />
            </a>
          </div>
        ) : (
          writable && (
            <div className="page-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={generatingLink}
                onClick={() => void handleGenerateLink()}
              >
                <Icon name="qr" size={17} />
                {generatingLink ? "Gerando…" : "Gerar link do delivery"}
              </button>
            </div>
          )
        )}
        {publicLink && writable && (
          <div className="page-actions">
            <button
              type="button"
              className="button button-ghost button-small"
              disabled={generatingLink}
              onClick={() => void handleGenerateLink()}
            >
              <Icon name="refresh" size={15} /> Gerar outro (invalida este)
            </button>
          </div>
        )}
      </section>

      <section className="card simulator-section" aria-label="Simulador de pedidos">
        <h2>
          <Icon name="flask" size={20} /> Simulador de pedidos (ambiente de teste)
        </h2>
        <p className="muted">
          Gera um pedido de teste do canal para treinar o fluxo inteiro —
          aceitar, preparar, atribuir entregador e entregar — sem cliente de
          verdade do outro lado.
        </p>
        <div className="page-actions">
          {(["ifood", "99food", "whatsapp"] as DeliveryChannelType[]).map(
            (channelType) => (
              <button
                key={channelType}
                type="button"
                className="button button-secondary delivery-sim-button"
                disabled={!writable || simulating !== null}
                onClick={() => void handleSimulate(channelType)}
              >
                <Icon name="flask" size={17} />
                {simulating === channelType
                  ? "Gerando…"
                  : `Pedido ${DELIVERY_CHANNEL_LABELS[channelType]}`}
              </button>
            ),
          )}
        </div>
        {!writable && (
          <p className="muted small-note">
            Só dono e gerente geram pedidos simulados.
          </p>
        )}
      </section>
    </div>
  );
}

// ---- Entregadores ----

function CouriersTab({
  tenantId,
  couriers,
  writable,
  onChanged,
}: {
  tenantId: string;
  couriers: Courier[];
  writable: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState<Courier | "new" | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function toggleActive(courier: Courier) {
    setBusyId(courier.id);
    try {
      await updateCourier(tenantId, courier.id, { active: !courier.active });
      toast(
        "success",
        courier.active
          ? `${courier.name} desativado: some das opções de atribuição.`
          : `${courier.name} reativado.`,
      );
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="card" aria-label="Entregadores">
      <div className="card-head-row">
        <h2>
          <Icon name="delivery" size={20} /> Entregadores
        </h2>
        {writable && (
          <button
            type="button"
            className="button button-primary button-small"
            onClick={() => setEditing("new")}
          >
            <Icon name="plus" size={16} /> Novo entregador
          </button>
        )}
      </div>
      {!writable && <ReadOnlyNotice />}
      {couriers.length === 0 ? (
        <EmptyState
          icon="delivery"
          title="Nenhum entregador cadastrado"
          message="Cadastre quem faz as entregas para atribuir cada pedido a uma pessoa no quadro."
          action={
            writable ? (
              <button
                type="button"
                className="button button-primary"
                onClick={() => setEditing("new")}
              >
                <Icon name="plus" size={17} /> Cadastrar entregador
              </button>
            ) : undefined
          }
        />
      ) : (
        <ul className="item-list">
          {couriers.map((courier) => (
            <li
              key={courier.id}
              className={`item-row${courier.active ? "" : " item-inactive"}`}
            >
              <div className="item-main">
                <strong>{courier.name}</strong>
                <span className="item-meta">
                  {courier.phone || "Sem telefone cadastrado"}
                </span>
              </div>
              <span className={`badge ${courier.active ? "badge-on" : "badge-off"}`}>
                {courier.active ? "Ativo" : "Inativo"}
              </span>
              {writable && (
                <div className="item-actions">
                  <button
                    type="button"
                    className="button button-secondary button-small"
                    onClick={() => setEditing(courier)}
                  >
                    <Icon name="edit" size={15} /> Editar
                  </button>
                  <button
                    type="button"
                    className="button button-ghost button-small"
                    disabled={busyId === courier.id}
                    onClick={() => void toggleActive(courier)}
                  >
                    {courier.active ? "Desativar" : "Reativar"}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <CourierModal
          tenantId={tenantId}
          courier={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

function CourierModal({
  tenantId,
  courier,
  onClose,
  onSaved,
}: {
  tenantId: string;
  courier: Courier | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(courier?.name ?? "");
  const [phone, setPhone] = useState(courier?.phone ?? "");
  const [active, setActive] = useState(courier?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Dê um nome ao entregador.");
    const input: CourierInput = {
      name: name.trim(),
      phone: phone.trim() || null,
      active,
    };
    setBusy(true);
    setError(null);
    try {
      if (courier) await updateCourier(tenantId, courier.id, input);
      else await createCourier(tenantId, input);
      toast("success", courier ? "Entregador atualizado." : "Entregador cadastrado.");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={courier ? "Editar entregador" : "Novo entregador"} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Nome</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
            placeholder="Ex.: Carlos motoboy"
          />
        </label>
        <label className="field">
          <span>Telefone / WhatsApp</span>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            inputMode="tel"
            placeholder="(11) 99999-9999"
          />
        </label>
        <Switch
          label="Ativo"
          hint="Entregador ativo aparece nas opções de atribuição do quadro."
          checked={active}
          onChange={setActive}
        />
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
            {busy ? "Salvando…" : courier ? "Salvar" : "Cadastrar"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---- Clientes ----

function CustomersTab({
  tenantId, writable,
}: {
  tenantId: string;
  /** Dono/gerente: pode exportar/anonimizar dados do cliente (LGPD). */
  writable: boolean;
}) {
  const toast = useToast();
  const [customers, setCustomers] = useState<DeliveryCustomer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [anonymizing, setAnonymizing] =
    useState<DeliveryCustomer | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleExport(customer: DeliveryCustomer) {
    setBusyId(customer.id);
    try {
      const data = await exportDeliveryCustomer(tenantId, customer.id);
      const url = URL.createObjectURL(new Blob(
        [JSON.stringify(data, null, 2)],
        { type: "application/json;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `cliente-${customer.id}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("success", "Dados do cliente exportados (JSON).");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleAnonymize() {
    if (!anonymizing) return;
    setBusyId(anonymizing.id);
    try {
      await anonymizeDeliveryCustomer(tenantId, anonymizing.id);
      toast("success",
        "Cliente anonimizado: nome, telefone e endereço removidos.");
      setAnonymizing(null);
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  const load = useCallback(async () => {
    try {
      setCustomers(await listDeliveryCustomers(tenantId));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = (customers ?? []).filter((customer) => {
    const term = search.trim().toLowerCase();
    if (!term) return true;
    return [customer.name, customer.phone, customer.neighborhood]
      .filter(Boolean)
      .some((value) => value!.toLowerCase().includes(term));
  });

  if (error && !customers) {
    return <ErrorState message={error} onRetry={() => void load()} />;
  }
  if (!customers) return <Loading label="Carregando os clientes do delivery…" />;

  return (
    <section className="card" aria-label="Clientes do delivery">
      <div className="card-head-row">
        <h2>
          <Icon name="users" size={20} /> Clientes
        </h2>
        <span className="badge badge-status">{customers.length}</span>
      </div>
      {customers.length === 0 ? (
        <EmptyState
          icon="users"
          title="Nenhum cliente ainda"
          message="Quem pedir pelo delivery aparece aqui com telefone, bairro e histórico de pedidos."
        />
      ) : (
        <>
          <label className="field">
            <span className="sr-only">Buscar cliente</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome, telefone ou bairro…"
              type="search"
            />
          </label>
          {visible.length === 0 ? (
            <p className="muted">Nenhum cliente bate com “{search}”.</p>
          ) : (
            <ul className="item-list">
              {visible.map((customer) => (
                <li key={customer.id} className="item-row">
                  <div className="item-main">
                    <strong>{customer.name}</strong>
                    <span className="item-meta">
                      {[
                        customer.phone,
                        customer.neighborhood,
                        customer.addressText,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Sem contato cadastrado"}
                    </span>
                  </div>
                  {writable && (
                    <div className="page-actions">
                      <button
                        type="button"
                        className="button button-ghost button-small"
                        disabled={busyId !== null}
                        onClick={() => void handleExport(customer)}
                      >
                        Exportar dados
                      </button>
                      <button
                        type="button"
                        className="button button-ghost button-small"
                        disabled={busyId !== null}
                        onClick={() => setAnonymizing(customer)}
                      >
                        Anonimizar
                      </button>
                    </div>
                  )}
                  <div className="delivery-customer-stats">
                    {customer.ordersCount !== null && (
                      <span className="badge badge-status">
                        {customer.ordersCount}{" "}
                        {customer.ordersCount === 1 ? "pedido" : "pedidos"}
                      </span>
                    )}
                    {customer.totalSpentCents !== null && (
                      <strong>{formatPrice(customer.totalSpentCents)}</strong>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {anonymizing && (
        <ConfirmDialog
          title="Anonimizar cliente"
          message={
            `Remover nome, telefone e endereço de “${anonymizing.name}” ` +
            "e dos pedidos dele? Isso é irreversível (LGPD). " +
            "Valores e histórico de vendas continuam nos relatórios."
          }
          confirmLabel="Anonimizar"
          busyLabel="Anonimizando…"
          busy={busyId !== null}
          onConfirm={() => void handleAnonymize()}
          onClose={() => setAnonymizing(null)}
        />
      )}
    </section>
  );
}
