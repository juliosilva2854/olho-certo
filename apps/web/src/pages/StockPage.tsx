// Estoque (fase 6): insumos com saldo/custo/mínimo e alerta de estoque
// baixo, entrada de mercadoria, ajuste/perda com motivo, ficha técnica
// por produto com CMV e margem, movimentações recentes e CMV do período.
// Leitura: dono/gerente/caixa/cozinha (como a API); escrita e
// CMV/movimentações: só dono/gerente. Garçom não entra.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  AnimatedNumber,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Loading,
  Modal,
  SkeletonCards,
  SkeletonList,
  Switch,
  useToast,
} from "../components";
import { Icon } from "../icons";
import {
  centsToInput, formatDateTime, formatPercent, formatPrice,
  parsePriceToCents,
} from "../lib";
import { useTenantEvents } from "../realtime";
import {
  createIngredient,
  createStockMovement,
  deleteIngredient,
  getProductRecipe,
  getStockCmv,
  listIngredients,
  listProducts,
  listStockMovements,
  updateIngredient,
  updateProductRecipe,
  type IngredientInput,
} from "../resources";
import {
  INGREDIENT_UNIT_LABELS,
  STOCK_MOVEMENT_LABELS,
  canManageStock,
  type DashboardRange,
  type Ingredient,
  type IngredientUnit,
  type Product,
  type StockCmv,
  type StockMovement,
} from "../types";

type Tab = "ingredients" | "recipes" | "movements";
type MovementKind = "in" | "adjustment" | "loss";

const RANGES: { value: DashboardRange; label: string }[] = [
  { value: "hoje", label: "Hoje" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
];

const UNITS = Object.keys(INGREDIENT_UNIT_LABELS) as IngredientUnit[];

/** 1.5 -> "1,5"; 2000 -> "2.000". */
export function formatQuantity(value: number): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

/** "1,5" / "1.5" / "200" -> número; null se inválido. */
function parseQuantity(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s/g, "");
  if (!cleaned) return null;
  const normalized = cleaned.includes(",")
    ? cleaned.replace(/\./g, "").replace(",", ".")
    : cleaned;
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function isLow(ingredient: Ingredient): boolean {
  // Mesmo critério da API (lowStock): negativo, ou no mínimo/abaixo
  // quando há mínimo definido.
  return ingredient.lowStock;
}

/**
 * Custo é guardado por g/ml/un (milésimos de centavo na API), mas a UI
 * mostra por kg/litro/unidade — R$ 0,004/g não diz nada, R$ 4,00/kg diz.
 */
function costFactor(unit: string): number {
  return unit === "g" || unit === "ml" ? 1000 : 1;
}
function costUnitLabel(unit: string): string {
  return unit === "g" ? "kg" : unit === "ml" ? "litro" : "unidade";
}
function formatUnitCost(ingredient: Ingredient): string {
  return `${formatPrice(ingredient.unitCostCents * costFactor(ingredient.unit))}/${costUnitLabel(ingredient.unit)}`;
}

export function StockPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const tenantId = activeTenant?.id;
  const writable = canManageStock(activeTenant?.role);
  const allowed = writable ||
    activeTenant?.role === "cashier" || activeTenant?.role === "kitchen";

  const [tab, setTab] = useState<Tab>("ingredients");
  const [ingredients, setIngredients] = useState<Ingredient[] | null>(null);
  const [movements, setMovements] = useState<StockMovement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<DashboardRange>("30d");
  const [cmv, setCmv] = useState<StockCmv | null>(null);
  const [cmvError, setCmvError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);
  const [editing, setEditing] = useState<Ingredient | "new" | null>(null);
  const [deleting, setDeleting] = useState<Ingredient | null>(null);
  const [moving, setMoving] = useState<{
    ingredient: Ingredient;
    kind: MovementKind;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const lastLoadAt = useRef(0);
  const load = useCallback(async (force = true) => {
    if (!tenantId || !allowed) return;
    // Eventos do tenant são frequentes; estoque não precisa recarregar
    // a cada comanda. Ações da própria tela forçam a recarga.
    const nowMs = Date.now();
    if (!force && nowMs - lastLoadAt.current < 10_000) return;
    lastLoadAt.current = nowMs;
    try {
      const [loadedIngredients, loadedMovements] = await Promise.all([
        listIngredients(tenantId),
        writable
          ? listStockMovements(tenantId).catch(() => [] as StockMovement[])
          : Promise.resolve([] as StockMovement[]),
      ]);
      setIngredients(loadedIngredients);
      setMovements(loadedMovements);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, allowed, writable]);

  const loadCmv = useCallback(async () => {
    if (!tenantId || !writable) return;
    try {
      setCmv(await getStockCmv(tenantId, range));
      setCmvError(null);
    } catch (err) {
      // Sem isto o card mostrava "—" e a aba dizia "sem baixas":
      // erro de rede parecia período sem movimento.
      setCmv(null);
      setCmvError(errorMessage(err));
    }
  }, [tenantId, writable, range]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void loadCmv();
  }, [loadCmv]);

  useTenantEvents(allowed ? tenantId : undefined, {
    onRefresh: () => void load(false),
  });

  const lowCount = (ingredients ?? []).filter(isLow).length;
  const stockValueCents = (ingredients ?? []).reduce(
    (sum, ingredient) => sum + ingredient.stockValueCents,
    0,
  );
  const visible = useMemo(
    () =>
      (ingredients ?? []).filter((ingredient) => {
        if (onlyLow && !isLow(ingredient)) return false;
        const term = search.trim().toLowerCase();
        return !term || ingredient.name.toLowerCase().includes(term);
      }),
    [ingredients, onlyLow, search],
  );

  async function handleDelete() {
    if (!tenantId || !deleting) return;
    setBusy(true);
    try {
      await deleteIngredient(tenantId, deleting.id);
      toast("success", `Insumo “${deleting.name}” excluído.`);
      setDeleting(null);
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!activeTenant || !tenantId) return null;

  const header = (
    <header className="page-header">
      <div>
        <h1>
          <Icon name="box" size={26} /> Estoque
        </h1>
        <p className="page-subtitle">
          Insumos, ficha técnica e CMV — para saber quanto custa cada prato
          antes de precificar.
        </p>
      </div>
      {allowed && (
        <div className="page-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => void load()}
          >
            <Icon name="refresh" size={17} /> Atualizar
          </button>
          {writable && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => setEditing("new")}
            >
              <Icon name="plus" size={17} /> Novo insumo
            </button>
          )}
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
          title="Estoque não é para o papel garçom"
          message="Saldos e ficha técnica ficam com dono, gerente, caixa e cozinha. Se você precisa de acesso, peça ao dono para ajustar seu papel em Equipe."
        />
      </div>
    );
  }

  const tabs: { value: Tab; label: string }[] = [
    { value: "ingredients", label: `Insumos${lowCount > 0 ? ` · ${lowCount} em alerta` : ""}` },
    { value: "recipes", label: "Ficha técnica" },
    ...(writable
      ? [{ value: "movements" as Tab, label: "Movimentações" }]
      : []),
  ];

  return (
    <div className="page">
      {header}

      {!ingredients && !error ? (
        <SkeletonCards cards={4} />
      ) : (
        <div className="kpi-grid">
          <div className="kpi-card">
            <span className="kpi-label">
              <Icon name="box" size={16} /> Insumos cadastrados
            </span>
            <span className="kpi-value">
              <AnimatedNumber
                value={(ingredients ?? []).filter((i) => i.active).length}
                format={(value) => String(Math.round(value))}
              />
            </span>
            <span className="kpi-hint">ativos no estoque</span>
          </div>
          <button
            type="button"
            className={`kpi-card kpi-card-button${lowCount > 0 ? " kpi-card-alert" : ""}`}
            onClick={() => {
              setTab("ingredients");
              setOnlyLow(true);
            }}
          >
            <span className="kpi-label">
              <Icon name="alert" size={16} /> Estoque baixo
            </span>
            <span className="kpi-value">
              <AnimatedNumber value={lowCount} format={(v) => String(Math.round(v))} />
            </span>
            <span className="kpi-hint">
              {lowCount > 0 ? "no mínimo ou abaixo — toque para ver" : "tudo acima do mínimo"}
            </span>
          </button>
          <div className="kpi-card">
            <span className="kpi-label">
              <Icon name="wallet" size={16} /> Valor em estoque
            </span>
            <span className="kpi-value">
              <AnimatedNumber
                value={stockValueCents}
                format={(value) => formatPrice(Math.round(value))}
              />
            </span>
            <span className="kpi-hint">saldo × custo de cada insumo</span>
          </div>
          {writable && (
          <div className="kpi-card kpi-card-main">
            <span className="kpi-label">
              <Icon name="trend" size={16} /> CMV do período
            </span>
            <span className="kpi-value">
              {cmv ? formatPrice(cmv.cmvCents) : "—"}
            </span>
            <span className="kpi-hint">
              {cmvError
                ? "não deu para carregar o CMV"
                : cmv?.cmvPercent !== null && cmv?.cmvPercent !== undefined
                  ? `${formatPercent(cmv.cmvPercent)} da receita`
                  : "sem receita no período para comparar"}
            </span>
            {cmvError && (
              <button
                type="button"
                className="link-button"
                onClick={() => void loadCmv()}
              >
                Tentar de novo
              </button>
            )}
            <div className="segmented stock-range" role="group" aria-label="Período do CMV">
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
          </div>
          )}
        </div>
      )}
      {!writable && (
        <p className="muted">
          Modo leitura: você vê saldos e ficha técnica. Entradas,
          ajustes, perdas e CMV são de dono e gerente.
        </p>
      )}

      <div className="tabs" role="tablist" aria-label="Seções do estoque">
        {tabs.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={tab === item.value}
            className={`tab${tab === item.value ? " active" : ""}`}
            onClick={() => setTab(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && !ingredients ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : tab === "ingredients" ? (
        !ingredients ? (
          <SkeletonList rows={4} label="Carregando os insumos…" />
        ) : ingredients.length === 0 ? (
          <EmptyState
            icon="box"
            title="Nenhum insumo cadastrado"
            message="Cadastre o que a cozinha consome (pão, carne, queijo, óleo…) com custo e estoque mínimo. Depois monte a ficha técnica de cada produto para enxergar o CMV."
            action={writable ? (
              <button
                type="button"
                className="button button-primary"
                onClick={() => setEditing("new")}
              >
                <Icon name="plus" size={17} /> Cadastrar primeiro insumo
              </button>
            ) : undefined}
          />
        ) : (
          <section className="card" aria-label="Insumos">
            <div className="filters">
              <label className="field field-grow">
                <span className="sr-only">Buscar insumo</span>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar insumo…"
                  type="search"
                />
              </label>
              <button
                type="button"
                className={`chip${onlyLow ? " chip-active" : ""}`}
                aria-pressed={onlyLow}
                onClick={() => setOnlyLow((value) => !value)}
              >
                <Icon name="alert" size={15} /> Só estoque baixo ({lowCount})
              </button>
            </div>

            {visible.length === 0 ? (
              <p className="muted">
                {onlyLow
                  ? "Nenhum insumo em alerta. Estoque saudável!"
                  : `Nenhum insumo bate com “${search}”.`}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table stock-table" aria-label="Insumos">
                  <thead>
                    <tr>
                      <th scope="col">Insumo</th>
                      <th scope="col" className="num">Saldo</th>
                      <th scope="col" className="num">Mínimo</th>
                      <th scope="col" className="num">Custo</th>
                      <th scope="col" className="num">Valor</th>
                      <th aria-label="Ações" />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((ingredient) => {
                      const low = isLow(ingredient);
                      const zero = ingredient.stockQuantity <= 0;
                      return (
                        <tr
                          key={ingredient.id}
                          className={`${low ? "stock-row-low" : ""}${ingredient.active ? "" : " item-inactive"}`}
                        >
                          <td data-label="Insumo">
                            <strong>{ingredient.name}</strong>
                            {!ingredient.active && (
                              <span className="badge badge-off"> inativo</span>
                            )}
                            {low && (
                              <span
                                className={`badge ${zero ? "badge-stock-zero" : "badge-stock-low"}`}
                              >
                                <Icon name="alert" size={12} />
                                {zero ? "zerado" : "estoque baixo"}
                              </span>
                            )}
                          </td>
                          <td className="num" data-label="Saldo">
                            <strong>
                              {formatQuantity(ingredient.stockQuantity)}
                            </strong>{" "}
                            {ingredient.unit}
                          </td>
                          <td className="num" data-label="Mínimo">
                            {formatQuantity(ingredient.minStock)} {ingredient.unit}
                          </td>
                          <td className="num" data-label="Custo">{formatUnitCost(ingredient)}</td>
                          <td className="num" data-label="Valor">
                            {formatPrice(ingredient.stockValueCents)}
                          </td>
                          <td className="data-actions">
                            {writable && (
                            <div className="stock-row-actions">
                              <button
                                type="button"
                                className="button button-secondary button-small stock-action"
                                onClick={() => setMoving({ ingredient, kind: "in" })}
                              >
                                <Icon name="arrow-down" size={15} /> Entrada
                              </button>
                              <button
                                type="button"
                                className="button button-ghost button-small stock-action"
                                onClick={() =>
                                  setMoving({ ingredient, kind: "adjustment" })
                                }
                              >
                                Ajuste
                              </button>
                              <button
                                type="button"
                                className="button button-ghost button-small stock-action"
                                onClick={() => setMoving({ ingredient, kind: "loss" })}
                              >
                                Perda
                              </button>
                              <button
                                type="button"
                                className="icon-button stock-icon-action"
                                aria-label={`Editar ${ingredient.name}`}
                                title="Editar insumo"
                                onClick={() => setEditing(ingredient)}
                              >
                                <Icon name="edit" size={17} />
                              </button>
                              <button
                                type="button"
                                className="icon-button stock-icon-action"
                                aria-label={`Excluir ${ingredient.name}`}
                                title="Excluir insumo"
                                onClick={() => setDeleting(ingredient)}
                              >
                                <Icon name="trash" size={17} />
                              </button>
                            </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )
      ) : tab === "recipes" ? (
        <RecipesTab tenantId={tenantId} ingredients={ingredients ?? []} writable={writable} />
      ) : (
        <MovementsTab
          movements={movements}
          cmv={cmv}
          cmvError={cmvError}
          onRetryCmv={() => void loadCmv()}
        />
      )}

      {editing && (
        <IngredientModal
          tenantId={tenantId}
          ingredient={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
      {moving && (
        <MovementModal
          tenantId={tenantId}
          ingredient={moving.ingredient}
          kind={moving.kind}
          onClose={() => setMoving(null)}
          onSaved={() => {
            setMoving(null);
            void load();
            void loadCmv();
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Excluir insumo"
          message={`Excluir “${deleting.name}”? Se ele estiver numa ficha técnica, a API pode recusar — nesse caso, desative o insumo em Editar.`}
          busy={busy}
          onConfirm={() => void handleDelete()}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function IngredientModal({
  tenantId,
  ingredient,
  onClose,
  onSaved,
}: {
  tenantId: string;
  ingredient: Ingredient | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(ingredient?.name ?? "");
  const [unit, setUnit] = useState(ingredient?.unit ?? "g");
  const [minStock, setMinStock] = useState(
    ingredient ? formatQuantity(ingredient.minStock) : "0",
  );
  const [cost, setCost] = useState(
    ingredient
      ? centsToInput(ingredient.unitCostCents * costFactor(ingredient.unit))
      : "",
  );
  const [initialStock, setInitialStock] = useState("0");
  const [active, setActive] = useState(ingredient?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Dê um nome ao insumo.");
    const min = parseQuantity(minStock || "0");
    if (min === null) return setError("Estoque mínimo inválido.");
    const displayCostCents = parsePriceToCents(cost || "0");
    if (displayCostCents === null) {
      return setError(`Custo por ${costUnitLabel(unit)} inválido.`);
    }
    // UI em R$/kg (ou litro/unidade) -> centavos por g/ml/un da API.
    const costCents = displayCostCents / costFactor(unit);
    const initial = ingredient ? undefined : parseQuantity(initialStock || "0");
    if (initial === null) return setError("Saldo inicial inválido.");
    const input: IngredientInput = {
      name: name.trim(),
      unit,
      minStock: min,
      unitCostCents: costCents,
      active,
      ...(initial !== undefined && initial > 0
        ? { stockQuantity: initial }
        : {}),
    };
    setBusy(true);
    setError(null);
    try {
      if (ingredient) await updateIngredient(tenantId, ingredient.id, input);
      else await createIngredient(tenantId, input);
      toast("success", ingredient ? "Insumo atualizado." : "Insumo cadastrado.");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={ingredient ? "Editar insumo" : "Novo insumo"} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Nome</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
            placeholder="Ex.: Queijo muçarela fatiado"
          />
        </label>
        <div className="form-row form-row-3">
          <label className="field">
            <span>Unidade</span>
            <select
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              aria-label="Unidade do insumo"
            >
              {UNITS.map((value) => (
                <option key={value} value={value}>
                  {value} ({INGREDIENT_UNIT_LABELS[value]})
                </option>
              ))}
              {!UNITS.includes(unit as IngredientUnit) && (
                <option value={unit}>{unit}</option>
              )}
            </select>
          </label>
          <label className="field">
            <span>Custo por {costUnitLabel(unit)} (R$)</span>
            <input
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              inputMode="decimal"
              placeholder="Ex.: 42,90"
            />
          </label>
          <label className="field">
            <span>Estoque mínimo</span>
            <input
              value={minStock}
              onChange={(e) => setMinStock(e.target.value)}
              inputMode="decimal"
              placeholder={unit === "un" ? "Ex.: 12" : "Ex.: 2000"}
            />
            <small>
              Na unidade do insumo ({unit}). No mínimo ou abaixo, entra em
              alerta.
            </small>
          </label>
        </div>
        {!ingredient && (
          <label className="field">
            <span>Saldo inicial (opcional)</span>
            <input
              value={initialStock}
              onChange={(e) => setInitialStock(e.target.value)}
              inputMode="decimal"
              placeholder={unit === "un" ? "Ex.: 24" : "Ex.: 10000"}
            />
            <small>Quanto já existe na prateleira hoje, em {unit}.</small>
          </label>
        )}
        <Switch
          label="Insumo ativo"
          hint="Inativo some dos alertas e das novas fichas técnicas."
          checked={active}
          onChange={setActive}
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
            {busy ? "Salvando…" : ingredient ? "Salvar" : "Cadastrar"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const MOVEMENT_TITLES: Record<MovementKind, string> = {
  in: "Entrada de mercadoria",
  adjustment: "Ajuste de inventário",
  loss: "Registrar perda",
};

function MovementModal({
  tenantId,
  ingredient,
  kind,
  onClose,
  onSaved,
}: {
  tenantId: string;
  ingredient: Ingredient;
  kind: MovementKind;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const parsed = parseQuantity(quantity);
  const newStock =
    parsed === null
      ? null
      : kind === "in"
        ? ingredient.stockQuantity + parsed
        : kind === "loss"
          ? ingredient.stockQuantity - parsed
          : parsed;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (parsed === null || (kind !== "adjustment" && parsed <= 0)) {
      return setError(
        kind === "adjustment"
          ? "Informe o saldo contado na prateleira (zero vale)."
          : "Informe uma quantidade maior que zero.",
      );
    }
    if (kind !== "in" && !reason.trim()) {
      return setError(
        kind === "loss"
          ? "Conte o motivo da perda (vencimento, quebra, preparo errado…)."
          : "Conte o motivo do ajuste (contagem de inventário, por exemplo).",
      );
    }
    if (kind === "loss" && parsed > ingredient.stockQuantity) {
      return setError(
        `A perda é maior que o saldo atual (${formatQuantity(ingredient.stockQuantity)} ${ingredient.unit}).`,
      );
    }
    if (kind === "adjustment" && parsed === ingredient.stockQuantity) {
      toast("info", "O saldo já é exatamente esse — nada para ajustar.");
      onSaved();
      return;
    }
    const displayCostCents = unitCost.trim()
      ? parsePriceToCents(unitCost)
      : undefined;
    if (unitCost.trim() && displayCostCents === null) {
      return setError("Custo da entrada inválido.");
    }
    // Sem custo informado, a entrada vale pelo custo médio atual.
    const costCents =
      displayCostCents !== undefined && displayCostCents !== null
        ? displayCostCents / costFactor(ingredient.unit)
        : ingredient.unitCostCents;
    setBusy(true);
    setError(null);
    try {
      await createStockMovement(tenantId, ingredient.id, {
        type: kind,
        quantity: parsed,
        reason: reason.trim() || undefined,
        unitCostCents: costCents,
        currentStock: ingredient.stockQuantity,
      });
      toast(
        "success",
        kind === "in"
          ? `Entrada registrada: ${ingredient.name} agora tem ${formatQuantity(newStock ?? 0)} ${ingredient.unit}.`
          : kind === "loss"
            ? `Perda registrada em ${ingredient.name}.`
            : `Saldo de ${ingredient.name} ajustado.`,
      );
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`${MOVEMENT_TITLES[kind]} · ${ingredient.name}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <p className="muted">
          Saldo atual:{" "}
          <strong>
            {formatQuantity(ingredient.stockQuantity)} {ingredient.unit}
          </strong>
          {newStock !== null && (
            <>
              {" "}→ novo saldo:{" "}
              <strong>
                {formatQuantity(newStock)} {ingredient.unit}
              </strong>
            </>
          )}
        </p>
        <label className="field">
          <span>
            {kind === "in"
              ? `Quantidade que chegou (${ingredient.unit})`
              : kind === "loss"
                ? `Quantidade perdida (${ingredient.unit})`
                : `Saldo contado na prateleira (${ingredient.unit})`}
          </span>
          <input
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            inputMode="decimal"
            autoFocus
            required
            placeholder={kind === "adjustment" ? "Ex.: 3,5" : "Ex.: 10"}
          />
          {kind === "adjustment" && (
            <small>
              O saldo passa a ser exatamente o valor contado (a API recebe
              a diferença).
            </small>
          )}
        </label>
        {kind === "in" && (
          <label className="field">
            <span>
              Custo desta compra por {costUnitLabel(ingredient.unit)} (R$,
              opcional)
            </span>
            <input
              value={unitCost}
              onChange={(e) => setUnitCost(e.target.value)}
              inputMode="decimal"
              placeholder={`Atual: ${formatUnitCost(ingredient)}`}
            />
            <small>Entra no custo médio ponderado do insumo. Vazio = custo atual.</small>
          </label>
        )}
        <label className="field">
          <span>
            Motivo {kind === "in" ? "(opcional)" : ""}
          </span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              kind === "in"
                ? "Ex.: compra do fornecedor X, nota 123"
                : kind === "loss"
                  ? "Ex.: venceu, caiu no chão, queimou no preparo…"
                  : "Ex.: contagem de inventário de domingo"
            }
            required={kind !== "in"}
          />
        </label>
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button
            type="submit"
            className={`button ${kind === "loss" ? "button-danger" : "button-primary"}`}
            disabled={busy}
          >
            {busy
              ? "Registrando…"
              : kind === "in"
                ? "Registrar entrada"
                : kind === "loss"
                  ? "Registrar perda"
                  : "Ajustar saldo"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---- Ficha técnica ----

interface RecipeLine {
  ingredientId: string;
  quantity: string;
}

function RecipesTab({
  tenantId,
  ingredients,
  writable,
}: {
  tenantId: string;
  ingredients: Ingredient[];
  writable: boolean;
}) {
  const toast = useToast();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [productId, setProductId] = useState("");
  const [lines, setLines] = useState<RecipeLine[] | null>(null);
  const [loadingRecipe, setLoadingRecipe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listProducts(tenantId)
      .then((loaded) => {
        if (cancelled) return;
        setProducts(loaded.filter((product) => product.active));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [tenantId]);

  const product = products?.find((item) => item.id === productId) ?? null;
  const ingredientById = useMemo(
    () => new Map(ingredients.map((ingredient) => [ingredient.id, ingredient])),
    [ingredients],
  );

  async function handleSelectProduct(nextId: string) {
    setProductId(nextId);
    setLines(null);
    setError(null);
    if (!nextId) return;
    setLoadingRecipe(true);
    try {
      const recipe = await getProductRecipe(tenantId, nextId);
      setLines(
        recipe.items.map((item) => ({
          ingredientId: item.ingredientId,
          quantity: formatQuantity(item.quantity),
        })),
      );
    } catch (err) {
      setError(errorMessage(err));
      setLines([]);
    } finally {
      setLoadingRecipe(false);
    }
  }

  const cmvCents = (lines ?? []).reduce((sum, line) => {
    const ingredient = ingredientById.get(line.ingredientId);
    const quantity = parseQuantity(line.quantity) ?? 0;
    return sum + Math.round(quantity * (ingredient?.unitCostCents ?? 0));
  }, 0);
  const marginPercent =
    product && product.priceCents > 0
      ? ((product.priceCents - cmvCents) / product.priceCents) * 100
      : null;

  async function handleSave() {
    if (!product || !lines) return;
    const items: { ingredientId: string; quantity: number }[] = [];
    for (const line of lines) {
      if (!line.ingredientId) {
        toast("error", "Escolha o insumo de cada linha da ficha.");
        return;
      }
      const quantity = parseQuantity(line.quantity);
      if (quantity === null || quantity <= 0) {
        toast("error", "Toda linha precisa de uma quantidade maior que zero.");
        return;
      }
      items.push({ ingredientId: line.ingredientId, quantity });
    }
    if (new Set(items.map((item) => item.ingredientId)).size !== items.length) {
      toast("error", "Um insumo aparece duas vezes — junte as quantidades numa linha só.");
      return;
    }
    setSaving(true);
    try {
      await updateProductRecipe(tenantId, product.id, items);
      toast(
        "success",
        items.length === 0
          ? `Ficha de “${product.name}” limpa.`
          : `Ficha de “${product.name}” salva. CMV: ${formatPrice(cmvCents)}.`,
      );
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (error && !products) {
    return <ErrorState message={error} />;
  }
  if (!products) return <Loading label="Carregando os produtos do catálogo…" />;

  return (
    <section className="card" aria-label="Ficha técnica por produto">
      <div className="card-head-row">
        <h2>
          <Icon name="catalog" size={20} /> Ficha técnica
        </h2>
      </div>
      <p className="muted">
        Quanto de cada insumo vai num produto. Com a ficha montada, o sistema
        baixa o estoque a cada venda e calcula o CMV real do prato.
      </p>

      {ingredients.length === 0 ? (
        <EmptyState
          icon="box"
          title="Cadastre insumos primeiro"
          message="A ficha técnica é feita de insumos — cadastre pelo menos um na aba Insumos e volte aqui."
        />
      ) : products.length === 0 ? (
        <EmptyState
          icon="catalog"
          title="Nenhum produto ativo no catálogo"
          message="Cadastre produtos no Catálogo para montar a ficha técnica deles."
        />
      ) : (
        <>
          <label className="field">
            <span>Produto</span>
            <select
              value={productId}
              onChange={(e) => void handleSelectProduct(e.target.value)}
              aria-label="Produto da ficha técnica"
            >
              <option value="">Escolha um produto…</option>
              {products.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} — {formatPrice(item.priceCents)}
                </option>
              ))}
            </select>
          </label>

          {loadingRecipe && <Loading label="Abrindo a ficha do produto…" />}
          {error && product && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          {product && lines !== null && !loadingRecipe && (
            <>
              {lines.length === 0 ? (
                <p className="muted">
                  “{product.name}” ainda não tem ficha técnica. Adicione os
                  insumos que vão nele:
                </p>
              ) : (
                <ul className="recipe-lines">
                  {lines.map((line, index) => {
                    const ingredient = ingredientById.get(line.ingredientId);
                    const quantity = parseQuantity(line.quantity) ?? 0;
                    const lineCost = Math.round(
                      quantity * (ingredient?.unitCostCents ?? 0),
                    );
                    return (
                      <li key={index} className="recipe-line">
                        <label className="field field-grow">
                          <span className="sr-only">Insumo</span>
                          <select
                            value={line.ingredientId}
                            disabled={!writable}
                            aria-label={`Insumo da linha ${index + 1}`}
                            onChange={(e) => {
                              const next = [...lines];
                              next[index] = { ...line, ingredientId: e.target.value };
                              setLines(next);
                            }}
                          >
                            <option value="">Escolha o insumo…</option>
                            {ingredients
                              .filter(
                                (item) => item.active || item.id === line.ingredientId,
                              )
                              .map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.name} ({formatUnitCost(item)})
                                </option>
                              ))}
                          </select>
                        </label>
                        <label className="field recipe-qty">
                          <span className="sr-only">
                            Quantidade{ingredient ? ` em ${ingredient.unit}` : ""}
                          </span>
                          <input
                            value={line.quantity}
                            disabled={!writable}
                            inputMode="decimal"
                            aria-label={`Quantidade${ingredient ? ` em ${ingredient.unit}` : ""}`}
                            placeholder="0,150"
                            onChange={(e) => {
                              const next = [...lines];
                              next[index] = { ...line, quantity: e.target.value };
                              setLines(next);
                            }}
                          />
                        </label>
                        <span className="recipe-line-unit">
                          {ingredient?.unit ?? ""}
                        </span>
                        <strong className="recipe-line-cost">
                          {formatPrice(lineCost)}
                        </strong>
                        {writable && (
                        <button
                          type="button"
                          className="icon-button stock-icon-action"
                          aria-label={`Remover linha ${index + 1} da ficha`}
                          onClick={() =>
                            setLines(lines.filter((_, i) => i !== index))
                          }
                        >
                          <Icon name="trash" size={17} />
                        </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {writable && (
              <div className="page-actions">
                <button
                  type="button"
                  className="button button-secondary button-small"
                  onClick={() =>
                    setLines([...lines, { ingredientId: "", quantity: "" }])
                  }
                >
                  <Icon name="plus" size={16} /> Adicionar insumo
                </button>
              </div>
              )}

              <dl className="totals-list recipe-totals">
                <div>
                  <dt>Preço de venda</dt>
                  <dd>{formatPrice(product.priceCents)}</dd>
                </div>
                <div>
                  <dt>CMV do produto</dt>
                  <dd>
                    {formatPrice(cmvCents)}
                    {product.priceCents > 0 &&
                      ` (${formatPercent((cmvCents / product.priceCents) * 100)} do preço)`}
                  </dd>
                </div>
                <div className="totals-strong">
                  <dt>Margem bruta</dt>
                  <dd>
                    {formatPrice(product.priceCents - cmvCents)}
                    {marginPercent !== null &&
                      ` (${formatPercent(marginPercent)})`}
                  </dd>
                </div>
              </dl>
              {marginPercent !== null && marginPercent < 0 && (
                <div className="alert alert-error" role="alert">
                  <Icon name="alert" size={16} />
                  <span>
                    Atenção: o custo dos insumos passa do preço de venda.
                    Reveja a ficha, o custo dos insumos ou o preço no Catálogo.
                  </span>
                </div>
              )}

              {writable && (
              <div className="page-actions">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={saving}
                  onClick={() => void handleSave()}
                >
                  <Icon name="check" size={17} />
                  {saving ? "Salvando…" : "Salvar ficha técnica"}
                </button>
              </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

// ---- Movimentações ----

function MovementsTab({
  movements,
  cmv,
  cmvError,
  onRetryCmv,
}: {
  movements: StockMovement[] | null;
  cmv: StockCmv | null;
  cmvError: string | null;
  onRetryCmv: () => void;
}) {
  if (!movements) return <SkeletonList rows={4} label="Carregando movimentações…" />;

  return (
    <div className="dashboard-columns">
      <section className="card" aria-label="Movimentações recentes">
        <h2>
          <Icon name="refresh" size={19} /> Movimentações recentes
        </h2>
        {movements.length === 0 ? (
          <EmptyState
            icon="box"
            title="Nenhuma movimentação ainda"
            message="Entradas, ajustes, perdas e baixas por venda aparecem aqui, do mais recente para o mais antigo."
          />
        ) : (
          <ul className="item-list">
            {movements.slice(0, 60).map((movement) => {
              const sign =
                movement.type === "in"
                  ? "+"
                  : movement.type === "adjustment"
                    ? movement.quantity < 0
                      ? "−"
                      : "+"
                    : "−";
              return (
                <li key={movement.id} className="item-row">
                  <span
                    className={`movement-icon movement-icon-${movement.type}`}
                    aria-hidden="true"
                  >
                    <Icon
                      name={
                        movement.type === "in"
                          ? "arrow-down"
                          : movement.type === "adjustment"
                            ? "sliders"
                            : movement.type === "loss"
                              ? "alert"
                              : "arrow-up"
                      }
                      size={17}
                    />
                  </span>
                  <div className="item-main">
                    <strong>
                      {movement.ingredientName ?? "Insumo"} ·{" "}
                      {STOCK_MOVEMENT_LABELS[movement.type]}
                    </strong>
                    <span className="item-meta">
                      {formatDateTime(movement.createdAt)}
                      {movement.reason ? ` · ${movement.reason}` : ""}
                      {movement.totalCostCents !== null &&
                      movement.totalCostCents > 0
                        ? ` · ${formatPrice(movement.totalCostCents)}`
                        : ""}
                    </span>
                  </div>
                  <strong
                    className={`movement-qty movement-qty-${movement.type}`}
                  >
                    {sign}
                    {formatQuantity(Math.abs(movement.quantity))}
                    {movement.unit ? ` ${movement.unit}` : ""}
                  </strong>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card" aria-label="CMV por insumo">
        <h2>
          <Icon name="trend" size={19} /> CMV por insumo
        </h2>
        {cmvError ? (
          <ErrorState
            message={`Não deu para carregar o CMV: ${cmvError}`}
            onRetry={onRetryCmv}
          />
        ) : !cmv || cmv.byIngredient.length === 0 ? (
          <p className="muted">
            Sem baixas de estoque no período escolhido. Monte as fichas
            técnicas e venda: o custo de cada insumo aparece aqui.
          </p>
        ) : (
          <ul className="rank-list">
            {[...cmv.byIngredient]
              .sort((a, b) => b.cmvCents - a.cmvCents)
              .slice(0, 10)
              .map((row, index) => (
                <li key={row.ingredientId ?? `${row.name}-${index}`} className="rank-row">
                  <span className="rank-position">{index + 1}</span>
                  <div className="rank-main">
                    <div className="rank-head">
                      <strong>{row.name}</strong>
                      <span>{formatPrice(row.cmvCents)}</span>
                    </div>
                    <span className="item-meta">
                      {formatQuantity(row.quantity)}
                      {row.unit ? ` ${row.unit}` : ""} baixados
                      {row.lossCents > 0 &&
                        ` · perdas ${formatPrice(row.lossCents)}`}
                    </span>
                  </div>
                </li>
              ))}
          </ul>
        )}
      </section>
    </div>
  );
}
