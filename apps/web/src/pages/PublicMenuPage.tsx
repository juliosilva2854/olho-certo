// Cardápio público da mesa (/menu/:token), sem login. Mobile-first:
// montar o pedido, enviar para a comanda da mesa, chamar o garçom e
// pedir a conta. O token vem do QR impresso na mesa.

import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage } from "../api";
import { Brand, EmptyState, ErrorState, Loading, QtyStepper } from "../components";
import { formatPrice } from "../lib";
import { callFromTable, getPublicMenu, submitPublicOrder } from "../resources";
import type { PublicMenu } from "../types";

interface CartLine {
  quantity: number;
  note: string;
}

const CALL_COOLDOWN_SECONDS = 20;

export function PublicMenuPage({ token }: { token: string }) {
  const [menu, setMenu] = useState<PublicMenu | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentSummary, setSentSummary] = useState<string | null>(null);
  const [calling, setCalling] = useState<"waiter" | "bill" | null>(null);
  const [callMessage, setCallMessage] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMenu(await getPublicMenu(token));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const productsById = useMemo(
    () => new Map((menu?.products ?? []).map((p) => [p.id, p])),
    [menu],
  );

  const cartLines = useMemo(
    () =>
      Object.entries(cart)
        .filter(([, line]) => line.quantity > 0)
        .map(([productId, line]) => ({
          product: productsById.get(productId),
          ...line,
        }))
        .filter((line) => line.product !== undefined),
    [cart, productsById],
  );

  const cartTotal = cartLines.reduce(
    (sum, line) => sum + (line.product?.priceCents ?? 0) * line.quantity,
    0,
  );
  const cartCount = cartLines.reduce((sum, line) => sum + line.quantity, 0);

  function setQuantity(productId: string, quantity: number) {
    setCart((current) => ({
      ...current,
      [productId]: { note: current[productId]?.note ?? "", quantity },
    }));
  }

  function setNote(productId: string, note: string) {
    setCart((current) => ({
      ...current,
      [productId]: { quantity: current[productId]?.quantity ?? 0, note },
    }));
  }

  async function handleSend() {
    if (cartLines.length === 0) return;
    setSending(true);
    setSendError(null);
    try {
      await submitPublicOrder(
        token,
        cartLines.map((line) => ({
          productId: line.product!.id,
          quantity: line.quantity,
          note: line.note.trim() || undefined,
        })),
      );
      setSentSummary(
        `${cartCount} ${cartCount === 1 ? "item enviado" : "itens enviados"} · ${formatPrice(cartTotal)}`,
      );
      setCart({});
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  async function handleCall(kind: "waiter" | "bill") {
    setCalling(kind);
    setCallMessage(null);
    try {
      await callFromTable(token, kind);
      setCallMessage(
        kind === "waiter"
          ? "Garçom chamado! Já já alguém passa aqui."
          : "Conta pedida! O garçom traz para você.",
      );
      setCooldown(CALL_COOLDOWN_SECONDS);
    } catch (err) {
      setCallMessage(errorMessage(err));
    } finally {
      setCalling(null);
    }
  }

  if (error) {
    return (
      <main className="public-menu">
        <header className="public-hero">
          <Brand compact />
        </header>
        <div className="public-body">
          <ErrorState
            message={`Não deu para abrir o cardápio: ${error} Confira se escaneou o QR da mesa ou chame o garçom.`}
            onRetry={() => void load()}
          />
        </div>
      </main>
    );
  }

  if (!menu) {
    return (
      <main className="public-menu">
        <header className="public-hero">
          <Brand compact />
        </header>
        <div className="public-body">
          <Loading label="Abrindo o cardápio da sua mesa…" />
        </div>
      </main>
    );
  }

  const visibleCategories = menu.categories
    .map((category) => ({
      category,
      products: menu.products.filter(
        (p) => p.active && p.categoryId === category.id,
      ),
    }))
    .filter((group) => group.products.length > 0);
  const uncategorized = menu.products.filter(
    (p) => p.active && !menu.categories.some((c) => c.id === p.categoryId),
  );

  return (
    <main className="public-menu">
      <header className="public-hero">
        <Brand compact />
        <h1>{menu.tenant.name}</h1>
        <p>
          Você está na <strong>{menu.table.label}</strong>. Monte seu pedido e
          envie — ele cai direto na comanda da mesa.
        </p>
        <div className="public-call-actions">
          <button
            type="button"
            className="button button-secondary"
            disabled={calling !== null || cooldown > 0}
            onClick={() => void handleCall("waiter")}
          >
            {calling === "waiter"
              ? "Chamando…"
              : cooldown > 0
                ? `Garçom chamado (${cooldown}s)`
                : "Chamar garçom"}
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={calling !== null || cooldown > 0}
            onClick={() => void handleCall("bill")}
          >
            {calling === "bill" ? "Pedindo…" : "Pedir a conta"}
          </button>
        </div>
        {callMessage && (
          <p className="public-call-message" role="status">
            {callMessage}
          </p>
        )}
      </header>

      <div className="public-body">
        {sentSummary && (
          <section className="card public-sent" role="status">
            <p className="close-result-check" aria-hidden="true">✓</p>
            <h2>Pedido enviado!</h2>
            <p className="muted">
              {sentSummary}. A cozinha já recebeu — qualquer coisa, chame o
              garçom pelo botão acima.
            </p>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setSentSummary(null)}
            >
              Fazer outro pedido
            </button>
          </section>
        )}

        {visibleCategories.length === 0 && uncategorized.length === 0 ? (
          <EmptyState
            title="Cardápio em preparo"
            message="Ainda não há itens disponíveis por aqui. Chame o garçom para fazer seu pedido."
          />
        ) : (
          <>
            {visibleCategories.map(({ category, products }) => (
              <section key={category.id} className="public-category">
                <h2>{category.name}</h2>
                <ul className="public-products">
                  {products.map((product) => (
                    <li key={product.id} className="public-product">
                      <div className="item-main">
                        <strong>{product.name}</strong>
                        {product.description && (
                          <span className="item-meta">{product.description}</span>
                        )}
                        <span className="price">{formatPrice(product.priceCents)}</span>
                      </div>
                      <QtyStepper
                        value={cart[product.id]?.quantity ?? 0}
                        onChange={(q) => setQuantity(product.id, q)}
                        min={0}
                        label={product.name}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {uncategorized.length > 0 && (
              <section className="public-category">
                <h2>Cardápio</h2>
                <ul className="public-products">
                  {uncategorized.map((product) => (
                    <li key={product.id} className="public-product">
                      <div className="item-main">
                        <strong>{product.name}</strong>
                        {product.description && (
                          <span className="item-meta">{product.description}</span>
                        )}
                        <span className="price">{formatPrice(product.priceCents)}</span>
                      </div>
                      <QtyStepper
                        value={cart[product.id]?.quantity ?? 0}
                        onChange={(q) => setQuantity(product.id, q)}
                        min={0}
                        label={product.name}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {cartLines.length > 0 && (
          <section className="card public-cart">
            <h2>Seu pedido</h2>
            <ul className="public-cart-lines">
              {cartLines.map((line) => (
                <li key={line.product!.id}>
                  <div className="public-cart-line-head">
                    <span>
                      {line.quantity}× {line.product!.name}
                    </span>
                    <strong>
                      {formatPrice(line.product!.priceCents * line.quantity)}
                    </strong>
                  </div>
                  <input
                    value={line.note}
                    onChange={(e) => setNote(line.product!.id, e.target.value)}
                    placeholder="Observação (ex.: sem cebola)"
                    aria-label={`Observação para ${line.product!.name}`}
                  />
                </li>
              ))}
            </ul>
            {sendError && (
              <div className="alert alert-error" role="alert">
                {sendError}
              </div>
            )}
          </section>
        )}
      </div>

      {cartLines.length > 0 && (
        <footer className="public-footer">
          <div className="public-footer-total">
            <span>
              {cartCount} {cartCount === 1 ? "item" : "itens"}
            </span>
            <strong>{formatPrice(cartTotal)}</strong>
          </div>
          <button
            type="button"
            className="button button-primary public-send"
            disabled={sending}
            onClick={() => void handleSend()}
          >
            {sending ? "Enviando…" : "Enviar pedido"}
          </button>
        </footer>
      )}
    </main>
  );
}
