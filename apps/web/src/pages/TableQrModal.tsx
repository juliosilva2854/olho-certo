// QR da mesa (dono/gerente): link público do cardápio para imprimir na
// mesa, com rotação do token. Token existente pode não ser exibível
// (token: null, exists: true) — aí só rotacionando dá para ver um novo,
// e o antigo para de funcionar.

import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../api";
import { publicUrl } from "../public-url";
import { ErrorState, Loading, Modal, useToast } from "../components";
import { Icon } from "../icons";
import { getTableQrToken, rotateTableQrToken } from "../resources";
import type { DiningTable, TableQrToken } from "../types";

export function TableQrModal({
  tenantId,
  table,
  onClose,
}: {
  tenantId: string;
  table: DiningTable;
  onClose: () => void;
}) {
  const toast = useToast();
  const [qr, setQr] = useState<TableQrToken | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [confirmingRotate, setConfirmingRotate] = useState(false);
  const linkInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setQr(await getTableQrToken(tenantId, table.id));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, table.id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Link com IP da rede/domínio (nunca localhost: o QR é p/ o celular).
  const [fullUrl, setFullUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!qr?.path) {
      setFullUrl(null);
      return;
    }
    void publicUrl(qr.path).then((url) => {
      if (!cancelled) setFullUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [qr?.path]);

  useEffect(() => {
    if (!fullUrl) {
      setQrImage(null);
      return;
    }
    let cancelled = false;
    // Import dinâmico: a lib de QR só entra no bundle de quem abre o modal.
    import("qrcode")
      .then((mod) =>
        mod.default.toDataURL(fullUrl, {
          width: 480,
          margin: 2,
          color: { dark: "#2e2a24", light: "#ffffff" },
        }),
      )
      .then((dataUrl) => {
        if (!cancelled) setQrImage(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrImage(null);
      });
    return () => {
      cancelled = true;
    };
  }, [fullUrl]);

  async function handleCopy() {
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      toast("success", "Link copiado.");
    } catch {
      linkInputRef.current?.select();
      toast("info", "Selecione e copie o link manualmente.");
    }
  }

  async function handleRotate() {
    setRotating(true);
    try {
      const rotated = await rotateTableQrToken(tenantId, table.id);
      setQr(rotated);
      setConfirmingRotate(false);
      toast("success", "Novo QR gerado. O link antigo parou de funcionar.");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setRotating(false);
    }
  }

  return (
    <Modal title={`QR da mesa · ${table.label}`} onClose={onClose}>
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !qr ? (
        <Loading label="Buscando o QR da mesa…" />
      ) : (
        <div className="qr-panel">
          <p className="muted">
            Quem escaneia abre o cardápio desta mesa, pede pelo celular e pode
            chamar o garçom ou pedir a conta.
          </p>

          {fullUrl ? (
            <>
              {qrImage ? (
                <img
                  className="qr-image"
                  src={qrImage}
                  alt={`QR code do cardápio da ${table.label}`}
                  decoding="async"
                  width={240}
                  height={240}
                />
              ) : (
                <p className="muted">Gerando a imagem do QR…</p>
              )}
              <label className="field">
                <span>Link do cardápio</span>
                <input ref={linkInputRef} value={fullUrl} readOnly onFocus={(e) => e.target.select()} />
              </label>
              <div className="order-actions-row">
                <button type="button" className="button button-secondary" onClick={() => void handleCopy()}>
                  <Icon name="copy" size={16} /> Copiar link
                </button>
                <a className="button button-ghost" href={fullUrl} target="_blank" rel="noreferrer">
                  Abrir cardápio
                </a>
                {qrImage && (
                  <a
                    className="button button-ghost"
                    href={qrImage}
                    download={`qr-${table.label.toLowerCase().replace(/\s+/g, "-")}.png`}
                  >
                    Baixar PNG
                  </a>
                )}
              </div>
            </>
          ) : (
            <div className="alert alert-warning">
              Esta mesa já tem um QR ativo, mas por segurança o link atual não
              pode ser exibido de novo. Para ver um link aqui, gere um novo —
              o QR impresso antigo para de funcionar e precisa ser trocado.
            </div>
          )}

          {!confirmingRotate ? (
            <button
              type="button"
              className="button button-ghost button-text-danger"
              onClick={() => setConfirmingRotate(true)}
            >
              {fullUrl ? "Gerar novo QR (rotacionar)" : "Gerar novo QR"}
            </button>
          ) : (
            <div className="danger-panel">
              <p>
                Gerar um QR novo para <strong>{table.label}</strong>? O link e o
                QR atuais <strong>param de funcionar na hora</strong> — quem
                estiver com o cardápio aberto vai precisar escanear o novo.
              </p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="button button-ghost"
                  onClick={() => setConfirmingRotate(false)}
                  disabled={rotating}
                >
                  Voltar
                </button>
                <button
                  type="button"
                  className="button button-danger"
                  onClick={() => void handleRotate()}
                  disabled={rotating}
                >
                  {rotating ? "Gerando…" : "Sim, gerar novo QR"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
