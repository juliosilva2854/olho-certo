// Financeiro (fase 6): receita, CMV, despesas e resultado do período,
// DRE simplificado, fluxo de caixa em barras CSS, vendas por canal com
// taxas estimadas, contas a pagar/receber vencendo e vencidas, lançamento
// manual de receita/despesa e exportação CSV. Só dono/gerente.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  AnimatedNumber,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Modal,
  SkeletonCards,
  SkeletonList,
  Switch,
  useToast,
} from "../components";
import { Icon } from "../icons";
import {
  businessToday, centsToInput, formatDate, formatPercent, formatPrice,
  parsePriceToCents,
} from "../lib";
import { useTenantEvents } from "../realtime";
import {
  createFinancialEntry,
  deleteFinancialEntry,
  downloadFinancialCsv,
  getFinancialSummary,
  listFinancialEntries,
  updateFinancialEntry,
  type FinancialEntryInput,
} from "../resources";
import {
  FINANCIAL_ENTRY_TYPE_LABELS,
  canManageFinance,
  type DashboardRange,
  type FinancialEntry,
  type FinancialEntryType,
  type FinancialSummary,
} from "../types";

const RANGES: { value: DashboardRange; label: string }[] = [
  { value: "hoje", label: "Hoje" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
];

const CATEGORY_SUGGESTIONS: Record<FinancialEntryType, string[]> = {
  income: ["Vendas", "Delivery", "Evento", "Outras receitas"],
  expense: [
    "Fornecedor",
    "Aluguel",
    "Folha de pagamento",
    "Energia e água",
    "Internet e telefone",
    "Impostos",
    "Marketing",
    "Manutenção",
    "Outras despesas",
  ],
};

/** Hoje em YYYY-MM-DD no fuso da casa (vencimento/pagamento). */
function todayInputValue(): string {
  return businessToday();
}

function dateOnly(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return iso.slice(0, 10);
}

function isOverdue(entry: FinancialEntry): boolean {
  const due = dateOnly(entry.dueDate);
  return !entry.paidAt && due !== null && due < todayInputValue();
}

function isDueToday(entry: FinancialEntry): boolean {
  return !entry.paidAt && dateOnly(entry.dueDate) === todayInputValue();
}

function bucketLabel(bucket: string): string {
  if (!bucket) return "";
  const dateOnlyMatch = bucket.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dateOnlyMatch) return `${dateOnlyMatch[3]}/${dateOnlyMatch[2]}`;
  const date = new Date(bucket);
  if (Number.isNaN(date.getTime())) return bucket.slice(0, 8);
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

export function FinancialPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const tenantId = activeTenant?.id;
  const allowed = canManageFinance(activeTenant?.role);

  const [range, setRange] = useState<DashboardRange>("30d");
  const [summary, setSummary] = useState<FinancialSummary | null>(null);
  const [entries, setEntries] = useState<FinancialEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<FinancialEntry | "new" | null>(null);
  const [deleting, setDeleting] = useState<FinancialEntry | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const lastLoadAt = useRef(0);
  const load = useCallback(async (force = true) => {
    if (!tenantId || !allowed) return;
    // Idem estoque: resumo financeiro não recarrega a cada evento do
    // salão; troca de período e ações da tela forçam.
    const nowMs = Date.now();
    if (!force && nowMs - lastLoadAt.current < 10_000) return;
    lastLoadAt.current = nowMs;
    try {
      const [loadedSummary, loadedEntries] = await Promise.all([
        getFinancialSummary(tenantId, range),
        listFinancialEntries(tenantId).catch(() => [] as FinancialEntry[]),
      ]);
      setSummary(loadedSummary);
      setEntries(loadedEntries);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, allowed, range]);

  useEffect(() => {
    void load();
  }, [load]);

  useTenantEvents(allowed ? tenantId : undefined, {
    onRefresh: () => void load(false),
  });

  const upcoming = useMemo(() => {
    if (summary && summary.upcoming.length > 0) return summary.upcoming;
    return (entries ?? [])
      .filter((entry) => !entry.paidAt && entry.dueDate)
      .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  }, [summary, entries]);
  const overdueCount = upcoming.filter(isOverdue).length;
  const recentEntries = useMemo(
    () =>
      [...(entries ?? [])].sort((a, b) =>
        (b.dueDate ?? b.createdAt ?? "").localeCompare(a.dueDate ?? a.createdAt ?? ""),
      ),
    [entries],
  );

  async function handleMarkPaid(entry: FinancialEntry) {
    if (!tenantId) return;
    setBusyId(entry.id);
    try {
      await updateFinancialEntry(tenantId, entry.id, {
        paidAt: new Date().toISOString(),
      });
      toast(
        "success",
        entry.type === "expense"
          ? `“${entry.description}” marcada como paga.`
          : `“${entry.description}” marcada como recebida.`,
      );
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete() {
    if (!tenantId || !deleting) return;
    setBusyId(deleting.id);
    try {
      await deleteFinancialEntry(tenantId, deleting.id);
      toast("success", "Lançamento excluído.");
      setDeleting(null);
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleExport() {
    if (!tenantId) return;
    setExporting(true);
    try {
      await downloadFinancialCsv(tenantId, range);
      toast("success", "CSV do período baixado.");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setExporting(false);
    }
  }

  if (!activeTenant || !tenantId) return null;

  const header = (
    <header className="page-header">
      <div>
        <h1>
          <Icon name="wallet" size={26} /> Financeiro
        </h1>
        <p className="page-subtitle">
          Receita, CMV, despesas e resultado — o raio-x da loja no período.
          {overdueCount > 0 &&
            ` ${overdueCount} ${overdueCount === 1 ? "conta vencida" : "contas vencidas"} pedindo atenção.`}
        </p>
      </div>
      {allowed && (
        <div className="page-actions">
          <div className="segmented" role="group" aria-label="Período do financeiro">
            {RANGES.map((item) => (
              <button
                key={item.value}
                type="button"
                className={range === item.value ? "segmented-active" : undefined}
                aria-pressed={range === item.value}
                onClick={() => setRange(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="button button-secondary"
            disabled={exporting}
            onClick={() => void handleExport()}
          >
            <Icon name="download" size={17} />
            {exporting ? "Exportando…" : "Exportar CSV"}
          </button>
          <button
            type="button"
            className="button button-primary"
            onClick={() => setEditing("new")}
          >
            <Icon name="plus" size={17} /> Lançar
          </button>
        </div>
      )}
    </header>
  );

  if (!allowed) {
    return (
      <div className="page">
        {header}
        <EmptyState
          icon="lock"
          title="Financeiro é para dono e gerente"
          message="Receita, custos e contas são informações sensíveis da loja, então esta tela fica restrita. Se você precisa de acesso, peça ao dono para ajustar seu papel em Equipe."
        />
      </div>
    );
  }

  if (error && !summary) {
    return (
      <div className="page">
        {header}
        <ErrorState message={error} onRetry={() => void load()} />
      </div>
    );
  }

  return (
    <div className="page">
      {header}

      {!summary ? (
        <>
          <SkeletonCards cards={4} />
          <SkeletonList rows={3} label="Carregando o financeiro…" />
        </>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card kpi-card-main">
              <span className="kpi-label">
                <Icon name="trend" size={16} /> Receita
              </span>
              <span className="kpi-value">
                <AnimatedNumber
                  value={summary.revenueCents}
                  format={(value) => formatPrice(Math.round(value))}
                />
              </span>
              <span className="kpi-hint">vendas e receitas do período</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">
                <Icon name="box" size={16} /> CMV
              </span>
              <span className="kpi-value">
                <AnimatedNumber
                  value={summary.cmvCents}
                  format={(value) => formatPrice(Math.round(value))}
                />
              </span>
              <span className="kpi-hint">
                {summary.revenueCents > 0
                  ? `${formatPercent((summary.cmvCents / summary.revenueCents) * 100)} da receita`
                  : "custo da mercadoria vendida"}
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">
                <Icon name="receipt" size={16} /> Despesas
              </span>
              <span className="kpi-value">
                <AnimatedNumber
                  value={summary.expensesCents + summary.channelFeesCents}
                  format={(value) => formatPrice(Math.round(value))}
                />
              </span>
              <span className="kpi-hint">
                {summary.channelFeesCents > 0
                  ? `inclui ${formatPrice(summary.channelFeesCents)} de taxas de canal`
                  : "despesas operacionais do período"}
              </span>
            </div>
            <div
              className={`kpi-card${summary.resultCents < 0 ? " kpi-card-alert kpi-card-alert-critical" : ""}`}
            >
              <span className="kpi-label">
                <Icon name="wallet" size={16} /> Resultado
              </span>
              <span
                className={`kpi-value${summary.resultCents < 0 ? " financial-negative" : " financial-positive"}`}
              >
                <AnimatedNumber
                  value={summary.resultCents}
                  format={(value) => formatPrice(Math.round(value))}
                />
              </span>
              <span className="kpi-hint">
                {summary.revenueCents > 0
                  ? `${formatPercent((summary.resultCents / summary.revenueCents) * 100)} de margem sobre a receita`
                  : "receita − CMV − taxas − despesas"}
              </span>
            </div>
          </div>

          <div className="dashboard-columns">
            <section className="card" aria-label="Fluxo de caixa">
              <div className="card-head-row">
                <h2>
                  <Icon name="trend" size={19} /> Fluxo de caixa
                </h2>
                <span className="financial-legend">
                  <span className="financial-legend-in" aria-hidden="true" /> entradas
                  <span className="financial-legend-out" aria-hidden="true" /> saídas
                </span>
              </div>
              <CashFlowChart summary={summary} />
            </section>

            <section className="card" aria-label="DRE simplificado">
              <h2>
                <Icon name="receipt" size={19} /> DRE simplificado
              </h2>
              <dl className="totals-list dre-list">
                {summary.dre.map((line, index) => (
                  <div
                    key={`${line.label}-${index}`}
                    className={
                      line.kind === "total"
                        ? "totals-strong"
                        : line.kind === "out"
                          ? "dre-out"
                          : undefined
                    }
                  >
                    <dt>{line.label}</dt>
                    <dd
                      className={
                        line.amountCents < 0 ? "financial-negative" : undefined
                      }
                    >
                      {formatPrice(line.amountCents)}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="muted small-note">
                DRE gerencial simplificado: não substitui a contabilidade, mas
                mostra se a operação está se pagando.
              </p>
            </section>
          </div>

          <div className="dashboard-columns">
            <section className="card" aria-label="Vendas por canal">
              <h2>
                <Icon name="delivery" size={19} /> Vendas por canal
              </h2>
              {summary.salesByChannel.length === 0 ? (
                <p className="muted">
                  Sem vendas no período. Quando vender no salão ou no delivery,
                  a divisão por canal (e a taxa estimada de cada um) aparece
                  aqui.
                </p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table" aria-label="Vendas por canal">
                    <thead>
                      <tr>
                        <th scope="col">Canal</th>
                        <th scope="col" className="num">Pedidos</th>
                        <th scope="col" className="num">Vendas</th>
                        <th scope="col" className="num">Taxa estimada</th>
                        <th scope="col" className="num">Líquido</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.salesByChannel.map((row) => (
                        <tr key={row.channelType}>
                          <td data-label="Canal">
                            <strong>{row.label}</strong>
                            {row.feePercent !== null && row.feePercent > 0 && (
                              <span className="item-meta block">
                                taxa de{" "}
                                {formatPercent(row.feePercent)}
                              </span>
                            )}
                          </td>
                          <td className="num" data-label="Pedidos">{row.orders}</td>
                          <td className="num" data-label="Vendas">{formatPrice(row.totalCents)}</td>
                          <td className="num" data-label="Taxa estimada">
                            {row.feeCents > 0 ? `−${formatPrice(row.feeCents)}` : "—"}
                          </td>
                          <td className="num" data-label="Líquido">
                            <strong>{formatPrice(row.totalCents - row.feeCents)}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="card" aria-label="Contas a pagar e receber">
              <div className="card-head-row">
                <h2>
                  <Icon name="calendar" size={19} /> Contas vencendo
                </h2>
                {overdueCount > 0 && (
                  <span className="badge badge-stock-zero">
                    {overdueCount} vencida{overdueCount === 1 ? "" : "s"}
                  </span>
                )}
              </div>
              {upcoming.length === 0 ? (
                <EmptyState
                  icon="check"
                  title="Nada vencendo"
                  message="Nenhuma conta a pagar ou receber em aberto. Lance uma despesa com vencimento para acompanhar por aqui."
                  action={
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() => setEditing("new")}
                    >
                      <Icon name="plus" size={16} /> Lançar conta
                    </button>
                  }
                />
              ) : (
                <ul className="item-list">
                  {upcoming.slice(0, 12).map((entry) => {
                    const overdue = isOverdue(entry);
                    const dueToday = isDueToday(entry);
                    return (
                      <li
                        key={entry.id}
                        className={`item-row${overdue ? " financial-row-overdue" : ""}`}
                      >
                        <div className="item-main">
                          <strong>{entry.description}</strong>
                          <span className="item-meta">
                            {FINANCIAL_ENTRY_TYPE_LABELS[entry.type]}
                            {entry.category ? ` · ${entry.category}` : ""} · vence{" "}
                            {formatDate(entry.dueDate)}
                            {overdue && (
                              <span className="badge badge-stock-zero">vencida</span>
                            )}
                            {dueToday && (
                              <span className="badge badge-stock-low">vence hoje</span>
                            )}
                          </span>
                        </div>
                        <strong
                          className={
                            entry.type === "expense"
                              ? "financial-negative"
                              : "financial-positive"
                          }
                        >
                          {entry.type === "expense" ? "−" : "+"}
                          {formatPrice(entry.amountCents)}
                        </strong>
                        <button
                          type="button"
                          className="button button-secondary button-small financial-pay"
                          disabled={busyId === entry.id}
                          onClick={() => void handleMarkPaid(entry)}
                        >
                          <Icon name="check" size={15} />
                          {busyId === entry.id
                            ? "Baixando…"
                            : entry.type === "expense"
                              ? "Marcar pago"
                              : "Marcar recebido"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          <section className="card" aria-label="Lançamentos">
            <div className="card-head-row">
              <h2>
                <Icon name="receipt" size={19} /> Lançamentos
              </h2>
              <button
                type="button"
                className="button button-primary button-small"
                onClick={() => setEditing("new")}
              >
                <Icon name="plus" size={16} /> Novo lançamento
              </button>
            </div>
            {recentEntries.length === 0 ? (
              <EmptyState
                icon="wallet"
                title="Nenhum lançamento manual ainda"
                message="Lance aluguel, fornecedor, folha e outras receitas/despesas para o resultado refletir a loja inteira — não só as vendas."
              />
            ) : (
              <div className="table-wrap">
                <table className="data-table" aria-label="Lançamentos">
                  <thead>
                    <tr>
                      <th scope="col">Descrição</th>
                      <th scope="col">Tipo</th>
                      <th scope="col">Vencimento</th>
                      <th scope="col">Situação</th>
                      <th scope="col" className="num">Valor</th>
                      <th aria-label="Ações" />
                    </tr>
                  </thead>
                  <tbody>
                    {recentEntries.slice(0, 40).map((entry) => (
                      <tr
                        key={entry.id}
                        className={isOverdue(entry) ? "financial-row-overdue" : undefined}
                      >
                        <td data-label="Descrição">
                          <strong>{entry.description}</strong>
                          {entry.category && (
                            <span className="item-meta block">{entry.category}</span>
                          )}
                        </td>
                        <td data-label="Tipo">
                          <span
                            className={`badge ${entry.type === "income" ? "badge-on" : "badge-stock-low"}`}
                          >
                            {FINANCIAL_ENTRY_TYPE_LABELS[entry.type]}
                          </span>
                        </td>
                        <td data-label="Vencimento">{formatDate(entry.dueDate)}</td>
                        <td data-label="Situação">
                          {entry.paidAt ? (
                            <span className="badge badge-on">
                              {entry.type === "expense" ? "Pago" : "Recebido"}
                            </span>
                          ) : isOverdue(entry) ? (
                            <span className="badge badge-stock-zero">Vencido</span>
                          ) : (
                            <span className="badge badge-status">Em aberto</span>
                          )}
                        </td>
                        <td
                          data-label="Valor"
                          className={`num ${entry.type === "expense" ? "financial-negative" : "financial-positive"}`}
                        >
                          <strong>
                            {entry.type === "expense" ? "−" : "+"}
                            {formatPrice(entry.amountCents)}
                          </strong>
                        </td>
                        <td className="data-actions">
                          <div className="stock-row-actions">
                            {!entry.paidAt && (
                              <button
                                type="button"
                                className="button button-ghost button-small stock-action"
                                disabled={busyId === entry.id}
                                onClick={() => void handleMarkPaid(entry)}
                              >
                                Baixar
                              </button>
                            )}
                            <button
                              type="button"
                              className="icon-button stock-icon-action"
                              aria-label={`Editar ${entry.description}`}
                              title="Editar lançamento"
                              onClick={() => setEditing(entry)}
                            >
                              <Icon name="edit" size={17} />
                            </button>
                            <button
                              type="button"
                              className="icon-button stock-icon-action"
                              aria-label={`Excluir ${entry.description}`}
                              title="Excluir lançamento"
                              onClick={() => setDeleting(entry)}
                            >
                              <Icon name="trash" size={17} />
                            </button>
                          </div>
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

      {editing && (
        <EntryModal
          tenantId={tenantId}
          entry={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Excluir lançamento"
          message={`Excluir “${deleting.description}” (${formatPrice(deleting.amountCents)})? O resultado do período muda na hora.`}
          busy={busyId === deleting.id}
          onConfirm={() => void handleDelete()}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

/** Barras pareadas entradas × saídas por dia (CSS puro, como o dashboard). */
function CashFlowChart({ summary }: { summary: FinancialSummary }) {
  const series = summary.cashFlow;
  if (series.length === 0) {
    return (
      <div className="chart-empty" role="img" aria-label="Sem fluxo de caixa no período">
        <div className="chart-baseline" />
        <p className="muted">
          Sem movimento no período — o gráfico aparece com as primeiras vendas
          e lançamentos.
        </p>
      </div>
    );
  }
  const max = Math.max(
    ...series.flatMap((point) => [point.incomeCents, point.expenseCents]),
    0,
  );
  const labelStep = series.length > 14 ? Math.ceil(series.length / 8) : 1;

  return (
    <div
      className="chart"
      role="img"
      aria-label={`Gráfico de fluxo de caixa, maior movimento de ${formatPrice(max)}`}
    >
      <div className="chart-axis" aria-hidden="true">
        <span>{formatPrice(max)}</span>
        <span>R$ 0</span>
      </div>
      <div className="chart-plot">
        <div className="chart-bars cashflow-bars">
          {series.map((point, index) => {
            const label = bucketLabel(point.bucket);
            const incomePct = max > 0 ? (point.incomeCents / max) * 100 : 0;
            const expensePct = max > 0 ? (point.expenseCents / max) * 100 : 0;
            return (
              <div
                key={`${point.bucket}-${index}`}
                className="chart-column cashflow-column"
                title={`${label} · entradas ${formatPrice(point.incomeCents)} · saídas ${formatPrice(point.expenseCents)} · saldo ${formatPrice(point.netCents)}`}
              >
                <div
                  className={`chart-bar cashflow-bar-in${point.incomeCents === 0 ? " chart-bar-zero" : ""}`}
                  style={{
                    height: `${Math.max(incomePct, point.incomeCents > 0 ? 3 : 0)}%`,
                    animationDelay: `${Math.min(index * 35, 700)}ms`,
                  }}
                />
                <div
                  className={`chart-bar cashflow-bar-out${point.expenseCents === 0 ? " chart-bar-zero" : ""}`}
                  style={{
                    height: `${Math.max(expensePct, point.expenseCents > 0 ? 3 : 0)}%`,
                    animationDelay: `${Math.min(index * 35 + 60, 760)}ms`,
                  }}
                />
              </div>
            );
          })}
        </div>
        <div className="chart-labels" aria-hidden="true">
          {series.map((point, index) => (
            <span key={`${point.bucket}-label-${index}`} className="chart-label">
              {index % labelStep === 0 ? bucketLabel(point.bucket) : ""}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function EntryModal({
  tenantId,
  entry,
  onClose,
  onSaved,
}: {
  tenantId: string;
  entry: FinancialEntry | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [type, setType] = useState<FinancialEntryType>(entry?.type ?? "expense");
  const [description, setDescription] = useState(entry?.description ?? "");
  const [category, setCategory] = useState(entry?.category ?? "");
  const [amount, setAmount] = useState(entry ? centsToInput(entry.amountCents) : "");
  const [dueDate, setDueDate] = useState(dateOnly(entry?.dueDate) ?? todayInputValue());
  const [paid, setPaid] = useState(Boolean(entry?.paidAt));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!description.trim()) return setError("Descreva o lançamento.");
    const amountCents = parsePriceToCents(amount);
    if (amountCents === null || amountCents <= 0) {
      return setError("Informe um valor maior que zero.");
    }
    if (!dueDate) return setError("Informe a data de vencimento.");
    const input: FinancialEntryInput = {
      type,
      category: category.trim() || null,
      description: description.trim(),
      amountCents,
      dueDate,
      paidAt: paid
        ? entry?.paidAt || new Date().toISOString()
        : null,
    };
    setBusy(true);
    setError(null);
    try {
      if (entry) await updateFinancialEntry(tenantId, entry.id, input);
      else await createFinancialEntry(tenantId, input);
      toast(
        "success",
        entry ? "Lançamento atualizado." : "Lançamento registrado.",
      );
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={entry ? "Editar lançamento" : "Novo lançamento"} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <div className="segmented segmented-wide" role="group" aria-label="Tipo do lançamento">
          <button
            type="button"
            className={type === "expense" ? "segmented-active" : undefined}
            aria-pressed={type === "expense"}
            onClick={() => setType("expense")}
          >
            Despesa
          </button>
          <button
            type="button"
            className={type === "income" ? "segmented-active" : undefined}
            aria-pressed={type === "income"}
            onClick={() => setType("income")}
          >
            Receita
          </button>
        </div>
        <label className="field">
          <span>Descrição</span>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            autoFocus
            placeholder={
              type === "expense" ? "Ex.: Aluguel de dezembro" : "Ex.: Evento fechado"
            }
          />
        </label>
        <div className="form-row">
          <label className="field">
            <span>Categoria</span>
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              list={`financial-categories-${type}`}
              placeholder="Ex.: Fornecedor"
            />
            <datalist id={`financial-categories-${type}`}>
              {CATEGORY_SUGGESTIONS[type].map((suggestion) => (
                <option key={suggestion} value={suggestion} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>Valor (R$)</span>
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
              required
              placeholder="Ex.: 1.250,00"
            />
          </label>
        </div>
        <label className="field">
          <span>Vencimento</span>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            required
          />
          <small>
            Conta em aberto aparece em “Contas vencendo” até ser baixada.
          </small>
        </label>
        <Switch
          label={type === "expense" ? "Já foi pago" : "Já foi recebido"}
          hint="Desligado = fica em aberto, esperando a baixa."
          checked={paid}
          onChange={setPaid}
        />
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? "Salvando…" : entry ? "Salvar" : "Lançar"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
