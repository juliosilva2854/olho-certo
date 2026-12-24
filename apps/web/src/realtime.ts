// Tempo real por estabelecimento (SSE).
//
// Fluxo: POST /tenants/:id/events/ticket (autenticado) -> EventSource em
// /tenants/:id/events?ticket=... (EventSource não manda header, por isso
// o ticket de curta duração). Ao cair, reconecta com ticket novo e
// backoff; enquanto estiver fora, chama onRefresh a cada 15s (polling de
// reserva) para a tela nunca ficar congelada. Eventos de dados disparam
// onRefresh com debounce; alertas (chamar garçom / pedir conta) vão para
// onAlert na hora, para o toast aparecer sem esperar o recarregamento.

import { useEffect, useRef, useState } from "react";
import { API_URL } from "./api";
import { createEventsTicket } from "./resources";

export const TENANT_EVENT_TYPES = [
  "order.updated",
  "order.closed",
  "order.cancelled",
  "item.updated",
  "table.updated",
  "cash.updated",
  "alert.call_waiter",
  "alert.bill_requested",
  // Fase 4: pagamento eletrônico, fiscal e impressão.
  "payment.updated",
  "fiscal.updated",
  "print.updated",
  // Câmeras e alertas: alerta novo/atualizado, ocupação e câmera.
  "alert.created",
  "alert.updated",
  "occupancy.updated",
  "camera.updated",
  // Fase 6: delivery (novo pedido / mudança de status) e estoque.
  // (Não há evento financeiro na API: a tela recarrega no polling.)
  "delivery.updated",
  "stock.updated",
  // Reservas e fila de espera (0017).
  "reservation.updated",
  "waitlist.updated",
] as const;

export type TenantEventType = (typeof TENANT_EVENT_TYPES)[number];

export interface TenantEvent {
  type: TenantEventType;
  data: Record<string, unknown>;
}

interface UseTenantEventsOptions {
  /** Recarregar os dados da tela (debounce de 350ms já aplicado). */
  onRefresh: () => void;
  /** Alerta imediato (alert.call_waiter / alert.bill_requested). */
  onAlert?: (event: TenantEvent) => void;
  /**
   * Todo evento de dados, na hora (sem debounce). O payload da fase 4 pode
   * trazer paymentIntentId / fiscalDocumentId / printJobId / orderId.
   */
  onEvent?: (event: TenantEvent) => void;
}

const POLL_MS = 15_000;
const DEBOUNCE_MS = 350;
const MAX_BACKOFF_MS = 30_000;

/** Mensagem amigável de um alerta, aproveitando a mesa se o payload trouxer. */
export function alertMessage(event: TenantEvent): string {
  const label = pickTableLabel(event.data);
  const where = label ? ` — ${label}` : "";
  return event.type === "alert.bill_requested"
    ? `Conta pedida pelo QR${where}.`
    : `Garçom chamado pelo QR${where}.`;
}

function pickTableLabel(data: Record<string, unknown>): string | null {
  const direct = data.tableLabel ?? data.label;
  if (typeof direct === "string" && direct) return direct;
  for (const key of ["order", "table"]) {
    const nested = data[key];
    if (nested && typeof nested === "object") {
      const label =
        (nested as Record<string, unknown>).tableLabel ??
        (nested as Record<string, unknown>).label;
      if (typeof label === "string" && label) return label;
    }
  }
  return null;
}

function parseEventData(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Assina os eventos do tenant enquanto o componente estiver montado.
 * Retorna se o SSE está conectado (para o indicador "Tempo real").
 */
export function useTenantEvents(
  tenantId: string | undefined,
  options: UseTenantEventsOptions,
): boolean {
  const [connected, setConnected] = useState(false);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    let source: EventSource | null = null;
    let debounceTimer: number | undefined;
    let reconnectTimer: number | undefined;
    let pollTimer: number | undefined;
    let backoffMs = 2_000;

    const scheduleRefresh = () => {
      window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        if (!cancelled) optionsRef.current.onRefresh();
      }, DEBOUNCE_MS);
    };

    const startPolling = () => {
      if (pollTimer !== undefined) return;
      pollTimer = window.setInterval(() => {
        if (!cancelled) optionsRef.current.onRefresh();
      }, POLL_MS);
    };

    const stopPolling = () => {
      window.clearInterval(pollTimer);
      pollTimer = undefined;
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      setConnected(false);
      startPolling();
      window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(() => {
        backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
        void connect();
      }, backoffMs);
    };

    const handleEvent = (type: TenantEventType) => (e: MessageEvent) => {
      if (cancelled) return;
      const event: TenantEvent = {
        type,
        data: parseEventData(typeof e.data === "string" ? e.data : ""),
      };
      if (type === "alert.call_waiter" || type === "alert.bill_requested") {
        optionsRef.current.onAlert?.(event);
      }
      optionsRef.current.onEvent?.(event);
      scheduleRefresh();
    };

    async function connect() {
      if (cancelled || !tenantId) return;
      let ticket: string;
      try {
        ({ ticket } = await createEventsTicket(tenantId));
      } catch {
        scheduleReconnect();
        return;
      }
      if (cancelled) return;
      source?.close();
      source = new EventSource(
        `${API_URL}/tenants/${tenantId}/events?ticket=${encodeURIComponent(ticket)}`,
      );
      source.onopen = () => {
        if (cancelled) return;
        backoffMs = 2_000;
        setConnected(true);
        stopPolling();
        // Recarrega ao (re)conectar para cobrir eventos perdidos fora do ar.
        scheduleRefresh();
      };
      source.onerror = () => {
        // Fecha para não deixar o EventSource reusar o ticket vencido;
        // a reconexão manual pede um ticket novo.
        source?.close();
        source = null;
        scheduleReconnect();
      };
      for (const type of TENANT_EVENT_TYPES) {
        source.addEventListener(type, handleEvent(type));
      }
    }

    void connect();

    return () => {
      cancelled = true;
      source?.close();
      window.clearTimeout(debounceTimer);
      window.clearTimeout(reconnectTimer);
      stopPolling();
    };
  }, [tenantId]);

  return connected;
}
