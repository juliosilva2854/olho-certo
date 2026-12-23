// Utilidades de formatação (dinheiro sempre em centavos inteiros).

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
