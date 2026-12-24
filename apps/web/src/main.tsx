import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { AlertsProvider } from "./alerts-context";
import { DeliveryProvider } from "./delivery-context";
import { App } from "./App";
import { AuthProvider } from "./auth";
import { Brand, EmptyState, Loading, ToastProvider } from "./components";
import { AppearanceProvider } from "./theme";
import { warmPublicBaseUrl } from "./public-url";
// Páginas públicas sob demanda: o cliente do QR não baixa o PDV
// inteiro, e a equipe não baixa o cardápio público no login.
const InvitePage = lazy(() =>
  import("./pages/PublicAuthPages").then((m) => ({ default: m.InvitePage })));
const GoogleCallbackPage = lazy(() =>
  import("./pages/AuthPage").then(
    (m) => ({ default: m.GoogleCallbackPage })));
const ResetPasswordPage = lazy(() =>
  import("./pages/PublicAuthPages").then(
    (m) => ({ default: m.ResetPasswordPage })));
const PublicDeliveryPage = lazy(() =>
  import("./pages/PublicDeliveryPage").then(
    (m) => ({ default: m.PublicDeliveryPage })));
const PublicTrackingPage = lazy(() =>
  import("./pages/PublicDeliveryPage").then(
    (m) => ({ default: m.PublicTrackingPage })));
const PublicMenuPage = lazy(() =>
  import("./pages/PublicMenuPage").then(
    (m) => ({ default: m.PublicMenuPage })));
import "./styles.css";

// Resolve cedo a base dos links p/ outro dispositivo (IP LAN/domínio).
warmPublicBaseUrl();

const root = document.getElementById("root");
if (!root) throw new Error("Elemento #root não encontrado");

// Rotas públicas com token, detectadas aqui sem roteador pesado:
// - /menu/:token — cardápio da mesa (sem login; o token é a credencial).
// - /delivery/:token — delivery próprio da loja (sem login).
// - /delivery/:token/orders/:trackingToken — acompanhamento do pedido.
// - /acompanhar/:codigo — link antigo, sem os tokens: explica e orienta.
// - /convite/:token — convite de equipe (login/cadastro embutido).
// - /auth/google — retorno do login com Google (?ticket/?error).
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
const googleCallbackMatch = pathname.match(/^\/auth\/google\/?$/);
const resetMatch =
  pathname.match(/^\/(?:redefinir-senha|reset-password)\/([^/]+)\/?$/) ??
  (pathname === "/reset-password" || pathname === "/redefinir-senha"
    ? [null, new URLSearchParams(window.location.search).get("token")]
    : null);

const isKnownRoute =
  pathname === "/" ||
  publicMenuMatch || publicDeliveryTrackingMatch || publicDeliveryMatch ||
  publicTrackingMatch || inviteMatch || googleCallbackMatch ||
  resetMatch?.[1];

function NotFoundPage() {
  return (
    <main className="public-auth-page">
      <Brand />
      <section className="card public-auth-card">
        <EmptyState
          icon="eye"
          title="Página não encontrada"
          message="Esse endereço não existe no Olho Certo. Confira o link ou volte para o início."
          action={
            <a className="button button-primary" href="/">
              Voltar para o início
            </a>
          }
        />
      </section>
    </main>
  );
}

createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <Suspense fallback={<Loading label="Abrindo…" />}>
      {!isKnownRoute ? (
        <NotFoundPage />
      ) : publicMenuMatch?.[1] ? (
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
            {googleCallbackMatch ? (
              <GoogleCallbackPage />
            ) : inviteMatch?.[1] ? (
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
      </Suspense>
    </ToastProvider>
  </StrictMode>,
);
