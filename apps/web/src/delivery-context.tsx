// Delivery em nível de shell: alimenta o badge do menu (pedidos ativos)
// e o toast de pedido novo, mesmo com a pessoa em outra tela. A operação
// completa fica na tela Delivery; aqui só contagem + aviso.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "./auth";
import { useToast } from "./components";
import { useTenantEvents, type TenantEvent } from "./realtime";
import { listDeliveryOrders } from "./resources";
import {
  DELIVERY_ACTIVE_STATUSES,
  DELIVERY_CHANNEL_LABELS,
} from "./types";

interface DeliveryState {
  /** Pedidos em aberto (recebido → saiu para entrega). */
  activeCount: number;
  /** Pedidos aguardando aceite. */
  receivedCount: number;
  reload: () => void;
}

const EMPTY: DeliveryState = {
  activeCount: 0,
  receivedCount: 0,
  reload: () => undefined,
};

const DeliveryContext = createContext<DeliveryState>(EMPTY);

export function useDeliveryBadge(): DeliveryState {
  return useContext(DeliveryContext);
}

export function DeliveryProvider({ children }: { children: ReactNode }) {
  const { activeTenant, activeTenantSuspended } = useAuth();
  const toast = useToast();
  // Cozinha não opera delivery (API recusa): nem badge nem polling.
  const tenantId =
    activeTenant && !activeTenantSuspended &&
    activeTenant.role !== "kitchen"
      ? activeTenant.id : undefined;

  const [activeCount, setActiveCount] = useState(0);
  const [receivedCount, setReceivedCount] = useState(0);
  const lastLoadAt = useRef(0);
  const knownReceivedIds = useRef<Set<string> | null>(null);

  const load = useCallback(
    async (force = false) => {
      if (!tenantId) return;
      const now = Date.now();
      // Eventos do tenant são frequentes; delivery.updated força na hora.
      if (!force && now - lastLoadAt.current < 8000) return;
      lastLoadAt.current = now;
      try {
        const orders = await listDeliveryOrders(tenantId);
        const active = orders.filter((order) =>
          DELIVERY_ACTIVE_STATUSES.includes(order.status),
        );
        const received = active.filter((order) => order.status === "received");
        setActiveCount(active.length);
        setReceivedCount(received.length);
        // Toast só para pedido recebido que ainda não conhecíamos
        // (a primeira carga apenas memoriza, sem avisar o passado).
        if (knownReceivedIds.current) {
          for (const order of received) {
            if (!knownReceivedIds.current.has(order.id)) {
              toast(
                "warning",
                `Novo pedido de delivery (${DELIVERY_CHANNEL_LABELS[order.channelType]})${
                  order.customerName ? ` — ${order.customerName}` : ""
                }. Veja na tela Delivery.`,
              );
            }
          }
        }
        knownReceivedIds.current = new Set(received.map((order) => order.id));
      } catch {
        // Badge degrada em silêncio: a tela Delivery mostra o erro.
      }
    },
    [tenantId, toast],
  );

  useEffect(() => {
    setActiveCount(0);
    setReceivedCount(0);
    knownReceivedIds.current = null;
    lastLoadAt.current = 0;
    void load(true);
  }, [load]);

  const handleEvent = useCallback(
    (event: TenantEvent) => {
      if (event.type !== "delivery.updated") return;
      // Payload real da API: { deliveryOrderId, orderId } (sem status
      // nem canal). A recarga abaixo detecta pedido novo recebido e
      // dispara o toast com dedupe por id.
      void load(true);
    },
    [load, toast],
  );

  useTenantEvents(tenantId, {
    onRefresh: () => void load(false),
    onEvent: handleEvent,
  });

  const value = useMemo<DeliveryState>(
    () => ({ activeCount, receivedCount, reload: () => void load(true) }),
    [activeCount, receivedCount, load],
  );

  return (
    <DeliveryContext.Provider value={value}>{children}</DeliveryContext.Provider>
  );
}
