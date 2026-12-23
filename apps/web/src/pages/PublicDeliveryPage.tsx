// Delivery próprio público (/delivery/:token), sem login. Mobile-first:
// cardápio por categoria, carrinho, entrega/retirada com taxa por bairro
// e pedido mínimo validados, envio e acompanhamento ao vivo (polling).
// O token vem do link divulgado pela loja; o acompanhamento usa o
// trackingToken do pedido (/delivery/:token/orders/:trackingToken),
// guardado no aparelho junto do token da loja.

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import {
  Brand,
  EmptyState,
  ErrorState,
  Loading,
  QtyStepper,
  SuccessCheck,
  TenantAvatar,
} from "../components";
import { Icon } from "../icons";
import { copyText, formatPrice, formatTime } from "../lib";
import {
  getPublicDelivery,
  getPublicDeliveryTracking,
  submitPublicDeliveryOrder,
} from "../resources";
import {
  DELIVERY_STATUS_LABELS,
  type DeliveryOrderStatus,
  type FulfillmentType,
  type PublicDelivery,
  type PublicDeliveryTracking,
} from "../types";

interface CartLine {
  quantity: number;
  note: string;
}

const TRACKING_STEPS: DeliveryOrderStatus[] = [
  "received",
  "accepted",
  "preparing",
  "ready",
  "dispatched",
  "delivered",
];

const PAYMENT_OPTIONS = [
  { value: "pix", label: "Pix na entrega/retirada" },
  { value: "card", label: "Cartão na entrega/retirada" },
  { value: "cash", label: "Dinheiro" },
];

function storageKey(token: string): string {
  return `olho-certo.delivery-tracking.${token}`;
}

export function PublicDeliveryPage({
  token,
  initialTrackingToken,
}: {
  token: string;
  initialTrackingToken?: string;
}) {
  const [menu, setMenu] = useState<PublicDelivery | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [fulfillment, setFulfillment] = useState<FulfillmentType>("delivery");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [street, setStreet] = useState("");
  const [number, setNumber] = useState("");
  const [complement, setComplement] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [reference, setReference] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("pix");
  const [orderNote, setOrderNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [trackingToken, setTrackingToken] = useState<string | null>(() => {
    if (initialTrackingToken) return initialTrackingToken;
    try {
      return localStorage.getItem(storageKey(token));
    } catch {
      return null;
    }
  });
  const [sentWithoutCode, setSentWithoutCode] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const loaded = await getPublicDelivery(token);
      setMenu(loaded);
      if (!loaded.config.acceptsPickup) setFulfillment("delivery");
      if (!loaded.config.acceptsDelivery) setFulfillment("pickup");
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const productsById = useMemo(
    () => new Map((menu?.products ?? []).map((p) => [p.id, p])),
    [menu],
  );
  const cartLines = useMemo(
    () =>
      Object.entries(cart)
        .filter(([, line]) => line.quantity > 0)
        .map(([productId, line]) => ({ product: productsById.get(productId), ...line }))
        .filter((line) => line.product !== undefined),
    [cart, productsById],
  );
  const subtotal = cartLines.reduce(
    (sum, line) => sum + (line.product?.priceCents ?? 0) * line.quantity,
    0,
  );
  const cartCount = cartLines.reduce((sum, line) => sum + line.quantity, 0);

  const config = menu?.config;
  // Taxa do bairro como a API calcula: lista (sem acento/caixa) ou
  // defaultFeeCents; null = bairro não atendido.
  const neighborhoodFee = useMemo((): number | null => {
    if (!config || fulfillment === "pickup") return 0;
    if (!neighborhood.trim()) return config.defaultFeeCents;
    const normalize = (value: string) =>
      value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
    const match = config.deliveryFees.find(
      (fee) => normalize(fee.neighborhood) === normalize(neighborhood),
    );
    return match ? match.feeCents : config.defaultFeeCents;
  }, [config, fulfillment, neighborhood]);
  const total = subtotal + (neighborhoodFee ?? 0);
  const belowMinimum =
    config !== undefined && config.minOrderCents > 0 && subtotal < config.minOrderCents;
  const missingForMinimum = config ? config.minOrderCents - subtotal : 0;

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

  function validate(): string | null {
    if (!config) return "Cardápio ainda carregando.";
    if (!config.acceptingOrders || !config.enabled) {
      return "A loja não está recebendo pedidos agora.";
    }
    if (cartLines.length === 0) return "Escolha pelo menos um item do cardápio.";
    if (belowMinimum) {
      return `Pedido mínimo de ${formatPrice(config.minOrderCents)} — faltam ${formatPrice(missingForMinimum)} em itens.`;
    }
    if (!name.trim()) return "Conta seu nome pra gente te chamar na entrega.";
    if (phone.replace(/\D/g, "").length < 10) {
      return "Informe um telefone/WhatsApp válido com DDD.";
    }
    if (fulfillment === "delivery") {
      if (!street.trim() || !number.trim()) return "Informe rua e número da entrega.";
      if (!neighborhood.trim()) return "Informe o bairro da entrega.";
      if (neighborhoodFee === null) {
        return "Esse bairro ainda não é atendido pelo delivery da loja.";
      }
    }
    return null;
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const problem = validate();
    if (problem) {
      setSendError(problem);
      return;
    }
    setSending(true);
    setSendError(null);
    try {
      const result = await submitPublicDeliveryOrder(token, {
        customerName: name.trim(),
        customerPhone: phone.trim(),
        fulfillmentType: fulfillment,
        address:
          fulfillment === "delivery"
            ? {
                street: street.trim(),
                number: number.trim(),
                complement: complement.trim() || undefined,
                neighborhood: neighborhood.trim(),
                reference: reference.trim() || undefined,
              }
            : null,
        paymentMethod,
        note: orderNote.trim() || undefined,
        items: cartLines.map((line) => ({
          productId: line.product!.id,
          quantity: line.quantity,
          note: line.note.trim() || undefined,
        })),
      });
      setCart({});
      if (result.trackingToken) {
        try {
          localStorage.setItem(storageKey(token), result.trackingToken);
        } catch {
          // sem storage: o acompanhamento continua visível nesta tela
        }
        setTrackingToken(result.trackingToken);
      } else {
        setSentWithoutCode(true);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  function handleNewOrder() {
    setTrackingToken(null);
    setSentWithoutCode(false);
    try {
      localStorage.removeItem(storageKey(token));
    } catch {
      // ignora
    }
  }

  if (error) {
    return (
      <main className="public-menu" data-accent="verde">
        <header className="public-hero">
          <Brand compact />
        </header>
        <div className="public-body">
          <ErrorState
            message={`Não deu para abrir o delivery: ${error} Confira se o link está certinho ou peça pelo telefone da loja.`}
            onRetry={() => void load()}
          />
        </div>
      </main>
    );
  }

  if (!menu || !config) {
    return (
      <main className="public-menu" data-accent="verde">
        <header className="public-hero">
          <Brand compact />
        </header>
        <div className="public-body">
          <Loading label="Abrindo o cardápio do delivery…" />
        </div>
      </main>
    );
  }

  const displayName = menu.settings?.displayName ?? menu.tenant.name;
  const visibleCategories = menu.categories
    .map((category) => ({
      category,
      products: menu.products.filter((p) => p.active && p.categoryId === category.id),
    }))
    .filter((group) => group.products.length > 0);
  const uncategorized = menu.products.filter(
    (p) => p.active && !menu.categories.some((c) => c.id === p.categoryId),
  );
  const closed = !config.enabled || !config.acceptingOrders;

  return (
    <main
      className="public-menu"
      data-accent={menu.settings?.accentColor ?? "verde"}
    >
      <header className="public-hero">
        <Brand compact />
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <TenantAvatar name={displayName} size={56} />
          <h1>{displayName}</h1>
        </div>
        <p>
          Peça pelo delivery próprio da loja — sem login, direto daqui.
          {config.estimatedMinutes
            ? ` Tempo estimado: ${config.estimatedMinutes} min.`
            : ""}
        </p>
        <div className="public-delivery-facts">
          <span className="badge badge-status">
            <Icon name="delivery" size={14} /> Taxa{" "}
            {config.deliveryFees.length > 0
              ? `a partir de ${formatPrice(
                  Math.min(
                    ...(config.defaultFeeCents === null
                      ? []
                      : [config.defaultFeeCents]),
                    ...config.deliveryFees.map((fee) => fee.feeCents),
                  ),
                )}`
              : config.defaultFeeCents === null
                ? "consultar bairros"
                : formatPrice(config.defaultFeeCents)}
          </span>
          {config.minOrderCents > 0 && (
            <span className="badge badge-status">
              Pedido mínimo {formatPrice(config.minOrderCents)}
            </span>
          )}
          {config.opensAt && config.closesAt && (
            <span className="badge badge-status">
              <Icon name="clock" size={14} /> {config.opensAt}–{config.closesAt}
            </span>
          )}
          {config.acceptsPickup && (
            <span className="badge badge-status">Retirada no balcão</span>
          )}
        </div>
        {closed && (
          <p className="public-closed" role="status">
            <Icon name="clock" size={18} />
            <span>
              A loja não está recebendo pedidos agora
              {config.opensAt && config.closesAt
                ? ` — nosso horário é ${config.opensAt} às ${config.closesAt}`
                : ""}
              . Você pode olhar o cardápio e voltar daqui a pouco.
            </span>
          </p>
        )}
      </header>

      {trackingToken ? (
        <div className="public-body">
          <TrackingView
            token={token}
            trackingToken={trackingToken}
            onNewOrder={handleNewOrder}
          />
        </div>
      ) : sentWithoutCode ? (
        <div className="public-body">
          <section className="card public-sent" role="status">
            <SuccessCheck size={80} />
            <h2>Pedido enviado!</h2>
            <p className="muted">
              A loja já recebeu seu pedido. Qualquer dúvida, chama no
              WhatsApp da loja.
            </p>
            <button
              type="button"
              className="button button-secondary"
              onClick={handleNewOrder}
            >
              Fazer outro pedido
            </button>
          </section>
        </div>
      ) : (
        <>
          {visibleCategories.length > 1 && (
            <nav className="public-category-nav" aria-label="Categorias do cardápio">
              {visibleCategories.map(({ category }) => (
                <a key={category.id} href={`#categoria-${category.id}`}>
                  {category.name}
                </a>
              ))}
            </nav>
          )}

          <div className="public-body">
            {visibleCategories.length === 0 && uncategorized.length === 0 ? (
              <EmptyState
                icon="catalog"
                title="Cardápio em preparo"
                message="Ainda não há itens disponíveis por aqui. Tente de novo daqui a pouco."
              />
            ) : (
              <>
                {visibleCategories.map(({ category, products }) => (
                  <section
                    key={category.id}
                    id={`categoria-${category.id}`}
                    className="public-category"
                  >
                    <h2>{category.name}</h2>
                    <ul className="public-products">
                      {products.map((product) => (
                        <li key={product.id} className="public-product">
                          <div className="item-main">
                            <strong>{product.name}</strong>
                            {product.description && (
                              <span className="item-meta">{product.description}</span>
                            )}
                            <span className="price">
                              {formatPrice(product.priceCents)}
                            </span>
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
                            <span className="price">
                              {formatPrice(product.priceCents)}
                            </span>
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
              <form className="card public-cart" id="finalizar" onSubmit={handleSend}>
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

                <div
                  className="segmented segmented-wide"
                  role="group"
                  aria-label="Entrega ou retirada"
                >
                  <button
                    type="button"
                    className={fulfillment === "delivery" ? "segmented-active" : undefined}
                    aria-pressed={fulfillment === "delivery"}
                    disabled={!config.acceptsDelivery}
                    onClick={() => setFulfillment("delivery")}
                  >
                    Entrega
                  </button>
                  <button
                    type="button"
                    className={fulfillment === "pickup" ? "segmented-active" : undefined}
                    aria-pressed={fulfillment === "pickup"}
                    disabled={!config.acceptsPickup}
                    onClick={() => setFulfillment("pickup")}
                  >
                    Retirada
                  </button>
                </div>
                {!config.acceptsPickup && config.acceptsDelivery && (
                  <p className="muted small-note">
                    Hoje a loja só está entregando (sem retirada).
                  </p>
                )}
                {!config.acceptsDelivery && config.acceptsPickup && (
                  <p className="muted small-note">
                    Hoje a loja só está aceitando retirada no balcão.
                  </p>
                )}

                <div className="form-row">
                  <label className="field">
                    <span>Seu nome</span>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoComplete="name"
                      placeholder="Como te chamamos?"
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Telefone / WhatsApp</span>
                    <input
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      autoComplete="tel"
                      inputMode="tel"
                      placeholder="(11) 99999-9999"
                      required
                    />
                  </label>
                </div>

                {fulfillment === "delivery" && (
                  <>
                    <div className="form-row">
                      <label className="field field-grow">
                        <span>Rua</span>
                        <input
                          value={street}
                          onChange={(e) => setStreet(e.target.value)}
                          autoComplete="street-address"
                          placeholder="Nome da rua"
                          required
                        />
                      </label>
                      <label className="field">
                        <span>Número</span>
                        <input
                          value={number}
                          onChange={(e) => setNumber(e.target.value)}
                          inputMode="numeric"
                          placeholder="123"
                          required
                        />
                      </label>
                    </div>
                    <div className="form-row">
                      <label className="field">
                        <span>Bairro</span>
                        {config.deliveryFees.length > 0 ? (
                          <select
                            value={neighborhood}
                            onChange={(e) => setNeighborhood(e.target.value)}
                            required
                            aria-label="Bairro da entrega"
                          >
                            <option value="">Escolha o bairro…</option>
                            {config.deliveryFees.map((fee) => (
                              <option key={fee.neighborhood} value={fee.neighborhood}>
                                {fee.neighborhood} — taxa {formatPrice(fee.feeCents)}
                              </option>
                            ))}
                            {config.defaultFeeCents !== null && (
                              <option value="Outro">
                                Outro bairro — taxa{" "}
                                {formatPrice(config.defaultFeeCents)}
                              </option>
                            )}
                          </select>
                        ) : (
                          <input
                            value={neighborhood}
                            onChange={(e) => setNeighborhood(e.target.value)}
                            placeholder="Seu bairro"
                            required
                          />
                        )}
                      </label>
                      <label className="field">
                        <span>Complemento</span>
                        <input
                          value={complement}
                          onChange={(e) => setComplement(e.target.value)}
                          placeholder="Apto, bloco, casa…"
                        />
                      </label>
                    </div>
                    <label className="field">
                      <span>Ponto de referência</span>
                      <input
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                        placeholder="Perto da praça, portão azul…"
                      />
                    </label>
                  </>
                )}

                <label className="field">
                  <span>Forma de pagamento</span>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    aria-label="Forma de pagamento"
                  >
                    {PAYMENT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Observação do pedido</span>
                  <input
                    value={orderNote}
                    onChange={(e) => setOrderNote(e.target.value)}
                    placeholder="Algum recado para a loja?"
                  />
                </label>

                <dl className="totals-list">
                  <div>
                    <dt>Itens</dt>
                    <dd>{formatPrice(subtotal)}</dd>
                  </div>
                  <div>
                    <dt>
                      {fulfillment === "delivery"
                        ? `Taxa de entrega${neighborhood ? ` (${neighborhood})` : ""}`
                        : "Retirada"}
                    </dt>
                    <dd>
                      {fulfillment === "delivery"
                        ? neighborhoodFee === null
                          ? "bairro não atendido"
                          : formatPrice(neighborhoodFee)
                        : "Grátis"}
                    </dd>
                  </div>
                  <div className="totals-strong">
                    <dt>Total</dt>
                    <dd>{formatPrice(total)}</dd>
                  </div>
                </dl>

                {belowMinimum && (
                  <div className="alert alert-warning" role="status">
                    <Icon name="info" size={16} />
                    <span>
                      Pedido mínimo de {formatPrice(config.minOrderCents)} em
                      itens — faltam {formatPrice(missingForMinimum)}.
                    </span>
                  </div>
                )}
                {sendError && (
                  <div className="alert alert-error" role="alert">
                    {sendError}
                  </div>
                )}
                <button
                  type="submit"
                  className="button button-primary button-block public-send"
                  disabled={sending || closed}
                >
                  {closed
                    ? "Loja fechada para pedidos"
                    : sending
                      ? "Enviando…"
                      : `Enviar pedido · ${formatPrice(total)}`}
                  {!sending && !closed && <Icon name="arrow-right" size={19} />}
                </button>
              </form>
            )}
          </div>

          {cartLines.length > 0 && (
            <footer className="public-footer">
              <div className="public-footer-total">
                <span>
                  {cartCount} {cartCount === 1 ? "item" : "itens"}
                  {fulfillment === "delivery" &&
                    (neighborhoodFee === null
                      ? " · bairro não atendido"
                      : ` + taxa ${formatPrice(neighborhoodFee)}`)}
                </span>
                <strong>{formatPrice(total)}</strong>
              </div>
              <a className="button button-primary public-send" href="#finalizar">
                Revisar e enviar
              </a>
            </footer>
          )}
        </>
      )}
    </main>
  );
}

/**
 * Link antigo /acompanhar/:codigo não tem como funcionar: o
 * acompanhamento exige o token da loja + o trackingToken do pedido
 * (/delivery/:token/orders/:trackingToken). Explica em vez de quebrar.
 */
export function PublicTrackingPage() {
  return (
    <main className="public-menu" data-accent="verde">
      <header className="public-hero">
        <Brand compact />
        <h1>Acompanhar pedido</h1>
      </header>
      <div className="public-body">
        <EmptyState
          icon="delivery"
          title="Link de acompanhamento incompleto"
          message="Use o link que apareceu ao enviar o pedido (ele guarda o código do seu pedido). Se perdeu o link, chama a loja no telefone/WhatsApp que ela te passa o status."
        />
      </div>
    </main>
  );
}

function TrackingView({
  token,
  trackingToken,
  onNewOrder,
}: {
  token: string;
  trackingToken: string;
  onNewOrder?: () => void;
}) {
  const [tracking, setTracking] = useState<PublicDeliveryTracking | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTracking(await getPublicDeliveryTracking(token, trackingToken));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [token, trackingToken]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (error && !tracking) {
    return (
      <ErrorState
        message={`Não deu para acompanhar o pedido: ${error}`}
        onRetry={() => void load()}
      />
    );
  }
  if (!tracking) return <Loading label="Buscando seu pedido…" />;

  const finished =
    tracking.status === "delivered" || tracking.status === "cancelled";
  const currentStep = TRACKING_STEPS.indexOf(tracking.status);
  const steps =
    tracking.fulfillmentType === "pickup"
      ? TRACKING_STEPS.filter((step) => step !== "dispatched")
      : TRACKING_STEPS;

  return (
    <section className="card public-tracking" role="status" aria-live="polite">
      {tracking.status === "delivered" ? (
        <SuccessCheck size={72} />
      ) : (
        <span className="state-illustration" aria-hidden="true">
          <Icon name="delivery" size={28} />
        </span>
      )}
      <h2>
        {tracking.status === "delivered"
          ? "Pedido entregue. Bom apetite!"
          : tracking.status === "cancelled"
            ? "A loja não conseguiu aceitar seu pedido"
            : DELIVERY_STATUS_LABELS[tracking.status]}
      </h2>
      <p className="muted">
        Código <strong>{tracking.code}</strong>
        {tracking.tenantName ? ` · ${tracking.tenantName}` : ""}
        {tracking.createdAt ? ` · pedido das ${formatTime(tracking.createdAt)}` : ""}
        {tracking.estimatedMinutes && !finished
          ? ` · previsão de ${tracking.estimatedMinutes} min`
          : ""}
        {tracking.courierName && tracking.status === "dispatched"
          ? ` · com ${tracking.courierName}`
          : ""}
      </p>

      {!finished || tracking.status === "delivered" ? (
        <ol className="tracking-steps">
          {steps.map((step) => {
            const stepIndex = TRACKING_STEPS.indexOf(step);
            const state =
              tracking.status === "delivered" || stepIndex < currentStep
                ? "done"
                : stepIndex === currentStep
                  ? "current"
                  : "todo";
            return (
              <li key={step} className={`tracking-step tracking-step-${state}`}>
                <span className="tracking-dot" aria-hidden="true">
                  {state === "done" && <Icon name="check" size={13} />}
                </span>
                <span>
                  {step === "ready" && tracking.fulfillmentType === "pickup"
                    ? "Pronto para retirar"
                    : DELIVERY_STATUS_LABELS[step]}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="alert alert-warning">
          <Icon name="info" size={16} />
          <span>
            Se algo não saiu como esperado, fala com a loja pelo telefone ou
            WhatsApp — ela resolve rapidinho.
          </span>
        </div>
      )}

      {tracking.items.length > 0 && (
        <>
          <ul className="public-cart-lines">
            {tracking.items.map((item, index) => (
              <li key={item.id ?? `${item.name}-${index}`}>
                <div className="public-cart-line-head">
                  <span>
                    {item.quantity}× {item.name}
                    {item.note ? ` — ${item.note}` : ""}
                  </span>
                  {item.unitPriceCents > 0 && (
                    <strong>{formatPrice(item.unitPriceCents * item.quantity)}</strong>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <dl className="totals-list">
            <div>
              <dt>Itens</dt>
              <dd>{formatPrice(tracking.subtotalCents)}</dd>
            </div>
            {tracking.fulfillmentType === "delivery" && (
              <div>
                <dt>Taxa de entrega</dt>
                <dd>{formatPrice(tracking.deliveryFeeCents)}</dd>
              </div>
            )}
            <div className="totals-strong">
              <dt>Total</dt>
              <dd>{formatPrice(tracking.totalCents)}</dd>
            </div>
          </dl>
        </>
      )}

      <div className="page-actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={() => void load()}
        >
          <Icon name="refresh" size={16} /> Atualizar agora
        </button>
        <button
          type="button"
          className="button button-ghost"
          onClick={() =>
            void copyText(
              `${window.location.origin}/delivery/${encodeURIComponent(token)}/orders/${encodeURIComponent(trackingToken)}`,
            )
          }
        >
          <Icon name="copy" size={16} /> Copiar link de acompanhamento
        </button>
        {onNewOrder && (
          <button
            type="button"
            className="button button-ghost"
            onClick={onNewOrder}
          >
            Fazer outro pedido
          </button>
        )}
      </div>
      {!finished && (
        <p className="muted small-note">
          Esta tela atualiza sozinha a cada 10 segundos — pode deixar aberta.
        </p>
      )}
    </section>
  );
}
