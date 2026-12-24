import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Porta fixa 5173 e host na rede local: o web precisa abrir pelo IP
// (celular/outro PC na mesma rede) para QR de mesa e delivery próprio.
// A API libera origens da rede local no CORS fora de produção e o web
// deriva o endereço da API do host atual (ver src/api.ts).
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, host: true },
  preview: { port: 5173, host: true },
});
