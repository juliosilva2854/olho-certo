import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Painel master: porta própria (5174), separada do sistema do cliente
// (5173). Host na rede local p/ abrir pelo IP, como o web.
export default defineConfig({
  plugins: [react()],
  server: { port: 5174, host: true },
  preview: { port: 5174, host: true },
});
