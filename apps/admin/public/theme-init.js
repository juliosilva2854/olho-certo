// Anti-flash de tema: aplica tema/acento/densidade cacheados antes
// do primeiro paint. Sem cache, segue o sistema. Arquivo externo
// (não inline) para a CSP poder ser script-src 'self' sem
// 'unsafe-inline'. O AppearanceProvider mantém este cache.
(function () {
  try {
    var root = document.documentElement;
    var cached = JSON.parse(
      localStorage.getItem("olho-certo.appearance") || "null",
    );
    var theme =
      cached && (cached.theme === "light" || cached.theme === "dark")
        ? cached.theme
        : window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    if (cached && cached.accent) root.dataset.accent = cached.accent;
    if (cached && cached.density) root.dataset.density = cached.density;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#171310" : "#faf6ef");
  } catch (e) {
    /* sem cache: vale o padrão claro/verde do <html> */
  }
})();
