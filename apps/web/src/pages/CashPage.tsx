// Caixa: abrir turno com fundo, sangria/suprimento, resumo do turno e
// fechamento com valor contado e diferença. Só dono/gerente/caixa —
// os demais papéis veem a explicação (o servidor impõe a regra).

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  EmptyState,
  ErrorState,
  LiveIndicator,
  Modal,
  SkeletonList,
  SuccessCheck,
  useToast,
} from "../components";
import { Icon } from "../icons";
import { centsToInput, formatDateTime, formatPrice, parsePriceToCents } from "../lib";
import { alertMessage, useTenantEvents } from "../realtime";
import {
  addCashMovement,
  closeCash,
  getCurrentCash,
  openCash,
} from "../resources";
import {
  PAYMENT_METHOD_LABELS,
  canOperateCash,
  type CashCurrent,
  type CashSummary,
  type PaymentMethod,
} from "../types";

const METHODS = Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[];

export function CashPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const tenantId = activeTenant?.id;
  const allowed = canOperateCash(activeTenant?.role);

  const [current, setCurrent] = useState<CashCurrent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastClose, setLastClose] = useState<CashSummary | null>(null);

  const [floatValue, setFloatValue] = useState("0,00");
  const [opening, setOpening] = useState(false);

  const [movementKind, setMovementKind] = useState<"withdrawal" | "supply">("withdrawal");
  const [movementAmount, setMovementAmount] = useState("");
  const [movementNote, setMovementNote] = useState("");
  const [movementBusy, setMovementBusy] = useState(false);
  const [movementError, setMovementError] = useState<string | null>(null);

  const [countedValue, setCountedValue] = useState("");
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [closing, setClosing] = useState(false);

  const load = useCallback(async () => {
    if (!tenantId || !allowed) return;
    try {
      setCurrent(await getCurrentCash(tenantId));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, allowed]);

  useEffect(() => {
    void load();
  }, [load]);

  const connected = useTenantEvents(allowed ? tenantId : undefined, {
    onRefresh: () => void load(),
    onAlert: (event) => toast("info", alertMessage(event)),
  });

  if (!activeTenant || !tenantId) return null;

  if (!allowed) {
    return (
      <div className="page">
        <header className="page-header">
          <div>
            <h1>Caixa</h1>
            <p className="page-subtitle">Turno, sangrias e fechamento.</p>
          </div>
        </header>
        <EmptyState
          icon="lock"
          title="Caixa é para dono, gerente e caixa"
          message="Seu papel aqui não opera o caixa. Se precisar fechar uma conta ou fazer uma sangria, chame quem está no caixa — ou peça ao dono para ajustar seu papel em Equipe."
        />
      </div>
    );
  }

  async function handleOpen(e: FormEvent) {
    e.preventDefault();
    if (!tenantId) return;
    const floatCents = parsePriceToCents(floatValue);
    if (floatCents === null) {
      toast("error", "Informe o fundo de caixa (pode ser 0,00).");
      return;
    }
    setOpening(true);
    try {
      await openCash(tenantId, floatCents);
      setLastClose(null);
      toast("success", "Caixa aberto. Bom turno!");
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setOpening(false);
    }
  }

  async function handleMovement(e: FormEvent) {
    e.preventDefault();
    if (!tenantId) return;
    const amountCents = parsePriceToCents(movementAmount);
    if (amountCents === null || amountCents <= 0) {
      setMovementError("Informe um valor maior que zero.");
      return;
    }
    setMovementBusy(true);
    setMovementError(null);
    try {
      await addCashMovement(tenantId, {
        kind: movementKind,
        amountCents,
        note: movementNote.trim() || undefined,
      });
      toast(
        "success",
        movementKind === "withdrawal"
          ? `Sangria de ${formatPrice(amountCents)} registrada.`
          : `Suprimento de ${formatPrice(amountCents)} registrado.`,
      );
      setMovementAmount("");
      setMovementNote("");
      await load();
    } catch (err) {
      setMovementError(errorMessage(err));
    } finally {
      setMovementBusy(false);
    }
  }

  async function handleClose() {
    if (!tenantId) return;
    const countedCents = countedValue.trim()
      ? parsePriceToCents(countedValue)
      : undefined;
    if (countedValue.trim() && countedCents === null) {
      toast("error", "Confira o valor contado.");
      return;
    }
    setClosing(true);
    try {
      const result = await closeCash(tenantId, countedCents ?? undefined);
      setLastClose(result.summary);
      setConfirmingClose(false);
      setCountedValue("");
      toast("success", "Caixa fechado.");
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setClosing(false);
    }
  }

  const session = current?.session ?? null;
  const summary = current?.summary ?? null;
  const countedCents = countedValue.trim() ? parsePriceToCents(countedValue) : null;
  const differencePreview =
    summary && countedCents !== null
      ? countedCents - summary.expectedCashCents
      : null;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Caixa</h1>
          <p className="page-subtitle">
            {session
              ? `Turno aberto${session.openedAt ? ` desde ${formatDateTime(session.openedAt)}` : ""}.`
              : "Nenhum turno aberto agora."}
          </p>
        </div>
        <LiveIndicator connected={connected} />
      </header>

      {error && !current ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !current ? (
        <SkeletonList rows={3} label="Carregando o caixa…" />
      ) : !session ? (
        <>
          {lastClose && (
            <section className="card">
              <SuccessCheck size={64} />
              <h2 style={{ textAlign: "center" }}>Caixa fechado — resumo do turno</h2>
              <SummaryList summary={lastClose} />
              <button
                type="button"
                className="button button-ghost"
                onClick={() => setLastClose(null)}
              >
                Esconder resumo
              </button>
            </section>
          )}
          <section className="card">
            <h2>Abrir o caixa</h2>
            <p className="muted">
              Informe o fundo inicial (troco) que já está na gaveta. As vendas
              em dinheiro das comandas fechadas entram no esperado do turno.
            </p>
            <form onSubmit={handleOpen} className="inline-form">
              <label className="field">
                <span>Fundo de caixa (R$)</span>
                <input
                  value={floatValue}
                  onChange={(e) => setFloatValue(e.target.value)}
                  inputMode="decimal"
                  autoFocus
                />
              </label>
              <button type="submit" className="button button-primary" disabled={opening}>
                <Icon name="cash" size={17} />
                {opening ? "Abrindo…" : "Abrir caixa"}
              </button>
            </form>
          </section>
        </>
      ) : (
        <>
          <section className="card">
            <h2>Resumo do turno</h2>
            {summary ? (
              <SummaryList summary={summary} />
            ) : (
              <p className="muted">
                Turno aberto
                {session.openingFloatCents !== undefined
                  ? ` com fundo de ${formatPrice(session.openingFloatCents)}`
                  : ""}
                . O resumo detalhado aparece aqui conforme as comandas fecham.
              </p>
            )}
          </section>

          <section className="card">
            <h2>Sangria e suprimento</h2>
            <form onSubmit={handleMovement} className="form">
              <div className="segmented segmented-wide" role="group" aria-label="Tipo de movimento">
                <button
                  type="button"
                  className={movementKind === "withdrawal" ? "segmented-active" : ""}
                  aria-pressed={movementKind === "withdrawal"}
                  onClick={() => setMovementKind("withdrawal")}
                >
                  Sangria (retirar)
                </button>
                <button
                  type="button"
                  className={movementKind === "supply" ? "segmented-active" : ""}
                  aria-pressed={movementKind === "supply"}
                  onClick={() => setMovementKind("supply")}
                >
                  Suprimento (colocar)
                </button>
              </div>
              <div className="form-row">
                <label className="field">
                  <span>Valor (R$)</span>
                  <input
                    value={movementAmount}
                    onChange={(e) => setMovementAmount(e.target.value)}
                    inputMode="decimal"
                    placeholder="0,00"
                    required
                  />
                </label>
                <label className="field">
                  <span>Motivo (opcional)</span>
                  <input
                    value={movementNote}
                    onChange={(e) => setMovementNote(e.target.value)}
                    placeholder={
                      movementKind === "withdrawal"
                        ? "Ex.: depósito no banco"
                        : "Ex.: troco extra"
                    }
                  />
                </label>
              </div>
              {movementError && (
                <div className="alert alert-error" role="alert">
                  {movementError}
                </div>
              )}
              <div className="modal-actions">
                <button type="submit" className="button button-secondary" disabled={movementBusy}>
                  {movementBusy
                    ? "Registrando…"
                    : movementKind === "withdrawal"
                      ? "Registrar sangria"
                      : "Registrar suprimento"}
                </button>
              </div>
            </form>
          </section>

          <section className="card">
            <h2>Fechar o caixa</h2>
            <p className="muted">
              Conte o dinheiro da gaveta e informe o valor: a diferença para o
              esperado aparece antes de confirmar.
            </p>
            <div className="inline-form">
              <label className="field">
                <span>Valor contado (R$, opcional)</span>
                <input
                  value={countedValue}
                  onChange={(e) => setCountedValue(e.target.value)}
                  inputMode="decimal"
                  placeholder={summary ? centsToInput(summary.expectedCashCents) : "0,00"}
                />
              </label>
              <button
                type="button"
                className="button button-primary"
                onClick={() => setConfirmingClose(true)}
              >
                Fechar caixa
              </button>
            </div>
            {differencePreview !== null && (
              <p className={differencePreview === 0 ? "muted" : "cash-difference"}>
                {differencePreview === 0
                  ? "Contado bate com o esperado."
                  : differencePreview > 0
                    ? `Sobram ${formatPrice(differencePreview)} em relação ao esperado.`
                    : `Faltam ${formatPrice(-differencePreview)} em relação ao esperado.`}
              </p>
            )}
          </section>
        </>
      )}

      {confirmingClose && (
        <Modal title="Fechar o caixa?" onClose={() => setConfirmingClose(false)}>
          {summary ? (
            <SummaryList summary={summary} countedCents={countedCents} />
          ) : (
            <p className="confirm-message">
              O turno será encerrado
              {countedCents !== null
                ? ` com ${formatPrice(countedCents)} contados`
                : " sem valor contado informado"}
              .
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="button button-ghost"
              onClick={() => setConfirmingClose(false)}
              disabled={closing}
            >
              Voltar
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => void handleClose()}
              disabled={closing}
            >
              {closing ? "Fechando…" : "Confirmar fechamento"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function SummaryList({
  summary,
  countedCents,
}: {
  summary: CashSummary;
  countedCents?: number | null;
}) {
  const counted = countedCents !== undefined ? countedCents : summary.countedCents;
  const difference =
    counted !== null && counted !== undefined
      ? counted - summary.expectedCashCents
      : summary.differenceCents;
  return (
    <dl className="totals-list">
      <div>
        <dt>Fundo de abertura</dt>
        <dd>{formatPrice(summary.openingFloatCents)}</dd>
      </div>
      {METHODS.map((method) => (
        <div key={method}>
          <dt>Vendas · {PAYMENT_METHOD_LABELS[method]}</dt>
          <dd>{formatPrice(summary.salesByMethod[method])}</dd>
        </div>
      ))}
      <div className="totals-strong">
        <dt>Vendas no turno ({summary.ordersClosedCount}{" "}
          {summary.ordersClosedCount === 1 ? "comanda" : "comandas"})</dt>
        <dd>{formatPrice(summary.salesTotalCents)}</dd>
      </div>
      <div>
        <dt>Sangrias</dt>
        <dd>− {formatPrice(summary.withdrawalsCents)}</dd>
      </div>
      <div>
        <dt>Suprimentos</dt>
        <dd>{formatPrice(summary.suppliesCents)}</dd>
      </div>
      <div className="totals-strong">
        <dt>Esperado em dinheiro na gaveta</dt>
        <dd>{formatPrice(summary.expectedCashCents)}</dd>
      </div>
      {counted !== null && counted !== undefined && (
        <div>
          <dt>Contado</dt>
          <dd>{formatPrice(counted)}</dd>
        </div>
      )}
      {difference !== null && difference !== undefined && (
        <div className={difference === 0 ? "totals-strong" : "totals-warning"}>
          <dt>Diferença</dt>
          <dd>
            {difference === 0
              ? "Bateu"
              : difference > 0
                ? `Sobra ${formatPrice(difference)}`
                : `Falta ${formatPrice(-difference)}`}
          </dd>
        </div>
      )}
    </dl>
  );
}
