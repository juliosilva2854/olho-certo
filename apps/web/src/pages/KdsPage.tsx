// KDS (tela da cozinha/bar): colunas Pendente -> Preparando -> Pronto,
// tempo decorrido ao vivo com destaque por atraso e botão grande de
// avançar, pensado para toque. Atualiza via SSE (polling de reserva).

import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import { ErrorState, LiveIndicator, SkeletonList, useNow, useToast } from "../components";
import { Icon } from "../icons";
import { elapsedSecondsSince, formatElapsed, formatTime } from "../lib";
import { alertMessage, useTenantEvents } from "../realtime";
import { advanceKdsItem, listKdsItems } from "../resources";
import { itemDetailLines } from "../item-options-core";
import {
  ORDER_ITEM_STATUS_LABELS,
  ORDER_TYPE_LABELS,
  STATION_LABELS,
  type KdsItem,
  type OrderItemStatus,
} from "../types";

type StationFilter = "all" | "kitchen" | "bar" | "counter";

const COLUMNS: { status: OrderItemStatus; action: string }[] = [
  { status: "pending", action: "Começar preparo" },
  { status: "preparing", action: "Marcar pronto" },
  { status: "ready", action: "Entregar" },
];

const FILTERS: { value: StationFilter; label: string }[] = [
  { value: "all", label: "Todas as praças" },
  { value: "kitchen", label: "Cozinha" },
  { value: "bar", label: "Bar" },
  { value: "counter", label: "Balcão" },
];

export function KdsPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const now = useNow(1000);
  const tenantId = activeTenant?.id;

  const [items, setItems] = useState<KdsItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StationFilter>("all");
  const [advancingId, setAdvancingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!tenantId) return;
    try {
      const loaded = await listKdsItems(
        tenantId,
        filter === "all" ? undefined : filter,
      );
      setItems(loaded);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const connected = useTenantEvents(tenantId, {
    onRefresh: () => void load(),
    onAlert: (event) => toast("info", alertMessage(event)),
  });

  const visible = useMemo(
    () =>
      (items ?? []).filter(
        (i) => i.status === "pending" || i.status === "preparing" || i.status === "ready",
      ),
    [items],
  );

  async function handleAdvance(item: KdsItem) {
    if (!tenantId) return;
    setAdvancingId(item.id);
    try {
      await advanceKdsItem(tenantId, item.id);
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
      void load();
    } finally {
      setAdvancingId(null);
    }
  }

  if (!activeTenant || !tenantId) return null;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>KDS · Produção</h1>
          <p className="page-subtitle">
            Itens por praça, do mais antigo para o mais novo. Âmbar depois de
            10min, vermelho depois de 20min.
          </p>
        </div>
        <LiveIndicator connected={connected} />
      </header>

      <div className="area-chips" role="group" aria-label="Filtrar por praça">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            className={`chip${filter === f.value ? " chip-active" : ""}`}
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && !items ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !items ? (
        <SkeletonList rows={4} label="Carregando a produção…" />
      ) : (
        <div className="kds-columns">
          {COLUMNS.map((column) => {
            const columnItems = visible.filter((i) => i.status === column.status);
            return (
              <section
                key={column.status}
                className={`kds-column kds-column-${column.status}`}
                aria-label={ORDER_ITEM_STATUS_LABELS[column.status]}
              >
                <h2 className="kds-column-title">
                  {ORDER_ITEM_STATUS_LABELS[column.status]}
                  <span className="kds-count">{columnItems.length}</span>
                </h2>
                {columnItems.length === 0 ? (
                  <p className="kds-empty">
                    {column.status === "pending"
                      ? "Nada esperando. Respira."
                      : column.status === "preparing"
                        ? "Nada em preparo agora."
                        : "Nada pronto aguardando entrega."}
                  </p>
                ) : (
                  columnItems.map((item) => {
                    const elapsed = Math.max(
                      elapsedSecondsSince(item.createdAt, now),
                      item.elapsedSeconds,
                    );
                    const ageClass =
                      item.status !== "ready" && elapsed > 20 * 60
                        ? " kds-card-late"
                        : item.status !== "ready" && elapsed > 10 * 60
                          ? " kds-card-warn"
                          : "";
                    return (
                      <article key={item.id} className={`kds-card${ageClass}`}>
                        <div className="kds-card-head">
                          <strong>
                            {item.tableLabel ?? ORDER_TYPE_LABELS[item.orderType]}
                          </strong>
                          <span className="kds-elapsed" title={`Lançado às ${formatTime(item.createdAt)}`}>
                            <Icon name="clock" size={14} />
                            {formatElapsed(elapsed)}
                          </span>
                        </div>
                        <p className="kds-item-name">
                          <span className="kds-qty">{item.quantity}×</span>{" "}
                          {item.productName}
                        </p>
                        {(item.participantName ?? item.authorName) && (
                          <p className="kds-person">
                            <Icon name="user" size={15} />
                            {item.participantName ?? item.authorName}
                            {item.tableLabel ? ` · ${item.tableLabel}` : ""}
                          </p>
                        )}
                        {itemDetailLines(item).length > 0 && (
                          <ul className="kds-item-detail">
                            {itemDetailLines(item).map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        )}
                        {item.note && <p className="kds-note">“{item.note}”</p>}
                        <p className="item-meta">
                          {STATION_LABELS[item.station]}
                          {item.source === "qr" && (
                            <span className="badge badge-qr">via QR</span>
                          )}
                        </p>
                        <button
                          type="button"
                          className="button button-primary button-block kds-advance"
                          aria-label={`${column.action}: ${item.quantity}× ${item.productName}${item.tableLabel ? ` (${item.tableLabel})` : ""}`}
                          disabled={advancingId === item.id}
                          onClick={() => void handleAdvance(item)}
                        >
                          {advancingId === item.id ? (
                            "Avançando…"
                          ) : (
                            <>
                              {column.action} <Icon name="arrow-right" size={18} />
                            </>
                          )}
                        </button>
                      </article>
                    );
                  })
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
