import { randomBytes } from "node:crypto";
import type {
  DeliveryChannelConfig, DeliveryFulfillment, DeliveryStatus,
} from "./store.js";

/**
 * Regras puras do delivery (fase 6), compartilhadas por rotas e pelos
 * dois stores: máquina de estados, horário de funcionamento do link
 * público, taxa por bairro e código de referência.
 *
 * Máquina de estados do pedido de delivery:
 *   received -> accepted -> preparing -> ready -> dispatched -> delivered
 *   received/accepted/preparing -> cancelled (recusar = cancelar de
 *   received). Retirada (pickup) pode ir de ready direto a delivered
 *   (cliente retirou; não há despacho). Qualquer outra transição é
 *   inválida (409 na API). delivered/cancelled são terminais.
 */
const NEXT: Record<DeliveryStatus, DeliveryStatus[]> = {
  received: ["accepted", "cancelled"],
  accepted: ["preparing", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["dispatched"],
  dispatched: ["delivered"],
  delivered: [],
  cancelled: [],
};

export function isValidDeliveryTransition(
  from: DeliveryStatus, to: DeliveryStatus,
  fulfillment: DeliveryFulfillment,
): boolean {
  if (from === "ready" && to === "delivered")
    return fulfillment === "pickup";
  return NEXT[from].includes(to);
}

/** Próximo estado do botão "avançar" (null = não avança daqui). */
export function nextDeliveryStatus(
  from: DeliveryStatus, fulfillment: DeliveryFulfillment,
): DeliveryStatus | null {
  switch (from) {
    case "accepted": return "preparing";
    case "preparing": return "ready";
    case "ready":
      return fulfillment === "pickup" ? "delivered" : "dispatched";
    case "dispatched": return "delivered";
    default: return null; // received exige aceitar; terminais não avançam
  }
}

/** Código curto de referência do pedido (ex.: OC-7K2P9Q). */
export function newDeliveryCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(6);
  let code = "";
  for (const b of bytes) code += alphabet[b % alphabet.length];
  return `OC-${code}`;
}

/** Telefone só com dígitos (chave do cliente); remove DDI 55 se vier. */
export function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.length > 11 && digits.startsWith("55"))
    digits = digits.slice(2);
  return digits;
}

const normalizeNeighborhood = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Taxa de entrega do bairro: casa deliveryFees (sem acento/caixa);
 * fora da lista vale defaultFeeCents; sem default = null (não atende).
 */
export function deliveryFeeForNeighborhood(
  config: DeliveryChannelConfig, neighborhood: string | null,
): number | null {
  if (neighborhood) {
    const wanted = normalizeNeighborhood(neighborhood);
    const zone = (config.deliveryFees ?? []).find(
      (z) => normalizeNeighborhood(z.neighborhood) === wanted);
    if (zone) return zone.feeCents;
  }
  return config.defaultFeeCents ?? null;
}

interface ZonedClock { weekday: number; minutes: number }

function zonedClock(date: Date, tz: string): ZonedClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, weekday: "short", hourCycle: "h23",
    hour: "2-digit", minute: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const weekdays: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  return {
    weekday: weekdays[get("weekday")] ?? 0,
    minutes: (Number(get("hour")) % 24) * 60 + Number(get("minute")),
  };
}

const parseHHMM = (value: string): number => {
  const [h, m] = value.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * Delivery próprio aberto agora? Canal desabilitado = fechado.
 * Sem openingHours (ausente/vazio) = sem restrição de horário.
 * Janela com close <= open vira a madrugada (ex.: 18:00–02:00 vale
 * na noite do weekday e na madrugada seguinte).
 */
export function isDeliveryOpen(
  config: DeliveryChannelConfig, enabled: boolean, now: Date,
): boolean {
  if (!enabled) return false;
  const hours = config.openingHours ?? [];
  if (hours.length === 0) return true;
  const tz = config.timezone ?? "America/Sao_Paulo";
  let clock: ZonedClock;
  try {
    clock = zonedClock(now, tz);
  } catch {
    clock = zonedClock(now, "America/Sao_Paulo");
  }
  for (const window of hours) {
    const open = parseHHMM(window.open);
    const close = parseHHMM(window.close);
    if (close > open) {
      if (window.weekday === clock.weekday &&
          clock.minutes >= open && clock.minutes < close)
        return true;
    } else {
      // Vira a madrugada: noite do weekday ou madrugada do dia seguinte.
      if (window.weekday === clock.weekday && clock.minutes >= open)
        return true;
      if ((window.weekday + 1) % 7 === clock.weekday &&
          clock.minutes < close)
        return true;
    }
  }
  return false;
}

/** Arredonda quantidade de estoque p/ 3 casas (numeric(14,3)). */
export const roundQty = (value: number) =>
  Math.round(value * 1000) / 1000;
