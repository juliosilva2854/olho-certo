// Componentes base do design system Olho Certo (fase 6): marca,
// modal/drawer, toasts, estados de lista, skeleton, check de sucesso
// animado, contador animado, avatar do estabelecimento e switch.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Icon, type IconName } from "./icons";
import { initials, safeImageUrl } from "./lib";
import {
  ADJUSTMENT_REASON_OPTIONS, type AdjustmentReasonCode,
} from "./types";

/**
 * Logo Olho Certo: olho suave com check na íris. A íris usa a cor de
 * acento do tenant (var(--accent)); o contorno segue currentColor.
 */
export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Olho Certo"
      className="logo-mark"
    >
      <path
        d="M5 32C13.5 17.5 22.5 10 32 10s18.5 7.5 27 22c-8.5 14.5-17.5 22-27 22S13.5 46.5 5 32Z"
        fill="var(--accent-soft)"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="32" r="12.5" fill="var(--accent)" />
      <path
        d="M25.5 32.8l4.6 4.6 8.4-9.4"
        fill="none"
        stroke="var(--accent-ink)"
        strokeWidth="4.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand${compact ? " brand-compact" : ""}`}>
      <Logo size={compact ? 34 : 46} />
      <div className="brand-text">
        <strong>Olho Certo</strong>
        {!compact && <span>Seu salão, no olho certo.</span>}
      </div>
    </div>
  );
}

/**
 * Avatar do estabelecimento: logo (URL das settings) com fallback para
 * as iniciais sobre a cor de acento suave.
 */
export function TenantAvatar({
  name,
  logoUrl,
  size = 40,
}: {
  name: string;
  logoUrl?: string | null;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const safeLogo = safeImageUrl(logoUrl);
  useEffect(() => setFailed(false), [safeLogo]);
  if (safeLogo && !failed) {
    return (
      <img
        className="tenant-avatar tenant-avatar-img"
        src={safeLogo}
        referrerPolicy="no-referrer"
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        style={{ width: size, height: size }}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      className="tenant-avatar"
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
    >
      {initials(name)}
    </span>
  );
}

// ---- Toasts ----

interface Toast {
  id: number;
  kind: "success" | "error" | "info" | "warning";
  message: string;
}

const TOAST_ICONS: Record<Toast["kind"], IconName> = {
  success: "check",
  error: "alert",
  info: "info",
  warning: "bell",
};

const ToastContext = createContext<(kind: Toast["kind"], message: string) => void>(
  () => undefined,
);

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (kind: Toast["kind"], message: string) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-3), { id, kind, message }]);
      window.setTimeout(() => dismiss(id), kind === "error" || kind === "warning" ? 9000 : 5000);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"}>
            <span className="toast-icon" aria-hidden="true">
              <Icon name={TOAST_ICONS[toast.kind]} size={17} />
            </span>
            <span className="toast-message">{toast.message}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="Fechar aviso"
              onClick={() => dismiss(toast.id)}
            >
              <Icon name="x" size={15} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// ---- Modal / drawer ----

// Pilha de diálogos abertos: Esc fecha só o de cima (modal dentro de
// modal não fecha os dois), Tab fica preso no diálogo do topo, o
// foco entra ao abrir e volta para quem abriu ao fechar, e o fundo
// não rola enquanto há diálogo aberto.
const dialogStack: object[] = [];
let scrollLockCount = 0;
let previousBodyOverflow = "";

export function useDialogFocus<T extends HTMLElement>(
  onClose: () => void,
  options?: { initialFocusSelector?: string },
) {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const selectorRef = useRef(options?.initialFocusSelector);
  selectorRef.current = options?.initialFocusSelector;

  useEffect(() => {
    const token = {};
    dialogStack.push(token);
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (scrollLockCount === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    scrollLockCount += 1;

    const container = ref.current;
    if (container && !container.contains(document.activeElement)) {
      const preferred = selectorRef.current
        ? container.querySelector<HTMLElement>(selectorRef.current)
        : null;
      const first = preferred ??
        container.querySelector<HTMLElement>("[autofocus]") ??
        container.querySelector<HTMLElement>(
          "input:not([type=hidden]), select, textarea, " +
            "button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])",
        );
      (first ?? container).focus();
    }

    const onKey = (e: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== token) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !ref.current) return;
      const focusable = Array.from(
        ref.current.querySelectorAll<HTMLElement>(
          "a[href], button:not([disabled]), input:not([disabled])" +
            ":not([type=hidden]), select:not([disabled]), " +
            "textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusable.length === 0) {
        e.preventDefault();
        ref.current.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !ref.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey &&
          (active === last || !ref.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      const index = dialogStack.indexOf(token);
      if (index >= 0) dialogStack.splice(index, 1);
      scrollLockCount = Math.max(0, scrollLockCount - 1);
      if (scrollLockCount === 0)
        document.body.style.overflow = previousBodyOverflow;
      if (previouslyFocused && document.contains(previouslyFocused))
        previouslyFocused.focus();
    };
  }, []);

  return ref;
}

export function Modal({
  title,
  onClose,
  children,
  wide = false,
  xl = false,
  drawer = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** Modal bem largo (comanda do PDV). */
  xl?: boolean;
  /** Painel lateral deslizante em vez de diálogo central. */
  drawer?: boolean;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);

  return (
    <div
      className={`modal-backdrop${drawer ? " modal-backdrop-drawer" : ""}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={[
          "modal",
          wide ? "modal-wide" : "",
          xl ? "modal-xl" : "",
          drawer ? "modal-drawer" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Fechar">
            <Icon name="x" size={19} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = "Excluir",
  busyLabel = "Excluindo…",
  busy = false,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  busyLabel?: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <p className="confirm-message">{message}</p>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      <div className="modal-actions">
        <button type="button" className="button button-ghost" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
        <button
          type="button"
          className="button button-danger"
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? busyLabel : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

// ---- Estados de lista ----

export function Loading({ label = "Carregando…" }: { label?: string }) {
  return (
    <div className="state-box" role="status">
      <span className="spinner" aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

/** Linhas fantasma enquanto a lista carrega (sem pular o layout). */
export function SkeletonList({
  rows = 4,
  label = "Carregando…",
}: {
  rows?: number;
  label?: string;
}) {
  return (
    <div className="skeleton-list" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-row" aria-hidden="true">
          <span className="skeleton-block skeleton-avatar" />
          <span className="skeleton-lines">
            <span className="skeleton-block skeleton-line skeleton-line-wide" />
            <span className="skeleton-block skeleton-line" />
          </span>
          <span className="skeleton-block skeleton-pill" />
        </div>
      ))}
    </div>
  );
}

/** Cartões fantasma (dashboard/admin). */
export function SkeletonCards({ cards = 4 }: { cards?: number }) {
  return (
    <div className="skeleton-cards" role="status" aria-label="Carregando…">
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="skeleton-card" aria-hidden="true">
          <span className="skeleton-block skeleton-line" />
          <span className="skeleton-block skeleton-line skeleton-line-value" />
          <span className="skeleton-block skeleton-line skeleton-line-wide" />
        </div>
      ))}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="state-box state-error" role="alert">
      <span className="state-illustration state-illustration-error" aria-hidden="true">
        <Icon name="alert" size={26} />
      </span>
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="button button-secondary" onClick={onRetry}>
          <Icon name="refresh" size={16} /> Tentar de novo
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  message,
  action,
  icon = "eye",
}: {
  title: string;
  message: string;
  action?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="state-box">
      <span className="state-illustration" aria-hidden="true">
        <Icon name={icon} size={28} />
      </span>
      <p className="state-title">{title}</p>
      <p>{message}</p>
      {action}
    </div>
  );
}

export function ReadOnlyNotice() {
  return (
    <div className="alert alert-info">
      <Icon name="lock" size={16} />
      <span>
        Você está em modo leitura: só dono e gerente podem alterar cadastros.
      </span>
    </div>
  );
}

/** Check de sucesso desenhado na hora (fechar comanda, Pix, pedido QR). */
export function SuccessCheck({ size = 72 }: { size?: number }) {
  return (
    <svg
      className="success-check"
      width={size}
      height={size}
      viewBox="0 0 72 72"
      role="img"
      aria-label="Sucesso"
    >
      <circle className="success-check-circle" cx="36" cy="36" r="32" />
      <path className="success-check-mark" d="M22 37.5 32 47 51 26" />
    </svg>
  );
}

/**
 * Número que conta até o valor (dashboard/admin). Respeita
 * prefers-reduced-motion; anima da exibição anterior para a nova.
 */
export function AnimatedNumber({
  value,
  format,
}: {
  value: number;
  format: (value: number) => string;
}) {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const from = fromRef.current;
    if (from === value) {
      setDisplay(value);
      return;
    }
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduced) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    const start = performance.now();
    const duration = 650;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = from + (value - from) * eased;
      setDisplay(current);
      fromRef.current = current;
      if (t < 1) frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      fromRef.current = value;
    };
  }, [value]);

  return <>{format(display)}</>;
}

/** Interruptor liga/desliga com rótulo (checkbox acessível por baixo). */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`switch-field${disabled ? " switch-disabled" : ""}`}>
      <span className="switch-text">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </span>
      <input
        type="checkbox"
        className="switch-input"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" />
      </span>
    </label>
  );
}

/** Relógio ao vivo para tempos decorridos (PDV/KDS). */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Indicador discreto do tempo real: conectado ou atualizando por polling. */
export function LiveIndicator({ connected }: { connected: boolean }) {
  return (
    <span
      className={`live-pill${connected ? " live-pill-on" : " live-pill-off"}`}
      role="status"
      title={
        connected
          ? "Tempo real conectado: a tela atualiza sozinha."
          : "Tempo real reconectando: a tela atualiza a cada 15 segundos."
      }
    >
      <span className="live-dot" aria-hidden="true" />
      {connected ? "Tempo real" : "Reconectando…"}
    </span>
  );
}

/** Seletor de quantidade com botões grandes para toque (- valor +). */
export function QtyStepper({
  value,
  onChange,
  min = 0,
  max = 99,
  label,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  label: string;
}) {
  return (
    <span className="qty-stepper" role="group" aria-label={label}>
      <button
        type="button"
        className="qty-button"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={value <= min}
        aria-label={`Diminuir ${label}`}
      >
        <Icon name="minus" size={18} />
      </button>
      <span className="qty-value" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className="qty-button"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
        aria-label={`Aumentar ${label}`}
      >
        <Icon name="plus" size={18} />
      </button>
    </span>
  );
}

/**
 * Motivo de cancelamento/desconto (0019): lista + texto livre.
 * Quem usa valida com reasonIsValid antes de confirmar; o servidor
 * impõe de novo (400 com reasonRequired se faltar).
 */
export function ReasonPicker({
  code, text, onCodeChange, onTextChange, label = "Motivo",
  required = true,
}: {
  code: AdjustmentReasonCode | "";
  text: string;
  onCodeChange: (code: AdjustmentReasonCode | "") => void;
  onTextChange: (text: string) => void;
  label?: string;
  required?: boolean;
}) {
  return (
    <div className="reason-picker">
      <label className="field">
        <span>{label}{required ? " (obrigatório)" : ""}</span>
        <select
          value={code}
          onChange={(e) =>
            onCodeChange(e.target.value as AdjustmentReasonCode | "")}
          aria-label={label}
        >
          <option value="">Escolha um motivo…</option>
          {ADJUSTMENT_REASON_OPTIONS.map((option) => (
            <option key={option.code} value={option.code}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>
          Detalhe{code === "outro" ? " (obrigatório)" : " (opcional)"}
        </span>
        <input
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder="Ex.: cliente desistiu depois de pedir"
          maxLength={500}
        />
      </label>
    </div>
  );
}
