// Cardápio interativo da mesa (/menu/:token), sem login, mobile-first.
// Modos (0011): coletivo (comanda compartilhada da mesa, itens com
// autor), individual (comanda por pessoa, conta/Pix separados) e
// ambos (cliente escolhe ao entrar). O token do QR identifica a mesa;
// o token do participante (localStorage) identifica a pessoa.
// A comanda atualiza por polling curto (4s) — status ao vivo sem SSE
// público. Busca, categorias fixas, fotos com placeholder, observação
// por item, revisão do carrinho, chamar garçom, pedir conta (com
// divisão igualitária no coletivo) e Pix simulado pelo celular.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, errorMessage } from "../api";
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
import { copyText, formatPrice, formatPercent, safeImageUrl } from "../lib";
import {
  applyPublicMenuBenefits,
  callFromTable,
  identifyPublicMenuCustomer,
  previewPublicMenuBenefits,
  removePublicMenuBenefits,
  createPublicPix,
  getPublicMenu,
  getPublicPix,
  getPublicSession,
  joinPublicTable,
  requestPublicBill,
  simulatePublicPixPay,
  submitPublicOrder,
} from "../resources";
import { itemDetailLines, productNeedsOptions } from "../item-options-core";
import {
  ConfigureProductModal, PublicCartLines, addConfiguredLine,
  cartTotals, configuredQuantity, plainQuantity, setPlainQuantity,
  type PublicCartLine,
} from "../public-cart";
import type {
  BenefitPreview,
  LoyaltyRules,
  MenuMode,
  OrderItemStatus,
  ParticipantMode,
  PaymentIntent,
  PublicMenu,
  PublicProduct,
  PublicSession,
} from "../types";

const CALL_COOLDOWN_SECONDS = 20;
const POLL_MS = 4000;

const ITEM_STATUS_LABELS: Record<OrderItemStatus, string> = {
  pending: "Recebido",
  preparing: "Preparando",
  ready: "Pronto",
  delivered: "Entregue",
  cancelled: "Cancelado",
};

const MODE_EXPLAIN: Record<ParticipantMode, { title: string; text: string }> = {
  collective: {
    title: "Comanda da mesa (coletiva)",
    text: "Todo mundo na mesa pede na mesma comanda, vê o que foi pedido e o total. A conta fecha a mesa toda — dá para dividir igualmente.",
  },
  individual: {
    title: "Minha comanda (individual)",
    text: "Cada pessoa tem sua comanda vinculada à mesa: pede, acompanha, pede a conta e paga separado, sem misturar com os outros.",
  },
};

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function PublicMenuPage({ token }: { token: string }) {
  const storageKey = `olho-certo.participant.${token}`;
  const [menu, setMenu] = useState<PublicMenu | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [participantToken, setParticipantToken] = useState<string | null>(
    () => {
      try {
        return localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    },
  );
  const [session, setSession] = useState<PublicSession | null>(null);
  // Token salvo neste aparelho: enquanto restaura, não mostra o
  // formulário de entrada (evita entrar de novo e duplicar comanda).
  const [restoring, setRestoring] = useState(
    () => participantToken !== null,
  );
  const [joinName, setJoinName] = useState("");
  const [joinMode, setJoinMode] = useState<ParticipantMode>("collective");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<PublicCartLine[]>([]);
  const [configuring, setConfiguring] = useState<PublicProduct | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentSummary, setSentSummary] = useState<string | null>(null);
  const [calling, setCalling] = useState(false);
  const [callMessage, setCallMessage] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [splitCount, setSplitCount] = useState(1);
  const [billing, setBilling] = useState(false);
  const [billMessage, setBillMessage] = useState<string | null>(null);
  const [pixIntent, setPixIntent] = useState<PaymentIntent | null>(null);
  const [pixImage, setPixImage] = useState<string | null>(null);
  const [pixBusy, setPixBusy] = useState(false);
  const [pixMessage, setPixMessage] = useState<string | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem("olho-certo.publicTheme");
      if (saved === "light" || saved === "dark") return saved;
    } catch { /* sem storage */ }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark" : "light";
  });
  const cartRef = useRef<HTMLElement | null>(null);
  const sessionRef = useRef<HTMLElement | null>(null);

  const menuMode: MenuMode =
    session?.menuMode ?? menu?.settings?.menuMode ??
    menu?.table.menuMode ?? "collective";
  const myMode: ParticipantMode | null = session?.mode ?? null;
  const orderClosed = session?.order.status === "closed";
  const orderCancelled = session?.order.status === "cancelled";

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

  // Restaura a sessão do participante salvo neste aparelho.
  useEffect(() => {
    if (!participantToken || session) return;
    let cancelled = false;
    setRestoring(true);
    getPublicSession(token, participantToken)
      .then((loaded) => {
        if (!cancelled) setSession(loaded);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // Sessão antiga/inválida: volta p/ a tela de entrada.
        if (err instanceof ApiError &&
            (err.status === 401 || err.status === 404)) {
          try { localStorage.removeItem(storageKey); } catch { /* ok */ }
          setParticipantToken(null);
        }
      })
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [participantToken, token]);

  // Comanda ao vivo: polling curto enquanto a página está visível.
  useEffect(() => {
    if (!participantToken || !session) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      getPublicSession(token, participantToken)
        .then(setSession)
        .catch((err: unknown) => {
          // Participante inválido (mesa reiniciada etc.): sai da
          // sessão morta em vez de ficar preso nela para sempre.
          if (err instanceof ApiError &&
              (err.status === 401 || err.status === 404)) {
            try { localStorage.removeItem(storageKey); } catch { /* ok */ }
            setParticipantToken(null);
            setSession(null);
          }
          /* outros erros: mantém a última visão; próximo ciclo tenta */
        });
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [participantToken, session !== null, token]); // eslint-disable-line

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (!sentSummary) return;
    const timer = window.setTimeout(() => setSentSummary(null), 12_000);
    return () => window.clearTimeout(timer);
  }, [sentSummary]);

  useEffect(() => {
    if (session) setSplitCount(session.order.splitCount || 1);
  }, [session?.order.id]); // eslint-disable-line

  // QR do Pix (lib carregada sob demanda, como no modal do salão).
  useEffect(() => {
    if (!pixIntent?.payload) {
      setPixImage(null);
      return;
    }
    let cancelled = false;
    import("qrcode")
      .then((mod) => mod.default.toDataURL(pixIntent.payload!, {
        width: 420, margin: 2,
        color: { dark: "#2e2a24", light: "#ffffff" },
      }))
      .then((url) => { if (!cancelled) setPixImage(url); })
      .catch(() => { if (!cancelled) setPixImage(null); });
    return () => { cancelled = true; };
  }, [pixIntent?.payload]);

  // Enquanto o Pix está pendente, acompanha a confirmação (webhook).
  useEffect(() => {
    if (!participantToken || !pixIntent || pixIntent.status !== "pending")
      return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      getPublicPix(token, participantToken, pixIntent.id)
        .then(({ intent, session: next }) => {
          setPixIntent(intent);
          setSession(next);
          if (intent.status === "paid")
            setPixMessage("Pix confirmado. Obrigado!");
        })
        .catch(() => { /* próximo ciclo */ });
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [participantToken, pixIntent?.id, pixIntent?.status, token]); // eslint-disable-line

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
  const { totalCents: cartTotal, count: cartCount } =
    cartTotals(cartLines);

  function setQuantity(product: PublicProduct, quantity: number) {
    setCart((current) => setPlainQuantity(current, product, quantity));
  }

  async function handleJoin() {
    const mode: ParticipantMode = menuMode === "both" ? joinMode : menuMode;
    if (mode === "individual" && !joinName.trim()) {
      setJoinError("Informe seu nome ou apelido para abrir sua comanda.");
      return;
    }
    setJoining(true);
    setJoinError(null);
    try {
      const joined = await joinPublicTable(token, {
        name: joinName.trim() || undefined,
        mode: menuMode === "both" ? mode : undefined,
      });
      try {
        localStorage.setItem(storageKey, joined.participantToken);
      } catch { /* segue sem persistir */ }
      setParticipantToken(joined.participantToken);
      setSession(joined.session);
    } catch (err) {
      setJoinError(errorMessage(err));
    } finally {
      setJoining(false);
    }
  }

  function handleLeave() {
    try { localStorage.removeItem(storageKey); } catch { /* ok */ }
    setParticipantToken(null);
    setSession(null);
    setPixIntent(null);
    setBillMessage(null);
    setCart([]);
  }

  async function handleSend() {
    if (cartLines.length === 0 || !participantToken) return;
    setSending(true);
    setSendError(null);
    try {
      const { session: next } = await submitPublicOrder(
        token,
        cartLines.map((line) => ({
          productId: line.product.id,
          quantity: line.quantity,
          note: line.note.trim() || undefined,
          selection: line.selection,
        })),
        participantToken,
      );
      if (next) setSession(next);
      setSentSummary(
        `${cartCount} ${cartCount === 1 ? "item enviado" : "itens enviados"} · ${formatPrice(cartTotal)}`,
      );
      setCart([]);
      sessionRef.current?.scrollIntoView({ behavior: "smooth" });
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  async function handleCallWaiter() {
    setCalling(true);
    setCallMessage(null);
    try {
      await callFromTable(token, "waiter", participantToken);
      setCallMessage("Garçom chamado! Já já alguém passa aqui.");
      setCooldown(CALL_COOLDOWN_SECONDS);
    } catch (err) {
      setCallMessage(errorMessage(err));
    } finally {
      setCalling(false);
    }
  }

  async function handleBill() {
    if (!participantToken) return;
    setBilling(true);
    setBillMessage(null);
    try {
      const result = await requestPublicBill(
        token, participantToken,
        myMode === "collective" ? splitCount : undefined);
      setSession(result.session);
      setBillMessage(myMode === "collective" && result.split.splitCount > 1
        ? `Conta pedida! Total ${formatPrice(result.split.totalCents)} dividido por ${result.split.splitCount}: ${formatPrice(result.split.perPersonCents)} por pessoa.`
        : "Conta pedida! O garçom traz para você — ou pague pelo Pix aqui mesmo.");
    } catch (err) {
      setBillMessage(errorMessage(err));
    } finally {
      setBilling(false);
    }
  }

  async function handlePix() {
    if (!participantToken) return;
    setPixBusy(true);
    setPixMessage(null);
    try {
      const result = await createPublicPix(token, participantToken);
      setPixIntent(result.intent);
      setSession(result.session);
    } catch (err) {
      setPixMessage(
        `${errorMessage(err)} Se preferir, peça a conta e pague com o garçom.`);
    } finally {
      setPixBusy(false);
    }
  }

  async function handleSimulatePix() {
    if (!participantToken || !pixIntent) return;
    setPixBusy(true);
    try {
      const result = await simulatePublicPixPay(
        token, participantToken, pixIntent.id);
      setPixIntent(result.intent);
      setSession(result.session);
      setPixMessage(result.closed
        ? "Pix confirmado e comanda fechada. Obrigado pela visita!"
        : "Pix confirmado! Sua comanda está paga.");
    } catch (err) {
      setPixMessage(errorMessage(err));
    } finally {
      setPixBusy(false);
    }
  }

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try { localStorage.setItem("olho-certo.publicTheme", next); }
    catch { /* ok */ }
  }

  if (error) {
    return (
      <main className="public-menu" data-theme={theme} data-accent="verde">
        <header className="public-hero"><Brand compact /></header>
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
      <main className="public-menu" data-theme={theme} data-accent="verde">
        <header className="public-hero"><Brand compact /></header>
        <div className="public-body">
          <Loading label="Abrindo o cardápio da sua mesa…" />
        </div>
      </main>
    );
  }

  const displayName = menu.settings?.displayName ?? menu.tenant.name;
  const accent = menu.settings?.accentColor ?? "verde";
  const term = normalizeText(search.trim());
  const matches = (p: PublicMenu["products"][number]) =>
    !term || normalizeText(`${p.name} ${p.description ?? ""}`).includes(term);
  const visibleCategories = menu.categories
    .map((category) => ({
      category,
      products: menu.products.filter(
        (p) => p.active && p.categoryId === category.id && matches(p)),
    }))
    .filter((group) => group.products.length > 0);
  const uncategorized = menu.products.filter(
    (p) => p.active && matches(p) &&
      !menu.categories.some((c) => c.id === p.categoryId));
  const nothingFound = visibleCategories.length === 0 &&
    uncategorized.length === 0;
  const order = session?.order;
  const splitPreview = order && splitCount > 1
    ? Math.ceil(order.totalCents / splitCount) : null;

  return (
    <main className="public-menu" data-theme={theme} data-accent={accent}>
      <header className="public-hero">
        <div className="public-hero-top">
          <Brand compact />
          <button
            type="button"
            className="button button-ghost public-theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === "dark"
              ? "Usar tema claro" : "Usar tema escuro"}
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
          <div>
            <h1>{displayName}</h1>
            <p className="public-table-line">
              <Icon name="pin" size={16} /> Você está na{" "}
              <strong>{menu.table.label}</strong>
              {session?.me.name && <> · Olá, <strong>{session.me.name}</strong></>}
            </p>
          </div>
        </div>
        <p>
          {myMode === "individual"
            ? "Sua comanda é só sua: peça, acompanhe e pague pelo celular."
            : myMode === "collective"
              ? "A comanda é da mesa toda: todo mundo vê os pedidos e o total ao vivo."
              : menuMode === "individual"
                ? "Aqui cada pessoa tem sua comanda. Entre com seu nome para pedir."
                : menuMode === "both"
                  ? "Você escolhe: comanda da mesa toda ou só sua. Entre para pedir."
                  : "A comanda é compartilhada pela mesa. Entre para pedir e acompanhar ao vivo."}
        </p>
        {menu.settings?.qrMessage && (
          <p className="public-qr-message">
            <Icon name="sparkle" size={18} />
            <span>{menu.settings.qrMessage}</span>
          </p>
        )}
        {session && session.participants.length > 0 && (
          <ul className="public-people" aria-label="Pessoas na mesa">
            {session.participants.map((part) => (
              <li
                key={part.id}
                className={part.isMe ? "public-person public-person-me" : "public-person"}
              >
                <Icon name={part.mode === "individual" ? "user" : "users"} size={14} />
                {part.name ?? "Cliente"}{part.isMe ? " (você)" : ""}
              </li>
            ))}
          </ul>
        )}
        <div className="public-call-actions">
          <button
            type="button"
            className="button button-secondary"
            disabled={calling || cooldown > 0}
            onClick={() => void handleCallWaiter()}
          >
            <Icon name="bell" size={18} />
            {calling ? "Chamando…"
              : cooldown > 0 ? `Garçom chamado (${cooldown}s)`
              : "Chamar garçom"}
          </button>
          {session && !orderClosed && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => sessionRef.current
                ?.scrollIntoView({ behavior: "smooth" })}
            >
              <Icon name="receipt" size={18} />
              {myMode === "individual" ? "Minha conta" : "Conta da mesa"}
              {order && order.totalCents > 0 &&
                <> · {formatPrice(order.totalCents)}</>}
            </button>
          )}
        </div>
        {callMessage && (
          <p className="public-call-message" role="status">{callMessage}</p>
        )}
      </header>

      <div className="public-body">
        {!session && restoring && (
          <section className="card public-join" aria-label="Voltando à mesa">
            <Loading label="Voltando para a sua comanda…" />
          </section>
        )}
        {!session && !restoring && (
          <section className="card public-join" aria-label="Entrar na mesa">
            <h2>
              <Icon name="qr" size={21} /> Entrar na {menu.table.label}
            </h2>
            {menuMode === "both" ? (
              <div className="public-mode-choices" role="radiogroup"
                aria-label="Como você quer pedir">
                {(["collective", "individual"] as ParticipantMode[])
                  .map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={joinMode === mode}
                      className={joinMode === mode
                        ? "public-mode-card public-mode-card-active"
                        : "public-mode-card"}
                      onClick={() => setJoinMode(mode)}
                    >
                      <strong>
                        <Icon
                          name={mode === "individual" ? "user" : "users"}
                          size={18}
                        /> {MODE_EXPLAIN[mode].title}
                      </strong>
                      <span>{MODE_EXPLAIN[mode].text}</span>
                    </button>
                  ))}
              </div>
            ) : (
              <p className="muted">{MODE_EXPLAIN[menuMode].text}</p>
            )}
            <label className="field">
              <span>
                {(menuMode === "both" ? joinMode : menuMode) === "individual"
                  ? "Seu nome ou apelido"
                  : "Seu nome ou apelido (opcional)"}
              </span>
              <input
                value={joinName}
                onChange={(e) => setJoinName(e.target.value)}
                placeholder="Ex.: Ana"
                maxLength={60}
                autoComplete="nickname"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleJoin();
                }}
              />
              <small>
                {(menuMode === "both" ? joinMode : menuMode) === "individual"
                  ? "É assim que sua comanda aparece para o garçom e a cozinha."
                  : "Ajuda a mesa a saber quem pediu cada item."}
              </small>
            </label>
            {joinError && (
              <div className="alert alert-error" role="alert">{joinError}</div>
            )}
            <button
              type="button"
              className="button button-primary public-join-button"
              disabled={joining}
              onClick={() => void handleJoin()}
            >
              {joining ? "Entrando…" : "Entrar e ver o cardápio"}
              {!joining && <Icon name="arrow-right" size={19} />}
            </button>
          </section>
        )}

        {session && order && (
          <section
            className="card public-session"
            aria-label={myMode === "individual"
              ? "Minha comanda" : "Comanda da mesa"}
            ref={sessionRef}
          >
            <div className="public-session-head">
              <h2>
                <Icon
                  name={myMode === "individual" ? "user" : "users"}
                  size={21}
                />
                {myMode === "individual"
                  ? `Minha conta${session.me.name ? ` · ${session.me.name}` : ""}`
                  : "Comanda da mesa"}
              </h2>
              <span className="badge badge-qr">
                {orderClosed ? "Fechada"
                  : orderCancelled ? "Cancelada"
                  : order.billRequestedAt ? "Conta pedida" : "Aberta"}
              </span>
            </div>

            {sentSummary && (
              <p className="public-sent-line" role="status">
                <SuccessCheck size={26} /> Pedido enviado! {sentSummary}
              </p>
            )}

            {order.items.length === 0 ? (
              <p className="muted">
                Nada pedido ainda. Escolha no cardápio abaixo e envie —
                o status aparece aqui ao vivo.
              </p>
            ) : (
              <ul className="public-session-items">
                {order.items.map((item) => (
                  <li key={item.id}>
                    <div className="public-session-item-main">
                      <span>
                        <strong>{item.quantity}×</strong> {item.productName}
                      </span>
                      <span className="item-meta">
                        {myMode === "collective" && item.authorName &&
                          <>{item.authorName} · </>}
                        {item.note && <>“{item.note}” · </>}
                        {formatPrice(item.unitPriceCents * item.quantity)}
                      </span>
                      {itemDetailLines(item).length > 0 && (
                        <span className="item-meta">
                          {itemDetailLines(item).join(" · ")}
                        </span>
                      )}

                    </div>
                    <span
                      className={`badge public-item-status public-item-status-${item.status}`}
                    >
                      {ITEM_STATUS_LABELS[item.status]}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <dl className="public-totals">
              <div><dt>Subtotal</dt><dd>{formatPrice(order.subtotalCents)}</dd></div>
              {(order.discountCents ?? 0) > 0 && (
                <div>
                  <dt>
                    Desconto
                    {order.loyalty?.couponCode
                      ? ` (cupom ${order.loyalty.couponCode})` : ""}
                    {(order.loyalty?.loyaltyPointsRedeemed ?? 0) > 0
                      ? ` (${order.loyalty?.loyaltyPointsRedeemed} pontos)`
                      : ""}
                  </dt>
                  <dd>− {formatPrice(order.discountCents ?? 0)}</dd>
                </div>
              )}
              {order.serviceFeeCents > 0 && (
                <div>
                  <dt>
                    Taxa de serviço (
                    {formatPercent(order.serviceFeePercent)})
                  </dt>
                  <dd>{formatPrice(order.serviceFeeCents)}</dd>
                </div>
              )}
              <div className="public-totals-grand">
                <dt>Total</dt><dd>{formatPrice(order.totalCents)}</dd>
              </div>
              {order.paidCents > 0 && (
                <div>
                  <dt>Já pago</dt>
                  <dd>− {formatPrice(order.paidCents)}</dd>
                </div>
              )}
              {order.paidCents > 0 && order.remainingCents > 0 && (
                <div>
                  <dt>Falta</dt><dd>{formatPrice(order.remainingCents)}</dd>
                </div>
              )}
              {order.splitCount > 1 && (
                <div>
                  <dt>Dividido por {order.splitCount}</dt>
                  <dd>{formatPrice(order.perPersonCents)} / pessoa</dd>
                </div>
              )}
            </dl>

            {menu?.settings?.loyalty && participantToken && (
              <PublicLoyaltyCard
                token={token}
                participantToken={participantToken}
                session={session}
                rules={menu.settings.loyalty}
                onSession={setSession}
              />
            )}

            {orderClosed ? (
              <div className="public-closed-box">
                <p>
                  <strong>Conta fechada.</strong>{" "}
                  {order.remainingCents === 0 && order.totalCents > 0
                    ? "Pagamento confirmado. Obrigado pela visita!"
                    : "Obrigado pela visita!"}
                </p>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={handleLeave}
                >
                  Começar uma nova comanda
                </button>
              </div>
            ) : orderCancelled ? (
              <div className="public-closed-box">
                <p>Esta comanda foi cancelada pela casa.</p>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={handleLeave}
                >
                  Entrar de novo
                </button>
              </div>
            ) : (
              <>
                {myMode === "collective" && order.totalCents > 0 && (
                  <div className="public-split">
                    <span>Dividir igualmente por</span>
                    <QtyStepper
                      value={splitCount}
                      onChange={(value) =>
                        setSplitCount(Math.max(1, Math.min(30, value)))}
                      min={1}
                      max={30}
                      label="Número de pessoas na divisão"
                    />
                    <span>
                      {splitPreview
                        ? `${formatPrice(splitPreview)} por pessoa`
                        : "sem divisão"}
                    </span>
                  </div>
                )}
                <div className="public-session-actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={billing || order.totalCents === 0}
                    onClick={() => void handleBill()}
                  >
                    <Icon name="receipt" size={18} />
                    {billing ? "Pedindo…"
                      : myMode === "individual"
                        ? "Pedir minha conta" : "Pedir a conta da mesa"}
                  </button>
                  {order.remainingCents > 0 && (
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={pixBusy}
                      onClick={() => void handlePix()}
                    >
                      <Icon name="pix" size={18} />
                      {pixBusy ? "Gerando…"
                        : `Pagar ${formatPrice(order.remainingCents)} no Pix`}
                    </button>
                  )}
                </div>
                {billMessage && (
                  <p className="public-call-message" role="status">
                    {billMessage}
                  </p>
                )}
                {pixIntent && pixIntent.status === "pending" && (
                  <div className="public-pix">
                    <h3>
                      <Icon name="pix" size={19} /> Pix de{" "}
                      {formatPrice(pixIntent.amountCents)}
                    </h3>
                    {pixImage
                      ? <img src={pixImage} alt="QR code do Pix" width={220} height={220} decoding="async" />
                      : <p className="muted">Gerando o QR do Pix…</p>}
                    {pixIntent.payload && (
                      <>
                      <label className="field">
                        <span>Pix copia e cola</span>
                        <input
                          value={pixIntent.payload}
                          readOnly
                          onFocus={(e) => e.target.select()}
                        />
                      </label>
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => {
                          void copyText(pixIntent.payload!).then((ok) =>
                            setPixMessage(ok
                              ? "Código Pix copiado. Cole no app do seu banco."
                              : "Não consegui copiar — toque no código e copie manualmente."));
                        }}
                      >
                        <Icon name="copy" size={17} /> Copiar código Pix
                      </button>
                      </>
                    )}
                    <p className="muted">
                      Ambiente de teste (Pix simulado): nenhum valor real
                      é cobrado.
                    </p>
                    <button
                      type="button"
                      className="button button-primary public-join-button"
                      disabled={pixBusy}
                      onClick={() => void handleSimulatePix()}
                    >
                      <Icon name="check" size={18} />
                      {pixBusy ? "Confirmando…" : "Já paguei (simulado)"}
                    </button>
                  </div>
                )}
                {pixMessage && (
                  <p className="public-call-message" role="status">
                    {pixMessage}
                  </p>
                )}
              </>
            )}
          </section>
        )}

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
            {uncategorized.length > 0 && <a href="#categoria-outros">Outros</a>}
          </nav>
        )}

      <div className="public-body">
        {nothingFound ? (
          <EmptyState
            icon="catalog"
            title={term ? "Nada por aqui" : "Cardápio em preparo"}
            message={term
              ? `Nenhum item combina com “${search.trim()}”. Tente outro nome.`
              : "Ainda não há itens disponíveis. Chame o garçom para fazer seu pedido."}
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
                    <ProductCard
                      key={product.id}
                      product={product}
                      quantity={plainQuantity(cart, product.id)}
                      configuredCount={configuredQuantity(cart, product.id)}
                      disabled={!session || orderClosed || orderCancelled}
                      disabledHint={orderClosed || orderCancelled
                        ? "Comanda encerrada"
                        : "Entre na mesa para pedir"}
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
                    <ProductCard
                      key={product.id}
                      product={product}
                      quantity={plainQuantity(cart, product.id)}
                      configuredCount={configuredQuantity(cart, product.id)}
                      disabled={!session || orderClosed || orderCancelled}
                      disabledHint={orderClosed || orderCancelled
                        ? "Comanda encerrada"
                        : "Entre na mesa para pedir"}
                      onQuantity={(q) => setQuantity(product, q)}
                      onConfigure={() => setConfiguring(product)}
                    />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {cartLines.length > 0 && session && !orderClosed && (
          <section className="card public-cart" ref={cartRef}
            aria-label="Revisar pedido">
            <h2>Revisar antes de enviar</h2>
            <PublicCartLines
              lines={cart}
              productsById={productsById}
              onChange={setCart}
            />
            <div className="public-cart-total">
              <span>Total deste pedido</span>
              <strong>{formatPrice(cartTotal)}</strong>
            </div>
            {menu.settings &&
              (menu.settings.showServiceFee ||
                menu.settings.suggestedTipPercent > 0) && (
                <div className="public-fee-note">
                  {menu.settings.showServiceFee &&
                    menu.settings.serviceFeePercent > 0 && (
                      <span>
                        Taxa de serviço de{" "}
                        {formatPercent(menu.settings.serviceFeePercent)} pode ser adicionada na conta.
                      </span>
                    )}
                  {menu.settings.suggestedTipPercent > 0 && (
                    <span>
                      Gorjeta sugerida:{" "}
                      {formatPercent(menu.settings.suggestedTipPercent)} — obrigado pelo carinho!
                    </span>
                  )}
                </div>
              )}
            {sendError && (
              <div className="alert alert-error" role="alert">{sendError}</div>
            )}
          </section>
        )}
      </div>

      {configuring && (
        <ConfigureProductModal
          product={configuring}
          flavors={menu.products}
          tenantPizzaMode={menu.settings?.pizzaPricingMode}
          onClose={() => setConfiguring(null)}
          onAdd={(result, quantity, note) => setCart((current) =>
            addConfiguredLine(current, configuring, result, quantity, note))}
        />
      )}

      {cartLines.length > 0 && session && !orderClosed && (
        <footer className="public-footer">
          <button
            type="button"
            className="public-footer-total public-footer-review"
            onClick={() => cartRef.current
              ?.scrollIntoView({ behavior: "smooth" })}
            aria-label="Revisar o pedido"
          >
            <span>
              {cartCount} {cartCount === 1 ? "item" : "itens"} · revisar
            </span>
            <strong>{formatPrice(cartTotal)}</strong>
          </button>
          <button
            type="button"
            className="button button-primary public-send"
            disabled={sending}
            onClick={() => void handleSend()}
          >
            {sending ? "Enviando…" : "Enviar pedido"}
            {!sending && <Icon name="arrow-right" size={19} />}
          </button>
        </footer>
      )}
    </main>
  );
}

function ProductCard({
  product,
  quantity,
  configuredCount = 0,
  disabled,
  disabledHint = "Entre na mesa para pedir",
  onQuantity,
  onConfigure,
}: {
  product: PublicMenu["products"][number];
  quantity: number;
  configuredCount?: number;
  disabled: boolean;
  disabledHint?: string;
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
      {disabled ? (
        <span className="item-meta public-product-hint">
          {disabledHint}
        </span>
      ) : needsOptions ? (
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

// Fidelidade no QR (0018): identificar pelo telefone ganha pontos
// no fechamento; cupom valida no servidor; resgatar pontos exige o
// código de acesso (ninguém gasta ponto alheio digitando telefone).
function PublicLoyaltyCard({
  token, participantToken, session, rules, onSession,
}: {
  token: string;
  participantToken: string;
  session: PublicSession;
  rules: LoyaltyRules;
  onSession: (session: PublicSession) => void;
}) {
  const [phone, setPhone] = useState("");
  const [birthday, setBirthday] = useState("");
  const [code, setCode] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [redeemPoints, setRedeemPoints] = useState("");
  const [quote, setQuote] = useState<BenefitPreview | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const order = session.order;
  const loyalty = order.loyalty;
  const applied = Boolean(loyalty?.couponCode) ||
    (loyalty?.loyaltyPointsRedeemed ?? 0) > 0;
  const closed = order.status !== "open";

  const input = () => ({
    phone: phone.trim() || null,
    birthday: birthday || null,
    couponCode: couponCode.trim().toUpperCase() || null,
    redeemPoints: Number.parseInt(redeemPoints, 10) || 0,
    loyaltyCode: code.trim() || null,
  });

  async function run(
    key: string, action: () => Promise<void>,
  ) {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (closed) {
    if (!loyalty || (!loyalty.identifiedPhoneMasked &&
        !loyalty.loyaltyPointsEarned && !applied)) return null;
    return (
      <div className="alert alert-info" role="status">
        <Icon name="sparkle" size={18} />{" "}
        {loyalty.loyaltyPointsEarned > 0
          ? `Você ganhou ${loyalty.loyaltyPointsEarned} pontos ` +
            `nesta comanda${loyalty.identifiedPhoneMasked
              ? ` (telefone ${loyalty.identifiedPhoneMasked})`
              : ""}.`
          : "Fidelidade registrada nesta comanda."}
      </div>
    );
  }

  return (
    <section className="public-loyalty" aria-label="Fidelidade e cupons">
      <h3>
        <Icon name="sparkle" size={19} /> Fidelidade e cupons
      </h3>
      <p className="muted">
        {rules.enabled
          ? `Ganhe ${rules.pointsPerReal} ponto(s) por R$ 1 ` +
            `identificando seu telefone. Cada ponto vale ` +
            `${formatPrice(rules.pointValueCents)} no resgate ` +
            `(mínimo ${rules.minRedeemPoints}).`
          : "Programa de pontos pausado; cupons continuam valendo."}
        {session.mode === "collective"
          ? " Na comanda coletiva, os pontos vão para o telefone " +
            "identificado aqui."
          : ""}
      </p>
      {loyalty?.identifiedPhoneMasked && (
        <p role="status">
          Telefone identificado:{" "}
          <strong>{loyalty.identifiedPhoneMasked}</strong>
          {balance !== null ? ` · saldo ${balance} pontos` : ""}
        </p>
      )}
      {applied ? (
        <div className="alert alert-info" role="status">
          {loyalty?.couponCode && (
            <>Cupom <strong>{loyalty.couponCode}</strong> −{" "}
            {formatPrice(loyalty.couponDiscountCents)}. </>
          )}
          {(loyalty?.loyaltyPointsRedeemed ?? 0) > 0 && (
            <>{loyalty?.loyaltyPointsRedeemed} pontos −{" "}
            {formatPrice(loyalty?.loyaltyDiscountCents ?? 0)}. </>
          )}
          Desconto aplicado nesta comanda.
          <div>
            <button
              type="button"
              className="button button-small button-ghost"
              disabled={busy !== null}
              onClick={() => void run("remove", async () => {
                const result = await removePublicMenuBenefits(
                  token, participantToken);
                onSession(result.session);
                setQuote(null);
                setMessage(
                  "Benefício removido: cupom liberado e pontos " +
                  "devolvidos.");
              })}
            >
              {busy === "remove" ? "Removendo…"
                : "Remover benefício"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="form-row">
            <label className="field">
              <span>Seu telefone (WhatsApp)</span>
              <input
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setQuote(null);
                }}
                inputMode="tel" autoComplete="tel"
                placeholder="Ex.: 11 99999-9999"
              />
            </label>
            <label className="field">
              <span>Aniversário (opcional)</span>
              <input
                type="date" value={birthday}
                onChange={(e) => {
                  setBirthday(e.target.value);
                  setQuote(null);
                }}
              />
            </label>
          </div>
          <div className="form-row form-row-3">
            <label className="field">
              <span>Cupom</span>
              <input
                value={couponCode}
                onChange={(e) => {
                  setCouponCode(e.target.value.toUpperCase());
                  setQuote(null);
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
                  setQuote(null);
                }}
                placeholder="0"
              />
            </label>
            <label className="field">
              <span>Código de acesso</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="off" placeholder="p/ resgatar/ver saldo"
              />
            </label>
          </div>
          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}
          {message && (
            <p className="public-call-message" role="status">
              {message}
            </p>
          )}
          {quote && (
            <dl className="public-totals" aria-live="polite">
              {quote.quote.coupon && (
                <div>
                  <dt>Cupom {quote.quote.coupon.code}</dt>
                  <dd>
                    − {formatPrice(quote.quote.coupon.discountCents)}
                  </dd>
                </div>
              )}
              {quote.quote.redeemPoints > 0 && (
                <div>
                  <dt>{quote.quote.redeemPoints} pontos</dt>
                  <dd>
                    − {formatPrice(quote.quote.loyaltyDiscountCents)}
                  </dd>
                </div>
              )}
              <div className="public-totals-grand">
                <dt>Desconto total</dt>
                <dd>
                  − {formatPrice(quote.quote.totalDiscountCents)}
                </dd>
              </div>
            </dl>
          )}
          <div className="public-session-actions">
            <button
              type="button" className="button button-secondary"
              disabled={busy !== null || !phone.trim()}
              onClick={() => void run("identify", async () => {
                const result = await identifyPublicMenuCustomer(
                  token, participantToken, {
                    phone: phone.trim(),
                    birthday: birthday || null,
                    loyaltyCode: code.trim() || null,
                  });
                onSession(result.session);
                setBalance(result.pointsBalance);
                setMessage(result.pointsBalance !== null
                  ? `Telefone identificado. Saldo: ` +
                    `${result.pointsBalance} pontos.`
                  : "Telefone identificado: os pontos desta " +
                    "comanda vão para você ao fechar.");
              })}
            >
              {busy === "identify" ? "Identificando…"
                : "Identificar telefone"}
            </button>
            <button
              type="button" className="button button-secondary"
              disabled={busy !== null ||
                (!couponCode.trim() &&
                  !(Number.parseInt(redeemPoints, 10) > 0))}
              onClick={() => void run("preview", async () => {
                setQuote(await previewPublicMenuBenefits(
                  token, participantToken, input()));
              })}
            >
              {busy === "preview" ? "Conferindo…"
                : "Conferir desconto"}
            </button>
            <button
              type="button" className="button button-primary"
              disabled={busy !== null ||
                (!couponCode.trim() &&
                  !(Number.parseInt(redeemPoints, 10) > 0))}
              onClick={() => void run("apply", async () => {
                const result = await applyPublicMenuBenefits(
                  token, participantToken, input());
                onSession(result.session);
                setQuote(null);
                setCouponCode("");
                setRedeemPoints("");
                setMessage("Desconto aplicado na comanda.");
              })}
            >
              {busy === "apply" ? "Aplicando…"
                : "Aplicar desconto"}
            </button>
          </div>
          <p className="muted small-note">
            Resgatar pontos pede o código de acesso que a casa te
            entregou — assim ninguém gasta seus pontos digitando seu
            telefone.
          </p>
        </>
      )}
    </section>
  );
}
