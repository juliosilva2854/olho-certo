import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AlertsProvider } from "./alerts-context";
import { App } from "./App";
import { AuthProvider } from "./auth";
import { ToastProvider } from "./components";
import { InvitePage, ResetPasswordPage } from "./pages/PublicAuthPages";
import { PublicMenuPage } from "./pages/PublicMenuPage";
import { AppearanceProvider } from "./theme";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Elemento #root não encontrado");

// Rotas públicas com token, detectadas aqui sem roteador pesado:
// - /menu/:token — cardápio da mesa (sem login; o token é a credencial).
// - /convite/:token — convite de equipe (login/cadastro embutido).
// - /redefinir-senha/:token — link do "esqueci minha senha". A API monta
//   o link do e-mail como /reset-password?token=..., então esse formato
//   também é aceito (mesma página) para o link enviado funcionar.
// Convite e redefinição ficam dentro do AuthProvider: o convite precisa
// da sessão para aceitar; o menu continua fora, sem tocar na sessão.
const pathname = window.location.pathname;
const publicMenuMatch = pathname.match(/^\/menu\/([^/]+)\/?$/);
const inviteMatch = pathname.match(/^\/convite\/([^/]+)\/?$/);
const resetMatch =
  pathname.match(/^\/(?:redefinir-senha|reset-password)\/([^/]+)\/?$/) ??
  (pathname === "/reset-password" || pathname === "/redefinir-senha"
    ? [null, new URLSearchParams(window.location.search).get("token")]
    : null);

createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      {publicMenuMatch?.[1] ? (
        <PublicMenuPage token={decodeURIComponent(publicMenuMatch[1])} />
      ) : (
        <AuthProvider>
          <AppearanceProvider>
            {inviteMatch?.[1] ? (
              <InvitePage token={decodeURIComponent(inviteMatch[1])} />
            ) : resetMatch?.[1] ? (
              <ResetPasswordPage token={decodeURIComponent(resetMatch[1])} />
            ) : (
              <AlertsProvider>
                <App />
              </AlertsProvider>
            )}
          </AppearanceProvider>
        </AuthProvider>
      )}
    </ToastProvider>
  </StrictMode>,
);
