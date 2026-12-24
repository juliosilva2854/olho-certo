// Service worker (public/sw.js) com mocks: garante a estratégia
// segura — shell cacheado, API/token/mutação nunca cacheados.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
  destination: string;
  headers: { has(name: string): boolean };
}
const req = (over: Partial<FakeRequest> & { url: string }): FakeRequest => ({
  method: "GET", mode: "cors", destination: "",
  headers: { has: () => false },
  ...over,
});

function loadServiceWorker(fetchImpl: (r: FakeRequest) => Promise<unknown>) {
  const handlers = new Map<string, (event: any) => void>();
  const cacheStore = new Map<string, unknown>();
  const cache = {
    add: async (url: string) => { cacheStore.set(url, { url }); },
    put: async (request: any, response: unknown) => {
      cacheStore.set(
        typeof request === "string" ? request : request.url, response);
    },
    match: async (request: any) =>
      cacheStore.get(typeof request === "string" ? request : request.url),
  };
  const sandbox: Record<string, unknown> = {
    URL, Promise, Response, console,
    fetch: fetchImpl,
    caches: {
      open: async () => cache,
      keys: async () => ["olho-certo-shell-v1", "cache-velho"],
      delete: async (key: string) => key === "cache-velho",
    },
  };
  sandbox.self = {
    location: { origin: "https://pdv.exemplo.com" },
    addEventListener: (name: string, fn: (event: any) => void) =>
      handlers.set(name, fn),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  vm.createContext(sandbox);
  vm.runInContext(
    readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"),
    sandbox);
  return { handlers, cacheStore };
}

async function dispatchFetch(
  handlers: Map<string, (event: any) => void>, request: FakeRequest,
): Promise<unknown> {
  let response: Promise<unknown> | undefined;
  handlers.get("fetch")!({
    request,
    respondWith: (p: Promise<unknown>) => { response = p; },
    waitUntil: () => undefined,
  });
  return response ? await response : undefined;
}

const okResponse = (body = "ok") => ({
  ok: true, body,
  headers: { has: () => false },
  clone() { return this; },
});

test("API (outra origem), POST e Authorization nunca passam pelo cache", async () => {
  let fetches = 0;
  const { handlers, cacheStore } = loadServiceWorker(async () => {
    fetches += 1;
    return okResponse();
  });
  const api = await dispatchFetch(handlers, req({
    url: "https://pdv.exemplo.com:3333/tenants/x/orders",
  }));
  assert.equal(api, undefined); // sem respondWith: rede direta
  const post = await dispatchFetch(handlers, req({
    url: "https://pdv.exemplo.com/sync", method: "POST",
  }));
  assert.equal(post, undefined);
  const auth = await dispatchFetch(handlers, req({
    url: "https://pdv.exemplo.com/assets/app.js",
    destination: "script",
    headers: { has: (n: string) => n === "authorization" },
  }));
  assert.equal(auth, undefined);
  assert.equal(fetches, 0);
  assert.equal(cacheStore.size, 0);
});

test("navegação offline abre o shell; rota com token não é guardada", async () => {
  const { handlers, cacheStore } = loadServiceWorker(async () => {
    throw new TypeError("offline");
  });
  cacheStore.set("/index.html", okResponse("shell"));
  const nav = await dispatchFetch(handlers, req({
    url: "https://pdv.exemplo.com/menu/token-secreto",
    mode: "navigate",
  })) as { body: string };
  assert.equal(nav.body, "shell");
  assert.equal(cacheStore.has("https://pdv.exemplo.com/menu/token-secreto"),
    false);
});

test("asset do site: cache primeiro, atualiza em segundo plano", async () => {
  const { handlers, cacheStore } = loadServiceWorker(
    async () => okResponse("novo"));
  cacheStore.set("https://pdv.exemplo.com/assets/app.js",
    okResponse("guardado"));
  const res = await dispatchFetch(handlers, req({
    url: "https://pdv.exemplo.com/assets/app.js",
    destination: "script",
  })) as { body: string };
  assert.equal(res.body, "guardado");
});
