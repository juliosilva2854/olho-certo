// Provider + indicador + painel de sincronização do offline-first.
// O indicador fica visível no shell (sidebar e topo mobile): online/
// offline, pendências e rejeitadas aguardando revisão. Tocar abre o
// painel com a fila em ordem, o que foi recusado e os limites do
// modo offline. Ver docs/offline-pwa.md.

import {
  createContext, useContext, useEffect, useState, type ReactNode,
} from "react";
import { useAuth } from "../auth";
import { Modal, useToast } from "../components";
import { Icon } from "../icons";
import { formatDateTime, plural } from "../lib";
import type { QueuedOperation } from "./queue-core";
import {
  dismissRejectedOperation, getOfflineState, isOffline,
  setOfflineSession, subscribeOffline, syncNow,
  type OfflineState,
} from "./sync";

const OfflineContext = createContext<OfflineState | null>(null);

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { status, user, activeTenant } = useAuth();
  const toast = useToast();
  const [state, setState] = useState<OfflineState>(getOfflineState);

  useEffect(() => subscribeOffline(() => setState(getOfflineState())), []);

  const tenantId = status === "authenticated"
    ? activeTenant?.id ?? null : null;
  const userId = status === "authenticated" ? user?.id ?? null : null;
  useEffect(() => {
    setOfflineSession(tenantId, userId);
  }, [tenantId, userId]);

  // Rejeição na sincronização nunca é silenciosa: aviso na hora e
  // o item fica no painel até alguém revisar e dispensar.
  useEffect(() => {
    const onSynced = (event: Event) => {
      const detail = (event as CustomEvent<{
        applied: number; rejected: number;
      }>).detail;
      if (detail.rejected > 0)
        toast("error",
          `${plural(detail.rejected, "operação recusada", "operações recusadas")} ` +
          "pelo servidor na sincronização. Abra o painel de " +
          "sincronização para revisar — nada foi apagado.");
      else if (detail.applied > 0)
        toast("success",
          `${plural(detail.applied, "operação sincronizada", "operações sincronizadas")}.`);
    };
    window.addEventListener("olho-certo:offline-synced", onSynced);
    const onUpdate = () => toast("info",
      "Nova versão do Olho Certo disponível: feche e reabra o " +
      "aplicativo para atualizar (a fila offline é preservada).");
    window.addEventListener("olho-certo:pwa-update", onUpdate);
    return () => {
      window.removeEventListener("olho-certo:offline-synced", onSynced);
      window.removeEventListener("olho-certo:pwa-update", onUpdate);
    };
  }, [toast]);

  return (
    <OfflineContext.Provider value={state}>
      {children}
    </OfflineContext.Provider>
  );
}

export function useOffline(): OfflineState {
  const ctx = useContext(OfflineContext);
  if (!ctx) throw new Error("useOffline fora do OfflineProvider");
  return ctx;
}

const KIND_LABELS: Record<QueuedOperation["kind"], string> = {
  "order.create": "Abrir comanda",
  "order.add_item": "Lançar item",
  "order.request_bill": "Pedir conta",
  "order.close": "Fechar comanda",
};

/**
 * Botão-indicador do shell. Sempre visível p/ a equipe saber se
 * está online e quantas operações aguardam; destaque quando há
 * pendência ou rejeitada.
 */
export function SyncIndicator({ compact = false }: { compact?: boolean }) {
  const state = useOffline();
  const [panelOpen, setPanelOpen] = useState(false);
  const offline = isOffline(state);
  const pending = state.pending.length;
  const rejected = state.rejected.length;
  const label = offline
    ? "Offline"
    : state.syncing ? "Sincronizando…" : "Online";
  const detail = [
    pending > 0
      ? plural(pending, "pendência", "pendências") : null,
    rejected > 0
      ? plural(rejected, "p/ revisar", "p/ revisar") : null,
  ].filter(Boolean).join(" · ");

  return (
    <>
      <button
        type="button"
        className={[
          "sync-indicator",
          offline ? "sync-indicator-offline" : "sync-indicator-online",
          rejected > 0 ? "sync-indicator-rejected" : "",
          compact ? "sync-indicator-compact" : "",
        ].filter(Boolean).join(" ")}
        onClick={() => setPanelOpen(true)}
        aria-label={
          `Sincronização: ${label}` +
          (detail ? `, ${detail}` : "") +
          ". Abrir painel de sincronização"}
        title="Painel de sincronização (modo offline)"
      >
        <span className="sync-indicator-dot" aria-hidden="true" />
        <span className="sync-indicator-label">
          {label}
          {!compact && detail ? ` · ${detail}` : ""}
          {compact && pending + rejected > 0
            ? ` · ${pending + rejected}` : ""}
        </span>
      </button>
      {panelOpen && <SyncPanel onClose={() => setPanelOpen(false)} />}
    </>
  );
}

function SyncPanel({ onClose }: { onClose: () => void }) {
  const state = useOffline();
  const offline = isOffline(state);

  return (
    <Modal title="Sincronização e modo offline" onClose={onClose} wide>
      <div className="sync-panel">
        <p className={offline ? "alert alert-warning" : "alert alert-info"}>
          {offline
            ? "Sem conexão com o servidor. O PDV continua: abrir " +
              "comanda (mesa/balcão), lançar item, pedir conta e " +
              "fechar em dinheiro/manual ficam na fila deste aparelho " +
              "e sincronizam sozinhos quando a conexão voltar."
            : "Conectado. Operações lançadas sem conexão sincronizam " +
              "sozinhas, em ordem, sem duplicar venda nem pagamento."}
        </p>
        {state.needsLogin && (
          <p className="alert alert-error" role="alert">
            A sessão expirou: faça login de novo para a fila sincronizar.
            As operações continuam guardadas neste aparelho.
          </p>
        )}
        {!state.persistent && (
          <p className="alert alert-warning" role="alert">
            Este navegador não guarda a fila ao fechar a aba
            (IndexedDB indisponível). Mantenha a aba aberta até
            sincronizar.
          </p>
        )}
        {state.lastSyncAt && (
          <p className="muted">
            Última sincronização: {formatDateTime(state.lastSyncAt)}.
          </p>
        )}
        {state.lastError && !offline && (
          <p className="muted">Último erro: {state.lastError}</p>
        )}

        <section aria-label="Operações pendentes">
          <h3>
            Pendentes ({state.pending.length})
          </h3>
          {state.pending.length === 0 ? (
            <p className="muted">Nada aguardando sincronização.</p>
          ) : (
            <ol className="sync-op-list">
              {state.pending.map((op) => (
                <li key={op.clientOperationId} className="sync-op">
                  <div className="sync-op-main">
                    <strong>{KIND_LABELS[op.kind]}</strong>
                    <span>{op.summary}</span>
                    <span className="item-meta">
                      Lançada às {formatDateTime(op.clientCreatedAt)}
                      {op.attempts > 0
                        ? ` · ${plural(op.attempts, "tentativa", "tentativas")}`
                        : ""}
                      {op.lastError ? ` · ${op.lastError}` : ""}
                    </span>
                  </div>
                  <span className="badge badge-status">na fila</span>
                </li>
              ))}
            </ol>
          )}
          <button
            type="button"
            className="button button-primary"
            disabled={state.syncing || state.pending.length === 0}
            onClick={() => void syncNow()}
          >
            <Icon name="refresh" size={16} />
            {state.syncing ? "Sincronizando…" : "Sincronizar agora"}
          </button>
        </section>

        <section aria-label="Operações recusadas">
          <h3>Recusadas pelo servidor ({state.rejected.length})</h3>
          {state.rejected.length === 0 ? (
            <p className="muted">
              Nenhuma operação recusada. Se o servidor recusar alguma
              (ex.: mesa já fechada por outro terminal), ela aparece
              aqui para revisão — nunca some em silêncio.
            </p>
          ) : (
            <ul className="sync-op-list">
              {state.rejected.map((op) => (
                <li
                  key={op.clientOperationId}
                  className="sync-op sync-op-rejected"
                >
                  <div className="sync-op-main">
                    <strong>{KIND_LABELS[op.kind]}</strong>
                    <span>{op.summary}</span>
                    <span className="item-meta">
                      Lançada às {formatDateTime(op.clientCreatedAt)} ·
                      recusada às {formatDateTime(op.rejectedAt)}
                    </span>
                    <span className="sync-op-error">
                      {op.error.message}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="button button-small button-secondary"
                    onClick={() =>
                      void dismissRejectedOperation(op.clientOperationId)}
                  >
                    Já revisei
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-label="Limites do modo offline">
          <h3>O que não funciona offline</h3>
          <ul className="sync-limits">
            <li>Pix, cartão (TEF) e nota fiscal: exigem provedor.</li>
            <li>Delivery externo (iFood/99Food/WhatsApp) e cardápio QR.</li>
            <li>Câmeras e alertas do salão.</li>
            <li>
              Fechamento offline só em dinheiro ou pagamento manual
              (“Outro”). Preços e estado da mesa são os da última
              leitura: se algo mudou no servidor, ele vence e a
              operação recusada aparece acima p/ revisão.
            </li>
          </ul>
        </section>
      </div>
    </Modal>
  );
}
