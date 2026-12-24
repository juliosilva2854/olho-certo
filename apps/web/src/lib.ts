// Utilidades de formatação (dinheiro sempre em centavos inteiros).
// Datas/horas do negócio são exibidas no fuso da casa
// (America/Sao_Paulo), não no fuso do aparelho de quem olha: um dono
// viajando não pode ver a venda de ontem à noite como "hoje".

export const BUSINESS_TIME_ZONE = "America/Sao_Paulo";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function formatPrice(priceCents: number): string {
  return brl.format(priceCents / 100);
}

/** Centavos -> texto editável "12,90" (sem o R$). */
export function centsToInput(priceCents: number): string {
  return (priceCents / 100).toFixed(2).replace(".", ",");
}

/**
 * Texto digitado -> centavos. Aceita "12,90", "12.90", "1.234,56",
 * "R$ 12,90" e "12". Retorna null se não for um valor válido >= 0.
 */
export function parsePriceToCents(raw: string): number | null {
  const cleaned = raw.replace(/[R$\s]/g, "");
  if (!cleaned) return null;
  let normalized: string;
  if (cleaned.includes(",")) {
    // Vírgula é o separador decimal; pontos são milhar.
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else {
    normalized = cleaned;
  }
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Percentual digitado ("10", "7,5") -> número. Null se inválido. */
export function parsePercent(raw: string): number | null {
  const cleaned = raw.trim().replace("%", "").replace(",", ".");
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** Segundos decorridos desde um ISO, nunca negativo. */
export function elapsedSecondsSince(iso: string, nowMs: number): number {
  const start = Date.parse(iso);
  if (Number.isNaN(start)) return 0;
  return Math.max(0, Math.floor((nowMs - start) / 1000));
}

/** 45 -> "45s", 754 -> "12min 34s", 3900 -> "1h 05min". */
export function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  if (s < 60) return `${s}s`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes}min ${String(s % 60).padStart(2, "0")}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}min`;
}

/** ISO -> "14:32" (hora da casa, America/Sao_Paulo). */
export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit", minute: "2-digit", timeZone: BUSINESS_TIME_ZONE,
  });
}

/** ISO -> "22/12 14:32" (fuso da casa). */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const day = date.toLocaleDateString("pt-BR", {
    day: "2-digit", month: "2-digit", timeZone: BUSINESS_TIME_ZONE,
  });
  return `${day} ${formatTime(iso)}`;
}

/**
 * ISO ou data pura -> "22/12/2026". Data pura ("2026-12-23", ex.:
 * vencimento) é o dia do calendário, sem fuso: NÃO passa por Date
 * UTC (que em São Paulo voltaria para 22/12).
 */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const pure = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (pure) return `${pure[3]}/${pure[2]}/${pure[1]}`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: BUSINESS_TIME_ZONE,
  });
}

/** Hoje na casa como "YYYY-MM-DD" (America/Sao_Paulo). */
export function businessToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** 7.5 -> "7,5%", 10 -> "10%", 0.25 -> "0,25%" (sem zero à toa). */
export function formatPercent(value: number): string {
  const formatted = value.toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  return `${formatted}%`;
}

/** 1, "mesa", "mesas" -> "1 mesa"; 3 -> "3 mesas". */
export function plural(
  count: number,
  singular: string,
  pluralForm: string,
): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** 12.34 -> "+12,3%", -5 -> "−5,0%", 0 -> "0,0%". */
export function formatChangePct(pct: number): string {
  const formatted = Math.abs(pct).toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  if (pct > 0) return `+${formatted}%`;
  if (pct < 0) return `−${formatted}%`;
  return "0,0%";
}

/**
 * Copia texto para a área de transferência. Clipboard API exige contexto
 * seguro; em http fora de localhost cai para o textarea temporário.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      textarea.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/**
 * URL de imagem vinda de cadastro (logo/foto/snapshot): só http(s)
 * ou caminho relativo da própria origem. Barra javascript:, data:
 * (SVG com script), blob: de terceiros e protocol-relative (//host)
 * mesmo se um registro antigo/importado escapar da validação da API
 * — defesa em profundidade contra XSS armazenado via image_url.
 * Retorna null p/ o componente cair no placeholder/iniciais.
 */
export function safeImageUrl(
  value: string | null | undefined,
): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//"))
    return trimmed;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:"
      ? trimmed : null;
  } catch {
    return null;
  }
}

// ---- Reservas/fila: datas no fuso configurado da casa ----

/** "YYYY-MM-DD" de um instante no fuso informado. */
export function dateStrInTz(date: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Soma dias a "YYYY-MM-DD" (calendário puro, sem fuso). */
export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number) as
    [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function tzOffsetMs(date: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"), get("month") - 1, get("day"),
    get("hour") % 24, get("minute"), get("second"));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Valor de <input type="datetime-local"> ("YYYY-MM-DDTHH:MM")
 * interpretado no fuso da casa -> ISO UTC p/ a API.
 */
export function zonedLocalInputToIso(value: string, tz: string): string {
  const [datePart, timePart] = value.split("T");
  const [y, m, d] = (datePart ?? "").split("-").map(Number) as
    [number, number, number];
  const [hh, mm] = (timePart ?? "00:00").split(":").map(Number) as
    [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let utc = guess - tzOffsetMs(new Date(guess), tz);
  utc = guess - tzOffsetMs(new Date(utc), tz);
  return new Date(utc).toISOString();
}

/** ISO UTC -> valor de datetime-local no fuso da casa. */
export function isoToZonedLocalInput(iso: string, tz: string): string {
  const date = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}` +
    `T${get("hour")}:${get("minute")}`;
}

/** Telefone só dígitos -> "(11) 98765-4321" (ou como veio). */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return "—";
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 11)
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10)
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return phone;
}
