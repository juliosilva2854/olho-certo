// Delivery próprio público (/delivery/:token), sem login. Mobile-first:
// cardápio por categoria, carrinho, entrega/retirada com taxa por bairro
// e pedido mínimo validados, envio e acompanhamento ao vivo (polling).
// O token vem do link divulgado pela loja; o acompanhamento usa o
// trackingToken do pedido (/delivery/:token/orders/:trackingToken),
// guardado no aparelho junto do token da loja.

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { publicUrlSync } from "../public-url";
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
import { copyText, formatPrice, formatTime, parsePriceToCents, safeImageUrl } from "../lib";
import {
  getPublicDelivery,
  previewPublicDeliveryBenefits,
  getPublicDeliveryTracking,
  submitPublicDeliveryOrder,
} from "../resources";
import { itemDetailLines, productNeedsOptions } from "../item-options-core";
import {
  ConfigureProductModal, PublicCartLines, addConfiguredLine,
  cartTotals, configuredQuantity, plainQuantity, setPlainQuantity,
  type PublicCartLine,
} from "../public-cart";
import {
  DELIVERY_STATUS_LABELS,
  type BenefitPreview,
  type DeliveryOrderStatus,
  type FulfillmentType,
  type PublicDelivery,
  type PublicDeliveryTracking,
  type PublicProduct,
} from "../types";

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
  const [cart, setCart] = useState<PublicCartLine[]>([]);
  const [configuring, setConfiguring] = useState<PublicProduct | null>(null);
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
  const [search, setSearch] = useState("");
  const [otherNeighborhood, setOtherNeighborhood] = useState("");
  const [changeFor, setChangeFor] = useState("");
  // Fidelidade e cupons (0018): conferidos no servidor antes de
  // enviar; resgate exige código de acesso.
  const [birthday, setBirthday] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [redeemPoints, setRedeemPoints] = useState("");
  const [loyaltyCode, setLoyaltyCode] = useState("");
  const [benefitQuote, setBenefitQuote] = useState<
    (BenefitPreview & { subtotalCents: number;
                        discountCents: number }) | null>(null);
  const [benefitError, setBenefitError] = useState<string | null>(
    null);
  const [benefitBusy, setBenefitBusy] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem("olho-certo.publicTheme");
      if (saved === "light" || saved === "dark") return saved;
    } catch { /* sem storage */ }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark" : "light";
  });
  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try { localStorage.setItem("olho-certo.publicTheme", next); }
    catch { /* ok */ }
  }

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
    () => cart
      .filter((line) => line.quantity > 0 &&
        productsById.has(line.productId))
      .map((line) => ({ ...line, product: productsById.get(line.productId)! })),
    [cart, productsById],
  );
  const { totalCents: subtotal, count: cartCount } =
    cartTotals(cartLines);

  const config = menu?.config;
  // "Outro bairro" no seletor: o nome real vai no campo ao lado —
  // nunca mandar o literal "Outro" como bairro para a loja.
  const effectiveNeighborhood =
    neighborhood === "__outro__" ? otherNeighborhood : neighborhood;
  // Taxa do bairro como a API calcula: lista (sem acento/caixa) ou
  // defaultFeeCents; null = bairro não atendido.
  const neighborhoodFee = useMemo((): number | null => {
    if (!config || fulfillment === "pickup") return 0;
    if (!effectiveNeighborhood.trim()) return config.defaultFeeCents;
    const normalize = (value: string) =>
      value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
    const match = config.deliveryFees.find(
      (fee) => normalize(fee.neighborhood) === normalize(effectiveNeighborhood),
    );
    return match ? match.feeCents : config.defaultFeeCents;
  }, [config, fulfillment, effectiveNeighborhood]);
  const benefitDiscount = benefitQuote?.discountCents ?? 0;
  const total = Math.max(0, subtotal - benefitDiscount) +
    (neighborhoodFee ?? 0);
  const belowMinimum =
    config !== undefined && config.minOrderCents > 0 && subtotal < config.minOrderCents;
  const missingForMinimum = config ? config.minOrderCents - subtotal : 0;

  useEffect(() => {
    setBenefitQuote(null);
  }, [cart]);

  async function handlePreviewBenefits() {
    setBenefitBusy(true);
    setBenefitError(null);
    try {
      setBenefitQuote(await previewPublicDeliveryBenefits(token, {
        phone: phone.trim() || null,
        name: name.trim() || null,
        birthday: birthday || null,
        couponCode: couponCode.trim().toUpperCase() || null,
        redeemPoints: Number.parseInt(redeemPoints, 10) || 0,
        loyaltyCode: loyaltyCode.trim() || null,
        items: cartLines.map((line) => ({
          productId: line.product.id,
          quantity: line.quantity,
          selection: line.selection,
        })),
      }));
    } catch (err) {
      setBenefitQuote(null);
      setBenefitError(errorMessage(err));
    } finally {
      setBenefitBusy(false);
    }
  }

  function setQuantity(product: PublicProduct, quantity: number) {
    setCart((current) => setPlainQuantity(current, product, quantity));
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
    const phoneDigits = phone.replace(/\D/g, "");
    if (phoneDigits.length < 10 || phoneDigits.length > 13) {
      return "Informe um telefone/WhatsApp válido com DDD.";
    }
    if ((couponCode.trim() ||
        (Number.parseInt(redeemPoints, 10) || 0) > 0) &&
        !benefitQuote) {
      return "Confira o cupom/pontos antes de enviar o pedido " +
        "(botão “Conferir cupom/pontos”).";
    }
    if (paymentMethod === "cash" && changeFor.trim()) {
      const changeCents = parsePriceToCents(changeFor);
      if (changeCents === null || changeCents < total) {
        return `O troco precisa ser para um valor igual ou maior que o total (${formatPrice(total)}).`;
      }
    }
    if (fulfillment === "delivery") {
      if (!street.trim() || !number.trim()) return "Informe rua e número da entrega.";
      if (!effectiveNeighborhood.trim()) return "Informe o bairro da entrega.";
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
                neighborhood: effectiveNeighborhood.trim(),
                reference: reference.trim() || undefined,
              }
            : null,
        paymentMethod,
        note: [
          orderNote.trim(),
          paymentMethod === "cash" && changeFor.trim()
            ? `Troco para ${formatPrice(parsePriceToCents(changeFor) ?? 0)}`
            : "",
        ].filter(Boolean).join(" · ") || undefined,
        birthday: birthday || undefined,
        couponCode: couponCode.trim().toUpperCase() || undefined,
        redeemPoints:
          (Number.parseInt(redeemPoints, 10) || 0) || undefined,
        loyaltyCode: loyaltyCode.trim() || undefined,
        items: cartLines.map((line) => ({
          productId: line.product.id,
          quantity: line.quantity,
          note: line.note.trim() || undefined,
          selection: line.selection,
        })),
      });
      setCart([]);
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
      <main className="public-menu" data-theme={theme} data-accent="verde">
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
      <main className="public-menu" data-theme={theme} data-accent="verde">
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
  const term = search.trim().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const matchesSearch = (p: PublicDelivery["products"][number]) =>
    !term || `${p.name} ${p.description ?? ""}`.normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").toLowerCase().includes(term);
  const visibleCategories = menu.categories
    .map((category) => ({
      category,
      products: menu.products.filter(
        (p) => p.active && p.categoryId === category.id && matchesSearch(p)),
    }))
    .filter((group) => group.products.length > 0);
  const uncategorized = menu.products.filter(
    (p) => p.active && matchesSearch(p) &&
      !menu.categories.some((c) => c.id === p.categoryId),
  );
  const closed = !config.enabled || !config.acceptingOrders;

  return (
    <main
      className="public-menu"
      data-theme={theme}
      data-accent={menu.settings?.accentColor ?? "verde"}
    >
      <header className="public-hero">
        <div className="public-hero-top">
          <Brand compact />
          <button
            type="button"
            className="button button-ghost public-theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Usar tema claro" : "Usar tema escuro"}
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} size={19} />
          </button>
        </div>
        <div className="public-hero-identity">
          <TenantAvatar
            name={displayName}
            logoUrl={menu.settings?.logoUrl}
            size={56}
          />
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
          <div className="public-body">
            <div className="public-search">
              <Icon name="search" size={19} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar no cardápio…"
                aria-label="Buscar no cardápio"
                type="search"
              />
              {search && (
                <button
                  type="button"
                  className="button button-ghost public-search-clear"
                  onClick={() => setSearch("")}
                  aria-label="Limpar busca"
                >
                  <Icon name="x" size={17} />
                </button>
              )}
            </div>
          </div>
          {(visibleCategories.length > 1 || uncategorized.length > 0) &&
            !term && (
            <nav className="public-category-nav" aria-label="Categorias do cardápio">
              {visibleCategories.map(({ category }) => (
                <a key={category.id} href={`#categoria-${category.id}`}>
                  {category.name}
                </a>
              ))}
              {uncategorized.length > 0 && (
                <a href="#categoria-outros">Outros</a>
              )}
            </nav>
          )}

          <div className="public-body">
            {visibleCategories.length === 0 && uncategorized.length === 0 ? (
              <EmptyState
                icon="catalog"
                title={term ? "Nada por aqui" : "Cardápio em preparo"}
                message={term
                  ? `Nenhum item combina com “${search.trim()}”. Tente outro nome.`
                  : "Ainda não há itens disponíveis por aqui. Tente de novo daqui a pouco."}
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
                        <DeliveryProduct
                          key={product.id}
                          product={product}
                          quantity={plainQuantity(cart, product.id)}
                          configuredCount={configuredQuantity(cart, product.id)}
                          onQuantity={(q) => setQuantity(product, q)}
                          onConfigure={() => setConfiguring(product)}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
                {uncategorized.length > 0 && (
                  <section id="categoria-outros" className="public-category">
                    <h2>Outros</h2>
                    <ul className="public-products">
                      {uncategorized.map((product) => (
                        <DeliveryProduct
                          key={product.id}
                          product={product}
                          quantity={plainQuantity(cart, product.id)}
                          configuredCount={configuredQuantity(cart, product.id)}
                          onQuantity={(q) => setQuantity(product, q)}
                          onConfigure={() => setConfiguring(product)}
                        />
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}

            {configuring && menu && (
              <ConfigureProductModal
                product={configuring}
                flavors={menu.products}
                tenantPizzaMode={menu.settings?.pizzaPricingMode}
                onClose={() => setConfiguring(null)}
                onAdd={(result, quantity, note) => setCart((current) =>
                  addConfiguredLine(
                    current, configuring, result, quantity, note))}
              />
            )}

            {cartLines.length > 0 && (
              <form className="card public-cart" id="finalizar" onSubmit={handleSend}>
                <h2>Seu pedido</h2>
                <PublicCartLines
                  lines={cart}
                  productsById={productsById}
                  onChange={setCart}
                />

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
                      maxLength={120}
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
                      maxLength={20}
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
                          maxLength={200}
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
                          maxLength={20}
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
                              <option value="__outro__">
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
                            maxLength={120}
                            required
                          />
                        )}
                      </label>
                      {neighborhood === "__outro__" && (
                        <label className="field">
                          <span>Qual é o seu bairro?</span>
                          <input
                            value={otherNeighborhood}
                            onChange={(e) => setOtherNeighborhood(e.target.value)}
                            placeholder="Nome do bairro"
                            maxLength={120}
                            required
                          />
                        </label>
                      )}
                      <label className="field">
                        <span>Complemento</span>
                        <input
                          value={complement}
                          onChange={(e) => setComplement(e.target.value)}
                          placeholder="Apto, bloco, casa…"
                          maxLength={120}
                        />
                      </label>
                    </div>
                    <label className="field">
                      <span>Ponto de referência</span>
                      <input
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                        placeholder="Perto da praça, portão azul…"
                      maxLength={200}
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
                {paymentMethod === "cash" && (
                  <label className="field">
                    <span>Troco para quanto? (opcional)</span>
                    <input
                      value={changeFor}
                      onChange={(e) => setChangeFor(e.target.value)}
                      inputMode="decimal"
                      placeholder="Ex.: 100,00"
                    />
                    <small>Deixe vazio se for pagar o valor exato.</small>
                  </label>
                )}
                <label className="field">
                  <span>Observação do pedido</span>
                  <input
                    value={orderNote}
                    onChange={(e) => setOrderNote(e.target.value)}
                    placeholder="Algum recado para a loja?"
                    maxLength={500}
                  />
                </label>

                {config.loyalty && (
                  <section aria-label="Fidelidade e cupons">
                    <h3>
                      <Icon name="sparkle" size={19} /> Fidelidade e
                      cupons
                    </h3>
                    <p className="muted small-note">
                      {config.loyalty.enabled
                        ? `Seu telefone ganha ` +
                          `${config.loyalty.pointsPerReal} ponto(s) ` +
                          `por R$ 1 neste pedido. Cada ponto vale ` +
                          `${formatPrice(
                            config.loyalty.pointValueCents)} no ` +
                          `resgate (mínimo ` +
                          `${config.loyalty.minRedeemPoints}).`
                        : "Programa de pontos pausado; cupons " +
                          "continuam valendo."}{" "}
                      Desconto vale sobre os itens, sem a taxa de
                      entrega.
                    </p>
                    <div className="form-row form-row-3">
                      <label className="field">
                        <span>Cupom</span>
                        <input
                          value={couponCode}
                          onChange={(e) => {
                            setCouponCode(
                              e.target.value.toUpperCase());
                            setBenefitQuote(null);
                          }}
                          placeholder="Ex.: BEMVINDO15"
                        />
                      </label>
                      <label className="field">
                        <span>Resgatar pontos</span>
                        <input
                          type="number" min={0} value={redeemPoints}
                          onChange={(e) => {
                            setRedeemPoints(e.target.value);
                            setBenefitQuote(null);
                          }}
                          placeholder="0"
                        />
                      </label>
                      <label className="field">
                        <span>Código de acesso</span>
                        <input
                          value={loyaltyCode}
                          onChange={(e) =>
                            setLoyaltyCode(e.target.value)}
                          autoComplete="off"
                          placeholder="p/ resgatar pontos"
                        />
                      </label>
                    </div>
                    <label className="field">
                      <span>Aniversário (opcional, p/ cupom)</span>
                      <input
                        type="date" value={birthday}
                        onChange={(e) => {
                          setBirthday(e.target.value);
                          setBenefitQuote(null);
                        }}
                      />
                    </label>
                    {benefitError && (
                      <div className="alert alert-error" role="alert">
                        {benefitError}
                      </div>
                    )}
                    {benefitQuote && (
                      <p role="status">
                        Desconto conferido:{" "}
                        <strong>
                          − {formatPrice(benefitQuote.discountCents)}
                        </strong>
                        {benefitQuote.quote.coupon
                          ? ` (cupom ${benefitQuote.quote.coupon.code})`
                          : ""}
                        {benefitQuote.quote.redeemPoints > 0
                          ? ` (${benefitQuote.quote.redeemPoints} pontos)`
                          : ""}
                        . Se mudar o carrinho, confira de novo.
                      </p>
                    )}
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={benefitBusy ||
                        (!couponCode.trim() &&
                          !(Number.parseInt(redeemPoints, 10) > 0))}
                      onClick={() => void handlePreviewBenefits()}
                    >
                      {benefitBusy ? "Conferindo…"
                        : "Conferir cupom/pontos"}
                    </button>
                    <p className="muted small-note">
                      Resgatar pontos pede o código de acesso que a
                      casa te entregou — assim ninguém gasta seus
                      pontos digitando seu telefone.
                    </p>
                  </section>
                )}

                <dl className="totals-list">
                  <div>
                    <dt>Itens</dt>
                    <dd>{formatPrice(subtotal)}</dd>
                  </div>
                  <div>
                    <dt>
                      {fulfillment === "delivery"
                        ? `Taxa de entrega${effectiveNeighborhood ? ` (${effectiveNeighborhood})` : ""}`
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
                  {benefitDiscount > 0 && (
                    <div>
                      <dt>
                        Desconto
                        {benefitQuote?.quote.coupon
                          ? ` (cupom ${benefitQuote.quote.coupon.code})`
                          : ""}
                        {(benefitQuote?.quote.redeemPoints ?? 0) > 0
                          ? ` (${benefitQuote?.quote.redeemPoints} pontos)`
                          : ""}
                      </dt>
                      <dd>− {formatPrice(benefitDiscount)}</dd>
                    </div>
                  )}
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
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setTracking(await getPublicDeliveryTracking(token, trackingToken));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [token, trackingToken]);

  const finishedEarly =
    tracking?.status === "delivered" || tracking?.status === "cancelled";
  useEffect(() => {
    void load();
    if (finishedEarly) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [load, finishedEarly]);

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
                    {itemDetailLines(item).length > 0 && (
                      <span className="item-meta">
                        {itemDetailLines(item).join(" · ")}
                      </span>
                    )}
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
            {(tracking.discountCents ?? 0) > 0 && (
              <div>
                <dt>
                  Desconto
                  {tracking.couponCode
                    ? ` (cupom ${tracking.couponCode})` : ""}
                  {(tracking.loyaltyPointsRedeemed ?? 0) > 0
                    ? ` (${tracking.loyaltyPointsRedeemed} pontos)`
                    : ""}
                </dt>
                <dd>− {formatPrice(tracking.discountCents ?? 0)}</dd>
              </div>
            )}
            {tracking.fulfillmentType === "delivery" && (
              <div>
                <dt>Taxa de entrega</dt>
                <dd>{formatPrice(tracking.deliveryFeeCents)}</dd>
              </div>
            )}
            {(tracking.loyaltyPointsEarned ?? 0) > 0 && (
              <div>
                <dt>Pontos ganhos</dt>
                <dd>+ {tracking.loyaltyPointsEarned}</dd>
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
          onClick={() => {
            void copyText(
              publicUrlSync(
                `/delivery/${encodeURIComponent(token)}/orders/${encodeURIComponent(trackingToken)}`),
            ).then((ok) => setCopied(ok));
          }}
        >
          <Icon name={copied ? "check" : "copy"} size={16} />
          {copied ? "Link copiado!" : "Copiar link de acompanhamento"}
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

function DeliveryProduct({
  product,
  quantity,
  configuredCount = 0,
  onQuantity,
  onConfigure,
}: {
  product: PublicDelivery["products"][number];
  quantity: number;
  configuredCount?: number;
  onQuantity: (quantity: number) => void;
  onConfigure?: () => void;
}) {
  const needsOptions = productNeedsOptions(product);
  const [imageFailed, setImageFailed] = useState(false);
  const imageSrc = safeImageUrl(product.imageUrl);
  const showImage = Boolean(imageSrc) && !imageFailed;
  return (
    <li className={quantity > 0 || configuredCount > 0
      ? "public-product public-product-selected" : "public-product"}>
      {showImage ? (
        <img
          className="public-product-photo"
          src={imageSrc!}
          referrerPolicy="no-referrer"
          alt=""
          loading="lazy"
          decoding="async"
          width={84}
          height={84}
          onError={() => setImageFailed(true)}
        />
      ) : (
        <span className="public-product-photo public-product-placeholder"
          aria-hidden="true">
          <Icon name="catalog" size={30} />
          <span>{product.name.slice(0, 1).toUpperCase()}</span>
        </span>
      )}
      <div className="item-main public-product-main">
        <strong>{product.name}</strong>
        {product.description && (
          <span className="item-meta">{product.description}</span>
        )}
        <span className="price">
          {formatPrice(product.priceCents)}
          {needsOptions && (
            <span className="item-meta">
              {product.kind === "combo" ? " · combo" :
                product.kind === "pizza" ? " · inteira ou meio a meio" :
                " · com adicionais"}
            </span>
          )}
        </span>
      </div>
      {needsOptions ? (
        <button
          type="button" className="button button-secondary"
          onClick={onConfigure}
        >
          Escolher opções
          {configuredCount > 0 ? ` (${configuredCount} no pedido)` : ""}
        </button>
      ) : (
        <QtyStepper
          value={quantity}
          onChange={onQuantity}
          min={0}
          label={product.name}
        />
      )}
    </li>
  );
}
