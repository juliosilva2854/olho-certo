// Gestão de adicionais/opções/combos (0016) dentro do Catálogo:
// grupos de modificadores (produto e/ou categoria), opções com
// preço, ficha técnica da opção e editor de componentes/slots do
// combo. Escrita só owner/manager (o servidor também barra).

import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../api";
import {
  ConfirmDialog, EmptyState, ErrorState, Loading, Modal, useToast,
} from "../components";
import { Icon } from "../icons";
import { centsToInput, formatPrice, parsePriceToCents } from "../lib";
import {
  createModifierGroup, createModifierOption, deleteModifierGroup,
  deleteModifierOption, getComboDefinition, getOptionRecipe,
  listIngredients, listModifierGroups, putComboDefinition,
  putOptionRecipe, updateModifierGroup, updateModifierOption,
} from "../resources";
import type {
  Category, ComboDefinitionView, Ingredient, ModifierGroup, Product,
} from "../types";

interface GroupDraft {
  id: string | null;
  name: string;
  required: boolean;
  minSelect: string;
  maxSelect: string;
  sortOrder: string;
  active: boolean;
  productIds: string[];
  categoryIds: string[];
}

const emptyGroupDraft = (): GroupDraft => ({
  id: null, name: "", required: false, minSelect: "0", maxSelect: "",
  sortOrder: "0", active: true, productIds: [], categoryIds: [],
});

interface OptionDraft {
  groupId: string;
  id: string | null;
  name: string;
  price: string;
  sortOrder: string;
  active: boolean;
}

export function ModifierGroupsPanel({
  tenantId,
  writable,
  products,
  categories,
  onChanged,
}: {
  tenantId: string;
  writable: boolean;
  products: Product[];
  categories: Category[];
  onChanged: () => void;
}) {
  const toast = useToast();
  const [groups, setGroups] = useState<ModifierGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState<GroupDraft | null>(null);
  const [optionDraft, setOptionDraft] = useState<OptionDraft | null>(null);
  const [deletingGroup, setDeletingGroup] =
    useState<ModifierGroup | null>(null);
  const [recipeOption, setRecipeOption] =
    useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setGroups(await listModifierGroups(tenantId));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);

  useEffect(() => { void load(); }, [load]);

  async function run(key: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(key);
    try {
      await action();
      await load();
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function saveGroup() {
    if (!groupDraft) return;
    const name = groupDraft.name.trim();
    const minSelect = Number(groupDraft.minSelect);
    const maxSelect = groupDraft.maxSelect.trim() === ""
      ? null : Number(groupDraft.maxSelect);
    if (!name) { toast("error", "Dê um nome ao grupo."); return; }
    if (!Number.isInteger(minSelect) || minSelect < 0 ||
        (maxSelect !== null &&
          (!Number.isInteger(maxSelect) || maxSelect < minSelect))) {
      toast("error", "Confira mínimo e máximo de escolha.");
      return;
    }
    if (groupDraft.required && minSelect < 1) {
      toast("error", "Grupo obrigatório precisa de mínimo pelo menos 1.");
      return;
    }
    const input = {
      name,
      required: groupDraft.required,
      minSelect,
      maxSelect,
      sortOrder: Number(groupDraft.sortOrder) || 0,
      active: groupDraft.active,
      productIds: groupDraft.productIds,
      categoryIds: groupDraft.categoryIds,
    };
    void run("group", async () => {
      if (groupDraft.id)
        await updateModifierGroup(tenantId, groupDraft.id, input);
      else await createModifierGroup(tenantId, input);
      toast("success", "Grupo de adicionais salvo.");
      setGroupDraft(null);
    });
  }

  function saveOption() {
    if (!optionDraft) return;
    const name = optionDraft.name.trim();
    const priceCents = parsePriceToCents(optionDraft.price) ?? 0;
    if (!name) { toast("error", "Dê um nome à opção."); return; }
    const input = {
      name, priceCents,
      sortOrder: Number(optionDraft.sortOrder) || 0,
      active: optionDraft.active,
    };
    void run("option", async () => {
      if (optionDraft.id)
        await updateModifierOption(tenantId, optionDraft.id, input);
      else
        await createModifierOption(tenantId, optionDraft.groupId, input);
      toast("success", "Opção salva.");
      setOptionDraft(null);
    });
  }

  const toggleId = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  if (error && !groups)
    return <ErrorState message={error} onRetry={() => void load()} />;
  if (!groups) return <Loading label="Carregando adicionais…" />;

  return (
    <div className="catalog-options">
      <div className="order-actions-row">
        <p className="muted" style={{ margin: 0 }}>
          Grupos de adicionais valem para os produtos e/ou categorias
          marcados. Obrigatório/min/máx são validados no servidor em
          todo lançamento (PDV, QR, delivery e offline).
        </p>
        {writable && (
          <button
            type="button" className="button button-primary"
            onClick={() => setGroupDraft(emptyGroupDraft())}
          >
            <Icon name="plus" size={17} /> Novo grupo
          </button>
        )}
      </div>

      {groups.length === 0 && (
        <EmptyState
          title="Nenhum grupo de adicionais"
          message="Crie um grupo (ex.: “Adicionais do burger” ou “Ponto da carne”) e marque os produtos ou categorias que o usam."
        />
      )}

      <ul className="item-list">
        {groups.map((group) => (
          <li key={group.id} className="item-row">
            <span className="item-main">
              <strong>
                {group.name}
                {!group.active && " (inativo)"}
              </strong>
              <span className="item-meta">
                {group.required ? "Obrigatório" : "Opcional"} · mín.{" "}
                {group.minSelect} · máx.{" "}
                {group.maxSelect ?? "sem limite"} ·{" "}
                {group.productIds.length} produto(s),{" "}
                {group.categoryIds.length} categoria(s)
              </span>
              <span className="catalog-group-options">
                {group.options.length === 0 && (
                  <span className="muted">Sem opções ainda.</span>
                )}
                {group.options.map((option) => (
                  <span key={option.id} className="item-meta">
                    {option.name}
                    {option.priceCents > 0
                      ? ` · + ${formatPrice(option.priceCents)}`
                      : " · sem custo"}
                    {!option.active && " · inativa"}
                    {writable && (
                      <>
                        {" "}
                        <button
                          type="button" className="chip chip-small"
                          onClick={() => setOptionDraft({
                            groupId: group.id, id: option.id,
                            name: option.name,
                            price: centsToInput(option.priceCents),
                            sortOrder: String(option.sortOrder),
                            active: option.active,
                          })}
                        >
                          Editar
                        </button>{" "}
                        <button
                          type="button" className="chip chip-small"
                          onClick={() => setRecipeOption({
                            id: option.id, name: option.name,
                          })}
                        >
                          Ficha
                        </button>{" "}
                        <button
                          type="button"
                          className="chip chip-small chip-action-danger"
                          disabled={busy !== null}
                          onClick={() => void run(
                            `del-opt-${option.id}`, async () => {
                              await deleteModifierOption(
                                tenantId, option.id);
                              toast("success", "Opção excluída.");
                            })}
                        >
                          Excluir
                        </button>
                      </>
                    )}
                  </span>
                ))}
              </span>
            </span>
            {writable && (
              <span className="item-actions">
                <button
                  type="button" className="button button-secondary"
                  onClick={() => setOptionDraft({
                    groupId: group.id, id: null, name: "", price: "0,00",
                    sortOrder: "0", active: true,
                  })}
                >
                  <Icon name="plus" size={16} /> Opção
                </button>
                <button
                  type="button" className="button button-secondary"
                  onClick={() => setGroupDraft({
                    id: group.id, name: group.name,
                    required: group.required,
                    minSelect: String(group.minSelect),
                    maxSelect: group.maxSelect === null
                      ? "" : String(group.maxSelect),
                    sortOrder: String(group.sortOrder),
                    active: group.active,
                    productIds: group.productIds,
                    categoryIds: group.categoryIds,
                  })}
                >
                  Editar grupo
                </button>
                <button
                  type="button" className="button button-ghost"
                  onClick={() => setDeletingGroup(group)}
                >
                  Excluir
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>

      {groupDraft && (
        <Modal
          title={groupDraft.id ? "Editar grupo" : "Novo grupo de adicionais"}
          onClose={() => setGroupDraft(null)}
          wide
        >
          <form
            className="form-grid"
            onSubmit={(e) => { e.preventDefault(); saveGroup(); }}
          >
            <label className="field">
              <span>Nome do grupo</span>
              <input
                value={groupDraft.name}
                onChange={(e) => setGroupDraft({
                  ...groupDraft, name: e.target.value })}
                placeholder="Ex.: Adicionais, Ponto da carne, Borda"
                maxLength={120} required
              />
            </label>
            <div className="form-row">
              <label className="field checkbox-field">
                <input
                  type="checkbox" checked={groupDraft.required}
                  onChange={(e) => setGroupDraft({
                    ...groupDraft,
                    required: e.target.checked,
                    minSelect: e.target.checked &&
                      Number(groupDraft.minSelect) < 1
                      ? "1" : groupDraft.minSelect,
                  })}
                />
                <span>Escolha obrigatória</span>
              </label>
              <label className="field checkbox-field">
                <input
                  type="checkbox" checked={groupDraft.active}
                  onChange={(e) => setGroupDraft({
                    ...groupDraft, active: e.target.checked })}
                />
                <span>Grupo ativo</span>
              </label>
            </div>
            <div className="form-row">
              <label className="field">
                <span>Mínimo de escolhas</span>
                <input
                  type="number" min={0} max={99}
                  value={groupDraft.minSelect}
                  onChange={(e) => setGroupDraft({
                    ...groupDraft, minSelect: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Máximo (vazio = sem limite)</span>
                <input
                  type="number" min={1} max={99}
                  value={groupDraft.maxSelect}
                  onChange={(e) => setGroupDraft({
                    ...groupDraft, maxSelect: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Ordem</span>
                <input
                  type="number"
                  value={groupDraft.sortOrder}
                  onChange={(e) => setGroupDraft({
                    ...groupDraft, sortOrder: e.target.value })}
                />
              </label>
            </div>
            <fieldset className="item-options-group">
              <legend>Vale para as categorias</legend>
              <div className="area-chips">
                {categories.map((category) => (
                  <button
                    key={category.id} type="button"
                    className={`chip chip-small${groupDraft.categoryIds.includes(category.id) ? " chip-active" : ""}`}
                    aria-pressed={
                      groupDraft.categoryIds.includes(category.id)}
                    onClick={() => setGroupDraft({
                      ...groupDraft,
                      categoryIds: toggleId(
                        groupDraft.categoryIds, category.id),
                    })}
                  >
                    {category.name}
                  </button>
                ))}
                {categories.length === 0 &&
                  <span className="muted">Nenhuma categoria.</span>}
              </div>
            </fieldset>
            <fieldset className="item-options-group">
              <legend>Vale para os produtos</legend>
              <div className="area-chips">
                {products.map((product) => (
                  <button
                    key={product.id} type="button"
                    className={`chip chip-small${groupDraft.productIds.includes(product.id) ? " chip-active" : ""}`}
                    aria-pressed={
                      groupDraft.productIds.includes(product.id)}
                    onClick={() => setGroupDraft({
                      ...groupDraft,
                      productIds: toggleId(
                        groupDraft.productIds, product.id),
                    })}
                  >
                    {product.name}
                  </button>
                ))}
                {products.length === 0 &&
                  <span className="muted">Nenhum produto.</span>}
              </div>
            </fieldset>
            <div className="order-actions-row">
              <button
                type="button" className="button button-ghost"
                onClick={() => setGroupDraft(null)}
              >
                Cancelar
              </button>
              <button
                type="submit" className="button button-primary"
                disabled={busy !== null}
              >
                {busy === "group" ? "Salvando…" : "Salvar grupo"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {optionDraft && (
        <Modal
          title={optionDraft.id ? "Editar opção" : "Nova opção"}
          onClose={() => setOptionDraft(null)}
        >
          <form
            className="form-grid"
            onSubmit={(e) => { e.preventDefault(); saveOption(); }}
          >
            <label className="field">
              <span>Nome da opção</span>
              <input
                value={optionDraft.name}
                onChange={(e) => setOptionDraft({
                  ...optionDraft, name: e.target.value })}
                placeholder="Ex.: Bacon, Queijo extra, Sem cebola"
                maxLength={120} required
              />
            </label>
            <div className="form-row">
              <label className="field">
                <span>Preço adicional (R$)</span>
                <input
                  inputMode="decimal" value={optionDraft.price}
                  onChange={(e) => setOptionDraft({
                    ...optionDraft, price: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Ordem</span>
                <input
                  type="number" value={optionDraft.sortOrder}
                  onChange={(e) => setOptionDraft({
                    ...optionDraft, sortOrder: e.target.value })}
                />
              </label>
              <label className="field checkbox-field">
                <input
                  type="checkbox" checked={optionDraft.active}
                  onChange={(e) => setOptionDraft({
                    ...optionDraft, active: e.target.checked })}
                />
                <span>Ativa</span>
              </label>
            </div>
            <div className="order-actions-row">
              <button
                type="button" className="button button-ghost"
                onClick={() => setOptionDraft(null)}
              >
                Cancelar
              </button>
              <button
                type="submit" className="button button-primary"
                disabled={busy !== null}
              >
                {busy === "option" ? "Salvando…" : "Salvar opção"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deletingGroup && (
        <ConfirmDialog
          title="Excluir grupo"
          message={`Excluir o grupo “${deletingGroup.name}” e suas opções? Itens já lançados mantêm o snapshot.`}
          busy={busy !== null}
          onClose={() => setDeletingGroup(null)}
          onConfirm={() => void run("del-group", async () => {
            await deleteModifierGroup(tenantId, deletingGroup.id);
            toast("success", "Grupo excluído.");
            setDeletingGroup(null);
          })}
        />
      )}

      {recipeOption && (
        <OptionRecipeModal
          tenantId={tenantId}
          optionId={recipeOption.id}
          optionName={recipeOption.name}
          onClose={() => setRecipeOption(null)}
        />
      )}
    </div>
  );
}

/** Ficha técnica da opção: insumos baixados ao fechar a comanda. */
function OptionRecipeModal({
  tenantId, optionId, optionName, onClose,
}: {
  tenantId: string;
  optionId: string;
  optionName: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [quantities, setQuantities] =
    useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const [all, recipe] = await Promise.all([
          listIngredients(tenantId),
          getOptionRecipe(tenantId, optionId),
        ]);
        setIngredients(all);
        setQuantities(Object.fromEntries(
          recipe.map((item) => [item.ingredientId, String(item.quantity)])));
      } catch (err) {
        toast("error", errorMessage(err));
      } finally {
        setLoaded(true);
      }
    })();
  }, [tenantId, optionId, toast]);

  async function save() {
    setBusy(true);
    try {
      const items = Object.entries(quantities)
        .map(([ingredientId, raw]) => ({
          ingredientId, quantity: Number(raw.replace(",", ".")),
        }))
        .filter((item) => item.quantity > 0);
      await putOptionRecipe(tenantId, optionId, items);
      toast("success", "Ficha da opção salva.");
      onClose();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Ficha técnica — ${optionName}`} onClose={onClose} wide>
      <p className="muted">
        Insumos baixados do estoque quando a comanda fecha, por unidade
        da opção escolhida. Deixe vazio/zero para não baixar.
      </p>
      {!loaded && <Loading label="Carregando insumos…" />}
      {loaded && ingredients.length === 0 && (
        <EmptyState
          title="Nenhum insumo cadastrado"
          message="Cadastre insumos na tela de Estoque para montar a ficha."
        />
      )}
      {loaded && ingredients.length > 0 && (
        <>
          <ul className="item-list">
            {ingredients.map((ingredient) => (
              <li key={ingredient.id} className="item-row">
                <span className="item-main">
                  <strong>{ingredient.name}</strong>
                  <span className="item-meta">
                    saldo {ingredient.stockQuantity} {ingredient.unit}
                  </span>
                </span>
                <label className="field">
                  <span>Qtd. ({ingredient.unit})</span>
                  <input
                    inputMode="decimal"
                    value={quantities[ingredient.id] ?? ""}
                    onChange={(e) => setQuantities({
                      ...quantities, [ingredient.id]: e.target.value })}
                    placeholder="0"
                  />
                </label>
              </li>
            ))}
          </ul>
          <div className="order-actions-row">
            <button
              type="button" className="button button-ghost"
              onClick={onClose}
            >
              Cancelar
            </button>
            <button
              type="button" className="button button-primary"
              disabled={busy} onClick={() => void save()}
            >
              {busy ? "Salvando…" : "Salvar ficha"}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

interface ComboComponentDraft {
  componentProductId: string;
  quantity: string;
}
interface ComboSlotOptionDraft {
  componentProductId: string;
  quantity: string;
  extraPrice: string;
}
interface ComboSlotDraft {
  name: string;
  required: boolean;
  minSelect: string;
  maxSelect: string;
  options: ComboSlotOptionDraft[];
}

/** Editor de componentes fixos e slots de escolha do combo. */
export function ComboFormModal({
  tenantId, product, products, onClose, onChanged,
}: {
  tenantId: string;
  product: Product;
  products: Product[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [components, setComponents] =
    useState<ComboComponentDraft[]>([]);
  const [slots, setSlots] = useState<ComboSlotDraft[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const candidates = products.filter((p) => p.id !== product.id);

  useEffect(() => {
    void (async () => {
      try {
        const definition: ComboDefinitionView =
          await getComboDefinition(tenantId, product.id);
        setComponents(definition.components.map((comp) => ({
          componentProductId: comp.componentProductId,
          quantity: String(comp.quantity),
        })));
        setSlots(definition.slots.map((slot) => ({
          name: slot.name, required: slot.required,
          minSelect: String(slot.minSelect),
          maxSelect: slot.maxSelect === null
            ? "" : String(slot.maxSelect),
          options: slot.options.map((option) => ({
            componentProductId: option.componentProductId,
            quantity: String(option.quantity),
            extraPrice: centsToInput(option.extraPriceCents),
          })),
        })));
      } catch (err) {
        toast("error", errorMessage(err));
      } finally {
        setLoaded(true);
      }
    })();
  }, [tenantId, product.id, toast]);

  async function save() {
    setBusy(true);
    try {
      await putComboDefinition(tenantId, product.id, {
        components: components
          .filter((comp) => comp.componentProductId)
          .map((comp) => ({
            componentProductId: comp.componentProductId,
            quantity: Math.max(1, Number(comp.quantity) || 1),
          })),
        slots: slots.map((slot, index) => ({
          name: slot.name.trim() || `Escolha ${index + 1}`,
          required: slot.required,
          minSelect: Math.max(0, Number(slot.minSelect) || 0),
          maxSelect: slot.maxSelect.trim() === ""
            ? null : Math.max(1, Number(slot.maxSelect) || 1),
          sortOrder: index,
          options: slot.options
            .filter((option) => option.componentProductId)
            .map((option) => ({
              componentProductId: option.componentProductId,
              quantity: Math.max(1, Number(option.quantity) || 1),
              extraPriceCents:
                parsePriceToCents(option.extraPrice) ?? 0,
            })),
        })),
      });
      toast("success", "Combo salvo.");
      onChanged();
      onClose();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const productSelect = (
    value: string, onChange: (value: string) => void, label: string,
  ) => (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Selecione…</option>
        {candidates.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>
            {candidate.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <Modal title={`Combo — ${product.name}`} onClose={onClose} wide>
      <p className="muted">
        Preço fechado do combo: {formatPrice(product.priceCents)}.
        Componentes fixos sempre vão; slots são as escolhas do cliente
        (ex.: “Escolha a bebida”), com extra opcional por opção. O
        estoque baixa a ficha de cada componente.
      </p>
      {!loaded && <Loading label="Carregando combo…" />}
      {loaded && (
        <div className="form-grid">
          <fieldset className="item-options-group">
            <legend>Componentes fixos</legend>
            {components.map((comp, index) => (
              <div key={index} className="form-row">
                {productSelect(comp.componentProductId, (value) =>
                  setComponents(components.map((c, i) =>
                    i === index ? { ...c, componentProductId: value } : c)),
                  "Produto")}
                <label className="field">
                  <span>Qtd.</span>
                  <input
                    type="number" min={1} max={99} value={comp.quantity}
                    onChange={(e) => setComponents(components.map(
                      (c, i) => i === index
                        ? { ...c, quantity: e.target.value } : c))}
                  />
                </label>
                <button
                  type="button" className="button button-ghost"
                  onClick={() => setComponents(
                    components.filter((_, i) => i !== index))}
                >
                  Remover
                </button>
              </div>
            ))}
            <button
              type="button" className="button button-secondary"
              onClick={() => setComponents([...components, {
                componentProductId: "", quantity: "1",
              }])}
            >
              <Icon name="plus" size={16} /> Componente fixo
            </button>
          </fieldset>

          {slots.map((slot, slotIndex) => (
            <fieldset key={slotIndex} className="item-options-group">
              <legend>Escolha {slotIndex + 1}</legend>
              <div className="form-row">
                <label className="field">
                  <span>Nome da escolha</span>
                  <input
                    value={slot.name} maxLength={120}
                    placeholder="Ex.: Escolha a bebida"
                    onChange={(e) => setSlots(slots.map((s, i) =>
                      i === slotIndex ? { ...s, name: e.target.value } : s))}
                  />
                </label>
                <label className="field checkbox-field">
                  <input
                    type="checkbox" checked={slot.required}
                    onChange={(e) => setSlots(slots.map((s, i) =>
                      i === slotIndex
                        ? { ...s, required: e.target.checked,
                            minSelect: e.target.checked &&
                              Number(s.minSelect) < 1
                              ? "1" : s.minSelect }
                        : s))}
                  />
                  <span>Obrigatória</span>
                </label>
                <label className="field">
                  <span>Mín.</span>
                  <input
                    type="number" min={0} max={99} value={slot.minSelect}
                    onChange={(e) => setSlots(slots.map((s, i) =>
                      i === slotIndex
                        ? { ...s, minSelect: e.target.value } : s))}
                  />
                </label>
                <label className="field">
                  <span>Máx. (vazio = sem limite)</span>
                  <input
                    type="number" min={1} max={99} value={slot.maxSelect}
                    onChange={(e) => setSlots(slots.map((s, i) =>
                      i === slotIndex
                        ? { ...s, maxSelect: e.target.value } : s))}
                  />
                </label>
                <button
                  type="button" className="button button-ghost"
                  onClick={() => setSlots(
                    slots.filter((_, i) => i !== slotIndex))}
                >
                  Remover escolha
                </button>
              </div>
              {slot.options.map((option, optionIndex) => (
                <div key={optionIndex} className="form-row">
                  {productSelect(option.componentProductId, (value) =>
                    setSlots(slots.map((s, i) => i === slotIndex
                      ? { ...s, options: s.options.map((o, j) =>
                          j === optionIndex
                            ? { ...o, componentProductId: value } : o) }
                      : s)), "Opção")}
                  <label className="field">
                    <span>Qtd.</span>
                    <input
                      type="number" min={1} max={99}
                      value={option.quantity}
                      onChange={(e) => setSlots(slots.map((s, i) =>
                        i === slotIndex
                          ? { ...s, options: s.options.map((o, j) =>
                              j === optionIndex
                                ? { ...o, quantity: e.target.value }
                                : o) }
                          : s))}
                    />
                  </label>
                  <label className="field">
                    <span>Extra (R$)</span>
                    <input
                      inputMode="decimal" value={option.extraPrice}
                      onChange={(e) => setSlots(slots.map((s, i) =>
                        i === slotIndex
                          ? { ...s, options: s.options.map((o, j) =>
                              j === optionIndex
                                ? { ...o, extraPrice: e.target.value }
                                : o) }
                          : s))}
                    />
                  </label>
                  <button
                    type="button" className="button button-ghost"
                    onClick={() => setSlots(slots.map((s, i) =>
                      i === slotIndex
                        ? { ...s, options: s.options.filter(
                            (_, j) => j !== optionIndex) }
                        : s))}
                  >
                    Remover
                  </button>
                </div>
              ))}
              <button
                type="button" className="button button-secondary"
                onClick={() => setSlots(slots.map((s, i) =>
                  i === slotIndex
                    ? { ...s, options: [...s.options, {
                        componentProductId: "", quantity: "1",
                        extraPrice: "0,00",
                      }] }
                    : s))}
              >
                <Icon name="plus" size={16} /> Opção da escolha
              </button>
            </fieldset>
          ))}
          <button
            type="button" className="button button-secondary"
            onClick={() => setSlots([...slots, {
              name: "", required: true, minSelect: "1", maxSelect: "1",
              options: [],
            }])}
          >
            <Icon name="plus" size={16} /> Nova escolha (slot)
          </button>
          <div className="order-actions-row">
            <button
              type="button" className="button button-ghost"
              onClick={onClose}
            >
              Cancelar
            </button>
            <button
              type="button" className="button button-primary"
              disabled={busy} onClick={() => void save()}
            >
              {busy ? "Salvando…" : "Salvar combo"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
