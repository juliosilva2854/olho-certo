// Testes do núcleo puro de seleção (adicionais/combo/pizza):
// preço estimado espelha o servidor, validação obrigatório/min/max,
// payload só com ids e resumo p/ carrinho/offline.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSelection, emptySelectionState, estimateUnitPriceCents,
  itemDetailLines, productNeedsOptions, selectionSummary,
  validateSelection,
} from "../src/item-options-core.ts";

const burger = {
  id: "p-burger", categoryId: "c1", name: "Burger", description: null,
  priceCents: 2000, active: true, kind: "standard",
  pizzaPricingMode: null, combo: null,
  modifierGroups: [{
    id: "g1", name: "Adicionais", required: true, minSelect: 1,
    maxSelect: 3, sortOrder: 0,
    options: [
      { id: "o-bacon", name: "Bacon", priceCents: 500, sortOrder: 0 },
      { id: "o-queijo", name: "Queijo", priceCents: 300, sortOrder: 1 },
    ],
  }],
} as never;

const combo = {
  id: "p-combo", categoryId: "c1", name: "Combo", description: null,
  priceCents: 3500, active: true, kind: "combo",
  pizzaPricingMode: null, modifierGroups: [],
  combo: {
    productId: "p-combo",
    components: [{
      id: "cc1", componentProductId: "p-burger",
      componentName: "Burger", quantity: 1, sortOrder: 0,
    }],
    slots: [{
      id: "s1", name: "Escolha a bebida", required: true,
      minSelect: 1, maxSelect: 1, sortOrder: 0,
      options: [
        { id: "so1", componentProductId: "p-refri",
          componentName: "Refri", quantity: 1, extraPriceCents: 0,
          sortOrder: 0 },
        { id: "so2", componentProductId: "p-suco",
          componentName: "Suco", quantity: 1, extraPriceCents: 400,
          sortOrder: 1 },
      ],
    }],
  },
} as never;

const mussarela = {
  id: "p-muss", categoryId: "c2", name: "Pizza Mussarela",
  description: null, priceCents: 4000, active: true, kind: "pizza",
  pizzaPricingMode: null, modifierGroups: [], combo: null,
} as never;
const calabresa = {
  id: "p-cal", categoryId: "c2", name: "Pizza Calabresa",
  description: null, priceCents: 5001, active: true, kind: "pizza",
  pizzaPricingMode: null, modifierGroups: [], combo: null,
} as never;

test("adicionais: obrigatório, máximo, preço e resumo", () => {
  const empty = emptySelectionState();
  assert.match(validateSelection(burger, empty) ?? "", /obrigatório/);
  const state = {
    ...empty, modifiers: { "o-bacon": 1, "o-queijo": 2 },
  };
  assert.equal(validateSelection(burger, state), null);
  assert.equal(estimateUnitPriceCents(burger, state, []), 3100);
  assert.equal(selectionSummary(burger, state, []), "Bacon, 2× Queijo");
  assert.deepEqual(buildSelection(burger, state), {
    modifiers: [
      { optionId: "o-bacon", quantity: 1 },
      { optionId: "o-queijo", quantity: 2 },
    ],
  });
  const over = { ...empty, modifiers: { "o-bacon": 4 } };
  assert.match(validateSelection(burger, over) ?? "", /máximo 3/);
  assert.equal(productNeedsOptions(burger), true);
});

test("combo: slot obrigatório e extra sobre o preço fechado", () => {
  const empty = emptySelectionState();
  assert.match(validateSelection(combo, empty) ?? "", /bebida/);
  const state = {
    ...empty, comboChoices: { s1: { "p-suco": 1 } },
  };
  assert.equal(validateSelection(combo, state), null);
  assert.equal(estimateUnitPriceCents(combo, state, []), 3900);
  assert.equal(selectionSummary(combo, state, []), "Suco");
  assert.deepEqual(buildSelection(combo, state), {
    comboChoices: [{ slotId: "s1", productId: "p-suco", quantity: 1 }],
  });
});

test("pizza meio a meio: maior, média e regra do produto", () => {
  const flavors = [mussarela, calabresa];
  const state = {
    ...emptySelectionState(), pizzaSecondId: "p-cal",
    firstNote: "sem orégano",
  };
  assert.equal(
    estimateUnitPriceCents(mussarela, state, flavors, "highest"), 5001);
  // média 4500,5 arredonda p/ cima
  assert.equal(
    estimateUnitPriceCents(mussarela, state, flavors, "average"), 4501);
  const ownRule = { ...(mussarela as object), pizzaPricingMode: "average" } as never;
  assert.equal(
    estimateUnitPriceCents(ownRule, state, flavors, "highest"), 4501);
  assert.equal(selectionSummary(mussarela, state, flavors),
    "1/2 Pizza Mussarela + 1/2 Pizza Calabresa");
  assert.deepEqual(buildSelection(mussarela, state), {
    pizza: {
      secondFlavorProductId: "p-cal", firstNote: "sem orégano",
    },
  });
  // inteira: sem seleção, preço do sabor
  const whole = emptySelectionState();
  assert.equal(buildSelection(mussarela, whole), undefined);
  assert.equal(estimateUnitPriceCents(mussarela, whole, flavors), 4000);
});

test("linhas de detalhe do snapshot (KDS/comanda)", () => {
  assert.deepEqual(itemDetailLines({
    modifiers: [{ optionName: "Bacon", quantity: 2 }],
    components: [
      { kind: "pizza_half", slotName: null,
        productName: "Pizza Mussarela", quantity: 1, note: "sem orégano" },
      { kind: "combo_choice", slotName: "Escolha a bebida",
        productName: "Suco", quantity: 1, note: "" },
    ],
  }), [
    "1/2 Pizza Mussarela (sem orégano)",
    "1× Suco · Escolha a bebida",
    "2× Bacon",
  ]);
});
