/* Olho Certo — service worker do PWA (offline-first).
 *
 * Cacheia SÓ o shell do app (HTML/JS/CSS/ícones do próprio site),
 * p/ abrir sem conexão. NUNCA cacheia:
 * - respostas da API (outra origem/porta; e o cache do SW não é
 *   por tenant/usuário — vazaria dado entre estabelecimentos);
 * - requisições com Authorization ou respostas com Set-Cookie;
 * - mutações (POST/PUT/PATCH/DELETE passam direto).
 * Os dados de leitura offline (catálogo/salão/comandas) ficam no
 * IndexedDB, isolados por tenant e limpos no logout/troca de
 * tenant (src/offline/db.ts). Ver docs/offline-pwa.md.
 */
const VERSION = "v1";
const SHELL_CACHE = `olho-certo-shell-${VERSION}`;
const SHELL_URLS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/theme-init.js",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      // Um arquivo faltando não pode derrubar a instalação inteira.
      Promise.allSettled(SHELL_URLS.map((url) => cache.add(url)))),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== SHELL_CACHE)
          .map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

function isCacheableResponse(response) {
  return response && response.ok &&
    !response.headers.has("set-cookie");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (request.headers.has("authorization")) return;

  const url = new URL(request.url);
  // API e qualquer outra origem: direto na rede, sem cache.
  if (url.origin !== self.location.origin) return;

  // Navegação: rede primeiro (versão nova entra na hora); sem rede,
  // abre o shell guardado. A resposta de rotas com token
  // (/menu/..., /convite/...) nunca é guardada sob a URL delas.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (url.pathname === "/" && isCacheableResponse(response)) {
            const copy = response.clone();
            event.waitUntil(
              caches.open(SHELL_CACHE)
                .then((cache) => cache.put("/index.html", copy)));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE);
          return (await cache.match("/index.html")) ||
            (await cache.match("/")) ||
            new Response(
              "Olho Certo offline: abra uma vez com conexão p/ " +
              "guardar o aplicativo neste aparelho.",
              { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
        }),
    );
    return;
  }

  // Arquivos do próprio site (JS/CSS com hash, fontes, ícones):
  // cache primeiro e atualiza em segundo plano.
  if (["script", "style", "font", "image", "manifest"]
      .includes(request.destination)) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (isCacheableResponse(response))
              event.waitUntil(cache.put(request, response.clone()));
            return response;
          })
          .catch(() => cached);
        return cached || network;
      }),
    );
  }
  // Demais GETs do próprio site: rede, sem guardar.
});
