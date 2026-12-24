import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Modal,
  SkeletonList,
  ReadOnlyNotice,
  useToast,
} from "../components";
import { Icon } from "../icons";
import {
  centsToInput, formatPrice, parsePriceToCents, safeImageUrl,
} from "../lib";
import {
  createCategory,
  createProduct,
  deleteCategory,
  deleteProduct,
  listCategories,
  listProducts,
  updateCategory,
  updateProduct,
} from "../resources";
import {
  PIZZA_PRICING_LABELS,
  PRODUCT_KIND_LABELS,
  STATION_LABELS,
  canWrite,
  type Category,
  type PizzaPricingMode,
  type Product,
  type ProductKind,
  type Station,
} from "../types";
import { ComboFormModal, ModifierGroupsPanel } from "./CatalogOptions";

type Tab = "categories" | "products" | "options";

export function CatalogPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const writable = canWrite(activeTenant?.role);
  const tenantId = activeTenant?.id;

  const [tab, setTab] = useState<Tab>("products");
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [stationFilter, setStationFilter] = useState<string>("all");

  const [categoryForm, setCategoryForm] = useState<Category | "new" | null>(null);
  const [productForm, setProductForm] = useState<Product | "new" | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<Category | null>(null);
  const [deletingProduct, setDeletingProduct] = useState<Product | null>(null);
  const [comboProduct, setComboProduct] = useState<Product | null>(null);
  // Ativar/desativar em andamento: sem trava, clique duplo manda dois
  // PATCHes e o segundo desfaz o primeiro.
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!tenantId) return;
    setError(null);
    try {
      const [cats, prods] = await Promise.all([
        listCategories(tenantId),
        listProducts(tenantId),
      ]);
      setCategories(cats);
      setProducts(prods);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);

  useEffect(() => {
    setCategories(null);
    setProducts(null);
    void load();
  }, [load]);

  const categoryName = useCallback(
    (id: string) => categories?.find((c) => c.id === id)?.name ?? "—",
    [categories],
  );

  const visibleProducts = useMemo(() => {
    if (!products) return [];
    const term = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== "all" && p.categoryId !== categoryFilter) return false;
      if (stationFilter !== "all" && p.station !== stationFilter) return false;
      if (term && !`${p.name} ${p.description ?? ""}`.toLowerCase().includes(term)) {
        return false;
      }
      return true;
    });
  }, [products, search, categoryFilter, stationFilter]);

  async function toggleCategory(category: Category) {
    if (!tenantId || togglingId) return;
    setTogglingId(category.id);
    try {
      const updated = await updateCategory(tenantId, category.id, {
        active: !category.active,
      });
      setCategories((cur) =>
        cur?.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)) ?? cur,
      );
      toast("success", updated.active ? "Categoria ativada." : "Categoria desativada.");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setTogglingId(null);
    }
  }

  async function toggleProduct(product: Product) {
    if (!tenantId || togglingId) return;
    setTogglingId(product.id);
    try {
      const updated = await updateProduct(tenantId, product.id, {
        active: !product.active,
      });
      setProducts((cur) =>
        cur?.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)) ?? cur,
      );
      toast("success", updated.active ? "Produto ativado." : "Produto desativado.");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setTogglingId(null);
    }
  }

  if (!activeTenant || !tenantId) return null;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Catálogo</h1>
          <p className="page-subtitle">Categorias e produtos de {activeTenant.name}</p>
        </div>
        {writable && (
          <div className="page-actions">
            {tab === "categories" ? (
              <button
                type="button"
                className="button button-primary"
                onClick={() => setCategoryForm("new")}
              >
                <Icon name="plus" size={17} /> Nova categoria
              </button>
            ) : (
              <button
                type="button"
                className="button button-primary"
                onClick={() => setProductForm("new")}
                disabled={!categories || categories.length === 0}
                title={
                  categories && categories.length === 0
                    ? "Crie uma categoria antes do primeiro produto"
                    : undefined
                }
              >
                <Icon name="plus" size={17} /> Novo produto
              </button>
            )}
          </div>
        )}
      </header>

      {!writable && <ReadOnlyNotice />}

      <div className="tabs" role="tablist" aria-label="Catálogo">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "products"}
          className={tab === "products" ? "tab active" : "tab"}
          onClick={() => setTab("products")}
        >
          Produtos{products ? ` (${products.length})` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "categories"}
          className={tab === "categories" ? "tab active" : "tab"}
          onClick={() => setTab("categories")}
        >
          Categorias{categories ? ` (${categories.length})` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "options"}
          className={tab === "options" ? "tab active" : "tab"}
          onClick={() => setTab("options")}
        >
          Adicionais e combos
        </button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !categories || !products ? (
        <SkeletonList rows={5} label="Carregando o catálogo…" />
      ) : tab === "options" ? (
        <ModifierGroupsPanel
          tenantId={tenantId}
          writable={writable}
          products={products}
          categories={categories}
          onChanged={() => void load()}
        />
      ) : tab === "categories" ? (
        categories.length === 0 ? (
          <EmptyState
            icon="catalog"
            title="Nenhuma categoria ainda"
            message="Categorias organizam o cardápio: Lanches, Bebidas, Sobremesas…"
            action={
              writable ? (
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => setCategoryForm("new")}
                >
                  Criar a primeira categoria
                </button>
              ) : undefined
            }
          />
        ) : (
          <ul className="item-list">
            {categories.map((category) => (
              <li key={category.id} className={`item-row${category.active ? "" : " item-inactive"}`}>
                <div className="item-main">
                  <strong>{category.name}</strong>
                  <span className="item-meta">
                    {category.productCount}{" "}
                    {category.productCount === 1 ? "produto" : "produtos"} · ordem{" "}
                    {category.sortOrder}
                    {category.ncm ? ` · NCM ${category.ncm}` : ""}
                  </span>
                </div>
                <span className={`badge ${category.active ? "badge-on" : "badge-off"}`}>
                  {category.active ? "Ativa" : "Inativa"}
                </span>
                {writable && (
                  <div className="item-actions">
                    <button type="button" className="button button-small button-ghost" onClick={() => setCategoryForm(category)}>
                      <Icon name="edit" size={15} /> Editar
                    </button>
                    <button type="button" className="button button-small button-ghost" disabled={togglingId === category.id} onClick={() => void toggleCategory(category)}>
                      {togglingId === category.id ? "Salvando…" : category.active ? "Desativar" : "Ativar"}
                    </button>
                    <button type="button" className="button button-small button-ghost button-text-danger" onClick={() => setDeletingCategory(category)}>
                      <Icon name="trash" size={15} /> Excluir
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )
      ) : (
        <>
          <div className="filters">
            <label className="field field-grow">
              <span className="sr-only">Buscar produto</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar produto…"
              />
            </label>
            <label className="field">
              <span className="sr-only">Categoria</span>
              <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="all">Todas as categorias</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="sr-only">Praça</span>
              <select value={stationFilter} onChange={(e) => setStationFilter(e.target.value)}>
                <option value="all">Todas as praças</option>
                {(Object.keys(STATION_LABELS) as Station[]).map((station) => (
                  <option key={station} value={station}>
                    {STATION_LABELS[station]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {products.length === 0 ? (
            <EmptyState
              icon="catalog"
              title="Nenhum produto ainda"
              message={
                categories.length === 0
                  ? "Comece criando uma categoria; depois cadastre os produtos dela."
                  : "Cadastre o primeiro produto do cardápio."
              }
              action={
                writable ? (
                  categories.length === 0 ? (
                    <button type="button" className="button button-primary" onClick={() => setTab("categories")}>
                      Ir para categorias
                    </button>
                  ) : (
                    <button type="button" className="button button-primary" onClick={() => setProductForm("new")}>
                      Criar o primeiro produto
                    </button>
                  )
                ) : undefined
              }
            />
          ) : visibleProducts.length === 0 ? (
            <EmptyState
              icon="search"
              title="Nada por aqui"
              message="Nenhum produto bate com a busca e os filtros escolhidos."
            />
          ) : (
            <ul className="item-list">
              {visibleProducts.map((product) => (
                <li key={product.id} className={`item-row${product.active ? "" : " item-inactive"}`}>
                  <div className="item-main">
                    <strong>{product.name}</strong>
                    <span className="item-meta">
                      {categoryName(product.categoryId)} · {STATION_LABELS[product.station]}
                      {(product.kind ?? "standard") !== "standard"
                        ? ` · ${PRODUCT_KIND_LABELS[product.kind ?? "standard"]}` : ""}
                      {(product.modifierGroups?.length ?? 0) > 0
                        ? ` · ${product.modifierGroups?.length} grupo(s) de adicionais`
                        : ""}
                      {product.description ? ` · ${product.description}` : ""}
                      {product.ncm ? ` · NCM ${product.ncm}` : ""}
                    </span>
                  </div>
                  <span className="price">{formatPrice(product.priceCents)}</span>
                  <span className={`badge ${product.active ? "badge-on" : "badge-off"}`}>
                    {product.active ? "Ativo" : "Inativo"}
                  </span>
                  {writable && (
                    <div className="item-actions">
                      {product.kind === "combo" && (
                        <button type="button" className="button button-small button-ghost" onClick={() => setComboProduct(product)}>
                          Componentes do combo
                        </button>
                      )}
                      <button type="button" className="button button-small button-ghost" onClick={() => setProductForm(product)}>
                        <Icon name="edit" size={15} /> Editar
                      </button>
                      <button type="button" className="button button-small button-ghost" disabled={togglingId === product.id} onClick={() => void toggleProduct(product)}>
                        {togglingId === product.id ? "Salvando…" : product.active ? "Desativar" : "Ativar"}
                      </button>
                      <button type="button" className="button button-small button-ghost button-text-danger" onClick={() => setDeletingProduct(product)}>
                        <Icon name="trash" size={15} /> Excluir
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {categoryForm && (
        <CategoryForm
          tenantId={tenantId}
          category={categoryForm === "new" ? null : categoryForm}
          nextSortOrder={(categories?.length ?? 0) + 1}
          onClose={() => setCategoryForm(null)}
          onSaved={() => {
            setCategoryForm(null);
            void load();
          }}
        />
      )}

      {productForm && categories && (
        <ProductForm
          tenantId={tenantId}
          product={productForm === "new" ? null : productForm}
          categories={categories}
          onClose={() => setProductForm(null)}
          onSaved={() => {
            setProductForm(null);
            void load();
          }}
        />
      )}

      {comboProduct && products && (
        <ComboFormModal
          tenantId={tenantId}
          product={comboProduct}
          products={products}
          onClose={() => setComboProduct(null)}
          onChanged={() => void load()}
        />
      )}

      {deletingCategory && (
        <DeleteCategoryDialog
          tenantId={tenantId}
          category={deletingCategory}
          onClose={() => setDeletingCategory(null)}
          onDeleted={() => {
            setDeletingCategory(null);
            void load();
          }}
        />
      )}

      {deletingProduct && (
        <DeleteProductDialog
          tenantId={tenantId}
          product={deletingProduct}
          onClose={() => setDeletingProduct(null)}
          onDeleted={() => {
            setDeletingProduct(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

/** NCM/CFOP/CSOSN opcionais (fase 4): usados na emissão fiscal simulada. */
function FiscalFields({
  ncm,
  cfop,
  csosn,
  onChange,
  hint,
}: {
  ncm: string;
  cfop: string;
  csosn: string;
  onChange: (field: "ncm" | "cfop" | "csosn", value: string) => void;
  hint: string;
}) {
  return (
    <fieldset className="fiscal-fields">
      <legend>Classificação fiscal (opcional)</legend>
      <div className="form-row form-row-3">
        <label className="field">
          <span>NCM</span>
          <input
            value={ncm}
            onChange={(e) => onChange("ncm", e.target.value)}
            inputMode="numeric"
            placeholder="Ex.: 21069090"
            maxLength={10}
          />
        </label>
        <label className="field">
          <span>CFOP</span>
          <input
            value={cfop}
            onChange={(e) => onChange("cfop", e.target.value)}
            inputMode="numeric"
            placeholder="Ex.: 5102"
            maxLength={6}
          />
        </label>
        <label className="field">
          <span>CSOSN</span>
          <input
            value={csosn}
            onChange={(e) => onChange("csosn", e.target.value)}
            inputMode="numeric"
            placeholder="Ex.: 102"
            maxLength={6}
          />
        </label>
      </div>
      <small className="muted">{hint}</small>
    </fieldset>
  );
}

function CategoryForm({
  tenantId,
  category,
  nextSortOrder,
  onClose,
  onSaved,
}: {
  tenantId: string;
  category: Category | null;
  nextSortOrder: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(category?.name ?? "");
  const [sortOrder, setSortOrder] = useState(String(category?.sortOrder ?? nextSortOrder));
  const [active, setActive] = useState(category?.active ?? true);
  const [fiscal, setFiscal] = useState({
    ncm: category?.ncm ?? "",
    cfop: category?.cfop ?? "",
    csosn: category?.csosn ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const order = Number.parseInt(sortOrder, 10);
    if (!name.trim()) return setError("Dê um nome à categoria.");
    if (!Number.isInteger(order) || order < 0) {
      return setError("A ordem deve ser um número inteiro a partir de 0.");
    }
    setBusy(true);
    setError(null);
    try {
      const input = {
        name: name.trim(),
        sortOrder: order,
        active,
        ncm: fiscal.ncm.trim() || null,
        cfop: fiscal.cfop.trim() || null,
        csosn: fiscal.csosn.trim() || null,
      };
      if (category) await updateCategory(tenantId, category.id, input);
      else await createCategory(tenantId, input);
      toast("success", category ? "Categoria atualizada." : "Categoria criada.");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={category ? "Editar categoria" : "Nova categoria"} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Nome</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ex.: Lanches" />
        </label>
        <label className="field">
          <span>Ordem no cardápio</span>
          <input type="number" min={0} step={1} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} required />
          <small>Menor aparece primeiro.</small>
        </label>
        <FiscalFields
          {...fiscal}
          onChange={(field, value) => setFiscal((f) => ({ ...f, [field]: value }))}
          hint="Padrão fiscal dos produtos desta categoria; o produto pode sobrescrever."
        />
        <label className="checkbox-field">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span>Categoria ativa</span>
        </label>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? "Salvando…" : category ? "Salvar" : "Criar categoria"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ProductForm({
  tenantId,
  product,
  categories,
  onClose,
  onSaved,
}: {
  tenantId: string;
  product: Product | null;
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(product?.name ?? "");
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? categories[0]?.id ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(product ? centsToInput(product.priceCents) : "");
  const [station, setStation] = useState<Station>(product?.station ?? "kitchen");
  const [kind, setKind] = useState<ProductKind>(product?.kind ?? "standard");
  const [pizzaPricing, setPizzaPricing] = useState<string>(
    product?.pizzaPricingMode ?? "inherit");
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? "");
  const [active, setActive] = useState(product?.active ?? true);
  const [fiscal, setFiscal] = useState({
    ncm: product?.ncm ?? "",
    cfop: product?.cfop ?? "",
    csosn: product?.csosn ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Dê um nome ao produto.");
    if (!categoryId) return setError("Escolha a categoria do produto.");
    const priceCents = parsePriceToCents(price);
    if (priceCents === null) {
      return setError("Preço inválido. Use algo como 12,90.");
    }
    setBusy(true);
    setError(null);
    try {
      const input = {
        categoryId,
        name: name.trim(),
        description: description.trim() ? description.trim() : null,
        priceCents,
        station,
        kind,
        pizzaPricingMode: kind === "pizza" && pizzaPricing !== "inherit"
          ? (pizzaPricing as PizzaPricingMode) : null,
        active,
        imageUrl: imageUrl.trim() ? imageUrl.trim() : null,
        ncm: fiscal.ncm.trim() || null,
        cfop: fiscal.cfop.trim() || null,
        csosn: fiscal.csosn.trim() || null,
      };
      if (product) await updateProduct(tenantId, product.id, input);
      else await createProduct(tenantId, input);
      toast("success", product ? "Produto atualizado." : "Produto criado.");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={product ? "Editar produto" : "Novo produto"} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Nome</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ex.: X-Burger da casa" />
        </label>
        <div className="form-row">
          <label className="field">
            <span>Categoria</span>
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}{c.active ? "" : " (inativa)"}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Preço (R$)</span>
            <input
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              required
              inputMode="decimal"
              placeholder="12,90"
            />
          </label>
        </div>
        <label className="field">
          <span>Descrição (opcional)</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="Ingredientes, tamanho, observações…"
          />
        </label>
        <label className="field">
          <span>Foto no cardápio (endereço da imagem, opcional)</span>
          <input
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="https://…/foto.jpg"
            inputMode="url"
          />
          <small>Aparece no cardápio QR. Sem foto, mostramos um placeholder bonito.</small>
          {safeImageUrl(imageUrl) && (
            <img
              src={safeImageUrl(imageUrl)!}
              referrerPolicy="no-referrer"
              alt="Prévia da foto do produto"
              loading="lazy"
              decoding="async"
              width={84}
              height={84}
              style={{ borderRadius: 12, objectFit: "cover" }}
            />
          )}
        </label>
        <div className="form-row">
          <label className="field">
            <span>Tipo do produto</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as ProductKind)}>
              {(Object.keys(PRODUCT_KIND_LABELS) as ProductKind[]).map((k) => (
                <option key={k} value={k}>{PRODUCT_KIND_LABELS[k]}</option>
              ))}
            </select>
            <small>
              {kind === "combo"
                ? "Preço fechado; monte os componentes/escolhas no botão “Componentes do combo” da lista."
                : kind === "pizza"
                  ? "Sabor de pizza: o cliente pode pedir inteira ou meio a meio com outro sabor."
                  : "Produto comum do cardápio."}
            </small>
          </label>
          {kind === "pizza" && (
            <label className="field">
              <span>Meio a meio: preço</span>
              <select value={pizzaPricing} onChange={(e) => setPizzaPricing(e.target.value)}>
                <option value="inherit">Regra da casa (Configurações)</option>
                {(Object.keys(PIZZA_PRICING_LABELS) as PizzaPricingMode[]).map((m) => (
                  <option key={m} value={m}>{PIZZA_PRICING_LABELS[m]}</option>
                ))}
              </select>
              <small>Vale quando este sabor é a base do meio a meio.</small>
            </label>
          )}
        </div>
        <label className="field">
          <span>Praça de preparo</span>
          <select value={station} onChange={(e) => setStation(e.target.value as Station)}>
            {(Object.keys(STATION_LABELS) as Station[]).map((s) => (
              <option key={s} value={s}>
                {STATION_LABELS[s]}
              </option>
            ))}
          </select>
          <small>Para onde o pedido deste produto é enviado.</small>
        </label>
        <FiscalFields
          {...fiscal}
          onChange={(field, value) => setFiscal((f) => ({ ...f, [field]: value }))}
          hint="Em branco, vale o padrão da categoria (ou o padrão fiscal da loja)."
        />
        <label className="checkbox-field">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span>Produto ativo</span>
        </label>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? "Salvando…" : product ? "Salvar" : "Criar produto"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteCategoryDialog({
  tenantId,
  category,
  onClose,
  onDeleted,
}: {
  tenantId: string;
  category: Category;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    try {
      await deleteCategory(tenantId, category.id);
      toast("success", "Categoria excluída.");
      onDeleted();
    } catch (err) {
      // 409 típico: categoria ainda tem produtos.
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title="Excluir categoria"
      message={
        category.productCount > 0
          ? `“${category.name}” tem ${category.productCount} ${category.productCount === 1 ? "produto" : "produtos"}. Se ela estiver em uso, o servidor vai recusar — mova ou exclua os produtos antes. Excluir mesmo assim?`
          : `Excluir a categoria “${category.name}”? Essa ação não tem volta.`
      }
      busy={busy}
      error={error}
      onConfirm={() => void handleConfirm()}
      onClose={onClose}
    />
  );
}

function DeleteProductDialog({
  tenantId,
  product,
  onClose,
  onDeleted,
}: {
  tenantId: string;
  product: Product;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    try {
      await deleteProduct(tenantId, product.id);
      toast("success", "Produto excluído.");
      onDeleted();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title="Excluir produto"
      message={`Excluir “${product.name}” (${formatPrice(product.priceCents)})? Se ele já foi vendido, prefira desativar para manter o histórico.`}
      busy={busy}
      error={error}
      onConfirm={() => void handleConfirm()}
      onClose={onClose}
    />
  );
}
