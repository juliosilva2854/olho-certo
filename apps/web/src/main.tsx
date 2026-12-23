import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AlertsProvider } from "./alerts-context";
import { DeliveryProvider } from "./delivery-context";
import { App } from "./App";
import { AuthProvider } from "./auth";
import { ToastProvider } from "./components";
import { InvitePage, ResetPasswordPage } from "./pages/PublicAuthPages";
import { PublicDeliveryPage, PublicTrackingPage } from "./pages/PublicDeliveryPage";
import { PublicMenuPage } from "./pages/PublicMenuPage";
import { AppearanceProvider } from "./theme";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Elemento #root não encontrado");

// Rotas públicas com token, detectadas aqui sem roteador pesado:
// - /menu/:token — cardápio da mesa (sem login; o token é a credencial).
// - /delivery/:token — delivery próprio da loja (sem login).
// - /delivery/:token/orders/:trackingToken — acompanhamento do pedido.
// - /acompanhar/:codigo — link antigo, sem os tokens: explica e orienta.
// - /convite/:token — convite de equipe (login/cadastro embutido).
// - /redefinir-senha/:token — link do "esqueci minha senha". A API monta
//   o link do e-mail como /reset-password?token=..., então esse formato
//   também é aceito (mesma página) para o link enviado funcionar.
// Convite e redefinição ficam dentro do AuthProvider: o convite precisa
// da sessão para aceitar; o menu continua fora, sem tocar na sessão.
const pathname = window.location.pathname;
const publicMenuMatch = pathname.match(/^\/menu\/([^/]+)\/?$/);
const publicDeliveryTrackingMatch = pathname.match(
  /^\/delivery\/([^/]+)\/orders\/([^/]+)\/?$/,
);
const publicDeliveryMatch = pathname.match(/^\/delivery\/([^/]+)\/?$/);
const publicTrackingMatch = pathname.match(/^\/acompanhar\/([^/]+)\/?$/);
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
      ) : publicDeliveryTrackingMatch?.[1] && publicDeliveryTrackingMatch[2] ? (
        <PublicDeliveryPage
          token={decodeURIComponent(publicDeliveryTrackingMatch[1])}
          initialTrackingToken={decodeURIComponent(
            publicDeliveryTrackingMatch[2],
          )}
        />
      ) : publicDeliveryMatch?.[1] ? (
        <PublicDeliveryPage token={decodeURIComponent(publicDeliveryMatch[1])} />
      ) : publicTrackingMatch?.[1] ? (
        <PublicTrackingPage />
      ) : (
        <AuthProvider>
          <AppearanceProvider>
            {inviteMatch?.[1] ? (
              <InvitePage token={decodeURIComponent(inviteMatch[1])} />
            ) : resetMatch?.[1] ? (
              <ResetPasswordPage token={decodeURIComponent(resetMatch[1])} />
            ) : (
              <AlertsProvider>
                <DeliveryProvider>
                  <App />
                </DeliveryProvider>
              </AlertsProvider>
            )}
          </AppearanceProvider>
        </AuthProvider>
      )}
    </ToastProvider>
  </StrictMode>,
);
