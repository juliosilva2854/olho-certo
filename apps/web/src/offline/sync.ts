// Motor de sincronização da fila offline (fora do React p/ o
// resources.ts enfileirar sem contexto). Envia em ordem, em lotes,
// aplica os desfechos (aplicada sai, rejeitada vai p/ revisão,
// in_progress fica), e tenta de novo com backoff quando a rede
// volta. O servidor deduplica por clientOperationId, então
// reenviar é seguro. Ver docs/offline-pwa.md.

import { ApiError, api } from "../api";
import {
  addRejected, dismissRejected, enqueueOperation, indexedDbAvailable,
  listQueue, listRejected, putOrderMapping, removeOperations,
  updateOperation,
} from "./db";
import {
  applySyncResults, backoffMs, isNetworkError, nextBatch,
  type OfflineOpKind, type OperationSnapshot, type QueuedOperation,
  type RejectedOperation, type SyncResultEntry,
} from "./queue-core";

export interface OfflineState {
  tenantId: string | null;
  /** navigator.onLine do aparelho. */
  browserOnline: boolean;
  /** Última tentativa falou com a API? null = ainda não tentou. */
  apiReachable: boolean | null;
  syncing: boolean;
  pending: QueuedOperation[];
  rejected: RejectedOperation[];
  lastSyncAt: string | null;
  lastError: string | null;
  /** Sessão expirou: fila espera novo login p/ sincronizar. */
  needsLogin: boolean;
  /** Sem IndexedDB a fila não sobrevive a fechar a aba. */
  persistent: boolean;
}

let state: OfflineState = {
  tenantId: null,
  browserOnline: typeof navigator === "undefined" || navigator.onLine,
  apiReachable: null,
  syncing: false,
  pending: [],
  rejected: [],
  lastSyncAt: null,
  lastError: null,
  needsLogin: false,
  persistent: indexedDbAvailable(),
};
let sessionUserId: string | null = null;
let consecutiveFailures = 0;
let retryTimer: number | null = null;
let listenersInstalled = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}
function setState(patch: Partial<OfflineState>): void {
  state = { ...state, ...patch };
  emit();
}

export function getOfflineState(): OfflineState {
  return state;
}
export function subscribeOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Online de verdade = aparelho online e API alcançável. */
export const isOffline = (s: OfflineState = state): boolean =>
  !s.browserOnline || s.apiReachable === false;

/**
 * UUID da operação. crypto.randomUUID exige contexto seguro
 * (HTTPS/localhost); na rede local em http cai p/ getRandomValues
 * ou Math.random + relógio + contador — unicidade basta p/ dedupe.
 */
let fallbackCounter = 0;
export function newClientOperationId(): string {
  if (typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" &&
      typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    fallbackCounter += 1;
    const seed = Date.now() ^ (fallbackCounter * 0x9e3779b9);
    for (let i = 0; i < bytes.length; i++)
      bytes[i] = Math.floor(Math.random() * 256) ^ ((seed >> (i % 4 * 8)) & 0xff);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-` +
    `${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function refreshLists(): Promise<void> {
  const tenantId = state.tenantId;
  if (!tenantId) {
    setState({ pending: [], rejected: [] });
    return;
  }
  const [pending, rejected] = await Promise.all([
    listQueue(tenantId), listRejected(tenantId),
  ]);
  if (state.tenantId !== tenantId) return; // trocou no meio
  setState({ pending, rejected });
}

function scheduleRetry(): void {
  if (retryTimer !== null) window.clearTimeout(retryTimer);
  const jitter = Math.floor(Math.random() * 1000);
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    void syncNow();
  }, backoffMs(consecutiveFailures) + jitter);
}

function installListeners(): void {
  if (listenersInstalled || typeof window === "undefined") return;
  listenersInstalled = true;
  window.addEventListener("online", () => {
    setState({ browserOnline: true, apiReachable: null });
    consecutiveFailures = 0;
    void syncNow();
  });
  window.addEventListener("offline", () => {
    setState({ browserOnline: false });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" &&
        state.pending.length > 0)
      void syncNow();
  });
}

/**
 * Liga o motor à sessão atual (tenant ativo + usuário). Trocar de
 * tenant recarrega fila/rejeitadas daquele tenant — as dos outros
 * ficam isoladas, sem sincronizar nem aparecer.
 */
export function setOfflineSession(
  tenantId: string | null, userId: string | null,
): void {
  installListeners();
  sessionUserId = userId;
  if (state.tenantId === tenantId) {
    // Novo login no mesmo tenant destrava uma fila esperando sessão.
    if (state.needsLogin) setState({ needsLogin: false });
    if (tenantId) void refreshLists().then(() => syncNow());
    return;
  }
  consecutiveFailures = 0;
  setState({
    tenantId, pending: [], rejected: [], lastError: null,
    needsLogin: false, apiReachable: null,
  });
  if (tenantId) void refreshLists().then(() => syncNow());
}

export interface EnqueueInput {
  tenantId: string;
  kind: OfflineOpKind;
  payload: Record<string, unknown>;
  snapshot: OperationSnapshot;
  summary: string;
}

/** Enfileira e já tenta sincronizar (pode ter sido falha passageira). */
export async function enqueueOfflineOperation(
  input: EnqueueInput,
): Promise<QueuedOperation> {
  const op = await enqueueOperation({
    clientOperationId: newClientOperationId(),
    tenantId: input.tenantId,
    userId: sessionUserId,
    kind: input.kind,
    payload: input.payload,
    snapshot: input.snapshot,
    summary: input.summary,
    clientCreatedAt: new Date().toISOString(),
    attempts: 0,
    lastError: null,
  });
  if (state.tenantId === input.tenantId) {
    await refreshLists();
    window.setTimeout(() => void syncNow(), 800);
  }
  return op;
}

export async function dismissRejectedOperation(
  clientOperationId: string,
): Promise<void> {
  await dismissRejected(clientOperationId);
  await refreshLists();
}

/**
 * Sincroniza a fila do tenant ativo em ordem. Seguro chamar a
 * qualquer hora: sem sessão/fila ou já sincronizando, não faz nada.
 */
export async function syncNow(): Promise<void> {
  const tenantId = state.tenantId;
  if (!tenantId || state.syncing || state.needsLogin) return;
  const queue = await listQueue(tenantId);
  if (queue.length === 0) {
    if (state.pending.length > 0) await refreshLists();
    return;
  }
  setState({ syncing: true, pending: queue });
  let continueWithNextBatch = false;
  try {
    const batch = nextBatch(queue);
    const data = await api<{ results: SyncResultEntry[] }>(
      `/tenants/${tenantId}/sync/operations`,
      {
        method: "POST",
        body: {
          operations: batch.map((op) => ({
            clientOperationId: op.clientOperationId,
            kind: op.kind,
            payload: op.payload,
            clientCreatedAt: op.clientCreatedAt,
            createdByUserId: op.userId,
          })),
        },
      },
    );
    const outcome = applySyncResults(batch, data.results ?? []);
    const now = new Date().toISOString();
    for (const { op, result } of outcome.applied) {
      const order = result.order as { id?: unknown } | undefined;
      if (op.kind === "order.create" && typeof order?.id === "string")
        await putOrderMapping(tenantId, op.clientOperationId, order.id);
    }
    await removeOperations([
      ...outcome.applied.map(({ op }) => op.clientOperationId),
      ...outcome.rejected.map(({ op }) => op.clientOperationId),
    ]);
    await addRejected(outcome.rejected.map(({ op, error }) => ({
      ...op, rejectedAt: now, error,
    })));
    for (const op of outcome.inProgress)
      await updateOperation({
        ...op, attempts: op.attempts + 1,
        lastError: "Aguardando outra sincronização concluir.",
      });
    consecutiveFailures = outcome.inProgress.length > 0
      ? consecutiveFailures + 1 : 0;
    setState({
      apiReachable: true, lastSyncAt: now, lastError: null,
    });
    await refreshLists();
    if (outcome.applied.length > 0 || outcome.rejected.length > 0) {
      window.dispatchEvent(new CustomEvent("olho-certo:offline-synced", {
        detail: {
          tenantId,
          applied: outcome.applied.length,
          rejected: outcome.rejected.length,
        },
      }));
    }
    // Sobrou lote seguinte: continua já. in_progress: backoff.
    if (outcome.inProgress.length > 0) scheduleRetry();
    else if (state.pending.length > 0) continueWithNextBatch = true;
  } catch (err) {
    if (isNetworkError(err)) {
      consecutiveFailures += 1;
      setState({
        apiReachable: false,
        lastError: "Sem conexão com o servidor.",
      });
      const batch = nextBatch(await listQueue(tenantId));
      for (const op of batch)
        await updateOperation({
          ...op, attempts: op.attempts + 1,
          lastError: "Sem conexão com o servidor.",
        });
      await refreshLists();
      scheduleRetry();
    } else if (err instanceof ApiError && err.status === 401) {
      setState({
        needsLogin: true,
        lastError: "Sessão expirada: faça login de novo p/ sincronizar.",
      });
    } else {
      consecutiveFailures += 1;
      setState({
        lastError: err instanceof Error
          ? err.message : "Falha ao sincronizar.",
      });
      scheduleRetry();
    }
  } finally {
    setState({ syncing: false });
    if (continueWithNextBatch) void syncNow();
  }
}
