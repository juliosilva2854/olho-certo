// Carrinho público por linhas configuradas (0016), compartilhado
// pelo cardápio QR e pelo delivery próprio: o mesmo produto pode
// entrar várias vezes com adicionais/combo/metades diferentes.
// Produto simples continua no stepper rápido (linha "plain");
// produto configurável abre o modal de opções. Preço da linha é
// estimado p/ exibição — o servidor recalcula no envio.

import { useState } from "react";
import { Modal, QtyStepper } from "./components";
import { formatPrice } from "./lib";
import {
  ItemOptionsPicker, type SelectionResult,
} from "./item-options";
import { productNeedsOptions } from "./item-options-core";
import type {
  ItemSelection, PizzaPricingMode, PublicProduct,
} from "./types";

export interface PublicCartLine {
  key: string;
  productId: string;
  quantity: number;
  note: string;
  selection?: ItemSelection;
  /** Preço unitário estimado (exibição). */
  unitPriceCents: number;
  summary: string;
}

let lineCounter = 0;
const nextKey = () => `line-${++lineCounter}`;

export function plainQuantity(
  lines: PublicCartLine[], productId: string,
): number {
  return lines.find(
    (line) => line.productId === productId && !line.selection)
    ?.quantity ?? 0;
}

export function configuredQuantity(
  lines: PublicCartLine[], productId: string,
): number {
  return lines
    .filter((line) => line.productId === productId && line.selection)
    .reduce((sum, line) => sum + line.quantity, 0);
}

export function setPlainQuantity(
  lines: PublicCartLine[], product: PublicProduct, quantity: number,
): PublicCartLine[] {
  const existing = lines.find(
    (line) => line.productId === product.id && !line.selection);
  if (quantity <= 0)
    return lines.filter((line) => line !== existing);
  if (existing)
    return lines.map((line) => line === existing
      ? { ...line, quantity } : line);
  return [...lines, {
    key: nextKey(), productId: product.id, quantity, note: "",
    unitPriceCents: product.priceCents, summary: "",
  }];
}

export function addConfiguredLine(
  lines: PublicCartLine[],
  product: PublicProduct,
  result: SelectionResult,
  quantity: number,
  note: string,
): PublicCartLine[] {
  const signature = JSON.stringify(result.selection ?? null);
  const existing = lines.find((line) =>
    line.productId === product.id &&
    JSON.stringify(line.selection ?? null) === signature &&
    line.note === note);
  if (existing)
    return lines.map((line) => line === existing
      ? { ...line, quantity: line.quantity + quantity } : line);
  return [...lines, {
    key: nextKey(), productId: product.id, quantity, note,
    selection: result.selection,
    unitPriceCents: result.unitPriceCents,
    summary: result.summary,
  }];
}

export function cartTotals(lines: PublicCartLine[]) {
  return {
    count: lines.reduce((sum, line) => sum + line.quantity, 0),
    totalCents: lines.reduce(
      (sum, line) => sum + line.unitPriceCents * line.quantity, 0),
  };
}

/** Modal mobile de escolha de opções + quantidade + observação. */
export function ConfigureProductModal({
  product, flavors, tenantPizzaMode, onClose, onAdd,
}: {
  product: PublicProduct;
  flavors: PublicProduct[];
  tenantPizzaMode?: PizzaPricingMode;
  onClose: () => void;
  onAdd: (result: SelectionResult, quantity: number, note: string) => void;
}) {
  const [result, setResult] = useState<SelectionResult | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  const unitPrice = result?.unitPriceCents ?? product.priceCents;
  return (
    <Modal title={product.name} onClose={onClose}>
      <div className="form-grid">
        {product.description && (
          <p className="muted" style={{ margin: 0 }}>
            {product.description}
          </p>
        )}
        <ItemOptionsPicker
          product={product}
          flavors={flavors}
          tenantPizzaMode={tenantPizzaMode}
          onChange={setResult}
        />
        <label className="field">
          <span>Observação (opcional)</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex.: sem cebola, ponto da carne"
            maxLength={500}
          />
        </label>
        <div className="order-actions-row">
          <QtyStepper
            value={quantity} onChange={setQuantity}
            min={1} label={product.name}
          />
          <button
            type="button" className="button button-primary"
            disabled={Boolean(result?.error)}
            onClick={() => {
              if (!result || result.error) return;
              onAdd(result, quantity, note.trim());
              onClose();
            }}
          >
            Adicionar {quantity}× · {formatPrice(unitPrice * quantity)}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Linhas do carrinho com resumo, qtd, observação e remover. */
export function PublicCartLines({
  lines, productsById, onChange,
}: {
  lines: PublicCartLine[];
  productsById: Map<string, PublicProduct>;
  onChange: (lines: PublicCartLine[]) => void;
}) {
  return (
    <ul className="public-cart-lines">
      {lines.map((line) => {
        const product = productsById.get(line.productId);
        if (!product) return null;
        return (
          <li key={line.key}>
            <div className="public-cart-line-head">
              <span>
                {line.quantity}× {product.name}
                {line.summary && (
                  <span className="item-meta">{line.summary}</span>
                )}
              </span>
              <strong>
                {formatPrice(line.unitPriceCents * line.quantity)}
              </strong>
            </div>
            <div className="order-actions-row">
              <QtyStepper
                value={line.quantity}
                onChange={(quantity) => onChange(quantity <= 0
                  ? lines.filter((l) => l.key !== line.key)
                  : lines.map((l) => l.key === line.key
                      ? { ...l, quantity } : l))}
                min={0}
                label={product.name}
              />
              <button
                type="button" className="chip chip-small"
                onClick={() => onChange(
                  lines.filter((l) => l.key !== line.key))}
              >
                Remover
              </button>
            </div>
            <input
              value={line.note}
              onChange={(e) => onChange(lines.map((l) =>
                l.key === line.key ? { ...l, note: e.target.value } : l))}
              placeholder="Observação (ex.: sem cebola, ponto da carne)"
              aria-label={`Observação para ${product.name}`}
              maxLength={500}
            />
          </li>
        );
      })}
    </ul>
  );
}

export { productNeedsOptions };
