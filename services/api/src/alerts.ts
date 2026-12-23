/**
 * Motor de alertas do salão (servidor).
 *
 * Cruza a ocupação vinda das câmeras (eventos do edge/simulador:
 * contagem de pessoas por mesa) com o estado real do PDV/KDS
 * (comandas, itens, status da mesa) e mantém a tabela `alerts`:
 * cria quando a condição aparece, resolve sozinho quando ela some.
 * É a versão autoritativa das regras que nasceram puras em
 * services/camera-edge/alerts.py — o edge só publica ocupação; quem
 * decide alerta é aqui, onde estão comanda e KDS.
 *
 * Avaliação: por evento (ingestão do edge/simulador e mudanças de
 * comanda/item/mesa disparam evaluateAlerts via hook em app.ts) +
 * varredura periódica configurável (env ALERT_SCAN_SECONDS; 0
 * desliga — nos testes fica desligada e o relógio é injetado).
 *
 * Dedupe: um alerta aberto (active/acknowledged) por tipo+mesa (ou
 * tipo+câmera; salao_cheio é por tenant). Ack sem silêncio mantém o
 * alerta acknowledged enquanto a condição persistir. Ack COM
 * silêncio (silenceMinutes): expirado o prazo e persistindo a
 * condição, o MESMO alerta volta para active (não cria outro) e
 * emite alert.updated. Resolve manual com a condição ainda presente
 * recria um alerta novo na próxima avaliação.
 *
 * ATENÇÃO — salao_cheio: `thresholdMinutes` NÃO é tempo nessa regra;
 * é o PERCENTUAL (1–100) de mesas ativas com gente que dispara o
 * alerta (default 90 = 90%). O campo mantém o nome do contrato.
 *
 * estoque_baixo (fase 6): um alerta por insumo ativo com estoque
 * <= mínimo configurado no insumo (ou negativo); thresholdMinutes
 * não se aplica (default 0) — enabled/severity são configuráveis
 * como nas outras regras. Resolve sozinho quando a entrada de
 * mercadoria/ajuste repõe o estoque acima do mínimo.
 */
import type { EventBus } from "./events.js";
import {
  ALERT_TYPES,
  type AlertRuleSetting, type AlertType, type Store, type TenantAlert,
} from "./store.js";

/** Defaults sensatos quando o tenant não configurou a regra. */
export const DEFAULT_ALERT_RULES: AlertRuleSetting[] = [
  { type: "mesa_vaga", enabled: true, thresholdMinutes: 10, severity: "info" },
  { type: "esperando_atendimento", enabled: true, thresholdMinutes: 5, severity: "warning" },
  { type: "esperando_pedido", enabled: true, thresholdMinutes: 15, severity: "warning" },
  { type: "mesa_ociosa", enabled: true, thresholdMinutes: 30, severity: "info" },
  { type: "conta_pedida_sem_pagamento", enabled: true, thresholdMinutes: 5, severity: "warning" },
  { type: "camera_offline", enabled: true, thresholdMinutes: 3, severity: "critical" },
  // thresholdMinutes aqui é percentual de mesas com gente (ver topo).
  { type: "salao_cheio", enabled: true, thresholdMinutes: 90, severity: "info" },
  // thresholdMinutes não se aplica: o limiar é o estoque mínimo do insumo.
  { type: "estoque_baixo", enabled: true, thresholdMinutes: 0, severity: "warning" },
];

/** Lista completa dos 8 tipos: defaults mesclados com o configurado. */
export function mergeAlertRules(
  stored: AlertRuleSetting[],
): AlertRuleSetting[] {
  const byType = new Map(stored.map((r) => [r.type, r]));
  return ALERT_TYPES.map((type) => {
    const fallback = DEFAULT_ALERT_RULES.find((r) => r.type === type)!;
    const rule = byType.get(type);
    return rule ? { ...rule } : { ...fallback };
  });
}

interface DesiredAlert {
  type: AlertType;
  tableId: string | null;
  cameraId: string | null;
  ingredientId: string | null;
  severity: AlertRuleSetting["severity"];
  message: string;
}

const keyOf = (a: {
  type: AlertType; tableId: string | null; cameraId: string | null;
  ingredientId?: string | null;
}) => `${a.type}:${a.tableId ?? ""}:${a.cameraId ?? ""}:` +
  `${a.ingredientId ?? ""}`;

const minutesBetween = (from: Date, now: Date) =>
  (now.getTime() - from.getTime()) / 60_000;
const fmtMin = (min: number) => `${Math.max(0, Math.floor(min))} min`;

/**
 * Avalia as 8 regras para um tenant no instante `now` (injetável —
 * testes usam relógio falso, sem esperar tempo real) e reconcilia a
 * tabela de alertas, emitindo alert.created/alert.updated no SSE.
 * Tenant inexistente/suspenso: não faz nada (dados preservados).
 * Devolve os alertas abertos após a avaliação.
 */
export async function evaluateAlerts(
  store: Store,
  tenantId: string,
  now: Date = new Date(),
  events?: EventBus,
): Promise<TenantAlert[]> {
  const tenant = await store.getTenant(tenantId);
  if (!tenant || tenant.status === "suspended") return [];

  const [storedRules, tables, occupancy, cameras, openOrders,
         ingredients] =
    await Promise.all([
      store.listAlertRules(tenantId),
      store.listTables(tenantId, {}),
      store.getOccupancyStates(tenantId),
      store.listCameras(tenantId),
      store.listOrders(tenantId, "open"),
      store.listIngredients(tenantId),
    ]);
  const rules = new Map(
    mergeAlertRules(storedRules).map((r) => [r.type, r]));
  const rule = (type: AlertType) => rules.get(type)!;

  const tableById = new Map(tables.map((t) => [t.id, t]));
  const occupancyByTable = new Map(occupancy.map((o) => [o.tableId, o]));

  // Comandas abertas de mesa com itens (PDV/KDS reais).
  const orderByTable = new Map<string, {
    openedAt: Date;
    billRequestedAt: Date | null;
    items: Array<{ status: string; createdAt: Date }>;
  }>();
  // Sessão da mesa (0011): raiz + comandas individuais agregam —
  // itens de todas, abertura mais antiga, conta pedida mais antiga.
  for (const view of openOrders) {
    if (!view.order.tableId) continue; // balcão/delivery: sem mesa
    const detail = await store.getOrder(tenantId, view.order.id);
    if (!detail) continue;
    const items = detail.items
      .filter((i) => i.status !== "cancelled")
      .map((i) => ({ status: i.status, createdAt: i.createdAt }));
    const existing = orderByTable.get(view.order.tableId);
    if (!existing) {
      orderByTable.set(view.order.tableId, {
        openedAt: detail.order.openedAt,
        billRequestedAt: detail.order.billRequestedAt,
        items,
      });
    } else {
      existing.openedAt = existing.openedAt <= detail.order.openedAt
        ? existing.openedAt : detail.order.openedAt;
      const bill = detail.order.billRequestedAt;
      if (bill && (!existing.billRequestedAt ||
          bill < existing.billRequestedAt))
        existing.billRequestedAt = bill;
      existing.items.push(...items);
    }
  }

  const desired: DesiredAlert[] = [];
  const push = (
    type: AlertType, tableId: string | null, cameraId: string | null,
    message: string, ingredientId: string | null = null,
  ) => desired.push({
    type, tableId, cameraId, ingredientId,
    severity: rule(type).severity, message,
  });

  for (const table of tables) {
    if (!table.active) continue;
    const occ = occupancyByTable.get(table.id);
    const order = orderByTable.get(table.id);
    const label = table.label;

    // mesa_vaga: zona livre há limiar, mas a mesa consta ocupada
    // (comanda aberta ou status de atendimento) sem ninguém — dá
    // para liberar/conferir. Sem dado de ocupação, não opina.
    if (rule("mesa_vaga").enabled && occ && occ.people === 0 &&
        (order || ["occupied", "waiting_service", "waiting_order",
                    "bill_requested"].includes(table.status))) {
      const emptyMin = minutesBetween(occ.since, now);
      if (emptyMin >= rule("mesa_vaga").thresholdMinutes)
        push("mesa_vaga", table.id, null,
          `Mesa ${label} sem ninguém há ${fmtMin(emptyMin)}, ` +
          "mas consta ocupada");
    }

    // esperando_atendimento: gente na mesa sem comanda aberta.
    if (rule("esperando_atendimento").enabled && occ && occ.people > 0 &&
        !order) {
      const waitingMin = minutesBetween(occ.since, now);
      if (waitingMin >= rule("esperando_atendimento").thresholdMinutes)
        push("esperando_atendimento", table.id, null,
          `Mesa ${label} com ${occ.people} pessoa(s) há ` +
          `${fmtMin(waitingMin)} sem comanda aberta`);
    }

    if (order) {
      // esperando_pedido: item pending/preparing além do limiar
      // (idade desde o lançamento do item mais antigo na fila).
      if (rule("esperando_pedido").enabled) {
        const waiting = order.items.filter(
          (i) => i.status === "pending" || i.status === "preparing");
        if (waiting.length > 0) {
          const oldest = waiting.reduce(
            (a, b) => (a.createdAt <= b.createdAt ? a : b));
          const waitMin = minutesBetween(oldest.createdAt, now);
          if (waitMin >= rule("esperando_pedido").thresholdMinutes)
            push("esperando_pedido", table.id, null,
              `Mesa ${label} esperando pedido há ${fmtMin(waitMin)}`);
        }
      }

      // mesa_ociosa: comanda aberta, gente presente, nenhum item
      // novo há limiar (conta pedida tem regra própria).
      if (rule("mesa_ociosa").enabled && occ && occ.people > 0 &&
          !order.billRequestedAt && table.status !== "bill_requested") {
        const lastActivity = order.items.length > 0
          ? order.items.reduce(
              (a, b) => (a.createdAt >= b.createdAt ? a : b)).createdAt
          : order.openedAt;
        const idleMin = minutesBetween(lastActivity, now);
        if (idleMin >= rule("mesa_ociosa").thresholdMinutes)
          push("mesa_ociosa", table.id, null,
            `Mesa ${label} sem consumo novo há ${fmtMin(idleMin)}`);
      }

      // conta_pedida_sem_pagamento: comanda pedindo conta há limiar.
      if (rule("conta_pedida_sem_pagamento").enabled &&
          order.billRequestedAt) {
        const billMin = minutesBetween(order.billRequestedAt, now);
        if (billMin >=
            rule("conta_pedida_sem_pagamento").thresholdMinutes)
          push("conta_pedida_sem_pagamento", table.id, null,
            `Mesa ${label} pediu a conta há ${fmtMin(billMin)} ` +
            "e ainda não pagou");
      }
    } else if (rule("conta_pedida_sem_pagamento").enabled &&
               table.status === "bill_requested") {
      // Conta pedida sem comanda (ex.: chamada pelo QR): o relógio é
      // o updatedAt da mesa (quando o status mudou).
      const billMin = minutesBetween(table.updatedAt, now);
      if (billMin >= rule("conta_pedida_sem_pagamento").thresholdMinutes)
        push("conta_pedida_sem_pagamento", table.id, null,
          `Mesa ${label} pediu a conta há ${fmtMin(billMin)} ` +
          "e ainda não pagou");
    }
  }

  // camera_offline: status offline além do limiar OU sem heartbeat
  // além do limiar (edge parou de reportar). Câmera recém-criada que
  // nunca conectou conta desde a criação.
  if (rule("camera_offline").enabled) {
    const threshold = rule("camera_offline").thresholdMinutes;
    for (const camera of cameras) {
      const offlineSince = camera.status === "offline"
        ? camera.statusChangedAt : null;
      const lastSeen = camera.lastHeartbeatAt ?? camera.createdAt;
      const offlineMin = offlineSince
        ? minutesBetween(offlineSince, now)
        : minutesBetween(lastSeen, now);
      const isOffline = camera.status === "offline" ||
        minutesBetween(lastSeen, now) >= threshold;
      if (isOffline && offlineMin >= threshold)
        push("camera_offline", null, camera.id,
          `Câmera ${camera.name} offline há ${fmtMin(offlineMin)}`);
    }
  }

  // salao_cheio: percentual de mesas ATIVAS com gente atinge o
  // limiar (thresholdMinutes = percentual 1–100 nesta regra).
  if (rule("salao_cheio").enabled) {
    const activeTables = tables.filter((t) => t.active);
    if (activeTables.length > 0) {
      const withPeople = activeTables.filter(
        (t) => (occupancyByTable.get(t.id)?.people ?? 0) > 0).length;
      const pct = (withPeople / activeTables.length) * 100;
      if (pct >= rule("salao_cheio").thresholdMinutes)
        push("salao_cheio", null, null,
          `Salão cheio: ${withPeople} de ${activeTables.length} ` +
          `mesas com gente (${Math.round(pct)}%)`);
    }
  }

  // estoque_baixo: insumo ativo no/abaixo do mínimo (ou negativo).
  // Estoque pode ficar negativo na venda (não trava o caixa); aqui
  // é onde isso aparece p/ reposição.
  if (rule("estoque_baixo").enabled) {
    for (const ingredient of ingredients) {
      if (!ingredient.active) continue;
      const low = ingredient.stockQuantity < 0 ||
        (ingredient.minStockQuantity > 0 &&
         ingredient.stockQuantity <= ingredient.minStockQuantity);
      if (!low) continue;
      push("estoque_baixo", null, null,
        `Estoque baixo: ${ingredient.name} com ` +
        `${ingredient.stockQuantity} ${ingredient.unit} ` +
        `(mínimo ${ingredient.minStockQuantity} ${ingredient.unit})`,
        ingredient.id);
    }
  }

  // ---- Reconciliação com os alertas abertos (dedupe/ack/resolve) ----
  const open = await store.listAlerts(
    tenantId, ["active", "acknowledged"]);
  const openByKey = new Map(open.map((a) => [keyOf(a), a]));
  const desiredKeys = new Set(desired.map(keyOf));
  const result: TenantAlert[] = [];

  const emit = (type: "alert.created" | "alert.updated",
                alert: TenantAlert) =>
    events?.emit(type, tenantId, {
      alertId: alert.id,
      tableId: alert.tableId ?? undefined,
      cameraId: alert.cameraId ?? undefined,
      ingredientId: alert.ingredientId ?? undefined,
    });

  for (const want of desired) {
    const existing = openByKey.get(keyOf(want));
    if (!existing) {
      const { alert, created } = await store.createAlert(tenantId, {
        ...want, at: now,
      });
      // Corrida com outra avaliação: createAlert devolve o existente.
      if (created) emit("alert.created", alert);
      result.push(alert);
      continue;
    }
    // Silêncio expirado e condição persistindo: volta a active.
    const silenceExpired = existing.status === "acknowledged" &&
      existing.silencedUntil !== null &&
      existing.silencedUntil.getTime() <= now.getTime();
    const changed = silenceExpired ||
      existing.severity !== want.severity ||
      existing.message !== want.message;
    if (changed) {
      const updated = await store.updateAlert(
        tenantId, existing.id, {
          ...(silenceExpired
            ? { status: "active" as const, silencedUntil: null }
            : {}),
          severity: want.severity, message: want.message,
        }, now);
      if (updated) {
        emit("alert.updated", updated);
        result.push(updated);
        continue;
      }
    }
    result.push(existing);
  }

  // Condição sumiu (ou regra desligada): resolve sozinho, inclusive
  // alerta acknowledged/silenciado.
  for (const alert of open) {
    if (desiredKeys.has(keyOf(alert))) continue;
    const resolved = await store.updateAlert(
      tenantId, alert.id, {
        status: "resolved", resolvedAt: now, silencedUntil: null,
      }, now);
    if (resolved) emit("alert.updated", resolved);
  }

  return result;
}
