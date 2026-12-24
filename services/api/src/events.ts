/**
 * Barramento de eventos em tempo real (SSE), em memória do processo.
 *
 * Fase 3 sem Redis: cada instância da API só entrega eventos aos clientes
 * conectados nela. Quando houver mais de uma instância, a evolução é
 * publicar os mesmos eventos num pub/sub (Redis) e cada instância
 * repassar aos seus assinantes — o contrato SSE não muda.
 */
export type EventType =
  | "order.updated" | "order.closed" | "order.cancelled"
  | "item.updated" | "table.updated" | "cash.updated"
  | "alert.call_waiter" | "alert.bill_requested"
  | "payment.updated" | "fiscal.updated" | "print.updated"
  // Câmeras/edge/alertas (migration 0008): o web recarrega alertas,
  // ocupação e câmeras ao receber estes eventos.
  | "alert.created" | "alert.updated"
  | "occupancy.updated" | "camera.updated"
  // Delivery/estoque (migration 0009).
  | "delivery.updated" | "stock.updated"
  // Reservas e fila de espera (migration 0017).
  | "reservation.updated" | "waitlist.updated";

export interface TenantEvent {
  type: EventType;
  tenantId: string;
  orderId?: string;
  tableId?: string;
  itemId?: string;
  paymentIntentId?: string;
  fiscalDocumentId?: string;
  printJobId?: string;
  alertId?: string;
  cameraId?: string;
  zoneId?: string;
  deliveryOrderId?: string;
  ingredientId?: string;
  reservationId?: string;
  waitlistEntryId?: string;
  at: string;
}

export type TenantEventIds = {
  orderId?: string; tableId?: string; itemId?: string;
  paymentIntentId?: string; fiscalDocumentId?: string; printJobId?: string;
  alertId?: string; cameraId?: string; zoneId?: string;
  deliveryOrderId?: string; ingredientId?: string;
  reservationId?: string; waitlistEntryId?: string;
};

type Listener = (event: TenantEvent) => void;

export class EventBus {
  private listeners = new Map<string, Set<Listener>>();

  subscribe(tenantId: string, listener: Listener): () => void {
    let set = this.listeners.get(tenantId);
    if (!set) {
      set = new Set();
      this.listeners.set(tenantId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(tenantId);
    };
  }

  emit(
    type: EventType,
    tenantId: string,
    ids: TenantEventIds = {},
  ): TenantEvent {
    const event: TenantEvent = {
      type, tenantId, ...ids, at: new Date().toISOString(),
    };
    for (const listener of this.listeners.get(tenantId) ?? []) {
      try {
        listener(event);
      } catch {
        // Assinante quebrado (socket fechado) não derruba o emissor.
      }
    }
    return event;
  }

  listenerCount(tenantId: string): number {
    return this.listeners.get(tenantId)?.size ?? 0;
  }
}
