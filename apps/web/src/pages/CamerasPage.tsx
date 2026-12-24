// Câmeras e Alertas: central de alertas ao vivo, ocupação por mesa,
// cadastro de câmeras RTSP (sem senha — só host/caminho + secretRef),
// editor de zonas sobre a imagem, pareamento do agente edge, regras de
// alerta e simulador sandbox para demonstrar sem hardware.
// Só dono/gerente altera configuração (câmeras, zonas, edge, regras,
// simulador); reconhecer/resolver alerta é da equipe toda.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { alertSeverityIcon, sortAlerts, useSalonAlerts } from "../alerts-context";
import { API_URL, errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LiveIndicator,
  Modal,
  QtyStepper,
  ReadOnlyNotice,
  SkeletonList,
  Switch,
  useNow,
  useToast,
} from "../components";
import { Icon } from "../icons";
import {
  clamp,
  copyText,
  elapsedSecondsSince,
  formatDateTime,
  formatElapsed,
  formatTime, formatPercent } from "../lib";
import { alertMessage, useTenantEvents } from "../realtime";
import {
  ackAlert,
  callNextWaitlist,
  createCamera,
  createCameraZone,
  createEdgeDevice,
  deleteCamera,
  deleteCameraZone,
  deleteEdgeDevice,
  getAlertRules,
  listAlerts,
  listAreas,
  listCameraZones,
  listCameras,
  listEdgeDevices,
  listOccupancy,
  listTables,
  resolveAlert,
  simulateCamera,
  simulateOccupancy,
  updateAlertRules,
  updateCamera,
  updateCameraZone,
} from "../resources";
import {
  ALERT_SEVERITY_LABELS,
  ALERT_STATUS_LABELS,
  ALERT_TYPE_DESCRIPTIONS,
  ALERT_TYPE_LABELS,
  ALERT_TYPE_ORDER,
  CAMERA_STATUS_LABELS,
  OCCUPANCY_SOURCE_LABELS,
  canWrite,
  type AlertRule,
  type AlertSeverity,
  type Area,
  type Camera,
  type CameraZone,
  type DiningTable,
  type EdgeDevice,
  type Occupancy,
  type SalonAlert,
  type ZonePoint,
} from "../types";

type SectionKey =
  | "alerts"
  | "occupancy"
  | "cameras"
  | "zones"
  | "rules"
  | "edge"
  | "areas"
  | "tables";

const SECTION_LINKS: { href: string; label: string }[] = [
  { href: "#cameras-alertas", label: "Alertas" },
  { href: "#cameras-ocupacao", label: "Ocupação" },
  { href: "#cameras-lista", label: "Câmeras" },
  { href: "#cameras-zonas", label: "Zonas" },
  { href: "#cameras-edge", label: "Agente edge" },
  { href: "#cameras-regras", label: "Regras" },
  { href: "#cameras-simulador", label: "Simulador" },
];

export function CamerasPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const { reload: reloadShellAlerts } = useSalonAlerts();
  const tenantId = activeTenant?.id;
  const writable = canWrite(activeTenant?.role);

  const [alerts, setAlerts] = useState<SalonAlert[] | null>(null);
  const [occupancy, setOccupancy] = useState<Occupancy[] | null>(null);
  const [cameras, setCameras] = useState<Camera[] | null>(null);
  const [zones, setZones] = useState<CameraZone[] | null>(null);
  const [rules, setRules] = useState<AlertRule[] | null>(null);
  const [edgeDevices, setEdgeDevices] = useState<EdgeDevice[] | null>(null);
  const [areas, setAreas] = useState<Area[] | null>(null);
  const [tables, setTables] = useState<DiningTable[] | null>(null);
  const [errors, setErrors] = useState<Partial<Record<SectionKey, string>>>({});
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [zoneCameraId, setZoneCameraId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!tenantId) return;
    setRefreshing(true);
    const fetchAlerts = async (): Promise<SalonAlert[]> => {
      const [active, acknowledged, resolved] = await Promise.all([
        listAlerts(tenantId, "active"),
        listAlerts(tenantId, "acknowledged"),
        listAlerts(tenantId, "resolved"),
      ]);
      const byId = new Map<string, SalonAlert>();
      for (const alert of [...active, ...acknowledged, ...resolved]) {
        byId.set(alert.id, alert);
      }
      return [...byId.values()];
    };
    const results = await Promise.allSettled([
      fetchAlerts(),
      listOccupancy(tenantId),
      listCameras(tenantId),
      listCameraZones(tenantId),
      getAlertRules(tenantId),
      listEdgeDevices(tenantId),
      listAreas(tenantId),
      listTables(tenantId),
    ] as const);
    const keys: SectionKey[] = [
      "alerts",
      "occupancy",
      "cameras",
      "zones",
      "rules",
      "edge",
      "areas",
      "tables",
    ];
    const setters = [
      setAlerts,
      setOccupancy,
      setCameras,
      setZones,
      setRules,
      setEdgeDevices,
      setAreas,
      setTables,
    ] as const;
    const nextErrors: Partial<Record<SectionKey, string>> = {};
    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        (setters[index] as (value: never) => void)(result.value as never);
      } else {
        nextErrors[keys[index] as SectionKey] = errorMessage(result.reason);
      }
    });
    setErrors(nextErrors);
    setLoadedOnce(true);
    setRefreshing(false);
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const lastLoadAt = useRef(0);
  const loadThrottled = useCallback(
    (force = false) => {
      const now = Date.now();
      if (!force && now - lastLoadAt.current < 10_000) return;
      lastLoadAt.current = now;
      void load();
    },
    [load],
  );

  const connected = useTenantEvents(tenantId, {
    // Polling de reserva (SSE fora) e reconexões passam pelo throttle;
    // eventos desta tela recarregam na hora. Comanda/item não recarregam.
    onRefresh: () => loadThrottled(false),
    onAlert: (event) => toast("info", alertMessage(event)),
    onEvent: (event) => {
      if (
        event.type === "alert.created" ||
        event.type === "alert.updated" ||
        event.type === "occupancy.updated" ||
        event.type === "camera.updated" ||
        event.type === "table.updated"
      ) {
        loadThrottled(true);
      }
    },
    // Toast de alert.created é do shell (alerts-context), para não duplicar.
  });

  const tableById = useMemo(
    () => new Map((tables ?? []).map((t) => [t.id, t])),
    [tables],
  );
  const cameraById = useMemo(
    () => new Map((cameras ?? []).map((c) => [c.id, c])),
    [cameras],
  );
  const areaById = useMemo(
    () => new Map((areas ?? []).map((a) => [a.id, a])),
    [areas],
  );

  const openAlerts = useMemo(
    () => sortAlerts((alerts ?? []).filter((a) => a.status !== "resolved")),
    [alerts],
  );
  const resolvedAlerts = useMemo(
    () =>
      (alerts ?? [])
        .filter((a) => a.status === "resolved")
        .sort(
          (a, b) =>
            Date.parse(b.resolvedAt ?? b.createdAt) -
            Date.parse(a.resolvedAt ?? a.createdAt),
        ),
    [alerts],
  );
  const activeCount = openAlerts.filter((a) => a.status === "active").length;
  const camerasOnline = (cameras ?? []).filter((c) => c.status === "online").length;
  const tablesWithPeople = (occupancy ?? []).filter((o) => o.people > 0).length;

  const reloadAll = useCallback(() => {
    void load();
    reloadShellAlerts();
  }, [load, reloadShellAlerts]);

  if (!activeTenant || !tenantId) return null;

  return (
    <div className="page cameras-page">
      <header className="page-header">
        <div>
          <h1>
            <Icon name="camera" size={28} /> Câmeras e Alertas
          </h1>
          <p className="page-subtitle">
            O olho do salão: ocupação das mesas, câmeras e avisos em tempo real.
          </p>
        </div>
        <div className="page-actions">
          <LiveIndicator connected={connected} />
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={reloadAll}
            disabled={refreshing}
          >
            <Icon name="refresh" size={15} />
            {refreshing ? "Atualizando…" : "Atualizar"}
          </button>
        </div>
      </header>

      {!writable && <ReadOnlyNotice />}

      <div className="pdv-stats" aria-label="Resumo de câmeras e alertas">
        <span>
          <Icon name="bell" size={15} /> <strong>{activeCount}</strong>{" "}
          {activeCount === 1 ? "alerta ativo" : "alertas ativos"}
        </span>
        <span>
          <Icon name="camera" size={15} /> <strong>{camerasOnline}</strong>/
          {cameras?.length ?? 0} câmeras online
        </span>
        <span>
          <Icon name="users" size={15} /> <strong>{tablesWithPeople}</strong>{" "}
          {tablesWithPeople === 1 ? "mesa com gente" : "mesas com gente"}
        </span>
      </div>

      <nav className="area-chips cameras-section-nav" aria-label="Seções desta tela">
        {SECTION_LINKS.map((link) => (
          <a key={link.href} className="chip" href={link.href}>
            {link.label}
          </a>
        ))}
      </nav>

      {!loadedOnce ? (
        <SkeletonList rows={6} label="Carregando câmeras e alertas…" />
      ) : (
        <>
          <AlertsSection
            tenantId={tenantId}
            alerts={alerts}
            openAlerts={openAlerts}
            resolvedAlerts={resolvedAlerts}
            error={errors.alerts}
            tableById={tableById}
            cameraById={cameraById}
            onChanged={reloadAll}
            onRetry={reloadAll}
          />
          <OccupancySection
            occupancy={occupancy}
            tables={tables}
            areas={areas}
            error={errors.occupancy ?? errors.tables}
            onRetry={reloadAll}
          />
          <CamerasSection
            tenantId={tenantId}
            cameras={cameras}
            areas={areas ?? []}
            zones={zones ?? []}
            areaById={areaById}
            writable={writable}
            error={errors.cameras}
            onChanged={reloadAll}
            onRetry={reloadAll}
            onOpenZones={(cameraId) => {
              setZoneCameraId(cameraId);
              document
                .getElementById("cameras-zonas")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
          />
          <ZoneEditorSection
            tenantId={tenantId}
            cameras={cameras}
            zones={zones}
            tables={tables ?? []}
            writable={writable}
            error={errors.zones ?? errors.cameras}
            selectedCameraId={zoneCameraId}
            onSelectCamera={setZoneCameraId}
            onChanged={reloadAll}
            onRetry={reloadAll}
          />
          <EdgeSection
            tenantId={tenantId}
            devices={edgeDevices}
            writable={writable}
            error={errors.edge}
            onChanged={reloadAll}
            onRetry={reloadAll}
          />
          <RulesSection
            tenantId={tenantId}
            rules={rules}
            writable={writable}
            error={errors.rules}
            onChanged={reloadAll}
            onRetry={reloadAll}
          />
          <SimulatorSection
            tenantId={tenantId}
            tables={tables ?? []}
            cameras={cameras ?? []}
            writable={writable}
            onDone={reloadAll}
          />
        </>
      )}
    </div>
  );
}

function SectionShell({
  id,
  title,
  icon,
  hint,
  actions,
  children,
}: {
  id: string;
  title: string;
  icon: Parameters<typeof Icon>[0]["name"];
  hint?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="card cameras-section" id={id} aria-label={title}>
      <div className="card-head-row">
        <div>
          <h2>
            <Icon name={icon} size={20} /> {title}
          </h2>
          {hint && <p className="muted small-note">{hint}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  return (
    <span className={`badge badge-severity-${severity}`}>
      <Icon name={alertSeverityIcon(severity)} size={13} />
      {ALERT_SEVERITY_LABELS[severity]}
    </span>
  );
}

// ---- Central de alertas ----

function AlertsSection({
  tenantId,
  alerts,
  openAlerts,
  resolvedAlerts,
  error,
  tableById,
  cameraById,
  onChanged,
  onRetry,
}: {
  tenantId: string;
  alerts: SalonAlert[] | null;
  openAlerts: SalonAlert[];
  resolvedAlerts: SalonAlert[];
  error?: string;
  tableById: Map<string, DiningTable>;
  cameraById: Map<string, Camera>;
  onChanged: () => void;
  onRetry: () => void;
}) {
  const toast = useToast();
  const now = useNow(1000);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  async function act(
    alert: SalonAlert,
    action: () => Promise<void>,
    success: string,
  ) {
    setBusyId(alert.id);
    try {
      await action();
      toast("success", success);
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  function where(alert: SalonAlert): string {
    if (alert.tableId) return tableById.get(alert.tableId)?.label ?? "Mesa";
    if (alert.cameraId) return cameraById.get(alert.cameraId)?.name ?? "Câmera";
    return "Salão todo";
  }

  return (
    <SectionShell
      id="cameras-alertas"
      title="Central de alertas"
      icon="bell"
      hint="Ativos primeiro, do mais grave e mais antigo para o resto. Reconhecer avisa a equipe que você viu; silenciar pausa os avisos repetidos."
    >
      {error && !alerts ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : !alerts ? (
        <SkeletonList rows={3} label="Carregando alertas…" />
      ) : openAlerts.length === 0 ? (
        <EmptyState
          icon="check"
          title="Nenhum alerta agora"
          message="Salão tranquilo: quando uma regra disparar (mesa vaga, espera longa, câmera fora do ar…), o alerta aparece aqui na hora."
        />
      ) : (
        <ul className="item-list alert-list">
          {openAlerts.map((alert) => {
            const silenced =
              alert.silencedUntil !== null &&
              Date.parse(alert.silencedUntil) > now;
            const busy = busyId === alert.id;
            return (
              <li
                key={alert.id}
                className={`item-row alert-row alert-row-${alert.severity}${alert.status === "acknowledged" ? " alert-row-ack" : ""}`}
              >
                <span
                  className={`alert-row-icon alert-row-icon-${alert.severity}`}
                  aria-hidden="true"
                >
                  <Icon name={alertSeverityIcon(alert.severity)} size={21} />
                </span>
                <div className="item-main">
                  <strong>
                    {ALERT_TYPE_LABELS[alert.type]} · {where(alert)}
                    <SeverityBadge severity={alert.severity} />
                    {alert.status === "acknowledged" && (
                      <span className="badge badge-ack">
                        <Icon name="eye" size={13} />{" "}
                        {ALERT_STATUS_LABELS.acknowledged}
                        {alert.acknowledgedBy &&
                        !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(alert.acknowledgedBy)
                          ? ` por ${alert.acknowledgedBy}`
                          : ""}
                      </span>
                    )}
                    {silenced && (
                      <span className="badge badge-silenced">
                        <Icon name="bell-off" size={13} /> Silenciado até{" "}
                        {formatTime(alert.silencedUntil)}
                      </span>
                    )}
                  </strong>
                  <span className="item-meta">
                    {alert.message || ALERT_TYPE_DESCRIPTIONS[alert.type]}
                  </span>
                  {alert.waitlistSuggestion && (
                    <span className="item-meta waitlist-suggestion">
                      <Icon name="users" size={14} /> Fila de espera:{" "}
                      {alert.waitlistSuggestion.waitingCount}{" "}
                      {alert.waitlistSuggestion.waitingCount === 1
                        ? "grupo aguardando" : "grupos aguardando"} ·
                      próximo:{" "}
                      <strong>
                        {alert.waitlistSuggestion.customerName}
                      </strong>{" "}
                      ({alert.waitlistSuggestion.partySize}{" "}
                      {alert.waitlistSuggestion.partySize === 1
                        ? "pessoa" : "pessoas"})
                    </span>
                  )}
                  <span className="item-meta">
                    <Icon name="clock" size={14} /> há{" "}
                    {formatElapsed(elapsedSecondsSince(alert.createdAt, now))}{" "}
                    · desde {formatTime(alert.createdAt)}
                  </span>
                </div>
                <div className="alert-actions">
                  {alert.status === "active" && (
                    <>
                      <button
                        type="button"
                        className="button button-small button-secondary"
                        disabled={busy}
                        aria-label={`Reconhecer alerta ${ALERT_TYPE_LABELS[alert.type]} em ${where(alert)}`}
                        onClick={() =>
                          void act(
                            alert,
                            () => ackAlert(tenantId, alert.id),
                            "Alerta reconhecido.",
                          )
                        }
                      >
                        <Icon name="eye" size={15} /> Reconhecer
                      </button>
                      <span
                        className="alert-silence-group"
                        role="group"
                        aria-label={`Silenciar alerta ${ALERT_TYPE_LABELS[alert.type]} por`}
                      >
                        <span className="alert-silence-label">
                          <Icon name="bell-off" size={14} /> Silenciar
                        </span>
                        {[15, 30, 60].map((minutes) => (
                          <button
                            key={minutes}
                            type="button"
                            className="chip chip-small"
                            disabled={busy}
                            aria-label={`Silenciar por ${minutes} minutos`}
                            onClick={() =>
                              void act(
                                alert,
                                () => ackAlert(tenantId, alert.id, minutes),
                                `Alerta silenciado por ${minutes} minutos.`,
                              )
                            }
                          >
                            {minutes}min
                          </button>
                        ))}
                      </span>
                    </>
                  )}
                  {alert.waitlistSuggestion && (
                    <button
                      type="button"
                      className="button button-small button-primary"
                      disabled={busy}
                      aria-label={`Chamar próximo da fila para ${where(alert)}`}
                      onClick={() =>
                        void act(
                          alert,
                          async () => {
                            await callNextWaitlist(
                              tenantId, alert.tableId ?? undefined);
                          },
                          `${alert.waitlistSuggestion?.customerName ?? "Próximo"} foi chamado da fila.`,
                        )
                      }
                    >
                      <Icon name="bell" size={15} /> Chamar próximo da fila
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-small button-primary"
                    disabled={busy}
                    aria-label={`Resolver alerta ${ALERT_TYPE_LABELS[alert.type]} em ${where(alert)}`}
                    onClick={() =>
                      void act(
                        alert,
                        () => resolveAlert(tenantId, alert.id),
                        "Alerta resolvido. Bom trabalho!",
                      )
                    }
                  >
                    <Icon name="check" size={15} /> Resolver
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {alerts && resolvedAlerts.length > 0 && (
        <div className="alert-history">
          <button
            type="button"
            className="button button-ghost button-small"
            aria-expanded={showHistory}
            onClick={() => setShowHistory((open) => !open)}
          >
            <Icon name={showHistory ? "chevron-down" : "chevron-right"} size={16} />
            Histórico de resolvidos ({resolvedAlerts.length})
          </button>
          {showHistory && (
            <ul className="item-list">
              {resolvedAlerts.slice(0, 30).map((alert) => (
                <li key={alert.id} className="item-row alert-history-row">
                  <span className="alert-row-icon alert-row-icon-resolved" aria-hidden="true">
                    <Icon name="check" size={18} />
                  </span>
                  <div className="item-main">
                    <strong>
                      {ALERT_TYPE_LABELS[alert.type]} · {where(alert)}
                      <SeverityBadge severity={alert.severity} />
                    </strong>
                    <span className="item-meta">
                      {alert.message || ALERT_TYPE_DESCRIPTIONS[alert.type]}
                    </span>
                    <span className="item-meta">
                      Aberto {formatDateTime(alert.createdAt)}
                      {alert.resolvedAt
                        ? ` · resolvido ${formatDateTime(alert.resolvedAt)} (durou ${formatElapsed(
                            Math.max(
                              0,
                              Math.floor(
                                (Date.parse(alert.resolvedAt) -
                                  Date.parse(alert.createdAt)) /
                                  1000,
                              ),
                            ),
                          )})`
                        : ""}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {showHistory && resolvedAlerts.length > 30 && (
            <p className="muted small-note">
              Mostrando os 30 resolvidos mais recentes de {resolvedAlerts.length}.
            </p>
          )}
        </div>
      )}
    </SectionShell>
  );
}

// ---- Ocupação por mesa ----

function OccupancySection({
  occupancy,
  tables,
  areas,
  error,
  onRetry,
}: {
  occupancy: Occupancy[] | null;
  tables: DiningTable[] | null;
  areas: Area[] | null;
  error?: string;
  onRetry: () => void;
}) {
  const now = useNow(5000);
  const occupancyByTable = useMemo(
    () => new Map((occupancy ?? []).map((o) => [o.tableId, o])),
    [occupancy],
  );
  const activeTables = useMemo(() => {
    const areaOrder = new Map((areas ?? []).map((a) => [a.id, a.sortOrder]));
    return (tables ?? [])
      .filter((t) => t.active)
      .sort(
        (a, b) =>
          (areaOrder.get(a.areaId) ?? 0) - (areaOrder.get(b.areaId) ?? 0) ||
          a.label.localeCompare(b.label, "pt-BR", { numeric: true }),
      );
  }, [tables, areas]);
  const totalPeople = (occupancy ?? []).reduce((sum, o) => sum + o.people, 0);
  const tablesWithPeople = activeTables.filter(
    (t) => (occupancyByTable.get(t.id)?.people ?? 0) > 0,
  ).length;

  return (
    <SectionShell
      id="cameras-ocupacao"
      title="Ocupação agora"
      icon="users"
      hint={
        activeTables.length > 0
          ? `${tablesWithPeople} de ${activeTables.length} mesas com gente · ${totalPeople} ${totalPeople === 1 ? "pessoa detectada" : "pessoas detectadas"}. A origem de cada leitura vem marcada.`
          : "Pessoas detectadas por mesa, em tempo real."
      }
    >
      {error && !occupancy ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : !occupancy || !tables ? (
        <SkeletonList rows={3} label="Carregando ocupação…" />
      ) : activeTables.length === 0 ? (
        <EmptyState
          icon="salon"
          title="Nenhuma mesa ativa"
          message="Monte o salão e vincule zonas das câmeras às mesas para ver a ocupação aqui."
        />
      ) : (
        <div className="occupancy-grid">
          {activeTables.map((table) => {
            const reading = occupancyByTable.get(table.id);
            const people = reading?.people ?? 0;
            const confidencePct = reading
              ? Math.round(
                  reading.confidence <= 1
                    ? reading.confidence * 100
                    : reading.confidence,
                )
              : 0;
            const stale =
              reading !== undefined &&
              reading.updatedAt !== "" &&
              now - Date.parse(reading.updatedAt) > 10 * 60_000;
            return (
              <article
                key={table.id}
                className={`occupancy-card${people > 0 ? " occupancy-card-full" : ""}`}
                aria-label={`${table.label}: ${reading ? `${people} ${people === 1 ? "pessoa" : "pessoas"}, origem ${OCCUPANCY_SOURCE_LABELS[reading.source]}` : "sem leitura"}`}
              >
                <span className="occupancy-table">{table.label}</span>
                <strong className="occupancy-people">
                  <Icon name="users" size={20} /> {reading ? people : "—"}
                </strong>
                {reading ? (
                  <>
                    <span
                      className={`badge ${reading.source === "simulated" ? "badge-sandbox" : "badge-on"}`}
                    >
                      {reading.source === "simulated" ? (
                        <Icon name="flask" size={13} />
                      ) : (
                        <Icon name="camera" size={13} />
                      )}
                      {OCCUPANCY_SOURCE_LABELS[reading.source]}
                    </span>
                    <span className="item-meta">
                      {people === 0
                        ? "ninguém detectado"
                        : `${people} ${people === 1 ? "pessoa" : "pessoas"}`}
                      {confidencePct > 0 ? ` · confiança ${formatPercent(confidencePct)}` : ""}
                    </span>
                    <span className="item-meta">
                      {reading.updatedAt
                        ? `leitura há ${formatElapsed(elapsedSecondsSince(reading.updatedAt, now))}${stale ? " (antiga)" : ""}`
                        : "sem horário de leitura"}
                    </span>
                  </>
                ) : (
                  <span className="item-meta">
                    Sem leitura — vincule uma zona desta mesa a uma câmera.
                  </span>
                )}
              </article>
            );
          })}
        </div>
      )}
    </SectionShell>
  );
}

// ---- Câmeras ----

function CameraStatusBadge({ camera }: { camera: Camera }) {
  const icon =
    camera.status === "online"
      ? "check"
      : camera.status === "offline"
        ? "camera-off"
        : "info";
  return (
    <span className={`badge badge-camera-${camera.status}`}>
      <Icon name={icon} size={13} />
      {CAMERA_STATUS_LABELS[camera.status]}
    </span>
  );
}

function CamerasSection({
  tenantId,
  cameras,
  areas,
  zones,
  areaById,
  writable,
  error,
  onChanged,
  onRetry,
  onOpenZones,
}: {
  tenantId: string;
  cameras: Camera[] | null;
  areas: Area[];
  zones: CameraZone[];
  areaById: Map<string, Area>;
  writable: boolean;
  error?: string;
  onChanged: () => void;
  onRetry: () => void;
  onOpenZones: (cameraId: string) => void;
}) {
  const toast = useToast();
  const now = useNow(5000);
  const [formCamera, setFormCamera] = useState<Camera | "new" | null>(null);
  const [deleting, setDeleting] = useState<Camera | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteCamera(tenantId, deleting.id);
      toast("success", `Câmera “${deleting.name}” excluída.`);
      setDeleting(null);
      onChanged();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <SectionShell
      id="cameras-lista"
      title="Câmeras"
      icon="camera"
      hint="O agente edge lê o RTSP na rede do salão e manda só ocupação e heartbeat — vídeo não sobe para a nuvem."
      actions={
        writable ? (
          <button
            type="button"
            className="button button-primary button-small"
            onClick={() => setFormCamera("new")}
          >
            <Icon name="plus" size={16} /> Nova câmera
          </button>
        ) : undefined
      }
    >
      <div className="alert alert-info" role="note">
        <Icon name="lock" size={17} />
        <span>
          <strong>Privacidade:</strong> nunca cole URL RTSP com usuário e senha —
          a senha fica só no computador do salão (agente edge), referenciada
          pelo <em>secretRef</em>. Avise equipe e clientes sobre as câmeras,
          evite áreas privadas (banheiro, vestiário) e use as imagens só para
          a operação, conforme a LGPD.
        </span>
      </div>

      {error && !cameras ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : !cameras ? (
        <SkeletonList rows={3} label="Carregando câmeras…" />
      ) : cameras.length === 0 ? (
        <EmptyState
          icon="camera"
          title="Nenhuma câmera cadastrada"
          message={
            writable
              ? "Cadastre a primeira câmera do salão e desenhe as zonas das mesas. Sem hardware por perto? Use o simulador no fim desta tela para demonstrar."
              : "Quando dono ou gerente cadastrar as câmeras, elas aparecem aqui com o status."
          }
          action={
            writable ? (
              <button
                type="button"
                className="button button-primary"
                onClick={() => setFormCamera("new")}
              >
                <Icon name="plus" size={16} /> Cadastrar câmera
              </button>
            ) : undefined
          }
        />
      ) : (
        <ul className="item-list">
          {cameras.map((camera) => {
            const zoneCount = zones.filter((z) => z.cameraId === camera.id).length;
            return (
              <li key={camera.id} className="item-row camera-row">
                <span
                  className={`alert-row-icon camera-row-icon-${camera.status}`}
                  aria-hidden="true"
                >
                  <Icon
                    name={camera.status === "offline" ? "camera-off" : "camera"}
                    size={21}
                  />
                </span>
                <div className="item-main">
                  <strong>
                    {camera.name}
                    <CameraStatusBadge camera={camera} />
                    {camera.areaId && areaById.get(camera.areaId) && (
                      <span className="badge badge-role">
                        {areaById.get(camera.areaId)?.name}
                      </span>
                    )}
                  </strong>
                  <span className="item-meta camera-address">
                    rtsp://{camera.rtspHost}
                    {camera.rtspPath}
                    {camera.secretRef ? (
                      <>
                        {" "}
                        · <Icon name="lock" size={13} /> secretRef:{" "}
                        {camera.secretRef}
                      </>
                    ) : (
                      " · sem secretRef"
                    )}
                  </span>
                  <span className="item-meta">
                    {camera.lastHeartbeatAt
                      ? `Último sinal há ${formatElapsed(elapsedSecondsSince(camera.lastHeartbeatAt, now))} (${formatDateTime(camera.lastHeartbeatAt)})`
                      : "Nenhum sinal do edge ainda"}
                    {" · "}
                    {zoneCount === 0
                      ? "nenhuma zona desenhada"
                      : `${zoneCount} ${zoneCount === 1 ? "zona" : "zonas"}`}
                  </span>
                </div>
                <div className="item-actions">
                  <button
                    type="button"
                    className="button button-small button-secondary"
                    onClick={() => onOpenZones(camera.id)}
                    aria-label={`Ver e editar zonas da câmera ${camera.name}`}
                  >
                    <Icon name="polygon" size={15} /> Zonas
                  </button>
                  {writable && (
                    <>
                      <button
                        type="button"
                        className="icon-button cam-icon-button"
                        onClick={() => setFormCamera(camera)}
                        aria-label={`Editar câmera ${camera.name}`}
                        title="Editar"
                      >
                        <Icon name="edit" size={18} />
                      </button>
                      <button
                        type="button"
                        className="icon-button cam-icon-button"
                        onClick={() => setDeleting(camera)}
                        aria-label={`Excluir câmera ${camera.name}`}
                        title="Excluir"
                      >
                        <Icon name="trash" size={18} />
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {formCamera && (
        <CameraFormModal
          tenantId={tenantId}
          camera={formCamera === "new" ? null : formCamera}
          areas={areas}
          onClose={() => setFormCamera(null)}
          onSaved={() => {
            setFormCamera(null);
            onChanged();
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Excluir “${deleting.name}”?`}
          message="A câmera sai do cadastro e as zonas desenhadas nela deixam de valer. O agente edge para de reportar essa câmera."
          busy={deleteBusy}
          error={deleteError}
          onConfirm={() => void handleDelete()}
          onClose={() => setDeleting(null)}
        />
      )}
    </SectionShell>
  );
}

/** URL com credencial embutida: esquema://usuario:senha@host… */
const URL_WITH_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]+:[^/@\s]+@/i;

function CameraFormModal({
  tenantId,
  camera,
  areas,
  onClose,
  onSaved,
}: {
  tenantId: string;
  camera: Camera | null;
  areas: Area[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(camera?.name ?? "");
  const [areaId, setAreaId] = useState(camera?.areaId ?? "");
  const [mode, setMode] = useState<"host" | "url">("host");
  const [rtspHost, setRtspHost] = useState(camera?.rtspHost ?? "");
  const [rtspPath, setRtspPath] = useState(camera?.rtspPath ?? "");
  const [rtspUrl, setRtspUrl] = useState("");
  const [secretRef, setSecretRef] = useState(camera?.secretRef ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Dê um nome à câmera (ex.: Salão principal).");
    const input: Parameters<typeof createCamera>[1] = {
      name: name.trim(),
      areaId: areaId || null,
      secretRef: secretRef.trim() || null,
    };
    if (mode === "url") {
      const url = rtspUrl.trim();
      if (!url) return setError("Cole a URL RTSP da câmera.");
      if (URL_WITH_PASSWORD.test(url)) {
        return setError(
          "Essa URL tem usuário e senha embutidos — por segurança ela é recusada. Cole a URL sem a senha (rtsp://host/caminho) e informe o secretRef: a credencial fica só no agente edge, no salão.",
        );
      }
      if (!/^rtsps?:\/\//i.test(url)) {
        return setError("A URL precisa começar com rtsp:// (ou rtsps://).");
      }
      input.rtspUrl = url;
    } else {
      const host = rtspHost.trim();
      if (!host) return setError("Informe o host/IP da câmera na rede do salão.");
      if (/[\s/@]/.test(host) || host.includes("://")) {
        return setError(
          "Host inválido: informe só o IP ou nome da câmera (ex.: 192.168.1.50 ou 192.168.1.50:554), sem usuário, senha ou rtsp://.",
        );
      }
      input.rtspHost = host;
      const path = rtspPath.trim();
      input.rtspPath = path ? (path.startsWith("/") ? path : `/${path}`) : "/";
    }
    setBusy(true);
    setError(null);
    try {
      if (camera) {
        await updateCamera(tenantId, camera.id, input);
        toast("success", `Câmera “${input.name}” atualizada.`);
      } else {
        await createCamera(tenantId, input);
        toast(
          "success",
          `Câmera “${input.name}” cadastrada. Agora desenhe as zonas das mesas.`,
        );
      }
      onSaved();
    } catch (err) {
      // Inclui a recusa da API para URL com senha embutida.
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={camera ? `Editar câmera · ${camera.name}` : "Nova câmera"}
      onClose={onClose}
      wide
    >
      <form onSubmit={handleSubmit} className="form">
        <div className="form-row">
          <label className="field">
            <span>Nome</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
              placeholder="Ex.: Salão principal"
            />
          </label>
          <label className="field">
            <span>Área (opcional)</span>
            <select value={areaId} onChange={(e) => setAreaId(e.target.value)}>
              <option value="">Sem área</option>
              {areas.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="field">
          <span className="field-label">Endereço RTSP</span>
          <div className="segmented" role="group" aria-label="Como informar o endereço">
            <button
              type="button"
              className={mode === "host" ? "segmented-active" : ""}
              aria-pressed={mode === "host"}
              onClick={() => setMode("host")}
            >
              Host + caminho
            </button>
            <button
              type="button"
              className={mode === "url" ? "segmented-active" : ""}
              aria-pressed={mode === "url"}
              onClick={() => setMode("url")}
            >
              URL RTSP
            </button>
          </div>
        </div>

        {mode === "host" ? (
          <div className="form-row">
            <label className="field">
              <span>Host / IP</span>
              <input
                value={rtspHost}
                onChange={(e) => setRtspHost(e.target.value)}
                placeholder="192.168.1.50:554"
                autoComplete="off"
                spellCheck={false}
              />
              <small>Endereço da câmera na rede local do salão.</small>
            </label>
            <label className="field">
              <span>Caminho do stream</span>
              <input
                value={rtspPath}
                onChange={(e) => setRtspPath(e.target.value)}
                placeholder="/stream1"
                autoComplete="off"
                spellCheck={false}
              />
              <small>Confira no manual/app da câmera (ex.: /stream1, /live/ch00_0).</small>
            </label>
          </div>
        ) : (
          <label className="field">
            <span>URL RTSP (sem senha)</span>
            <input
              value={rtspUrl}
              onChange={(e) => setRtspUrl(e.target.value)}
              placeholder="rtsp://192.168.1.50:554/stream1"
              autoComplete="off"
              spellCheck={false}
            />
            <small>
              URL com usuário e senha embutidos é recusada — a credencial fica
              só no agente edge.
            </small>
          </label>
        )}

        <label className="field">
          <span>secretRef (opcional)</span>
          <input
            value={secretRef}
            onChange={(e) => setSecretRef(e.target.value)}
            placeholder="Ex.: camera-salao"
            autoComplete="off"
            spellCheck={false}
          />
          <small>
            Nome da credencial guardada no agente edge. Aqui vai só a
            referência — nunca a senha da câmera.
          </small>
        </label>

        <div className="alert alert-warning" role="note">
          <Icon name="lock" size={16} />
          <span>
            Privacidade: o vídeo é processado no salão pelo agente edge; o
            sistema guarda ocupação e alertas. Avise equipe e clientes e evite
            apontar para áreas privadas.
          </span>
        </div>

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
            {busy ? "Salvando…" : camera ? "Salvar câmera" : "Cadastrar câmera"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---- Editor de zonas ----

function roundPoint(point: ZonePoint): ZonePoint {
  return {
    x: Math.round(clamp(point.x, 0, 1) * 10000) / 10000,
    y: Math.round(clamp(point.y, 0, 1) * 10000) / 10000,
  };
}

function polygonPoints(polygon: ZonePoint[]): string {
  return polygon.map((p) => `${p.x * 100},${p.y * 100}`).join(" ");
}

function centroid(polygon: ZonePoint[]): ZonePoint {
  if (polygon.length === 0) return { x: 0.5, y: 0.5 };
  return {
    x: polygon.reduce((sum, p) => sum + p.x, 0) / polygon.length,
    y: polygon.reduce((sum, p) => sum + p.y, 0) / polygon.length,
  };
}

/** Salão genérico desenhado, para posicionar zonas sem snapshot real. */
function SalonPlaceholder() {
  const table = (cx: number, cy: number, r: number, key: string) => (
    <g key={key}>
      <circle cx={cx} cy={cy} r={r} className="zone-ph-table" />
      {[0, 90, 180, 270].map((angle) => {
        const rad = (angle * Math.PI) / 180;
        return (
          <circle
            key={angle}
            cx={cx + Math.cos(rad) * (r + 3.2)}
            cy={cy + Math.sin(rad) * (r + 3.2)}
            r={2.1}
            className="zone-ph-chair"
          />
        );
      })}
    </g>
  );
  return (
    <svg
      className="zone-placeholder"
      viewBox="0 0 160 90"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="0" y="0" width="160" height="90" className="zone-ph-floor" />
      <rect x="8" y="6" width="86" height="13" rx="3" className="zone-ph-counter" />
      <rect x="8" y="6" width="86" height="4" rx="2" className="zone-ph-counter-top" />
      <rect x="128" y="6" width="24" height="30" rx="3" className="zone-ph-kitchen" />
      <path d="M8 90 V58 a16 16 0 0 1 16 16" className="zone-ph-door" />
      <circle cx="148" cy="78" r="6" className="zone-ph-plant" />
      <circle cx="18" cy="34" r="4.5" className="zone-ph-plant" />
      {table(34, 42, 8, "a")}
      {table(66, 42, 8, "b")}
      {table(98, 42, 8, "c")}
      {table(50, 70, 9, "d")}
      {table(86, 70, 9, "e")}
      {table(122, 64, 8, "f")}
      <rect x="112" y="44" width="34" height="11" rx="3" className="zone-ph-table" />
    </svg>
  );
}

function ZoneEditorSection({
  tenantId,
  cameras,
  zones,
  tables,
  writable,
  error,
  selectedCameraId,
  onSelectCamera,
  onChanged,
  onRetry,
}: {
  tenantId: string;
  cameras: Camera[] | null;
  zones: CameraZone[] | null;
  tables: DiningTable[];
  writable: boolean;
  error?: string;
  selectedCameraId: string | null;
  onSelectCamera: (cameraId: string | null) => void;
  onChanged: () => void;
  onRetry: () => void;
}) {
  const toast = useToast();
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [snapshotInput, setSnapshotInput] = useState("");
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [snapshotFailed, setSnapshotFailed] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [draftClosed, setDraftClosed] = useState(false);
  const [draft, setDraft] = useState<ZonePoint[]>([]);
  const [draftTableId, setDraftTableId] = useState("");
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [editingPolygon, setEditingPolygon] = useState<ZonePoint[] | null>(null);
  const [editingTableId, setEditingTableId] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deletingZone, setDeletingZone] = useState<CameraZone | null>(null);
  const dragRef = useRef<{ kind: "draft" | "zone"; index: number } | null>(null);

  const camera =
    (cameras ?? []).find((c) => c.id === selectedCameraId) ??
    (cameras ?? [])[0] ??
    null;
  const cameraZones = useMemo(
    () => (zones ?? []).filter((z) => camera && z.cameraId === camera.id),
    [zones, camera],
  );
  const selectedZone =
    cameraZones.find((z) => z.id === selectedZoneId) ?? null;
  const tableLabel = useCallback(
    (tableId: string) =>
      tables.find((t) => t.id === tableId)?.label ?? "Mesa removida",
    [tables],
  );

  // Trocar de câmera limpa desenho/seleção/snapshot (snapshot é só da sessão).
  const cameraId = camera?.id;
  useEffect(() => {
    setDrawing(false);
    setDraft([]);
    setDraftClosed(false);
    setSelectedZoneId(null);
    setEditingPolygon(null);
    setDirty(false);
    setSnapshotUrl(null);
    setSnapshotInput("");
    setSnapshotFailed(false);
  }, [cameraId]);

  useEffect(() => {
    if (selectedZone) {
      setEditingPolygon(selectedZone.polygon.map((p) => ({ ...p })));
      setEditingTableId(selectedZone.tableId);
      setDirty(false);
    } else {
      setEditingPolygon(null);
    }
    // Ao trocar a zona selecionada (e quando ela aparece após criar +
    // recarregar), não a cada recarregamento com edição em andamento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedZoneId, selectedZone?.id]);

  function pointFromEvent(e: ReactPointerEvent): ZonePoint | null {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return roundPoint({
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    });
  }

  function handleCanvasPointerDown(e: ReactPointerEvent) {
    if (!writable || !drawing || draftClosed) return;
    const point = pointFromEvent(e);
    if (!point) return;
    // Clicar perto do primeiro vértice fecha o polígono.
    const first = draft[0];
    if (
      draft.length >= 3 &&
      first &&
      Math.hypot(point.x - first.x, point.y - first.y) < 0.035
    ) {
      setDraftClosed(true);
      return;
    }
    setDraft((current) => [...current, point]);
  }

  function moveVertex(
    kind: "draft" | "zone",
    index: number,
    point: ZonePoint,
  ) {
    if (kind === "draft") {
      setDraft((current) =>
        current.map((p, i) => (i === index ? point : p)),
      );
    } else {
      setEditingPolygon((current) =>
        current ? current.map((p, i) => (i === index ? point : p)) : current,
      );
      setDirty(true);
    }
  }

  function handleVertexPointerDown(
    e: ReactPointerEvent,
    kind: "draft" | "zone",
    index: number,
  ) {
    if (!writable) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { kind, index };
  }

  function handleVertexPointerMove(e: ReactPointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const point = pointFromEvent(e);
    if (point) moveVertex(drag.kind, drag.index, point);
  }

  async function handleVertexPointerUp() {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === "zone" && dirty) {
      await saveZoneAdjustments();
    }
  }

  function handleVertexKeyDown(
    e: ReactKeyboardEvent,
    kind: "draft" | "zone",
    index: number,
    point: ZonePoint,
  ) {
    if (!writable) return;
    const step = e.shiftKey ? 0.05 : 0.01;
    const moves: Record<string, ZonePoint> = {
      ArrowLeft: { x: point.x - step, y: point.y },
      ArrowRight: { x: point.x + step, y: point.y },
      ArrowUp: { x: point.x, y: point.y - step },
      ArrowDown: { x: point.x, y: point.y + step },
    };
    const next = moves[e.key];
    if (next) {
      e.preventDefault();
      moveVertex(kind, index, roundPoint(next));
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && kind === "draft") {
      e.preventDefault();
      setDraft((current) =>
        current.length > 1 ? current.filter((_, i) => i !== index) : current,
      );
    }
  }

  async function saveDraft() {
    if (!camera || draft.length < 3 || !draftTableId) return;
    setBusy(true);
    try {
      const zone = await createCameraZone(tenantId, {
        cameraId: camera.id,
        tableId: draftTableId,
        polygon: draft.map(roundPoint),
      });
      toast(
        "success",
        `Zona da ${tableLabel(draftTableId)} salva na câmera ${camera.name}.`,
      );
      setDraft([]);
      setDraftClosed(false);
      setDrawing(false);
      setSelectedZoneId(zone.id);
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveZoneAdjustments() {
    if (!selectedZone || !editingPolygon || editingPolygon.length < 3) return;
    setBusy(true);
    try {
      await updateCameraZone(tenantId, selectedZone.id, {
        tableId: editingTableId || selectedZone.tableId,
        polygon: editingPolygon.map(roundPoint),
      });
      setDirty(false);
      toast("success", "Zona atualizada.");
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteZone() {
    if (!deletingZone) return;
    setBusy(true);
    try {
      await deleteCameraZone(tenantId, deletingZone.id);
      toast("success", "Zona excluída.");
      if (selectedZoneId === deletingZone.id) setSelectedZoneId(null);
      setDeletingZone(null);
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function applySnapshot() {
    const url = snapshotInput.trim();
    if (!url) {
      setSnapshotUrl(null);
      setSnapshotFailed(false);
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      toast("error", "O snapshot precisa ser uma URL http(s) de imagem.");
      return;
    }
    setSnapshotFailed(false);
    setSnapshotUrl(url);
  }

  const draftPolygon = draft;
  const zonePolygonFor = (zone: CameraZone): ZonePoint[] =>
    zone.id === selectedZoneId && editingPolygon
      ? editingPolygon
      : zone.polygon;

  return (
    <SectionShell
      id="cameras-zonas"
      title="Zonas das mesas"
      icon="polygon"
      hint="Desenhe sobre a imagem da câmera a área de cada mesa: é ali que o edge conta as pessoas. Sem snapshot, use o salão desenhado como referência."
    >
      {error && !zones ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : !cameras || !zones ? (
        <SkeletonList rows={3} label="Carregando zonas…" />
      ) : cameras.length === 0 ? (
        <EmptyState
          icon="polygon"
          title="Cadastre uma câmera primeiro"
          message="As zonas são desenhadas sobre a imagem de cada câmera e vinculadas às mesas do salão."
        />
      ) : (
        <>
          <div className="filters zone-toolbar">
            <label className="field">
              <span>Câmera</span>
              <select
                value={camera?.id ?? ""}
                onChange={(e) => onSelectCamera(e.target.value)}
                aria-label="Câmera para editar as zonas"
              >
                {cameras.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field field-grow">
              <span>Snapshot da câmera (URL opcional)</span>
              <input
                value={snapshotInput}
                onChange={(e) => setSnapshotInput(e.target.value)}
                placeholder="https://…/snapshot.jpg"
                autoComplete="off"
                spellCheck={false}
              />
              <small>
                Só para desenhar por cima; a URL não é salva nem enviada à API.
              </small>
            </label>
            <button
              type="button"
              className="button button-secondary"
              onClick={applySnapshot}
            >
              Usar snapshot
            </button>
            {snapshotUrl && (
              <button
                type="button"
                className="button button-ghost"
                onClick={() => {
                  setSnapshotUrl(null);
                  setSnapshotInput("");
                  setSnapshotFailed(false);
                }}
              >
                Voltar ao desenho
              </button>
            )}
          </div>
          {snapshotFailed && (
            <div className="alert alert-warning" role="alert">
              <Icon name="alert" size={16} />
              <span>
                Não consegui carregar esse snapshot — mostrando o salão
                desenhado. Confira a URL (a câmera precisa estar acessível
                deste navegador).
              </span>
            </div>
          )}

          <div
            ref={canvasRef}
            className={`zone-canvas${drawing && !draftClosed ? " zone-canvas-drawing" : ""}`}
            role="img"
            aria-label={`Imagem ${snapshotUrl && !snapshotFailed ? "snapshot" : "desenhada"} da câmera ${camera?.name ?? ""} com ${cameraZones.length} ${cameraZones.length === 1 ? "zona" : "zonas"} de mesas`}
            onPointerDown={handleCanvasPointerDown}
          >
            {snapshotUrl && !snapshotFailed ? (
              <img
                className="zone-snapshot"
                src={snapshotUrl}
                referrerPolicy="no-referrer"
                alt=""
                decoding="async"
                draggable={false}
                onError={() => setSnapshotFailed(true)}
              />
            ) : (
              <SalonPlaceholder />
            )}
            <svg
              className="zone-overlay"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
              focusable="false"
            >
              {cameraZones.map((zone) => {
                const polygon = zonePolygonFor(zone);
                if (polygon.length < 3) return null;
                return (
                  <polygon
                    key={zone.id}
                    points={polygonPoints(polygon)}
                    className={`zone-shape${zone.id === selectedZoneId ? " zone-shape-selected" : ""}`}
                    vectorEffect="non-scaling-stroke"
                    onPointerDown={(e) => {
                      if (drawing) return;
                      e.stopPropagation();
                      setSelectedZoneId(zone.id);
                    }}
                  />
                );
              })}
              {draftPolygon.length >= 2 && (
                <polyline
                  points={polygonPoints(
                    draftClosed && draftPolygon[0]
                      ? [...draftPolygon, draftPolygon[0]]
                      : draftPolygon,
                  )}
                  className="zone-draft-line"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {draftClosed && draftPolygon.length >= 3 && (
                <polygon
                  points={polygonPoints(draftPolygon)}
                  className="zone-shape zone-shape-draft"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>

            {cameraZones.map((zone) => {
              const center = centroid(zonePolygonFor(zone));
              return (
                <button
                  key={`label-${zone.id}`}
                  type="button"
                  className={`zone-label${zone.id === selectedZoneId ? " zone-label-selected" : ""}`}
                  style={{ left: `${center.x * 100}%`, top: `${center.y * 100}%` }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setSelectedZoneId(zone.id)}
                  aria-label={`Selecionar zona da ${tableLabel(zone.tableId)}`}
                  aria-pressed={zone.id === selectedZoneId}
                >
                  {tableLabel(zone.tableId)}
                </button>
              );
            })}

            {writable &&
              selectedZone &&
              editingPolygon &&
              editingPolygon.map((point, index) => (
                <button
                  key={`vertex-${index}`}
                  type="button"
                  className="zone-vertex"
                  style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
                  aria-label={`Vértice ${index + 1} da zona da ${tableLabel(selectedZone.tableId)}. Arraste ou use as setas do teclado.`}
                  onPointerDown={(e) => handleVertexPointerDown(e, "zone", index)}
                  onPointerMove={handleVertexPointerMove}
                  onPointerUp={() => void handleVertexPointerUp()}
                  onKeyDown={(e) => handleVertexKeyDown(e, "zone", index, point)}
                >
                  <span aria-hidden="true" />
                </button>
              ))}
            {writable &&
              drawing &&
              draftPolygon.map((point, index) => (
                <button
                  key={`draft-vertex-${index}`}
                  type="button"
                  className={`zone-vertex zone-vertex-draft${index === 0 ? " zone-vertex-first" : ""}`}
                  style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
                  aria-label={`Ponto ${index + 1} do desenho${index === 0 ? " (primeiro)" : ""}. Arraste ou use as setas; Delete remove.`}
                  onPointerDown={(e) => handleVertexPointerDown(e, "draft", index)}
                  onPointerMove={handleVertexPointerMove}
                  onPointerUp={() => void handleVertexPointerUp()}
                  onKeyDown={(e) => handleVertexKeyDown(e, "draft", index, point)}
                >
                  <span aria-hidden="true" />
                </button>
              ))}
          </div>

          {writable ? (
            <div className="zone-controls">
              {!drawing ? (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={tables.length === 0}
                  title={
                    tables.length === 0
                      ? "Cadastre mesas no Salão antes de desenhar zonas"
                      : undefined
                  }
                  onClick={() => {
                    setDrawing(true);
                    setDraft([]);
                    setDraftClosed(false);
                    setSelectedZoneId(null);
                  }}
                >
                  <Icon name="polygon" size={16} /> Desenhar nova zona
                </button>
              ) : (
                <div className="zone-draft-panel" role="group" aria-label="Nova zona">
                  <p className="muted small-note">
                    {draftClosed
                      ? "Polígono fechado. Escolha a mesa e salve."
                      : `Clique na imagem para marcar os cantos da mesa (${draft.length} ${draft.length === 1 ? "ponto" : "pontos"}). Clique no primeiro ponto ou em “Fechar polígono” para terminar.`}
                  </p>
                  <div className="page-actions">
                    <label className="field field-inline">
                      <span>Mesa desta zona</span>
                      <select
                        value={draftTableId}
                        onChange={(e) => setDraftTableId(e.target.value)}
                        aria-label="Mesa vinculada à nova zona"
                      >
                        <option value="">Escolha a mesa…</option>
                        {tables
                          .filter((t) => t.active)
                          .map((table) => (
                            <option key={table.id} value={table.id}>
                              {table.label}
                            </option>
                          ))}
                      </select>
                    </label>
                    {!draftClosed ? (
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={draft.length < 3}
                        onClick={() => setDraftClosed(true)}
                      >
                        Fechar polígono
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => setDraftClosed(false)}
                      >
                        Continuar desenhando
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={draft.length === 0}
                      onClick={() => {
                        setDraft((current) => current.slice(0, -1));
                        setDraftClosed(false);
                      }}
                    >
                      Desfazer ponto
                    </button>
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() =>
                        setDraft((current) => [
                          ...current,
                          { x: 0.5, y: 0.5 },
                        ])
                      }
                    >
                      Adicionar ponto no centro
                    </button>
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={busy || draft.length < 3 || !draftTableId}
                      onClick={() => void saveDraft()}
                    >
                      {busy ? "Salvando…" : "Salvar zona"}
                    </button>
                    <button
                      type="button"
                      className="button button-ghost"
                      onClick={() => {
                        setDrawing(false);
                        setDraft([]);
                        setDraftClosed(false);
                      }}
                    >
                      Cancelar desenho
                    </button>
                  </div>
                </div>
              )}

              {selectedZone && !drawing && (
                <div className="zone-draft-panel" role="group" aria-label="Zona selecionada">
                  <p className="muted small-note">
                    Zona da <strong>{tableLabel(selectedZone.tableId)}</strong>{" "}
                    selecionada: arraste os vértices (ou foque um vértice e use
                    as setas; Shift anda mais rápido). Soltar salva.
                  </p>
                  <div className="page-actions">
                    <label className="field field-inline">
                      <span>Mesa vinculada</span>
                      <select
                        value={editingTableId}
                        onChange={(e) => {
                          setEditingTableId(e.target.value);
                          setDirty(true);
                        }}
                        aria-label="Mesa vinculada à zona selecionada"
                      >
                        {tables
                          .filter((t) => t.active || t.id === selectedZone.tableId)
                          .map((table) => (
                            <option key={table.id} value={table.id}>
                              {table.label}
                            </option>
                          ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={busy || !dirty}
                      onClick={() => void saveZoneAdjustments()}
                    >
                      {busy ? "Salvando…" : "Salvar ajustes"}
                    </button>
                    <button
                      type="button"
                      className="button button-secondary button-text-danger"
                      onClick={() => setDeletingZone(selectedZone)}
                    >
                      <Icon name="trash" size={15} /> Excluir zona
                    </button>
                    <button
                      type="button"
                      className="button button-ghost"
                      onClick={() => setSelectedZoneId(null)}
                    >
                      Desselecionar
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="muted small-note">
              Toque numa zona para ver a mesa vinculada. Só dono e gerente
              desenham ou alteram zonas.
            </p>
          )}

          {cameraZones.length === 0 ? (
            <p className="muted">
              Nenhuma zona nesta câmera ainda
              {writable ? " — desenhe a primeira com o botão acima." : "."}
            </p>
          ) : (
            <ul className="item-list zone-list" aria-label={`Zonas da câmera ${camera?.name ?? ""}`}>
              {cameraZones.map((zone) => (
                <li
                  key={zone.id}
                  className={`item-row${zone.id === selectedZoneId ? " zone-row-selected" : ""}`}
                >
                  <span className="alert-row-icon" aria-hidden="true">
                    <Icon name="polygon" size={19} />
                  </span>
                  <div className="item-main">
                    <strong>{tableLabel(zone.tableId)}</strong>
                    <span className="item-meta">
                      {zone.polygon.length} vértices · câmera {camera?.name}
                    </span>
                  </div>
                  <div className="item-actions">
                    <button
                      type="button"
                      className="button button-small button-secondary"
                      aria-pressed={zone.id === selectedZoneId}
                      onClick={() => setSelectedZoneId(zone.id)}
                    >
                      {writable ? "Editar" : "Ver"}
                    </button>
                    {writable && (
                      <button
                        type="button"
                        className="icon-button cam-icon-button"
                        aria-label={`Excluir zona da ${tableLabel(zone.tableId)}`}
                        title="Excluir zona"
                        onClick={() => setDeletingZone(zone)}
                      >
                        <Icon name="trash" size={18} />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {deletingZone && (
        <ConfirmDialog
          title={`Excluir a zona da ${tableLabel(deletingZone.tableId)}?`}
          message="O edge para de contar pessoas nessa área da imagem. A mesa e a câmera continuam cadastradas."
          busy={busy}
          onConfirm={() => void handleDeleteZone()}
          onClose={() => setDeletingZone(null)}
        />
      )}
    </SectionShell>
  );
}

// ---- Agente edge ----

function EdgeSection({
  tenantId,
  devices,
  writable,
  error,
  onChanged,
  onRetry,
}: {
  tenantId: string;
  devices: EdgeDevice[] | null;
  writable: boolean;
  error?: string;
  onChanged: () => void;
  onRetry: () => void;
}) {
  const toast = useToast();
  const now = useNow(5000);
  const [name, setName] = useState("");
  const [pairing, setPairing] = useState(false);
  const [newToken, setNewToken] = useState<{
    deviceName: string;
    token: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<EdgeDevice | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);

  async function handlePair(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setPairing(true);
    try {
      const { device, token } = await createEdgeDevice(tenantId, name.trim());
      setNewToken({ deviceName: device.name, token });
      setCopied(false);
      setName("");
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setPairing(false);
    }
  }

  async function handleCopyToken() {
    if (!newToken) return;
    const ok = await copyText(newToken.token);
    setCopied(ok);
    toast(
      ok ? "success" : "error",
      ok
        ? "Token copiado. Guarde num lugar seguro."
        : "Não consegui copiar — selecione o token e copie manualmente.",
    );
  }

  async function handleRevoke() {
    if (!revoking) return;
    setRevokeBusy(true);
    try {
      await deleteEdgeDevice(tenantId, revoking.id);
      toast("success", `Agente “${revoking.name}” revogado.`);
      setRevoking(null);
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setRevokeBusy(false);
    }
  }

  return (
    <SectionShell
      id="cameras-edge"
      title="Agente edge"
      icon="cpu"
      hint="Um computador ou mini-PC na rede do salão lê as câmeras e reporta ocupação e heartbeat. Pareie um agente para gerar o token de instalação."
    >
      {error && !devices ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : !devices ? (
        <SkeletonList rows={2} label="Carregando agentes edge…" />
      ) : devices.length === 0 ? (
        <EmptyState
          icon="cpu"
          title="Nenhum agente pareado"
          message={
            writable
              ? "Pareie o primeiro agente abaixo para conectar as câmeras de verdade. Enquanto isso, o simulador demonstra o fluxo."
              : "Quando dono ou gerente parear o agente do salão, ele aparece aqui."
          }
        />
      ) : (
        <ul className="item-list">
          {devices.map((device) => (
            <li key={device.id} className="item-row">
              <span className="alert-row-icon" aria-hidden="true">
                <Icon name="cpu" size={20} />
              </span>
              <div className="item-main">
                <strong>
                  {device.name}
                  {device.version && (
                    <span className="badge badge-role">v{device.version}</span>
                  )}
                </strong>
                <span className="item-meta">
                  {device.lastSeenAt
                    ? `Visto há ${formatElapsed(elapsedSecondsSince(device.lastSeenAt, now))} (${formatDateTime(device.lastSeenAt)})`
                    : "Ainda não conectou"}
                  {device.createdAt
                    ? ` · pareado em ${formatDateTime(device.createdAt)}`
                    : ""}
                </span>
              </div>
              {writable && (
                <button
                  type="button"
                  className="button button-small button-secondary button-text-danger"
                  onClick={() => setRevoking(device)}
                  aria-label={`Revogar agente ${device.name}`}
                >
                  Revogar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {writable && (
        <form onSubmit={handlePair} className="inline-form edge-pair-form">
          <label className="field field-grow">
            <span>Nome do agente</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Mini-PC do caixa"
              required
            />
            <small>Um nome que identifique onde ele está instalado.</small>
          </label>
          <button
            type="submit"
            className="button button-primary"
            disabled={pairing || !name.trim()}
          >
            <Icon name="plus" size={16} />
            {pairing ? "Pareando…" : "Parear agente"}
          </button>
        </form>
      )}

      {newToken && (
        <div className="edge-token-panel" role="alert">
          <h3>
            <Icon name="lock" size={18} /> Token do agente “{newToken.deviceName}”
          </h3>
          <p>
            <strong>Este token aparece uma única vez.</strong> Copie agora e
            guarde num lugar seguro — se perder, revogue o agente e pareie de
            novo. Não compartilhe: quem tem o token reporta como o seu salão.
          </p>
          <div className="edge-token-row">
            <input
              className="inline-input edge-token-input"
              value={newToken.token}
              readOnly
              aria-label="Token do agente edge (mostrado uma única vez)"
              onFocus={(e) => e.target.select()}
            />
            <button
              type="button"
              className="button button-primary"
              onClick={() => void handleCopyToken()}
            >
              <Icon name={copied ? "check" : "copy"} size={16} />
              {copied ? "Copiado" : "Copiar token"}
            </button>
          </div>
          <ol className="edge-instructions">
            <li>
              Instale o agente edge num computador/mini-PC ligado na{" "}
              <strong>mesma rede das câmeras</strong> do salão.
            </li>
            <li>
              Configure as variáveis de ambiente do agente:
              <code className="edge-code">
                OLHO_CERTO_API_URL={API_URL}
                {"\n"}OLHO_CERTO_EDGE_TOKEN={newToken.token}
              </code>
            </li>
            <li>
              As senhas das câmeras ficam só nesse computador, nas variáveis
              que o <em>secretRef</em> de cada câmera referencia — nunca no
              Olho Certo.
            </li>
            <li>
              Inicie o agente: ele aparece como “visto há pouco” aqui e as
              câmeras ganham status online.
            </li>
          </ol>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setNewToken(null)}
          >
            Já guardei o token
          </button>
        </div>
      )}

      {revoking && (
        <ConfirmDialog
          title={`Revogar “${revoking.name}”?`}
          message="O token desse agente para de funcionar na hora: as câmeras dele ficam sem sinal até parear outro agente."
          confirmLabel="Revogar"
          busyLabel="Revogando…"
          busy={revokeBusy}
          onConfirm={() => void handleRevoke()}
          onClose={() => setRevoking(null)}
        />
      )}
    </SectionShell>
  );
}

// ---- Regras de alerta ----

const RULE_DEFAULTS: Record<
  AlertRule["type"],
  { thresholdMinutes: number; severity: AlertSeverity }
> = {
  mesa_vaga: { thresholdMinutes: 5, severity: "warning" },
  esperando_atendimento: { thresholdMinutes: 10, severity: "warning" },
  esperando_pedido: { thresholdMinutes: 15, severity: "warning" },
  mesa_ociosa: { thresholdMinutes: 30, severity: "info" },
  conta_pedida_sem_pagamento: { thresholdMinutes: 10, severity: "warning" },
  camera_offline: { thresholdMinutes: 5, severity: "critical" },
  salao_cheio: { thresholdMinutes: 90, severity: "warning" },
};

function mergeRules(rules: AlertRule[] | null): AlertRule[] {
  return ALERT_TYPE_ORDER.map((type) => {
    const found = (rules ?? []).find((r) => r.type === type);
    return (
      found ?? {
        type,
        enabled: false,
        thresholdMinutes: RULE_DEFAULTS[type].thresholdMinutes,
        severity: RULE_DEFAULTS[type].severity,
      }
    );
  });
}

function RulesSection({
  tenantId,
  rules,
  writable,
  error,
  onChanged,
  onRetry,
}: {
  tenantId: string;
  rules: AlertRule[] | null;
  writable: boolean;
  error?: string;
  onChanged: () => void;
  onRetry: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<AlertRule[]>(() => mergeRules(rules));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Recarregamentos (SSE) não atropelam uma edição em andamento.
  useEffect(() => {
    if (!dirty) setDraft(mergeRules(rules));
  }, [rules, dirty]);

  function patch(type: AlertRule["type"], change: Partial<AlertRule>) {
    setDraft((current) =>
      current.map((rule) => (rule.type === type ? { ...rule, ...change } : rule)),
    );
    setDirty(true);
    setSaveError(null);
  }

  async function handleSave() {
    for (const rule of draft) {
      const max = rule.type === "salao_cheio" ? 100 : 24 * 60;
      if (
        !Number.isInteger(rule.thresholdMinutes) ||
        rule.thresholdMinutes < 1 ||
        rule.thresholdMinutes > max
      ) {
        setSaveError(
          rule.type === "salao_cheio"
            ? "“Salão cheio” precisa de um percentual entre 1 e 100."
            : `“${ALERT_TYPE_LABELS[rule.type]}” precisa de um limiar entre 1 e ${max} minutos.`,
        );
        return;
      }
    }
    setSaving(true);
    setSaveError(null);
    try {
      await updateAlertRules(tenantId, draft);
      setDirty(false);
      toast("success", "Regras de alerta salvas.");
      onChanged();
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionShell
      id="cameras-regras"
      title="Regras de alerta"
      icon="sliders"
      hint="Ligue o que faz sentido para a casa e ajuste limiar e severidade. Em “Salão cheio”, o limiar é o percentual de mesas com gente."
      actions={
        writable ? (
          <button
            type="button"
            className="button button-primary button-small"
            disabled={!dirty || saving}
            onClick={() => void handleSave()}
          >
            {saving ? "Salvando…" : dirty ? "Salvar regras" : "Regras salvas"}
          </button>
        ) : undefined
      }
    >
      {error && !rules ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : !rules ? (
        <SkeletonList rows={4} label="Carregando regras…" />
      ) : (
        <>
          <ul className="item-list rule-list">
            {draft.map((rule) => {
              const isPercent = rule.type === "salao_cheio";
              return (
                <li
                  key={rule.type}
                  className={`item-row rule-row${rule.enabled ? "" : " rule-row-off"}`}
                >
                  <div className="item-main">
                    <strong>
                      {ALERT_TYPE_LABELS[rule.type]}
                      <SeverityBadge severity={rule.severity} />
                    </strong>
                    <span className="item-meta">
                      {ALERT_TYPE_DESCRIPTIONS[rule.type]}
                    </span>
                  </div>
                  <div className="rule-controls">
                    <label className="field rule-threshold">
                      <span>{isPercent ? "Percentual" : "Limiar"}</span>
                      <span className="rule-threshold-input">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={isPercent ? 100 : 1440}
                          step={1}
                          value={rule.thresholdMinutes}
                          disabled={!writable}
                          aria-label={`Limiar de ${ALERT_TYPE_LABELS[rule.type]} em ${isPercent ? "por cento das mesas" : "minutos"}`}
                          onChange={(e) => {
                            // Campo vazio/ inválido não vira 0 (a API
                            // rejeitaria salao_cheio e o valor sumia).
                            const parsed = Number.parseInt(
                              e.target.value, 10);
                            if (!Number.isInteger(parsed)) return;
                            patch(rule.type, {
                              thresholdMinutes: Math.min(
                                isPercent ? 100 : 1440,
                                Math.max(1, parsed)),
                            });
                          }}
                        />
                        <span aria-hidden="true">{isPercent ? "%" : "min"}</span>
                      </span>
                    </label>
                    <label className="field rule-severity">
                      <span>Severidade</span>
                      <select
                        value={rule.severity}
                        disabled={!writable}
                        aria-label={`Severidade de ${ALERT_TYPE_LABELS[rule.type]}`}
                        onChange={(e) =>
                          patch(rule.type, {
                            severity: e.target.value as AlertSeverity,
                          })
                        }
                      >
                        {(Object.keys(ALERT_SEVERITY_LABELS) as AlertSeverity[]).map(
                          (severity) => (
                            <option key={severity} value={severity}>
                              {ALERT_SEVERITY_LABELS[severity]}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <Switch
                      checked={rule.enabled}
                      disabled={!writable}
                      label={rule.enabled ? "Ligada" : "Desligada"}
                      onChange={(enabled) => patch(rule.type, { enabled })}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          {saveError && (
            <div className="alert alert-error" role="alert">
              {saveError}
            </div>
          )}
          {writable && dirty && (
            <p className="muted small-note" role="status">
              Você tem alterações não salvas nas regras.
            </p>
          )}
        </>
      )}
    </SectionShell>
  );
}

// ---- Simulador de teste ----

function SimulatorSection({
  tenantId,
  tables,
  cameras,
  writable,
  onDone,
}: {
  tenantId: string;
  tables: DiningTable[];
  cameras: Camera[];
  writable: boolean;
  onDone: () => void;
}) {
  const toast = useToast();
  const activeTables = tables.filter((t) => t.active);
  const [tableId, setTableId] = useState("");
  const [people, setPeople] = useState(2);
  const [cameraId, setCameraId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!tableId && activeTables[0]) setTableId(activeTables[0].id);
    if (!cameraId && cameras[0]) setCameraId(cameras[0].id);
  }, [activeTables, cameras, tableId, cameraId]);

  async function run(key: string, action: () => Promise<void>, success: string) {
    setBusy(key);
    try {
      await action();
      toast("success", success);
      onDone();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const selectedTable = activeTables.find((t) => t.id === tableId);
  const selectedCamera = cameras.find((c) => c.id === cameraId);

  return (
    <section
      className="card cameras-section simulator-section"
      id="cameras-simulador"
      aria-label="Simulador de teste"
    >
      <div className="card-head-row">
        <div>
          <h2>
            <Icon name="flask" size={20} /> Simulador{" "}
            <span className="badge badge-sandbox">
              <Icon name="flask" size={13} /> Sandbox — dados simulados
            </span>
          </h2>
          <p className="muted small-note">
            Para demonstrar e testar sem hardware: ocupe uma mesa ou derrube
            uma câmera e veja ocupação, alertas, badge do menu e PDV reagirem.
            Leituras simuladas vêm marcadas como “Simulado”.
          </p>
        </div>
      </div>

      {!writable ? (
        <p className="muted">
          Só dono e gerente usam o simulador (ele mexe na ocupação e no status
          das câmeras).
        </p>
      ) : (
        <div className="simulator-grid">
          <div className="simulator-box">
            <h3>
              <Icon name="users" size={17} /> Ocupação simulada
            </h3>
            {activeTables.length === 0 ? (
              <p className="muted">Cadastre mesas no Salão para simular ocupação.</p>
            ) : (
              <>
                <label className="field">
                  <span>Mesa</span>
                  <select
                    value={tableId}
                    onChange={(e) => setTableId(e.target.value)}
                    aria-label="Mesa para simular ocupação"
                  >
                    {activeTables.map((table) => (
                      <option key={table.id} value={table.id}>
                        {table.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="field">
                  <span className="field-label">Pessoas</span>
                  <QtyStepper
                    value={people}
                    onChange={setPeople}
                    min={1}
                    max={20}
                    label="pessoas simuladas"
                  />
                </div>
                <div className="page-actions">
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={!tableId || busy !== null}
                    onClick={() =>
                      void run(
                        "occupy",
                        () => simulateOccupancy(tenantId, tableId, people),
                        `${selectedTable?.label ?? "Mesa"} simulada com ${people} ${people === 1 ? "pessoa" : "pessoas"}.`,
                      )
                    }
                  >
                    {busy === "occupy" ? "Simulando…" : `Ocupar com ${people}`}
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={!tableId || busy !== null}
                    onClick={() =>
                      void run(
                        "free",
                        () => simulateOccupancy(tenantId, tableId, 0),
                        `${selectedTable?.label ?? "Mesa"} liberada na simulação.`,
                      )
                    }
                  >
                    {busy === "free" ? "Liberando…" : "Liberar mesa"}
                  </button>
                </div>
                <p className="muted small-note">
                  Mesa com gente e sem comanda aberta pode disparar “Mesa vaga”
                  conforme a regra.
                </p>
              </>
            )}
          </div>

          <div className="simulator-box">
            <h3>
              <Icon name="camera" size={17} /> Câmera simulada
            </h3>
            {cameras.length === 0 ? (
              <p className="muted">Cadastre uma câmera para simular queda e retorno.</p>
            ) : (
              <>
                <label className="field">
                  <span>Câmera</span>
                  <select
                    value={cameraId}
                    onChange={(e) => setCameraId(e.target.value)}
                    aria-label="Câmera para simular queda ou retorno"
                  >
                    {cameras.map((camera) => (
                      <option key={camera.id} value={camera.id}>
                        {camera.name} ({CAMERA_STATUS_LABELS[camera.status]})
                      </option>
                    ))}
                  </select>
                </label>
                <div className="page-actions">
                  <button
                    type="button"
                    className="button button-secondary button-text-danger"
                    disabled={!cameraId || busy !== null}
                    onClick={() =>
                      void run(
                        "down",
                        () => simulateCamera(tenantId, cameraId, "offline"),
                        `Câmera ${selectedCamera?.name ?? ""} derrubada na simulação.`,
                      )
                    }
                  >
                    <Icon name="camera-off" size={16} />
                    {busy === "down" ? "Derrubando…" : "Derrubar câmera"}
                  </button>
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={!cameraId || busy !== null}
                    onClick={() =>
                      void run(
                        "up",
                        () => simulateCamera(tenantId, cameraId, "online"),
                        `Câmera ${selectedCamera?.name ?? ""} religada na simulação.`,
                      )
                    }
                  >
                    <Icon name="camera" size={16} />
                    {busy === "up" ? "Religando…" : "Religar câmera"}
                  </button>
                </div>
                <p className="muted small-note">
                  Câmera fora do ar pode disparar “Câmera offline” conforme a
                  regra e o limiar.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
