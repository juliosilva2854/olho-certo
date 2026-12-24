// Núcleo puro da seleção de adicionais/combo/pizza (0016), sem
// React: estado das escolhas, preço estimado (espelho da regra do
// servidor — quem precifica de verdade é a API), validação
// obrigatório/min/max e resumo p/ carrinho/offline. Testado em
// apps/web/test/item-options-core.test.ts.

import type {
  ItemSelection, PizzaPricingMode, Product, PublicProduct,
} from "./types";

export type ConfigurableProduct = Product | PublicProduct;

export interface SelectionState {
  /** optionId -> quantidade escolhida. */
  modifiers: Record<string, number>;
  /** slotId -> productId -> quantidade escolhida. */
  comboChoices: Record<string, Record<string, number>>;
  /** Segundo sabor (meio a meio); null = pizza inteira. */
  pizzaSecondId: string | null;
  firstNote: string;
  secondNote: string;
}

export const emptySelectionState = (): SelectionState => ({
  modifiers: {},
  comboChoices: {},
  pizzaSecondId: null,
  firstNote: "",
  secondNote: "",
});

/** Produto pede tela de opções? (grupo, combo c/ slot ou pizza) */
export function productNeedsOptions(
  product: ConfigurableProduct,
): boolean {
  if ((product.modifierGroups ?? []).length > 0) return true;
  if (product.kind === "pizza") return true;
  if (product.kind === "combo" &&
      (product.combo?.slots.length ?? 0) > 0) return true;
  return false;
}

const groupMin = (required: boolean, minSelect: number) =>
  Math.max(minSelect, required ? 1 : 0);

/** Primeira pendência da seleção, ou null se pode lançar. */
export function validateSelection(
  product: ConfigurableProduct,
  state: SelectionState,
): string | null {
  for (const group of product.modifierGroups ?? []) {
    const count = group.options.reduce(
      (sum, o) => sum + (state.modifiers[o.id] ?? 0), 0);
    const min = groupMin(group.required, group.minSelect);
    if (count < min)
      return `"${group.name}" é obrigatório: escolha pelo menos ${min}.`;
    if (group.maxSelect !== null && count > group.maxSelect)
      return `"${group.name}" aceita no máximo ${group.maxSelect}.`;
  }
  if (product.kind === "combo") {
    for (const slot of product.combo?.slots ?? []) {
      const count = Object.values(state.comboChoices[slot.id] ?? {})
        .reduce((sum, qty) => sum + qty, 0);
      const min = groupMin(slot.required, slot.minSelect);
      if (count < min)
        return `"${slot.name}" é obrigatório: escolha pelo menos ${min}.`;
      if (slot.maxSelect !== null && count > slot.maxSelect)
        return `"${slot.name}" aceita no máximo ${slot.maxSelect}.`;
    }
  }
  return null;
}

/** Payload p/ API (só ids/qtd); undefined = item sem escolhas. */
export function buildSelection(
  product: ConfigurableProduct,
  state: SelectionState,
): ItemSelection | undefined {
  const modifiers = Object.entries(state.modifiers)
    .filter(([, qty]) => qty > 0)
    .map(([optionId, quantity]) => ({ optionId, quantity }));
  const comboChoices = Object.entries(state.comboChoices)
    .flatMap(([slotId, byProduct]) =>
      Object.entries(byProduct)
        .filter(([, qty]) => qty > 0)
        .map(([productId, quantity]) => ({ slotId, productId, quantity })));
  const pizza = product.kind === "pizza" && state.pizzaSecondId
    ? {
        secondFlavorProductId: state.pizzaSecondId,
        ...(state.firstNote.trim()
          ? { firstNote: state.firstNote.trim() } : {}),
        ...(state.secondNote.trim()
          ? { secondNote: state.secondNote.trim() } : {}),
      }
    : undefined;
  if (modifiers.length === 0 && comboChoices.length === 0 && !pizza)
    return undefined;
  return {
    ...(modifiers.length > 0 ? { modifiers } : {}),
    ...(comboChoices.length > 0 ? { comboChoices } : {}),
    ...(pizza ? { pizza } : {}),
  };
}

/**
 * Preço estimado por unidade, espelhando o servidor: base
 * (produto/combo fechado/pizza maior ou média) + adicionais +
 * extras do combo. Só exibição/carrinho — a API recalcula.
 */
export function estimateUnitPriceCents(
  product: ConfigurableProduct,
  state: SelectionState,
  flavors: ConfigurableProduct[],
  tenantPizzaMode: PizzaPricingMode = "highest",
): number {
  let base = product.priceCents;
  if (product.kind === "pizza" && state.pizzaSecondId) {
    const second = flavors.find((f) => f.id === state.pizzaSecondId);
    if (second) {
      const mode = product.pizzaPricingMode ?? tenantPizzaMode;
      base = mode === "average"
        ? Math.ceil((product.priceCents + second.priceCents) / 2)
        : Math.max(product.priceCents, second.priceCents);
    }
  }
  let extras = 0;
  for (const group of product.modifierGroups ?? [])
    for (const option of group.options)
      extras += option.priceCents * (state.modifiers[option.id] ?? 0);
  if (product.kind === "combo") {
    for (const slot of product.combo?.slots ?? [])
      for (const option of slot.options) {
        const qty = state.comboChoices[slot.id]
          ?.[option.componentProductId] ?? 0;
        extras += option.extraPriceCents * qty;
      }
  }
  return base + extras;
}

/** Resumo curto das escolhas ("Bacon, Queijo · 1/2 Calabresa"). */
export function selectionSummary(
  product: ConfigurableProduct,
  state: SelectionState,
  flavors: ConfigurableProduct[],
): string {
  const parts: string[] = [];
  if (product.kind === "pizza" && state.pizzaSecondId) {
    const second = flavors.find((f) => f.id === state.pizzaSecondId);
    if (second) parts.push(`1/2 ${product.name} + 1/2 ${second.name}`);
  }
  if (product.kind === "combo") {
    for (const slot of product.combo?.slots ?? [])
      for (const option of slot.options) {
        const qty = state.comboChoices[slot.id]
          ?.[option.componentProductId] ?? 0;
        if (qty > 0)
          parts.push(qty > 1
            ? `${qty}× ${option.componentName}`
            : option.componentName);
      }
  }
  for (const group of product.modifierGroups ?? [])
    for (const option of group.options) {
      const qty = state.modifiers[option.id] ?? 0;
      if (qty > 0)
        parts.push(qty > 1 ? `${qty}× ${option.name}` : option.name);
    }
  return parts.join(", ");
}

/** Linhas de detalhe de um item lançado (snapshot) p/ exibição. */
export function itemDetailLines(item: {
  modifiers?: Array<{ optionName: string; quantity: number }>;
  components?: Array<{
    kind: string; slotName: string | null; productName: string;
    quantity: number; note: string;
  }>;
}): string[] {
  const lines: string[] = [];
  for (const comp of item.components ?? []) {
    lines.push(comp.kind === "pizza_half"
      ? `1/2 ${comp.productName}${comp.note ? ` (${comp.note})` : ""}`
      : `${comp.quantity}× ${comp.productName}` +
        (comp.slotName ? ` · ${comp.slotName}` : ""));
  }
  for (const mod of item.modifiers ?? [])
    lines.push(mod.quantity > 1
      ? `${mod.quantity}× ${mod.optionName}` : mod.optionName);
  return lines;
}
