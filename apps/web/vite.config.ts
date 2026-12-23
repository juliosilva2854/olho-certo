import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Porta fixa 5173: é a origem que a API libera no CORS em desenvolvimento.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, host: true },
  preview: { port: 5173 },
});
