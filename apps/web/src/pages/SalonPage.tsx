import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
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
import { clamp } from "../lib";
import { alertMessage, useTenantEvents } from "../realtime";
import { TableQrModal } from "./TableQrModal";
import {
  createArea,
  createTable,
  deleteArea,
  deleteTable,
  listAreas,
  listTables,
  updateArea,
  updateTable,
} from "../resources";
import {
  SHAPE_LABELS,
  MENU_MODE_LABELS,
  STATUS_LABELS,
  STATUS_ORDER,
  canWrite,
  type Area,
  type DiningTable,
  type MenuMode,
  type TableShape,
  type TableStatus,
} from "../types";

interface DragState {
  tableId: string;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  moved: boolean;
}

export function SalonPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const writable = canWrite(activeTenant?.role);
  const tenantId = activeTenant?.id;

  const [areas, setAreas] = useState<Area[] | null>(null);
  const [tables, setTables] = useState<DiningTable[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [areaFilter, setAreaFilter] = useState<string>("all");

  const [areaForm, setAreaForm] = useState<Area | "new" | null>(null);
  const [tableForm, setTableForm] = useState<DiningTable | "new" | null>(null);
  const [deletingArea, setDeletingArea] = useState<Area | null>(null);
  const [deletingTable, setDeletingTable] = useState<DiningTable | null>(null);
  const [viewingTable, setViewingTable] = useState<DiningTable | null>(null);
  const [qrTable, setQrTable] = useState<DiningTable | null>(null);

  const mapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!tenantId) return;
    setError(null);
    try {
      const [loadedAreas, loadedTables] = await Promise.all([
        listAreas(tenantId),
        listTables(tenantId),
      ]);
      setAreas(loadedAreas);
      setTables(loadedTables);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);

  useEffect(() => {
    setAreas(null);
    setTables(null);
    setAreaFilter("all");
    void load();
  }, [load]);

  // Status das mesas muda com as comandas: acompanha em tempo real.
  useTenantEvents(tenantId, {
    onRefresh: () => void load(),
    onAlert: (event) => toast("info", alertMessage(event)),
  });

  const visibleTables = useMemo(() => {
    if (!tables) return [];
    return areaFilter === "all"
      ? tables
      : tables.filter((t) => t.areaId === areaFilter);
  }, [tables, areaFilter]);

  const areaName = useCallback(
    (id: string) => areas?.find((a) => a.id === id)?.name ?? "—",
    [areas],
  );

  const tablesInArea = useCallback(
    (areaId: string) => tables?.filter((t) => t.areaId === areaId).length ?? 0,
    [tables],
  );

  // ---- Arrastar mesa no mapa (mouse e toque via Pointer Events) ----

  function handleTablePointerDown(e: ReactPointerEvent, table: DiningTable) {
    if (!writable) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      tableId: table.id,
      startX: e.clientX,
      startY: e.clientY,
      originX: table.posX,
      originY: table.posY,
      moved: false,
    };
    setDraggingId(table.id);
  }

  function handleTablePointerMove(e: ReactPointerEvent, table: DiningTable) {
    const drag = dragRef.current;
    const map = mapRef.current;
    if (!drag || drag.tableId !== table.id || !map) return;
    const rect = map.getBoundingClientRect();
    const dx = ((e.clientX - drag.startX) / rect.width) * 100;
    const dy = ((e.clientY - drag.startY) / rect.height) * 100;
    if (Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) > 4) {
      drag.moved = true;
    }
    if (!drag.moved) return;
    const posX = clamp(drag.originX + dx, 2, 98);
    const posY = clamp(drag.originY + dy, 4, 96);
    setTables((cur) =>
      cur?.map((t) => (t.id === table.id ? { ...t, posX, posY } : t)) ?? cur,
    );
  }

  async function handleTablePointerUp(table: DiningTable) {
    const drag = dragRef.current;
    dragRef.current = null;
    setDraggingId(null);
    if (!drag || drag.tableId !== table.id || !tenantId) return;
    if (!drag.moved) {
      // Toque/clique sem arrastar: abre a edição.
      setTableForm(table);
      return;
    }
    const current = tables?.find((t) => t.id === table.id) ?? table;
    const posX = Math.round(current.posX * 10) / 10;
    const posY = Math.round(current.posY * 10) / 10;
    try {
      const updated = await updateTable(tenantId, table.id, { posX, posY });
      setTables((cur) =>
        cur?.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)) ?? cur,
      );
    } catch (err) {
      toast("error", `Não deu para salvar a posição: ${errorMessage(err)}`);
      void load();
    }
  }

  function handleTableClick(e: React.MouseEvent, table: DiningTable) {
    // No modo leitura (sem arrastar), o clique mostra os detalhes.
    if (!writable) setViewingTable(table);
    // Teclado (Enter/Espaço) não gera pointer events: abre a edição.
    else if (e.detail === 0) setTableForm(table);
  }

  if (!activeTenant || !tenantId) return null;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Salão</h1>
          <p className="page-subtitle">
            Áreas e mapa de mesas de {activeTenant.name}
            {writable ? " · arraste as mesas para posicionar" : ""}
          </p>
        </div>
        {writable && (
          <div className="page-actions">
            <button type="button" className="button button-secondary" onClick={() => setAreaForm("new")}>
              <Icon name="plus" size={17} /> Nova área
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => setTableForm("new")}
              disabled={!areas || areas.length === 0}
              title={areas && areas.length === 0 ? "Crie uma área antes da primeira mesa" : undefined}
            >
              <Icon name="plus" size={17} /> Nova mesa
            </button>
          </div>
        )}
      </header>

      {!writable && <ReadOnlyNotice />}

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !areas || !tables ? (
        <SkeletonList rows={4} label="Carregando o salão…" />
      ) : areas.length === 0 ? (
        <EmptyState
          icon="salon"
          title="Nenhuma área ainda"
          message="Áreas são os setores do salão: Salão principal, Varanda, Balcão… Crie a primeira para montar o mapa de mesas."
          action={
            writable ? (
              <button type="button" className="button button-primary" onClick={() => setAreaForm("new")}>
                Criar a primeira área
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="area-chips" role="group" aria-label="Filtrar por área">
            <button
              type="button"
              className={`chip${areaFilter === "all" ? " chip-active" : ""}`}
              aria-pressed={areaFilter === "all"}
              onClick={() => setAreaFilter("all")}
            >
              Todas ({tables.length})
            </button>
            {areas.map((area) => (
              <span key={area.id} className="chip-wrap">
                <button
                  type="button"
                  className={`chip${areaFilter === area.id ? " chip-active" : ""}`}
                  aria-pressed={areaFilter === area.id}
                  onClick={() => setAreaFilter(area.id)}
                >
                  {area.name} ({tablesInArea(area.id)})
                </button>
                {writable && (
                  <>
                    <button type="button" className="chip-action" onClick={() => setAreaForm(area)} aria-label={`Editar área ${area.name}`}>
                      Editar
                    </button>
                    <button type="button" className="chip-action chip-action-danger" onClick={() => setDeletingArea(area)} aria-label={`Excluir área ${area.name}`}>
                      Excluir
                    </button>
                  </>
                )}
              </span>
            ))}
          </div>

          <div className="map-card">
            <div className="salon-map" ref={mapRef}>
              {visibleTables.length === 0 && (
                <p className="map-empty">
                  {tables.length === 0
                    ? "Nenhuma mesa ainda. Crie a primeira e arraste para o lugar dela."
                    : "Nenhuma mesa nesta área."}
                </p>
              )}
              {visibleTables.map((table) => (
                <button
                  key={table.id}
                  type="button"
                  className={[
                    "map-table",
                    `shape-${table.shape}`,
                    `status-${table.status}`,
                    table.active ? "" : "map-table-inactive",
                    draggingId === table.id ? "map-table-dragging" : "",
                    writable ? "map-table-draggable" : "",
                  ].join(" ")}
                  style={{ left: `${table.posX}%`, top: `${table.posY}%` }}
                  title={`${table.label} · ${areaName(table.areaId)} · ${table.seats} lugares · ${STATUS_LABELS[table.status]}${table.active ? "" : " · inativa"}`}
                  onPointerDown={(e) => handleTablePointerDown(e, table)}
                  onPointerMove={(e) => handleTablePointerMove(e, table)}
                  onPointerUp={() => void handleTablePointerUp(table)}
                  onPointerCancel={() => {
                    dragRef.current = null;
                    setDraggingId(null);
                    void load();
                  }}
                  onClick={(e) => handleTableClick(e, table)}
                >
                  <span className="map-table-label">{table.label}</span>
                  <span className="map-table-seats">{table.seats} lug.</span>
                </button>
              ))}
            </div>
            <ul className="map-legend" aria-label="Legenda de status">
              {STATUS_ORDER.map((status) => (
                <li key={status}>
                  <span className={`status-dot status-${status}`} aria-hidden="true" />
                  {STATUS_LABELS[status]}
                </li>
              ))}
              <li>
                <span className="status-dot status-overdue" aria-hidden="true" />
                Estourado (alertas, em breve)
              </li>
            </ul>
          </div>

          {visibleTables.length > 0 && (
            <ul className="item-list">
              {visibleTables.map((table) => (
                <li key={table.id} className={`item-row${table.active ? "" : " item-inactive"}`}>
                  <span className={`status-dot status-${table.status}`} aria-hidden="true" />
                  <div className="item-main">
                    <strong>{table.label}</strong>
                    <span className="item-meta">
                      {areaName(table.areaId)} · {table.seats} lugares ·{" "}
                      {SHAPE_LABELS[table.shape]} · {STATUS_LABELS[table.status]}
                      {table.active ? "" : " · inativa"}
                    </span>
                  </div>
                  {writable && (
                    <div className="item-actions">
                      <button type="button" className="button button-small button-secondary" onClick={() => setQrTable(table)}>
                        <Icon name="qr" size={15} /> QR da mesa
                      </button>
                      <button type="button" className="button button-small button-ghost" onClick={() => setTableForm(table)}>
                        <Icon name="edit" size={15} /> Editar
                      </button>
                      <button type="button" className="button button-small button-ghost button-text-danger" onClick={() => setDeletingTable(table)}>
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

      {areaForm && (
        <AreaForm
          tenantId={tenantId}
          area={areaForm === "new" ? null : areaForm}
          nextSortOrder={(areas?.length ?? 0) + 1}
          onClose={() => setAreaForm(null)}
          onSaved={() => {
            setAreaForm(null);
            void load();
          }}
        />
      )}

      {tableForm && areas && (
        <TableForm
          tenantId={tenantId}
          table={tableForm === "new" ? null : tableForm}
          areas={areas}
          defaultAreaId={areaFilter !== "all" ? areaFilter : (areas[0]?.id ?? "")}
          existingCount={tables?.length ?? 0}
          onClose={() => setTableForm(null)}
          onSaved={() => {
            setTableForm(null);
            void load();
          }}
        />
      )}

      {viewingTable && (
        <Modal title={viewingTable.label} onClose={() => setViewingTable(null)}>
          <dl className="detail-list">
            <div><dt>Área</dt><dd>{areaName(viewingTable.areaId)}</dd></div>
            <div><dt>Lugares</dt><dd>{viewingTable.seats}</dd></div>
            <div><dt>Formato</dt><dd>{SHAPE_LABELS[viewingTable.shape]}</dd></div>
            <div>
              <dt>Status</dt>
              <dd>
                <span className={`status-dot status-${viewingTable.status}`} aria-hidden="true" />{" "}
                {STATUS_LABELS[viewingTable.status]}
                {viewingTable.active ? "" : " · inativa"}
              </dd>
            </div>
          </dl>
          <div className="modal-actions">
            <button type="button" className="button button-primary" onClick={() => setViewingTable(null)}>
              Fechar
            </button>
          </div>
        </Modal>
      )}

      {qrTable && (
        <TableQrModal
          tenantId={tenantId}
          table={qrTable}
          onClose={() => setQrTable(null)}
        />
      )}

      {deletingArea && (
        <DeleteAreaDialog
          tenantId={tenantId}
          area={deletingArea}
          tableCount={tablesInArea(deletingArea.id)}
          onClose={() => setDeletingArea(null)}
          onDeleted={() => {
            setDeletingArea(null);
            if (areaFilter === deletingArea.id) setAreaFilter("all");
            void load();
          }}
        />
      )}

      {deletingTable && (
        <DeleteTableDialog
          tenantId={tenantId}
          table={deletingTable}
          onClose={() => setDeletingTable(null)}
          onDeleted={() => {
            setDeletingTable(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function AreaForm({
  tenantId,
  area,
  nextSortOrder,
  onClose,
  onSaved,
}: {
  tenantId: string;
  area: Area | null;
  nextSortOrder: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(area?.name ?? "");
  const [sortOrder, setSortOrder] = useState(String(area?.sortOrder ?? nextSortOrder));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const order = Number.parseInt(sortOrder, 10);
    if (!name.trim()) return setError("Dê um nome à área.");
    if (!Number.isInteger(order) || order < 0) {
      return setError("A ordem deve ser um número inteiro a partir de 0.");
    }
    setBusy(true);
    setError(null);
    try {
      const input = { name: name.trim(), sortOrder: order };
      if (area) await updateArea(tenantId, area.id, input);
      else await createArea(tenantId, input);
      toast("success", area ? "Área atualizada." : "Área criada.");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={area ? "Editar área" : "Nova área"} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Nome do setor</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ex.: Varanda" />
        </label>
        <label className="field">
          <span>Ordem</span>
          <input type="number" min={0} step={1} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} required />
          <small>Menor aparece primeiro.</small>
        </label>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? "Salvando…" : area ? "Salvar" : "Criar área"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function TableForm({
  tenantId,
  table,
  areas,
  defaultAreaId,
  existingCount,
  onClose,
  onSaved,
}: {
  tenantId: string;
  table: DiningTable | null;
  areas: Area[];
  defaultAreaId: string;
  existingCount: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [label, setLabel] = useState(table?.label ?? "");
  const [seats, setSeats] = useState(String(table?.seats ?? 4));
  const [shape, setShape] = useState<TableShape>(table?.shape ?? "square");
  const [areaId, setAreaId] = useState(table?.areaId ?? defaultAreaId);
  const [status, setStatus] = useState<TableStatus>(table?.status ?? "free");
  const [active, setActive] = useState(table?.active ?? true);
  const [menuMode, setMenuMode] = useState<string>(table?.menuMode ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const seatCount = Number.parseInt(seats, 10);
    if (!label.trim()) return setError("Informe o número ou nome da mesa.");
    if (!areaId) return setError("Escolha a área da mesa.");
    if (!Number.isInteger(seatCount) || seatCount < 1) {
      return setError("A capacidade deve ser de pelo menos 1 lugar.");
    }
    setBusy(true);
    setError(null);
    try {
      if (table) {
        await updateTable(tenantId, table.id, {
          areaId,
          label: label.trim(),
          seats: seatCount,
          shape,
          status,
          active,
          menuMode: (menuMode || null) as MenuMode | null,
        });
        toast("success", "Mesa atualizada.");
      } else {
        // Posição inicial escalonada para não empilhar mesas novas.
        const slot = existingCount % 12;
        await createTable(tenantId, {
          areaId,
          label: label.trim(),
          seats: seatCount,
          shape,
          posX: 14 + (slot % 4) * 24,
          posY: 18 + Math.floor(slot / 4) * 30,
          status,
          active,
          menuMode: (menuMode || null) as MenuMode | null,
        });
        toast("success", "Mesa criada. Arraste no mapa para posicionar.");
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={table ? `Editar ${table.label}` : "Nova mesa"} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <div className="form-row">
          <label className="field">
            <span>Número / nome</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} required autoFocus placeholder="Ex.: Mesa 12" />
          </label>
          <label className="field">
            <span>Lugares</span>
            <input type="number" min={1} step={1} value={seats} onChange={(e) => setSeats(e.target.value)} required />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>Área</span>
            <select value={areaId} onChange={(e) => setAreaId(e.target.value)} required>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Formato</span>
            <select value={shape} onChange={(e) => setShape(e.target.value as TableShape)}>
              {(Object.keys(SHAPE_LABELS) as TableShape[]).map((s) => (
                <option key={s} value={s}>{SHAPE_LABELS[s]}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          <span>Cardápio digital nesta mesa</span>
          <select value={menuMode} onChange={(e) => setMenuMode(e.target.value)}>
            <option value="">Padrão da casa (Configurações)</option>
            {(Object.keys(MENU_MODE_LABELS) as MenuMode[]).map((mode) => (
              <option key={mode} value={mode}>{MENU_MODE_LABELS[mode]}</option>
            ))}
          </select>
          <small>Só mude se esta mesa funcionar diferente das outras.</small>
        </label>
        <label className="field">
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as TableStatus)}>
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>{STATUS_LABELS[s]}</option>
            ))}
          </select>
        </label>
        <label className="checkbox-field">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span>Mesa ativa</span>
        </label>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? "Salvando…" : table ? "Salvar" : "Criar mesa"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteAreaDialog({
  tenantId,
  area,
  tableCount,
  onClose,
  onDeleted,
}: {
  tenantId: string;
  area: Area;
  tableCount: number;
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
      await deleteArea(tenantId, area.id);
      toast("success", "Área excluída.");
      onDeleted();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title="Excluir área"
      message={
        tableCount > 0
          ? `“${area.name}” tem ${tableCount} ${tableCount === 1 ? "mesa" : "mesas"}. Se ela estiver em uso, o servidor vai recusar — mova ou exclua as mesas antes. Excluir mesmo assim?`
          : `Excluir a área “${area.name}”? Essa ação não tem volta.`
      }
      busy={busy}
      error={error}
      onConfirm={() => void handleConfirm()}
      onClose={onClose}
    />
  );
}

function DeleteTableDialog({
  tenantId,
  table,
  onClose,
  onDeleted,
}: {
  tenantId: string;
  table: DiningTable;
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
      await deleteTable(tenantId, table.id);
      toast("success", "Mesa excluída.");
      onDeleted();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title="Excluir mesa"
      message={`Excluir “${table.label}” do mapa? Se ela só saiu de uso por um tempo, prefira desativar na edição.`}
      busy={busy}
      error={error}
      onConfirm={() => void handleConfirm()}
      onClose={onClose}
    />
  );
}
