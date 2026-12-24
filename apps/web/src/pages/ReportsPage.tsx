// Relatórios do dono + pacote do contador (0019): comparativo com o
// período anterior, curva ABC, pico hora × dia da semana, desempenho
// por garçom/atendente, cancelamentos/descontos com motivo, tempo de
// mesa e giro, margem por produto (preço × CMV da ficha) e vendas por
// canal. Só dono/gerente (o servidor impõe); cada relatório exporta
// CSV e o pacote mensal do contador baixa em ZIP com README.

import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  EmptyState,
  ErrorState,
  ReadOnlyNotice,
  SkeletonCards,
  SkeletonList,
  useToast,
} from "../components";
import { Icon } from "../icons";
import {
  addDaysToDateStr,
  businessToday,
  formatDateTime,
  formatPercent,
  formatPrice,
} from "../lib";
import {
  downloadAccountantPackage,
  downloadReportCsv,
  getOwnerReports,
  type ReportCsvKind,
} from "../resources";
import {
  ROLE_LABELS,
  canViewReports,
  type OwnerReports,
  type Role,
} from "../types";

type Preset = "hoje" | "7d" | "30d" | "mes" | "mes-passado" | "custom";
const PRESETS: { value: Preset; label: string }[] = [
  { value: "hoje", label: "Hoje" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
  { value: "mes", label: "Este mês" },
  { value: "mes-passado", label: "Mês passado" },
  { value: "custom", label: "Personalizado" },
];

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const CHANNEL_LABELS: Record<string, string> = {
  salao: "Salão (mesas)",
  balcao: "Balcão",
  qr_mesa: "QR da mesa",
  delivery_proprio: "Delivery próprio",
  ifood: "iFood",
  food99: "99Food",
  whatsapp: "WhatsApp",
};

function presetPeriod(preset: Preset): { from: string; to: string } {
  const today = businessToday();
  switch (preset) {
    case "hoje":
      return { from: today, to: today };
    case "7d":
      return { from: addDaysToDateStr(today, -6), to: today };
    case "mes":
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case "mes-passado": {
      const firstThis = `${today.slice(0, 7)}-01`;
      const lastPrev = addDaysToDateStr(firstThis, -1);
      return { from: `${lastPrev.slice(0, 7)}-01`, to: lastPrev };
    }
    default:
      return { from: addDaysToDateStr(today, -29), to: today };
  }
}

const fmtDate = (date: string) =>
  `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

function changeLabel(pct: number | null): string {
  if (pct === null) return "novo";
  const sign = pct > 0 ? "▲ " : pct < 0 ? "▼ " : "";
  return `${sign}${formatPercent(Math.abs(pct))}`;
}

function roleLabel(role: string | null): string {
  if (!role) return "—";
  return ROLE_LABELS[role as Role] ?? role;
}

export function ReportsPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const tenantId = activeTenant?.id;
  const allowed = canViewReports(activeTenant?.role);

  const [preset, setPreset] = useState<Preset>("30d");
  const [period, setPeriod] = useState(() => presetPeriod("30d"));
  const [data, setData] = useState<OwnerReports | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [accountantMonth, setAccountantMonth] = useState(
    () => businessToday().slice(0, 7));

  const load = useCallback(async () => {
    if (!tenantId || !allowed) return;
    setLoading(true);
    try {
      setData(await getOwnerReports(tenantId, period.from, period.to));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, allowed, period]);

  useEffect(() => {
    void load();
  }, [load]);

  function applyPreset(next: Preset) {
    setPreset(next);
    if (next !== "custom") setPeriod(presetPeriod(next));
  }

  async function exportCsv(kind: ReportCsvKind) {
    if (!tenantId) return;
    setExporting(kind);
    try {
      await downloadReportCsv(tenantId, kind, period.from, period.to);
      toast("success", "CSV baixado.");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setExporting(null);
    }
  }

  async function exportPackage() {
    if (!tenantId) return;
    setExporting("pacote");
    try {
      await downloadAccountantPackage(tenantId, accountantMonth);
      toast("success",
        "Pacote do contador baixado (ZIP com CSVs + README).");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setExporting(null);
    }
  }

  const csvButton = (kind: ReportCsvKind) => (
    <button
      type="button"
      className="button button-secondary button-small"
      disabled={exporting !== null}
      onClick={() => void exportCsv(kind)}
    >
      <Icon name="download" size={16} />
      {exporting === kind ? "Baixando…" : "CSV"}
    </button>
  );

  const heatHours = useMemo(() => {
    if (!data) return [];
    const withData = data.heatmap.byHour
      .filter((h) => h.orders > 0).map((h) => h.hour);
    if (withData.length === 0) return [];
    const min = Math.min(...withData);
    const max = Math.max(...withData);
    return Array.from({ length: max - min + 1 }, (_, i) => min + i);
  }, [data]);
  const heatMax = useMemo(() => {
    if (!data) return 0;
    return Math.max(0, ...data.heatmap.cells.flatMap((cell) =>
      cell.hours.map((h) => h.orders)));
  }, [data]);

  if (!activeTenant) return null;
  if (!allowed) {
    return (
      <div className="page">
        <header className="page-header">
          <div>
            <h1>Relatórios</h1>
            <p className="page-subtitle">
              Relatórios do dono e pacote do contador.
            </p>
          </div>
        </header>
        <ReadOnlyNotice />
        <EmptyState
          title="Só dono e gerente"
          message="Relatórios e o pacote do contador ficam restritos a dono/gerente."
        />
      </div>
    );
  }

  const summary = data?.summary;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Relatórios</h1>
          <p className="page-subtitle">
            O período em números, comparado com o período anterior de
            mesmo tamanho. Horários de Brasília.
          </p>
        </div>
      </header>

      <section className="card reports-filters" aria-label="Período">
        <div className="segmented" role="tablist" aria-label="Período">
          {PRESETS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="tab"
              aria-selected={preset === option.value}
              className={preset === option.value
                ? "segmented-active" : undefined}
              onClick={() => applyPreset(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="reports-period-inputs">
          <label className="field">
            <span>De</span>
            <input
              type="date"
              value={period.from}
              max={period.to}
              onChange={(e) => {
                setPreset("custom");
                setPeriod((p) => ({ ...p, from: e.target.value }));
              }}
            />
          </label>
          <label className="field">
            <span>Até</span>
            <input
              type="date"
              value={period.to}
              min={period.from}
              onChange={(e) => {
                setPreset("custom");
                setPeriod((p) => ({ ...p, to: e.target.value }));
              }}
            />
          </label>
          {data && (
            <p className="muted reports-previous">
              Comparando com {fmtDate(data.previousPeriod.from)} a{" "}
              {fmtDate(data.previousPeriod.to)}.
            </p>
          )}
        </div>
      </section>

      {error && <ErrorState message={error} onRetry={() => void load()} />}
      {loading && !data && (
        <>
          <SkeletonCards cards={4} />
          <SkeletonList rows={6} />
        </>
      )}

      {data && summary && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <span className="kpi-label">Receita</span>
              <strong className="kpi-value">
                {formatPrice(summary.revenueCents)}
              </strong>
              <span className="muted">
                {summary.orders} comandas · ticket{" "}
                {formatPrice(summary.avgTicketCents)}
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Descontos</span>
              <strong className="kpi-value">
                {formatPrice(summary.discountsCents)}
              </strong>
              <span className="muted">
                manual {formatPrice(summary.manualDiscounts.amountCents)}
                {" · "}cupom {formatPrice(summary.couponDiscountCents)}
                {" · "}pontos {formatPrice(summary.loyaltyDiscountCents)}
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Cancelamentos</span>
              <strong className="kpi-value">
                {formatPrice(
                  summary.itemCancellations.amountCents +
                  summary.orderCancellations.amountCents)}
              </strong>
              <span className="muted">
                {summary.itemCancellations.count} itens ·{" "}
                {summary.orderCancellations.count} comandas
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">CMV estimado</span>
              <strong className="kpi-value">
                {formatPrice(summary.cmvCents)}
              </strong>
              <span className="muted">
                {summary.revenueCents > 0
                  ? `${formatPercent(
                      summary.cmvCents / summary.revenueCents * 100)}` +
                    " da receita"
                  : "sem vendas no período"}
              </span>
            </div>
          </div>

          {/* Comparativo */}
          <section className="card" aria-label="Comparativo de períodos">
            <div className="reports-section-head">
              <h2>Comparativo com o período anterior</h2>
              {csvButton("comparativo")}
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Indicador</th>
                    <th className="num">Atual</th>
                    <th className="num">Anterior</th>
                    <th className="num">Variação</th>
                  </tr>
                </thead>
                <tbody>
                  {data.comparison.map((row) => {
                    const money = row.key.endsWith("Cents") ||
                      row.key === "revenueCents";
                    const fmt = (v: number) =>
                      money ? formatPrice(v) : String(v);
                    return (
                      <tr key={row.key}>
                        <td data-label="Indicador">{row.label}</td>
                        <td className="num" data-label="Atual">
                          {fmt(row.current)}
                        </td>
                        <td className="num" data-label="Anterior">
                          {fmt(row.previous)}
                        </td>
                        <td className="num" data-label="Variação">
                          <span className={
                            row.changePct === null || row.changePct === 0
                              ? "muted"
                              : row.changePct > 0
                                ? "change-up" : "change-down"}>
                            {changeLabel(row.changePct)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Curva ABC */}
          <section className="card" aria-label="Curva ABC de produtos">
            <div className="reports-section-head">
              <h2>Curva ABC de produtos</h2>
              {csvButton("abc")}
            </div>
            <p className="muted">
              A = até 80% da receita de produtos, B até 95%, C o resto.
              Receita pelo preço final do item (com adicionais), sem
              desconto da comanda nem taxa de serviço.
              {data.abc.excludedDeliveryFeeCents > 0 &&
                ` Taxa de entrega (${formatPrice(
                  data.abc.excludedDeliveryFeeCents)}) fica fora.`}
            </p>
            <div className="reports-class-summary">
              {data.abc.classSummary.map((entry) => (
                <span key={entry.abcClass} className="badge">
                  Classe {entry.abcClass}: {entry.products} produtos ·{" "}
                  {formatPrice(entry.revenueCents)} (
                  {formatPercent(entry.revenueSharePct)})
                </span>
              ))}
            </div>
            {data.abc.rows.length === 0 ? (
              <EmptyState
                title="Sem vendas no período"
                message="Quando fechar comandas, a curva ABC aparece aqui."
              />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Produto</th>
                      <th>Classe</th>
                      <th className="num">Qtd</th>
                      <th className="num">Receita</th>
                      <th className="num">% receita</th>
                      <th className="num">Acumulado</th>
                      <th>Participação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.abc.rows.map((row) => (
                      <tr key={row.productId ?? row.name}>
                        <td data-label="Produto">{row.name}</td>
                        <td data-label="Classe">
                          <span className={`abc-badge abc-${row.abcClass}`}>
                            {row.abcClass}
                          </span>
                        </td>
                        <td className="num" data-label="Qtd">
                          {row.quantity}
                        </td>
                        <td className="num" data-label="Receita">
                          {formatPrice(row.revenueCents)}
                        </td>
                        <td className="num" data-label="% receita">
                          {formatPercent(row.revenueSharePct)}
                        </td>
                        <td className="num" data-label="Acumulado">
                          {formatPercent(row.cumulativeRevenuePct)}
                        </td>
                        <td data-label="Participação">
                          <span className="reports-bar">
                            <span
                              className={`reports-bar-fill abc-fill-${row.abcClass}`}
                              style={{
                                width: `${Math.min(100,
                                  row.revenueSharePct)}%`,
                              }}
                            />
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Heatmap */}
          <section className="card" aria-label="Pico por hora e dia">
            <div className="reports-section-head">
              <h2>Pico por hora × dia da semana</h2>
              {csvButton("heatmap")}
            </div>
            {data.heatmap.peak ? (
              <p className="muted">
                Pico: <strong>
                  {WEEKDAYS[data.heatmap.peak.weekday]} às{" "}
                  {data.heatmap.peak.hour}h
                </strong>{" "}
                — {data.heatmap.peak.orders} comandas,{" "}
                {formatPrice(data.heatmap.peak.revenueCents)}.
                Número em cada casa = comandas fechadas.
              </p>
            ) : (
              <EmptyState
                title="Sem vendas no período"
                message="O mapa de pico aparece com as comandas fechadas."
              />
            )}
            {heatHours.length > 0 && (
              <div className="heatmap-wrap">
                <table className="heatmap" aria-label="Comandas por dia e hora">
                  <thead>
                    <tr>
                      <th scope="col">Dia</th>
                      {heatHours.map((hour) => (
                        <th key={hour} scope="col">{hour}h</th>
                      ))}
                      <th scope="col">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.heatmap.cells.map((cell) => (
                      <tr key={cell.weekday}>
                        <th scope="row">{WEEKDAYS[cell.weekday]}</th>
                        {heatHours.map((hour) => {
                          const entry = cell.hours[hour] ??
                            { hour, orders: 0, revenueCents: 0 };
                          const intensity = heatMax > 0
                            ? entry.orders / heatMax : 0;
                          return (
                            <td
                              key={hour}
                              className="heatmap-cell"
                              style={entry.orders > 0 ? {
                                background:
                                  `color-mix(in srgb, var(--accent) ` +
                                  `${Math.round(15 + intensity * 75)}%, ` +
                                  `transparent)`,
                              } : undefined}
                              title={
                                `${WEEKDAYS[cell.weekday]} ${hour}h: ` +
                                `${entry.orders} comandas, ` +
                                formatPrice(entry.revenueCents)}
                            >
                              {entry.orders > 0 ? entry.orders : "·"}
                            </td>
                          );
                        })}
                        <td className="heatmap-total">
                          {data.heatmap.byWeekday[cell.weekday]?.orders ?? 0}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">Total</th>
                      {heatHours.map((hour) => (
                        <td key={hour} className="heatmap-total">
                          {data.heatmap.byHour[hour]?.orders ?? 0}
                        </td>
                      ))}
                      <td className="heatmap-total">{summary.orders}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          {/* Garçons */}
          <section className="card" aria-label="Desempenho por atendente">
            <div className="reports-section-head">
              <h2>Desempenho por garçom/atendente</h2>
              {csvButton("garcons")}
            </div>
            <p className="muted">
              Vendas pela comanda de quem atendeu; cancelamentos e
              descontos por quem fez (com motivo registrado).
            </p>
            {data.waiters.length === 0 ? (
              <EmptyState
                title="Nada no período"
                message="Sem vendas, cancelamentos ou descontos."
              />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Atendente</th>
                      <th className="num">Vendas</th>
                      <th className="num">Comandas</th>
                      <th className="num">Ticket médio</th>
                      <th className="num">Cancelamentos</th>
                      <th className="num">Descontos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.waiters.map((row) => (
                      <tr key={row.userId ?? row.name}>
                        <td data-label="Atendente">
                          {row.name}
                          <span className="muted">
                            {" "}· {roleLabel(row.role)}
                          </span>
                        </td>
                        <td className="num" data-label="Vendas">
                          {formatPrice(row.salesCents)}
                        </td>
                        <td className="num" data-label="Comandas">
                          {row.orders}
                        </td>
                        <td className="num" data-label="Ticket médio">
                          {formatPrice(row.avgTicketCents)}
                        </td>
                        <td className="num" data-label="Cancelamentos">
                          {row.itemCancellations +
                            row.orderCancellations} (
                          {formatPrice(row.itemCancellationCents +
                            row.orderCancellationCents)})
                        </td>
                        <td className="num" data-label="Descontos">
                          {row.discounts} (
                          {formatPrice(row.discountCents)})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Cancelamentos e descontos */}
          <section className="card" aria-label="Cancelamentos e descontos">
            <div className="reports-section-head">
              <h2>Cancelamentos e descontos com motivo</h2>
              {csvButton("cancelamentos-descontos")}
            </div>
            {data.adjustments.byReason.length > 0 && (
              <div className="reports-class-summary">
                {data.adjustments.byReason.map((entry) => (
                  <span key={entry.key} className="badge">
                    {entry.label}: {entry.count} ·{" "}
                    {formatPrice(entry.amountCents)}
                  </span>
                ))}
              </div>
            )}
            {data.adjustments.rows.length === 0 ? (
              <EmptyState
                title="Nenhum cancelamento ou desconto"
                message="Quando houver, aparece aqui com motivo e autor."
              />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Quando</th>
                      <th>Tipo</th>
                      <th>Item</th>
                      <th>Motivo</th>
                      <th>Autor</th>
                      <th className="num">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.adjustments.rows.slice(0, 100).map((row) => (
                      <tr key={row.id}>
                        <td data-label="Quando">
                          {formatDateTime(row.at)}
                        </td>
                        <td data-label="Tipo">
                          {row.kind === "item_cancel"
                            ? "Item cancelado"
                            : row.kind === "order_cancel"
                              ? "Comanda cancelada"
                              : "Desconto manual"}
                        </td>
                        <td data-label="Item">{row.itemName ?? "—"}</td>
                        <td data-label="Motivo">
                          {row.reasonLabel}
                          {row.reasonText && (
                            <span className="muted">
                              {" "}— {row.reasonText}
                            </span>
                          )}
                        </td>
                        <td data-label="Autor">
                          {row.authorName ?? "Registro antigo"}
                          {row.authorRole && (
                            <span className="muted">
                              {" "}· {roleLabel(row.authorRole)}
                            </span>
                          )}
                        </td>
                        <td className="num" data-label="Valor">
                          {formatPrice(row.amountCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.adjustments.rows.length > 100 && (
              <p className="muted">
                Mostrando os 100 mais recentes de{" "}
                {data.adjustments.rows.length}; o CSV traz todos.
              </p>
            )}
          </section>

          {/* Mesas */}
          <section className="card" aria-label="Tempo de mesa e giro">
            <div className="reports-section-head">
              <h2>Tempo de mesa e giro</h2>
              {csvButton("mesas")}
            </div>
            <div className="reports-class-summary">
              <span className="badge">
                Tempo médio: {data.tables.avgMinutes !== null
                  ? `${data.tables.avgMinutes} min` : "—"}
              </span>
              <span className="badge">
                Mediana: {data.tables.medianMinutes !== null
                  ? `${data.tables.medianMinutes} min` : "—"}
              </span>
              <span className="badge">
                Giro: {data.tables.turnsPerTablePerDay !== null
                  ? `${String(data.tables.turnsPerTablePerDay)
                      .replace(".", ",")} comandas/mesa/dia`
                  : "—"}
              </span>
              <span className="badge">
                {data.tables.tableOrders} comandas de mesa ·{" "}
                {data.tables.activeTables} mesas ativas
              </span>
            </div>
            {data.tables.byTable.length > 0 && (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Mesa</th>
                      <th className="num">Comandas</th>
                      <th className="num">Receita</th>
                      <th className="num">Tempo médio</th>
                      <th className="num">Giro/dia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.tables.byTable.map((row) => (
                      <tr key={row.tableId ?? row.label}>
                        <td data-label="Mesa">{row.label}</td>
                        <td className="num" data-label="Comandas">
                          {row.orders}
                        </td>
                        <td className="num" data-label="Receita">
                          {formatPrice(row.revenueCents)}
                        </td>
                        <td className="num" data-label="Tempo médio">
                          {row.avgMinutes !== null
                            ? `${row.avgMinutes} min` : "—"}
                        </td>
                        <td className="num" data-label="Giro/dia">
                          {String(row.turnsPerDay).replace(".", ",")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Margem */}
          <section className="card" aria-label="Margem por produto">
            <div className="reports-section-head">
              <h2>Margem por produto</h2>
              {csvButton("margem")}
            </div>
            <p className="muted">
              Preço de catálogo × custo da ficha técnica (CMV). Produto
              sem ficha aparece sem margem
              {data.margin.productsWithoutRecipe > 0 &&
                ` (${data.margin.productsWithoutRecipe} sem ficha)`}.
            </p>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Produto</th>
                    <th className="num">Preço</th>
                    <th className="num">Custo (ficha)</th>
                    <th className="num">Margem</th>
                    <th className="num">CMV %</th>
                    <th className="num">Vendidos</th>
                    <th className="num">Margem est. período</th>
                  </tr>
                </thead>
                <tbody>
                  {data.margin.rows.map((row) => (
                    <tr key={row.productId}>
                      <td data-label="Produto">
                        {row.name}
                        {!row.active && (
                          <span className="muted"> · inativo</span>
                        )}
                        {!row.costComplete &&
                          row.unitCostCents !== null && (
                            <span className="muted">
                              {" "}· custo incompleto
                            </span>
                          )}
                      </td>
                      <td className="num" data-label="Preço">
                        {formatPrice(row.priceCents)}
                      </td>
                      <td className="num" data-label="Custo (ficha)">
                        {row.unitCostCents !== null
                          ? formatPrice(row.unitCostCents) : "sem ficha"}
                      </td>
                      <td className="num" data-label="Margem">
                        {row.marginPct !== null
                          ? formatPercent(row.marginPct) : "—"}
                      </td>
                      <td className="num" data-label="CMV %">
                        {row.cmvPct !== null
                          ? formatPercent(row.cmvPct) : "—"}
                      </td>
                      <td className="num" data-label="Vendidos">
                        {row.quantitySold}
                      </td>
                      <td className="num" data-label="Margem est.">
                        {formatPrice(row.estimatedMarginCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Canais */}
          <section className="card" aria-label="Vendas por canal">
            <div className="reports-section-head">
              <h2>Vendas por canal</h2>
              {csvButton("canais")}
            </div>
            {data.channels.length === 0 ? (
              <EmptyState
                title="Sem vendas no período"
                message="Os canais aparecem com as comandas fechadas."
              />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Canal</th>
                      <th className="num">Comandas</th>
                      <th className="num">Bruto</th>
                      <th className="num">Taxa estimada</th>
                      <th className="num">Líquido est.</th>
                      <th className="num">Vs. anterior</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.channels.map((row) => (
                      <tr key={row.channel}>
                        <td data-label="Canal">
                          {CHANNEL_LABELS[row.channel] ?? row.channel}
                          {row.feePercent > 0 && (
                            <span className="muted">
                              {" "}· taxa {formatPercent(row.feePercent)}
                            </span>
                          )}
                        </td>
                        <td className="num" data-label="Comandas">
                          {row.orders}
                        </td>
                        <td className="num" data-label="Bruto">
                          {formatPrice(row.grossCents)}
                        </td>
                        <td className="num" data-label="Taxa estimada">
                          {formatPrice(row.estimatedFeeCents)}
                        </td>
                        <td className="num" data-label="Líquido est.">
                          {formatPrice(row.netCents)}
                        </td>
                        <td className="num" data-label="Vs. anterior">
                          {changeLabel(row.changePct)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* Pacote do contador */}
      <section className="card" aria-label="Pacote do contador">
        <div className="reports-section-head">
          <h2>Pacote mensal do contador</h2>
        </div>
        <p className="muted">
          ZIP com CSVs do mês: vendas por dia e por método de
          pagamento, taxas de canal/serviço, documentos fiscais{" "}
          <strong>simulados</strong> (sem valor fiscal), financeiro,
          estoque/CMV, cupons/pontos e cancelamentos/descontos — com um
          README explicando cada arquivo. A exportação fica na
          auditoria.
        </p>
        <div className="reports-period-inputs">
          <label className="field">
            <span>Mês</span>
            <input
              type="month"
              value={accountantMonth}
              onChange={(e) => setAccountantMonth(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="button button-primary"
            disabled={exporting !== null || !accountantMonth}
            onClick={() => void exportPackage()}
          >
            <Icon name="download" size={17} />
            {exporting === "pacote"
              ? "Gerando pacote…" : "Baixar pacote (.zip)"}
          </button>
        </div>
      </section>
    </div>
  );
}
