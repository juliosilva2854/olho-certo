import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AuthProvider } from "./auth";
import { ToastProvider } from "./components";
import { PublicMenuPage } from "./pages/PublicMenuPage";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Elemento #root não encontrado");

// Cardápio público da mesa (/menu/:token): sem login, sem sessão — o
// token do QR é a credencial. Detectado aqui, sem roteador pesado.
const publicMenuMatch = window.location.pathname.match(/^\/menu\/([^/]+)\/?$/);

createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      {publicMenuMatch?.[1] ? (
        <PublicMenuPage token={decodeURIComponent(publicMenuMatch[1])} />
      ) : (
        <AuthProvider>
          <App />
        </AuthProvider>
      )}
    </ToastProvider>
  </StrictMode>,
);
