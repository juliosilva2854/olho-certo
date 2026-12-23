// Alertas do salão em nível de shell: alimenta o badge do menu, o
// indicador no mapa do PDV, o card do dashboard e os toasts de
// alert.created (só warning/critical, sem repetir o mesmo alerta).
// A central completa fica na tela Câmeras e Alertas; aqui só os
// alertas em aberto (ativos + reconhecidos).

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { errorMessage } from "./api";
import { useAuth } from "./auth";
import { useToast } from "./components";
import type { IconName } from "./icons";
import { useTenantEvents, type TenantEvent } from "./realtime";
import { listAlerts } from "./resources";
import {
  ALERT_SEVERITY_LABELS,
  ALERT_SEVERITY_WEIGHT,
  ALERT_TYPE_LABELS,
  type AlertSeverity,
  type AlertType,
  type SalonAlert,
} from "./types";

/** Ícone por severidade — nunca só cor para distinguir. */
export function alertSeverityIcon(severity: AlertSeverity): IconName {
  if (severity === "critical") return "alert";
  if (severity === "warning") return "bell";
  return "info";
}

/** Ativos primeiro; dentro do grupo, severidade maior e mais antigo antes. */
export function sortAlerts(alerts: SalonAlert[]): SalonAlert[] {
  const statusWeight = (a: SalonAlert) =>
    a.status === "active" ? 0 : a.status === "acknowledged" ? 1 : 2;
  return [...alerts].sort(
    (a, b) =>
      statusWeight(a) - statusWeight(b) ||
      ALERT_SEVERITY_WEIGHT[b.severity] - ALERT_SEVERITY_WEIGHT[a.severity] ||
      Date.parse(a.createdAt || "") - Date.parse(b.createdAt || ""),
  );
}

interface AlertsState {
  /** Ativos + reconhecidos, já ordenados para exibição. */
  openAlerts: SalonAlert[];
  activeCount: number;
  acknowledgedCount: number;
  criticalCount: number;
  /** Alertas em aberto por mesa (indicador no PDV). */
  alertsByTable: Map<string, SalonAlert[]>;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

const EMPTY: AlertsState = {
  openAlerts: [],
  activeCount: 0,
  acknowledgedCount: 0,
  criticalCount: 0,
  alertsByTable: new Map(),
  loading: false,
  error: null,
  reload: () => undefined,
};

const AlertsContext = createContext<AlertsState>(EMPTY);

export function useSalonAlerts(): AlertsState {
  return useContext(AlertsContext);
}

/** Extrai o alerta do payload SSE (aninhado em `alert` ou plano). */
function parseAlertPayload(data: Record<string, unknown>): {
  id: string | null;
  type: AlertType | null;
  severity: AlertSeverity | null;
  message: string;
  tableLabel: string | null;
} {
  const raw =
    data.alert && typeof data.alert === "object"
      ? (data.alert as Record<string, unknown>)
      : data;
  const severity =
    raw.severity === "warning" || raw.severity === "critical"
      ? raw.severity
      : raw.severity === "info"
        ? "info"
        : null;
  const type =
    typeof raw.type === "string" && raw.type in ALERT_TYPE_LABELS
      ? (raw.type as AlertType)
      : null;
  const tableLabel =
    typeof raw.tableLabel === "string"
      ? raw.tableLabel
      : typeof data.tableLabel === "string"
        ? data.tableLabel
        : null;
  return {
    id:
      typeof raw.id === "string"
        ? raw.id
        : typeof raw.alertId === "string"
          ? raw.alertId
          : typeof data.alertId === "string"
            ? data.alertId
            : null,
    type,
    severity,
    message: typeof raw.message === "string" ? raw.message : "",
    tableLabel,
  };
}

export function AlertsProvider({ children }: { children: ReactNode }) {
  const { activeTenant, activeTenantSuspended } = useAuth();
  const toast = useToast();
  const tenantId =
    activeTenant && !activeTenantSuspended ? activeTenant.id : undefined;

  const [openAlerts, setOpenAlerts] = useState<SalonAlert[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastLoadAt = useRef(0);
  const toastedIds = useRef<Set<string>>(new Set());
  const toastTimes = useRef<number[]>([]);

  const load = useCallback(
    async (force = false) => {
      if (!tenantId) return;
      const now = Date.now();
      // Eventos do tenant são frequentes (comanda, item…): o badge não
      // precisa recarregar a cada um. alert.* força na hora.
      if (!force && now - lastLoadAt.current < 4000) return;
      lastLoadAt.current = now;
      setLoading(true);
      try {
        const [active, acknowledged] = await Promise.all([
          listAlerts(tenantId, "active"),
          listAlerts(tenantId, "acknowledged"),
        ]);
        const byId = new Map<string, SalonAlert>();
        for (const alert of [...active, ...acknowledged]) {
          if (alert.status !== "resolved") byId.set(alert.id, alert);
        }
        setOpenAlerts(sortAlerts([...byId.values()]));
        setError(null);
      } catch (err) {
        // Badge/card degradam em silêncio: a tela de alertas mostra o erro.
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [tenantId],
  );

  useEffect(() => {
    setOpenAlerts([]);
    setError(null);
    toastedIds.current.clear();
    lastLoadAt.current = 0;
    void load(true);
  }, [load]);

  const handleEvent = useCallback(
    (event: TenantEvent) => {
      if (event.type === "alert.updated") {
        void load(true);
        return;
      }
      if (event.type !== "alert.created") return;
      void load(true);
      const alert = parseAlertPayload(event.data);
      // Sem spam: informativo não vira toast.
      if (alert.severity !== "warning" && alert.severity !== "critical") {
        return;
      }
      const key = alert.id ?? `${alert.type ?? "alerta"}:${alert.message}`;
      if (toastedIds.current.has(key)) return;
      toastedIds.current.add(key);
      // Rajada de alertas: no máximo 3 toasts em 15s (o badge conta todos).
      const now = Date.now();
      toastTimes.current = toastTimes.current.filter((t) => now - t < 15_000);
      if (toastTimes.current.length >= 3) return;
      toastTimes.current.push(now);

      const title = alert.type
        ? ALERT_TYPE_LABELS[alert.type]
        : "Novo alerta";
      const where = alert.tableLabel ? ` — ${alert.tableLabel}` : "";
      const detail = alert.message ? `: ${alert.message}` : "";
      toast(
        alert.severity === "critical" ? "error" : "warning",
        `${ALERT_SEVERITY_LABELS[alert.severity]} · ${title}${where}${detail}`,
      );
    },
    [load, toast],
  );

  useTenantEvents(tenantId, {
    onRefresh: () => void load(false),
    onEvent: handleEvent,
  });

  const value = useMemo<AlertsState>(() => {
    const alertsByTable = new Map<string, SalonAlert[]>();
    for (const alert of openAlerts) {
      if (!alert.tableId) continue;
      const list = alertsByTable.get(alert.tableId) ?? [];
      list.push(alert);
      alertsByTable.set(alert.tableId, list);
    }
    return {
      openAlerts,
      activeCount: openAlerts.filter((a) => a.status === "active").length,
      acknowledgedCount: openAlerts.filter(
        (a) => a.status === "acknowledged",
      ).length,
      criticalCount: openAlerts.filter(
        (a) => a.status === "active" && a.severity === "critical",
      ).length,
      alertsByTable,
      loading,
      error,
      reload: () => void load(true),
    };
  }, [openAlerts, loading, error, load]);

  return <AlertsContext.Provider value={value}>{children}</AlertsContext.Provider>;
}
