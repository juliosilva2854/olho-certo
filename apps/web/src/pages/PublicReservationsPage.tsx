// Link público de reservas e fila (/reservar/:token), sem login.
// Mobile-first: reservar mesa com disponibilidade real por horário,
// entrar na fila virtual e acompanhar os dois pelo link próprio
// (/reservar/:token/acompanhar/:tracking ou /fila/:tracking), com
// polling. O código curto é só referência; quem abre o
// acompanhamento é o trackingToken guardado no aparelho.

import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import { errorMessage } from "../api";
import {
  Brand,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Loading,
  QtyStepper,
  SuccessCheck,
  TenantAvatar,
} from "../components";
import { Icon } from "../icons";
import {
  addDaysToDateStr,
  dateStrInTz,
  formatDate,
  formatPhone,
  formatTime,
  plural,
} from "../lib";
import { publicUrlSync } from "../public-url";
import {
  cancelPublicReservation,
  cancelPublicWaitlist,
  getPublicAvailability,
  getPublicReservationTracking,
  getPublicReservationsInfo,
  getPublicWaitlistTracking,
  submitPublicReservation,
  submitPublicWaitlist,
} from "../resources";
import {
  RESERVATION_STATUS_LABELS,
  WAITLIST_STATUS_LABELS,
  type AvailabilitySlot,
  type PublicReservationsInfo,
  type Reservation,
  type WaitlistEntry,
} from "../types";

function storageKey(token: string, kind: "reservation" | "waitlist") {
  return `olho-certo.reservations-${kind}.${token}`;
}

function readStored(token: string, kind: "reservation" | "waitlist") {
  try {
    return localStorage.getItem(storageKey(token, kind));
  } catch {
    return null;
  }
}

function storeTracking(
  token: string, kind: "reservation" | "waitlist", value: string | null,
) {
  try {
    if (value) localStorage.setItem(storageKey(token, kind), value);
    else localStorage.removeItem(storageKey(token, kind));
  } catch { /* sem storage: o link continua valendo */ }
}

const SLOT_REASON_LABELS: Record<string, string> = {
  past: "já passou",
  min_advance: "cedo demais",
  full: "lotado",
};

export function PublicReservationsPage({
  token,
  initialReservationTracking,
  initialWaitlistTracking,
}: {
  token: string;
  initialReservationTracking?: string;
  initialWaitlistTracking?: string;
}) {
  const [info, setInfo] = useState<PublicReservationsInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"reserve" | "waitlist">("reserve");
  const [reservationTracking, setReservationTracking] =
    useState<string | null>(() =>
      initialReservationTracking ?? readStored(token, "reservation"));
  const [waitlistTracking, setWaitlistTracking] =
    useState<string | null>(() =>
      initialWaitlistTracking ?? readStored(token, "waitlist"));
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem("olho-certo.publicTheme");
      if (saved === "light" || saved === "dark") return saved;
    } catch { /* sem storage */ }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark" : "light";
  });

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try { localStorage.setItem("olho-certo.publicTheme", next); }
    catch { /* ok */ }
  }

  const load = useCallback(async () => {
    setError(null);
    try {
      const loaded = await getPublicReservationsInfo(token);
      setInfo(loaded);
      if (!loaded.config.reservationsEnabled &&
          loaded.config.waitlistEnabled)
        setTab("waitlist");
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  // Estado da fila no topo atualiza sozinho.
  useEffect(() => {
    if (!info || reservationTracking || waitlistTracking) return;
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [info, reservationTracking, waitlistTracking, load]);

  const shell = (children: React.ReactNode) => (
    <main
      className="public-menu"
      data-theme={theme}
      data-accent={info?.settings.accentColor ?? "verde"}
    >
      <header className="public-hero">
        <div className="public-hero-top">
          <Brand compact />
          <button
            type="button"
            className="button button-ghost public-theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === "dark"
              ? "Usar tema claro" : "Usar tema escuro"}
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} size={19} />
          </button>
        </div>
        {info && (
          <>
            <div className="public-hero-identity">
              <TenantAvatar
                name={info.settings.displayName}
                logoUrl={info.settings.logoUrl}
                size={56}
              />
              <h1>{info.settings.displayName}</h1>
            </div>
            <p>
              Reserve sua mesa ou entre na fila de espera — sem login,
              direto daqui.
            </p>
            <div className="public-delivery-facts">
              <span className="badge badge-status">
                <Icon name="clock" size={14} /> Reservas{" "}
                {info.config.opensAt}–{info.config.closesAt}
              </span>
              {info.config.waitlistEnabled && (
                <span className="badge badge-status">
                  <Icon name="users" size={14} /> Fila:{" "}
                  {info.waitlist.waitingCount === 0
                    ? "sem espera agora"
                    : `${plural(info.waitlist.waitingCount,
                        "grupo", "grupos")} · ~${
                        info.waitlist.estimatedWaitMinutes} min`}
                </span>
              )}
            </div>
          </>
        )}
      </header>
      <div className="public-body">{children}</div>
    </main>
  );

  if (error && !info) {
    return shell(
      <ErrorState
        message="Não deu para abrir este link. Confira se ele está certinho ou peça um novo para a casa."
        onRetry={() => void load()}
      />,
    );
  }
  if (!info) {
    return shell(<Loading label="Abrindo reservas e fila…" />);
  }

  if (reservationTracking) {
    return shell(
      <ReservationTrackingView
        token={token}
        trackingToken={reservationTracking}
        onDone={() => {
          storeTracking(token, "reservation", null);
          setReservationTracking(null);
          void load();
        }}
      />,
    );
  }
  if (waitlistTracking) {
    return shell(
      <WaitlistTrackingView
        token={token}
        trackingToken={waitlistTracking}
        onDone={() => {
          storeTracking(token, "waitlist", null);
          setWaitlistTracking(null);
          void load();
        }}
      />,
    );
  }

  const { config } = info;
  if (!config.reservationsEnabled && !config.waitlistEnabled) {
    return shell(
      <EmptyState
        icon="calendar"
        title="Reservas e fila fechadas no momento"
        message="A casa não está recebendo reservas nem fila pelo link agora. Fale direto com a equipe."
      />,
    );
  }

  return shell(
    <>
      <div className="tabs public-reservations-tabs" role="tablist"
        aria-label="Reservar ou entrar na fila">
        {config.reservationsEnabled && (
          <button
            type="button" role="tab"
            aria-selected={tab === "reserve"}
            className={`tab${tab === "reserve" ? " active" : ""}`}
            onClick={() => setTab("reserve")}
          >
            <Icon name="calendar" size={16} /> Reservar mesa
          </button>
        )}
        {config.waitlistEnabled && (
          <button
            type="button" role="tab"
            aria-selected={tab === "waitlist"}
            className={`tab${tab === "waitlist" ? " active" : ""}`}
            onClick={() => setTab("waitlist")}
          >
            <Icon name="users" size={16} /> Entrar na fila
          </button>
        )}
      </div>

      {tab === "reserve" && config.reservationsEnabled ? (
        <ReserveForm
          token={token}
          info={info}
          onReserved={(tracking) => {
            storeTracking(token, "reservation", tracking);
            setReservationTracking(tracking);
          }}
        />
      ) : (
        <WaitlistForm
          token={token}
          info={info}
          onJoined={(tracking) => {
            storeTracking(token, "waitlist", tracking);
            setWaitlistTracking(tracking);
          }}
        />
      )}
    </>,
  );
}

function ReserveForm({
  token, info, onReserved,
}: {
  token: string;
  info: PublicReservationsInfo;
  onReserved: (trackingToken: string) => void;
}) {
  const { config } = info;
  const today = dateStrInTz(new Date(), config.timezone);
  const maxDate = addDaysToDateStr(today, config.maxAdvanceDays);
  const [date, setDate] = useState(today);
  const [partySize, setPartySize] = useState(2);
  const [slots, setSlots] = useState<AvailabilitySlot[] | null>(null);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AvailabilitySlot | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadSlots = useCallback(async () => {
    setSlotsError(null);
    try {
      const result = await getPublicAvailability(token, date, partySize);
      setSlots(result.slots);
      setSelected((current) => {
        if (!current) return null;
        const match = result.slots.find(
          (slot) => slot.startsAt === current.startsAt);
        return match?.available ? match : null;
      });
    } catch (err) {
      setSlots(null);
      setSlotsError(errorMessage(err));
    }
  }, [token, date, partySize]);

  useEffect(() => { void loadSlots(); }, [loadSlots]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selected) return setError("Escolha um horário livre.");
    if (!name.trim()) return setError("Informe seu nome.");
    if (phone.replace(/\D/g, "").length < 10)
      return setError("Informe o telefone com DDD.");
    setBusy(true);
    setError(null);
    try {
      const result = await submitPublicReservation(token, {
        name: name.trim(), phone: phone.trim(), partySize,
        reservedAt: selected.startsAt,
        notes: notes.trim() || undefined,
      });
      onReserved(result.trackingToken);
    } catch (err) {
      setError(errorMessage(err));
      void loadSlots();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="form card public-form-card">
      <div className="form-row">
        <label className="field">
          <span>Data</span>
          <input
            type="date" required min={today} max={maxDate} value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <div className="field">
          <span className="field-label">
            Pessoas (máx. {config.maxPartySize} pelo link)
          </span>
          <QtyStepper
            value={partySize} min={1} max={config.maxPartySize}
            onChange={setPartySize}
            label="Quantidade de pessoas"
          />
        </div>
      </div>

      <div className="field">
        <span className="field-label">Horários livres</span>
        {slotsError ? (
          <div className="alert alert-error" role="alert">
            {slotsError}{" "}
            <button type="button" className="button button-ghost button-small"
              onClick={() => void loadSlots()}>
              Tentar de novo
            </button>
          </div>
        ) : slots === null ? (
          <Loading label="Conferindo horários…" />
        ) : slots.every((slot) => !slot.available) ? (
          <p className="muted" role="status">
            Nenhum horário livre para {plural(partySize,
              "pessoa", "pessoas")} neste dia. Tente outro dia — ou
            entre na fila de espera quando chegar.
          </p>
        ) : (
          <div className="slot-grid" role="radiogroup"
            aria-label="Horários disponíveis">
            {slots.map((slot) => (
              <button
                key={slot.startsAt} type="button" role="radio"
                aria-checked={selected?.startsAt === slot.startsAt}
                disabled={!slot.available}
                className={`slot-option${
                  selected?.startsAt === slot.startsAt
                    ? " slot-selected" : ""}`}
                onClick={() => setSelected(slot)}
              >
                <strong>{slot.time}</strong>
                <small>
                  {slot.available
                    ? `${slot.remainingPeople} lugares`
                    : SLOT_REASON_LABELS[slot.reason ?? ""] ?? "indisponível"}
                </small>
              </button>
            ))}
          </div>
        )}
        <small>
          {config.autoConfirm
            ? "Reserva confirmada na hora."
            : "A casa confirma sua reserva em seguida."}{" "}
          Seguramos a mesa por {config.toleranceMinutes} min de atraso.
        </small>
      </div>

      <label className="field">
        <span>Seu nome</span>
        <input value={name} required autoComplete="name"
          onChange={(e) => setName(e.target.value)}
          placeholder="Ex.: Ana Silva" />
      </label>
      <label className="field">
        <span>Telefone / WhatsApp (DDD + número)</span>
        <input value={phone} required inputMode="tel"
          autoComplete="tel"
          onChange={(e) => setPhone(e.target.value)}
          placeholder="(11) 98765-4321" />
      </label>
      <label className="field">
        <span>Observações (opcional)</span>
        <textarea value={notes} maxLength={500} rows={2}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Aniversário, perto da janela, cadeira de bebê…" />
      </label>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <button type="submit" className="button button-primary"
        disabled={busy || !selected}>
        {busy
          ? "Reservando…"
          : selected
            ? `Reservar ${selected.time} · ${plural(
                partySize, "pessoa", "pessoas")}`
            : "Escolha um horário"}
      </button>
    </form>
  );
}

function WaitlistForm({
  token, info, onJoined,
}: {
  token: string;
  info: PublicReservationsInfo;
  onJoined: (trackingToken: string) => void;
}) {
  const [partySize, setPartySize] = useState(2);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { waitlist } = info;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Informe seu nome.");
    if (phone.replace(/\D/g, "").length < 10)
      return setError("Informe o telefone com DDD.");
    setBusy(true);
    setError(null);
    try {
      const result = await submitPublicWaitlist(token, {
        name: name.trim(), phone: phone.trim(), partySize,
        notes: notes.trim() || undefined,
      });
      onJoined(result.trackingToken);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="form card public-form-card">
      <p className="muted" role="status">
        {waitlist.waitingCount === 0
          ? "Fila vazia agora: entrando, você é o próximo."
          : `${plural(waitlist.waitingCount, "grupo", "grupos")} ` +
            `aguardando · espera estimada de ` +
            `~${waitlist.estimatedWaitMinutes} min para quem entra agora.`}
      </p>
      <div className="field">
        <span className="field-label">Pessoas</span>
        <QtyStepper
          value={partySize} min={1} max={50}
          onChange={setPartySize}
          label="Quantidade de pessoas"
        />
      </div>
      <label className="field">
        <span>Seu nome</span>
        <input value={name} required autoComplete="name"
          onChange={(e) => setName(e.target.value)}
          placeholder="Ex.: Diego" />
      </label>
      <label className="field">
        <span>Telefone / WhatsApp (DDD + número)</span>
        <input value={phone} required inputMode="tel"
          autoComplete="tel"
          onChange={(e) => setPhone(e.target.value)}
          placeholder="(11) 98765-4321" />
        <small>
          Um telefone, um lugar na fila. Avisamos nesta tela quando
          sua mesa estiver pronta.
        </small>
      </label>
      <label className="field">
        <span>Observações (opcional)</span>
        <textarea value={notes} maxLength={500} rows={2}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Prefere varanda, cadeira de bebê…" />
      </label>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <button type="submit" className="button button-primary"
        disabled={busy}>
        {busy ? "Entrando…" : "Entrar na fila"}
      </button>
    </form>
  );
}

function ReservationTrackingView({
  token, trackingToken, onDone,
}: {
  token: string;
  trackingToken: string;
  onDone: () => void;
}) {
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [tolerance, setTolerance] = useState(15);
  const [error, setError] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getPublicReservationTracking(
        token, trackingToken);
      setReservation(result.reservation);
      setTolerance(result.toleranceMinutes);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [token, trackingToken]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (error && !reservation) {
    return (
      <ErrorState
        message="Não encontramos esta reserva neste link. Confira o link de acompanhamento ou fale com a casa."
        onRetry={() => void load()}
      />
    );
  }
  if (!reservation) return <Loading label="Buscando sua reserva…" />;

  const active = reservation.status === "pendente" ||
    reservation.status === "confirmada";
  const trackingUrl = publicUrlSync(
    `/reservar/${token}/acompanhar/${trackingToken}`);

  return (
    <section className="card public-sent" role="status">
      {reservation.status === "confirmada" && <SuccessCheck size={72} />}
      <h2>
        {reservation.status === "confirmada"
          ? "Reserva confirmada!"
          : reservation.status === "pendente"
            ? "Reserva recebida"
            : RESERVATION_STATUS_LABELS[reservation.status]}
      </h2>
      <p className="public-tracking-big">
        {formatDate(reservation.reservedAt)} às{" "}
        {formatTime(reservation.reservedAt)}
      </p>
      <p className="muted">
        {reservation.customerName} ·{" "}
        {plural(reservation.partySize, "pessoa", "pessoas")} · código{" "}
        <strong>{reservation.code}</strong>
        {reservation.tableLabel && <> · {reservation.tableLabel}</>}
      </p>
      <p className="muted">
        {reservation.status === "pendente" &&
          "A casa ainda vai confirmar. Esta página atualiza sozinha."}
        {reservation.status === "confirmada" &&
          `Chegue no horário: seguramos a mesa por ${tolerance} min ` +
          "de atraso. Guarde este link para acompanhar ou cancelar."}
        {reservation.status === "sentada" &&
          "Você já foi acomodado. Bom apetite!"}
        {reservation.status === "cancelada" &&
          "Esta reserva foi cancelada."}
        {reservation.status === "no_show" &&
          "A reserva foi encerrada por não comparecimento."}
      </p>
      <label className="field public-tracking-link">
        <span>Link de acompanhamento</span>
        <input readOnly value={trackingUrl}
          onFocus={(e) => e.target.select()} />
      </label>
      <div className="modal-actions">
        <button type="button" className="button button-ghost"
          onClick={onDone}>
          Voltar
        </button>
        {active && (
          <button type="button" className="button button-danger"
            disabled={busy}
            onClick={() => setConfirmingCancel(true)}>
            Cancelar reserva
          </button>
        )}
      </div>
      {confirmingCancel && (
        <ConfirmDialog
          title="Cancelar sua reserva?"
          message={`A mesa das ${formatTime(reservation.reservedAt)} será liberada para outra pessoa.`}
          confirmLabel="Cancelar reserva"
          busyLabel="Cancelando…"
          busy={busy}
          onClose={() => setConfirmingCancel(false)}
          onConfirm={() => {
            setBusy(true);
            void cancelPublicReservation(token, trackingToken)
              .then((result) => {
                setReservation(result.reservation);
                setConfirmingCancel(false);
              })
              .catch((err) => setError(errorMessage(err)))
              .finally(() => setBusy(false));
          }}
        />
      )}
    </section>
  );
}

function WaitlistTrackingView({
  token, trackingToken, onDone,
}: {
  token: string;
  trackingToken: string;
  onDone: () => void;
}) {
  const [entry, setEntry] = useState<WaitlistEntry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getPublicWaitlistTracking(token, trackingToken);
      setEntry(result.entry);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [token, trackingToken]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (error && !entry) {
    return (
      <ErrorState
        message="Não encontramos você nesta fila. Confira o link de acompanhamento ou entre de novo."
        onRetry={() => void load()}
      />
    );
  }
  if (!entry) return <Loading label="Buscando seu lugar na fila…" />;

  const active = entry.status === "aguardando" ||
    entry.status === "chamado";
  const trackingUrl = publicUrlSync(
    `/reservar/${token}/fila/${trackingToken}`);

  return (
    <section
      className={`card public-sent${entry.status === "chamado"
        ? " waitlist-called-public" : ""}`}
      role="status"
      aria-live="polite"
    >
      {entry.status === "chamado" ? (
        <>
          <span className="waitlist-called-label">
            <Icon name="bell" size={20} /> Sua mesa está pronta!
          </span>
          <p className="public-tracking-big">{entry.customerName}</p>
          <p className="muted">
            Procure a equipe na entrada e informe o código{" "}
            <strong>{entry.code}</strong>.
          </p>
        </>
      ) : entry.status === "aguardando" ? (
        <>
          <span className="waitlist-called-label">Você está na fila</span>
          <p className="public-tracking-big">
            {entry.position}º lugar
          </p>
          <p className="muted">
            {entry.customerName} ·{" "}
            {plural(entry.partySize, "pessoa", "pessoas")} · código{" "}
            <strong>{entry.code}</strong>
            {entry.estimatedWaitMinutes !== null && (
              <> · espera estimada{" "}
                {entry.estimatedWaitMinutes === 0
                  ? "mesa livre agora"
                  : `~${entry.estimatedWaitMinutes} min`}
              </>
            )}
          </p>
          <p className="muted">
            Fique por perto e de olho nesta página: avisamos aqui
            quando chamarem você.
          </p>
        </>
      ) : (
        <>
          <h2>{WAITLIST_STATUS_LABELS[entry.status]}</h2>
          <p className="muted">
            {entry.status === "sentado"
              ? `Você foi acomodado${entry.tableLabel
                  ? ` em ${entry.tableLabel}` : ""}. Bom apetite!`
              : "Você saiu da fila."}
          </p>
        </>
      )}
      {entry.phone && active && (
        <p className="muted">
          Telefone na fila: {formatPhone(entry.phone)}
        </p>
      )}
      <label className="field public-tracking-link">
        <span>Link de acompanhamento</span>
        <input readOnly value={trackingUrl}
          onFocus={(e) => e.target.select()} />
      </label>
      <div className="modal-actions">
        <button type="button" className="button button-ghost"
          onClick={onDone}>
          Voltar
        </button>
        {active && (
          <button type="button" className="button button-danger"
            disabled={busy}
            onClick={() => setConfirmingCancel(true)}>
            Sair da fila
          </button>
        )}
      </div>
      {confirmingCancel && (
        <ConfirmDialog
          title="Sair da fila?"
          message="Você perde seu lugar. Para voltar, é só entrar de novo pelo link."
          confirmLabel="Sair da fila"
          busyLabel="Saindo…"
          busy={busy}
          onClose={() => setConfirmingCancel(false)}
          onConfirm={() => {
            setBusy(true);
            void cancelPublicWaitlist(token, trackingToken)
              .then((result) => {
                setEntry(result.entry);
                setConfirmingCancel(false);
              })
              .catch((err) => setError(errorMessage(err)))
              .finally(() => setBusy(false));
          }}
        />
      )}
    </section>
  );
}
