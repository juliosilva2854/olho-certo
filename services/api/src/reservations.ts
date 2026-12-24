/**
 * Regras puras de reservas e fila de espera (migration 0017),
 * compartilhadas pelas rotas e pelos dois stores: defaults da
 * configuração, capacidade por janela, grade de horários no fuso do
 * estabelecimento, antecedência, posição/estimativa da fila e o
 * adaptador SIMULADO de avisos ao cliente (confirmação/lembrete/
 * chamada registrados em guest_notifications — nada é enviado de
 * verdade nesta fase, como Pix/TEF/fiscal sandbox).
 */
import { randomBytes } from "node:crypto";
import { addDaysToDateStr, zonedDateStr } from "./finance.js";
import type {
  GuestNotification, GuestNotificationKind, Reservation,
  ReservationSettings, Store, WaitlistEntry,
} from "./store.js";

/** Defaults sem linha gravada (espelham a migration 0017). */
export const reservationSettingsDefaults = (
  tenantId: string,
): Omit<ReservationSettings, "updatedAt"> => ({
  tenantId,
  reservationsEnabled: true,
  waitlistEnabled: true,
  autoConfirm: true,
  capacityPeople: 40,
  slotMinutes: 30,
  opensAt: "10:00",
  closesAt: "23:00",
  timezone: "America/Sao_Paulo",
  minAdvanceMinutes: 60,
  maxAdvanceDays: 30,
  durationMinutes: 120,
  toleranceMinutes: 15,
  maxPartySize: 12,
  reminderMinutesBefore: 120,
  waitlistAvgTurnMinutes: 60,
  publicTokenHash: null,
});

export type ReservationConfig = Omit<ReservationSettings, "updatedAt">;

/** Código curto de referência (R-7K2P9Q / F-7K2P9Q); não é credencial. */
export function newGuestCode(prefix: "R" | "F"): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(6);
  let code = "";
  for (const b of bytes) code += alphabet[b % alphabet.length];
  return `${prefix}-${code}`;
}

const MINUTE_MS = 60_000;

/**
 * Pessoas já segurando lugar na janela [start, start+duração):
 * reservas ativas (pendente + confirmada — pendente segura o lugar
 * até a equipe confirmar/recusar) cuja própria janela sobrepõe.
 */
export function occupiedPeopleInWindow(
  reservations: Reservation[],
  start: Date,
  durationMinutes: number,
  excludeReservationId?: string,
): number {
  const startMs = start.getTime();
  const endMs = startMs + durationMinutes * MINUTE_MS;
  let total = 0;
  for (const r of reservations) {
    if (r.status !== "pendente" && r.status !== "confirmada") continue;
    if (excludeReservationId && r.id === excludeReservationId) continue;
    const rStart = r.reservedAt.getTime();
    const rEnd = rStart + durationMinutes * MINUTE_MS;
    if (rStart < endMs && startMs < rEnd) total += r.partySize;
  }
  return total;
}

export function remainingCapacity(
  config: ReservationConfig,
  reservations: Reservation[],
  start: Date,
  excludeReservationId?: string,
): number {
  return Math.max(0, config.capacityPeople - occupiedPeopleInWindow(
    reservations, start, config.durationMinutes, excludeReservationId));
}

// ---- Horários no fuso do estabelecimento ----

function tzOffsetMs(date: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"), get("month") - 1, get("day"),
    get("hour") % 24, get("minute"), get("second"));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Instante UTC de "YYYY-MM-DD" + "HH:MM" no fuso (mesma técnica do finance). */
export function zonedDateTimeUtc(
  dateStr: string, hhmm: string, tz: string,
): Date {
  const [y, m, d] = dateStr.split("-").map(Number) as
    [number, number, number];
  const [hh, mm] = hhmm.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let utc = guess - tzOffsetMs(new Date(guess), tz);
  utc = guess - tzOffsetMs(new Date(utc), tz);
  return new Date(utc);
}

/** "HH:MM" de um instante no fuso. */
export function zonedTimeStr(date: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("hour")}:${get("minute")}`;
}

const hhmmToMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
};
const minutesToHhmm = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:` +
  `${String(minutes % 60).padStart(2, "0")}`;

export interface AvailabilitySlot {
  /** "HH:MM" no fuso da casa. */
  time: string;
  startsAt: Date;
  remainingPeople: number;
  available: boolean;
  /** Motivo quando indisponível (passado/antecedência/lotado). */
  reason: "past" | "min_advance" | "full" | null;
}

/**
 * Grade de horários de um dia: de opensAt até closesAt (último
 * início antes do fechamento), passo slotMinutes, com a capacidade
 * restante real de cada janela. Horário passado ou dentro da
 * antecedência mínima vem marcado indisponível (a tela mostra
 * cinza, não some com o horário).
 */
export function availabilitySlots(
  config: ReservationConfig,
  dateStr: string,
  reservations: Reservation[],
  partySize: number,
  now: Date,
): AvailabilitySlot[] {
  const openMin = hhmmToMinutes(config.opensAt);
  const closeMin = hhmmToMinutes(config.closesAt);
  const slots: AvailabilitySlot[] = [];
  for (let min = openMin; min < closeMin; min += config.slotMinutes) {
    const time = minutesToHhmm(min);
    const startsAt = zonedDateTimeUtc(dateStr, time, config.timezone);
    const remaining = remainingCapacity(config, reservations, startsAt);
    let reason: AvailabilitySlot["reason"] = null;
    if (startsAt.getTime() <= now.getTime()) reason = "past";
    else if (startsAt.getTime() <
             now.getTime() + config.minAdvanceMinutes * MINUTE_MS)
      reason = "min_advance";
    else if (remaining < partySize) reason = "full";
    slots.push({
      time, startsAt, remainingPeople: remaining,
      available: reason === null, reason,
    });
  }
  return slots;
}

/**
 * Valida o horário pedido no link público. Devolve a mensagem de
 * erro (400/409 na rota) ou null quando está tudo certo. A
 * capacidade em si é conferida de novo, atomicamente, no store.
 */
export function reservationTimeProblem(
  config: ReservationConfig,
  reservedAt: Date,
  now: Date,
): string | null {
  if (reservedAt.getTime() <= now.getTime())
    return "Escolha um horário no futuro";
  if (reservedAt.getTime() <
      now.getTime() + config.minAdvanceMinutes * MINUTE_MS)
    return config.minAdvanceMinutes >= 60
      ? `Reservas pelo link precisam de pelo menos ` +
        `${Math.round(config.minAdvanceMinutes / 60 * 10) / 10} h ` +
        "de antecedência; ligue para a casa ou entre na fila"
      : `Reservas pelo link precisam de pelo menos ` +
        `${config.minAdvanceMinutes} min de antecedência`;
  const maxAt = now.getTime() + config.maxAdvanceDays * 24 * 3600 * 1000;
  if (reservedAt.getTime() > maxAt)
    return `Reservas pelo link abrem com até ${config.maxAdvanceDays} ` +
      "dias de antecedência";
  const time = zonedTimeStr(reservedAt, config.timezone);
  if (time < config.opensAt || time >= config.closesAt)
    return `Reservas das ${config.opensAt} às ${config.closesAt}`;
  // Grade do link público: início alinhado ao passo configurado.
  if (hhmmToMinutes(time) % config.slotMinutes !== 0 ||
      reservedAt.getUTCSeconds() !== 0)
    return "Escolha um dos horários oferecidos";
  return null;
}

/** Dia (no fuso da casa) está dentro da janela de antecedência? */
export function dateWithinAdvance(
  config: ReservationConfig, dateStr: string, now: Date,
): boolean {
  const today = zonedDateStr(now, config.timezone);
  const maxDate = addDaysToDateStr(today, config.maxAdvanceDays);
  return dateStr >= today && dateStr <= maxDate;
}

// ---- Fila de espera ----

/** Ordem de chegada estável (createdAt, depois id). */
export const byArrival = (
  a: WaitlistEntry, b: WaitlistEntry,
): number =>
  a.createdAt.getTime() - b.createdAt.getTime() ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Posição derivada: 1..n entre quem está aguardando; chamado não
 * tem posição (é a vez dele), sentado/cancelado também não.
 */
export function waitlistPositions(
  entries: WaitlistEntry[],
): Map<string, number> {
  const waiting = entries
    .filter((e) => e.status === "aguardando")
    .sort(byArrival);
  return new Map(waiting.map((e, i) => [e.id, i + 1]));
}

/**
 * Estimativa de espera (min): quem está na frente das mesas livres
 * entra já; o restante gira em paralelo nas mesas ativas, um giro
 * médio por rodada. Sem mesa cadastrada, fila anda um por giro.
 * É estimativa p/ a tela, não promessa.
 */
export function estimatedWaitMinutes(
  position: number,
  freeTables: number,
  activeTables: number,
  avgTurnMinutes: number,
): number {
  if (position <= 0) return 0;
  const ahead = Math.max(0, position - Math.max(0, freeTables));
  if (ahead === 0) return 0;
  const parallel = Math.max(1, activeTables);
  return Math.ceil(ahead / parallel) * avgTurnMinutes;
}

// ---- Adaptador simulado de avisos ao cliente ----

/**
 * Avisos de confirmação/lembrete/chamada. SIMULADO nesta fase:
 * grava em guest_notifications com a mensagem que seria enviada
 * (WhatsApp/SMS real entra depois por esta mesma interface, com
 * provedor configurado — nunca fingir envio).
 */
export class SimulatedGuestNotifier {
  readonly channel = "simulated" as const;

  private async record(
    store: Store, tenantId: string,
    input: {
      reservationId: string | null;
      waitlistEntryId: string | null;
      kind: GuestNotificationKind;
      phone: string | null;
      message: string;
      scheduledAt?: Date | null;
      now: Date;
    },
  ): Promise<GuestNotification> {
    const scheduledAt = input.scheduledAt ?? null;
    const due = scheduledAt === null ||
      scheduledAt.getTime() <= input.now.getTime();
    return store.createGuestNotification(tenantId, {
      reservationId: input.reservationId,
      waitlistEntryId: input.waitlistEntryId,
      kind: input.kind,
      status: due ? "recorded" : "scheduled",
      phone: input.phone,
      message: input.message,
      scheduledAt,
      recordedAt: due ? input.now : null,
    });
  }

  async reservationConfirmation(
    store: Store, tenantId: string, tenantName: string,
    reservation: Reservation, timezone: string, now: Date,
  ): Promise<GuestNotification> {
    const when = `${zonedDateStr(reservation.reservedAt, timezone)} ` +
      `às ${zonedTimeStr(reservation.reservedAt, timezone)}`;
    const statusText = reservation.status === "confirmada"
      ? "confirmada" : "recebida (aguardando confirmação da casa)";
    return this.record(store, tenantId, {
      reservationId: reservation.id, waitlistEntryId: null,
      kind: "confirmation", phone: reservation.phone,
      message: `Olá, ${reservation.customerName}! Sua reserva no ` +
        `${tenantName} para ${reservation.partySize} pessoa(s) em ` +
        `${when} foi ${statusText}. Código ${reservation.code}.`,
      now,
    });
  }

  /** Lembrete agendado p/ reservedAt - reminderMinutesBefore. */
  async reservationReminder(
    store: Store, tenantId: string, tenantName: string,
    reservation: Reservation, config: ReservationConfig, now: Date,
  ): Promise<GuestNotification | null> {
    if (config.reminderMinutesBefore <= 0) return null;
    const scheduledAt = new Date(
      reservation.reservedAt.getTime() -
        config.reminderMinutesBefore * MINUTE_MS);
    const when = `${zonedDateStr(reservation.reservedAt, config.timezone)} ` +
      `às ${zonedTimeStr(reservation.reservedAt, config.timezone)}`;
    return this.record(store, tenantId, {
      reservationId: reservation.id, waitlistEntryId: null,
      kind: "reminder", phone: reservation.phone,
      message: `Lembrete: sua reserva no ${tenantName} é em ${when} ` +
        `para ${reservation.partySize} pessoa(s) ` +
        `(código ${reservation.code}). Tolerância de ` +
        `${config.toleranceMinutes} min.`,
      scheduledAt, now,
    });
  }

  async waitlistCalled(
    store: Store, tenantId: string, tenantName: string,
    entry: WaitlistEntry, now: Date,
  ): Promise<GuestNotification> {
    return this.record(store, tenantId, {
      reservationId: null, waitlistEntryId: entry.id,
      kind: "called", phone: entry.phone,
      message: `${entry.customerName}, sua mesa no ${tenantName} ` +
        `está pronta! Procure a equipe (código ${entry.code}).`,
      now,
    });
  }
}
