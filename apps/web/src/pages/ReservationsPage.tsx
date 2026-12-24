// Reservas e fila de espera (0017): agenda do dia/próximos dias,
// confirmar/recusar, sentar ligando à mesa e abrindo a comanda,
// no-show com tolerância; fila presencial + virtual com posição e
// estimativa, chamar próximo (inclusive pela sugestão da câmera
// quando a mesa vaga — confirmação humana sempre), sentar da fila.
// Tempo real por SSE (reservation.updated/waitlist.updated) com
// polling de reserva do useTenantEvents. Configurar e girar o link
// público: só dono/gerente. Cozinha não entra.

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LiveIndicator,
  Modal,
  SkeletonList,
  Switch,
  useNow,
  useToast,
} from "../components";
import { Icon } from "../icons";
import {
  addDaysToDateStr,
  businessToday,
  copyText,
  dateStrInTz,
  elapsedSecondsSince,
  formatDate,
  formatElapsed,
  formatPhone,
  formatTime,
  isoToZonedLocalInput,
  plural,
  zonedLocalInputToIso,
} from "../lib";
import { publicUrl } from "../public-url";
import { alertMessage, useTenantEvents } from "../realtime";
import {
  callNextWaitlist,
  createReservation,
  createWaitlistEntry,
  getReservationConfig,
  getReservationPublicTokenState,
  getWaitlistBoard,
  listReservations,
  listTables,
  reservationAction,
  rotateReservationPublicToken,
  seatReservation,
  seatWaitlistEntry,
  updateReservation,
  updateReservationConfig,
  waitlistAction,
} from "../resources";
import {
  RESERVATION_STATUS_LABELS,
  WAITLIST_STATUS_LABELS,
  canOperateReservations,
  canWrite,
  type DiningTable,
  type Reservation,
  type ReservationConfig,
  type ReservationStatus,
  type WaitlistBoard,
  type WaitlistEntry,
} from "../types";

type AgendaMode = "day" | "week";
type StatusFilter = ReservationStatus | "all" | "active";

export function ReservationsPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const tenantId = activeTenant?.id;
  const manager = canWrite(activeTenant?.role);
  const now = useNow(30_000);

  const [config, setConfig] = useState<ReservationConfig | null>(null);
  const [reservations, setReservations] = useState<Reservation[] | null>(
    null);
  const [board, setBoard] = useState<WaitlistBoard | null>(null);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [agendaMode, setAgendaMode] = useState<AgendaMode>("day");
  const [agendaDate, setAgendaDate] = useState(businessToday());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [reservationForm, setReservationForm] =
    useState<Reservation | "new" | null>(null);
  const [waitlistFormOpen, setWaitlistFormOpen] = useState(false);
  const [seating, setSeating] = useState<
    | { kind: "reservation"; item: Reservation }
    | { kind: "waitlist"; item: WaitlistEntry }
    | null>(null);
  const [confirming, setConfirming] = useState<{
    title: string; message: string; confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);

  const load = useCallback(async () => {
    if (!tenantId) return;
    try {
      const [loadedConfig, loadedBoard, loadedTables] =
        await Promise.all([
          getReservationConfig(tenantId),
          getWaitlistBoard(tenantId, true),
          listTables(tenantId),
        ]);
      const list = agendaMode === "day"
        ? await listReservations(tenantId, { date: agendaDate })
        : await listReservations(tenantId, {
            from: agendaDate,
            to: addDaysToDateStr(agendaDate, 6),
          });
      setConfig(loadedConfig);
      setBoard(loadedBoard);
      setTables(loadedTables);
      setReservations(list.reservations);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, agendaMode, agendaDate]);

  useEffect(() => { void load(); }, [load]);

  const connected = useTenantEvents(tenantId, {
    onRefresh: () => void load(),
    onAlert: (event) => toast("info", alertMessage(event)),
  });

  const visibleReservations = useMemo(() => {
    if (!reservations) return [];
    if (statusFilter === "all") return reservations;
    if (statusFilter === "active")
      return reservations.filter(
        (r) => r.status === "pendente" || r.status === "confirmada" ||
          r.status === "sentada");
    return reservations.filter((r) => r.status === statusFilter);
  }, [reservations, statusFilter]);

  const activeEntries = useMemo(
    () => (board?.entries ?? []).filter(
      (e) => e.status === "aguardando" || e.status === "chamado"),
    [board]);
  const calledEntries = activeEntries.filter(
    (e) => e.status === "chamado");
  const waitingEntries = activeEntries.filter(
    (e) => e.status === "aguardando");
  const finishedEntries = useMemo(
    () => (board?.entries ?? []).filter(
      (e) => e.status === "sentado" || e.status === "cancelado"),
    [board]);

  if (!activeTenant || !tenantId) return null;

  if (!canOperateReservations(activeTenant.role)) {
    return (
      <div className="page">
        <header className="page-header">
          <div>
            <h1>Reservas e Fila</h1>
            <p className="page-subtitle">
              Reservas e fila de espera são do salão e do caixa.
            </p>
          </div>
        </header>
        <EmptyState
          icon="calendar"
          title="Tela restrita ao salão"
          message="Seu papel é cozinha: sua tela principal é o KDS. Reservas e fila ficam com garçom, caixa, gerente e dono."
        />
      </div>
    );
  }

  async function run(
    id: string, action: () => Promise<unknown>, success: string,
  ) {
    setBusyId(id);
    try {
      await action();
      toast("success", success);
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  const todayStr = config
    ? dateStrInTz(new Date(), config.timezone) : businessToday();
  const pendingCount = (reservations ?? []).filter(
    (r) => r.status === "pendente").length;
  const suggestion = board && board.freeTableAlerts.length > 0 &&
    waitingEntries.length > 0 ? board.freeTableAlerts[0] : null;
  const nextEntry = waitingEntries[0] ?? null;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Reservas e Fila</h1>
          <p className="page-subtitle">
            Agenda de reservas e fila de espera de {activeTenant.name}
          </p>
        </div>
        <div className="page-actions">
          <LiveIndicator connected={connected} />
          {manager && (
            <>
              <button
                type="button" className="button button-secondary"
                onClick={() => setLinkOpen(true)}
              >
                <Icon name="qr" size={17} /> Link e QR da porta
              </button>
              <button
                type="button" className="button button-secondary"
                onClick={() => setConfigOpen(true)}
              >
                <Icon name="settings" size={17} /> Configurar
              </button>
            </>
          )}
          <button
            type="button" className="button button-secondary"
            onClick={() => setWaitlistFormOpen(true)}
          >
            <Icon name="users" size={17} /> Adicionar à fila
          </button>
          <button
            type="button" className="button button-primary"
            onClick={() => setReservationForm("new")}
          >
            <Icon name="plus" size={17} /> Nova reserva
          </button>
        </div>
      </header>

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !config || !reservations || !board ? (
        <SkeletonList rows={5} label="Carregando reservas e fila…" />
      ) : (
        <>
          <div className="summary-grid reservations-summary">
            <div className="summary-card">
              <span className="summary-label">Reservas na agenda</span>
              <strong>{visibleReservations.length}</strong>
              <small>
                {pendingCount > 0
                  ? `${plural(pendingCount, "pendente", "pendentes")} p/ confirmar`
                  : "nenhuma pendente"}
              </small>
            </div>
            <div className="summary-card">
              <span className="summary-label">Na fila</span>
              <strong>{board.summary.waiting}</strong>
              <small>
                {board.summary.called > 0
                  ? `${plural(board.summary.called, "chamado", "chamados")} aguardando sentar`
                  : "ninguém chamado agora"}
              </small>
            </div>
            <div className="summary-card">
              <span className="summary-label">Mesas livres</span>
              <strong>
                {board.summary.freeTables}
                <small> de {board.summary.activeTables}</small>
              </strong>
              <small>prontas p/ sentar reserva ou fila</small>
            </div>
            <div className="summary-card">
              <span className="summary-label">Link público</span>
              <strong>
                {config.reservationsEnabled || config.waitlistEnabled
                  ? "Aberto" : "Fechado"}
              </strong>
              <small>
                {config.hasPublicToken
                  ? "QR da porta gerado"
                  : "gere o link em “Link e QR da porta”"}
              </small>
            </div>
          </div>

          {suggestion && nextEntry && (
            <div className="alert alert-info reservations-suggestion"
              role="status">
              <Icon name="camera" size={20} />
              <span>
                <strong>
                  {suggestion.tableLabel ?? "Uma mesa"} vagou
                </strong>{" "}
                (câmera) e há {plural(board.summary.waiting,
                  "grupo", "grupos")} na fila. Chamar{" "}
                <strong>{nextEntry.customerName}</strong> (
                {plural(nextEntry.partySize, "pessoa", "pessoas")})?
              </span>
              <button
                type="button" className="button button-primary"
                disabled={busyId !== null}
                onClick={() => void run("call-next", async () => {
                  await callNextWaitlist(
                    tenantId, suggestion.tableId);
                }, `${nextEntry.customerName} foi chamado.`)}
              >
                <Icon name="bell" size={16} /> Chamar próximo
              </button>
            </div>
          )}

          <div className="reservations-layout">
            <section className="card reservations-panel"
              aria-label="Reservas">
              <div className="reservations-panel-head">
                <h2>
                  <Icon name="calendar" size={19} /> Reservas
                </h2>
                <div className="reservations-agenda-controls">
                  <div className="tabs" role="group"
                    aria-label="Período da agenda">
                    <button
                      type="button"
                      className={`tab${agendaMode === "day" ? " active" : ""}`}
                      onClick={() => {
                        setAgendaMode("day");
                        setAgendaDate(todayStr);
                      }}
                    >
                      Hoje
                    </button>
                    <button
                      type="button"
                      className={`tab${agendaMode === "week" ? " active" : ""}`}
                      onClick={() => setAgendaMode("week")}
                    >
                      Próximos 7 dias
                    </button>
                  </div>
                  <input
                    type="date" value={agendaDate}
                    aria-label="Data da agenda"
                    onChange={(e) => setAgendaDate(e.target.value)}
                  />
                </div>
              </div>
              <div className="area-chips" role="group"
                aria-label="Filtrar por status">
                {([
                  ["active", "Ativas"],
                  ["pendente", "Pendentes"],
                  ["confirmada", "Confirmadas"],
                  ["sentada", "Sentadas"],
                  ["no_show", "No-show"],
                  ["cancelada", "Canceladas"],
                  ["all", "Todas"],
                ] as [StatusFilter, string][]).map(([value, label]) => (
                  <button
                    key={value} type="button"
                    className={`chip${statusFilter === value ? " chip-active" : ""}`}
                    aria-pressed={statusFilter === value}
                    onClick={() => setStatusFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {visibleReservations.length === 0 ? (
                <EmptyState
                  icon="calendar"
                  title="Nenhuma reserva aqui"
                  message={
                    config.reservationsEnabled
                      ? "Reservas do link público e as anotadas pela equipe aparecem nesta agenda."
                      : "Reservas pelo link estão desligadas; a equipe ainda pode anotar pelo botão Nova reserva."
                  }
                />
              ) : (
                <ul className="item-list">
                  {visibleReservations.map((reservation) => (
                    <ReservationRow
                      key={reservation.id}
                      reservation={reservation}
                      showDate={agendaMode === "week" ||
                        agendaDate !== todayStr}
                      busy={busyId === reservation.id}
                      onConfirm={() => void run(
                        reservation.id,
                        () => reservationAction(
                          tenantId, reservation.id, "confirm"),
                        `Reserva de ${reservation.customerName} confirmada.`)}
                      onSeat={() => setSeating(
                        { kind: "reservation", item: reservation })}
                      onEdit={() => setReservationForm(reservation)}
                      onNoShow={() => setConfirming({
                        title: "Marcar no-show?",
                        message:
                          `${reservation.customerName} não apareceu ` +
                          `para a reserva das ${formatTime(reservation.reservedAt)} ` +
                          `(${reservation.code}). A mesa/janela é liberada.`,
                        confirmLabel: "Marcar no-show",
                        run: async () => {
                          try {
                            await reservationAction(
                              tenantId, reservation.id, "no-show");
                          } catch (err) {
                            // Tolerância ainda correndo: confirma de novo.
                            if (!errorMessage(err).includes("tolerância"))
                              throw err;
                            await reservationAction(
                              tenantId, reservation.id, "no-show",
                              { force: true });
                          }
                          toast("success", "No-show registrado.");
                          await load();
                        },
                      })}
                      onCancel={() => setConfirming({
                        title: reservation.status === "pendente"
                          ? "Recusar reserva?" : "Cancelar reserva?",
                        message:
                          `A reserva de ${reservation.customerName} ` +
                          `(${reservation.code}) será cancelada e a ` +
                          "capacidade do horário, liberada.",
                        confirmLabel: reservation.status === "pendente"
                          ? "Recusar" : "Cancelar reserva",
                        run: async () => {
                          await reservationAction(
                            tenantId, reservation.id, "cancel");
                          toast("success", "Reserva cancelada.");
                          await load();
                        },
                      })}
                    />
                  ))}
                </ul>
              )}
            </section>

            <section className="card reservations-panel"
              aria-label="Fila de espera">
              <div className="reservations-panel-head">
                <h2>
                  <Icon name="users" size={19} /> Fila de espera
                </h2>
                <button
                  type="button" className="button button-primary"
                  disabled={!nextEntry || busyId !== null}
                  onClick={() => void run("call-next", async () => {
                    await callNextWaitlist(tenantId);
                  }, nextEntry
                    ? `${nextEntry.customerName} foi chamado.`
                    : "Próximo chamado.")}
                >
                  <Icon name="bell" size={16} /> Chamar próximo
                </button>
              </div>
              {!config.waitlistEnabled && (
                <p className="muted">
                  Fila virtual desligada: só a equipe adiciona
                  presencialmente.
                </p>
              )}

              {calledEntries.map((entry) => (
                <div key={entry.id} className="waitlist-called"
                  role="status">
                  <span className="waitlist-called-label">
                    <Icon name="bell" size={18} /> Chamado — mesa pronta
                  </span>
                  <strong className="waitlist-called-name">
                    {entry.customerName}
                  </strong>
                  <span>
                    {plural(entry.partySize, "pessoa", "pessoas")} ·{" "}
                    {entry.code} · chamado às {formatTime(entry.calledAt)}
                    {" "}({formatElapsed(elapsedSecondsSince(
                      entry.calledAt ?? entry.createdAt, now))} atrás)
                  </span>
                  <div className="item-actions">
                    <button
                      type="button"
                      className="button button-primary button-small"
                      onClick={() => setSeating(
                        { kind: "waitlist", item: entry })}
                    >
                      Sentar
                    </button>
                    <button
                      type="button"
                      className="button button-secondary button-small"
                      disabled={busyId === entry.id}
                      onClick={() => void run(entry.id,
                        () => waitlistAction(
                          tenantId, entry.id, "call"),
                        `${entry.customerName} chamado de novo.`)}
                    >
                      Chamar de novo
                    </button>
                    <button
                      type="button"
                      className="button button-ghost button-small"
                      disabled={busyId === entry.id}
                      onClick={() => void run(entry.id,
                        () => waitlistAction(
                          tenantId, entry.id, "requeue"),
                        `${entry.customerName} voltou p/ a fila.`)}
                    >
                      Voltar p/ fila
                    </button>
                    <button
                      type="button"
                      className="button button-ghost button-small button-text-danger"
                      disabled={busyId === entry.id}
                      onClick={() => void run(entry.id,
                        () => waitlistAction(
                          tenantId, entry.id, "cancel"),
                        "Entrada cancelada.")}
                    >
                      Não veio
                    </button>
                  </div>
                </div>
              ))}

              {waitingEntries.length === 0 &&
              calledEntries.length === 0 ? (
                <EmptyState
                  icon="users"
                  title="Fila vazia"
                  message="Quem entrar pelo QR da porta ou for anotado pela equipe aparece aqui, na ordem de chegada."
                />
              ) : (
                <ol className="waitlist-list">
                  {waitingEntries.map((entry) => (
                    <li key={entry.id} className="waitlist-row">
                      <span className="waitlist-position"
                        aria-label={`Posição ${entry.position}`}>
                        {entry.position}º
                      </span>
                      <div className="item-main">
                        <strong>{entry.customerName}</strong>
                        <span className="item-meta">
                          {plural(entry.partySize, "pessoa", "pessoas")}
                          {" · "}{entry.code}
                          {" · "}{entry.source === "public"
                            ? "fila virtual" : "presencial"}
                          {" · esperando há "}
                          {formatElapsed(elapsedSecondsSince(
                            entry.createdAt, now))}
                          {entry.estimatedWaitMinutes !== null && (
                            <> · estimativa{" "}
                              {entry.estimatedWaitMinutes === 0
                                ? "mesa livre agora"
                                : `~${entry.estimatedWaitMinutes} min`}
                            </>
                          )}
                          {entry.phone && (
                            <> · {formatPhone(entry.phone)}</>
                          )}
                          {entry.notes && <> · {entry.notes}</>}
                        </span>
                      </div>
                      <div className="item-actions">
                        <button
                          type="button"
                          className="button button-secondary button-small"
                          disabled={busyId === entry.id}
                          onClick={() => void run(entry.id,
                            () => waitlistAction(
                              tenantId, entry.id, "call"),
                            `${entry.customerName} foi chamado.`)}
                        >
                          Chamar
                        </button>
                        <button
                          type="button"
                          className="button button-ghost button-small"
                          onClick={() => setSeating(
                            { kind: "waitlist", item: entry })}
                        >
                          Sentar
                        </button>
                        <button
                          type="button"
                          className="button button-ghost button-small button-text-danger"
                          disabled={busyId === entry.id}
                          onClick={() => void run(entry.id,
                            () => waitlistAction(
                              tenantId, entry.id, "cancel"),
                            "Entrada cancelada.")}
                        >
                          Cancelar
                        </button>
                      </div>
                    </li>
                  ))}
                </ol>
              )}

              {finishedEntries.length > 0 && (
                <details className="waitlist-finished">
                  <summary>
                    Encerrados hoje ({finishedEntries.length})
                  </summary>
                  <ul className="item-list">
                    {finishedEntries.map((entry) => (
                      <li key={entry.id} className="item-row item-inactive">
                        <div className="item-main">
                          <strong>{entry.customerName}</strong>
                          <span className="item-meta">
                            {WAITLIST_STATUS_LABELS[entry.status]}
                            {entry.tableLabel &&
                              <> · {entry.tableLabel}</>}
                            {" · "}{formatTime(
                              entry.seatedAt ?? entry.cancelledAt)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          </div>
        </>
      )}

      {reservationForm && config && (
        <ReservationForm
          tenantId={tenantId}
          config={config}
          tables={tables}
          manager={manager}
          reservation={
            reservationForm === "new" ? null : reservationForm}
          defaultDate={agendaDate}
          onClose={() => setReservationForm(null)}
          onSaved={() => {
            setReservationForm(null);
            void load();
          }}
        />
      )}
      {waitlistFormOpen && (
        <WaitlistForm
          tenantId={tenantId}
          onClose={() => setWaitlistFormOpen(false)}
          onSaved={() => {
            setWaitlistFormOpen(false);
            void load();
          }}
        />
      )}
      {seating && (
        <SeatDialog
          tenantId={tenantId}
          tables={tables}
          seating={seating}
          onClose={() => setSeating(null)}
          onSeated={(message) => {
            setSeating(null);
            toast("success", message);
            void load();
          }}
        />
      )}
      {confirming && (
        <ConfirmDialog
          title={confirming.title}
          message={confirming.message}
          confirmLabel={confirming.confirmLabel}
          busyLabel="Aguarde…"
          busy={busyId === "confirm"}
          onClose={() => setConfirming(null)}
          onConfirm={() => {
            setBusyId("confirm");
            void confirming.run()
              .then(() => setConfirming(null))
              .catch((err) => toast("error", errorMessage(err)))
              .finally(() => setBusyId(null));
          }}
        />
      )}
      {configOpen && config && (
        <ReservationConfigForm
          tenantId={tenantId}
          config={config}
          onClose={() => setConfigOpen(false)}
          onSaved={(saved) => {
            setConfig(saved);
            setConfigOpen(false);
            toast("success", "Configuração salva.");
            void load();
          }}
        />
      )}
      {linkOpen && config && (
        <PublicLinkDialog
          tenantId={tenantId}
          hasToken={config.hasPublicToken}
          onClose={() => setLinkOpen(false)}
          onRotated={() => void load()}
        />
      )}
    </div>
  );
}

function ReservationRow({
  reservation, showDate, busy,
  onConfirm, onSeat, onEdit, onNoShow, onCancel,
}: {
  reservation: Reservation;
  showDate: boolean;
  busy: boolean;
  onConfirm: () => void;
  onSeat: () => void;
  onEdit: () => void;
  onNoShow: () => void;
  onCancel: () => void;
}) {
  const active = reservation.status === "pendente" ||
    reservation.status === "confirmada";
  return (
    <li className={`item-row${active || reservation.status === "sentada"
      ? "" : " item-inactive"}`}>
      <div className="reservation-time">
        <strong>{formatTime(reservation.reservedAt)}</strong>
        {showDate && <small>{formatDate(reservation.reservedAt)}</small>}
      </div>
      <div className="item-main">
        <strong>
          {reservation.customerName}{" "}
          <span className={`badge badge-reservation-${reservation.status}`}>
            {RESERVATION_STATUS_LABELS[reservation.status]}
          </span>
          {reservation.late && (
            <span className="badge badge-sandbox">atrasado</span>
          )}
        </strong>
        <span className="item-meta">
          {plural(reservation.partySize, "pessoa", "pessoas")}
          {" · "}{reservation.code}
          {" · "}{formatPhone(reservation.phone)}
          {" · "}{reservation.source === "public"
            ? "link público" : "equipe"}
          {reservation.tableLabel && <> · {reservation.tableLabel}</>}
          {reservation.notes && <> · {reservation.notes}</>}
          {reservation.reminder && active && (
            <> · lembrete simulado{" "}
              {reservation.reminder.status === "recorded"
                ? "registrado"
                : reservation.reminder.status === "scheduled"
                  ? `p/ ${formatTime(reservation.reminder.scheduledAt)}`
                  : "cancelado"}
            </>
          )}
        </span>
      </div>
      {active && (
        <div className="item-actions">
          {reservation.status === "pendente" && (
            <button
              type="button" className="button button-primary button-small"
              disabled={busy} onClick={onConfirm}
            >
              Confirmar
            </button>
          )}
          <button
            type="button" className="button button-secondary button-small"
            disabled={busy} onClick={onSeat}
          >
            Sentar
          </button>
          <button
            type="button" className="button button-ghost button-small"
            disabled={busy} onClick={onEdit}
          >
            Editar
          </button>
          <button
            type="button" className="button button-ghost button-small"
            disabled={busy} onClick={onNoShow}
          >
            No-show
          </button>
          <button
            type="button"
            className="button button-ghost button-small button-text-danger"
            disabled={busy} onClick={onCancel}
          >
            {reservation.status === "pendente" ? "Recusar" : "Cancelar"}
          </button>
        </div>
      )}
    </li>
  );
}

function ReservationForm({
  tenantId, config, tables, manager, reservation, defaultDate,
  onClose, onSaved,
}: {
  tenantId: string;
  config: ReservationConfig;
  tables: DiningTable[];
  manager: boolean;
  reservation: Reservation | null;
  defaultDate: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(reservation?.customerName ?? "");
  const [phone, setPhone] = useState(reservation?.phone ?? "");
  const [partySize, setPartySize] = useState(
    String(reservation?.partySize ?? 2));
  const [when, setWhen] = useState(reservation
    ? isoToZonedLocalInput(reservation.reservedAt, config.timezone)
    : `${defaultDate}T19:00`);
  const [notes, setNotes] = useState(reservation?.notes ?? "");
  const [tableId, setTableId] = useState(reservation?.tableId ?? "");
  const [status, setStatus] = useState<"pendente" | "confirmada">(
    config.autoConfirm ? "confirmada" : "pendente");
  const [overrideCapacity, setOverrideCapacity] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const party = Number.parseInt(partySize, 10);
    if (!name.trim()) return setError("Informe o nome do cliente.");
    if (!Number.isInteger(party) || party < 1)
      return setError("Informe quantas pessoas vêm.");
    if (!when) return setError("Escolha data e horário.");
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: name.trim(), phone: phone.trim(), partySize: party,
        reservedAt: zonedLocalInputToIso(when, config.timezone),
        notes: notes.trim() || undefined,
        tableId: tableId || null,
        overrideCapacity: manager ? overrideCapacity : undefined,
      };
      if (reservation) {
        await updateReservation(tenantId, reservation.id, payload);
        toast("success", "Reserva atualizada.");
      } else {
        await createReservation(tenantId, { ...payload, status });
        toast("success", status === "confirmada"
          ? "Reserva confirmada." : "Reserva pendente criada.");
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={reservation ? "Editar reserva" : "Nova reserva"}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Nome do cliente</span>
          <input value={name} autoFocus required
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Ana Silva" />
        </label>
        <div className="form-row">
          <label className="field">
            <span>Telefone (DDD + número)</span>
            <input value={phone} required inputMode="tel"
              onChange={(e) => setPhone(e.target.value)}
              placeholder="(11) 98765-4321" />
          </label>
          <label className="field">
            <span>Pessoas</span>
            <input type="number" min={1} max={500} required
              value={partySize}
              onChange={(e) => setPartySize(e.target.value)} />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>Data e horário ({config.timezone})</span>
            <input type="datetime-local" required value={when}
              onChange={(e) => setWhen(e.target.value)} />
          </label>
          <label className="field">
            <span>Mesa (opcional)</span>
            <select value={tableId}
              onChange={(e) => setTableId(e.target.value)}>
              <option value="">Definir ao sentar</option>
              {tables.filter((t) => t.active).map((table) => (
                <option key={table.id} value={table.id}>
                  {table.label} · {table.seats} lugares
                </option>
              ))}
            </select>
          </label>
        </div>
        {!reservation && (
          <label className="field">
            <span>Status inicial</span>
            <select value={status}
              onChange={(e) => setStatus(
                e.target.value as "pendente" | "confirmada")}>
              <option value="confirmada">Confirmada</option>
              <option value="pendente">Pendente (confirmar depois)</option>
            </select>
          </label>
        )}
        <label className="field">
          <span>Observações</span>
          <textarea value={notes} maxLength={500} rows={2}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Aniversário, perto da janela, cadeira de bebê…" />
        </label>
        {manager && (
          <Switch
            checked={overrideCapacity}
            onChange={setOverrideCapacity}
            label="Reservar acima da capacidade"
            hint={`Capacidade atual: ${config.capacityPeople} pessoas por janela de ${config.durationMinutes} min.`}
          />
        )}
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-ghost"
            onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="button button-primary"
            disabled={busy}>
            {busy ? "Salvando…" : reservation ? "Salvar" : "Criar reserva"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function WaitlistForm({
  tenantId, onClose, onSaved,
}: {
  tenantId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [partySize, setPartySize] = useState("2");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const party = Number.parseInt(partySize, 10);
    if (!name.trim()) return setError("Informe o nome do cliente.");
    if (!Number.isInteger(party) || party < 1)
      return setError("Informe quantas pessoas são.");
    setBusy(true);
    setError(null);
    try {
      const result = await createWaitlistEntry(tenantId, {
        name: name.trim(),
        phone: phone.trim() || null,
        partySize: party,
        notes: notes.trim() || undefined,
      });
      toast("success",
        `${name.trim()} entrou na fila (${result.entry.position}º).`);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Adicionar à fila" onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <label className="field">
          <span>Nome do cliente</span>
          <input value={name} autoFocus required
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Diego" />
        </label>
        <div className="form-row">
          <label className="field">
            <span>Telefone (opcional)</span>
            <input value={phone} inputMode="tel"
              onChange={(e) => setPhone(e.target.value)}
              placeholder="(11) 98765-4321" />
          </label>
          <label className="field">
            <span>Pessoas</span>
            <input type="number" min={1} max={500} required
              value={partySize}
              onChange={(e) => setPartySize(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>Observações</span>
          <textarea value={notes} maxLength={500} rows={2}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Prefere varanda, cadeira de bebê…" />
        </label>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-ghost"
            onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="button button-primary"
            disabled={busy}>
            {busy ? "Adicionando…" : "Entrar na fila"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function SeatDialog({
  tenantId, tables, seating, onClose, onSeated,
}: {
  tenantId: string;
  tables: DiningTable[];
  seating:
    | { kind: "reservation"; item: Reservation }
    | { kind: "waitlist"; item: WaitlistEntry };
  onClose: () => void;
  onSeated: (message: string) => void;
}) {
  const [tableId, setTableId] = useState(
    seating.kind === "reservation" ? seating.item.tableId ?? "" : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const partySize = seating.item.partySize;
  const activeTables = tables.filter((t) => t.active);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!tableId) return setError("Escolha a mesa.");
    setBusy(true);
    setError(null);
    try {
      if (seating.kind === "reservation") {
        const result = await seatReservation(
          tenantId, seating.item.id, tableId);
        onSeated(
          `${seating.item.customerName} sentado em ` +
          `${result.reservation.tableLabel ?? "mesa"} — comanda aberta.`);
      } else {
        const result = await seatWaitlistEntry(
          tenantId, seating.item.id, tableId);
        onSeated(
          `${seating.item.customerName} sentado em ` +
          `${result.entry.tableLabel ?? "mesa"} — comanda aberta.`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Sentar ${seating.item.customerName}`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="form">
        <p className="muted">
          {plural(partySize, "pessoa", "pessoas")} · a comanda abre
          automaticamente na mesa escolhida.
        </p>
        <div className="seat-table-grid" role="radiogroup"
          aria-label="Escolher mesa">
          {activeTables.map((table) => (
            <button
              key={table.id} type="button" role="radio"
              aria-checked={tableId === table.id}
              className={`seat-table-option${tableId === table.id
                ? " seat-table-selected" : ""}`}
              onClick={() => setTableId(table.id)}
            >
              <strong>{table.label}</strong>
              <small>
                {table.seats} lugares
                {table.seats < partySize ? " · pequena p/ o grupo" : ""}
                {" · "}{table.status === "free" ? "livre" : "ocupada"}
              </small>
            </button>
          ))}
        </div>
        {activeTables.length === 0 && (
          <p className="muted">
            Nenhuma mesa ativa cadastrada. Cadastre no Salão primeiro.
          </p>
        )}
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-ghost"
            onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="button button-primary"
            disabled={busy || !tableId}>
            {busy ? "Sentando…" : "Sentar e abrir comanda"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ReservationConfigForm({
  tenantId, config, onClose, onSaved,
}: {
  tenantId: string;
  config: ReservationConfig;
  onClose: () => void;
  onSaved: (config: ReservationConfig) => void;
}) {
  const [form, setForm] = useState({ ...config });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const num = (value: string) => Number.parseInt(value, 10) || 0;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { hasPublicToken: _ignored, ...patch } = form;
      onSaved(await updateReservationConfig(tenantId, patch));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const numberField = (
    label: string, key: keyof ReservationConfig,
    hint?: string, min = 0, max = 10_000,
  ) => (
    <label className="field">
      <span>{label}</span>
      <input
        type="number" min={min} max={max} required
        value={String(form[key])}
        onChange={(e) => setForm(
          { ...form, [key]: num(e.target.value) })}
      />
      {hint && <small>{hint}</small>}
    </label>
  );

  return (
    <Modal title="Configurar reservas e fila" onClose={onClose} wide>
      <form onSubmit={handleSubmit} className="form">
        <Switch
          checked={form.reservationsEnabled}
          onChange={(v) => setForm({ ...form, reservationsEnabled: v })}
          label="Aceitar reservas pelo link público"
          hint="Desligado, só a equipe anota reserva."
        />
        <Switch
          checked={form.waitlistEnabled}
          onChange={(v) => setForm({ ...form, waitlistEnabled: v })}
          label="Fila de espera virtual (QR da porta)"
          hint="Desligada, só a equipe adiciona presencialmente."
        />
        <Switch
          checked={form.autoConfirm}
          onChange={(v) => setForm({ ...form, autoConfirm: v })}
          label="Confirmar reserva do link automaticamente"
          hint="Desligado, ela nasce pendente p/ a equipe confirmar/recusar."
        />
        <div className="form-row">
          {numberField("Capacidade por janela (pessoas)",
            "capacityPeople",
            "Soma dos grupos na mesma janela.", 1)}
          {numberField("Duração da reserva (min)", "durationMinutes",
            "Janela que cada reserva ocupa.", 15, 720)}
        </div>
        <div className="form-row">
          <label className="field">
            <span>Reservas a partir de</span>
            <input type="time" required value={form.opensAt}
              onChange={(e) => setForm(
                { ...form, opensAt: e.target.value })} />
          </label>
          <label className="field">
            <span>Último horário antes de</span>
            <input type="time" required value={form.closesAt}
              onChange={(e) => setForm(
                { ...form, closesAt: e.target.value })} />
          </label>
        </div>
        <div className="form-row">
          {numberField("Passo dos horários (min)", "slotMinutes",
            "Grade oferecida no link (ex.: 30 = 19:00, 19:30).", 5, 240)}
          {numberField("Grupo máximo pelo link (pessoas)",
            "maxPartySize", undefined, 1, 500)}
        </div>
        <div className="form-row">
          {numberField("Antecedência mínima (min)",
            "minAdvanceMinutes", undefined, 0, 10_080)}
          {numberField("Antecedência máxima (dias)",
            "maxAdvanceDays", undefined, 1, 365)}
        </div>
        <div className="form-row">
          {numberField("Tolerância de atraso (min)",
            "toleranceMinutes",
            "Antes disso não marca no-show.", 0, 240)}
          {numberField("Lembrete antes (min)",
            "reminderMinutesBefore",
            "Aviso simulado registrado; 0 desliga.", 0, 10_080)}
        </div>
        <div className="form-row">
          {numberField("Giro médio por mesa (min)",
            "waitlistAvgTurnMinutes",
            "Base da estimativa da fila.", 5, 720)}
          <label className="field">
            <span>Fuso horário</span>
            <input required value={form.timezone}
              onChange={(e) => setForm(
                { ...form, timezone: e.target.value })} />
            <small>Ex.: America/Sao_Paulo</small>
          </label>
        </div>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-ghost"
            onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="button button-primary"
            disabled={busy}>
            {busy ? "Salvando…" : "Salvar configuração"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PublicLinkDialog({
  tenantId, hasToken, onClose, onRotated,
}: {
  tenantId: string;
  hasToken: boolean;
  onClose: () => void;
  onRotated: () => void;
}) {
  const toast = useToast();
  const [exists, setExists] = useState(hasToken);
  const [url, setUrl] = useState<string | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getReservationPublicTokenState(tenantId)
      .then((state) => setExists(state.exists))
      .catch(() => undefined);
  }, [tenantId]);

  useEffect(() => {
    if (!url) { setQrImage(null); return; }
    let cancelled = false;
    import("qrcode")
      .then((mod) => mod.default.toDataURL(url, {
        width: 480, margin: 2,
        color: { dark: "#2e2a24", light: "#ffffff" },
      }))
      .then((dataUrl) => { if (!cancelled) setQrImage(dataUrl); })
      .catch(() => { if (!cancelled) setQrImage(null); });
    return () => { cancelled = true; };
  }, [url]);

  async function rotate() {
    setBusy(true);
    setError(null);
    try {
      const result = await rotateReservationPublicToken(tenantId);
      setUrl(await publicUrl(result.path));
      setExists(true);
      setConfirming(false);
      onRotated();
      toast("success", "Link gerado. Imprima o QR p/ a porta.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Link e QR da porta" onClose={onClose}>
      <div className="form">
        <p className="muted">
          Um link só p/ reservar mesa e entrar na fila de espera —
          ideal p/ QR na porta, Instagram e WhatsApp. Por segurança,
          o link atual não pode ser exibido de novo: gerar outro
          invalida o anterior na hora.
        </p>
        {url ? (
          <>
            {qrImage && (
              <img className="public-link-qr" src={qrImage}
                alt="QR Code do link de reservas e fila" />
            )}
            <label className="field">
              <span>Link público</span>
              <input readOnly value={url}
                onFocus={(e) => e.target.select()} />
            </label>
            <button
              type="button" className="button button-secondary"
              onClick={() => void copyText(url).then((ok) =>
                toast(ok ? "success" : "info",
                  ok ? "Link copiado." : "Copie o link manualmente."))}
            >
              <Icon name="copy" size={16} /> Copiar link
            </button>
          </>
        ) : (
          <p className="muted" role="status">
            {exists
              ? "Já existe um link ativo (o QR impresso continua valendo)."
              : "Nenhum link gerado ainda."}
          </p>
        )}
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-ghost"
            onClick={onClose} disabled={busy}>
            Fechar
          </button>
          {exists && !confirming ? (
            <button type="button" className="button button-danger"
              onClick={() => setConfirming(true)} disabled={busy}>
              Gerar novo link
            </button>
          ) : (
            <button type="button" className="button button-primary"
              onClick={() => void rotate()} disabled={busy}>
              {busy ? "Gerando…"
                : confirming
                  ? "Confirmar: invalidar o link antigo"
                  : "Gerar link e QR"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
