// Painel master: porta própria (5174), separada do sistema do cliente
// (5173). Host na rede local p/ abrir pelo IP, como o web.
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// CSP do build (meta) + headers de segurança no dev/preview.
// Em produção atrás de um servidor estático (nginx/Caddy), os
// mesmos headers precisam ir na configuração do servidor —
// frame-ancestors/X-Frame-Options não funcionam via <meta>.
// Ver docs/seguranca-frontend-lgpd.md.
// connect-src/img-src aceitam http(s) porque a API e as imagens
// (logo/foto/snapshot) vivem em outro host/porta na rede local;
// script-src fica fechado em 'self' (sem unsafe-inline/eval).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: http: https:",
  "connect-src 'self' http: https: ws: wss:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-src 'none'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
].join("; ");

// Meta CSP só no build: no dev o Vite injeta script inline de HMR
// que uma CSP fechada bloquearia.
function cspMeta(): Plugin {
  return {
    name: "olho-certo-csp",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
        injectTo: "head-prepend",
      },
    ],
  };
}

const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  // HTML com token na URL (QR/delivery/convite) nunca em cache.
  "Cache-Control": "no-store",
};

export default defineConfig({
  plugins: [react(), cspMeta()],
  server: { port: 5174, strictPort: true, host: true, headers: securityHeaders },
  preview: {
    port: 5174, strictPort: true, host: true,
    headers: {
      ...securityHeaders,
      "Content-Security-Policy": `${CSP}; frame-ancestors 'none'`,
    },
  },
});
