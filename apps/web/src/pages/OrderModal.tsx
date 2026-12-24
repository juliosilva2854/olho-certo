// Comanda aberta (modal grande do PDV): itens, lançamento, transferência,
// pedir conta, cancelamento e fechamento com desconto/taxa/divisão e
// pagamentos múltiplos. Fase 4: Pix/TEF simulados no fechamento (QR,
// copia-e-cola, status ao vivo), estorno, emissão fiscal simulada com
// DANFE e impressão por praça após fechar. O servidor é a autoridade:
// valores da prévia são calculados aqui só para conferência; o
// fechamento vale pelo retorno. Pagamentos eletrônicos confirmados já
// contam no pago/restante do detalhe; o corpo do fechamento leva só o
// restante manual.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../api";
import {
  EmptyState,
  ErrorState,
  Loading,
  Modal,
  QtyStepper,
  ReasonPicker,
  SuccessCheck,
  useNow,
  useToast,
} from "../components";
import { Icon } from "../icons";
import {
  ItemOptionsPicker, type SelectionResult,
} from "../item-options";
import {
  itemDetailLines, productNeedsOptions,
} from "../item-options-core";
import { useOffline } from "../offline/offline-context";
import { isOffline } from "../offline/sync";
import { useAppearance } from "../theme";
import {
  centsToInput,
  elapsedSecondsSince,
  formatDateTime,
  formatElapsed,
  formatPrice,
  formatTime,
  parsePercent,
  parsePriceToCents, formatPercent } from "../lib";
import {
  addOrderItem,
  applyOrderBenefits,
  identifyOrderCustomer,
  previewBenefits,
  removeOrderBenefits,
  cancelFiscalDocument,
  cancelOrder,
  cancelOrderItem,
  cancelPaymentIntent,
  closeOrder,
  createPixIntent,
  createPrintJob,
  createTefPayment,
  getFiscalDanfe,
  getOrder,
  getPaymentIntent,
  issueFiscalDocument,
  listCategories,
  listIntegrations,
  listOrderFiscalDocuments,
  listOrderPaymentIntents,
  listPrintJobs,
  listProducts,
  refundPaymentIntent,
  reprintPrintJob,
  requestBill,
  simulatePayPaymentIntent,
  transferOrder,
  updatePrintJobStatus,
} from "../resources";
import {
  FISCAL_DOCUMENT_STATUS_LABELS,
  reasonIsValid,
  reasonPayload,
  type AdjustmentReasonCode,
  FISCAL_DOCUMENT_TYPE_LABELS,
  ORDER_ITEM_STATUS_LABELS,
  ORDER_ITEM_STATUS_ORDER,
  PAYMENT_INTENT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  PRINT_JOB_KIND_LABELS,
  PRINT_JOB_STATUS_LABELS,
  STATION_LABELS,
  STATUS_LABELS,
  canApplyBenefits,
  canCloseOrder,
  canWrite,
  orderTitle,
  type Category,
  type DiningTable,
  type FiscalConfig,
  type FiscalDocument,
  type Integration,
  type OrderDetail,
  type PaymentIntent,
  type BenefitPreview,
  type PaymentMethod,
  type PrintJob,
  type PrintJobKind,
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
  const offlineState = useOffline();
  const offline = isOffline(offlineState);
  const { settings } = useAppearance();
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
  // Escolhas de adicionais/combo/pizza do produto selecionado.
  const [selection, setSelection] = useState<SelectionResult | null>(null);
  const [cancellingItemId, setCancellingItemId] = useState<string | null>(null);
  const [itemReasonCode, setItemReasonCode] =
    useState<AdjustmentReasonCode | "">("");
  const [itemReasonText, setItemReasonText] = useState("");

  const [transferTableId, setTransferTableId] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelReasonCode, setCancelReasonCode] =
    useState<AdjustmentReasonCode | "">("");

  const [closeOpen, setCloseOpen] = useState(false);
  const [discountMode, setDiscountMode] = useState<"percent" | "cents">("percent");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReasonCode, setDiscountReasonCode] =
    useState<AdjustmentReasonCode | "">("");
  const [discountReasonText, setDiscountReasonText] = useState("");
  // Taxa padrão vem das configurações do estabelecimento (showServiceFee
  // desligado começa sem taxa; o operador pode ajustar na hora).
  const [serviceFeeValue, setServiceFeeValue] = useState(() =>
    settings
      ? String(settings.showServiceFee ? settings.serviceFeePercent : 0).replace(".", ",")
      : "10",
  );
  const [splitValue, setSplitValue] = useState("1");
  // Se as settings chegarem depois de abrir a comanda (login recente),
  // a taxa padrão entra — desde que o fechamento ainda não tenha aberto.
  const feeSyncedRef = useRef(Boolean(settings));
  useEffect(() => {
    if (!settings || feeSyncedRef.current || closeOpen) return;
    feeSyncedRef.current = true;
    setServiceFeeValue(
      String(settings.showServiceFee ? settings.serviceFeePercent : 0).replace(".", ","),
    );
  }, [settings, closeOpen]);
  const [paymentLines, setPaymentLines] = useState<PaymentLine[]>([]);
  // Fidelidade e cupons (0018): identificar por telefone, conferir
  // cupom/pontos no servidor e aplicar na comanda ou no fechamento.
  const [custPhone, setCustPhone] = useState("");
  const [custName, setCustName] = useState("");
  const [custBirthday, setCustBirthday] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [redeemPoints, setRedeemPoints] = useState("");
  const [benefitQuote, setBenefitQuote] =
    useState<BenefitPreview | null>(null);
  const [benefitError, setBenefitError] = useState<string | null>(
    null);
  const [newAccessCode, setNewAccessCode] =
    useState<string | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const nextLineId = useRef(1);

  // Fase 4: integrações + intenções de pagamento eletrônico.
  const [integrations, setIntegrations] = useState<Integration[] | null>(null);
  const [integrationsError, setIntegrationsError] = useState<string | null>(null);
  const [intents, setIntents] = useState<PaymentIntent[]>([]);
  const [electronicAmount, setElectronicAmount] = useState("");
  const [electronicError, setElectronicError] = useState<string | null>(null);
  const [refundConfirmId, setRefundConfirmId] = useState<string | null>(null);
  const [paidFlash, setPaidFlash] = useState<string | null>(null);
  const notifiedPaidRef = useRef<Set<string>>(new Set());
  const intentsSeededRef = useRef(false);
  const pixPayloadRef = useRef<HTMLTextAreaElement | null>(null);

  const loadDetail = useCallback(async (): Promise<OrderDetail | null> => {
    try {
      const loaded = await getOrder(tenantId, orderId);
      setDetail(loaded);
      setError(null);
      return loaded;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    }
  }, [tenantId, orderId]);

  const loadIntegrations = useCallback(async () => {
    try {
      setIntegrations(await listIntegrations(tenantId));
      setIntegrationsError(null);
    } catch (err) {
      setIntegrationsError(errorMessage(err));
    }
  }, [tenantId]);

  const loadIntents = useCallback(async (): Promise<PaymentIntent[]> => {
    try {
      const loaded = await listOrderPaymentIntents(tenantId, orderId);
      setIntents(loaded);
      if (!intentsSeededRef.current) {
        // Pagamentos já confirmados antes de abrir não geram toast.
        intentsSeededRef.current = true;
        for (const intent of loaded) {
          if (intent.status === "paid") notifiedPaidRef.current.add(intent.id);
        }
      }
      return loaded;
    } catch {
      // Sem intenções a tela manual continua funcionando.
      return [];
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

  useEffect(() => {
    void loadIntegrations();
    void loadIntents();
  }, [loadIntegrations, loadIntents]);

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
    const manualDiscountCents = discountCents;
    const appliedBenefitCents =
      (detail.couponDiscountCents ?? 0) +
      (detail.loyaltyDiscountCents ?? 0);
    const benefitDiscountCents = appliedBenefitCents > 0
      ? appliedBenefitCents
      : benefitQuote?.quote.totalDiscountCents ?? 0;
    discountCents = Math.min(
      manualDiscountCents + benefitDiscountCents, subtotal);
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
      manualDiscountCents,
      benefitDiscountCents,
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
  }, [detail, discountMode, discountValue, serviceFeeValue, splitValue, paymentLines, benefitQuote]);

  // ---- Fase 4: derivados e sincronização do pagamento eletrônico ----
  const pixIntegration = integrations?.find((i) => i.type === "pix");
  const tefIntegration = integrations?.find((i) => i.type === "tef");
  const pixActive = pixIntegration?.enabled === true;
  const tefActive = tefIntegration?.enabled === true;
  const electronicActive = pixActive || tefActive;
  const activePixIntent =
    intents.find((i) => i.method === "pix" && i.status === "pending") ?? null;
  const nowFast = useNow(activePixIntent ? 1000 : 5000);

  const previewRef = useRef(preview);
  previewRef.current = preview;
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  /** Corta as linhas manuais para não passar do restante após o eletrônico. */
  const trimManualLines = useCallback((paidCents: number, totalCents: number) => {
    let allowed = Math.max(0, totalCents - paidCents);
    setPaymentLines((lines) =>
      lines.flatMap((line) => {
        const amount = parsePriceToCents(line.amount) ?? 0;
        if (amount <= 0) return [line];
        if (allowed <= 0) return [];
        const kept = Math.min(amount, allowed);
        allowed -= kept;
        return [{ ...line, amount: centsToInput(kept) }];
      }),
    );
  }, []);

  const syncAfterElectronicChange = useCallback(async () => {
    const [loaded] = await Promise.all([loadDetail(), loadIntents()]);
    if (loaded) {
      const total = previewRef.current?.totalCents ?? loaded.totalCents;
      trimManualLines(loaded.paidCents, total);
      const remaining = Math.min(
        loaded.remainingCents,
        Math.max(0, total - loaded.paidCents),
      );
      setElectronicAmount(centsToInput(Math.max(0, remaining)));
    }
    onChangedRef.current();
  }, [loadDetail, loadIntents, trimManualLines]);

  const notifyPaid = useCallback(
    (intent: PaymentIntent) => {
      if (notifiedPaidRef.current.has(intent.id)) return;
      notifiedPaidRef.current.add(intent.id);
      const message =
        intent.method === "pix"
          ? `Pix de ${formatPrice(intent.amountCents)} confirmado (simulado).`
          : `Cartão de ${formatPrice(intent.amountCents)} aprovado (simulado)${
              intent.nsu ? ` · NSU ${intent.nsu}` : ""
            }.`;
      toast("success", message);
      setPaidFlash(message);
      window.setTimeout(() => setPaidFlash(null), 7000);
    },
    [toast],
  );

  // Polling de 3s enquanto houver Pix pendente (o SSE também atualiza).
  const activePixId = activePixIntent?.id;
  useEffect(() => {
    if (!activePixId) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const intent = await getPaymentIntent(tenantId, activePixId);
          if (cancelled || intent.status === "pending") return;
          setIntents((current) =>
            current.map((i) => (i.id === intent.id ? intent : i)),
          );
          if (intent.status === "paid") {
            notifyPaid(intent);
            await syncAfterElectronicChange();
          } else {
            toast(
              "info",
              `Pix ${PAYMENT_INTENT_STATUS_LABELS[intent.status].toLowerCase()}. Gere um novo se precisar.`,
            );
            await loadIntents();
          }
        } catch {
          // Falha passageira de rede: o próximo ciclo tenta de novo.
        }
      })();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activePixId, tenantId, loadIntents, notifyPaid, syncAfterElectronicChange, toast]);

  // SSE (payment.updated etc.) chega pelo refreshKey do PDV: recarrega as
  // intenções e avisa se um pagamento confirmou fora desta tela.
  const lastRefreshKeyRef = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === lastRefreshKeyRef.current) return;
    lastRefreshKeyRef.current = refreshKey;
    void (async () => {
      const loaded = await loadIntents();
      const newlyPaid = loaded.filter(
        (i) => i.status === "paid" && !notifiedPaidRef.current.has(i.id),
      );
      if (newlyPaid.length > 0) {
        newlyPaid.forEach(notifyPaid);
        await syncAfterElectronicChange();
      }
    })();
  }, [refreshKey, loadIntents, notifyPaid, syncAfterElectronicChange]);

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
  // Cozinha acompanha a comanda, mas não lança/transfere/pede conta
  // (a API recusa: ORDER_STAFF). Esconder em vez de deixar dar erro.
  const canOperate = role !== "kitchen";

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
    if (productNeedsOptions(selectedProduct) && selection?.error) {
      toast("error", selection.error);
      return;
    }
    const product = selectedProduct;
    void run("add-item", async () => {
      const item = await addOrderItem(tenantId, orderId, {
        productId: product.id,
        quantity,
        note: note.trim() || undefined,
        selection: selection?.selection,
        estimatedUnitPriceCents: selection?.unitPriceCents,
        selectionSummary: selection?.summary || undefined,
      });
      toast("success", item.id.startsWith("local-item:")
        ? `${quantity}× ${product.name} lançado offline — ` +
          "sincroniza quando a conexão voltar. Avise a praça " +
          "verbalmente: o KDS só recebe na sincronização."
        : `${quantity}× ${product.name} lançado.`);
      setQuantity(1);
      setNote("");
      await loadDetail();
      onChanged();
    });
  }

  function handleCancelItem(itemId: string) {
    if (!reasonIsValid(itemReasonCode, itemReasonText)) {
      toast("error", "Escolha o motivo do cancelamento do item.");
      return;
    }
    void run(`cancel-item-${itemId}`, async () => {
      await cancelOrderItem(tenantId, orderId, itemId,
        reasonPayload(itemReasonCode, itemReasonText));
      setCancellingItemId(null);
      setItemReasonCode("");
      setItemReasonText("");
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
      toast("success",
        (updated as { pendingSync?: boolean }).pendingSync
          ? "Conta pedida offline — sincroniza quando a conexão voltar."
          : "Conta pedida. A mesa fica marcada em azul no PDV.");
      onChanged();
    });
  }

  function handleCancelOrder() {
    if (!reasonIsValid(cancelReasonCode, cancelReason)) {
      toast("error", "Escolha o motivo do cancelamento da comanda.");
      return;
    }
    void run("cancel-order", async () => {
      await cancelOrder(tenantId, orderId,
        reasonPayload(cancelReasonCode, cancelReason));
      toast("success", "Comanda cancelada.");
      onChanged();
      onClose();
    });
  }

  // Desconto manual acima do limite configurado exige motivo (0019);
  // o servidor impõe de novo, aqui só orienta antes de enviar.
  const discountThresholdPercent =
    settings?.discountReasonThresholdPercent ?? 10;
  const discountThresholdCents =
    settings?.discountReasonThresholdCents ?? null;
  const discountNeedsReason = Boolean(preview &&
    preview.manualDiscountCents > 0 &&
    ((preview.subtotal > 0 &&
        preview.manualDiscountCents / preview.subtotal * 100 >
          discountThresholdPercent) ||
      (discountThresholdCents !== null &&
        preview.manualDiscountCents > discountThresholdCents)));

  // Teto do eletrônico: total final da prévia (desconto/taxa) menos o já
  // pago — passar disso é o "excesso eletrônico" que o fechamento recusa.
  const electronicCapCents = preview
    ? Math.max(0, preview.totalCents - detail.paidCents)
    : detail.remainingCents;
  const defaultElectronicCents = Math.min(
    detail.remainingCents,
    electronicCapCents,
  );

  function openClosePanel() {
    setCloseOpen(true);
    setConfirmingClose(false);
    setCloseError(null);
    setElectronicError(null);
    setElectronicAmount(centsToInput(Math.max(0, defaultElectronicCents)));
    if (paymentLines.length === 0 && preview && !electronicActive) {
      // Sem Pix/TEF ativos, mantém o comportamento antigo: uma linha
      // manual já preenchida com o restante. Com eletrônico ativo, as
      // linhas manuais começam vazias para não contar o valor duas vezes.
      const remaining = Math.max(0, preview.totalCents - detail!.paidCents);
      if (remaining > 0) {
        setPaymentLines([
          { id: nextLineId.current++, method: offline ? "cash" : "pix", amount: centsToInput(remaining) },
        ]);
      }
    }
  }

  function validateElectronicAmount(): number | null {
    const amountCents = parsePriceToCents(electronicAmount);
    if (amountCents === null || amountCents <= 0) {
      setElectronicError("Informe um valor maior que zero para o Pix/cartão.");
      return null;
    }
    if (amountCents > electronicCapCents) {
      setElectronicError(
        `O valor passa do restante final (${formatPrice(electronicCapCents)}, já com desconto/taxa da prévia). Reduza para não gerar excesso eletrônico.`,
      );
      return null;
    }
    setElectronicError(null);
    return amountCents;
  }

  function handleGeneratePix() {
    const amountCents = validateElectronicAmount();
    if (amountCents === null) return;
    void run("pix-intent", async () => {
      const intent = await createPixIntent(tenantId, orderId, { amountCents });
      setIntents((current) => [
        intent,
        ...current.filter((i) => i.id !== intent.id),
      ]);
      toast(
        "info",
        `Pix de ${formatPrice(intent.amountCents)} gerado (simulado). Mostre o QR ao cliente.`,
      );
    });
  }

  function handleSimulatePay(intent: PaymentIntent) {
    void run(`simulate-pay-${intent.id}`, async () => {
      const result = await simulatePayPaymentIntent(tenantId, intent.id);
      if (result.duplicate) {
        toast("info", "Esse Pix já estava confirmado — nada foi cobrado duas vezes.");
      } else {
        notifyPaid(result.intent);
      }
      await syncAfterElectronicChange();
    });
  }

  function handleCancelPix(intent: PaymentIntent) {
    void run(`cancel-intent-${intent.id}`, async () => {
      const cancelled = await cancelPaymentIntent(tenantId, intent.id);
      setIntents((current) =>
        current.map((i) => (i.id === cancelled.id ? cancelled : i)),
      );
      toast("success", "Pix cancelado.");
    });
  }

  function handleTef() {
    const amountCents = validateElectronicAmount();
    if (amountCents === null) return;
    void run("tef", async () => {
      const intent = await createTefPayment(tenantId, orderId, { amountCents });
      setIntents((current) => [
        intent,
        ...current.filter((i) => i.id !== intent.id),
      ]);
      if (intent.status === "paid") {
        notifyPaid(intent);
        await syncAfterElectronicChange();
      } else {
        toast(
          "error",
          `Cartão recusado (simulado)${intent.failureReason ? `: ${intent.failureReason}` : "."} Tente outro meio de pagamento.`,
        );
        await loadIntents();
      }
    });
  }

  function handleRefund(intentId: string) {
    void run(`refund-${intentId}`, async () => {
      await refundPaymentIntent(tenantId, intentId);
      setRefundConfirmId(null);
      toast("success", "Pagamento estornado (simulado). O restante foi recalculado.");
      await syncAfterElectronicChange();
    });
  }

  async function handleCopyPayload() {
    const payload = activePixIntent?.payload;
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      toast("success", "Copia-e-cola do Pix copiado.");
    } catch {
      pixPayloadRef.current?.select();
      toast("info", "Selecione e copie o código manualmente.");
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

  const appliedBenefitCents =
    (detail.couponDiscountCents ?? 0) +
    (detail.loyaltyDiscountCents ?? 0);
  const hasAppliedBenefit = appliedBenefitCents > 0 ||
    Boolean(detail.couponCode);
  const benefitInput = () => ({
    phone: custPhone.trim() || detail.customerPhone || null,
    name: custName.trim() || null,
    birthday: custBirthday || null,
    couponCode: couponCode.trim().toUpperCase() || null,
    redeemPoints: Number.parseInt(redeemPoints, 10) || 0,
  });
  function clearBenefitQuote() {
    setBenefitQuote(null);
    setBenefitError(null);
  }
  function handlePreviewBenefits() {
    setBenefitError(null);
    void run("benefit-preview", async () => {
      try {
        const quote = await previewBenefits(tenantId, {
          orderId, ...benefitInput(),
        });
        setBenefitQuote(quote);
      } catch (err) {
        setBenefitQuote(null);
        setBenefitError(errorMessage(err));
      }
    });
  }
  function handleApplyBenefits() {
    setBenefitError(null);
    void run("benefit-apply", async () => {
      try {
        const updated = await applyOrderBenefits(
          tenantId, orderId, benefitInput());
        setDetail(updated);
        setBenefitQuote(null);
        setCouponCode("");
        setRedeemPoints("");
        toast("success",
          "Benefício aplicado na comanda: desconto de " +
          `${formatPrice((updated.couponDiscountCents ?? 0) +
            (updated.loyaltyDiscountCents ?? 0))}.`);
        onChanged();
      } catch (err) {
        setBenefitError(errorMessage(err));
      }
    });
  }
  function handleRemoveBenefits() {
    void run("benefit-remove", async () => {
      const updated = await removeOrderBenefits(tenantId, orderId);
      setDetail(updated);
      clearBenefitQuote();
      toast("success",
        "Benefício removido: cupom liberado e pontos devolvidos.");
      onChanged();
    });
  }
  function handleIdentifyCustomer() {
    if (!custPhone.trim()) {
      setBenefitError("Informe o telefone do cliente.");
      return;
    }
    setBenefitError(null);
    void run("identify", async () => {
      try {
        const result = await identifyOrderCustomer(
          tenantId, orderId, {
            phone: custPhone.trim(),
            name: custName.trim() || null,
            birthday: custBirthday || null,
          });
        setDetail(result.order);
        if (result.accessCode)
          setNewAccessCode(result.accessCode);
        toast("success", result.created
          ? "Cliente cadastrado na fidelidade e identificado " +
            "nesta comanda."
          : "Cliente identificado: os pontos desta comanda vão " +
            "para o telefone informado.");
        onChanged();
      } catch (err) {
        setBenefitError(errorMessage(err));
      }
    });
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
    if (discountNeedsReason &&
        !reasonIsValid(discountReasonCode, discountReasonText)) {
      return setCloseError(
        "Desconto acima do limite configurado " +
        `(${formatPercent(discountThresholdPercent)} do subtotal` +
        (discountThresholdCents !== null
          ? ` ou ${formatPrice(discountThresholdCents)}` : "") +
        ") exige motivo: escolha um da lista ou explique.");
    }
    if (preview.manualDiscountCents +
        preview.benefitDiscountCents > preview.subtotal) {
      return setCloseError(
        "Descontos somados passam do subtotal; reduza o desconto " +
        "manual ou os pontos.");
    }
    if (!hasAppliedBenefit &&
        (couponCode.trim() ||
          (Number.parseInt(redeemPoints, 10) || 0) > 0) &&
        !benefitQuote) {
      return setCloseError(
        "Confira o cupom/pontos no servidor antes de fechar " +
        "(botão “Conferir cupom/pontos” na seção Fidelidade).");
    }
    if (detail!.paidCents > preview.totalCents) {
      return setCloseError(
        "Excesso eletrônico: o já pago passa do total final. Ajuste desconto/taxa ou estorne parte do pagamento.",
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
          discountMode === "cents" &&
            preview.manualDiscountCents > 0
            ? preview.manualDiscountCents
            : undefined,
        ...(preview.manualDiscountCents > 0 &&
            reasonIsValid(discountReasonCode, discountReasonText)
          ? {
              ...(discountReasonCode
                ? { discountReasonCode } : {}),
              ...(discountReasonText.trim()
                ? { discountReasonText: discountReasonText.trim() }
                : {}),
            }
          : {}),
        serviceFeePercent: preview.serviceFeePercent,
        splitCount: preview.splitCount,
        payments,
        ...(custPhone.trim()
          ? { customerPhone: custPhone.trim() } : {}),
        ...(custName.trim()
          ? { customerName: custName.trim() } : {}),
        ...(custBirthday
          ? { customerBirthday: custBirthday } : {}),
        ...(!hasAppliedBenefit && couponCode.trim()
          ? { couponCode: couponCode.trim().toUpperCase() } : {}),
        ...(!hasAppliedBenefit &&
            (Number.parseInt(redeemPoints, 10) || 0) > 0
          ? { redeemPoints: Number.parseInt(redeemPoints, 10) }
          : {}),
      });
      setClosedResult(closed);
      setDetail(closed);
      toast("success",
        (closed as { pendingSync?: boolean }).pendingSync
          ? `Comanda de ${title} fechada offline: ` +
            `${formatPrice(closed.totalCents)} em dinheiro/manual. ` +
            "Sincroniza quando a conexão voltar."
          : `Comanda de ${title} fechada: ${formatPrice(closed.totalCents)}.`);
      onChanged();
    });
  }

  return (
    <Modal title={`Comanda · ${title}`} onClose={onClose} xl>
      {(offline ||
        (detail as { pendingSync?: boolean }).pendingSync) && (
        <p className="alert alert-warning" role="status">
          {offline
            ? "Sem conexão: lançar item, pedir conta e fechar em " +
              "dinheiro/manual entram na fila deste aparelho. Pix, " +
              "cartão, fiscal, impressão e transferência precisam de " +
              "conexão."
            : "Há operações desta comanda aguardando sincronização " +
              "neste aparelho."}
        </p>
      )}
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
          <SuccessCheck size={84} />
          <h3>Comanda fechada</h3>
          <dl className="totals-list">
            <div><dt>Subtotal</dt><dd>{formatPrice(closedResult.subtotalCents)}</dd></div>
            {closedResult.discountCents > 0 && (
              <div><dt>Desconto</dt><dd>− {formatPrice(closedResult.discountCents)}</dd></div>
            )}
            {closedResult.couponCode && (
              <div><dt>Cupom {closedResult.couponCode}</dt><dd>− {formatPrice(closedResult.couponDiscountCents ?? 0)}</dd></div>
            )}
            {(closedResult.loyaltyPointsRedeemed ?? 0) > 0 && (
              <div><dt>{closedResult.loyaltyPointsRedeemed} pontos resgatados</dt><dd>− {formatPrice(closedResult.loyaltyDiscountCents ?? 0)}</dd></div>
            )}
            {(closedResult.loyalty?.pointsEarned ?? 0) > 0 && (
              <div><dt>Pontos ganhos</dt><dd>+ {closedResult.loyalty?.pointsEarned}{closedResult.loyalty?.pointsBalance !== null && closedResult.loyalty?.pointsBalance !== undefined ? ` (saldo ${closedResult.loyalty.pointsBalance})` : ""}</dd></div>
            )}
            {closedResult.loyalty?.accessCode && (
              <div><dt>Código de acesso do cliente</dt><dd><strong>{closedResult.loyalty.accessCode}</strong></dd></div>
            )}
            {closedResult.serviceFeeCents > 0 && (
              <div>
                <dt>Taxa de serviço{closedResult.serviceFeePercent ? ` (${formatPercent(closedResult.serviceFeePercent)})` : ""}</dt>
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
          {(closedResult as { pendingSync?: boolean }).pendingSync && (
            <p className="alert alert-warning" role="status">
              Fechamento aguardando sincronização: nota fiscal e
              impressão só depois que ele chegar ao servidor.
            </p>
          )}
          <ClosedOrderExtras
            tenantId={tenantId}
            orderId={orderId}
            role={role}
            integrations={integrations}
            integrationsError={integrationsError}
            onRetryIntegrations={() => void loadIntegrations()}
            refreshKey={refreshKey}
          />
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
                icon="receipt"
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
                              {item.authorName && (
                                <span className="badge badge-qr">
                                  {item.authorName}
                                </span>
                              )}
                            </span>
                            {itemDetailLines(item).length > 0 && (
                              <ul className="item-detail-lines">
                                {itemDetailLines(item).map((line) => (
                                  <li key={line}>{line}</li>
                                ))}
                              </ul>
                            )}
                            {item.note && <span className="order-item-note">“{item.note}”</span>}
                          </div>
                          <span className="price">
                            {formatPrice(item.unitPriceCents * item.quantity)}
                          </span>
                          {isOpen && canOperate && item.status === "pending" &&
                            (cancellingItemId === item.id ? (
                              <span className="item-cancel-reason">
                                <ReasonPicker
                                  code={itemReasonCode}
                                  text={itemReasonText}
                                  onCodeChange={setItemReasonCode}
                                  onTextChange={setItemReasonText}
                                  label="Motivo do cancelamento"
                                />
                                <span className="item-actions">
                                  <button
                                    type="button"
                                    className="button button-small button-danger"
                                    disabled={busy !== null ||
                                      !reasonIsValid(itemReasonCode,
                                        itemReasonText)}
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
              {(detail.manualDiscountCents ?? 0) > 0 && (
                <div><dt>Desconto manual</dt><dd>− {formatPrice(detail.manualDiscountCents ?? 0)}</dd></div>
              )}
              {detail.couponCode && (
                <div><dt>Cupom {detail.couponCode}</dt><dd>− {formatPrice(detail.couponDiscountCents ?? 0)}</dd></div>
              )}
              {(detail.loyaltyPointsRedeemed ?? 0) > 0 && (
                <div><dt>{detail.loyaltyPointsRedeemed} pontos resgatados</dt><dd>− {formatPrice(detail.loyaltyDiscountCents ?? 0)}</dd></div>
              )}
              {detail.discountCents > 0 &&
                !(detail.manualDiscountCents ?? 0) &&
                !detail.couponCode &&
                !(detail.loyaltyPointsRedeemed ?? 0) && (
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
                  <li
                    key={payment.id}
                    className={payment.reversedAt ? "payment-reversed" : undefined}
                  >
                    <span className="payment-history-main">
                      {PAYMENT_METHOD_LABELS[payment.method]} ·{" "}
                      {formatTime(payment.createdAt)}
                      {payment.provider ? ` · ${payment.provider}` : ""}
                      {payment.nsu ? ` · NSU ${payment.nsu}` : ""}
                      {payment.authCode ? ` · aut. ${payment.authCode}` : ""}
                      {payment.reversedAt && (
                        <span className="badge badge-off">estornado</span>
                      )}
                    </span>
                    <strong>{formatPrice(payment.amountCents)}</strong>
                    {payment.paymentIntentId &&
                      !payment.reversedAt &&
                      canCancel &&
                      (refundConfirmId === payment.paymentIntentId ? (
                        <span className="item-actions">
                          <button
                            type="button"
                            className="button button-small button-danger"
                            disabled={busy !== null}
                            onClick={() => handleRefund(payment.paymentIntentId!)}
                          >
                            {busy === `refund-${payment.paymentIntentId}`
                              ? "Estornando…"
                              : "Confirmar estorno"}
                          </button>
                          <button
                            type="button"
                            className="button button-small button-ghost"
                            onClick={() => setRefundConfirmId(null)}
                          >
                            Voltar
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="button button-small button-ghost button-text-danger"
                          disabled={busy !== null}
                          onClick={() => setRefundConfirmId(payment.paymentIntentId!)}
                        >
                          Estornar
                        </button>
                      ))}
                  </li>
                ))}
              </ul>
            )}

            {isOpen && detail.parentOrderId && (
              <p className="muted">
                Comanda individual de {detail.participantName ?? "cliente"}:
                feche esta comanda aqui ou a mesa inteira no PDV. Para
                mudar de mesa, transfira a comanda principal da mesa.
              </p>
            )}
            {isOpen && canOperate && (
              <div className="order-actions">
                {!detail.parentOrderId && (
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
                    disabled={!transferTableId || busy !== null || offline}
                    title={offline
                      ? "Transferir mesa precisa de conexão"
                      : undefined}
                    onClick={handleTransfer}
                  >
                    {busy === "transfer" ? "Transferindo…" : "Transferir"}
                  </button>
                </div>
                )}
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
                    disabled={!canCancel || busy !== null || offline}
                    title={
                      offline
                        ? "Cancelar comanda precisa de conexão"
                        : canCancel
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
                    <ReasonPicker
                      code={cancelReasonCode}
                      text={cancelReason}
                      onCodeChange={setCancelReasonCode}
                      onTextChange={setCancelReason}
                      label="Motivo do cancelamento"
                    />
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
                        disabled={busy !== null ||
                          !reasonIsValid(cancelReasonCode, cancelReason)}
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
            {isOpen && !canOperate && (
              <div className="alert alert-info">
                Modo leitura para a cozinha: acompanhe os itens aqui e
                avance a produção no KDS. Lançar, transferir e fechar é
                da equipe do salão/caixa.
              </div>
            )}
            {isOpen && canOperate && (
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
                    aria-pressed={categoryFilter === "all"}
                    onClick={() => setCategoryFilter("all")}
                  >
                    Todas
                  </button>
                  {categories.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      className={`chip chip-small${categoryFilter === category.id ? " chip-active" : ""}`}
                      aria-pressed={categoryFilter === category.id}
                      onClick={() => setCategoryFilter(category.id)}
                    >
                      {category.name}
                    </button>
                  ))}
                </div>
                {products.length === 0 ? (
                  <EmptyState
                    icon="catalog"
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
                            <span className="item-meta">
                              {STATION_LABELS[product.station]}
                              {product.kind === "combo" ? " · Combo" : ""}
                              {product.kind === "pizza" ? " · Pizza" : ""}
                              {(product.modifierGroups?.length ?? 0) > 0
                                ? " · com opções" : ""}
                            </span>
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
                  {selectedProduct &&
                    productNeedsOptions(selectedProduct) && (
                    <ItemOptionsPicker
                      key={selectedProduct.id}
                      product={selectedProduct}
                      flavors={products}
                      tenantPizzaMode={
                        settings?.pizzaPricingMode ?? "highest"}
                      onChange={setSelection}
                    />
                  )}
                  <label className="field">
                    <span>Observação (opcional)</span>
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Ex.: sem cebola, ponto da carne…"
                      maxLength={500}
                    />
                  </label>
                  <button
                    type="button"
                    className="button button-primary button-block"
                    disabled={!selectedProduct || busy !== null ||
                      (productNeedsOptions(selectedProduct) &&
                        Boolean(selection?.error))}
                    onClick={handleAddItem}
                  >
                    {busy === "add-item"
                      ? "Lançando…"
                      : selectedProduct
                        ? `Lançar ${quantity}× · ${formatPrice((selection?.unitPriceCents ?? selectedProduct.priceCents) * quantity)}`
                        : "Lançar item"}
                  </button>
                </div>

                {isOpen && canApplyBenefits(role) && (
                  <>
                    <h3 className="order-section-title">
                      Fidelidade e cupons
                    </h3>
                    <div className="close-panel">
                      {detail.customerPhone && (
                        <p className="muted small-note" role="status">
                          Cliente identificado:{" "}
                          {detail.customerName
                            ? `${detail.customerName} · ` : ""}
                          {detail.customerPhone} — os pontos desta
                          comanda vão para esse telefone ao fechar.
                        </p>
                      )}
                      {hasAppliedBenefit ? (
                        <div className="alert alert-info" role="status">
                          {detail.couponCode && (
                            <>Cupom <strong>{detail.couponCode}</strong>
                            {" "}− {formatPrice(
                              detail.couponDiscountCents ?? 0)}. </>
                          )}
                          {(detail.loyaltyPointsRedeemed ?? 0) > 0 && (
                            <>{detail.loyaltyPointsRedeemed} pontos
                            resgatados − {formatPrice(
                              detail.loyaltyDiscountCents ?? 0)}. </>
                          )}
                          Desconto já aplicado nesta comanda.
                          <div>
                            <button
                              type="button"
                              className="button button-small button-ghost"
                              disabled={busy !== null || offline}
                              onClick={handleRemoveBenefits}
                            >
                              {busy === "benefit-remove"
                                ? "Removendo…"
                                : "Remover benefício (libera cupom e devolve pontos)"}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="form-row">
                            <label className="field">
                              <span>Telefone do cliente</span>
                              <input
                                value={custPhone}
                                onChange={(e) => {
                                  setCustPhone(e.target.value);
                                  clearBenefitQuote();
                                }}
                                inputMode="tel"
                                placeholder="Ex.: 11 99999-9999"
                              />
                              <small>
                                ganha pontos ao fechar; exigido p/
                                resgatar e p/ cupons com limite por
                                cliente
                              </small>
                            </label>
                            <label className="field">
                              <span>Nome (opcional)</span>
                              <input
                                value={custName}
                                onChange={(e) =>
                                  setCustName(e.target.value)}
                                maxLength={120}
                              />
                            </label>
                          </div>
                          <div className="form-row form-row-3">
                            <label className="field">
                              <span>Aniversário (opcional)</span>
                              <input
                                type="date" value={custBirthday}
                                onChange={(e) => {
                                  setCustBirthday(e.target.value);
                                  clearBenefitQuote();
                                }}
                              />
                            </label>
                            <label className="field">
                              <span>Cupom</span>
                              <input
                                value={couponCode}
                                onChange={(e) => {
                                  setCouponCode(
                                    e.target.value.toUpperCase());
                                  clearBenefitQuote();
                                }}
                                placeholder="Ex.: BEMVINDO15"
                                disabled={offline}
                              />
                            </label>
                            <label className="field">
                              <span>Resgatar pontos</span>
                              <input
                                type="number" min={0}
                                value={redeemPoints}
                                onChange={(e) => {
                                  setRedeemPoints(e.target.value);
                                  clearBenefitQuote();
                                }}
                                placeholder="0"
                                disabled={offline}
                              />
                            </label>
                          </div>
                          {offline && (
                            <p className="alert alert-warning" role="status">
                              Sem conexão: cupom e resgate de pontos
                              não validam offline (saldo, limites e
                              validade são conferidos no servidor).
                              O telefone pode ser informado — os
                              pontos de ganho entram na sincronização.
                            </p>
                          )}
                          {benefitError && (
                            <div className="alert alert-error" role="alert">
                              {benefitError}
                            </div>
                          )}
                          {benefitQuote && (
                            <dl className="totals-list" aria-live="polite">
                              {benefitQuote.quote.coupon && (
                                <div>
                                  <dt>
                                    Cupom {benefitQuote.quote.coupon.code}
                                  </dt>
                                  <dd>
                                    − {formatPrice(
                                      benefitQuote.quote.coupon
                                        .discountCents)}
                                  </dd>
                                </div>
                              )}
                              {benefitQuote.quote.redeemPoints > 0 && (
                                <div>
                                  <dt>
                                    {benefitQuote.quote.redeemPoints}{" "}
                                    pontos
                                  </dt>
                                  <dd>
                                    − {formatPrice(
                                      benefitQuote.quote
                                        .loyaltyDiscountCents)}
                                  </dd>
                                </div>
                              )}
                              {benefitQuote.quote.account && (
                                <div>
                                  <dt>Saldo do cliente</dt>
                                  <dd>
                                    {benefitQuote.quote.account
                                      .pointsBalance} pontos
                                  </dd>
                                </div>
                              )}
                              {benefitQuote.pointsToEarnEstimate !==
                                  undefined && (
                                <div>
                                  <dt>Ganha ao fechar (estimativa)</dt>
                                  <dd>
                                    {benefitQuote.pointsToEarnEstimate}{" "}
                                    pontos
                                  </dd>
                                </div>
                              )}
                            </dl>
                          )}
                          {newAccessCode && (
                            <div className="alert alert-info" role="status">
                              Cliente novo na fidelidade: entregue o
                              código de acesso{" "}
                              <strong>{newAccessCode}</strong> (senha
                              p/ consultar saldo e resgatar no
                              QR/delivery). Ele não aparece de novo.
                            </div>
                          )}
                          <div className="item-actions">
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={busy !== null || offline ||
                                (!custPhone.trim() &&
                                  !detail.customerPhone &&
                                  !couponCode.trim())}
                              onClick={handlePreviewBenefits}
                            >
                              {busy === "benefit-preview"
                                ? "Conferindo…"
                                : "Conferir cupom/pontos"}
                            </button>
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={busy !== null || offline ||
                                (!couponCode.trim() &&
                                  !(Number.parseInt(
                                    redeemPoints, 10) > 0))}
                              onClick={handleApplyBenefits}
                            >
                              {busy === "benefit-apply"
                                ? "Aplicando…"
                                : "Aplicar na comanda"}
                            </button>
                            <button
                              type="button"
                              className="button button-ghost"
                              disabled={busy !== null || offline ||
                                !custPhone.trim()}
                              onClick={handleIdentifyCustomer}
                            >
                              {busy === "identify"
                                ? "Identificando…"
                                : "Identificar cliente"}
                            </button>
                          </div>
                          <p className="muted small-note">
                            Aplicar agora grava o desconto na comanda
                            (garçom também pode); ou confira e feche
                            direto — o benefício entra no fechamento.
                          </p>
                        </>
                      )}
                    </div>
                  </>
                )}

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
                          {offline
                            ? "Fechando offline em dinheiro/manual, os " +
                              "itens são marcados entregues na " +
                              "sincronização — confira se já foram " +
                              "servidos."
                            : "Entregue ou cancele no KDS antes de " +
                              "fechar — o servidor recusa o fechamento " +
                              "com item pendente."}
                        </div>
                      )}
                      <div className="form-row">
                        <div className="field">
                          <span>Desconto</span>
                          <div className="segmented" role="group" aria-label="Tipo de desconto">
                            <button
                              type="button"
                              className={discountMode === "percent" ? "segmented-active" : ""}
                              aria-pressed={discountMode === "percent"}
                              onClick={() => setDiscountMode("percent")}
                            >
                              %
                            </button>
                            <button
                              type="button"
                              className={discountMode === "cents" ? "segmented-active" : ""}
                              aria-pressed={discountMode === "cents"}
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
                          <small>
                            0 = sem taxa
                            {settings && settings.suggestedTipPercent > 0
                              ? ` · gorjeta sugerida pela casa: ${formatPercent(settings.suggestedTipPercent)}`
                              : ""}
                          </small>
                        </label>
                      </div>
                      {preview.manualDiscountCents > 0 && (
                        <div className="discount-reason">
                          <ReasonPicker
                            code={discountReasonCode}
                            text={discountReasonText}
                            onCodeChange={setDiscountReasonCode}
                            onTextChange={setDiscountReasonText}
                            label="Motivo do desconto"
                            required={discountNeedsReason}
                          />
                          <small className="muted">
                            {discountNeedsReason
                              ? "Desconto acima do limite configurado " +
                                `(${formatPercent(discountThresholdPercent)}` +
                                " do subtotal" +
                                (discountThresholdCents !== null
                                  ? ` ou ${formatPrice(discountThresholdCents)}`
                                  : "") +
                                "): o motivo é obrigatório e fica " +
                                "registrado com seu nome."
                              : "Abaixo do limite o motivo é opcional, " +
                                "mas ajuda o relatório do dono."}
                          </small>
                        </div>
                      )}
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

                      <div className="electronic-panel">
                        <span className="field-label">
                          Pagamento eletrônico{" "}
                          <span className="badge badge-sandbox">Simulado</span>
                        </span>
                        {!integrations && !integrationsError ? (
                          <p className="muted small-note">
                            Consultando as integrações…
                          </p>
                        ) : integrationsError ? (
                          <div className="alert alert-warning" role="alert">
                            Não deu para consultar Pix/TEF ({integrationsError}).
                            O fechamento manual abaixo continua funcionando.{" "}
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => void loadIntegrations()}
                            >
                              Tentar de novo
                            </button>
                          </div>
                        ) : !electronicActive ? (
                          <p className="muted small-note">
                            Pix e TEF não estão ativados. Ative em{" "}
                            <strong>Integrações</strong> (modo simulado) para
                            gerar QR Pix ou cobrar no cartão por aqui.
                          </p>
                        ) : (
                          <>
                            <p className="muted small-note">
                              Sandbox: nenhum provedor real é acionado. O
                              valor confirmado entra no pago/restante na hora;
                              o fechamento leva só o restante manual.
                            </p>
                            <div className="electronic-amount-row">
                              <label className="field field-grow">
                                <span>Valor (Pix ou cartão)</span>
                                <input
                                  value={electronicAmount}
                                  onChange={(e) =>
                                    setElectronicAmount(e.target.value)
                                  }
                                  inputMode="decimal"
                                  placeholder="0,00"
                                  aria-label="Valor do pagamento eletrônico em R$"
                                />
                                <small>
                                  Restante da comanda:{" "}
                                  {formatPrice(detail.remainingCents)} · teto
                                  com desconto/taxa:{" "}
                                  {formatPrice(electronicCapCents)}
                                </small>
                              </label>
                              <button
                                type="button"
                                className="button button-small button-ghost"
                                onClick={() =>
                                  setElectronicAmount(
                                    centsToInput(defaultElectronicCents),
                                  )
                                }
                                title="Preencher com o restante da comanda"
                              >
                                Restante
                              </button>
                              {electronicCapCents > defaultElectronicCents && (
                                <button
                                  type="button"
                                  className="button button-small button-ghost"
                                  onClick={() =>
                                    setElectronicAmount(
                                      centsToInput(electronicCapCents),
                                    )
                                  }
                                  title="Incluir a taxa de serviço da prévia no valor eletrônico"
                                >
                                  Total final
                                </button>
                              )}
                            </div>
                            {electronicError && (
                              <div className="alert alert-error" role="alert">
                                {electronicError}
                              </div>
                            )}
                            <div className="order-actions-row">
                              {pixActive && (
                                <button
                                  type="button"
                                  className="button button-secondary"
                                  disabled={busy !== null || offline || Boolean(activePixIntent)}
                                  title={
                                    offline
                                      ? "Pix precisa de conexão"
                                      : activePixIntent
                                        ? "Já há um Pix aguardando pagamento abaixo"
                                        : undefined
                                  }
                                  onClick={handleGeneratePix}
                                >
                                  {busy === "pix-intent"
                                    ? "Gerando Pix…"
                                    : "Gerar Pix"}
                                </button>
                              )}
                              {tefActive && (
                                <button
                                  type="button"
                                  className="button button-secondary"
                                  disabled={busy !== null || offline}
                                  title={offline
                                    ? "Cartão (TEF) precisa de conexão"
                                    : undefined}
                                  onClick={handleTef}
                                >
                                  {busy === "tef"
                                    ? "Passando o cartão…"
                                    : "Cartão (TEF simulado)"}
                                </button>
                              )}
                            </div>

                            {activePixIntent && (
                              <div className="pix-panel">
                                <div className="pix-panel-head">
                                  <strong>
                                    Pix de {formatPrice(activePixIntent.amountCents)}
                                  </strong>
                                  <span className="badge badge-intent-pending">
                                    {PAYMENT_INTENT_STATUS_LABELS[activePixIntent.status]}
                                  </span>
                                </div>
                                {activePixIntent.payload ? (
                                  <>
                                    <PixQrImage payload={activePixIntent.payload} />
                                    <label className="field">
                                      <span>Pix copia-e-cola</span>
                                      <textarea
                                        ref={pixPayloadRef}
                                        value={activePixIntent.payload}
                                        readOnly
                                        rows={3}
                                        onFocus={(e) => e.target.select()}
                                      />
                                    </label>
                                    <button
                                      type="button"
                                      className="button button-small button-secondary"
                                      onClick={() => void handleCopyPayload()}
                                    >
                                      <Icon name="copy" size={15} /> Copiar código
                                    </button>
                                  </>
                                ) : (
                                  <p className="muted small-note">
                                    A API não devolveu o copia-e-cola deste Pix.
                                  </p>
                                )}
                                {activePixIntent.expiresAt && (
                                  <p className="muted small-note" role="status">
                                    {(() => {
                                      const secondsLeft = Math.floor(
                                        (Date.parse(activePixIntent.expiresAt) -
                                          nowFast) /
                                          1000,
                                      );
                                      return secondsLeft > 0
                                        ? `Expira em ${formatElapsed(secondsLeft)} (às ${formatTime(activePixIntent.expiresAt)}). Status atualiza sozinho.`
                                        : "Prazo de expiração vencido — aguardando a API marcar como expirado.";
                                    })()}
                                  </p>
                                )}
                                <div className="order-actions-row">
                                  <button
                                    type="button"
                                    className="button button-small button-primary"
                                    disabled={busy !== null}
                                    onClick={() => handleSimulatePay(activePixIntent)}
                                  >
                                    {busy === `simulate-pay-${activePixIntent.id}`
                                      ? "Confirmando…"
                                      : "Simular pagamento (ambiente de teste)"}
                                  </button>
                                  <button
                                    type="button"
                                    className="button button-small button-ghost button-text-danger"
                                    disabled={busy !== null}
                                    onClick={() => handleCancelPix(activePixIntent)}
                                  >
                                    {busy === `cancel-intent-${activePixIntent.id}`
                                      ? "Cancelando…"
                                      : "Cancelar Pix"}
                                  </button>
                                </div>
                                <p className="muted small-note">
                                  “Simular pagamento” faz o papel do webhook do
                                  PSP — só existe no ambiente de teste.
                                </p>
                              </div>
                            )}

                            {paidFlash && (
                              <div className="pix-paid-flash" role="status">
                                <SuccessCheck size={46} />
                                <span>{paidFlash}</span>
                              </div>
                            )}

                            {intents.length > 0 && (
                              <ul className="intent-history">
                                {intents.slice(0, 5).map((intent) => (
                                  <li key={intent.id}>
                                    <span className="payment-history-main">
                                      {intent.method === "pix" ? "Pix" : "Cartão"}{" "}
                                      · {formatTime(intent.createdAt)}
                                      {intent.provider
                                        ? ` · ${intent.provider}`
                                        : ""}
                                      {intent.nsu ? ` · NSU ${intent.nsu}` : ""}
                                      {intent.authCode
                                        ? ` · aut. ${intent.authCode}`
                                        : ""}
                                      {intent.failureReason
                                        ? ` · ${intent.failureReason}`
                                        : ""}
                                      {intent.refundedAt && (
                                        <span className="badge badge-off">
                                          estornado
                                        </span>
                                      )}
                                    </span>
                                    <span
                                      className={`badge badge-intent-${intent.status}`}
                                    >
                                      {PAYMENT_INTENT_STATUS_LABELS[intent.status]}
                                    </span>
                                    <strong>{formatPrice(intent.amountCents)}</strong>
                                    {intent.status === "paid" &&
                                      !intent.refundedAt &&
                                      canCancel &&
                                      (refundConfirmId === intent.id ? (
                                        <span className="item-actions">
                                          <button
                                            type="button"
                                            className="button button-small button-danger"
                                            disabled={busy !== null}
                                            onClick={() => handleRefund(intent.id)}
                                          >
                                            {busy === `refund-${intent.id}`
                                              ? "Estornando…"
                                              : "Confirmar estorno"}
                                          </button>
                                          <button
                                            type="button"
                                            className="button button-small button-ghost"
                                            onClick={() => setRefundConfirmId(null)}
                                          >
                                            Voltar
                                          </button>
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          className="button button-small button-ghost button-text-danger"
                                          disabled={busy !== null}
                                          onClick={() => setRefundConfirmId(intent.id)}
                                        >
                                          Estornar
                                        </button>
                                      ))}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {!canCancel && intents.some(
                              (i) => i.status === "paid" && !i.refundedAt,
                            ) && (
                              <p className="muted small-note">
                                Estorno de pagamento eletrônico é só para dono
                                e gerente.
                              </p>
                            )}
                          </>
                        )}
                      </div>

                      <div className="payment-lines">
                        <span className="field-label">Pagamentos manuais</span>
                        {paymentLines.length === 0 && (
                          <p className="muted small-note">
                            {preview.remainingCents > 0
                              ? `Faltam ${formatPrice(preview.remainingCents)} — pague pelo Pix/cartão acima ou adicione um pagamento manual.`
                              : "Nada manual a pagar: o eletrônico já cobriu a conta."}
                          </p>
                        )}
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
                                <option
                                  key={method}
                                  value={method}
                                  disabled={offline &&
                                    (method === "pix" || method === "card")}
                                >
                                  {PAYMENT_METHOD_LABELS[method]}
                                  {offline &&
                                  (method === "pix" || method === "card")
                                    ? " (precisa de conexão)" : ""}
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
                              <Icon name="x" size={16} />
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
                          <dt>Taxa de serviço ({formatPercent(preview.serviceFeePercent)})</dt>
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

                      {detail.paidCents > preview.totalCents && (
                        <div className="alert alert-error" role="alert">
                          Já pago ({formatPrice(detail.paidCents)}) passa do
                          total final ({formatPrice(preview.totalCents)}) —
                          excesso eletrônico. Ajuste desconto/taxa ou estorne
                          parte do pagamento antes de fechar.
                        </div>
                      )}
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
                            disabled={
                              busy !== null ||
                              (undelivered > 0 && !offline) ||
                              preview.remainingCents > 0 ||
                              detail.paidCents > preview.totalCents
                            }
                            title={
                              undelivered > 0 && !offline
                                ? "Entregue todos os itens antes de fechar."
                                : preview.remainingCents > 0
                                  ? "Complete os pagamentos para fechar."
                                  : detail.paidCents > preview.totalCents
                                    ? "Excesso eletrônico: ajuste desconto/taxa ou estorne parte do pagamento."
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
            {!isOpen && detail.status === "closed" && (
              <>
                {(detail as { pendingSync?: boolean }).pendingSync && (
                  <p className="alert alert-warning" role="status">
                    Fechamento aguardando sincronização: nota fiscal e
                    impressão só depois que ele chegar ao servidor.
                  </p>
                )}
                <ClosedOrderExtras
                  tenantId={tenantId}
                  orderId={orderId}
                  role={role}
                  integrations={integrations}
                  integrationsError={integrationsError}
                  onRetryIntegrations={() => void loadIntegrations()}
                  refreshKey={refreshKey}
                />
              </>
            )}
            {!isOpen && detail.status === "cancelled" && (
              <div className="alert alert-info">
                Comanda cancelada — sem emissão fiscal nem impressão de conta.
              </div>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}

// ---- Fase 4: QR do Pix (lib preguiçosa, como no TableQrModal) ----

function PixQrImage({ payload }: { payload: string }) {
  const [image, setImage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    import("qrcode")
      .then((mod) =>
        mod.default.toDataURL(payload, {
          width: 480,
          margin: 2,
          color: { dark: "#2e2a24", light: "#ffffff" },
        }),
      )
      .then((dataUrl) => {
        if (!cancelled) setImage(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setImage(null);
      });
    return () => {
      cancelled = true;
    };
  }, [payload]);

  if (!image) return <p className="muted small-note">Gerando a imagem do QR…</p>;
  return (
    <img
      className="qr-image pix-qr-image"
      src={image}
      alt="QR code do Pix para o cliente pagar"
      decoding="async"
      width={220}
      height={220}
    />
  );
}

// ---- Fase 4: após fechar — fiscal simulado + impressão por praça ----

/** Overlay por cima da comanda; Escape fecha só ele, não a comanda. */
function NestedOverlay({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop modal-backdrop-nested"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Fechar">
            <Icon name="x" size={19} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Imprime texto monoespaçado numa janela nova (DANFE/prévia). */
function printMonospaceText(title: string, text: string): boolean {
  const win = window.open("", "_blank", "width=480,height=720");
  if (!win) return false;
  // A janela de impressão não precisa (nem deve) alcançar o PDV.
  win.opener = null;
  win.document.write(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">` +
      `<title>${escapeHtml(title)}</title>` +
      `<style>body{font-family:ui-monospace,Menlo,Consolas,monospace;` +
      `font-size:13px;line-height:1.45;margin:16px}pre{white-space:pre-wrap;` +
      `word-break:break-word}</style></head><body><pre>${escapeHtml(text)}</pre>` +
      `</body></html>`,
  );
  win.document.close();
  win.focus();
  win.print();
  return true;
}

function downloadTextFile(filename: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ClosedOrderExtras({
  tenantId,
  orderId,
  role,
  integrations,
  integrationsError,
  onRetryIntegrations,
  refreshKey,
}: {
  tenantId: string;
  orderId: string;
  role: Role | undefined;
  integrations: Integration[] | null;
  integrationsError: string | null;
  onRetryIntegrations: () => void;
  refreshKey: number;
}) {
  const toast = useToast();
  const canManage = canWrite(role);
  const [documents, setDocuments] = useState<FiscalDocument[] | null>(null);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<PrintJob[] | null>(null);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [danfe, setDanfe] = useState<{ doc: FiscalDocument; text: string } | null>(null);
  const [previewJob, setPreviewJob] = useState<PrintJob | null>(null);
  const [cancelDocId, setCancelDocId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const fiscalIntegration = integrations?.find((i) => i.type === "fiscal");
  const fiscalActive = fiscalIntegration?.enabled === true;
  const fiscalConfig = (fiscalIntegration?.config ?? {}) as FiscalConfig;
  const fiscalType = fiscalConfig.documentType ?? "nfce";
  const printerActive =
    integrations?.find((i) => i.type === "printer")?.enabled === true;

  const loadDocuments = useCallback(async () => {
    try {
      setDocuments(await listOrderFiscalDocuments(tenantId, orderId));
      setDocumentsError(null);
    } catch (err) {
      setDocumentsError(errorMessage(err));
    }
  }, [tenantId, orderId]);

  const loadJobs = useCallback(async () => {
    try {
      const all = await listPrintJobs(tenantId);
      setJobs(all.filter((job) => job.orderId === orderId));
      setJobsError(null);
    } catch (err) {
      setJobsError(errorMessage(err));
    }
  }, [tenantId, orderId]);

  // Recarrega ao abrir e a cada evento de tempo real (fiscal.updated /
  // print.updated chegam pelo refreshKey do PDV).
  useEffect(() => {
    void loadDocuments();
    void loadJobs();
  }, [loadDocuments, loadJobs, refreshKey]);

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

  function handleIssue() {
    void run("issue-fiscal", async () => {
      const doc = await issueFiscalDocument(tenantId, orderId, fiscalType);
      toast(
        doc.status === "rejected" ? "error" : "success",
        doc.status === "authorized"
          ? `${FISCAL_DOCUMENT_TYPE_LABELS[doc.type]} autorizada (simulada)${doc.protocol ? ` · protocolo ${doc.protocol}` : ""}.`
          : doc.status === "contingency"
            ? `${FISCAL_DOCUMENT_TYPE_LABELS[doc.type]} em contingência (simulada, offline).`
            : `${FISCAL_DOCUMENT_TYPE_LABELS[doc.type]} ${FISCAL_DOCUMENT_STATUS_LABELS[doc.status].toLowerCase()} (simulada)${doc.reason ? `: ${doc.reason}` : ""}.`,
      );
      await loadDocuments();
    });
  }

  function handleCancelDocument(doc: FiscalDocument) {
    void run(`cancel-doc-${doc.id}`, async () => {
      await cancelFiscalDocument(
        tenantId,
        doc.id,
        cancelReason.trim() || undefined,
      );
      setCancelDocId(null);
      setCancelReason("");
      toast("success", "Documento fiscal cancelado (simulado).");
      await loadDocuments();
    });
  }

  function handleViewDanfe(doc: FiscalDocument) {
    void run(`danfe-${doc.id}`, async () => {
      try {
        const result = await getFiscalDanfe(tenantId, doc.id);
        setDanfe({ doc, text: result.text || doc.danfeText || "" });
      } catch (err) {
        if (doc.danfeText) {
          setDanfe({ doc, text: doc.danfeText });
        } else {
          throw err;
        }
      }
    });
  }

  function handlePrint(kind: PrintJobKind) {
    void run(`print-${kind}`, async () => {
      const job = await createPrintJob(tenantId, orderId, kind);
      setPreviewJob(job);
      toast(
        "success",
        `${PRINT_JOB_KIND_LABELS[kind]} entrou na fila de impressão (ambiente de teste).`,
      );
      await loadJobs();
    });
  }

  function handleJobAction(
    job: PrintJob,
    action: () => Promise<PrintJob>,
    success: string,
  ) {
    void run(`job-${job.id}`, async () => {
      const updated = await action();
      setPreviewJob((current) =>
        current && current.id === job.id ? updated : current,
      );
      toast("success", success);
      await loadJobs();
    });
  }

  const hasAuthorized = documents?.some((d) => d.status === "authorized");

  return (
    <div className="closed-extras">
      <section className="closed-extras-section" aria-label="Documento fiscal">
        <h3 className="order-section-title">
          Nota fiscal <span className="badge badge-sandbox">Simulada</span>
        </h3>
        {integrationsError ? (
          <div className="alert alert-warning" role="alert">
            Não deu para consultar as integrações ({integrationsError}).{" "}
            <button type="button" className="link-button" onClick={onRetryIntegrations}>
              Tentar de novo
            </button>
          </div>
        ) : !integrations ? (
          <p className="muted small-note">Consultando as integrações…</p>
        ) : !fiscalActive ? (
          <p className="muted small-note">
            Fiscal não está ativado. Ative em <strong>Integrações</strong>{" "}
            (modo simulado) para emitir a {FISCAL_DOCUMENT_TYPE_LABELS[fiscalType]}{" "}
            desta comanda.
          </p>
        ) : (
          <>
            <p className="muted small-note">
              Sandbox: a autorização é simulada pela API — emissão real exige
              certificado A1, CSC e SEFAZ.
            </p>
            <button
              type="button"
              className={hasAuthorized ? "button button-secondary" : "button button-primary"}
              disabled={busy !== null}
              onClick={handleIssue}
            >
              {busy === "issue-fiscal"
                ? "Emitindo…"
                : hasAuthorized
                  ? `Emitir outro documento (simulado)`
                  : `Emitir ${FISCAL_DOCUMENT_TYPE_LABELS[fiscalType]} (simulada)`}
            </button>
          </>
        )}

        {documentsError && !documents ? (
          <ErrorState message={documentsError} onRetry={() => void loadDocuments()} />
        ) : !documents ? (
          <Loading label="Carregando documentos fiscais…" />
        ) : documents.length === 0 ? (
          fiscalActive && (
            <p className="muted small-note">Nenhum documento emitido para esta comanda ainda.</p>
          )
        ) : (
          <ul className="fiscal-doc-list">
            {documents.map((doc) => (
              <li key={doc.id} className="fiscal-doc">
                <div className="fiscal-doc-head">
                  <strong>
                    {FISCAL_DOCUMENT_TYPE_LABELS[doc.type]} · {formatPrice(doc.totalCents)}
                  </strong>
                  <span className={`badge badge-fiscal-${doc.status}`}>
                    {FISCAL_DOCUMENT_STATUS_LABELS[doc.status]}
                  </span>
                  {doc.simulated && <span className="badge badge-sandbox">Simulada</span>}
                </div>
                <span className="item-meta">
                  {doc.issuedAt
                    ? `Emitida em ${formatDateTime(doc.issuedAt)}`
                    : `Criada em ${formatDateTime(doc.createdAt)}`}
                  {doc.cancelledAt
                    ? ` · cancelada em ${formatDateTime(doc.cancelledAt)}`
                    : ""}
                </span>
                {doc.accessKey && (
                  <span className="fiscal-key">Chave: {doc.accessKey}</span>
                )}
                {doc.protocol && (
                  <span className="item-meta">Protocolo: {doc.protocol}</span>
                )}
                {doc.reason && <span className="item-meta">{doc.reason}</span>}
                <div className="order-actions-row">
                  <button
                    type="button"
                    className="button button-small button-secondary"
                    disabled={busy !== null}
                    onClick={() => handleViewDanfe(doc)}
                  >
                    {busy === `danfe-${doc.id}` ? "Abrindo DANFE…" : "Ver DANFE"}
                  </button>
                  {canManage &&
                    doc.status !== "cancelled" &&
                    doc.status !== "rejected" &&
                    (cancelDocId === doc.id ? (
                      <span className="item-actions">
                        <input
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="Motivo (opcional)"
                          aria-label="Motivo do cancelamento"
                          className="inline-input"
                        />
                        <button
                          type="button"
                          className="button button-small button-danger"
                          disabled={busy !== null}
                          onClick={() => handleCancelDocument(doc)}
                        >
                          {busy === `cancel-doc-${doc.id}`
                            ? "Cancelando…"
                            : "Confirmar cancelamento"}
                        </button>
                        <button
                          type="button"
                          className="button button-small button-ghost"
                          onClick={() => setCancelDocId(null)}
                        >
                          Voltar
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="button button-small button-ghost button-text-danger"
                        disabled={busy !== null}
                        onClick={() => setCancelDocId(doc.id)}
                      >
                        Cancelar documento
                      </button>
                    ))}
                </div>
                {!canManage &&
                  doc.status !== "cancelled" &&
                  doc.status !== "rejected" && (
                    <p className="muted small-note">
                      Cancelar documento fiscal é só para dono e gerente.
                    </p>
                  )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="closed-extras-section" aria-label="Impressão">
        <h3 className="order-section-title">
          Impressão <span className="badge badge-sandbox">Fila sandbox</span>
        </h3>
        <p className="muted small-note">
          Sem agente local conectado às impressoras, o trabalho fica{" "}
          <strong>na fila</strong> — a prévia abaixo mostra exatamente o que
          sairia no papel.
          {!printerActive &&
            " As impressoras estão desativadas em Integrações; configure as praças por lá."}
        </p>
        <div className="order-actions-row">
          {(
            [
              ["bill", "Imprimir conta"],
              ["kitchen", "Comanda cozinha"],
              ["bar", "Comanda bar"],
              ["counter", "Comanda balcão"],
            ] as [PrintJobKind, string][]
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              className="button button-small button-secondary"
              disabled={busy !== null}
              onClick={() => handlePrint(kind)}
            >
              {busy === `print-${kind}` ? "Enfileirando…" : label}
            </button>
          ))}
        </div>

        {jobsError && !jobs ? (
          <ErrorState message={jobsError} onRetry={() => void loadJobs()} />
        ) : !jobs ? (
          <Loading label="Carregando a fila desta comanda…" />
        ) : jobs.length === 0 ? (
          <p className="muted small-note">
            Nenhum trabalho de impressão para esta comanda ainda.
          </p>
        ) : (
          <ul className="intent-history">
            {jobs.map((job) => (
              <li key={job.id}>
                <span className="payment-history-main">
                  {PRINT_JOB_KIND_LABELS[job.kind]} · {formatDateTime(job.createdAt)}
                  {job.destination ? ` · ${job.destination}` : ""}
                </span>
                <span className={`badge badge-job-${job.status}`}>
                  {PRINT_JOB_STATUS_LABELS[job.status]}
                </span>
                <span className="item-actions">
                  <button
                    type="button"
                    className="button button-small button-ghost"
                    onClick={() => setPreviewJob(job)}
                  >
                    Prévia
                  </button>
                  <button
                    type="button"
                    className="button button-small button-ghost"
                    disabled={busy !== null}
                    onClick={() =>
                      handleJobAction(
                        job,
                        () => reprintPrintJob(tenantId, job.id),
                        "Reimpressão entrou na fila.",
                      )
                    }
                  >
                    Reimprimir
                  </button>
                  {job.status === "queued" && (
                    <>
                      <button
                        type="button"
                        className="button button-small button-ghost"
                        disabled={busy !== null}
                        title="Simula o agente local imprimindo (ambiente de teste)"
                        onClick={() =>
                          handleJobAction(
                            job,
                            () => updatePrintJobStatus(tenantId, job.id, "printed"),
                            "Trabalho marcado como impresso (simulação).",
                          )
                        }
                      >
                        Marcar impresso
                      </button>
                      <button
                        type="button"
                        className="button button-small button-ghost button-text-danger"
                        disabled={busy !== null}
                        onClick={() =>
                          handleJobAction(
                            job,
                            () => updatePrintJobStatus(tenantId, job.id, "failed"),
                            "Trabalho marcado como falho.",
                          )
                        }
                      >
                        Marcar falha
                      </button>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {danfe && (
        <NestedOverlay
          title={`DANFE ${FISCAL_DOCUMENT_TYPE_LABELS[danfe.doc.type]} (simulada)`}
          onClose={() => setDanfe(null)}
        >
          <div className="danfe-panel">
            <p className="muted small-note">
              Documento simulado (ambiente de teste), sem valor fiscal.{" "}
              {danfe.doc.accessKey ? `Chave: ${danfe.doc.accessKey}` : ""}
            </p>
            {danfe.text ? (
              <pre className="mono-preview">{danfe.text}</pre>
            ) : (
              <p className="muted">A API não devolveu o texto do DANFE.</p>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="button button-ghost"
                onClick={() =>
                  downloadTextFile(
                    `danfe-${danfe.doc.id}.txt`,
                    danfe.text,
                  )
                }
                disabled={!danfe.text}
              >
                Baixar .txt
              </button>
              <button
                type="button"
                className="button button-secondary"
                disabled={!danfe.text}
                onClick={() => {
                  if (!printMonospaceText("DANFE (simulada)", danfe.text)) {
                    toast(
                      "info",
                      "O navegador bloqueou a janela de impressão — baixe o .txt ou permita pop-ups.",
                    );
                  }
                }}
              >
                Imprimir
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={() => setDanfe(null)}
              >
                Fechar
              </button>
            </div>
          </div>
        </NestedOverlay>
      )}

      {previewJob && (
        <NestedOverlay
          title={`${PRINT_JOB_KIND_LABELS[previewJob.kind]} — prévia`}
          onClose={() => setPreviewJob(null)}
        >
          <div className="danfe-panel">
            <p className="muted small-note">
              Status:{" "}
              <strong>{PRINT_JOB_STATUS_LABELS[previewJob.status]}</strong>
              {previewJob.destination
                ? ` · destino ${previewJob.destination}`
                : ""}
              {previewJob.status === "queued" &&
                " · aguardando o agente local (teste: nada sai no papel ainda)"}
            </p>
            {previewJob.contentText ? (
              <pre className="mono-preview">{previewJob.contentText}</pre>
            ) : (
              <p className="muted">A API não devolveu o conteúdo deste trabalho.</p>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="button button-ghost"
                disabled={busy !== null}
                onClick={() =>
                  handleJobAction(
                    previewJob,
                    () => reprintPrintJob(tenantId, previewJob.id),
                    "Reimpressão entrou na fila.",
                  )
                }
              >
                Reimprimir
              </button>
              <button
                type="button"
                className="button button-secondary"
                disabled={!previewJob.contentText}
                onClick={() => {
                  if (
                    !printMonospaceText(
                      PRINT_JOB_KIND_LABELS[previewJob.kind],
                      previewJob.contentText,
                    )
                  ) {
                    toast(
                      "info",
                      "O navegador bloqueou a janela de impressão — permita pop-ups para imprimir a prévia.",
                    );
                  }
                }}
              >
                Imprimir prévia
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={() => setPreviewJob(null)}
              >
                Fechar
              </button>
            </div>
          </div>
        </NestedOverlay>
      )}
    </div>
  );
}
