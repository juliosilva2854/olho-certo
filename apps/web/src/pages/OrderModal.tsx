// Comanda aberta (modal grande do PDV): itens, lançamento, transferência,
// pedir conta, cancelamento e fechamento com desconto/taxa/divisão e
// pagamentos múltiplos. O servidor é a autoridade: valores da prévia são
// calculados aqui só para conferência; o fechamento vale pelo retorno.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../api";
import {
  EmptyState,
  ErrorState,
  Loading,
  Modal,
  QtyStepper,
  useNow,
  useToast,
} from "../components";
import {
  centsToInput,
  elapsedSecondsSince,
  formatElapsed,
  formatPrice,
  formatTime,
  parsePercent,
  parsePriceToCents,
} from "../lib";
import {
  addOrderItem,
  cancelOrder,
  cancelOrderItem,
  closeOrder,
  getOrder,
  listCategories,
  listProducts,
  requestBill,
  transferOrder,
} from "../resources";
import {
  ORDER_ITEM_STATUS_LABELS,
  ORDER_ITEM_STATUS_ORDER,
  PAYMENT_METHOD_LABELS,
  STATION_LABELS,
  STATUS_LABELS,
  canCloseOrder,
  canWrite,
  orderTitle,
  type Category,
  type DiningTable,
  type OrderDetail,
  type PaymentMethod,
  type Product,
  type Role,
} from "../types";

interface PaymentLine {
  id: number;
  method: PaymentMethod;
  amount: string;
}

const PAYMENT_METHODS = Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[];

function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function OrderModal({
  tenantId,
  orderId,
  role,
  tables,
  occupiedTableIds,
  refreshKey,
  onClose,
  onChanged,
}: {
  tenantId: string;
  orderId: string;
  role: Role | undefined;
  tables: DiningTable[];
  /** Mesas com comanda aberta (não podem receber transferência). */
  occupiedTableIds: Set<string>;
  /** Muda a cada evento de tempo real: recarrega o detalhe. */
  refreshKey: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const now = useNow(5000);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [closedResult, setClosedResult] = useState<OrderDetail | null>(null);

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  const [cancellingItemId, setCancellingItemId] = useState<string | null>(null);

  const [transferTableId, setTransferTableId] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const [closeOpen, setCloseOpen] = useState(false);
  const [discountMode, setDiscountMode] = useState<"percent" | "cents">("percent");
  const [discountValue, setDiscountValue] = useState("");
  const [serviceFeeValue, setServiceFeeValue] = useState("10");
  const [splitValue, setSplitValue] = useState("1");
  const [paymentLines, setPaymentLines] = useState<PaymentLine[]>([]);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const nextLineId = useRef(1);

  const loadDetail = useCallback(async () => {
    try {
      const loaded = await getOrder(tenantId, orderId);
      setDetail(loaded);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, orderId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail, refreshKey]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listCategories(tenantId), listProducts(tenantId)])
      .then(([loadedCategories, loadedProducts]) => {
        if (cancelled) return;
        setCategories(loadedCategories.filter((c) => c.active));
        setProducts(loadedProducts.filter((p) => p.active));
      })
      .catch((err: unknown) => {
        if (!cancelled) toast("error", `Catálogo não carregou: ${errorMessage(err)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [tenantId, toast]);

  const visibleProducts = useMemo(() => {
    const term = normalizeSearch(search.trim());
    return products.filter((p) => {
      if (categoryFilter !== "all" && p.categoryId !== categoryFilter) return false;
      return !term || normalizeSearch(p.name).includes(term);
    });
  }, [products, search, categoryFilter]);

  const freeTables = useMemo(
    () =>
      tables.filter(
        (t) => t.active && t.id !== detail?.tableId && !occupiedTableIds.has(t.id),
      ),
    [tables, detail?.tableId, occupiedTableIds],
  );

  // ---- Prévia do fechamento ----
  // desconto sobre o subtotal; taxa de serviço sobre (subtotal - desconto).
  const preview = useMemo(() => {
    if (!detail) return null;
    const subtotal = detail.subtotalCents;
    let discountCents = 0;
    let discountPercent: number | undefined;
    if (discountValue.trim()) {
      if (discountMode === "percent") {
        const pct = parsePercent(discountValue);
        if (pct !== null) {
          discountPercent = pct;
          discountCents = Math.round((subtotal * pct) / 100);
        }
      } else {
        discountCents = parsePriceToCents(discountValue) ?? 0;
      }
    }
    discountCents = Math.min(discountCents, subtotal);
    const serviceFeePercent = parsePercent(serviceFeeValue) ?? 0;
    const serviceFeeCents = Math.round(
      ((subtotal - discountCents) * serviceFeePercent) / 100,
    );
    const totalCents = subtotal - discountCents + serviceFeeCents;
    const splitCount = Math.max(1, Number.parseInt(splitValue, 10) || 1);
    const newPaidCents = paymentLines.reduce(
      (sum, line) => sum + (parsePriceToCents(line.amount) ?? 0),
      0,
    );
    const paidCents = detail.paidCents + newPaidCents;
    const remainingCents = Math.max(0, totalCents - paidCents);
    const changeCents = Math.max(0, paidCents - totalCents);
    return {
      subtotal,
      discountCents,
      discountPercent,
      serviceFeePercent,
      serviceFeeCents,
      totalCents,
      splitCount,
      perPersonCents: Math.ceil(totalCents / splitCount),
      newPaidCents,
      paidCents,
      remainingCents,
      changeCents,
    };
  }, [detail, discountMode, discountValue, serviceFeeValue, splitValue, paymentLines]);

  if (!detail && !error) {
    return (
      <Modal title="Comanda" onClose={onClose} xl>
        <Loading label="Abrindo a comanda…" />
      </Modal>
    );
  }
  if (!detail) {
    return (
      <Modal title="Comanda" onClose={onClose} xl>
        <ErrorState message={error ?? "Não deu para abrir a comanda."} onRetry={() => void loadDetail()} />
      </Modal>
    );
  }

  const title = orderTitle(detail);
  const isOpen = detail.status === "open" && !closedResult;
  const undelivered = detail.items.filter(
    (i) => i.status !== "delivered" && i.status !== "cancelled",
  ).length;
  const canClose = canCloseOrder(role);
  const canCancel = canWrite(role);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    try {
      await action();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function handleAddItem() {
    if (!selectedProduct) return;
    const product = selectedProduct;
    void run("add-item", async () => {
      await addOrderItem(tenantId, orderId, {
        productId: product.id,
        quantity,
        note: note.trim() || undefined,
      });
      toast("success", `${quantity}× ${product.name} lançado.`);
      setQuantity(1);
      setNote("");
      await loadDetail();
      onChanged();
    });
  }

  function handleCancelItem(itemId: string) {
    void run(`cancel-item-${itemId}`, async () => {
      await cancelOrderItem(tenantId, orderId, itemId);
      setCancellingItemId(null);
      toast("success", "Item cancelado.");
      await loadDetail();
      onChanged();
    });
  }

  function handleTransfer() {
    if (!transferTableId) return;
    void run("transfer", async () => {
      const updated = await transferOrder(tenantId, orderId, transferTableId);
      setDetail(updated);
      setTransferTableId("");
      toast("success", `Comanda transferida para ${updated.tableLabel ?? "outra mesa"}.`);
      onChanged();
    });
  }

  function handleRequestBill() {
    void run("request-bill", async () => {
      const updated = await requestBill(tenantId, orderId);
      setDetail(updated);
      toast("success", "Conta pedida. A mesa fica marcada em azul no PDV.");
      onChanged();
    });
  }

  function handleCancelOrder() {
    void run("cancel-order", async () => {
      await cancelOrder(tenantId, orderId, cancelReason.trim() || undefined);
      toast("success", "Comanda cancelada.");
      onChanged();
      onClose();
    });
  }

  function openClosePanel() {
    setCloseOpen(true);
    setConfirmingClose(false);
    setCloseError(null);
    if (paymentLines.length === 0 && preview) {
      setPaymentLines([
        {
          id: nextLineId.current++,
          method: "pix",
          amount: centsToInput(Math.max(0, preview.totalCents - detail!.paidCents)),
        },
      ]);
    }
  }

  function addPaymentLine(withRemaining: boolean) {
    const remaining = preview?.remainingCents ?? 0;
    setPaymentLines((lines) => [
      ...lines,
      {
        id: nextLineId.current++,
        method: "cash",
        amount: withRemaining && remaining > 0 ? centsToInput(remaining) : "",
      },
    ]);
  }

  function fillRemaining(lineId: number) {
    if (!preview) return;
    setPaymentLines((lines) =>
      lines.map((line) => {
        if (line.id !== lineId) return line;
        const others = lines
          .filter((l) => l.id !== lineId)
          .reduce((sum, l) => sum + (parsePriceToCents(l.amount) ?? 0), 0);
        const needed = preview.totalCents - detail!.paidCents - others;
        return { ...line, amount: centsToInput(Math.max(0, needed)) };
      }),
    );
  }

  function handleClose() {
    if (!preview) return;
    if (discountValue.trim()) {
      const valid =
        discountMode === "percent"
          ? parsePercent(discountValue) !== null
          : parsePriceToCents(discountValue) !== null;
      if (!valid) return setCloseError("Confira o valor do desconto.");
    }
    if (parsePercent(serviceFeeValue) === null) {
      return setCloseError("Confira a taxa de serviço (use 0 para não cobrar).");
    }
    const payments = paymentLines
      .map((line) => ({
        method: line.method,
        amountCents: parsePriceToCents(line.amount) ?? 0,
      }))
      .filter((p) => p.amountCents > 0);
    if (preview.remainingCents > 0) {
      return setCloseError(
        `Ainda faltam ${formatPrice(preview.remainingCents)} para fechar a conta.`,
      );
    }
    setCloseError(null);
    void run("close", async () => {
      const closed = await closeOrder(tenantId, orderId, {
        discountPercent:
          discountMode === "percent" && preview.discountPercent
            ? preview.discountPercent
            : undefined,
        discountCents:
          discountMode === "cents" && preview.discountCents > 0
            ? preview.discountCents
            : undefined,
        serviceFeePercent: preview.serviceFeePercent,
        splitCount: preview.splitCount,
        payments,
      });
      setClosedResult(closed);
      setDetail(closed);
      toast("success", `Comanda de ${title} fechada: ${formatPrice(closed.totalCents)}.`);
      onChanged();
    });
  }

  return (
    <Modal title={`Comanda · ${title}`} onClose={onClose} xl>
      <div className="order-meta">
        <span>
          Aberta às {formatTime(detail.openedAt)} · há{" "}
          {formatElapsed(elapsedSecondsSince(detail.openedAt, now))}
        </span>
        {detail.billRequestedAt && (
          <span className="badge badge-bill">Conta pedida às {formatTime(detail.billRequestedAt)}</span>
        )}
        {detail.status !== "open" && (
          <span className="badge badge-off">
            {detail.status === "closed" ? "Fechada" : "Cancelada"}
          </span>
        )}
        <strong className="order-meta-total">{formatPrice(detail.totalCents)}</strong>
      </div>

      {closedResult ? (
        <div className="close-result">
          <p className="close-result-check" aria-hidden="true">✓</p>
          <h3>Comanda fechada</h3>
          <dl className="totals-list">
            <div><dt>Subtotal</dt><dd>{formatPrice(closedResult.subtotalCents)}</dd></div>
            {closedResult.discountCents > 0 && (
              <div><dt>Desconto</dt><dd>− {formatPrice(closedResult.discountCents)}</dd></div>
            )}
            {closedResult.serviceFeeCents > 0 && (
              <div>
                <dt>Taxa de serviço{closedResult.serviceFeePercent ? ` (${closedResult.serviceFeePercent}%)` : ""}</dt>
                <dd>{formatPrice(closedResult.serviceFeeCents)}</dd>
              </div>
            )}
            <div className="totals-strong"><dt>Total</dt><dd>{formatPrice(closedResult.totalCents)}</dd></div>
            <div><dt>Pago</dt><dd>{formatPrice(closedResult.paidCents)}</dd></div>
            {closedResult.changeCents > 0 && (
              <div className="totals-strong"><dt>Troco</dt><dd>{formatPrice(closedResult.changeCents)}</dd></div>
            )}
            {closedResult.splitCount && closedResult.splitCount > 1 && closedResult.perPersonCents !== null && (
              <div>
                <dt>Por pessoa ({closedResult.splitCount}×)</dt>
                <dd>{formatPrice(closedResult.perPersonCents)}</dd>
              </div>
            )}
          </dl>
          <button type="button" className="button button-primary button-block" onClick={onClose}>
            Voltar ao PDV
          </button>
        </div>
      ) : (
        <div className="order-layout">
          <section className="order-column" aria-label="Itens da comanda">
            <h3 className="order-section-title">Itens</h3>
            {detail.items.length === 0 ? (
              <EmptyState
                title="Nenhum item ainda"
                message="Lance o primeiro item pelo catálogo ao lado — ele cai direto na praça certa do KDS."
              />
            ) : (
              ORDER_ITEM_STATUS_ORDER.filter((status) =>
                detail.items.some((i) => i.status === status),
              ).map((status) => (
                <div key={status} className="order-item-group">
                  <h4>
                    <span className={`badge badge-item-${status}`}>
                      {ORDER_ITEM_STATUS_LABELS[status]}
                    </span>
                  </h4>
                  <ul className="order-items">
                    {detail.items
                      .filter((i) => i.status === status)
                      .map((item) => (
                        <li
                          key={item.id}
                          className={`order-item${status === "cancelled" ? " order-item-cancelled" : ""}`}
                        >
                          <div className="item-main">
                            <strong>
                              {item.quantity}× {item.productName}
                            </strong>
                            <span className="item-meta">
                              {STATION_LABELS[item.station]} · {formatTime(item.createdAt)}
                              {item.source === "qr" && (
                                <span className="badge badge-qr">via QR</span>
                              )}
                            </span>
                            {item.note && <span className="order-item-note">“{item.note}”</span>}
                          </div>
                          <span className="price">
                            {formatPrice(item.unitPriceCents * item.quantity)}
                          </span>
                          {isOpen && item.status === "pending" &&
                            (cancellingItemId === item.id ? (
                              <span className="item-actions">
                                <button
                                  type="button"
                                  className="button button-small button-danger"
                                  disabled={busy !== null}
                                  onClick={() => handleCancelItem(item.id)}
                                >
                                  {busy === `cancel-item-${item.id}` ? "Cancelando…" : "Confirmar"}
                                </button>
                                <button
                                  type="button"
                                  className="button button-small button-ghost"
                                  onClick={() => setCancellingItemId(null)}
                                >
                                  Voltar
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="button button-small button-ghost button-text-danger"
                                onClick={() => setCancellingItemId(item.id)}
                              >
                                Cancelar item
                              </button>
                            ))}
                        </li>
                      ))}
                  </ul>
                </div>
              ))
            )}

            <dl className="totals-list">
              <div><dt>Subtotal</dt><dd>{formatPrice(detail.subtotalCents)}</dd></div>
              {detail.discountCents > 0 && (
                <div><dt>Desconto</dt><dd>− {formatPrice(detail.discountCents)}</dd></div>
              )}
              {detail.serviceFeeCents > 0 && (
                <div><dt>Taxa de serviço</dt><dd>{formatPrice(detail.serviceFeeCents)}</dd></div>
              )}
              <div className="totals-strong"><dt>Total aberto</dt><dd>{formatPrice(detail.totalCents)}</dd></div>
              {detail.paidCents > 0 && (
                <>
                  <div><dt>Já pago</dt><dd>{formatPrice(detail.paidCents)}</dd></div>
                  <div><dt>Restante</dt><dd>{formatPrice(detail.remainingCents)}</dd></div>
                </>
              )}
            </dl>
            {detail.payments.length > 0 && (
              <ul className="payment-history">
                {detail.payments.map((payment) => (
                  <li key={payment.id}>
                    {PAYMENT_METHOD_LABELS[payment.method]} · {formatTime(payment.createdAt)}
                    <strong>{formatPrice(payment.amountCents)}</strong>
                  </li>
                ))}
              </ul>
            )}

            {isOpen && (
              <div className="order-actions">
                <div className="inline-form">
                  <label className="field field-grow">
                    <span>Transferir para</span>
                    <select
                      value={transferTableId}
                      onChange={(e) => setTransferTableId(e.target.value)}
                      disabled={freeTables.length === 0}
                    >
                      <option value="">
                        {freeTables.length === 0 ? "Nenhuma mesa livre" : "Escolher mesa livre…"}
                      </option>
                      {freeTables.map((table) => (
                        <option key={table.id} value={table.id}>
                          {table.label}
                          {table.status !== "free"
                            ? ` (${STATUS_LABELS[table.status].toLowerCase()})`
                            : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={!transferTableId || busy !== null}
                    onClick={handleTransfer}
                  >
                    {busy === "transfer" ? "Transferindo…" : "Transferir"}
                  </button>
                </div>
                <div className="order-actions-row">
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy !== null || Boolean(detail.billRequestedAt)}
                    onClick={handleRequestBill}
                    title={detail.billRequestedAt ? "A conta já foi pedida" : undefined}
                  >
                    {detail.billRequestedAt ? "Conta já pedida" : "Pedir a conta"}
                  </button>
                  <button
                    type="button"
                    className="button button-ghost button-text-danger"
                    disabled={!canCancel || busy !== null}
                    title={
                      canCancel
                        ? undefined
                        : "Só dono e gerente podem cancelar uma comanda."
                    }
                    onClick={() => setCancelOpen((v) => !v)}
                  >
                    Cancelar comanda
                  </button>
                </div>
                {!canCancel && (
                  <p className="muted small-note">
                    Cancelar comanda é só para dono e gerente.
                  </p>
                )}
                {cancelOpen && canCancel && (
                  <div className="danger-panel">
                    <p>
                      Cancelar a comanda de <strong>{title}</strong>? Os itens saem do
                      KDS e a mesa é liberada. Essa ação não tem volta.
                    </p>
                    <label className="field">
                      <span>Motivo (opcional)</span>
                      <input
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="Ex.: cliente desistiu"
                      />
                    </label>
                    <div className="modal-actions">
                      <button
                        type="button"
                        className="button button-ghost"
                        onClick={() => setCancelOpen(false)}
                        disabled={busy !== null}
                      >
                        Voltar
                      </button>
                      <button
                        type="button"
                        className="button button-danger"
                        onClick={handleCancelOrder}
                        disabled={busy !== null}
                      >
                        {busy === "cancel-order" ? "Cancelando…" : "Sim, cancelar comanda"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="order-column" aria-label="Lançar item e fechar">
            {isOpen && (
              <>
                <h3 className="order-section-title">Lançar item</h3>
                <label className="field">
                  <span className="sr-only">Buscar produto</span>
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar produto…"
                    type="search"
                  />
                </label>
                <div className="area-chips" role="group" aria-label="Filtrar por categoria">
                  <button
                    type="button"
                    className={`chip chip-small${categoryFilter === "all" ? " chip-active" : ""}`}
                    onClick={() => setCategoryFilter("all")}
                  >
                    Todas
                  </button>
                  {categories.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      className={`chip chip-small${categoryFilter === category.id ? " chip-active" : ""}`}
                      onClick={() => setCategoryFilter(category.id)}
                    >
                      {category.name}
                    </button>
                  ))}
                </div>
                {products.length === 0 ? (
                  <EmptyState
                    title="Catálogo vazio"
                    message="Cadastre produtos ativos no Catálogo para lançar itens."
                  />
                ) : visibleProducts.length === 0 ? (
                  <p className="muted">Nenhum produto com esse nome ou categoria.</p>
                ) : (
                  <ul className="product-picker">
                    {visibleProducts.map((product) => (
                      <li key={product.id}>
                        <button
                          type="button"
                          className={`product-option${selectedProduct?.id === product.id ? " product-option-active" : ""}`}
                          onClick={() => setSelectedProduct(product)}
                          aria-pressed={selectedProduct?.id === product.id}
                        >
                          <span className="item-main">
                            <strong>{product.name}</strong>
                            <span className="item-meta">{STATION_LABELS[product.station]}</span>
                          </span>
                          <span className="price">{formatPrice(product.priceCents)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="add-item-panel">
                  <div className="add-item-row">
                    <span className="add-item-name">
                      {selectedProduct
                        ? selectedProduct.name
                        : "Escolha um produto acima"}
                    </span>
                    <QtyStepper
                      value={quantity}
                      onChange={setQuantity}
                      min={1}
                      label="quantidade"
                    />
                  </div>
                  <label className="field">
                    <span>Observação (opcional)</span>
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Ex.: sem cebola, ponto da carne…"
                    />
                  </label>
                  <button
                    type="button"
                    className="button button-primary button-block"
                    disabled={!selectedProduct || busy !== null}
                    onClick={handleAddItem}
                  >
                    {busy === "add-item"
                      ? "Lançando…"
                      : selectedProduct
                        ? `Lançar ${quantity}× · ${formatPrice(selectedProduct.priceCents * quantity)}`
                        : "Lançar item"}
                  </button>
                </div>

                <h3 className="order-section-title">Fechamento</h3>
                {!canClose ? (
                  <div className="alert alert-info">
                    Fechar a conta é tarefa de dono, gerente ou caixa. Peça a conta
                    acima e chame quem está no caixa.
                  </div>
                ) : !closeOpen ? (
                  <button
                    type="button"
                    className="button button-primary button-block"
                    onClick={openClosePanel}
                  >
                    Fechar a conta · {formatPrice(detail.totalCents)}
                  </button>
                ) : (
                  preview && (
                    <div className="close-panel">
                      {undelivered > 0 && (
                        <div className="alert alert-warning" role="alert">
                          {undelivered === 1
                            ? "1 item ainda não foi entregue."
                            : `${undelivered} itens ainda não foram entregues.`}{" "}
                          Entregue ou cancele no KDS antes de fechar — o servidor
                          recusa o fechamento com item pendente.
                        </div>
                      )}
                      <div className="form-row">
                        <div className="field">
                          <span>Desconto</span>
                          <div className="segmented" role="group" aria-label="Tipo de desconto">
                            <button
                              type="button"
                              className={discountMode === "percent" ? "segmented-active" : ""}
                              onClick={() => setDiscountMode("percent")}
                            >
                              %
                            </button>
                            <button
                              type="button"
                              className={discountMode === "cents" ? "segmented-active" : ""}
                              onClick={() => setDiscountMode("cents")}
                            >
                              R$
                            </button>
                          </div>
                          <input
                            value={discountValue}
                            onChange={(e) => setDiscountValue(e.target.value)}
                            inputMode="decimal"
                            placeholder={discountMode === "percent" ? "0" : "0,00"}
                            aria-label={discountMode === "percent" ? "Desconto em %" : "Desconto em R$"}
                          />
                        </div>
                        <label className="field">
                          <span>Taxa de serviço %</span>
                          <input
                            value={serviceFeeValue}
                            onChange={(e) => setServiceFeeValue(e.target.value)}
                            inputMode="decimal"
                          />
                          <small>0 = sem taxa</small>
                        </label>
                      </div>
                      <label className="field">
                        <span>Dividir entre quantas pessoas?</span>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          step={1}
                          value={splitValue}
                          onChange={(e) => setSplitValue(e.target.value)}
                        />
                        {preview.splitCount > 1 && (
                          <small>
                            {preview.splitCount}× de {formatPrice(preview.perPersonCents)} por pessoa
                          </small>
                        )}
                      </label>

                      <div className="payment-lines">
                        <span className="field-label">Pagamentos</span>
                        {paymentLines.map((line) => (
                          <div key={line.id} className="payment-line">
                            <select
                              value={line.method}
                              onChange={(e) =>
                                setPaymentLines((lines) =>
                                  lines.map((l) =>
                                    l.id === line.id
                                      ? { ...l, method: e.target.value as PaymentMethod }
                                      : l,
                                  ),
                                )
                              }
                              aria-label="Método de pagamento"
                            >
                              {PAYMENT_METHODS.map((method) => (
                                <option key={method} value={method}>
                                  {PAYMENT_METHOD_LABELS[method]}
                                </option>
                              ))}
                            </select>
                            <input
                              value={line.amount}
                              onChange={(e) =>
                                setPaymentLines((lines) =>
                                  lines.map((l) =>
                                    l.id === line.id ? { ...l, amount: e.target.value } : l,
                                  ),
                                )
                              }
                              inputMode="decimal"
                              placeholder="0,00"
                              aria-label="Valor do pagamento em R$"
                            />
                            <button
                              type="button"
                              className="button button-small button-ghost"
                              onClick={() => fillRemaining(line.id)}
                              title="Preencher com o valor que falta"
                            >
                              Restante
                            </button>
                            <button
                              type="button"
                              className="icon-button"
                              aria-label="Remover pagamento"
                              onClick={() =>
                                setPaymentLines((lines) => lines.filter((l) => l.id !== line.id))
                              }
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        <div className="order-actions-row">
                          <button
                            type="button"
                            className="button button-small button-secondary"
                            onClick={() => addPaymentLine(false)}
                          >
                            + Pagamento
                          </button>
                          <button
                            type="button"
                            className="button button-small button-secondary"
                            onClick={() => addPaymentLine(true)}
                            disabled={preview.remainingCents <= 0}
                          >
                            + Pagamento do restante ({formatPrice(preview.remainingCents)})
                          </button>
                        </div>
                      </div>

                      <dl className="totals-list">
                        <div><dt>Subtotal</dt><dd>{formatPrice(preview.subtotal)}</dd></div>
                        {preview.discountCents > 0 && (
                          <div><dt>Desconto</dt><dd>− {formatPrice(preview.discountCents)}</dd></div>
                        )}
                        <div>
                          <dt>Taxa de serviço ({preview.serviceFeePercent}%)</dt>
                          <dd>{formatPrice(preview.serviceFeeCents)}</dd>
                        </div>
                        <div className="totals-strong"><dt>Total</dt><dd>{formatPrice(preview.totalCents)}</dd></div>
                        {detail.paidCents > 0 && (
                          <div><dt>Já pago</dt><dd>{formatPrice(detail.paidCents)}</dd></div>
                        )}
                        <div><dt>Pagando agora</dt><dd>{formatPrice(preview.newPaidCents)}</dd></div>
                        {preview.remainingCents > 0 ? (
                          <div className="totals-warning">
                            <dt>Falta</dt><dd>{formatPrice(preview.remainingCents)}</dd>
                          </div>
                        ) : (
                          <div className="totals-strong">
                            <dt>Troco</dt><dd>{formatPrice(preview.changeCents)}</dd>
                          </div>
                        )}
                        {preview.splitCount > 1 && (
                          <div>
                            <dt>Por pessoa ({preview.splitCount}×)</dt>
                            <dd>{formatPrice(preview.perPersonCents)}</dd>
                          </div>
                        )}
                      </dl>

                      {closeError && (
                        <div className="alert alert-error" role="alert">{closeError}</div>
                      )}

                      {!confirmingClose ? (
                        <div className="modal-actions">
                          <button
                            type="button"
                            className="button button-ghost"
                            onClick={() => setCloseOpen(false)}
                            disabled={busy !== null}
                          >
                            Voltar
                          </button>
                          <button
                            type="button"
                            className="button button-primary"
                            disabled={busy !== null || undelivered > 0 || preview.remainingCents > 0}
                            title={
                              undelivered > 0
                                ? "Entregue todos os itens antes de fechar."
                                : preview.remainingCents > 0
                                  ? "Complete os pagamentos para fechar."
                                  : undefined
                            }
                            onClick={() => setConfirmingClose(true)}
                          >
                            Revisar e fechar · {formatPrice(preview.totalCents)}
                          </button>
                        </div>
                      ) : (
                        <div className="confirm-close">
                          <p>
                            Fechar a comanda de <strong>{title}</strong> por{" "}
                            <strong>{formatPrice(preview.totalCents)}</strong>
                            {preview.changeCents > 0 &&
                              `, com troco de ${formatPrice(preview.changeCents)}`}
                            {preview.splitCount > 1 &&
                              `, dividido em ${preview.splitCount}× de ${formatPrice(preview.perPersonCents)}`}
                            ?
                          </p>
                          <div className="modal-actions">
                            <button
                              type="button"
                              className="button button-ghost"
                              onClick={() => setConfirmingClose(false)}
                              disabled={busy !== null}
                            >
                              Voltar e ajustar
                            </button>
                            <button
                              type="button"
                              className="button button-primary"
                              onClick={handleClose}
                              disabled={busy !== null}
                            >
                              {busy === "close" ? "Fechando…" : "Confirmar fechamento"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                )}
              </>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
