// Persistência local do offline-first (IndexedDB, sem biblioteca):
// - queue: operações do PDV aguardando sincronização (por tenant);
// - rejected: operações recusadas pelo servidor, aguardando revisão
//   humana (nada some em silêncio);
// - readCache: última leitura boa de catálogo/salão/comandas, por
//   tenant — limpo no logout e na troca de estabelecimento;
// - orderMap: abertura offline -> comanda do servidor (após sync);
// - meta: contador de ordem (seq) das operações deste aparelho.
// Nenhum token/segredo é guardado aqui. Sem IndexedDB (navegador
// antigo/modo restrito), cai p/ memória: funciona na sessão, mas a
// fila não sobrevive a fechar a aba — o painel avisa.

import type { QueuedOperation, RejectedOperation } from "./queue-core";
import { sortQueue } from "./queue-core";

const DB_NAME = "olho-certo-offline";
const DB_VERSION = 1;

interface ReadCacheEntry {
  key: string;
  tenantId: string;
  resource: string;
  data: unknown;
  savedAt: string;
}
interface OrderMapEntry {
  key: string;
  tenantId: string;
  clientOperationId: string;
  orderId: string;
}

export const indexedDbAvailable = (): boolean =>
  typeof indexedDB !== "undefined";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        const queue = db.createObjectStore("queue", {
          keyPath: "clientOperationId",
        });
        queue.createIndex("tenantId", "tenantId");
        const rejected = db.createObjectStore("rejected", {
          keyPath: "clientOperationId",
        });
        rejected.createIndex("tenantId", "tenantId");
        db.createObjectStore("readCache", { keyPath: "key" });
        db.createObjectStore("orderMap", { keyPath: "key" });
        db.createObjectStore("meta", { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

function tx<T>(
  storeNames: string[], mode: IDBTransactionMode,
  run: (stores: Record<string, IDBObjectStore>) => Promise<T> | T,
): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(storeNames, mode);
    const stores: Record<string, IDBObjectStore> = {};
    for (const name of storeNames)
      stores[name] = transaction.objectStore(name);
    let result: T;
    Promise.resolve(run(stores)).then(
      (value) => { result = value; },
      (err: unknown) => {
        try { transaction.abort(); } catch { /* já encerrada */ }
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Transação local abortada"));
  }));
}

const requestToPromise = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

// ---- Fallback em memória (sem IndexedDB) ----
const memory = {
  queue: new Map<string, QueuedOperation>(),
  rejected: new Map<string, RejectedOperation>(),
  readCache: new Map<string, ReadCacheEntry>(),
  orderMap: new Map<string, OrderMapEntry>(),
  seq: 0,
};

// ---- Fila de operações ----

/** Enfileira atribuindo o seq (ordem de lançamento no aparelho). */
export async function enqueueOperation(
  op: Omit<QueuedOperation, "seq">,
): Promise<QueuedOperation> {
  if (!indexedDbAvailable()) {
    memory.seq += 1;
    const queued = { ...op, seq: memory.seq };
    memory.queue.set(queued.clientOperationId, queued);
    return queued;
  }
  return tx(["queue", "meta"], "readwrite", async (stores) => {
    const current = await requestToPromise(
      stores.meta!.get("seq") as IDBRequest<
        { key: string; value: number } | undefined>,
    );
    const seq = (current?.value ?? 0) + 1;
    stores.meta!.put({ key: "seq", value: seq });
    const queued: QueuedOperation = { ...op, seq };
    stores.queue!.put(queued);
    return queued;
  });
}

export async function listQueue(
  tenantId: string,
): Promise<QueuedOperation[]> {
  if (!indexedDbAvailable())
    return sortQueue([...memory.queue.values()]
      .filter((op) => op.tenantId === tenantId));
  const ops = await tx(["queue"], "readonly", (stores) =>
    requestToPromise(
      stores.queue!.index("tenantId").getAll(tenantId) as
        IDBRequest<QueuedOperation[]>));
  return sortQueue(ops);
}

export async function removeOperations(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  if (!indexedDbAvailable()) {
    for (const id of ids) memory.queue.delete(id);
    return;
  }
  await tx(["queue"], "readwrite", (stores) => {
    for (const id of ids) stores.queue!.delete(id);
  });
}

export async function updateOperation(
  op: QueuedOperation,
): Promise<void> {
  if (!indexedDbAvailable()) {
    memory.queue.set(op.clientOperationId, op);
    return;
  }
  await tx(["queue"], "readwrite", (stores) => {
    stores.queue!.put(op);
  });
}

// ---- Rejeitadas (revisão humana) ----

export async function addRejected(
  rejected: RejectedOperation[],
): Promise<void> {
  if (rejected.length === 0) return;
  if (!indexedDbAvailable()) {
    for (const op of rejected)
      memory.rejected.set(op.clientOperationId, op);
    return;
  }
  await tx(["rejected"], "readwrite", (stores) => {
    for (const op of rejected) stores.rejected!.put(op);
  });
}

export async function listRejected(
  tenantId: string,
): Promise<RejectedOperation[]> {
  if (!indexedDbAvailable())
    return sortQueue([...memory.rejected.values()]
      .filter((op) => op.tenantId === tenantId));
  const ops = await tx(["rejected"], "readonly", (stores) =>
    requestToPromise(
      stores.rejected!.index("tenantId").getAll(tenantId) as
        IDBRequest<RejectedOperation[]>));
  return sortQueue(ops);
}

export async function dismissRejected(
  clientOperationId: string,
): Promise<void> {
  if (!indexedDbAvailable()) {
    memory.rejected.delete(clientOperationId);
    return;
  }
  await tx(["rejected"], "readwrite", (stores) => {
    stores.rejected!.delete(clientOperationId);
  });
}

// ---- Cache de leitura (catálogo/salão/comandas) ----

const readCacheKey = (tenantId: string, resource: string): string =>
  `${tenantId}:${resource}`;

export async function putReadCache(
  tenantId: string, resource: string, data: unknown,
): Promise<void> {
  const entry: ReadCacheEntry = {
    key: readCacheKey(tenantId, resource), tenantId, resource, data,
    savedAt: new Date().toISOString(),
  };
  if (!indexedDbAvailable()) {
    memory.readCache.set(entry.key, entry);
    return;
  }
  await tx(["readCache"], "readwrite", (stores) => {
    stores.readCache!.put(entry);
  });
}

export async function getReadCache<T>(
  tenantId: string, resource: string,
): Promise<{ data: T; savedAt: string } | null> {
  if (!indexedDbAvailable()) {
    const entry = memory.readCache.get(readCacheKey(tenantId, resource));
    return entry ? { data: entry.data as T, savedAt: entry.savedAt } : null;
  }
  const entry = await tx(["readCache"], "readonly", (stores) =>
    requestToPromise(
      stores.readCache!.get(readCacheKey(tenantId, resource)) as
        IDBRequest<ReadCacheEntry | undefined>));
  return entry ? { data: entry.data as T, savedAt: entry.savedAt } : null;
}

/**
 * Limpa o cache de leitura (logout/troca de tenant). A FILA não é
 * apagada aqui de propósito: venda lançada offline não pode sumir
 * porque alguém saiu — ela fica isolada por tenant e visível no
 * painel p/ quem entrar naquele estabelecimento.
 */
export async function clearReadCache(tenantId?: string): Promise<void> {
  if (!indexedDbAvailable()) {
    for (const [key, entry] of memory.readCache)
      if (!tenantId || entry.tenantId === tenantId)
        memory.readCache.delete(key);
    return;
  }
  await tx(["readCache"], "readwrite", async (stores) => {
    if (!tenantId) {
      stores.readCache!.clear();
      return;
    }
    const all = await requestToPromise(
      stores.readCache!.getAll() as IDBRequest<ReadCacheEntry[]>);
    for (const entry of all)
      if (entry.tenantId === tenantId)
        stores.readCache!.delete(entry.key);
  });
}

// ---- Mapa abertura offline -> comanda do servidor ----

export async function putOrderMapping(
  tenantId: string, clientOperationId: string, orderId: string,
): Promise<void> {
  const entry: OrderMapEntry = {
    key: `${tenantId}:${clientOperationId}`,
    tenantId, clientOperationId, orderId,
  };
  if (!indexedDbAvailable()) {
    memory.orderMap.set(entry.key, entry);
    return;
  }
  await tx(["orderMap"], "readwrite", (stores) => {
    stores.orderMap!.put(entry);
  });
}

export async function getOrderMappings(
  tenantId: string,
): Promise<Map<string, string>> {
  const entries = !indexedDbAvailable()
    ? [...memory.orderMap.values()]
    : await tx(["orderMap"], "readonly", (stores) =>
        requestToPromise(
          stores.orderMap!.getAll() as IDBRequest<OrderMapEntry[]>));
  return new Map(entries
    .filter((e) => e.tenantId === tenantId)
    .map((e) => [e.clientOperationId, e.orderId]));
}
