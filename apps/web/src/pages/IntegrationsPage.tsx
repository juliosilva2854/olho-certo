// Integrações (fase 4): Pix, TEF, fiscal e impressoras por praça.
// MODO SIMULADO (ambiente de teste): nenhum provedor real é conectado nesta fase —
// Pix real exige conta PSP, TEF exige contrato com adquirente e NFC-e
// exige certificado A1/CSC/SEFAZ. Os cartões já guardam a configuração
// que esses provedores vão usar depois. Só dono/gerente edita.

import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  EmptyState,
  ErrorState,
  LiveIndicator,
  ReadOnlyNotice,
  SkeletonList,
  useToast,
} from "../components";
import { Icon, type IconName } from "../icons";
import { formatDateTime, formatTime } from "../lib";
import { alertMessage, useTenantEvents } from "../realtime";
import {
  listIntegrations,
  listPrintJobs,
  reprintPrintJob,
  saveIntegration,
  updatePrintJobStatus,
} from "../resources";
import {
  FISCAL_DOCUMENT_TYPE_LABELS,
  FISCAL_ENVIRONMENT_LABELS,
  FISCAL_REGIME_LABELS,
  PRINT_JOB_KIND_LABELS,
  PRINT_JOB_STATUS_LABELS,
  PRINT_STATION_LABELS,
  canCloseOrder,
  canWrite,
  type FiscalConfig,
  type FiscalDocumentType,
  type FiscalEnvironment,
  type FiscalRegime,
  type Integration,
  type IntegrationType,
  type PixConfig,
  type PrintJob,
  type PrintJobStatus,
  type PrintStationKey,
  type PrinterConfig,
  type PrinterWidth,
  type TefConfig,
} from "../types";

const SANDBOX_NOTICE =
  "Modo simulado (ambiente de teste) — nenhum provedor real conectado; Pix real exige conta PSP, TEF exige contrato, NFC-e exige certificado A1/CSC/SEFAZ.";

const UFS = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS",
  "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC",
  "SP", "SE", "TO",
];

const PRINT_STATIONS = Object.keys(PRINT_STATION_LABELS) as PrintStationKey[];

export function IntegrationsPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const tenantId = activeTenant?.id;
  const writable = canWrite(activeTenant?.role);
  const canOperatePrint = canCloseOrder(activeTenant?.role);

  const [integrations, setIntegrations] = useState<Integration[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [jobs, setJobs] = useState<PrintJob[] | null>(null);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [jobFilter, setJobFilter] = useState<PrintJobStatus | "all">("all");
  const [jobBusyId, setJobBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!tenantId) return;
    try {
      setIntegrations(await listIntegrations(tenantId));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId]);

  const loadJobs = useCallback(async () => {
    if (!tenantId) return;
    try {
      setJobs(
        await listPrintJobs(
          tenantId,
          jobFilter === "all" ? undefined : jobFilter,
        ),
      );
      setJobsError(null);
    } catch (err) {
      setJobsError(errorMessage(err));
    }
  }, [tenantId, jobFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  // A fila de impressão atualiza ao vivo; os formulários não são
  // recarregados para não apagar o que está sendo digitado.
  const connected = useTenantEvents(tenantId, {
    onRefresh: () => void loadJobs(),
    onAlert: (event) => toast("info", alertMessage(event)),
  });

  if (!activeTenant || !tenantId) return null;

  const byType = (type: IntegrationType) =>
    integrations?.find((i) => i.type === type);

  function handleSaved(saved: Integration) {
    setIntegrations((current) => {
      if (!current) return [saved];
      const exists = current.some((i) => i.type === saved.type);
      return exists
        ? current.map((i) => (i.type === saved.type ? saved : i))
        : [...current, saved];
    });
  }

  async function runJobAction(
    job: PrintJob,
    action: () => Promise<PrintJob>,
    success: string,
  ) {
    setJobBusyId(job.id);
    try {
      await action();
      toast("success", success);
      await loadJobs();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setJobBusyId(null);
    }
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Integrações</h1>
          <p className="page-subtitle">
            Pix, cartão (TEF), documento fiscal e impressoras de{" "}
            {activeTenant.name}.
          </p>
        </div>
        <LiveIndicator connected={connected} />
      </header>

      <div className="alert alert-warning sandbox-banner" role="note">
        <strong>{SANDBOX_NOTICE}</strong>
        <span>
          Dá para ativar e testar o fluxo inteiro na comanda — os valores,
          QR, NSU e chave da nota são gerados localmente pela API, sem
          dinheiro de verdade envolvido.
        </span>
      </div>

      {!writable && <ReadOnlyNotice />}

      {error && !integrations ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !integrations ? (
        <SkeletonList rows={4} label="Carregando as integrações…" />
      ) : (
        <div className="integrations-grid">
          <PixCard
            tenantId={tenantId}
            integration={byType("pix")}
            writable={writable}
            onSaved={handleSaved}
          />
          <TefCard
            tenantId={tenantId}
            integration={byType("tef")}
            writable={writable}
            onSaved={handleSaved}
          />
          <FiscalCard
            tenantId={tenantId}
            integration={byType("fiscal")}
            writable={writable}
            onSaved={handleSaved}
          />
          <PrinterCard
            tenantId={tenantId}
            integration={byType("printer")}
            writable={writable}
            onSaved={handleSaved}
          />
        </div>
      )}

      <section className="card" aria-label="Fila de impressão">
        <div className="card-head-row">
          <h2>Fila de impressão</h2>
          <div className="segmented" role="group" aria-label="Filtrar por status">
            {(
              [
                ["all", "Todos"],
                ["queued", "Na fila"],
                ["printed", "Impressos"],
                ["failed", "Falharam"],
              ] as [PrintJobStatus | "all", string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={jobFilter === value ? "segmented-active" : ""}
                aria-pressed={jobFilter === value}
                onClick={() => setJobFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="muted">
          Sem um agente local conectado às impressoras, os trabalhos ficam{" "}
          <strong>na fila</strong> (ambiente de teste). Quando o agente existir, ele
          consome esta fila e marca cada trabalho como impresso ou falho.
        </p>
        {jobsError && !jobs ? (
          <ErrorState message={jobsError} onRetry={() => void loadJobs()} />
        ) : !jobs ? (
          <SkeletonList rows={3} label="Carregando a fila…" />
        ) : jobs.length === 0 ? (
          <EmptyState
            icon="printer"
            title="Nenhum trabalho de impressão"
            message={
              jobFilter === "all"
                ? "Imprima a conta ou a comanda da cozinha/bar a partir de uma comanda fechada no PDV."
                : "Nada com esse status por aqui."
            }
          />
        ) : (
          <ul className="item-list">
            {jobs.slice(0, 30).map((job) => (
              <li key={job.id} className="item-row">
                <div className="item-main">
                  <strong>{PRINT_JOB_KIND_LABELS[job.kind]}</strong>
                  <span className="item-meta">
                    {formatDateTime(job.createdAt)}
                    {job.destination ? ` · destino ${job.destination}` : ""}
                    {job.printedAt
                      ? ` · impresso às ${formatTime(job.printedAt)}`
                      : ""}
                  </span>
                </div>
                <span className={`badge badge-job-${job.status}`}>
                  {PRINT_JOB_STATUS_LABELS[job.status]}
                </span>
                {canOperatePrint && (
                  <div className="item-actions">
                    {job.status === "queued" && (
                      <>
                        <button
                          type="button"
                          className="button button-small button-ghost"
                          disabled={jobBusyId !== null}
                          title="Simula o agente local imprimindo (ambiente de teste)"
                          onClick={() =>
                            void runJobAction(
                              job,
                              () =>
                                updatePrintJobStatus(tenantId, job.id, "printed"),
                              "Trabalho marcado como impresso (simulação).",
                            )
                          }
                        >
                          Marcar impresso
                        </button>
                        <button
                          type="button"
                          className="button button-small button-ghost button-text-danger"
                          disabled={jobBusyId !== null}
                          onClick={() =>
                            void runJobAction(
                              job,
                              () =>
                                updatePrintJobStatus(tenantId, job.id, "failed"),
                              "Trabalho marcado como falho.",
                            )
                          }
                        >
                          Marcar falha
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="button button-small button-ghost"
                      disabled={jobBusyId !== null}
                      onClick={() =>
                        void runJobAction(
                          job,
                          () => reprintPrintJob(tenantId, job.id),
                          "Reimpressão entrou na fila.",
                        )
                      }
                    >
                      Reimprimir
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ---- Casca comum dos cartões ----

function IntegrationCard({
  title,
  icon,
  description,
  enabled,
  onToggleEnabled,
  writable,
  busy,
  error,
  savedAt,
  onSubmit,
  children,
}: {
  title: string;
  icon: IconName;
  description: string;
  enabled: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  writable: boolean;
  busy: boolean;
  error: string | null;
  savedAt: string | null;
  onSubmit: (e: FormEvent) => void;
  children: ReactNode;
}) {
  return (
    <section className="card integration-card" aria-label={title}>
      <div className="card-head-row">
        <h2 style={{ display: "flex", alignItems: "center", gap: 9 }}>
          <span className="shortcut-icon" style={{ width: 40, height: 40, marginBottom: 0 }} aria-hidden="true">
            <Icon name={icon} size={21} />
          </span>
          {title}
        </h2>
        <span className="badge-row">
          <span className="badge badge-sandbox">Simulado</span>
          <span className={`badge ${enabled ? "badge-on" : "badge-off"}`}>
            {enabled ? "Ativa" : "Desativada"}
          </span>
        </span>
      </div>
      <p className="muted">{description}</p>
      <form onSubmit={onSubmit} className="form">
        <fieldset disabled={!writable || busy} className="integration-fields">
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => onToggleEnabled(e.target.checked)}
            />
            <span>Ativar {title.toLowerCase()} no fechamento da comanda</span>
          </label>
          {children}
        </fieldset>
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        {writable ? (
          <div className="modal-actions integration-actions">
            {savedAt && (
              <span className="muted small-note" role="status">
                Salvo às {savedAt}
              </span>
            )}
            <button type="submit" className="button button-primary" disabled={busy}>
              {busy ? "Salvando…" : `Salvar ${title.toLowerCase()}`}
            </button>
          </div>
        ) : (
          <p className="muted small-note">
            Somente leitura para o seu papel — só dono e gerente alteram
            integrações.
          </p>
        )}
      </form>
    </section>
  );
}

interface CardProps {
  tenantId: string;
  integration: Integration | undefined;
  writable: boolean;
  onSaved: (saved: Integration) => void;
}

/** Salva um cartão e devolve o feedback (toast + erro no cartão). */
function useSaveIntegration(
  { tenantId, integration, onSaved }: CardProps,
  type: IntegrationType,
  label: string,
) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  async function save(
    enabled: boolean,
    config: Integration["config"],
    provider?: string,
  ) {
    setBusy(true);
    setError(null);
    try {
      const saved = await saveIntegration(tenantId, type, {
        provider: provider ?? (integration?.provider || "simulated"),
        enabled,
        config,
        // Preserva a referência de segredo existente sem expô-la na tela.
        secretRef: integration?.secretRef ?? undefined,
      });
      onSaved(saved);
      setSavedAt(formatTime(new Date().toISOString()));
      toast(
        "success",
        `${label} ${saved.enabled ? "ativado e salvo" : "salvo (desativado)"} — modo simulado.`,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, setError, savedAt, save };
}

// ---- Pix ----

function PixCard(props: CardProps) {
  const config = (props.integration?.config ?? {}) as PixConfig;
  const [enabled, setEnabled] = useState(props.integration?.enabled ?? false);
  const [pixKey, setPixKey] = useState(config.pixKey ?? "");
  const [merchantName, setMerchantName] = useState(config.merchantName ?? "");
  const [merchantCity, setMerchantCity] = useState(config.merchantCity ?? "");
  const [expires, setExpires] = useState(
    config.expiresInSeconds ? String(config.expiresInSeconds) : "900",
  );
  const { busy, error, setError, savedAt, save } = useSaveIntegration(
    props,
    "pix",
    "Pix",
  );

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const expiresInSeconds = Number.parseInt(expires, 10);
    if (expires.trim() && (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 60)) {
      return setError("A expiração do QR deve ser de pelo menos 60 segundos.");
    }
    void save(enabled, {
      ...config,
      pixKey: pixKey.trim() || undefined,
      merchantName: merchantName.trim() || undefined,
      merchantCity: merchantCity.trim() || undefined,
      expiresInSeconds: expires.trim() ? expiresInSeconds : undefined,
    });
  }

  return (
    <IntegrationCard
      title="Pix"
      icon="pix"
      description="QR code e copia-e-cola no fechamento. No ambiente de teste, a confirmação é simulada pelo botão na comanda — nenhum banco é acionado."
      enabled={enabled}
      onToggleEnabled={setEnabled}
      writable={props.writable}
      busy={busy}
      error={error}
      savedAt={savedAt}
      onSubmit={handleSubmit}
    >
      <label className="field">
        <span>Chave Pix do recebedor</span>
        <input
          value={pixKey}
          onChange={(e) => setPixKey(e.target.value)}
          placeholder="CPF/CNPJ, e-mail, telefone ou chave aleatória"
          autoComplete="off"
        />
        <small>Entra no payload do QR. Pix de verdade exige conta PSP com webhook.</small>
      </label>
      <div className="form-row">
        <label className="field">
          <span>Nome do recebedor</span>
          <input
            value={merchantName}
            onChange={(e) => setMerchantName(e.target.value)}
            placeholder="Ex.: LANCHONETE DA PRACA"
            maxLength={25}
          />
        </label>
        <label className="field">
          <span>Cidade</span>
          <input
            value={merchantCity}
            onChange={(e) => setMerchantCity(e.target.value)}
            placeholder="Ex.: SAO PAULO"
            maxLength={15}
          />
        </label>
      </div>
      <label className="field">
        <span>Expiração do QR (segundos)</span>
        <input
          type="number"
          min={60}
          step={60}
          value={expires}
          onChange={(e) => setExpires(e.target.value)}
        />
        <small>900 = 15 minutos para o cliente pagar.</small>
      </label>
    </IntegrationCard>
  );
}

// ---- TEF ----

function TefCard(props: CardProps) {
  const config = (props.integration?.config ?? {}) as TefConfig;
  const [enabled, setEnabled] = useState(props.integration?.enabled ?? false);
  const [outcome, setOutcome] = useState<"approved" | "declined">(
    config.simulateOutcome ?? "approved",
  );
  const [terminalId, setTerminalId] = useState(config.terminalId ?? "");
  const { busy, error, savedAt, save } = useSaveIntegration(props, "tef", "TEF");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void save(
      enabled,
      {
        ...config,
        simulateOutcome: outcome,
        terminalId: terminalId.trim() || undefined,
      },
      // Nesta fase o único provedor é o simulado.
      "simulated",
    );
  }

  return (
    <IntegrationCard
      title="TEF (cartão)"
      icon="card"
      description="Cartão de crédito/débito no fechamento, com NSU e código de autorização. No ambiente de teste a maquininha é simulada — TEF real exige contrato com adquirente."
      enabled={enabled}
      onToggleEnabled={setEnabled}
      writable={props.writable}
      busy={busy}
      error={error}
      savedAt={savedAt}
      onSubmit={handleSubmit}
    >
      <label className="field">
        <span>Provedor</span>
        <select value="simulated" disabled aria-label="Provedor TEF">
          <option value="simulated">Simulado (ambiente de teste)</option>
        </select>
        <small>Adquirentes reais entram depois do contrato de TEF.</small>
      </label>
      <label className="field">
        <span>Resultado simulado</span>
        <select
          value={outcome}
          onChange={(e) => setOutcome(e.target.value as "approved" | "declined")}
        >
          <option value="approved">Aprovado</option>
          <option value="declined">Recusado</option>
        </select>
        <small>Para testar os dois caminhos no fechamento da comanda.</small>
      </label>
      <label className="field">
        <span>Terminal (opcional)</span>
        <input
          value={terminalId}
          onChange={(e) => setTerminalId(e.target.value)}
          placeholder="Ex.: caixa-01"
          autoComplete="off"
        />
      </label>
    </IntegrationCard>
  );
}

// ---- Fiscal ----

function FiscalCard(props: CardProps) {
  const config = (props.integration?.config ?? {}) as FiscalConfig;
  const [enabled, setEnabled] = useState(props.integration?.enabled ?? false);
  const [cnpj, setCnpj] = useState(config.cnpj ?? "");
  const [ie, setIe] = useState(config.ie ?? "");
  const [regime, setRegime] = useState<FiscalRegime>(config.regime ?? "simples");
  const [uf, setUf] = useState(config.uf ?? "");
  const [documentType, setDocumentType] = useState<FiscalDocumentType>(
    config.documentType ?? "nfce",
  );
  const [environment, setEnvironment] = useState<FiscalEnvironment>(
    config.environment ?? "homologacao",
  );
  const [outcome, setOutcome] = useState<"authorize" | "reject" | "offline">(
    config.simulateOutcome ?? "authorize",
  );
  const [defaultNcm, setDefaultNcm] = useState(config.defaultNcm ?? "");
  const [defaultCfop, setDefaultCfop] = useState(config.defaultCfop ?? "");
  const [defaultCsosn, setDefaultCsosn] = useState(config.defaultCsosn ?? "");
  const [cancelWindow, setCancelWindow] = useState(
    config.cancelWindowMinutes ? String(config.cancelWindowMinutes) : "",
  );
  const { busy, error, setError, savedAt, save } = useSaveIntegration(
    props,
    "fiscal",
    "Fiscal",
  );

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const cancelWindowMinutes = Number.parseInt(cancelWindow, 10);
    if (
      cancelWindow.trim() &&
      (!Number.isInteger(cancelWindowMinutes) || cancelWindowMinutes < 0)
    ) {
      return setError("A janela de cancelamento deve ser um número de minutos a partir de 0.");
    }
    void save(enabled, {
      ...config,
      cnpj: cnpj.trim() || undefined,
      ie: ie.trim() || undefined,
      regime,
      uf: uf || undefined,
      documentType,
      environment,
      simulateOutcome: outcome,
      defaultNcm: defaultNcm.trim() || undefined,
      defaultCfop: defaultCfop.trim() || undefined,
      defaultCsosn: defaultCsosn.trim() || undefined,
      cancelWindowMinutes: cancelWindow.trim()
        ? cancelWindowMinutes
        : undefined,
    });
  }

  return (
    <IntegrationCard
      title="Fiscal"
      icon="receipt"
      description="Emissão de NFC-e/SAT/MFE após fechar a comanda, com DANFE para ver e imprimir. No ambiente de teste a autorização é simulada — emissão real exige certificado A1, CSC e SEFAZ."
      enabled={enabled}
      onToggleEnabled={setEnabled}
      writable={props.writable}
      busy={busy}
      error={error}
      savedAt={savedAt}
      onSubmit={handleSubmit}
    >
      <div className="form-row">
        <label className="field">
          <span>CNPJ</span>
          <input
            value={cnpj}
            onChange={(e) => setCnpj(e.target.value)}
            placeholder="00.000.000/0001-00"
            inputMode="numeric"
            maxLength={18}
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>Inscrição estadual (IE)</span>
          <input
            value={ie}
            onChange={(e) => setIe(e.target.value)}
            placeholder="Ex.: 123.456.789.110"
            autoComplete="off"
          />
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          <span>Regime tributário</span>
          <select
            value={regime}
            onChange={(e) => setRegime(e.target.value as FiscalRegime)}
          >
            {(Object.keys(FISCAL_REGIME_LABELS) as FiscalRegime[]).map((r) => (
              <option key={r} value={r}>
                {FISCAL_REGIME_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>UF</span>
          <select value={uf} onChange={(e) => setUf(e.target.value)}>
            <option value="">Escolher…</option>
            {UFS.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          <span>Tipo de documento</span>
          <select
            value={documentType}
            onChange={(e) =>
              setDocumentType(e.target.value as FiscalDocumentType)
            }
          >
            {(
              Object.keys(FISCAL_DOCUMENT_TYPE_LABELS) as FiscalDocumentType[]
            ).map((t) => (
              <option key={t} value={t}>
                {FISCAL_DOCUMENT_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Ambiente</span>
          <select
            value={environment}
            onChange={(e) =>
              setEnvironment(e.target.value as FiscalEnvironment)
            }
          >
            {(
              Object.keys(FISCAL_ENVIRONMENT_LABELS) as FiscalEnvironment[]
            ).map((env) => (
              <option key={env} value={env}>
                {FISCAL_ENVIRONMENT_LABELS[env]}
              </option>
            ))}
          </select>
          <small>Produção só com certificado e credenciamento reais.</small>
        </label>
      </div>
      <label className="field">
        <span>Resultado simulado</span>
        <select
          value={outcome}
          onChange={(e) =>
            setOutcome(e.target.value as "authorize" | "reject" | "offline")
          }
        >
          <option value="authorize">Autorizar</option>
          <option value="reject">Rejeitar</option>
          <option value="offline">Offline (contingência)</option>
        </select>
      </label>
      <div className="form-row form-row-3">
        <label className="field">
          <span>NCM padrão</span>
          <input
            value={defaultNcm}
            onChange={(e) => setDefaultNcm(e.target.value)}
            placeholder="21069090"
            inputMode="numeric"
            maxLength={10}
          />
        </label>
        <label className="field">
          <span>CFOP padrão</span>
          <input
            value={defaultCfop}
            onChange={(e) => setDefaultCfop(e.target.value)}
            placeholder="5102"
            inputMode="numeric"
            maxLength={6}
          />
        </label>
        <label className="field">
          <span>CSOSN padrão</span>
          <input
            value={defaultCsosn}
            onChange={(e) => setDefaultCsosn(e.target.value)}
            placeholder="102"
            inputMode="numeric"
            maxLength={6}
          />
        </label>
      </div>
      <label className="field">
        <span>Janela de cancelamento (minutos, opcional)</span>
        <input
          type="number"
          min={0}
          step={1}
          value={cancelWindow}
          onChange={(e) => setCancelWindow(e.target.value)}
          placeholder="Ex.: 30"
        />
      </label>
    </IntegrationCard>
  );
}

// ---- Impressoras ----

interface StationDraft {
  name: string;
  address: string;
  width: string;
}

function PrinterCard(props: CardProps) {
  const config = (props.integration?.config ?? {}) as PrinterConfig;
  const [enabled, setEnabled] = useState(props.integration?.enabled ?? false);
  const [stations, setStations] = useState<Record<PrintStationKey, StationDraft>>(
    () =>
      Object.fromEntries(
        PRINT_STATIONS.map((key) => {
          const station = config.stations?.[key];
          return [
            key,
            {
              name: station?.name ?? "",
              address: station?.address ?? "",
              width: station?.width ? String(station.width) : "",
            },
          ];
        }),
      ) as Record<PrintStationKey, StationDraft>,
  );
  const { busy, error, savedAt, save } = useSaveIntegration(
    props,
    "printer",
    "Impressoras",
  );

  function updateStation(key: PrintStationKey, patch: Partial<StationDraft>) {
    setStations((current) => ({
      ...current,
      [key]: { ...current[key], ...patch },
    }));
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const stationsConfig: PrinterConfig["stations"] = {};
    for (const key of PRINT_STATIONS) {
      const draft = stations[key];
      const width = Number.parseInt(draft.width, 10);
      stationsConfig[key] = {
        name: draft.name.trim() || undefined,
        address: draft.address.trim() || undefined,
        width:
          width === 32 || width === 42 || width === 48
            ? (width as PrinterWidth)
            : undefined,
      };
    }
    void save(enabled, { ...config, stations: stationsConfig });
  }

  return (
    <IntegrationCard
      title="Impressoras"
      icon="printer"
      description="Uma impressora térmica por praça. Sem agente local, os trabalhos ficam na fila abaixo (ambiente de teste) — nada sai no papel ainda."
      enabled={enabled}
      onToggleEnabled={setEnabled}
      writable={props.writable}
      busy={busy}
      error={error}
      savedAt={savedAt}
      onSubmit={handleSubmit}
    >
      {PRINT_STATIONS.map((key) => (
        <fieldset key={key} className="printer-station">
          <legend>{PRINT_STATION_LABELS[key]}</legend>
          <div className="form-row">
            <label className="field">
              <span>Nome</span>
              <input
                value={stations[key].name}
                onChange={(e) => updateStation(key, { name: e.target.value })}
                placeholder={`Ex.: Térmica ${PRINT_STATION_LABELS[key].toLowerCase()}`}
                autoComplete="off"
              />
            </label>
            <label className="field">
              <span>Largura do papel</span>
              <select
                value={stations[key].width}
                onChange={(e) => updateStation(key, { width: e.target.value })}
              >
                <option value="">Padrão</option>
                <option value="32">32 colunas (58mm)</option>
                <option value="42">42 colunas (80mm)</option>
                <option value="48">48 colunas (80mm)</option>
              </select>
            </label>
          </div>
          <label className="field">
            <span>Endereço (IP/host, opcional)</span>
            <input
              value={stations[key].address}
              onChange={(e) => updateStation(key, { address: e.target.value })}
              placeholder="Ex.: 192.168.0.50"
              autoComplete="off"
            />
          </label>
        </fieldset>
      ))}
    </IntegrationCard>
  );
}
