// Seleção fluida de adicionais/combo/pizza (0016), compartilhada
// pelo PDV (OrderModal) e pelos cardápios mobile (QR/delivery).
// O estado vive aqui; o pai recebe seleção + preço estimado +
// validade a cada mudança. Quem valida/precifica de verdade é o
// servidor — isto é só a experiência de escolha.

import { useEffect, useMemo, useState } from "react";
import { QtyStepper } from "./components";
import { formatPrice } from "./lib";
import {
  buildSelection, emptySelectionState, estimateUnitPriceCents,
  selectionSummary, validateSelection,
  type ConfigurableProduct, type SelectionState,
} from "./item-options-core";
import type { ItemSelection, PizzaPricingMode } from "./types";

export interface SelectionResult {
  selection: ItemSelection | undefined;
  unitPriceCents: number;
  summary: string;
  error: string | null;
}

function groupHint(
  required: boolean, minSelect: number, maxSelect: number | null,
): string {
  const min = Math.max(minSelect, required ? 1 : 0);
  if (min > 0 && maxSelect !== null && min === maxSelect)
    return `Escolha ${min}`;
  if (min > 0 && maxSelect !== null)
    return `Escolha de ${min} a ${maxSelect}`;
  if (min > 0) return `Escolha pelo menos ${min}`;
  if (maxSelect !== null) return `Opcional · até ${maxSelect}`;
  return "Opcional";
}

export function ItemOptionsPicker({
  product,
  flavors,
  tenantPizzaMode = "highest",
  onChange,
}: {
  product: ConfigurableProduct;
  /** Sabores de pizza disponíveis (kind=pizza, ativos). */
  flavors: ConfigurableProduct[];
  tenantPizzaMode?: PizzaPricingMode;
  onChange: (result: SelectionResult) => void;
}) {
  const [state, setState] = useState<SelectionState>(emptySelectionState);

  const result = useMemo<SelectionResult>(() => ({
    selection: buildSelection(product, state),
    unitPriceCents: estimateUnitPriceCents(
      product, state, flavors, tenantPizzaMode),
    summary: selectionSummary(product, state, flavors),
    error: validateSelection(product, state),
  }), [product, state, flavors, tenantPizzaMode]);

  useEffect(() => {
    onChange(result);
    // onChange do pai pode mudar a cada render; o que importa é o
    // resultado da seleção.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const setModifierQty = (
    groupId: string, optionId: string, quantity: number,
    maxSelect: number | null,
  ) => {
    setState((current) => {
      const group = (product.modifierGroups ?? [])
        .find((g) => g.id === groupId);
      const others = (group?.options ?? []).reduce(
        (sum, o) => o.id === optionId
          ? sum : sum + (current.modifiers[o.id] ?? 0), 0);
      const capped = maxSelect === null
        ? quantity : Math.min(quantity, Math.max(0, maxSelect - others));
      return {
        ...current,
        modifiers: { ...current.modifiers, [optionId]: capped },
      };
    });
  };

  const setComboQty = (
    slotId: string, productId: string, quantity: number,
    maxSelect: number | null,
  ) => {
    setState((current) => {
      const slotChoices = current.comboChoices[slotId] ?? {};
      const others = Object.entries(slotChoices).reduce(
        (sum, [id, qty]) => id === productId ? sum : sum + qty, 0);
      const capped = maxSelect === null
        ? quantity : Math.min(quantity, Math.max(0, maxSelect - others));
      // Slot de escolha única: trocar limpa a anterior.
      const next = maxSelect === 1 && capped > 0
        ? { [productId]: 1 }
        : { ...slotChoices, [productId]: capped };
      return {
        ...current,
        comboChoices: { ...current.comboChoices, [slotId]: next },
      };
    });
  };

  const pizzaFlavors = flavors.filter(
    (f) => f.kind === "pizza" && f.id !== product.id);

  return (
    <div className="item-options">
      {product.kind === "pizza" && (
        <fieldset className="item-options-group">
          <legend>
            Pizza <span className="item-options-hint">
              inteira ou meio a meio
            </span>
          </legend>
          <div className="area-chips" role="group" aria-label="Formato">
            <button
              type="button"
              className={`chip chip-small${state.pizzaSecondId === null ? " chip-active" : ""}`}
              aria-pressed={state.pizzaSecondId === null}
              onClick={() => setState((c) => ({ ...c, pizzaSecondId: null }))}
            >
              Inteira · {formatPrice(product.priceCents)}
            </button>
            <button
              type="button"
              className={`chip chip-small${state.pizzaSecondId !== null ? " chip-active" : ""}`}
              aria-pressed={state.pizzaSecondId !== null}
              disabled={pizzaFlavors.length === 0}
              onClick={() => setState((c) => ({
                ...c,
                pizzaSecondId: c.pizzaSecondId ?? pizzaFlavors[0]?.id ?? null,
              }))}
            >
              Meio a meio
            </button>
          </div>
          {state.pizzaSecondId !== null && (
            <>
              <label className="field">
                <span>Segundo sabor</span>
                <select
                  value={state.pizzaSecondId}
                  onChange={(e) => setState((c) => ({
                    ...c, pizzaSecondId: e.target.value,
                  }))}
                >
                  {pizzaFlavors.map((flavor) => (
                    <option key={flavor.id} value={flavor.id}>
                      {flavor.name} · {formatPrice(flavor.priceCents)}
                    </option>
                  ))}
                </select>
                <small>
                  {(product.pizzaPricingMode ?? tenantPizzaMode) ===
                    "average"
                    ? "Preço pela média dos dois sabores."
                    : "Preço pelo maior sabor."}
                </small>
              </label>
              <div className="form-row">
                <label className="field">
                  <span>Obs. da metade {product.name}</span>
                  <input
                    value={state.firstNote}
                    onChange={(e) => setState((c) => ({
                      ...c, firstNote: e.target.value,
                    }))}
                    placeholder="Ex.: sem orégano"
                    maxLength={500}
                  />
                </label>
                <label className="field">
                  <span>Obs. da outra metade</span>
                  <input
                    value={state.secondNote}
                    onChange={(e) => setState((c) => ({
                      ...c, secondNote: e.target.value,
                    }))}
                    placeholder="Ex.: bem passada"
                    maxLength={500}
                  />
                </label>
              </div>
            </>
          )}
        </fieldset>
      )}

      {product.kind === "combo" && product.combo && (
        <>
          {product.combo.components.length > 0 && (
            <fieldset className="item-options-group">
              <legend>
                Já vem no combo{" "}
                <span className="item-options-hint">preço fechado</span>
              </legend>
              <ul className="item-options-fixed">
                {product.combo.components.map((comp) => (
                  <li key={comp.id}>
                    {comp.quantity}× {comp.componentName}
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          {product.combo.slots.map((slot) => {
            const count = Object.values(
              state.comboChoices[slot.id] ?? {})
              .reduce((sum, qty) => sum + qty, 0);
            return (
              <fieldset key={slot.id} className="item-options-group">
                <legend>
                  {slot.name}{" "}
                  <span className="item-options-hint">
                    {groupHint(slot.required, slot.minSelect,
                      slot.maxSelect)}
                    {count > 0 ? ` · ${count} escolhido(s)` : ""}
                  </span>
                </legend>
                <ul className="item-options-list">
                  {slot.options.map((option) => {
                    const qty = state.comboChoices[slot.id]
                      ?.[option.componentProductId] ?? 0;
                    return (
                      <li
                        key={option.id}
                        className={`item-option-row${qty > 0 ? " item-option-chosen" : ""}`}
                      >
                        <span className="item-main">
                          <strong>{option.componentName}</strong>
                          <span className="item-meta">
                            {option.quantity > 1
                              ? `${option.quantity} un. · ` : ""}
                            {option.extraPriceCents > 0
                              ? `+ ${formatPrice(option.extraPriceCents)}`
                              : "incluso"}
                          </span>
                        </span>
                        {slot.maxSelect === 1 ? (
                          <button
                            type="button"
                            className={`chip chip-small${qty > 0 ? " chip-active" : ""}`}
                            aria-pressed={qty > 0}
                            onClick={() => setComboQty(
                              slot.id, option.componentProductId,
                              qty > 0 ? 0 : 1, slot.maxSelect)}
                          >
                            {qty > 0 ? "Escolhido" : "Escolher"}
                          </button>
                        ) : (
                          <QtyStepper
                            value={qty}
                            onChange={(value) => setComboQty(
                              slot.id, option.componentProductId,
                              value, slot.maxSelect)}
                            label={option.componentName}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            );
          })}
        </>
      )}

      {(product.modifierGroups ?? []).map((group) => {
        const count = group.options.reduce(
          (sum, o) => sum + (state.modifiers[o.id] ?? 0), 0);
        return (
          <fieldset key={group.id} className="item-options-group">
            <legend>
              {group.name}{" "}
              <span className="item-options-hint">
                {groupHint(group.required, group.minSelect,
                  group.maxSelect)}
                {count > 0 ? ` · ${count} escolhido(s)` : ""}
              </span>
            </legend>
            <ul className="item-options-list">
              {group.options.map((option) => {
                const qty = state.modifiers[option.id] ?? 0;
                return (
                  <li
                    key={option.id}
                    className={`item-option-row${qty > 0 ? " item-option-chosen" : ""}`}
                  >
                    <span className="item-main">
                      <strong>{option.name}</strong>
                      <span className="item-meta">
                        {option.priceCents > 0
                          ? `+ ${formatPrice(option.priceCents)}`
                          : "sem custo"}
                      </span>
                    </span>
                    <QtyStepper
                      value={qty}
                      onChange={(value) => setModifierQty(
                        group.id, option.id, value, group.maxSelect)}
                      label={option.name}
                    />
                  </li>
                );
              })}
            </ul>
          </fieldset>
        );
      })}

      {result.error && (
        <p className="item-options-error" role="status">
          {result.error}
        </p>
      )}
    </div>
  );
}
